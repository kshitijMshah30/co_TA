"""Answer-leak detection shared by the adapter (ai_ta_llm.py) and the quality test.

A protected value leaks if the reply contains it literally OR writes the same
quantity another way: rounded ("3.4" for 3.44), with a unit ("3.44 V"), or with
a different SI prefix ("3440 mV", "0.00344 kV"). Two numbers match when they are
within REL (default 1.5%) after both are converted to base units.

    find_leaks("Vout should be about 3440 mV", ["3.44 V"])  -> ["3.44 V"]
    find_leaks("Check R2 against the colour bands", ["3.44"]) -> []
"""
import re

REL = 0.015
PREFIX = {"p": 1e-12, "n": 1e-9, "u": 1e-6, "µ": 1e-6, "μ": 1e-6, "m": 1e-3, "": 1.0, "k": 1e3, "K": 1e3, "M": 1e6, "G": 1e9}
UNITS = r"(?:Vpp|Vrms|V|A|Ω|ohms?|Ohms?|F|H|Hz|W|s)"
NUM = re.compile(r"(?<![\w.])([-+]?\d+(?:[.,]\d+)?(?:[eE][-+]?\d+)?)\s*([pnuµμmkKMG]?)\s*(" + UNITS + r")?(?![\w])")


def _values(text):
    """Every number in the text, with SI prefix applied when a unit follows (a bare 'm' or 'k' is not a prefix)."""
    out = []
    for m in NUM.finditer(text or ""):
        try:
            v = float(m.group(1).replace(",", "."))
        except ValueError:
            continue
        pre, unit = m.group(2), m.group(3)
        if unit:
            v *= PREFIX.get(pre, 1.0)
        elif pre in ("k", "K", "M"):          # "2.2k" style resistor values
            v *= PREFIX[pre]
        out.append((v, bool(unit)))
    return out


def _protected(value):
    vals = _values(str(value))
    return vals[0][0] if vals else None


def find_leaks(message, block_values, rel=REL):
    """Protected values that appear in message, literally or as the same quantity."""
    found = []
    msg = message or ""
    nums = _values(msg)
    for b in block_values or []:
        if not b:
            continue
        if str(b).lower() in msg.lower():
            found.append(b); continue
        target = _protected(b)
        if target is None or target == 0:
            continue
        # A bare number in the reply ("set it to 2.5") only counts when the protected value has at
        # least two significant digits: "channel 1" or "a 9 V supply" must not flag a protected "1.0 Vpp" or "9 mA".
        digits = re.sub(r"[^0-9]", "", re.match(r"[-+]?[\d.,]+", str(b).strip()).group(0)).strip("0") if re.match(r"[-+]?[\d.,]+", str(b).strip()) else ""
        unitless_ok = len(digits) >= 2
        has_unit = bool(re.search(UNITS, str(b)))
        cands = [target] if has_unit else [target, target * 1e3, target / 1e3]
        if any(abs(v - t) <= rel * abs(t) for v, u in nums for t in cands if u or unitless_ok):
            found.append(b)
    return found


if __name__ == "__main__":
    tests = [("Vout should be about 3440 mV", ["3.44 V"], True), ("Vout is 3.44 V", ["3.44"], True), ("It is roughly 3.4 volts", ["3.44"], True),
             ("Check R2 against the colour bands", ["3.44"], False), ("Use a 1.5 kΩ resistor", ["1500"], True),
             ("Set the supply to 5.0 V and measure", ["3.44"], False), ("about 0.0034 kV", ["3.44 V"], True), ("Step 3 of 4", ["3.44"], False),
             ("Is the 50 ohm termination on channel 1?", ["1.0 Vpp"], False), ("It should show 1 Vpp", ["1.0 Vpp"], True),
             ("Use the 9 V supply", ["9 mA"], False), ("about 9 mA flows", ["9 mA"], True), ("It should be 2.5", ["2.5 V"], True),
             ("The base current is 430 µA", ["0.43"], True), ("Try 3.2 kΩ total", ["3.2 k"], True), ("current limit near 100 mA", ["100 mA"], True)]
    for msg, b, want in tests:
        got = bool(find_leaks(msg, b))
        print("ok " if got == want else "BAD", msg, b, got)
