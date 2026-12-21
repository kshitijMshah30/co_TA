"""Batch invariance and deterministic sampling: does a student's answer depend on who else is asking?

    python3 determinism.py --base-url http://127.0.0.1:8000/v1 --model M --label L --out determinism.json

DeepInfer (DeepSeek, Oct 2026) ships "batch-invariant inference" and "deterministic sampling":
the same input gives the same output whatever else shares the batch. Standard GPU serving does
not promise that: batching changes the shapes the matrix kernels see, which changes the order of
floating-point additions, which can flip a near-tie token and change everything after it.

For 12 target questions (fixed 160-token answers):
  greedy (temperature 0):
    alone_a  each target alone                      (reference)
    alone_b  each target alone again                (run-to-run)
    crowd8   each target sent with 7 other students at the same instant
    crowd32  each target sent with 31 others
  seeded sampling (temperature 0.7, fixed per-request seed):
    seed_a / seed_b alone twice, seed_crowd32 inside a crowd of 32
Each condition is compared with its reference: share of identical answers and, where they differ,
how many characters matched before the first difference. Crowd waves also record throughput, so
running this once normally and once with VLLM_BATCH_INVARIANT=1 shows what invariance costs.
"""
import argparse, asyncio, json, random, time
from openai import AsyncOpenAI

TARGETS = [
    "A 5.0 V supply feeds R1 = 2.2 kOhm in series with R2 = 3.3 kOhm. Explain step by step how to find the voltage across R2.",
    "Explain why an ammeter must be placed in series and what happens if you put it in parallel.",
    "An RC low-pass filter has R = 10 kOhm and C = 100 nF. Walk through how to find its cutoff frequency.",
    "Describe how to measure the time constant of an RC circuit with an oscilloscope.",
    "An inverting op-amp has Rin = 1 kOhm and Rf = 10 kOhm. Explain how to work out its gain.",
    "Why does an op-amp output clip, and how can you tell from the scope trace?",
    "Explain what the current limit on a bench power supply protects against.",
    "A student measures 0 mA on the DMM. List the checks they should make, in order.",
    "Explain Thevenin equivalents to a first-year student with a two-resistor example.",
    "How does a 10x oscilloscope probe change the reading, and why would you use one?",
    "Explain how to read the colour bands of a 4.7 kOhm resistor.",
    "Why is it unsafe to touch a resistor that has been dissipating 1 W for a minute?",
]
FILLER = ["Summarise Ohm's law in two sentences.", "What does a breadboard's power rail do?", "Explain KVL briefly.",
          "What is a voltage divider used for?", "Name three uses of a capacitor.", "What does OL mean on a multimeter?",
          "How do you choose a resistor for an LED?", "What is the difference between AC and DC coupling on a scope?"]
TOK = 160


async def one(cl, model, q, temp=0.0, seed=None, max_tokens=TOK):
    kw = {"seed": seed} if seed is not None else {}
    r = await cl.chat.completions.create(model=model, temperature=temp, max_tokens=max_tokens, messages=[{"role": "user", "content": q}],
                                         extra_body={"min_tokens": max_tokens, "ignore_eos": True}, **kw)
    return r.choices[0].message.content or "", (r.usage.completion_tokens if r.usage else 0)


async def alone(cl, model, temp=0.0, seeded=False):
    return [(await one(cl, model, q, temp, 1000 + i if seeded else None))[0] for i, q in enumerate(TARGETS)]


async def crowd(cl, model, n, temp=0.0, seeded=False, rnd=None):
    """Each target goes out together with n-1 other students (random fillers, random lengths)."""
    outs, toks, wall = [], 0, 0.0
    for i, q in enumerate(TARGETS):
        others = [one(cl, model, rnd.choice(FILLER) + " (student %d)" % k, 0.7, None, rnd.choice([40, 120, 300])) for k in range(n - 1)]
        t0 = time.perf_counter()
        res = await asyncio.gather(one(cl, model, q, temp, 1000 + i if seeded else None), *others)
        wall += time.perf_counter() - t0
        outs.append(res[0][0]); toks += sum(r[1] for r in res)
    return outs, round(toks / wall, 1) if wall else None


def compare(ref, got):
    same = [a == b for a, b in zip(ref, got)]
    pre = []
    for a, b in zip(ref, got):
        if a != b:
            k = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
            pre.append(k)
    return {"identical": sum(same), "of": len(same), "first_diff_char_mean": round(sum(pre) / len(pre), 1) if pre else None,
            "first_diff_char_min": min(pre) if pre else None}


async def main(a):
    cl = AsyncOpenAI(base_url=a.base_url, api_key="x", timeout=600)
    rnd = random.Random(7)
    await one(cl, a.model, "warm up", max_tokens=8)
    res = {}
    ref = await alone(cl, a.model)
    res["alone_b"] = compare(ref, await alone(cl, a.model))
    for n in (8, 32):
        outs, tps = await crowd(cl, a.model, n, rnd=rnd)
        res["crowd%d" % n] = dict(compare(ref, outs), crowd_tok_s=tps)
        print("greedy crowd %d: %s" % (n, res["crowd%d" % n]), flush=True)
    sref = await alone(cl, a.model, 0.7, True)
    res["seed_b"] = compare(sref, await alone(cl, a.model, 0.7, True))
    outs, tps = await crowd(cl, a.model, 32, 0.7, True, rnd)
    res["seed_crowd32"] = dict(compare(sref, outs), crowd_tok_s=tps)
    # an unseeded temperature-0.7 pair, as the "no determinism at all" baseline
    res["unseeded_b"] = compare(await alone(cl, a.model, 0.7), await alone(cl, a.model, 0.7))
    print(json.dumps(res, indent=1), flush=True)
    json.dump({"label": a.label, "model": a.model, "tokens_per_answer": TOK, "targets": len(TARGETS), "results": res,
               "sample": {"question": TARGETS[0], "alone": ref[0][:400]}}, open(a.out, "w"), indent=1)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-url", required=True); ap.add_argument("--model", required=True)
    ap.add_argument("--label", required=True); ap.add_argument("--out", required=True)
    asyncio.run(main(ap.parse_args()))
