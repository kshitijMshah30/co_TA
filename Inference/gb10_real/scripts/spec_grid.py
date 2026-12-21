"""Speculative-decoding grid: one server (one speculative setting) measured across load, temperature and answer style.

    python3 spec_grid.py --base-url http://127.0.0.1:8000/v1 --model M --label 9b-sg-mtp2 --out spec_grid.json

For every cell (students at once x temperature x answer style) each student asks for a
fixed 256-token answer (min_tokens = max_tokens, so every setting does the same work),
two rounds closed loop. Per cell we keep wall time, aggregate tokens/s, the median
per-student decode speed and, from the engine's /metrics counters, how many drafted
tokens were accepted during that cell. Run it once per speculative setting (none, MTP
1-4, n-gram, EAGLE-3) on the same model and the site divides each cell by the no-spec
cell to get the speedup surface.
"""
import argparse, asyncio, json, re, time, urllib.request
from openai import AsyncOpenAI

STYLES = {
    # calculation: formula-heavy, repetitive tokens, the case speculation likes
    "calc": "Work through this step by step with every equation written out: a 5.0 V supply feeds R1 = 2.2 kOhm in series with "
            "R2 = 3.3 kOhm. Find the current, the voltage across each resistor and the power in each, then check KVL.",
    # explanation: free prose, harder to predict
    "explain": "Explain to a first-year student, in plain sentences without equations, why an oscilloscope probe has a 10x setting, "
               "what goes wrong when the probe and scope settings disagree, and how to tell from the screen.",
}
CONC = [1, 2, 4, 8, 16, 32]
TEMPS = [0.0, 0.7]
TOK = 256


def counters(url):
    try:
        txt = urllib.request.urlopen(url, timeout=10).read().decode()
    except Exception:
        return {}
    out = {}
    for k in ("num_accepted_tokens", "num_draft_tokens", "num_drafts"):
        m = re.findall(r"^vllm:spec_decode_%s_total(?:\{[^}]*\})?\s+([\d.e+]+)" % k, txt, re.M)
        out[k] = sum(float(x) for x in m) if m else None
    return out


async def one(cl, model, text, temp):
    t0 = time.perf_counter()
    first, toks = None, 0
    s = await cl.chat.completions.create(model=model, stream=True, max_tokens=TOK, temperature=temp,
                                         messages=[{"role": "user", "content": text}],
                                         extra_body={"min_tokens": TOK, "ignore_eos": True}, stream_options={"include_usage": True})
    async for ev in s:
        if ev.usage:
            toks = ev.usage.completion_tokens
        if ev.choices and ev.choices[0].delta.content and first is None:
            first = time.perf_counter()
    end = time.perf_counter()
    return toks, (toks - 1) / (end - first) if first and toks > 1 and end > first else None


async def cell(cl, model, text, temp, n):
    t0 = time.perf_counter()
    res = []

    async def student():
        for _ in range(2):
            res.append(await one(cl, model, text, temp))
    await asyncio.gather(*[student() for _ in range(n)])
    wall = time.perf_counter() - t0
    speeds = sorted(r[1] for r in res if r[1])
    return dict(requests=len(res), wall_s=round(wall, 2), tokens=sum(r[0] for r in res),
                agg_tok_s=round(sum(r[0] for r in res) / wall, 1),
                user_tok_s=round(speeds[len(speeds) // 2], 1) if speeds else None)


async def main(a):
    cl = AsyncOpenAI(base_url=a.base_url, api_key="x", timeout=600)
    murl = a.base_url.rsplit("/v1", 1)[0] + "/metrics"
    await cell(cl, a.model, STYLES["calc"], 0.0, 2)                 # warm-up (compile, prefix cache)
    cells = []
    for style, text in STYLES.items():
        for temp in TEMPS:
            for n in CONC:
                c0 = counters(murl)
                r = await cell(cl, a.model, text, temp, n)
                c1 = counters(murl)
                d = {k: (c1[k] - c0[k]) if c0.get(k) is not None and c1.get(k) is not None else None for k in c0}
                r.update(style=style, temp=temp, students=n,
                         acceptance=round(d["num_accepted_tokens"] / d["num_draft_tokens"], 4) if d.get("num_draft_tokens") else None,
                         accepted_per_draft=round(d["num_accepted_tokens"] / d["num_drafts"], 3) if d.get("num_drafts") else None)
                cells.append(r)
                print("%-8s t=%.1f n=%-3d agg %7.1f tok/s  user %6s tok/s  acc %s" % (style, temp, n, r["agg_tok_s"], r["user_tok_s"], r["acceptance"]), flush=True)
                json.dump({"label": a.label, "model": a.model, "tokens_per_answer": TOK, "cells": cells}, open(a.out, "w"), indent=1)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-url", required=True); ap.add_argument("--model", required=True)
    ap.add_argument("--label", required=True); ap.add_argument("--out", required=True)
    asyncio.run(main(ap.parse_args()))
