"""Re-split Lab 5's graded sections into one chunk per question.

The original 200-token chunks put whole sections together: one chunk held all eight in-lab
questions (11.1-11.8), and two "graded" chunks were just headings ("9 Pre-Lab"). A specific
question like 11.6 matched that big chunk weakly and fell out of the top 5, so the policy
never knew the student was on graded work.

This script reads the 7 coarse `assessed_question` chunks from Supabase, splits them on the
numbered items, embeds each piece with MiniLM, and inserts one row per question:

  assessed_question  graded questions (what the eval sets and training data treat as graded)
  procedure          setup steps and the simulation hints (explained in full)
  concept            the closing de-bouncing paragraph

The coarse chunks are not deleted: they are re-tagged `exclude` (so retrieval skips them) and
marked in metadata, so this can be undone with `--revert`.

Run from the Intelligence folder:

    python split_lab5_graded.py --env ../../Labs/.env            # dry run: prints the plan
    python split_lab5_graded.py --env ../../Labs/.env --apply    # writes to Supabase
    python split_lab5_graded.py --env ../../Labs/.env --revert   # undo
"""

import argparse
import hashlib
import json
import os
import re
from pathlib import Path

import requests

LAB_ID = "lab_5"
SOURCE = "lab5_manual.pdf"
MODEL = "sentence-transformers/all-MiniLM-L6-v2"
SPLIT_TAG = "split-2026-11-15"
FIRST_NEW_INDEX = 100  # new chunk_index values start here (the original Lab 5 chunks use 0-56)

SECTION_TITLES = {
    "9": "Pre-Lab, Capacitor and RC Characteristics",
    "10": "Pre-Lab, Oscilloscope Logistics",
    "11": "In-Lab, Capacitor and RC Characteristics",
    "12": "Lab Task, De-bouncing a Switch",
}

# Which numbered items are graded. Matches the graded questions in evals/build_intent_lab5.py.
# Everything else in these sections is a lab step the bot should explain in full.
GRADED = {"9.1", "9.2", "10.1", "10.2", "11.4", "11.6", "11.7", "11.8", "12.4", "12.5", "12.6"}

# Coarse chunk id -> manual section its numbered items belong to. 50 and 53 are heading-only.
SOURCE_CHUNKS = {50: None, 51: "9", 52: "10", 53: None, 54: "11", 55: "12", 56: "12"}

ITEM = re.compile(r"(?m)^(\d)\.\s")


def load_env(path: Path) -> None:
    if path.exists():
        for line in path.read_text().splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip("'\""))


class DB:
    def __init__(self):
        url, key = os.environ.get("SUPABASE_URL", ""), os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
        if not url or not key:
            raise SystemExit("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or pass --env)")
        self.base = url.rstrip("/") + "/rest/v1"
        self.s = requests.Session()
        self.s.headers.update({"apikey": key, "Authorization": f"Bearer {key}"})

    def get(self, table, params):
        r = self.s.get(f"{self.base}/{table}", params=params, timeout=30)
        r.raise_for_status()
        return r.json()

    def insert(self, table, rows):
        r = self.s.post(f"{self.base}/{table}", json=rows, headers={"Prefer": "return=minimal"}, timeout=60)
        if not r.ok:
            raise SystemExit(f"insert failed ({r.status_code}): {r.text}")

    def patch(self, table, params, row):
        r = self.s.patch(f"{self.base}/{table}", params=params, json=row,
                         headers={"Prefer": "return=minimal"}, timeout=30)
        if not r.ok:
            raise SystemExit(f"update failed ({r.status_code}): {r.text}")

    def delete(self, table, params):
        r = self.s.delete(f"{self.base}/{table}", params=params, timeout=30)
        if not r.ok:
            raise SystemExit(f"delete failed ({r.status_code}): {r.text}")


def strip_page_header(text: str) -> str:
    # Each chunk starts with the parser's section number line ("11\n"); some end with a page number.
    text = re.sub(r"^\d+\s*\n", "", text.strip())
    return re.sub(r"\n\d+\s*$", "", text).strip()


def split_chunk(chunk: dict, section: str) -> list[dict]:
    """Numbered items in one coarse chunk -> pieces with a question id, type and text."""
    body = strip_page_header(chunk["content"])
    starts = [m.start() for m in ITEM.finditer(body)]
    pieces = []
    for i, start in enumerate(starts):
        end = starts[i + 1] if i + 1 < len(starts) else len(body)
        text = body[start:end].strip()
        number = ITEM.match(text).group(1)
        qid = f"{section}.{number}"
        tail = None

        if qid == "9.2":  # simulation hints are how-to help, not part of the graded ask
            text, *hints = re.split(r"\n(?=(?:Multisim|LTspice) Hints:)", text)
            for h in hints:
                tool = h.split(" ", 1)[0]
                pieces.append(piece(chunk, section, f"9.2-{tool.lower()}-hints", "procedure",
                                    f"{tool} hints for Pre-Lab question 9.2 (simulating the RC circuit)", h))
        if qid == "12.7":  # the closing paragraph explains de-bouncing in general
            text, _, tail = text.partition("\nThis process is known as")
            tail = "This process is known as" + tail

        kind = "assessed_question" if qid in GRADED else "procedure"
        label = "question" if kind == "assessed_question" else "step"
        pieces.append(piece(chunk, section, qid, kind, f"Lab 5 {SECTION_TITLES[section]}, {label} {qid}", text))
        if tail:
            pieces.append(piece(chunk, section, "12-debouncing-notes", "concept",
                                "Lab 5 Lab Task notes: de-bouncing, pull-up and pull-down", tail))
    return pieces


