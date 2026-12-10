"""Multi-turn tutoring sessions through a load balancer: does prefix-cache-aware routing beat least-connections?

    python3 prefix_bench.py --base-url http://127.0.0.1:9000/v1 --model qwen3.5-4b --backends c000:8000 c001:8000 ...
                            --run leastconn --out prefix_route.json

48 students in 3 labs each hold a 5-turn conversation. Every request carries the lab manual
(~3,000 tokens, shared by the lab), the student's own lab report (~4,000 tokens, unique) and the whole chat so far,
so turn n repeats everything of turn n-1. vLLM can skip recomputing that prefix only if the request
lands on the GPU that served the previous turn. Students arrive over the first 20 s; each asks
its next question as soon as the previous answer finishes (80-token answers, streamed).

Per run: time to first words (p50/p95, and per turn), full-answer time, how many different GPUs each
conversation touched, and the prefix-cache hit rate summed from every backend's /metrics.
A random salt at the start of every prompt keeps one run from reusing another run's cache.
Results are merged into --out under the run name.
"""
import argparse, asyncio, json, os, random, re, time, urllib.request
import httpx

MANUAL = ("Lab manual section {lab}.{k}: build the circuit on the breadboard exactly as drawn, set the supply to 5.0 V with the "
          "current limit at 100 mA, measure each node relative to ground with the DMM in DC volts, and record every reading "
          "in the table before changing anything. ")
QUESTIONS = ["My reading doesn't match what I calculated. What should I check first?", "I checked that. What next?",
             "The reading changed when I touched the wire. Why?", "Now it matches. How do I measure the current?",
             "Is there anything I should double check before moving on?"]


def counters(backends):
    hit = q = 0.0
    for b in backends:
        try:
            txt = urllib.request.urlopen("http://%s/metrics" % b, timeout=10).read().decode()
        except Exception:
            continue
        hit += sum(float(x) for x in re.findall(r"^vllm:prefix_cache_hits(?:_total)?(?:\{[^}]*\})?\s+([\d.e+]+)", txt, re.M))
        q += sum(float(x) for x in re.findall(r"^vllm:prefix_cache_queries(?:_total)?(?:\{[^}]*\})?\s+([\d.e+]+)", txt, re.M))
    return hit, q


def pct(xs, p):
    xs = sorted(xs)
    return round(xs[min(len(xs) - 1, int(round(p * (len(xs) - 1))))], 3) if xs else None


async def turn(cl, url, model, msgs):
    t0 = time.perf_counter(); ttft = None; text = []; be = ""
    async with cl.stream("POST", url + "/chat/completions", json={"model": model, "messages": msgs, "max_tokens": 80, "temperature": 0.3, "stream": True}) as r:
        be = r.headers.get("x-backend", "")
        async for line in r.aiter_lines():
            if not line.startswith("data:") or line.endswith("[DONE]"):
                continue
            ev = json.loads(line[5:])
            for ch in ev.get("choices") or []:
                piece = (ch.get("delta") or {}).get("content")
                if piece:
                    ttft = ttft or time.perf_counter() - t0
                    text.append(piece)
    return ttft, time.perf_counter() - t0, "".join(text), be


async def student(cl, a, i, salt, rows):
    rnd = random.Random(i)
    lab = i % 3
    await asyncio.sleep(rnd.uniform(0, 20))
    manual = "".join(MANUAL.format(lab=lab + 1, k=k) for k in range(40))        # ~3,000 tokens, shared by everyone in this lab
    # the student's own lab report pasted into the chat (~4,000 tokens): unique per student, expensive to recompute cold
    notes = " ".join("Student %d report line %d: measured node %d at %.3f V with R%d at breadboard row %d, column %s." % (
        i, k, k % 7, rnd.uniform(0, 5), k % 3 + 1, rnd.randint(1, 60), rnd.choice("abcdefghij")) for k in range(220))
    msgs = [{"role": "system", "content": "Session group %s. You are a lab TA: give one short hint, never the final value." % salt},
            {"role": "user", "content": manual + "\n\n" + notes + "\n\n" + QUESTIONS[0]}]
    for t in range(a.turns):
        try:
            ttft, total, text, be = await turn(cl, a.base_url, a.model, msgs)
            rows.append(dict(student=i, turn=t, ttft=ttft, total=total, backend=be, err=""))
        except Exception as e:
            rows.append(dict(student=i, turn=t, ttft=None, total=None, backend="", err=type(e).__name__)); return
        msgs += [{"role": "assistant", "content": text}, {"role": "user", "content": QUESTIONS[(t + 1) % len(QUESTIONS)]}]


async def main(a):
    salt = "%s-%d" % (a.run, int(time.time()))
    h0, q0 = counters(a.backends)
    rows, t0 = [], time.perf_counter()
    async with httpx.AsyncClient(timeout=600, limits=httpx.Limits(max_connections=400)) as cl:
        await asyncio.gather(*[student(cl, a, i, salt, rows) for i in range(a.students)])
    wall = time.perf_counter() - t0
    h1, q1 = counters(a.backends)
    ok = [r for r in rows if not r["err"]]
    gpus = {}
    for r in ok:
        gpus.setdefault(r["student"], set()).add(r["backend"])
    res = dict(students=a.students, turns=a.turns, requests=len(rows), errors=len(rows) - len(ok), wall_s=round(wall, 1),
               ttft_p50=pct([r["ttft"] for r in ok if r["ttft"]], .5), ttft_p95=pct([r["ttft"] for r in ok if r["ttft"]], .95),
               total_p50=pct([r["total"] for r in ok], .5), total_p95=pct([r["total"] for r in ok], .95),
               ttft_by_turn=[pct([r["ttft"] for r in ok if r["turn"] == t and r["ttft"]], .5) for t in range(a.turns)],
               gpus_per_session=round(sum(len(v) for v in gpus.values()) / max(1, len(gpus)), 2),
               prefix_hit_rate=round((h1 - h0) / (q1 - q0), 4) if q1 > q0 else None, prefix_tokens_queried=int(q1 - q0))
    print(a.run, json.dumps(res), flush=True)
    out = json.load(open(a.out)) if os.path.exists(a.out) else {"model": a.model, "backends": a.backends, "runs": {}}
    out["runs"][a.run] = res
    json.dump(out, open(a.out, "w"), indent=1)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-url", required=True); ap.add_argument("--model", required=True)
    ap.add_argument("--backends", nargs="+", required=True); ap.add_argument("--run", required=True); ap.add_argument("--out", required=True)
    ap.add_argument("--students", type=int, default=48); ap.add_argument("--turns", type=int, default=5)
    asyncio.run(main(ap.parse_args()))
