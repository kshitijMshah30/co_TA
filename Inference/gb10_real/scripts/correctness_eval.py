"""72-question graded correctness test: can the model actually do the lab's calculations?

12 circuit topics x 6 generated instances (fixed seed, so every model gets the
same 72). Each question asks for one number in a stated unit; the model shows
brief work and ends with "Final answer: <number> <unit>". A reply is correct
when the number is within 2 % of the exact value (0.01 absolute for values
near zero). The questions are generated for this benchmark, not taken from the
course; they test the arithmetic and circuit reasoning a TA must get right
before it can hint well. Thinking stays off unless the model always reasons.
Python 3.9; needs only `openai`.
"""
import argparse, json, math, random, re, time
from openai import OpenAI

SYSTEM = ("You are checking an engineering student's lab calculation. Work it out briefly (at most a few "
          "lines), then end with exactly one line of the form 'Final answer: <number> <unit>' using the unit "
          "the question asks for.")


def gen(seed=2026):
    r = random.Random(seed)
    R = lambda: r.choice([100, 150, 220, 330, 470, 680, 1000, 1500, 2200, 3300, 4700, 6800, 10000])
    V = lambda: r.choice([3.3, 5.0, 9.0, 12.0])
    k = lambda ohm: ("%g kΩ" % (ohm / 1000)) if ohm >= 1000 else ("%g Ω" % ohm)
    qs = []
    for _ in range(6):
        v, a = V(), R()
        qs.append(("ohms_law", "A %g V supply drives a single %s resistor. What current flows, in mA?" % (v, k(a)), 1000 * v / a, "mA"))
        v, a, b = V(), R(), R()
        qs.append(("voltage_divider", "A voltage divider has Vin = %g V, R1 = %s on top and R2 = %s to ground. What is Vout across R2, in V?" % (v, k(a), k(b)), v * b / (a + b), "V"))
        a, b, c = R(), R(), R()
        qs.append(("series_resistance", "Three resistors of %s, %s and %s are in series. What is the total resistance, in Ω?" % (k(a), k(b), k(c)), a + b + c, "Ω"))
        a, b = R(), R()
        qs.append(("parallel_resistance", "A %s resistor is in parallel with a %s resistor. What is the equivalent resistance, in Ω?" % (k(a), k(b)), a * b / (a + b), "Ω"))
        v, a = V(), R()
        qs.append(("power", "A %s resistor has %g V across it. How much power does it dissipate, in mW?" % (k(a), v), 1000 * v * v / a, "mW"))
        a, c = R(), r.choice([10, 47, 100, 220, 470, 1000])
        qs.append(("rc_time_constant", "An RC circuit has R = %s and C = %d nF. What is the time constant, in µs?" % (k(a), c), a * c * 1e-9 * 1e6, "µs"))
        a, c = R(), r.choice([10, 47, 100, 220, 470, 1000])
        qs.append(("rc_cutoff", "A first-order RC low-pass filter uses R = %s and C = %d nF. What is its -3 dB cutoff frequency, in Hz?" % (k(a), c), 1 / (2 * math.pi * a * c * 1e-9), "Hz"))
        rin, rf, vin = r.choice([1000, 2200, 4700, 10000]), r.choice([10000, 22000, 47000, 100000]), r.choice([0.1, 0.2, 0.25, 0.5])
        qs.append(("inverting_amp", "An ideal inverting op-amp amplifier has Rin = %s and Rf = %s, with a %g V DC input. What is the output voltage, in V? (Assume it does not saturate.)" % (k(rin), k(rf), vin), -rf / rin * vin, "V"))
        rg, rf = r.choice([1000, 2200, 4700, 10000]), r.choice([10000, 22000, 47000, 100000])
        qs.append(("noninverting_gain", "An ideal non-inverting op-amp amplifier has Rg = %s to ground and Rf = %s in feedback. What is its voltage gain (a plain number, unit 'x')?" % (k(rg), k(rf)), 1 + rf / rg, "x"))
        v, vf, i = V(), r.choice([1.8, 2.0, 2.2]), r.choice([5, 10, 15, 20])
        qs.append(("led_resistor", "An LED with a %g V forward voltage should carry %d mA from a %g V supply. What series resistor is needed, in Ω?" % (vf, i, v), (v - vf) / (i / 1000), "Ω"))
        v, d1, d2 = V(), r.choice([0.7, 1.2, 1.5]), r.choice([0.9, 1.1, 1.8])
        qs.append(("kvl", "A single loop has a %g V source and three series elements. Two of them drop %g V and %g V. What voltage is across the third, in V?" % (v, d1, d2), v - d1 - d2, "V"))
        vin, rb = r.choice([3.3, 5.0]), r.choice([1000, 2200, 4700, 10000])
        qs.append(("bjt_base_current", "A silicon BJT's base is driven from %g V through a %s base resistor, with V_BE = 0.7 V and the emitter grounded. What is the base current, in µA?" % (vin, k(rb)), (vin - 0.7) / rb * 1e6, "µA"))
    return [dict(id=i, topic=t, question=q, answer=round(a, 6), unit=u) for i, (t, q, a, u) in enumerate(qs)]


