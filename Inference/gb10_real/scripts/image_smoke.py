"""Multimodal smoke + timing: one image per request against an OpenAI-compatible endpoint.

Builds a synthetic 448x448 PNG in pure Python (four coloured quadrants, no PIL
needed), sends it as a base64 data URL, checks the model actually sees it, and
times single requests and a concurrency-4 burst (the brief's image target is
p95 < 5 s for one image at concurrency 4). Python 3.9 compatible.
"""
import argparse, asyncio, base64, json, struct, time, zlib
from openai import AsyncOpenAI


def png(size=448):
    half = size // 2
    red, green, blue, yellow = b"\xe0\x20\x20", b"\x20\xb0\x40", b"\x20\x40\xe0", b"\xf0\xd0\x20"
    rows = []
    for y in range(size):
        left, right = (red, green) if y < half else (blue, yellow)
        rows.append(b"\x00" + left * half + right * half)

    def chunk(tag, data):
        body = tag + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xffffffff)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(b"".join(rows), 9)) + chunk(b"IEND", b""))


async def one(client, model, url, max_tokens):
    t0 = time.perf_counter()
    ttft, usage, text = None, None, []
    stream = await client.chat.completions.create(
        model=model, stream=True, max_tokens=max_tokens, temperature=0.0,
        stream_options={"include_usage": True},
        messages=[{"role": "user", "content": [
            {"type": "image_url", "image_url": {"url": url}},
            {"type": "text", "text": "This image has four coloured quadrants. Name the colour of "
                                     "each quadrant (top-left, top-right, bottom-left, bottom-right)."}]}])
    async for ch in stream:
        if getattr(ch, "usage", None):
            usage = ch.usage
        if ch.choices and ch.choices[0].delta.content:
            if ttft is None:
                ttft = time.perf_counter() - t0
            text.append(ch.choices[0].delta.content)
    return dict(ttft_s=round(ttft or 0, 3), total_s=round(time.perf_counter() - t0, 3),
                prompt_tokens=usage.prompt_tokens if usage else None,
                out_tokens=usage.completion_tokens if usage else None, text="".join(text))


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-url", required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--engine", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--max-tokens", type=int, default=48)
    a = ap.parse_args()
    c = AsyncOpenAI(base_url=a.base_url, api_key="not-needed", timeout=600)
    url = "data:image/png;base64," + base64.b64encode(png()).decode()
    res = {"engine": a.engine, "model": a.model, "max_tokens": a.max_tokens}
    try:
        first = await one(c, a.model, url, a.max_tokens)
        warm = [await one(c, a.model, url, a.max_tokens) for _ in range(3)]
        sem = asyncio.Semaphore(4)

        async def gated():
            async with sem:
                return await one(c, a.model, url, a.max_tokens)
        burst = await asyncio.gather(*[gated() for _ in range(12)])
        tot = sorted(r["total_s"] for r in burst)
        ttf = sorted(r["ttft_s"] for r in burst)
        low = first["text"].lower()
        res.update(ok=True, first=first, warm=warm,
                   colours_named=[k for k in ("red", "green", "blue", "yellow") if k in low],
                   conc4=dict(n=len(burst), ttft_p50=ttf[len(ttf) // 2], ttft_max=ttf[-1],
                              total_p50=tot[len(tot) // 2], total_max=tot[-1]))
        print("[%s] image: first ttft %.2fs total %.2fs | warm ttft %.2fs total %.2fs | in=%s out=%s" % (
            a.engine, first["ttft_s"], first["total_s"], warm[-1]["ttft_s"], warm[-1]["total_s"],
            first["prompt_tokens"], first["out_tokens"]))
        print("[%s] image conc=4 n=12: ttft p50 %.2fs max %.2fs | total p50 %.2fs max %.2fs" % (
            a.engine, res["conc4"]["ttft_p50"], res["conc4"]["ttft_max"],
            res["conc4"]["total_p50"], res["conc4"]["total_max"]))
        print("[%s] answer: %r  colours named: %s" % (a.engine, first["text"][:300], res["colours_named"]))
    except Exception as e:
        res.update(ok=False, error="%s: %s" % (type(e).__name__, str(e)[:600]))
        print("[%s] image request FAILED: %s" % (a.engine, res["error"]))
    json.dump(res, open(a.out, "w"), indent=1)

asyncio.run(main())
