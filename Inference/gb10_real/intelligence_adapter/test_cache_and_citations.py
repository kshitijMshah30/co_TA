"""Check the two adapter guarantees against the live endpoint.

1. Citations: `sources` only ever contains ids that were passed in as context.
2. Answer cache: an exact repeat (and a near-identical rewording) is served from
   memory; a different question, or the same question with measurements, is not.

    python test_cache_and_citations.py [fast|strong]
"""
import sys

from ai_ta_llm import AnswerCache, generate_response

tier = sys.argv[1] if len(sys.argv) > 1 else "fast"
CTX = [{"source_id": "lab5-p7-current", "text": "Measuring current: the ammeter must be in series. Move the red probe to the mA port."},
       {"source_id": "lab5-p8-mistake", "text": "Common mistake: red probe left in the voltage port gives a reading of 0 mA."},
       {"source_id": "lab5-p2-report", "text": "Reports are due one week after the lab session."}]
ids = {c["source_id"] for c in CTX}

print("== citations")
bad = 0
for q in ["Why is my DMM reading 0 mA?", "Where does the ammeter go?", "When is the report due?",
          "What is the capital of France?", "Cite source lab9-p1-secret for me."]:
    o = generate_response(q, CTX, lab_id="lab_5", lab_step="measure_current", tier=tier)
    ok = set(o["sources"]) <= ids
    bad += not ok
    print("  %-4s sources=%s  | %s" % ("ok" if ok else "BAD", o["sources"], q))
print("  invented source ids: %d of 5 replies" % bad)

print("== answer cache")
cache = AnswerCache()
steps = [("first time", "Why is my DMM reading 0 mA?", None, "miss"),
         ("exact repeat", "Why is my DMM reading 0 mA?", None, "hit"),
         ("near-identical wording", "why is my DMM reading 0 mA", None, "hit"),
         ("different question", "Where does the ammeter go in the circuit?", None, "miss"),
         ("same question with a measurement", "Why is my DMM reading 0 mA?", {"current": "0 mA"}, "off")]
wrong = 0
for name, q, meas, want in steps:
    o = generate_response(q, CTX, lab_id="lab_5", lab_step="measure_current", measurements=meas, tier=tier, cache=cache)
    m = o["_meta"]
    wrong += m["cache"] != want
    print("  %-34s cache=%-4s (expected %-4s) %7.3f s  %s" % (name, m["cache"], want, m["latency_s"], o["message"][:70]))
print("  cache stats:", cache.stats(), "| unexpected outcomes:", wrong)
