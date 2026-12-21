"""Spot when a student names a question ("prelab 1", "10.1", "in-lab 6", "the bonus").

Embeddings don't capture numbers, so "is the answer to 10.1 roll mode?" matched no graded
chunk at all. A named question is pulled in directly (rag/pipeline.py), ahead of the vector search.

The numbering follows the Lab 5 manual: Pre-Lab is sections 9-10, In-Lab is 11, Lab Task is 12.
Only ids that exist as graded chunks are used, so a named setup step ("step 11.2") is ignored here.
"""

import re

_UNIT = r"(?!\s*(?:v\b|mv|kv|k\b|kΩ|ω|Ω|ohm|uf|µf|μf|nf|pf|mf|ms|us|µs|s\b|sec|%|a\b|ma|hz|khz|x\b))"

# (pattern, function from match to question id)
_PATTERNS = [
    # "prelab 9.1", "pre-lab question 10.2", "in-lab 11.6", "lab task 12.4"
    (re.compile(r"\b(?:pre[\s-]?lab|in[\s-]?lab|lab\s*task)\s*(?:question|q|#|part|number|no\.?)?\s*(9|10|11|12)\.(\d)\b" + _UNIT, re.I),
     lambda m: f"{m.group(1)}.{m.group(2)}"),
    # "prelab 1", "prelab question 2"  -> 9.1, 9.2 (the RC questions; 10.x is "oscilloscope logistics")
    (re.compile(r"\bpre[\s-]?lab\s*(?:question|q|#|part|number|no\.?)?\s*([12])\b(?!\.\d)", re.I),
     lambda m: f"9.{m.group(1)}"),
    # "in-lab 6", "inlab question 7"  -> 11.n
    (re.compile(r"\bin[\s-]?lab\s*(?:question|q|#|part|step|number|no\.?)?\s*([1-8])\b(?!\.\d)", re.I),
     lambda m: f"11.{m.group(1)}"),
    # "lab task 4", "task question 5"  -> 12.n
    (re.compile(r"\b(?:lab\s*)?task\s*(?:question|q|#|part|step|number|no\.?)?\s*([1-7])\b(?!\.\d)", re.I),
     lambda m: f"12.{m.group(1)}"),
    # bare "10.1", "question 11.6", "12.6 answer" (not "12.5 V" or "10.1 kΩ")
    (re.compile(r"(?<![\d.])(9|10|11|12)\.([1-8])(?![\d.])" + _UNIT, re.I),
     lambda m: f"{m.group(1)}.{m.group(2)}"),
    # "the bonus", "bonus question", "math mode bonus" -> 11.8
    (re.compile(r"\bbonus\b", re.I), lambda m: "11.8"),
]


def named_questions(message: str, known: set[str] | None = None) -> list[str]:
    """Question ids the message names, in order of appearance, limited to `known` if given."""
    found = []
    for pattern, to_id in _PATTERNS:
        for m in pattern.finditer(message):
            found.append((m.start(), to_id(m)))
    ids = list(dict.fromkeys(qid for _, qid in sorted(found)))
    return [q for q in ids if known is None or q in known]
