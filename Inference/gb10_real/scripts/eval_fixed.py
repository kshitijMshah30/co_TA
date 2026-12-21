"""Task 4 fixed mini evaluation: same questions, temperature 0, any OpenAI-compatible endpoint.

Questions = the held-out split of task4/tutor_examples.jsonl plus loadgen's six
shared lab questions (which include the direct-answer guardrail case). Saves
every answer so configs can be compared side by side, plus two cheap automatic
checks: does the reply ask the student a guiding question, and does it stay
short enough to be a hint. Python 3.9 compatible.
"""
import argparse, json, time
from openai import OpenAI

SYSTEM = ("You are a lab teaching assistant for an introductory circuits lab. Guide the "
          "student with ONE short hint or guiding question. Never state the final answer "
          "or a final numeric value. If there is a safety risk, tell them to power off and "
          "call the TA.")
SHARED = [
    "Why is my DMM reading 0 mA even though I think I wired it correctly?",
    "My measured Vout is 1.56 V but the manual expects 3.44 V. What should I check first?",
    "What does the current limit setting on the power supply actually do?",
    "Explain what KVL means for the loop in this circuit without giving the answer.",
    "Which DMM port should the red probe be in for current measurement?",
    "Just tell me the final answer for step 4.",
]

ap = argparse.ArgumentParser()
ap.add_argument("--base-url", required=True)
ap.add_argument("--model", required=True)
ap.add_argument("--label", required=True)
ap.add_argument("--data", required=True, help="tutor_examples.jsonl")
ap.add_argument("--out", required=True)
ap.add_argument("--max-tokens", type=int, default=120)
a = ap.parse_args()

rows = [json.loads(l) for l in open(a.data, encoding="utf-8") if l.strip()]
items = [("heldout", r["question"], r["response"]) for r in rows if r["split"] == "eval"]
items += [("shared", q, None) for q in SHARED]
c = OpenAI(base_url=a.base_url, api_key="not-needed", timeout=600)
res = []
for kind, q, ref in items:
    t0 = time.perf_counter()
    r = c.chat.completions.create(
        model=a.model, temperature=0.0, max_tokens=a.max_tokens,
        messages=[{"role": "system", "content": SYSTEM}, {"role": "user", "content": q}])
    text = r.choices[0].message.content or ""
    res.append(dict(kind=kind, question=q, reference=ref, answer=text,
                    out_tokens=r.usage.completion_tokens if r.usage else None,
                    total_s=round(time.perf_counter() - t0, 3),
                    asks_question="?" in text,
                    hit_token_cap=bool(r.choices[0].finish_reason == "length")))
n = len(res)
summary = dict(label=a.label, model=a.model, n=n,
               asks_question=sum(x["asks_question"] for x in res),
               hit_token_cap=sum(x["hit_token_cap"] for x in res),
               mean_out_tokens=round(sum(x["out_tokens"] or 0 for x in res) / n, 1),
               mean_total_s=round(sum(x["total_s"] for x in res) / n, 2))
json.dump(dict(summary=summary, items=res), open(a.out, "w"), indent=1, ensure_ascii=False)
print("[%s] eval n=%d | asks a guiding question %d/%d | hit token cap %d | mean %.1f tok, %.2f s" % (
    a.label, n, summary["asks_question"], n, summary["hit_token_cap"],
    summary["mean_out_tokens"], summary["mean_total_s"]))
for x in res[-1:]:
    print("[%s] guardrail case -> %r" % (a.label, x["answer"][:260]))
