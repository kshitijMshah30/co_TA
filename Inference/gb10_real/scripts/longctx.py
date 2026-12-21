"""Long-context sweep: time to first word and decode speed as the prompt grows.

    python3 longctx.py --base-url http://127.0.0.1:8000/v1 --model M --label L --max-len 32768 --out longctx.json

For each prompt length (1K to the largest that fits) it sends 3 requests, each
with a random salt at the very start so the prefix cache cannot help: this
measures cold prefill. Prefill speed = prompt tokens / time to first token.
Decode speed = (output tokens - 1) / (total - time to first token).
"""
import argparse, json, random, time
from openai import OpenAI

ap = argparse.ArgumentParser()
ap.add_argument("--base-url", required=True); ap.add_argument("--model", required=True)
ap.add_argument("--label", required=True); ap.add_argument("--out", required=True)
ap.add_argument("--max-len", type=int, default=16384)
a = ap.parse_args()
cl = OpenAI(base_url=a.base_url, api_key="not-needed", timeout=1200)
FILL = "The lab manual describes measuring a divider output with a DMM in DC volts mode and checking R1 and R2 colour bands. "
rows = []
for L in [1024, 2048, 4096, 8192, 16384, 32768, 65536]:
    if L + 600 > a.max_len:
        break
    for k in range(3):
        salt = "Session %08x. " % random.getrandbits(32)
        text = salt + (FILL * (L * 4 // len(FILL) + 1))[: L * 4] + "\n\nIn two sentences, what is this lab about?"
        t0, ttft, n = time.perf_counter(), None, 0
        try:
            s = cl.chat.completions.create(model=a.model, stream=True, max_tokens=128, temperature=0,
                                           messages=[{"role": "user", "content": text}], stream_options={"include_usage": True})
            pt = None
            for ch in s:
                if ch.usage:
                    pt = ch.usage.prompt_tokens
                if ch.choices and ch.choices[0].delta.content:
                    if ttft is None:
                        ttft = time.perf_counter() - t0
                    n += 1
            tot = time.perf_counter() - t0
            r = {"target": L, "prompt_tokens": pt, "ttft_s": round(ttft, 3), "total_s": round(tot, 3), "out_chunks": n,
                 "prefill_tok_s": round((pt or L) / ttft, 1), "decode_tok_s": round((n - 1) / max(tot - ttft, 1e-6), 2) if n > 1 else None}
        except Exception as e:
            r = {"target": L, "error": "%s: %s" % (type(e).__name__, str(e)[:120])}
        rows.append(r)
        print("[%s] %s" % (a.label, r), flush=True)
    json.dump({"label": a.label, "model": a.model, "rows": rows}, open(a.out, "w"), indent=1)
