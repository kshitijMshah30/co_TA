"""NVFP4 post-training quantization (PTQ) and quantization-aware distillation (QAD) with NVIDIA ModelOpt.

    python3 qat_nvfp4.py --model /models/qwen3.5-4b --data tutor_examples_v4.jsonl --out ptq --steps 0
    python3 qat_nvfp4.py --model /models/qwen3.5-4b --data tutor_examples_v4.jsonl --out qad --steps 300

Both runs quantize the language model's MLP layers to NVFP4 (4-bit E2M1 values, one FP8
scale per 16 weights, plus a per-tensor FP32 scale) after calibrating on 64 training
prompts; attention, the vision tower and lm_head stay bf16. With --steps 0 that is plain PTQ. With
--steps N the fake-quantized student is then trained for N steps to match the bf16
teacher's next-token distribution (KL divergence on every token), which is NVIDIA's
recommended recipe for recovering NVFP4 accuracy: the student learns to live with the
rounding, not new behaviour. Held-out KL to the teacher is measured before and after.
The result is exported as a real NVFP4 Hugging Face checkpoint that vLLM serves directly.
"""
import argparse, copy, json, os, random, shutil, sys, time
import torch
import torch.nn.functional as F
import transformers
from transformers import AutoProcessor, AutoTokenizer

try:   # rowdy GB10: a memory-mapped safetensors tensor copied straight to cuda deadlocks; go through RAM
    import transformers.core_model_loading as cml

    def _materialize_copy(tensor, device=None, dtype=None):
        tensor = tensor[...].clone()
        return tensor.to(device=device, dtype=dtype) if (dtype is not None or device is not None) else tensor
    cml._materialize_copy = _materialize_copy
except Exception:
    pass
import modelopt
import modelopt.torch.quantization as mtq
from modelopt.torch.export import export_hf_checkpoint

ap = argparse.ArgumentParser()
ap.add_argument("--model", required=True); ap.add_argument("--data", required=True); ap.add_argument("--out", required=True)
ap.add_argument("--steps", type=int, default=300); ap.add_argument("--lr", type=float, default=1e-5)
ap.add_argument("--batch", type=int, default=4); ap.add_argument("--calib", type=int, default=64)
a = ap.parse_args()
os.makedirs(a.out, exist_ok=True)
T0 = time.time()
log = {"model": a.model, "steps": a.steps, "lr": a.lr, "batch": a.batch, "calib": a.calib, "torch": torch.__version__,
       "transformers": transformers.__version__, "modelopt": modelopt.__version__, "method": "PTQ" if a.steps == 0 else "QAD"}


def say(m):
    print("[%7.1fs] %s" % (time.time() - T0, m), flush=True)


def save_log():
    json.dump(log, open(os.path.join(a.out, "qat_result.json"), "w"), indent=1)


SYSTEM = ("You are a lab teaching assistant for an introductory circuits lab. Guide the student with ONE short hint or "
          "guiding question. Never state the final answer or a final numeric value. If there is a safety risk, tell them "
          "to power off and call the TA.")
tok = AutoTokenizer.from_pretrained(a.model)
rows = [json.loads(l) for l in open(a.data, encoding="utf-8") if l.strip()]


def encode(r):
    msgs = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": r["question"]}, {"role": "assistant", "content": r["response"]}]
    text = tok.apply_chat_template(msgs, tokenize=False, enable_thinking=False)
    return tok(text, return_tensors="pt", truncation=True, max_length=1024)["input_ids"][0]


train = [encode(r) for r in rows if r["split"] == "train"]
held = [encode(r) for r in rows if r["split"] != "train"]
random.Random(0).shuffle(train)
say("data: %d train, %d held-out sequences" % (len(train), len(held)))


def load():
    from transformers import AutoModelForImageTextToText
    # load into ordinary RAM, then move once: transformers' threaded loader copying straight to cuda
    # dies with "unspecified launch failure" on the GB10's unified memory
    m = AutoModelForImageTextToText.from_pretrained(a.model, dtype=torch.bfloat16).to("cuda")
    m.config.use_cache = False
    return m


def batches(seqs, bs):
    for i in range(0, len(seqs), bs):
        chunk = seqs[i:i + bs]
        L = max(len(s) for s in chunk)
        ids = torch.full((len(chunk), L), tok.pad_token_id or 0, dtype=torch.long)
        mask = torch.zeros((len(chunk), L), dtype=torch.long)
        for j, s in enumerate(chunk):
            ids[j, :len(s)] = s; mask[j, :len(s)] = 1
        yield ids.cuda(), mask.cuda()


def kl(student_logits, teacher_logits, mask):
    s = F.log_softmax(student_logits.float(), -1); t = F.log_softmax(teacher_logits.float(), -1)
    per_tok = (t.exp() * (t - s)).sum(-1)
    return (per_tok * mask).sum() / mask.sum()


