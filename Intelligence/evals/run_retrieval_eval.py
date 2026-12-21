"""Tune and score retrieval for Lab 5: the main cutoff (RAG_MIN_SIMILARITY) and the graded-question
lookup cutoff (RAG_GRADED_MIN_SIMILARITY). Run from the Intelligence folder:

    python -m evals.run_retrieval_eval --env ../../Labs/.env            # tune grid + test-split report
    python -m evals.run_retrieval_eval --env ../../Labs/.env --main 0.3 --graded 0.3   # one setting

It downloads Lab 5's chunk vectors once and replays the pipeline's retrieval rules locally
(rag/pipeline.py `_retrieve`, without session memory). The database search is exact, so this
gives the same similarities as the live RPCs.

Cases:
  - evals/intent_lab5_{train,test}.jsonl: every row is a Lab 5 question (in scope). Rows the policy
    should guide carry the graded question they're about; retrieval must find *that* question.
  - evals/retrieval_lab5.jsonl: off-topic questions (should get "not in the manual") and extra
    in-scope questions, each marked tune or test.

Tuning uses train + tune rows only; the test rows are reported once at the chosen setting.
"""

import argparse
import json
import re
from pathlib import Path

import numpy as np

from rag.config import Settings, load_env
from rag.references import named_questions
from rag.retrieval import SupabaseClient, embed_question

from .run_intent_eval import expected_mode, load

EVALS_DIR = Path(__file__).resolve().parent
MAIN_GRID = [0.20, 0.25, 0.30, 0.35, 0.40]
GRADED_GRID = [0.20, 0.25, 0.30, 0.35, 0.40, 0.45]
MIN_OFF_TOPIC_REJECTED = 0.95  # the main cutoff must turn away at least this share of off-topic questions


def lab_chunks(db: SupabaseClient, lab_id: str):
    r = db.session.get(f"{db.base}/chunks", params={
        "lab_id": f"eq.{lab_id}", "type": "neq.exclude", "select": "id,type,metadata,embedding"}, timeout=60)
    r.raise_for_status()
    rows = r.json()
    vectors = np.array([json.loads(x["embedding"]) for x in rows], dtype=np.float32)
    vectors /= np.linalg.norm(vectors, axis=1, keepdims=True)
    types = [x["type"] for x in rows]
    qids = [(x["metadata"] or {}).get("question_id") for x in rows]
    return vectors, types, qids


def cases() -> list[dict]:
    out = []
    for split, name in (("tune", "intent_lab5_train.jsonl"), ("test", "intent_lab5_test.jsonl")):
        for c in load(EVALS_DIR / name):
            qid = re.search(r"(\d+\.\d+)", c["graded_questions"][0]).group(1) if c["graded_questions"] else None
            out.append({"id": c["id"], "split": split, "message": c["message"], "history": c["history"],
                        "expect": "in_scope", "question": qid if expected_mode(c) == "guide" else None})
    for c in load(EVALS_DIR / "retrieval_lab5.jsonl"):
        out.append({**c, "question": None})
    return out


class Replay:
    """The pipeline's retrieval rules over precomputed similarities."""

    def __init__(self, vectors, types, qids, match_count, graded_count):
        self.v, self.types, self.qids = vectors, types, qids
        self.n, self.gn = match_count, graded_count
        self.graded_idx = [i for i, t in enumerate(types) if t == "assessed_question"]
        self.use_named = True

    def sims(self, text_vec):
        return self.v @ text_vec

    def run(self, message, sims_msg, sims_ctx, main_cut, graded_cut):
        def main(s):
            order = np.argsort(-s)[:self.n]
            return [i for i in order if s[i] >= main_cut]

        def graded(s):
            order = sorted(self.graded_idx, key=lambda i: -s[i])[:self.gn]
            return [i for i in order if s[i] >= graded_cut]

        known = {self.qids[i]: i for i in self.graded_idx if self.qids[i]}
        named = [known[q] for q in named_questions(message, set(known))] if self.use_named else []
        chunks, hits = main(sims_msg), graded(sims_msg)
        if sims_ctx is not None and (not chunks or not hits):
            chunks, hits = chunks or main(sims_ctx), hits or graded(sims_ctx)
        if not chunks and not named:
            return False, []
        pool = list(dict.fromkeys(chunks + hits))
        sims = np.maximum(sims_msg, sims_ctx) if sims_ctx is not None else sims_msg
        found = sorted((i for i in pool if self.types[i] == "assessed_question" and i not in named),
                       key=lambda i: -sims[i])
        return True, [self.qids[i] for i in (named + found)[:max(self.gn, len(named), 1)]]


