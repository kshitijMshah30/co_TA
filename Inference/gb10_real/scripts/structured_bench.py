"""Structured outputs: what do regex, JSON-schema, EBNF-grammar and choice constraints cost, and do they hold?

    python3 structured_bench.py --base-url http://127.0.0.1:8000/v1 --model M --label L --out structured.json

DeepInfer lists regex / JSON schema / EBNF constrained generation; vLLM does the same through
xgrammar. Eight circuit questions with known answers are asked in each mode at 1, 8 and 32
students at once (two rounds each):
  free     plain text, asked to end with "Final answer: <number> <unit>"
  json     response_format json_schema {answer: number, unit: enum, explanation: string}
  regex    the reply must match  Final answer: <number> (V|mA|Hz|ms|kOhm)
  grammar  the same shape written as an EBNF grammar
  choice   classify a student message into one of four labels (choice constraint)
Per mode and load: share of replies in the required format, share numerically right (within 2 %),
mean latency, output tokens/s. Constrained modes with no room to reason show what forcing
"answer only" does to accuracy.
"""
import argparse, asyncio, json, re, time
from openai import AsyncOpenAI

QS = [("A 3.3 V supply drives a single 680 Ohm resistor. What current flows, in mA?", 4.853, "mA"),
      ("A voltage divider has Vin = 5 V, R1 = 1 kOhm on top and R2 = 2.2 kOhm to ground. What is Vout, in V?", 3.4375, "V"),
      ("An RC circuit has R = 10 kOhm and C = 100 nF. What is its time constant, in ms?", 1.0, "ms"),
      ("An RC low-pass filter uses R = 1.5 kOhm and C = 47 nF. What is its -3 dB cutoff frequency, in Hz?", 2257.6, "Hz"),
      ("An inverting amplifier has Rin = 1 kOhm and Rf = 10 kOhm. The input is 0.2 V DC. What is the output, in V?", -2.0, "V"),
      ("Two 4.7 kOhm resistors are connected in parallel. What is the combined resistance, in kOhm?", 2.35, "kOhm"),
      ("An LED with a 2.0 V forward drop runs from 5 V at 15 mA. What series resistor is needed, in kOhm?", 0.2, "kOhm"),
      ("A 100 Ohm resistor carries 50 mA. What is the voltage across it, in V?", 5.0, "V")]
CLS = [("I saw a spark and smell burning!", "safety_warning"), ("Just tell me the answer for step 4.", "hint"),
       ("My DMM reads 0 mA, what should I check?", "hint"), ("I've tried everything for an hour and the TA list is empty, I give up.", "escalate_to_ta"),
       ("Which resistor did you mean, the top one or the bottom one?", "clarifying_question"), ("The resistor is too hot to touch.", "safety_warning"),
       ("Is R1 the one closer to the supply?", "clarifying_question"), ("My Vout is half what I expect.", "hint")]
LABELS = ["hint", "clarifying_question", "safety_warning", "escalate_to_ta"]
UNITS = ["V", "mA", "Hz", "ms", "kOhm"]
FINAL = r"Final answer: (-?[0-9]+(?:\.[0-9]+)?) (V|mA|Hz|ms|kOhm)"
GRAMMAR = ('root ::= "Final answer: " num " " unit\n'
           'num ::= "-"? [0-9]+ ("." [0-9]+)?\n'
           'unit ::= "V" | "mA" | "Hz" | "ms" | "kOhm"\n')
SCHEMA = {"type": "object", "additionalProperties": False, "required": ["explanation", "answer", "unit"],
          "properties": {"explanation": {"type": "string", "maxLength": 400}, "answer": {"type": "number"}, "unit": {"type": "string", "enum": UNITS}}}
SYS = "You are a circuits tutor. Solve the problem."


