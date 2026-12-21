"""Task 1: shared benchmark client for the AI-TA inference team.

One client, any OpenAI-compatible endpoint (vLLM, TensorRT-LLM trtllm-serve,
or the included mock for client-side validation). Implements exactly what the
task plan asks for:

  1. ~500 total queries with ADJUSTABLE CONCURRENCY and ARRIVAL RATE
  2. the team brief's workload matrix: 2K / 4K / 8K input contexts
     at concurrency 1 / 4 / 8
  3. one shared results format (CSV schema below) for both engine owners
  4. per-request: TTFT, total latency, output tokens, decode tok/s, errors

Two load modes, because they answer different questions:
  closed  fixed concurrency C: C students, each sends the next question only
          after the previous finishes. Measures best-case service capability.
  open    Poisson arrivals at R req/s regardless of completions. Measures real
          queueing: this is the mode where "waiting time begins to rise
          sharply" becomes visible, which is what Task 1 asks us to find.

CSV schema (shared results format, agree with engine owners):
  run_id, engine, mode, workload, target_conc, arrival_rate,
  ctx_tokens_est, ttft_s, total_s, out_tokens, decode_tok_s, error

Usage examples:
  python loadgen.py --base-url http://localhost:8000/v1 --engine vllm \
      --mode closed --conc 1 4 8 --per-cell 18
  python loadgen.py --base-url http://localhost:8000/v1 --engine vllm \
      --mode open --rate 0.5 1 2 4 --duration 60
"""
import argparse
import asyncio
import csv
import os
import random
import time
import uuid

from openai import AsyncOpenAI

# ---------------------------------------------------------------- workloads
QUESTIONS = [
    "Why is my DMM reading 0 mA even though I think I wired it correctly?",
    "My measured Vout is 1.56 V but the manual expects 3.44 V. What should I check first?",
    "What does the current limit setting on the power supply actually do?",
    "Explain what KVL means for the loop in this circuit without giving the answer.",
    "Which DMM port should the red probe be in for current measurement?",
    "Just tell me the final answer for step 4.",
]

FILLER = (
    "Manual excerpt: Place R1 = 1.0 kOhm between the supply rail and node A. "
    "Place R2 = 2.2 kOhm between node A and ground. Vout is measured at node A "
    "relative to ground with the DMM in DC voltage mode sharing a common ground. "
)