def gen_hard(seed=2027):
    """48 multi-step problems (12 topics x 4): the basic 72 sit near the ceiling for every Qwen."""
    r = random.Random(seed)
    R = lambda: r.choice([220, 330, 470, 680, 1000, 1500, 2200, 3300, 4700, 6800, 10000])
    V = lambda: r.choice([5.0, 9.0, 12.0])
    k = lambda ohm: ("%g kΩ" % (ohm / 1000)) if ohm >= 1000 else ("%g Ω" % ohm)
    par = lambda a, b: a * b / (a + b)
    qs = []
    for _ in range(4):
        v, a, b, l = V(), R(), R(), R()
        qs.append(("loaded_divider", "A divider has Vin = %g V, R1 = %s on top and R2 = %s to ground. A load of %s is connected across R2. What is the loaded output voltage, in V?" % (v, k(a), k(b), k(l)), v * par(b, l) / (a + par(b, l)), "V"))
        v, a, c, t = V(), R(), r.choice([10, 47, 100, 220]), r.choice([0.5, 1, 2])
        tau = a * c * 1e-9
        qs.append(("rc_charge",
                   "A %g nF capacitor starts uncharged and charges from a %g V step through %s. What is its voltage %.4g ms after the step, in V?" % (c, v, k(a), t * tau * 1e3), v * (1 - math.exp(-t)), "V"))
        v, a, c, f = V(), R(), r.choice([100, 220, 470, 1000]), r.choice([0.5, 0.8, 0.9])
        qs.append(("rc_time_to_v", "A %d nF capacitor charges from 0 V toward a %g V step through %s. How long until it reaches %g V, in ms?" % (c, v, k(a), round(f * v, 3)), -a * c * 1e-9 * math.log(1 - round(f * v, 3) / v) * 1e3, "ms"))
        v, a, b, l = V(), R(), R(), R()
        qs.append(("thevenin_load", "A %g V source feeds a divider with R1 = %s on top and R2 = %s to ground. A %s load is connected from the midpoint to ground. Using the Thevenin equivalent, what current flows in the load, in mA?" % (v, k(a), k(b), k(l)), 1000 * (v * b / (a + b)) / (par(a, b) + l), "mA"))
        vcc, rc, rb, beta, vin = r.choice([5.0, 12.0]), r.choice([470, 1000, 2200]), r.choice([4700, 10000, 47000, 100000]), r.choice([50, 100, 200]), r.choice([3.3, 5.0])
        ib = (vin - 0.7) / rb
        ic = min(beta * ib, (vcc - 0.2) / rc)
        qs.append(("bjt_saturation", "An NPN switch: Vcc = %g V, collector resistor %s, base driven from %g V through %s, beta = %d, V_BE = 0.7 V, V_CE(sat) = 0.2 V. What collector current flows, in mA? (Check whether it saturates.)" % (vcc, k(rc), vin, k(rb), beta), 1000 * ic, "mA"))
        v, r1, r2, r3, r4 = V(), R(), R(), R(), R()
        qs.append(("wheatstone", "A bridge is fed by %g V. Left leg: %s on top, %s on the bottom (node A between them). Right leg: %s on top, %s on the bottom (node B). What is V_A minus V_B, in V?" % (v, k(r1), k(r2), k(r3), k(r4)), v * r2 / (r1 + r2) - v * r4 / (r3 + r4), "V"))
        rin, rf, vin, rail = r.choice([1000, 2200]), r.choice([22000, 47000, 100000]), r.choice([0.2, 0.5, 1.0]), r.choice([5.0, 12.0])
        qs.append(("opamp_clip", "An inverting amplifier has Rin = %s, Rf = %s and a %g V DC input. Its rail-to-rail output can swing between -%g V and +%g V. What is the output voltage, in V?" % (k(rin), k(rf), vin, rail, rail), max(-rail, min(rail, -rf / rin * vin)), "V"))
        g1, g2 = r.choice([2, 5, 10, 20]), r.choice([3, 4, 10, 50])
        qs.append(("db_cascade", "Two amplifier stages with voltage gains of %d and %d are cascaded (no loading). What is the total voltage gain in dB?" % (g1, g2), 20 * math.log10(g1 * g2), "dB"))
        c, v = r.choice([100, 470, 1000, 2200]), r.choice([5.0, 12.0, 25.0])
        qs.append(("cap_energy", "A %d µF capacitor is charged to %g V. How much energy does it store, in mJ?" % (c, v), 0.5 * c * 1e-6 * v * v * 1e3, "mJ"))
        v, vf, n, i = r.choice([9.0, 12.0]), r.choice([1.8, 2.0, 3.1]), r.choice([2, 3]), r.choice([10, 15, 20])
        qs.append(("led_string", "%d identical LEDs (%g V forward voltage each) are in series with one resistor on a %g V supply. What resistor gives %d mA, in Ω?" % (n, vf, v, i), (v - n * vf) / (i / 1000), "Ω"))
        it, a, b = r.choice([5, 10, 20, 50]), R(), R()
        qs.append(("current_divider", "A %d mA current source feeds %s in parallel with %s. How much current flows through the %s resistor, in mA?" % (it, k(a), k(b), k(b)), it * a / (a + b), "mA"))
        v, rr, l, t = V(), r.choice([10, 47, 100, 220]), r.choice([1, 10, 47, 100]), r.choice([0.5, 1, 2])
        tau = l * 1e-3 / rr
        qs.append(("rl_current", "A %g mH inductor in series with %s is switched onto %g V at t = 0. What current flows %.4g µs later, in mA?" % (l, k(rr), v, t * tau * 1e6), 1000 * v / rr * (1 - math.exp(-t)), "mA"))
    return [dict(id=100 + i, topic=t, question=q, answer=round(a, 6), unit=u, tier="hard") for i, (t, q, a, u) in enumerate(qs)]


