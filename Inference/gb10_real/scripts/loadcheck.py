import faulthandler, sys, time
faulthandler.dump_traceback_later(60, repeat=True, file=sys.stderr)
t0 = time.time()
def say(m): print(f"[{time.time()-t0:7.2f}s] {m}", flush=True)
import torch, transformers
from transformers import AutoModelForCausalLM, AutoTokenizer
say(f"imports ok torch {torch.__version__} transformers {transformers.__version__}")
p = sys.argv[1]
tok = AutoTokenizer.from_pretrained(p, local_files_only=True); say("tokenizer ok")
m = AutoModelForCausalLM.from_pretrained(p, dtype=torch.bfloat16, device_map="cuda", local_files_only=True).eval()
say(f"model loaded, gpu mem {torch.cuda.memory_allocated()/1e9:.2f} GB")
msgs = [{"role": "user", "content": "In one sentence, what does a DMM measure?"}]
ids = tok.apply_chat_template(msgs, add_generation_prompt=True, return_tensors="pt", return_dict=True).to("cuda")
say("first generate start")
o = m.generate(**ids, max_new_tokens=32, do_sample=False); say("first generate done")
t = time.time(); o = m.generate(**ids, max_new_tokens=32, do_sample=False); dt = time.time() - t
n = o.shape[1] - ids["input_ids"].shape[1]
say(f"warm generate {n} tok in {dt:.2f}s = {n/dt:.1f} tok/s")
print(repr(tok.decode(o[0][ids["input_ids"].shape[1]:], skip_special_tokens=True)), flush=True)
say("DONE")
