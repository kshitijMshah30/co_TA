"""Task 2/3 single-request profiler: startup-vs-warm and short / code / long prompts.

Streams each request from any OpenAI-compatible endpoint and records TTFT, total
time, exact prompt/completion tokens (server usage), decode tok/s, and GPU
utilisation + engine memory sampled from nvidia-smi while the request runs.
Python 3.9 compatible; needs only `openai`.
"""
import argparse, json, statistics, subprocess, threading, time
from openai import OpenAI

FILLER = ("Manual excerpt: Place R1 = 1.0 kOhm between the supply rail and node A. "
          "Place R2 = 2.2 kOhm between node A and ground. Vout is measured at node A "
          "relative to ground with the DMM in DC voltage mode sharing a common ground. ")
PROMPTS = {
    "short": ("Which DMM port should the red probe be in for current measurement? "
              "Answer as a lab TA with one hint.", 64),
    "code": ("Write a Python function divider_vout(vin, r1, r2) that returns the output "
             "voltage of a resistive voltage divider, with a docstring and input "
             "validation, then show one example call.", 256),
    "long": ("You are a lab TA. Use ONLY this lab manual context:\n" + (FILLER * 110) +
             "\n\nStudent question: My measured Vout is 1.56 V but the manual expects "
             "3.44 V. What should I check first?\nGuide with a hint, never the final answer.", 128),
}


def smi(query, kind="gpu"):
    try:
        out = subprocess.run(["nvidia-smi", "--query-%s=%s" % (kind, query),
                              "--format=csv,noheader,nounits"], capture_output=True,
                             text=True, timeout=5).stdout
        return [float(x) for x in out.split() if x.replace(".", "", 1).isdigit()]
    except Exception:
        return []


class Sampler(threading.Thread):
    def __init__(self):
        super().__init__(daemon=True)
        self.util, self.mem, self.stop = [], [], False

    def run(self):
        while not self.stop:
            u = smi("utilization.gpu")
            m = smi("used_memory", "compute-apps")
            if u:
                self.util.append(u[0])
            if m:
                self.mem.append(sum(m))
            time.sleep(0.25)


def one(client, model, prompt, max_tokens):
    s = Sampler()
    s.start()
    t0 = time.perf_counter()
    ttft, chunks, usage, text = None, 0, None, []
    stream = client.chat.completions.create(
        model=model, stream=True, max_tokens=max_tokens, temperature=0.0,
        stream_options={"include_usage": True},
        messages=[{"role": "user", "content": prompt}])
    for ch in stream:
        if getattr(ch, "usage", None):
            usage = ch.usage
        if ch.choices and ch.choices[0].delta.content:
            if ttft is None:
                ttft = time.perf_counter() - t0
            chunks += 1
            text.append(ch.choices[0].delta.content)
    total = time.perf_counter() - t0
    s.stop = True
    s.join(timeout=2)
    out_tok = usage.completion_tokens if usage else chunks
    dec = (out_tok - 1) / max(total - (ttft or 0), 1e-9) if out_tok > 1 else 0
    return dict(ttft_s=round(ttft or 0, 4), total_s=round(total, 4),
                prompt_tokens=usage.prompt_tokens if usage else None,
                out_tokens=out_tok, stream_chunks=chunks, decode_tok_s=round(dec, 2),
                gpu_util_mean=round(statistics.mean(s.util), 1) if s.util else None,
                gpu_util_max=max(s.util) if s.util else None,
                engine_mem_mib=max(s.mem) if s.mem else None,
                text="".join(text))


def med(runs, k):
    vals = [r[k] for r in runs if r[k] is not None]
    return round(statistics.median(vals), 3) if vals else None


ap = argparse.ArgumentParser()
ap.add_argument("--base-url", required=True)
ap.add_argument("--model", required=True)
ap.add_argument("--engine", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--warm-reps", type=int, default=3)
a = ap.parse_args()
c = OpenAI(base_url=a.base_url, api_key="not-needed", timeout=600)
res = {"engine": a.engine, "model": a.model,
       "idle_engine_mem_mib": sum(smi("used_memory", "compute-apps")), "profiles": {}}
KEYS = ("ttft_s", "total_s", "prompt_tokens", "out_tokens", "decode_tok_s",
        "gpu_util_mean", "gpu_util_max", "engine_mem_mib")
for i, (name, (prompt, mt)) in enumerate(PROMPTS.items()):
    runs = [one(c, a.model, prompt, mt) for _ in range(1 + a.warm_reps)]
    cold, warm = runs[0], runs[1:]
    w = {k: med(warm, k) for k in KEYS}
    res["profiles"][name] = {
        "first_request": {k: v for k, v in cold.items() if k != "text"},
        "first_request_is_first_after_startup": i == 0,
        "warm_median": w,
        "sample_output": warm[-1]["text"][:600]}
    print("[%s] %-5s first: ttft %.2fs total %.2fs | warm: ttft %.3fs total %.2fs "
          "in=%s out=%s %.1f tok/s gpu %s%% mem %s MiB" % (
              a.engine, name, cold["ttft_s"], cold["total_s"], w["ttft_s"], w["total_s"],
              w["prompt_tokens"], w["out_tokens"], w["decode_tok_s"], w["gpu_util_mean"],
              w["engine_mem_mib"]), flush=True)
json.dump(res, open(a.out, "w"), indent=1)
