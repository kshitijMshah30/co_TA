"""Image load test: one photo-sized image per request at 1 / 4 / 8 students at once.

Sends the same JPEG (default 1280x960, the size of a phone photo downscaled for
upload) with a lab question, streaming, and reports time to first token, total
time and input tokens per concurrency level. Python 3.9 compatible.
"""
import argparse, asyncio, base64, json, time
from openai import AsyncOpenAI

QUESTIONS = ["Here is my breadboard. Why might my DMM read 0 mA?",
             "Look at my wiring. What should I check first if Vout is too low?",
             "Does anything in this photo look unsafe or wrong? Give one hint."]


def pct(v, p):
    v = sorted(v)
    return round(v[min(len(v) - 1, int(round(p * (len(v) - 1))))], 3) if v else None


async def one(client, model, url, q, max_tokens):
    t0 = time.perf_counter()
    ttft, usage, n = None, None, 0
    try:
        stream = await client.chat.completions.create(
            model=model, stream=True, max_tokens=max_tokens, temperature=0.0,
            stream_options={"include_usage": True},
            messages=[{"role": "system", "content": "You are a lab TA. Give one short hint, never the final answer."},
                      {"role": "user", "content": [{"type": "image_url", "image_url": {"url": url}},
                                                   {"type": "text", "text": q}]}])
        async for ch in stream:
            if getattr(ch, "usage", None):
                usage = ch.usage
            if ch.choices and ch.choices[0].delta.content:
                if ttft is None:
                    ttft = time.perf_counter() - t0
                n += 1
        return dict(ok=True, ttft=ttft or 0, total=time.perf_counter() - t0,
                    prompt_tokens=usage.prompt_tokens if usage else None,
                    out_tokens=usage.completion_tokens if usage else n)
    except Exception as e:
        return dict(ok=False, error="%s: %s" % (type(e).__name__, str(e)[:200]), total=time.perf_counter() - t0)


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-url", required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--label", required=True)
    ap.add_argument("--image", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--per-level", type=int, default=16)
    ap.add_argument("--max-tokens", type=int, default=80)
    a = ap.parse_args()
    raw = open(a.image, "rb").read()
    url = "data:image/jpeg;base64," + base64.b64encode(raw).decode()
    client = AsyncOpenAI(base_url=a.base_url, api_key="not-needed", timeout=600)
    res = {"label": a.label, "model": a.model, "image_bytes": len(raw), "levels": []}
    await one(client, a.model, url, QUESTIONS[0], 20)          # warm-up, not counted
    for conc in (1, 4, 8):
        sem = asyncio.Semaphore(conc)

        async def gated(i):
            async with sem:
                return await one(client, a.model, url, QUESTIONS[i % len(QUESTIONS)], a.max_tokens)
        t0 = time.perf_counter()
        rs = await asyncio.gather(*[gated(i) for i in range(a.per_level)])
        ok = [r for r in rs if r["ok"]]
        lvl = dict(at_once=conc, n=len(rs), errors=len(rs) - len(ok),
                   ttft_p50=pct([r["ttft"] for r in ok], .5), ttft_p95=pct([r["ttft"] for r in ok], .95),
                   total_p50=pct([r["total"] for r in ok], .5), total_p95=pct([r["total"] for r in ok], .95),
                   prompt_tokens=ok[0]["prompt_tokens"] if ok else None,
                   first_error=next((r["error"] for r in rs if not r["ok"]), ""))
        res["levels"].append(lvl)
        print("[%s] image %d at once: n=%d errors=%d | first token p50 %s p95 %s s | total p50 %s p95 %s s | %s tokens in %s" % (
            a.label, conc, lvl["n"], lvl["errors"], lvl["ttft_p50"], lvl["ttft_p95"], lvl["total_p50"], lvl["total_p95"],
            lvl["prompt_tokens"], ("| " + lvl["first_error"][:160]) if lvl["first_error"] else ""), flush=True)
    json.dump(res, open(a.out, "w"), indent=1)

asyncio.run(main())