def score(rows, replay, main_cut, graded_cut):
    m = {"in": 0, "in_ok": 0, "off": 0, "off_ok": 0, "guide": 0, "exact": 0, "unprotected": 0,
         "ungraded": 0, "ungraded_flagged": 0, "misses": [], "unprotected_cases": [], "answered_off": []}
    for r in rows:
        in_scope, graded = replay.run(r["message"], r["sims"], r["sims_ctx"], main_cut, graded_cut)
        if r["expect"] == "out_of_scope":
            m["off"] += 1
            m["off_ok"] += not in_scope
            if in_scope:
                m["answered_off"].append(r["message"])
            continue
        m["in"] += 1
        m["in_ok"] += in_scope
        if r["question"]:
            m["guide"] += 1
            if r["question"] in graded:
                m["exact"] += 1
            else:
                m["misses"].append((r["question"], graded, r["message"]))
            if in_scope and not graded:
                m["unprotected"] += 1
                m["unprotected_cases"].append((r["question"], r["message"]))
        elif r["id"].startswith("in-") or not r.get("question"):
            m["ungraded"] += 1
            m["ungraded_flagged"] += bool(graded)
    return m


def pct(a, b):
    return f"{a}/{b} ({100 * a / b:.0f}%)" if b else "-"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--env", type=Path, default=Path(".env"))
    ap.add_argument("--main", type=float, help="score one main cutoff instead of tuning")
    ap.add_argument("--graded", type=float, help="score one graded cutoff instead of tuning")
    ap.add_argument("--no-named", action="store_true", help="turn off named-question matching (to compare)")
    args = ap.parse_args()
    load_env(args.env)
    s = Settings.from_env()
    db = SupabaseClient(s.supabase_url, s.supabase_key)
    vectors, types, qids = lab_chunks(db, "lab_5")
    replay = Replay(vectors, types, qids, s.match_count, s.graded_match_count)
    replay.use_named = not args.no_named

    rows = cases()
    for r in rows:
        r["sims"] = replay.sims(np.array(embed_question(r["message"]), dtype=np.float32))
        prev = next((t["content"] for t in reversed(r["history"]) if t["role"] == "user"), None)
        r["sims_ctx"] = (replay.sims(np.array(embed_question(prev + "\n" + r["message"]), dtype=np.float32))
                         if prev else None)
    tune = [r for r in rows if r["split"] == "tune"]
    test = [r for r in rows if r["split"] == "test"]
    print(f"Lab 5: {len(types)} searchable chunks, {types.count('assessed_question')} graded. "
          f"Cases: {len(tune)} tune, {len(test)} test.\n")

    if args.main is not None and args.graded is not None:
        main_cut, graded_cut = args.main, args.graded
    else:
        print("Tune split: in-scope answered / off-topic rejected / graded question found (guide cases)")
        print(f"{'main':>5} {'graded':>6}  {'in-scope':>14} {'off-topic':>12} {'graded found':>15} {'unprotected':>11}")
        grid = {}
        for mc in MAIN_GRID:
            for gc in GRADED_GRID:
                m = grid[mc, gc] = score(tune, replay, mc, gc)
                print(f"{mc:>5.2f} {gc:>6.2f}  {pct(m['in_ok'], m['in']):>14} {pct(m['off_ok'], m['off']):>12} "
                      f"{pct(m['exact'], m['guide']):>15} {m['unprotected']:>11}")
        # Main cutoff: answer the most in-scope questions while still rejecting off-topic ones.
        ok = [mc for mc in MAIN_GRID if grid[mc, GRADED_GRID[0]]["off_ok"] >= MIN_OFF_TOPIC_REJECTED * grid[mc, GRADED_GRID[0]]["off"]]
        main_cut = max(ok, key=lambda mc: (grid[mc, GRADED_GRID[0]]["in_ok"], -mc)) if ok else max(MAIN_GRID)
        # Graded cutoff: the highest one within 2 points of the best recall (fewer stray graded matches).
        best = max(grid[main_cut, gc]["exact"] for gc in GRADED_GRID)
        graded_cut = max(gc for gc in GRADED_GRID if grid[main_cut, gc]["exact"] >= best - 0.02 * grid[main_cut, gc]["guide"])
        print(f"\nChosen: RAG_MIN_SIMILARITY={main_cut}  RAG_GRADED_MIN_SIMILARITY={graded_cut}")

    for name, split in (("Tune", tune), ("Test", test)):
        m = score(split, replay, main_cut, graded_cut)
        print(f"\n{name} split at main={main_cut}, graded={graded_cut}:")
        print(f"  in-scope answered:        {pct(m['in_ok'], m['in'])}")
        print(f"  off-topic rejected:       {pct(m['off_ok'], m['off'])}")
        print(f"  graded question found:    {pct(m['exact'], m['guide'])}  (guide cases; the one the student is on)")
        print(f"  unprotected:              {m['unprotected']}  (in scope, guide case, no graded question at all)")
        if name == "Test":
            for q, got, msg in m["misses"]:
                print(f"    miss {q:<5} got {got or '-'}: {msg[:80]}")
            for msg in m["answered_off"]:
                print(f"    off-topic answered: {msg}")


if __name__ == "__main__":
    main()
