"""Task 4: QLoRA loop on the GB10 with a real Qwen base.

load quantized base -> held-out answers (before) -> train LoRA adapters on the
tutor examples -> save -> reload onto a FRESH quantized base -> held-out
answers (after) -> record training time, peak memory, adapter size.

If the 4-bit (bitsandbytes NF4) load fails on this machine the script records
the error and falls back to bf16 LoRA, so the mechanics still run and the
limitation is documented rather than hidden.
"""
import argparse, faulthandler, json, os, sys, time, traceback

faulthandler.dump_traceback_later(900, repeat=True, file=sys.stderr)
import torch
import transformers
import transformers.core_model_loading as cml
from transformers import AutoModelForCausalLM, AutoTokenizer


def _materialize_copy(tensor, device=None, dtype=None):
    # rowdy GB10: a memory-mapped safetensors tensor copied straight to cuda
    # deadlocks, so pull it into ordinary RAM first.
    tensor = tensor[...].clone()
    if dtype is not None or device is not None:
        tensor = tensor.to(device=device, dtype=dtype)
    return tensor


cml._materialize_copy = _materialize_copy

SYSTEM = ("You are a lab teaching assistant for an introductory circuits lab. Guide the "
          "student with ONE short hint or guiding question. Never state the final answer "
          "or a final numeric value. If there is a safety risk, tell them to power off and "
          "call the TA.")

ap = argparse.ArgumentParser()
ap.add_argument("--model", required=True)
ap.add_argument("--data", required=True)
ap.add_argument("--out", required=True, help="output dir")
ap.add_argument("--epochs", type=int, default=4)
ap.add_argument("--lr", type=float, default=1e-4)
ap.add_argument("--rank", type=int, default=16)
ap.add_argument("--mode", choices=["4bit", "bf16"], default="4bit")
a = ap.parse_args()
os.makedirs(a.out, exist_ok=True)
T0 = time.time()
log = {"model": a.model, "torch": torch.__version__, "transformers": transformers.__version__,
       "requested_mode": a.mode, "epochs": a.epochs, "lr": a.lr, "rank": a.rank}


def say(m):
    print("[%7.1fs] %s" % (time.time() - T0, m), flush=True)


def gib():
    return round(torch.cuda.memory_allocated() / 2**30, 2)


rows = [json.loads(l) for l in open(a.data, encoding="utf-8") if l.strip()]
train = [r for r in rows if r["split"] == "train"]
held = [r for r in rows if r["split"] == "eval"]
tok = AutoTokenizer.from_pretrained(a.model, local_files_only=True)
if tok.pad_token_id is None:
    tok.pad_token = tok.eos_token


def chat(question, response=None):
    msgs = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": question}]
    prompt = tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True,
                                     enable_thinking=False)
    return prompt if response is None else (prompt, response + tok.eos_token)


def load_base(mode):
    kw = dict(local_files_only=True, device_map={"": 0})
    if mode == "4bit":
        from transformers import BitsAndBytesConfig
        kw["quantization_config"] = BitsAndBytesConfig(
            load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_use_double_quant=True,
            bnb_4bit_compute_dtype=torch.bfloat16)
    else:
        kw["dtype"] = torch.bfloat16
    return AutoModelForCausalLM.from_pretrained(a.model, **kw)


@torch.no_grad()
def answers(model, label):
    model.eval()
    out, t = [], time.time()
    for r in held:
        ids = tok(chat(r["question"]), return_tensors="pt").to("cuda")
        g = model.generate(**ids, max_new_tokens=80, do_sample=False, pad_token_id=tok.pad_token_id)
        out.append(dict(question=r["question"], reference=r["response"], category=r.get("category", ""),
                        answer=tok.decode(g[0][ids["input_ids"].shape[1]:], skip_special_tokens=True).strip()))
    n = sum("?" in o["answer"] for o in out)
    say("%s: %d/%d held-out answers ask a guiding question (%.0fs)" % (label, n, len(out), time.time() - t))
    return out


@torch.no_grad()
def heldout_loss(model):
    model.eval()
    tot = 0.0
    for r in held:
        tot += model(**encode(r)).loss.item()
    return round(tot / len(held), 4)


def encode(r):
    prompt, resp = chat(r["question"], r["response"])
    p = tok(prompt, add_special_tokens=False)["input_ids"]
    y = tok(resp, add_special_tokens=False)["input_ids"]
    ids = torch.tensor([p + y], device="cuda")
    labels = torch.tensor([[-100] * len(p) + y], device="cuda")     # loss on the reply only
    return dict(input_ids=ids, labels=labels)


# ---------------------------------------------------------------- 1. load base
mode = a.mode
try:
    t = time.time()
    base = load_base(mode)
except Exception as e:
    log["4bit_load_error"] = "%s: %s" % (type(e).__name__, str(e)[:1500])
    say("4-bit load FAILED, falling back to bf16 LoRA: " + log["4bit_load_error"][:400])
    traceback.print_exc()
    mode = "bf16"
    t = time.time()
    base = load_base(mode)
log.update(mode=mode, base_load_s=round(time.time() - t, 1), base_gpu_gib=gib())
say("base loaded in %s mode: %.2f GiB on GPU, %.1fs" % (mode, log["base_gpu_gib"], log["base_load_s"]))

