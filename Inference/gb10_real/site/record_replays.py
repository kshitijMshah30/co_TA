"""Record real waves from the live demo server for the public page's replay mode.

    python3 record_replays.py http://<head node>:8080 replay/

Each scenario runs its sides at the same moment (separate GPUs), exactly as the live
page's race does, and saves every event with its time in ms since the side started.
Streamed text is merged per student into ~120 ms chunks to keep the files small.
"""
import json, os, sys, threading, time, urllib.request

BASE, OUT = sys.argv[1].rstrip("/"), sys.argv[2]
os.makedirs(OUT, exist_ok=True)
POOLS = json.load(urllib.request.urlopen(BASE + "/api/status", timeout=10))["pools"]
LIVE = {p["name"]: p for p in POOLS if p["ok"]}


def label(pool, model):
    p = LIVE[pool]
    eng = {"pytorch": "PyTorch", "trtllm": "TensorRT-LLM"}.get(p["engine"], "vLLM")
    return "%s · %s%s" % (model, eng, " · %d GPUs" % p["gpus"] if p["gpus"] > 1 else "")


SCEN = [
    ("01-section", "A lab section asks at once", "24 students, mixed questions and context sizes, Qwen3.5-4B on vLLM.",
     [("vllm-4b", "qwen3.5-4b")], dict(mode="burst", n=24, set="mixed", context_tokens="mixed", max_tokens="mixed")),
    ("02-vllm-vs-pytorch", "vLLM vs plain PyTorch", "Same 4B model, 8 students at once. PyTorch answers one at a time.",
     [("vllm-4b", "qwen3.5-4b"), ("pytorch-4b", "qwen3.5-4b")], dict(mode="burst", n=8, set="everyday", context_tokens=2048, max_tokens=120)),
    ("03-vllm-vs-trt", "vLLM vs TensorRT-LLM", "Qwen3.5-9B on both engines, 8 students, 2K lab context.",
     [("vllm-9b", "qwen3.5-9b"), ("trtllm-9b", "qwen3.5-9b")], dict(mode="burst", n=8, set="everyday", context_tokens=2048, max_tokens=200)),
    ("04-4b-vs-9b", "Fast 4B vs strong 9B FP8", "16 students with hard multi-step questions.",
     [("vllm-4b", "qwen3.5-4b"), ("vllm-9b-fp8", "qwen3.5-9b-fp8")], dict(mode="burst", n=16, set="hard", context_tokens=4096, max_tokens=200)),
    ("05-trickle", "Questions keep arriving", "2 new questions per second for 30 s, mixed sizes, Qwen3.5-4B.",
     [("vllm-4b", "qwen3.5-4b")], dict(mode="trickle", rate=2, duration=30, set="mixed", context_tokens="mixed", max_tokens="mixed")),
    ("06-structured", "Structured replies: safety and refusals", "8 students; replies are JSON with type, safety level and TA flag.",
     [("vllm-9b-fp8", "qwen3.5-9b-fp8")], dict(mode="burst", n=8, set="safety", context_tokens=2048, max_tokens=200, structured=True)),
    ("07-tutor", "Fine-tuned tutor vs base 4B", "The QLoRA tutor adapter against its own base, 8 direct-answer requests.",
     [("vllm-4b", "tutor"), ("vllm-4b", "qwen3.5-4b")], dict(mode="burst", n=8, set="direct", context_tokens=2048, max_tokens=160, structured=True)),
]


def run_side(body, events):
    req = urllib.request.Request(BASE + "/api/wave", data=json.dumps(body).encode(), headers={"content-type": "application/json"})
    t0, pend = time.perf_counter(), {}
    ms = lambda: int((time.perf_counter() - t0) * 1000)

    def flush(i):
        if i in pend:
            events.append({"type": "delta", "id": i, "text": pend[i][1], "t": pend[i][0]})
            del pend[i]

    with urllib.request.urlopen(req, timeout=900) as r:
        buf = b""
        for chunk in iter(lambda: r.read1(65536), b""):
            buf += chunk
            while b"\n\n" in buf:
                line, buf = buf.split(b"\n\n", 1)
                if not line.startswith(b"data: "):
                    continue
                ev, t = json.loads(line[6:]), ms()
                if ev["type"] == "delta":
                    if ev["id"] in pend and t - pend[ev["id"]][0] < 120:
                        pend[ev["id"]][1] += ev["text"]
                    else:
                        flush(ev["id"])
                        pend[ev["id"]] = [t, ev["text"]]
                    continue
                if ev["type"] in ("done", "wave_done"):
                    for i in list(pend) if ev["type"] == "wave_done" else [ev["id"]]:
                        flush(i)
                ev["t"] = t
                events.append(ev)


only = set(sys.argv[3:])
for key, title, blurb, sides, body in SCEN:
    if only and key not in only:
        continue
    if not all(p in LIVE and m in LIVE[p]["models"] for p, m in sides):
        print("skip", key, "(pool not live)")
        continue
    evs = [[] for _ in sides]
    th = [threading.Thread(target=run_side, args=(dict(body, pool=p, model=m, seed=2026), evs[i])) for i, (p, m) in enumerate(sides)]
    [t.start() for t in th]
    [t.join() for t in th]
    rec = {"title": title, "blurb": blurb, "settings": body,
           "sides": [{"label": label(p, m) + (" (tutor adapter)" if m == "tutor" else ""), "ch": i, "events": e} for i, ((p, m), e) in enumerate(zip(sides, evs))]}
    json.dump(rec, open(os.path.join(OUT, key + ".json"), "w"), ensure_ascii=False, separators=(",", ":"))
    summ = [next((e for e in s["events"] if e["type"] == "wave_done"), {}) for s in rec["sides"]]
    print(key, " | ".join("%s: n=%s err=%s ttft p50 %s p95 %s total p95 %s" % (s["label"], w.get("n"), w.get("errors"), w.get("ttft_p50"), w.get("ttft_p95"), w.get("total_p95")) for s, w in zip(rec["sides"], summ)))
    time.sleep(3)
