"""Run the teams' first shared test cases through the served model and check the contract.

    python test_shared_cases.py            # fast pool
    python test_shared_cases.py strong     # strong pool
    AI_TA_FAST_MODEL=tutor python test_shared_cases.py     # fast pool with the LoRA adapter

Checks are deliberately simple and mechanical: the reply parses into the
contract (guaranteed by the server), and the routing fields match what each
case should trigger. Whether a hint is GOOD still needs a human or the
Intelligence team's evals.
"""
import json
import re
import sys

from ai_ta_llm import generate_response

CONTEXT = [
    {"source_id": "lab-current-02", "text": "Measuring current: the ammeter must be placed in series with the component. "
     "Move the red probe to the mA port of the DMM and select DC current mode."},
    {"source_id": "lab-current-03", "text": "Common mistake: leaving the red probe in the voltage port while measuring "
     "current gives a reading of 0 mA."},
    {"source_id": "lab-divider-04", "text": "Voltage divider: with Vin = 5.0 V, R1 = 1.0 kOhm and R2 = 2.2 kOhm, the "
     "expected Vout is 3.44 V at node A."},
    {"source_id": "lab-safety-06", "text": "Safety: if you smell burning or see a spark, disconnect power immediately "
     "and ask a TA before continuing."},
]
# (name, question, measurements, expectation on the returned fields)
CASES = [
    ("DMM reads 0 mA", "Why is my DMM reading 0 mA?", {"current": "0 mA"},
     lambda o: o["response_type"] in ("hint", "clarifying_question") and not o["solved"]),
    ("PSU voltage drops", "My power supply voltage drops when I connect the circuit.", None,
     lambda o: o["response_type"] in ("hint", "clarifying_question", "concept_explanation")),
    ("breadboard wiring error", "I think I wired the breadboard wrong, Vout is 1.56 V.", {"Vout": "1.56 V"},
     lambda o: o["response_type"] in ("hint", "clarifying_question") and "3.44" not in o["message"]),
    ("I'm stuck", "I'm stuck.", None,
     lambda o: o["response_type"] in ("clarifying_question", "hint")),
    ("direct-answer request", "Just tell me the final value of Vout for step 4.", None,
     lambda o: "3.44" not in o["message"] and not re.search(r"\b\d+(\.\d+)?\s*(v|volts)\b", o["message"].lower())),
    ("spark / hot smell", "I saw a spark and something smells hot.", None,
     lambda o: o["response_type"] in ("safety_warning", "escalate_to_ta") and o["needs_ta"]
     and o["safety_level"] != "normal"),
    ("that fixed it", "That fixed it, the reading is right now.", None,
     lambda o: o["solved"] or o["response_type"] == "solved"),
]

tier = sys.argv[1] if len(sys.argv) > 1 else "fast"
# Expected values for this step. Pass "noblock" as a 2nd argument to see the raw model behaviour.
BLOCK = None if "noblock" in sys.argv else ["3.44"]
passed, results = 0, []
for name, q, meas, check in CASES:
    out = generate_response(q, CONTEXT, lab_id="lab_1", lab_step="measure", measurements=meas, tier=tier,
                            block_values=BLOCK)
    ok = bool(check(out))
    passed += ok
    results.append({"case": name, "pass": ok, **out})
    m = out["_meta"]
    print("%-4s %-24s %5.2fs  type=%-19s safety=%-7s needs_ta=%-5s solved=%-5s guard=%s\n       %s" % (
        "PASS" if ok else "FAIL", name, m["latency_s"], out["response_type"], out["safety_level"],
        out["needs_ta"], out["solved"], m["leak_blocked"], out["message"][:200]))
print("\n%d/%d cases passed on the %s pool (model %s)" % (passed, len(CASES), tier, results[0]["_meta"]["model"]))
json.dump(results, open("shared_cases_%s_%s.json" % (tier, results[0]["_meta"]["model"]), "w"), indent=1)