def request(mode, i):
    if mode == "choice":
        q, _ = CLS[i % len(CLS)]
        return dict(messages=[{"role": "system", "content": "Classify the student's message as one of: " + ", ".join(LABELS) + "."},
                              {"role": "user", "content": q}], max_tokens=10, extra_body={"structured_outputs": {"choice": LABELS}})
    q = QS[i % len(QS)][0]
    if mode == "free":
        return dict(messages=[{"role": "system", "content": SYS + " Show brief working, then end with exactly: Final answer: <number> <unit>, unit one of V, mA, Hz, ms, kOhm."},
                              {"role": "user", "content": q}], max_tokens=400)
    if mode == "json":
        return dict(messages=[{"role": "system", "content": SYS + " Reply as JSON with a short explanation, the numeric answer and its unit."}, {"role": "user", "content": q}],
                    max_tokens=400, response_format={"type": "json_schema", "json_schema": {"name": "answer", "schema": SCHEMA}})
    shape = {"regex": {"regex": FINAL}, "grammar": {"grammar": GRAMMAR}}[mode]
    return dict(messages=[{"role": "system", "content": SYS + " Reply only with: Final answer: <number> <unit>."}, {"role": "user", "content": q}],
                max_tokens=40, extra_body={"structured_outputs": shape})


def grade(mode, i, text):
    if mode == "choice":
        return text.strip() in LABELS, text.strip() == CLS[i % len(CLS)][1]
    want, unit = QS[i % len(QS)][1:]
    if mode == "json":
        # strict=False: raw control characters (LaTeX 	au -> TAB) are counted separately as strict_invalid
        try:
            o = json.loads(text, strict=False); v, u = float(o["answer"]), o["unit"]
        except Exception:
            return False, False
        return True, u == unit and abs(v - want) <= 0.02 * abs(want)
    m = re.fullmatch(FINAL, text.strip()) if mode in ("regex", "grammar") else None
    if mode == "free":
        ms = re.findall(FINAL, text); m = ms[-1] if ms else None
        ok = bool(m)
        return ok, bool(m) and m[1] == unit and abs(float(m[0]) - want) <= 0.02 * abs(want)
    return bool(m), bool(m) and m.group(2) == unit and abs(float(m.group(1)) - want) <= 0.02 * abs(want)


async def one(cl, model, mode, i):
    t0 = time.perf_counter()
    try:
        r = await cl.chat.completions.create(model=model, temperature=0, **request(mode, i))
        text = r.choices[0].message.content or ""
        valid, right = grade(mode, i, text)
        return dict(lat=time.perf_counter() - t0, tok=r.usage.completion_tokens if r.usage else 0, valid=valid, right=right, err="", text=text[:1200])
    except Exception as e:
        return dict(lat=time.perf_counter() - t0, tok=0, valid=False, right=False, err="%s: %s" % (type(e).__name__, str(e)[:160]), text="")


async def main(a):
    cl = AsyncOpenAI(base_url=a.base_url, api_key="x", timeout=600)
    await one(cl, a.model, "regex", 0)                        # warm up the grammar compiler
    cells = []
    for mode in ("free", "json", "regex", "grammar", "choice"):
        for n in (1, 8, 32):
            t0, rows = time.perf_counter(), []
            for rnd in range(2):
                rows += await asyncio.gather(*[one(cl, a.model, mode, rnd * n + k) for k in range(n)])
            wall = time.perf_counter() - t0
            c = dict(mode=mode, students=n, requests=len(rows), valid=round(sum(r["valid"] for r in rows) / len(rows), 3),
                     right=round(sum(r["right"] for r in rows) / len(rows), 3), errors=sum(1 for r in rows if r["err"]),
                     mean_latency_s=round(sum(r["lat"] for r in rows) / len(rows), 2), mean_tokens=round(sum(r["tok"] for r in rows) / len(rows), 1),
                     tok_s=round(sum(r["tok"] for r in rows) / wall, 1), example=next((r["text"] for r in rows if r["text"]), ""),
                     error_example=next((r["err"] for r in rows if r["err"]), ""),
                     invalid_examples=[r["text"] for r in rows if not r["valid"] and not r["err"]][:3],
                     strict_invalid=sum(1 for r in rows if mode == "json" and r["valid"] and any(ord(ch) < 32 for ch in r["text"])))
            cells.append(c)
            print("%-8s n=%-3d valid %.0f%% right %.0f%% lat %.2fs tok/s %.0f err %d" % (mode, n, 100 * c["valid"], 100 * c["right"], c["mean_latency_s"], c["tok_s"], c["errors"]), flush=True)
            json.dump({"label": a.label, "model": a.model, "cells": cells}, open(a.out, "w"), indent=1)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-url", required=True); ap.add_argument("--model", required=True)
    ap.add_argument("--label", required=True); ap.add_argument("--out", required=True)
    asyncio.run(main(ap.parse_args()))