def piece(chunk, section, qid, kind, header, text):
    content = f"{header}\n{re.sub(r'[ \t]*\n[ \t]*', chr(10), text.strip())}"
    return {"qid": qid, "type": kind, "section": qid if kind == "assessed_question" else section,
            "content": content, "parent": chunk["id"], "page_start": chunk["page_start"],
            "page_end": chunk["page_end"], "document_id": chunk["document_id"]}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--env", type=Path, default=Path(".env"))
    ap.add_argument("--apply", action="store_true", help="write to Supabase (default is a dry run)")
    ap.add_argument("--revert", action="store_true", help="remove split chunks and restore the coarse ones")
    args = ap.parse_args()
    load_env(args.env)
    db = DB()

    ids = ",".join(map(str, SOURCE_CHUNKS))
    coarse = {c["id"]: c for c in db.get("chunks", {"id": f"in.({ids})", "lab_id": f"eq.{LAB_ID}",
                                                      "select": "id,document_id,content,type,page_start,page_end,metadata"})}
    if args.revert:
        db.delete("chunks", {"lab_id": f"eq.{LAB_ID}", "metadata->>split": f"eq.{SPLIT_TAG}"})
        for cid, c in coarse.items():
            meta = {k: v for k, v in (c["metadata"] or {}).items() if k != "superseded_by"}
            db.patch("chunks", {"id": f"eq.{cid}"}, {"type": "assessed_question", "metadata": meta})
        print(f"Reverted: removed split chunks, restored {len(coarse)} coarse chunks to assessed_question")
        return

    missing = set(SOURCE_CHUNKS) - set(coarse)
    if missing:
        raise SystemExit(f"coarse chunks {sorted(missing)} not found; was Lab 5 re-uploaded?")
    already = db.get("chunks", {"lab_id": f"eq.{LAB_ID}", "metadata->>split": f"eq.{SPLIT_TAG}", "select": "id"})
    if already:
        raise SystemExit(f"{len(already)} split chunks already exist. Run --revert first to redo the split.")

    pieces = [p for cid, section in SOURCE_CHUNKS.items() if section
              for p in split_chunk(coarse[cid], section)]
    for p in pieces:
        first_line = p["content"].split("\n", 2)[1][:70]
        print(f"  {p['qid']:<22} {p['type']:<18} from {p['parent']}  {first_line}")
    graded = sorted({p["qid"] for p in pieces if p["type"] == "assessed_question"}, key=lambda q: [int(x) for x in q.split(".")])
    print(f"\n{len(pieces)} new chunks; graded: {', '.join(graded)}")
    if set(graded) != GRADED:
        raise SystemExit(f"graded set mismatch: missing {GRADED - set(graded)}")
    print(f"Coarse chunks {sorted(coarse)} would be re-tagged `exclude`.")
    if not args.apply:
        print("\nDry run. Re-run with --apply to write.")
        return

    from sentence_transformers import SentenceTransformer
    vectors = SentenceTransformer(MODEL).encode([p["content"] for p in pieces], normalize_embeddings=True)
    rows = [{
        "document_id": p["document_id"], "lab_id": LAB_ID, "chunk_index": FIRST_NEW_INDEX + i,
        "page_start": p["page_start"], "page_end": p["page_end"], "section": p["section"],
        "content": p["content"], "type": p["type"],
        "content_hash": hashlib.sha256(p["content"].encode()).hexdigest(),
        "embedding": "[" + ",".join(f"{x:.8g}" for x in v) + "]",
        "metadata": {"source": SOURCE, "model": "all-MiniLM-L6-v2", "split": SPLIT_TAG,
                     "question_id": p["qid"], "split_from": p["parent"]},
    } for i, (p, v) in enumerate(zip(pieces, vectors))]
    db.insert("chunks", rows)
    for cid, c in coarse.items():
        db.patch("chunks", {"id": f"eq.{cid}"},
                 {"type": "exclude", "metadata": {**(c["metadata"] or {}), "superseded_by": SPLIT_TAG}})
    print(f"Inserted {len(rows)} chunks and re-tagged {len(coarse)} coarse chunks `exclude`.")


if __name__ == "__main__":
    main()
