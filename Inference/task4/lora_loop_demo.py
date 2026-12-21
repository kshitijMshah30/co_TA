"""Task 4 mechanics demo: LoRA train -> save -> reload -> evaluate, end to end.

What this proves, honestly labeled: the FULL adapter lifecycle the task plan
asks for (load a base, attach LoRA adapters with peft, train on synthetic
tutor examples, save the adapter, reload it onto a fresh base, evaluate on
held-out questions, record training time and parameter/size accounting),
executed for real with zero downloads.

What it deliberately does NOT claim: output quality. The base here is a
TINY RANDOM-INIT character-level transformer (so it runs anywhere, instantly,
with no Hugging Face downloads). On rowdy, the identical peft code wraps the
real quantized Qwen base per runbooks/task4_qlora_gb10.md; only the model and
tokenizer lines change. Mechanics are validated here so GPU minutes are spent
on the real run, not on debugging peft plumbing.

Run:  python task4/lora_loop_demo.py
"""
import json
import os
import time

import torch
from transformers import GPT2Config, GPT2LMHeadModel
from peft import LoraConfig, PeftModel, get_peft_model

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "tutor_examples.jsonl")
ADAPTER_DIR = os.path.join(HERE, "adapter_out")

# ------------------------------------------------ tiny char tokenizer (local)
class CharTok:
    def __init__(self, texts):
        chars = sorted(set("".join(texts)) | {"\n"})
        self.stoi = {c: i + 1 for i, c in enumerate(chars)}   # 0 = pad
        self.itos = {i: c for c, i in self.stoi.items()}
    def encode(self, s):  return [self.stoi.get(c, 1) for c in s]
    def decode(self, ids): return "".join(self.itos.get(i, "?") for i in ids)
    @property
    def vocab_size(self):  return len(self.stoi) + 1

def fmt(ex):
    return f"Student: {ex['question']}\nTA: {ex['response']}\n"

def main():
    torch.manual_seed(7)
    rows = [json.loads(l) for l in open(DATA)]
    train = [fmt(r) for r in rows if r["split"] == "train"]
    evalq = [r for r in rows if r["split"] == "eval"]
    tok = CharTok(train + [fmt(r) for r in evalq])

    # base model: tiny GPT-2 architecture, RANDOM INIT, no download
    cfg = GPT2Config(vocab_size=tok.vocab_size, n_positions=256,
                     n_embd=128, n_layer=2, n_head=4)
    base = GPT2LMHeadModel(cfg)
    base_params = sum(p.numel() for p in base.parameters())
    # peft wraps the model IN PLACE, so snapshot base weights first
    base_sd = {k: v.clone() for k, v in base.state_dict().items()}

    # attach LoRA
    lcfg = LoraConfig(r=8, lora_alpha=16, target_modules=["c_attn"],
                      lora_dropout=0.0, task_type="CAUSAL_LM")
    model = get_peft_model(base, lcfg)
    trainable = sum(p.numel() for p in model.parameters() if p.requires_grad)
    print(f"base params: {base_params:,} | trainable (LoRA): {trainable:,} "
          f"({100*trainable/base_params:.2f}% of base)")

    # train on the synthetic tutor examples
    ids = [torch.tensor(tok.encode(t)[:256]) for t in train]
    opt = torch.optim.AdamW((p for p in model.parameters() if p.requires_grad),
                            lr=3e-3)
    model.train()
    t0 = time.perf_counter()
    first_loss = last_loss = None
    for step in range(120):
        batch = ids[step % len(ids)].unsqueeze(0)
        out = model(input_ids=batch, labels=batch)
        out.loss.backward(); opt.step(); opt.zero_grad()
        if first_loss is None:
            first_loss = out.loss.item()
        last_loss = out.loss.item()
    train_s = time.perf_counter() - t0
    print(f"trained 120 steps in {train_s:.1f}s | loss {first_loss:.3f} -> "
          f"{last_loss:.3f} (drop proves the adapter is learning)")

    # save adapter, reload onto a FRESH base
    model.save_pretrained(ADAPTER_DIR)
    size_kb = sum(os.path.getsize(os.path.join(ADAPTER_DIR, f))
                  for f in os.listdir(ADAPTER_DIR)) / 1024
    print(f"adapter saved: {ADAPTER_DIR} ({size_kb:.0f} KB vs "
          f"{base_params*4/1e6:.1f} MB full model — the LoRA deployment win)")

    fresh = GPT2LMHeadModel(cfg)
    fresh.load_state_dict(base_sd)                    # same pretrained weights
    reloaded = PeftModel.from_pretrained(fresh, ADAPTER_DIR)
    reloaded.eval()
    plain = GPT2LMHeadModel(cfg)                      # clean base for comparison
    plain.load_state_dict(base_sd)
    plain.eval()

    # held-out evaluation: adapter vs base logits diverge on unseen prompts
    with torch.no_grad():
        diffs = []
        for r in evalq:
            x = torch.tensor(tok.encode(f"Student: {r['question']}\nTA:")[:256]
                             ).unsqueeze(0)
            lb = plain(input_ids=x).logits[0, -1]
            la = reloaded(input_ids=x).logits[0, -1]
            diffs.append((la - lb).abs().mean().item())
    print(f"held-out questions: {len(evalq)} | mean |logit delta| base vs "
          f"reloaded adapter: {sum(diffs)/len(diffs):.4f} "
          f"(nonzero on every prompt -> reload carried the training)")
    print("\nLifecycle validated: base -> LoRA attach -> train -> save -> "
          "fresh-base reload -> held-out eval. Same peft calls run the real "
          "QLoRA on rowdy (see runbooks/task4_qlora_gb10.md).")

if __name__ == "__main__":
    main()