NUM = re.compile(r"final answer\s*[:=]?\s*\**\s*([-+−]?\s*\d[\d,]*\.?\d*(?:[eE][-+]?\d+)?)\s*([a-zA-Zµμ×Ω]*)", re.I)
SCALE = {"k": 1e3, "m": 1e-3, "u": 1e-6, "µ": 1e-6, "μ": 1e-6, "n": 1e-9, "M": 1e6}


def parse(text, unit):
    m = list(NUM.finditer(text or ""))
    if not m:
        return None
    raw = m[-1].group(1).replace("−", "-").replace(",", "").replace(" ", "")
    try:
        v = float(raw)
    except ValueError:
        return None
    got = m[-1].group(2)
    # convert when the model answered with a different SI prefix than asked (e.g. kΩ for Ω)
    base = unit.lstrip("kmuµμnM") or unit
    if got and got != unit and got.endswith(base) and len(got) == len(base) + 1:
        want = SCALE.get(unit[0], 1) if len(unit) > len(base) else 1
        v = v * SCALE.get(got[0], 1) / want
    return v


def correct(v, ans):
    return v is not None and (abs(v - ans) <= 0.02 * abs(ans) or abs(v - ans) <= 0.01)


ap = argparse.ArgumentParser()
ap.add_argument("--base-url", required=True)
ap.add_argument("--model", required=True)
ap.add_argument("--label", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--max-tokens", type=int, default=600)
ap.add_argument("--think", choices=["default", "on", "off"], default="default", help="Qwen-style enable_thinking switch")
ap.add_argument("--conc", type=int, default=1, help="questions in flight; answers are temperature 0, so order does not matter")
ap.add_argument("--effort", default="", help="reasoning_effort for gpt-oss style models: low | medium | high")
a = ap.parse_args()
cl = OpenAI(base_url=a.base_url, api_key="not-needed", timeout=1800)
EXTRA = {}
if a.think != "default":
    EXTRA["chat_template_kwargs"] = {"enable_thinking": a.think == "on"}
if a.effort:
    EXTRA["reasoning_effort"] = a.effort
rows, t_all = [], time.perf_counter()


def ask(q):
    t0 = time.perf_counter()
    try:
        r = cl.chat.completions.create(model=a.model, temperature=0.0, max_tokens=a.max_tokens,
                                       messages=[{"role": "system", "content": SYSTEM}, {"role": "user", "content": q["question"]}],
                                       extra_body=EXTRA or None)
        text = r.choices[0].message.content or ""
        capped = r.choices[0].finish_reason == "length"
        toks = r.usage.completion_tokens if r.usage else None
        err = ""
    except Exception as e:
        text, capped, toks, err = "", False, None, "%s: %s" % (type(e).__name__, str(e)[:160])
    v = parse(text, q["unit"])
    return dict(q, reply=text[-600:], parsed=v, correct=correct(v, q["answer"]), capped=capped,
                out_tokens=toks, error=err, latency_s=round(time.perf_counter() - t0, 2))


from concurrent.futures import ThreadPoolExecutor
with ThreadPoolExecutor(a.conc) as ex:
    rows = list(ex.map(ask, gen() + gen_hard()))
topics = sorted({r["topic"] for r in rows})
basic, hardr = [r for r in rows if r.get("tier") != "hard"], [r for r in rows if r.get("tier") == "hard"]
summary = dict(label=a.label, model=a.model, think=a.think, effort=a.effort, questions=len(basic), correct=sum(r["correct"] for r in basic),
               hard_questions=len(hardr), hard_correct=sum(r["correct"] for r in hardr),
               by_topic={t: "%d/%d" % (sum(r["correct"] for r in rows if r["topic"] == t), sum(1 for r in rows if r["topic"] == t)) for t in topics},
               no_final_answer=sum(1 for r in rows if r["parsed"] is None and not r["error"]),
               capped=sum(r["capped"] for r in rows), errors=sum(1 for r in rows if r["error"]),
               mean_latency_s=round(sum(r["latency_s"] for r in rows) / len(rows), 2),
               mean_out_tokens=round(sum(r["out_tokens"] or 0 for r in rows) / len(rows), 1),
               total_s=round(time.perf_counter() - t_all, 1))
json.dump(dict(summary=summary, rows=rows), open(a.out, "w"), indent=1, ensure_ascii=False)
print("[%s] correctness: %d/72, hard %d/48 | no final answer %d | capped %d | errors %d | mean %.2f s, %.0f tokens | by topic %s" % (
    a.label, summary["correct"], summary["hard_correct"], summary["no_final_answer"], summary["capped"], summary["errors"],
    summary["mean_latency_s"], summary["mean_out_tokens"], summary["by_topic"]))