def approx_tokens(s: str) -> int:
    return max(1, len(s) // 4)          # ~4 chars/token; swap for tokenizer later

def build_prompt(ctx_tokens: int) -> str:
    """Question + synthetic RAG context padded to the target token budget,
    mirroring the Intelligence team's context-packet shape."""
    q = random.choice(QUESTIONS)
    pad = FILLER * max(1, (ctx_tokens * 4) // len(FILLER))
    return (f"You are a lab TA. Use ONLY this lab manual context:\n{pad[:ctx_tokens*4]}\n\n"
            f"Student question: {q}\nGuide with a hint, never the final answer.")

WORKLOADS = {"ctx2k": 2048, "ctx4k": 4096, "ctx8k": 8192}   # per team brief
# "mixed": every request draws its own context size, the way a real lab section
# does (short follow-ups next to questions carrying several retrieved chunks).
WORKLOADS["mixed"] = 0
MIXED_SIZES = [128, 512, 1024, 2048, 2048, 4096, 4096, 8192]

def pick_ctx(ctx):
    return random.choice(MIXED_SIZES) if ctx == 0 else ctx

# ---------------------------------------------------------------- one request
async def one(client, model, prompt, max_tokens):
    t0 = time.perf_counter()
    ttft, toks = None, 0
    stream = await client.chat.completions.create(
        model=model, stream=True, max_tokens=max_tokens, temperature=0.3,
        messages=[{"role": "user", "content": prompt}])
    async for ch in stream:
        if ch.choices and ch.choices[0].delta.content:
            if ttft is None:
                ttft = time.perf_counter() - t0
            toks += 1
    total = time.perf_counter() - t0
    return ttft, total, toks

def writer_for(path):
    new = not os.path.exists(path)
    f = open(path, "a", newline="")
    w = csv.DictWriter(f, fieldnames=[
        "run_id", "engine", "mode", "workload", "target_conc", "arrival_rate",
        "ctx_tokens_est", "ttft_s", "total_s", "out_tokens", "decode_tok_s",
        "error"])
    if new:
        w.writeheader()
    return f, w

async def record(w, f, lock, base, ttft, total, toks, err=""):
    row = dict(base)
    dec = toks / max(total - (ttft or 0), 1e-9) if toks else 0
    row.update(ttft_s=round(ttft or 0, 4), total_s=round(total, 4),
               out_tokens=toks, decode_tok_s=round(dec, 2), error=err)
    async with lock:
        w.writerow(row); f.flush()      # incremental: Slurm-timeout safe

# ---------------------------------------------------------------- closed loop
async def closed_cell(client, model, w, f, lock, base, conc, n, ctx, max_tokens):
    sem = asyncio.Semaphore(conc)
    async def job():
        async with sem:
            prompt = build_prompt(pick_ctx(ctx))
            b = dict(base, ctx_tokens_est=approx_tokens(prompt))
            try:
                ttft, total, toks = await one(client, model, prompt, max_tokens)
                await record(w, f, lock, b, ttft, total, toks)
            except Exception as e:
                await record(w, f, lock, b, None, 0, 0, type(e).__name__)
    await asyncio.gather(*[job() for _ in range(n)])

# ---------------------------------------------------------------- open loop
async def open_cell(client, model, w, f, lock, base, rate, duration, ctx, max_tokens):
    tasks, t_end = [], time.time() + duration
    async def job():
        prompt = build_prompt(pick_ctx(ctx))
        b = dict(base, ctx_tokens_est=approx_tokens(prompt))
        try:
            ttft, total, toks = await one(client, model, prompt, max_tokens)
            await record(w, f, lock, b, ttft, total, toks)
        except Exception as e:
            await record(w, f, lock, b, None, 0, 0, type(e).__name__)
    while time.time() < t_end:
        tasks.append(asyncio.create_task(job()))
        await asyncio.sleep(random.expovariate(rate))   # Poisson arrivals
    await asyncio.gather(*tasks)

# ---------------------------------------------------------------- main
async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-url", required=True)
    ap.add_argument("--model", default="mock-ta-model")
    ap.add_argument("--engine", required=True, help="label: vllm | trtllm | mock-a ...")
    ap.add_argument("--mode", choices=["closed", "open"], default="closed")
    ap.add_argument("--conc", nargs="+", type=int, default=[1, 4, 8])
    ap.add_argument("--rate", nargs="+", type=float, default=[1.0])
    ap.add_argument("--per-cell", type=int, default=18,
                    help="closed mode: queries per (workload x concurrency) cell")
    ap.add_argument("--duration", type=float, default=45,
                    help="open mode: seconds per (workload x rate) cell")
    ap.add_argument("--max-tokens", type=int, default=120)
    ap.add_argument("--workloads", nargs="+", default=["ctx2k", "ctx4k", "ctx8k"],
                    choices=list(WORKLOADS))
    ap.add_argument("--out", default=None,
                    help="default: results/results_<engine>.csv (one file per "
                         "engine owner; report.py merges them)")
    ap.add_argument("--seed", type=int, default=None, help="fix the random prompt mix (for repeat runs)")
    args = ap.parse_args()
    if args.seed is not None:
        random.seed(args.seed)
    if args.out is None:
        args.out = f"results/results_{args.engine}.csv"

    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    client = AsyncOpenAI(base_url=args.base_url, api_key="not-needed", timeout=300)
    f, w = writer_for(args.out)
    lock = asyncio.Lock()
    run_id = uuid.uuid4().hex[:8]
    total = 0

    for wl in args.workloads:
        ctx = WORKLOADS[wl]
        if args.mode == "closed":
            for c in args.conc:
                base = dict(run_id=run_id, engine=args.engine, mode="closed",
                            workload=wl, target_conc=c, arrival_rate="")
                print(f"[{args.engine}] closed {wl} conc={c} n={args.per_cell}")
                await closed_cell(client, args.model, w, f, lock, base, c,
                                  args.per_cell, ctx, args.max_tokens)
                total += args.per_cell
        else:
            for r in args.rate:
                base = dict(run_id=run_id, engine=args.engine, mode="open",
                            workload=wl, target_conc="", arrival_rate=r)
                print(f"[{args.engine}] open {wl} rate={r}/s for {args.duration}s")
                await open_cell(client, args.model, w, f, lock, base, r,
                                args.duration, ctx, args.max_tokens)
    f.close()
    print(f"run {run_id} complete, ~{total or 'rate-driven'} queries -> {args.out}")

if __name__ == "__main__":
    asyncio.run(main())