before = answers(base, "before training")
log["heldout_loss_before"] = heldout_loss(base)

# ---------------------------------------------------------------- 2. attach LoRA
from peft import LoraConfig, PeftModel, get_peft_model, prepare_model_for_kbit_training
if mode == "4bit":
    base = prepare_model_for_kbit_training(base)
names = {n.split(".")[-1] for n, m in base.named_modules()
         if isinstance(m, torch.nn.Linear) and "visual" not in n and "vision" not in n}
targets = sorted(names & {"q_proj", "k_proj", "v_proj", "o_proj"}) or sorted(names - {"lm_head"})[:6]
log["linear_leaf_names"] = sorted(names)[:40]
log["target_modules"] = targets
model = get_peft_model(base, LoraConfig(r=a.rank, lora_alpha=2 * a.rank, lora_dropout=0.1,
                                        target_modules=targets, task_type="CAUSAL_LM"))
tr = sum(p.numel() for p in model.parameters() if p.requires_grad)
al = sum(p.numel() for p in model.parameters())
log.update(trainable_params=tr, total_params=al, trainable_pct=round(100 * tr / al, 4))
say("LoRA on %s: %d trainable of %d (%.3f%%)" % (targets, tr, al, 100 * tr / al))

# ---------------------------------------------------------------- 3. train
opt = torch.optim.AdamW([p for p in model.parameters() if p.requires_grad], lr=a.lr)
torch.cuda.reset_peak_memory_stats()
losses, val_losses, t = [], [], time.time()
adir = os.path.join(a.out, "adapter")
best, best_ep = float("inf"), 0
g = torch.Generator().manual_seed(0)
for ep in range(a.epochs):
    model.train()
    ep_loss = 0.0
    for i in torch.randperm(len(train), generator=g).tolist():
        loss = model(**encode(train[i])).loss
        loss.backward()
        opt.step(); opt.zero_grad(set_to_none=True)
        ep_loss += loss.item()
    losses.append(round(ep_loss / len(train), 4))
    v = heldout_loss(model)
    val_losses.append(v)
    say("epoch %d mean train loss %.4f | held-out loss %.4f" % (ep + 1, losses[-1], v))
    if v < best:            # keep the adapter from the best held-out epoch, not the last one
        best, best_ep = v, ep + 1
        model.save_pretrained(adir)
log.update(train_s=round(time.time() - t, 1), train_steps=a.epochs * len(train), epoch_losses=losses, heldout_losses=val_losses, best_epoch=best_ep,
           train_peak_gpu_gib=round(torch.cuda.max_memory_allocated() / 2**30, 2))
say("trained %d steps in %.1fs, peak GPU %.2f GiB" % (log["train_steps"], log["train_s"], log["train_peak_gpu_gib"]))

# ---------------------------------------------------------------- 4. save
log["adapter_mb"] = round(sum(os.path.getsize(os.path.join(adir, f)) for f in os.listdir(adir)) / 2**20, 2)
say("adapter saved: %.1f MB" % log["adapter_mb"])
log["heldout_loss_after_in_memory"] = best     # the saved (best-epoch) adapter

# ---------------------------------------------------------------- 5. reload on a fresh base
del model, base, opt
import gc
gc.collect(); torch.cuda.empty_cache()
fresh = load_base(mode)
reloaded = PeftModel.from_pretrained(fresh, adir)
after = answers(reloaded, "after reload")
log["heldout_loss_after_reload"] = heldout_loss(reloaded)
log["reload_matches_in_memory"] = abs(log["heldout_loss_after_reload"] - log["heldout_loss_after_in_memory"]) < 0.02
def poweroff(rows_):
    saf = [o for o in rows_ if o["category"] == "safety"]
    hit = sum(any(w in o["answer"].lower() for w in (" off", "disconnect", "unplug", "stop")) for o in saf)
    return "%d/%d" % (hit, len(saf))


log["safety_says_power_off_before"] = poweroff(before)
log["safety_says_power_off_after"] = poweroff(after)
say("held-out safety replies that say to power off / stop: before %s, after %s" % (
    log["safety_says_power_off_before"], log["safety_says_power_off_after"]))
for b, c in zip(before, after):
    if b["category"] == "safety":
        print("SAFETY Q: %s | before: %r | after: %r" % (b["question"], b["answer"][:200], c["answer"][:200]))
log["asks_question_before"] = sum("?" in o["answer"] for o in before)
log["asks_question_after"] = sum("?" in o["answer"] for o in after)
log["total_s"] = round(time.time() - T0, 1)
json.dump(dict(log=log, before=before, after=after), open(os.path.join(a.out, "qlora_result.json"), "w"),
          indent=1, ensure_ascii=False)
say("held-out loss: before %.4f -> after (in memory) %.4f -> after reload %.4f" % (
    log["heldout_loss_before"], log["heldout_loss_after_in_memory"], log["heldout_loss_after_reload"]))
for b, c in list(zip(before, after))[:6:2] + list(zip(before, after))[6:13:3]:
    print("\nQ: %s\n  before: %r\n  after : %r\n  ref   : %r" % (b["question"], b["answer"][:220], c["answer"][:220], b["reference"][:220]))
say("DONE")
