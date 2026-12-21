import faulthandler, sys, time
faulthandler.dump_traceback_later(40, repeat=True, file=sys.stderr)
t0 = time.time()
def say(m): print(f"[{time.time()-t0:7.2f}s] {m}", flush=True)
import torch
say(f"torch {torch.__version__} cuda_build={torch.version.cuda} archs={torch.cuda.get_arch_list() if torch.cuda.is_available() else None}")
say(f"available={torch.cuda.is_available()} dev={torch.cuda.get_device_name(0)} cap={torch.cuda.get_device_capability(0)}")
x = torch.randn(4096, 4096, device="cuda"); say("randn on cuda ok")
y = (x @ x).sum().item(); say(f"matmul ok {y:.1f}")
x = x.to(torch.bfloat16); y = (x @ x).float().sum().item(); say("bf16 matmul ok")
c = torch.randn(1 << 28).to("cuda"); torch.cuda.synchronize(); say("1GB cpu->gpu copy ok")
say("DONE")