@torch.no_grad()
def held_kl(student, teacher):
    tot, n = 0.0, 0
    for ids, mask in batches(held, 4):
        tot += kl(student(input_ids=ids, attention_mask=mask).logits, teacher(input_ids=ids, attention_mask=mask).logits, mask).item() * mask.sum().item()
        n += mask.sum().item()
    return round(tot / n, 5)


try:
    say("loading teacher (bf16) and student")
    teacher = load().eval()
    student = load()
    for p in teacher.parameters():
        p.requires_grad_(False)
    # NVFP4 on the MLP projections only (about two thirds of the weights), the layout NVIDIA uses for this
    # hybrid family; attention (full and Gated DeltaNet), vision tower and lm_head stay bf16.
    cfg = copy.deepcopy(mtq.NVFP4_DEFAULT_CFG)
    for pat in ("*self_attn*", "*linear_attn*", "*visual*", "*vision*", "*lm_head*", "*mtp*"):
        if isinstance(cfg["quant_cfg"], list):    # ModelOpt >= 0.4x: ordered rule list, later rules win
            cfg["quant_cfg"].append({"quantizer_name": pat, "enable": False})
        else:
            cfg["quant_cfg"][pat] = {"enable": False}

    def calib(m):
        for ids, mask in batches(train[: a.calib], 4):
            m(input_ids=ids, attention_mask=mask)
    say("calibrating NVFP4 on %d prompts" % a.calib)
    student = mtq.quantize(student, cfg, forward_loop=calib)
    nq = sum(1 for n, mod in student.named_modules() if n.endswith("weight_quantizer") and getattr(mod, "is_enabled", False))
    log["quantized_linears"] = nq
    log["held_kl_ptq"] = held_kl(student.eval(), teacher)
    say("PTQ done: %d linear layers in NVFP4, held-out KL to bf16 = %s" % (nq, log["held_kl_ptq"]))
    save_log()
    if a.steps:
        student.train()
        student.gradient_checkpointing_enable()
        opt = torch.optim.AdamW([p for p in student.parameters() if p.requires_grad], lr=a.lr, weight_decay=0.0)
        sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1.0, (s + 1) / 20) * max(0.1, 1 - s / a.steps))
        curve, step = [], 0
        while step < a.steps:
            random.shuffle(train)
            for ids, mask in batches(train, a.batch):
                with torch.no_grad():
                    tl = teacher(input_ids=ids, attention_mask=mask).logits
                loss = kl(student(input_ids=ids, attention_mask=mask).logits, tl, mask)
                loss.backward()
                torch.nn.utils.clip_grad_norm_(student.parameters(), 1.0)
                opt.step(); sched.step(); opt.zero_grad(set_to_none=True)
                step += 1
                if step % 10 == 0:
                    curve.append([step, round(loss.item(), 5)])
                    say("step %d/%d  train KL %.5f  mem %.1f GiB" % (step, a.steps, loss.item(), torch.cuda.max_memory_allocated() / 2**30))
                if step % 100 == 0 or step == a.steps:
                    student.eval(); hk = held_kl(student, teacher); student.train()
                    curve.append([step, None, hk]); say("step %d held-out KL %s" % (step, hk))
                if step >= a.steps:
                    break
        student.eval()
        log.update(train_curve=curve, held_kl_qad=held_kl(student, teacher))
        say("QAD done: held-out KL %s -> %s" % (log["held_kl_ptq"], log["held_kl_qad"]))
    log["peak_mem_gib"] = round(torch.cuda.max_memory_allocated() / 2**30, 1)
    del teacher; torch.cuda.empty_cache()
    student.gradient_checkpointing_disable() if a.steps else None
    student.config.use_cache = True
    ck = os.path.join(a.out, "checkpoint")
    say("exporting NVFP4 checkpoint to " + ck)
    with torch.inference_mode():
        export_hf_checkpoint(student, export_dir=ck)
    for f in os.listdir(a.model):   # tokenizer, chat template, processor configs
        if f.endswith((".json", ".jinja", ".txt", ".model")) and not f.startswith(("config", "model.safetensors")) and not os.path.exists(os.path.join(ck, f)):
            shutil.copy(os.path.join(a.model, f), ck)
    log["checkpoint_gib"] = round(sum(os.path.getsize(os.path.join(ck, f)) for f in os.listdir(ck)) / 2**30, 2)
    log["ok"] = True
    say("done: %s GiB" % log["checkpoint_gib"])
except Exception as e:
    import traceback
    traceback.print_exc()
    log.update(ok=False, error="%s: %s" % (type(e).__name__, str(e)[:400]))
log["total_s"] = round(time.time() - T0, 1)
save_log()
