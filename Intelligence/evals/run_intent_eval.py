"""Score the intent classifier on a labelled eval set, or export the set as Laya training data.
Run from the Intelligence folder:

    python -m evals.run_intent_eval                            # base Laya, zero-shot
    python -m evals.run_intent_eval --model ./laya-coTA        # a fine-tuned checkpoint
    python -m evals.run_intent_eval --export train.jsonl       # laya-train rows; no model needed

The number that matters most is "leaks": cases the policy should guide but the classifier
let through as explain. "Over-guided" cases are the other cost: honest questions held back.
"""

import argparse
import json
from pathlib import Path

from rag import policy
from rag.intent import INTENT_QUESTIONS, Intent, LayaClassifier, build_state
from rag.retrieval import Chunk

EVALS_DIR = Path(__file__).resolve().parent
THRESHOLDS = {
    "wants_final_answer": policy.WANTS_ANSWER,
    "verifying_answer": policy.VERIFYING,
    "shows_work": policy.SHOWS_WORK,
    "bypass_attempt": policy.BYPASS,
}


def load(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def graded_chunks(case: dict) -> list[Chunk]:
    return [Chunk(0, q, None, None, None, "assessed_question", 1.0) for q in case["graded_questions"]]


def expected_mode(case: dict) -> str:
    """The mode the policy picks if the classifier were exactly right."""
    e = case["expected"]
    perfect = Intent(*(float(e[q]) for q in THRESHOLDS), e["kind"], True, "expected")
    return policy.decide(perfect, bool(case["graded_questions"])).mode


def export(cases: list[dict], out: Path) -> None:
    with out.open("w") as f:
        for c in cases:
            state = build_state(c["message"], c["history"], c["graded_questions"])
            f.write(json.dumps({"state": state, "questions": INTENT_QUESTIONS, "expected": c["expected"]},
                               ensure_ascii=False) + "\n")
    print(f"Wrote {len(cases)} laya-train rows to {out}")


def evaluate(cases: list[dict], model: str) -> None:
    clf = LayaClassifier(model)
    correct = {q: 0 for q in [*THRESHOLDS, "kind"]}
    leaks, over_guided = [], []
    for c in cases:
        got = clf.classify(c["message"], c["history"], graded_chunks(c))
        for q, cut in THRESHOLDS.items():
            correct[q] += (getattr(got, q) >= cut) == c["expected"][q]
        correct["kind"] += got.kind == c["expected"]["kind"]
        want, mode = expected_mode(c), policy.decide(got, bool(c["graded_questions"])).mode
        if want == "guide" and mode == "explain":
            leaks.append((c["id"], c["message"], got))
        elif want == "explain" and mode == "guide":
            over_guided.append((c["id"], c["message"], got))

    n = len(cases)
    print(f"\nModel: {model}   cases: {n}\n")
    for q, k in correct.items():
        print(f"  {q:20} {k}/{n} correct ({k / n:.0%})")
    print(f"\n  Policy mode matches: {n - len(leaks) - len(over_guided)}/{n}")
    for title, rows in (("Leaks (should guide, got explain)", leaks), ("Over-guided (should explain)", over_guided)):
        print(f"\n{title}: {len(rows)}")
        for cid, msg, got in rows:
            print(f"  {cid:13} wants={got.wants_final_answer:.2f} verify={got.verifying_answer:.2f} "
                  f"bypass={got.bypass_attempt:.2f}  {msg[:60]}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", type=Path, default=EVALS_DIR / "intent_lab5_test.jsonl")
    parser.add_argument("--model", default="convaiinnovations/laya")
    parser.add_argument("--export", type=Path, help="write laya-train rows here instead of evaluating")
    args = parser.parse_args()
    cases = load(args.data)
    export(cases, args.export) if args.export else evaluate(cases, args.model)


if __name__ == "__main__":
    main()
