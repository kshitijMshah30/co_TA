"""Isolate: does copying an mmap'd file-backed tensor to the GPU hang, and does it depend on the filesystem?"""
import faulthandler, sys, time, glob, os
faulthandler.dump_traceback_later(90, exit=True, file=sys.stderr)
t0 = time.time()
def say(m): print(f"[{time.time()-t0:7.2f}s] {m}", flush=True)
import torch
from safetensors import safe_open
from safetensors.torch import load_file
f = sorted(glob.glob(os.path.join(sys.argv[1], "*.safetensors")))[0]
mode = sys.argv[2]
say(f"file={f} mode={mode}")
torch.zeros(1, device="cuda"); say("cuda init ok")
if mode == "mmap":          # what transformers/vLLM do by default
    with safe_open(f, "pt", device="cpu") as h:
        k = list(h.keys())[:20]
        for i, n in enumerate(k):
            t = h.get_tensor(n); g = t.to("cuda"); torch.cuda.synchronize()
            if i < 3: say(f"  {n} {tuple(t.shape)} -> cuda ok")
    say(f"mmap->cuda ok for {len(k)} tensors")
elif mode == "clone":       # touch pages into anonymous RAM first, then copy
    with safe_open(f, "pt", device="cpu") as h:
        k = list(h.keys())[:20]
        for n in k:
            g = h.get_tensor(n).clone().to("cuda")
        torch.cuda.synchronize()
    say(f"mmap->clone->cuda ok for {len(k)} tensors")
elif mode == "read":        # no mmap at all
    from safetensors.torch import load
    d = load(open(f, "rb").read()); say(f"read() {len(d)} tensors into RAM")
    for n in list(d)[:20]: g = d[n].to("cuda")
    torch.cuda.synchronize(); say("read->cuda ok")
say("DONE")
