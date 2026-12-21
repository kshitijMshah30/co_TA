"""OpenAI-compatible mock endpoint with a configurable latency profile.

Purpose: validate the ENTIRE client-side pipeline (loadgen, report, RAG demo)
before any GPU minute is spent. All numbers it produces are SYNTHETIC and are
labeled mock-a / mock-b, never vllm / trtllm.

Profiles simulate a serving engine's shape (TTFT that grows with load, decode
that slows as concurrency rises), so queueing knees appear in the report and
the analysis code can be proven correct.

Usage:
  python mock_engine.py --port 8001 --profile a   # faster TTFT, slower decode
  python mock_engine.py --port 8002 --profile b   # slower TTFT, faster decode
"""
import argparse
import asyncio
import json
import random
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.responses import StreamingResponse
import uvicorn

PROFILES = {
    "a": {"ttft": 0.10, "ttft_per_active": 0.030, "tok": 0.020, "tok_per_active": 0.0015},
    "b": {"ttft": 0.25, "ttft_per_active": 0.015, "tok": 0.014, "tok_per_active": 0.0022},
}
ACTIVE = {"n": 0}
WORDS = ("Think about what the ammeter needs to measure. Does current pass "
         "through it, or does it measure across two points? Check the probe "
         "port before rewiring anything, then compare against the manual "
         "excerpt provided in your context. ").split()

def make_app(profile):
    p = PROFILES[profile]
    app = FastAPI()

    def chunk(cid, delta, finish=None):
        return "data: " + json.dumps({
            "id": cid, "object": "chat.completion.chunk", "created": int(time.time()),
            "model": f"mock-{profile}",
            "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}) + "\n\n"

    @app.post("/v1/chat/completions")
    async def chat(req: Request):
        body = await req.json()
        n = min(int(body.get("max_tokens", 120) or 120), 400)
        cid = "chatcmpl-" + uuid.uuid4().hex[:10]
        if not body.get("stream"):
            text = " ".join(WORDS[i % len(WORDS)] for i in range(n))
            await asyncio.sleep(p["ttft"] + n * p["tok"])
            return {"id": cid, "object": "chat.completion",
                    "created": int(time.time()), "model": f"mock-{profile}",
                    "choices": [{"index": 0, "finish_reason": "stop",
                                 "message": {"role": "assistant", "content": text}}],
                    "usage": {"prompt_tokens": 0, "completion_tokens": n,
                              "total_tokens": n}}
        ACTIVE["n"] += 1
        async def gen():
            try:
                await asyncio.sleep(p["ttft"] + p["ttft_per_active"] * ACTIVE["n"]
                                    + random.uniform(0, 0.03))
                yield chunk(cid, {"role": "assistant", "content": ""})
                for i in range(n):
                    await asyncio.sleep(p["tok"] + p["tok_per_active"] * ACTIVE["n"])
                    yield chunk(cid, {"content": WORDS[i % len(WORDS)] + " "})
                yield chunk(cid, {}, "stop")
                yield "data: [DONE]\n\n"
            finally:
                ACTIVE["n"] -= 1
        return StreamingResponse(gen(), media_type="text/event-stream")

    @app.get("/v1/models")
    async def models():
        return {"object": "list", "data": [{"id": f"mock-{profile}", "object": "model"}]}
    return app

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8001)
    ap.add_argument("--profile", choices=list(PROFILES), default="a")
    a = ap.parse_args()
    uvicorn.run(make_app(a.profile), host="127.0.0.1", port=a.port, log_level="error")
