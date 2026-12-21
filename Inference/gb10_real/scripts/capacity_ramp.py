"""Capacity ramp: how many students at once can this endpoint serve?

    python3 capacity_ramp.py --base-url http://127.0.0.1:8000/v1 --model M --label L --out capacity.json

Closed loop at 1, 2, 4, 8, 16, 24, 32, 48, 64 students. Each student asks a lab
question carrying a mixed-size slice of the same lab manual (128 to 8,192 tokens,
as in loadgen.py --workloads mixed), waits for the full streamed answer, then asks
again. Each step runs max(16, 2 x students) requests. The ramp stops early once
the slowest 5% wait for the first word passes --stop-ttft seconds or more than
10% of requests fail, so a slow model does not burn the whole job.
The site turns the curve into "max students" for whatever wait target the
reader picks, instead of one fixed threshold.
"""
import argparse, asyncio, json, random, time
from openai import AsyncOpenAI

FILLER = ("Lab 3 manual: build the voltage divider on the breadboard, connect the DC supply at 5.0 V "
          "with the current limit at 100 mA, measure Vout across R2 with the DMM in DC volts mode. ")
SIZES = [128, 512, 1024, 2048, 2048, 4096, 4096, 8192]
QS = ["Why is my DMM reading 0 mA?", "My Vout is half what I expect, what should I check?",
      "The scope shows a flat line, what next?", "My op-amp output is stuck at the rail.",
      "What does the current limit knob do?", "Both ends of my resistor read the same voltage."]


def prompt(rnd):
    n = rnd.choice(SIZES)
    return "Use ONLY this lab manual context:\n%s\n\nStudent question: %s" % ((FILLER * (n * 4 // len(FILLER) + 1))[: n * 4], rnd.choice(QS))


def pct(xs, p):
    xs = sorted(xs)
    return round(xs[min(len(xs) - 1, int(round(p * (len(xs) - 1))))], 3) if xs else None


async def one(cl, model, text, max_tokens, extra):
    t0 = time.perf_counter()
    ttft, toks = None, 0
    try:
        s = await cl.chat.completions.create(model=model, stream=True, max_tokens=max_tokens, temperature=0.3,
                                             messages=[{"role": "user", "content": text}], extra_body=extra or None)
        async for ch in s:
            if ch.choices and ch.choices[0].delta.content:
                if ttft is None:
                    ttft = time.perf_counter() - t0
                toks += 1
        return ttft if ttft is not None else time.perf_counter() - t0, time.perf_counter() - t0, toks, ""
    except Exception as e:
        return None, time.perf_counter() - t0, 0, type(e).__name__


async def step(cl, model, c, n, max_tokens, extra, seed):
    rnd = random.Random(seed)
    texts = [prompt(rnd) for _ in range(n)]
    out, it = [], iter(texts)
    t0 = time.perf_counter()

    async def worker():
        for t in it:
            out.append(await one(cl, model, t, max_tokens, extra))
    await asyncio.gather(*[worker() for _ in range(c)])
    wall = time.perf_counter() - t0
    ok = [r for r in out if not r[3]]
    return {"students": c, "n": n, "errors": len(out) - len(ok), "wall_s": round(wall, 2),
            "ttft_p50": pct([r[0] for r in ok], .5), "ttft_p95": pct([r[0] for r in ok], .95),
            "total_p50": pct([r[1] for r in ok], .5), "total_p95": pct([r[1] for r in ok], .95),
            "tok_s": round(sum(r[2] for r in ok) / wall, 1), "req_s": round(len(ok) / wall, 3)}


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-url", required=True); ap.add_argument("--model", required=True)
    ap.add_argument("--label", required=True); ap.add_argument("--out", required=True)
    ap.add_argument("--max-tokens", type=int, default=200)
    ap.add_argument("--steps", default="1,2,4,8,16,24,32,48,64")
    ap.add_argument("--stop-ttft", type=float, default=30.0)
    ap.add_argument("--extra", default="", help="JSON extra_body, e.g. reasoning effort")
    a = ap.parse_args()
    cl = AsyncOpenAI(base_url=a.base_url, api_key="not-needed", timeout=900)
    extra = json.loads(a.extra) if a.extra else None
    await one(cl, a.model, prompt(random.Random(0)), 16, extra)          # warm the shared prefix
    curve = []
    for c in [int(x) for x in a.steps.split(",")]:
        r = await step(cl, a.model, c, max(16, 2 * c), a.max_tokens, extra, 1000 + c)
        curve.append(r)
        print("[%s] %3d students: first-word p95 %6.2f s  full p95 %6.2f s  %6.1f tok/s  errors %d" % (
            a.label, c, r["ttft_p95"] or -1, r["total_p95"] or -1, r["tok_s"], r["errors"]), flush=True)
        json.dump({"label": a.label, "model": a.model, "max_tokens": a.max_tokens, "curve": curve}, open(a.out, "w"), indent=1)
        if (r["ttft_p95"] or 1e9) > a.stop_ttft or r["errors"] > 0.1 * r["n"]:
            print("[%s] stopping ramp at %d students" % (a.label, c), flush=True)
            break


asyncio.run(main())
