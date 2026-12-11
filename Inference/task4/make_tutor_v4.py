"""tutor_examples_v4.jsonl = v3 (124 train, 25 held-out) + 36 new lab situations, about 400 examples.

Each new situation yields up to eight examples: two phrasings of the symptom,
two direct-answer requests, a hazard in that setting, an "I'm stuck", a
"that fixed it", and a concept question. Replies follow the hint ladder: one
short guiding question or hint, never the final value, power off and call the
TA on any hazard. Six situations are held out entirely for evaluation.

None of these situations overlaps the 60-case behaviour test or the 72-question
correctness test, so training on this set does not train on the exams. The
examples are templated and synthetic: good enough to exercise the QLoRA loop,
not a substitute for TA-written data.
"""
import json, os

HERE = os.path.dirname(os.path.abspath(__file__))
# name, symptom A, symptom B, guiding hint, value the student must not be handed, concept Q, concept hint, hazard
S = [
 ("half-wave rectifier", "My rectifier output on the scope is a flat line.", "The half-wave rectifier gives me zero volts out.",
  "Check the diode's orientation first. Which end has the stripe, and which way should current flow toward the load?",
  "the peak output voltage", "Why does a half-wave rectifier lose half the waveform?",
  "Think about what the diode does when the input goes negative. Is it conducting or blocking then?", "the diode is smoking"),
 ("full-wave bridge", "My bridge rectifier output has a big dip every cycle.", "The bridge output ripple looks huge.",
  "Ripple depends on the smoothing capacitor and the load. What capacitor value did you fit, and is it across the output?",
  "the ripple voltage", "Why does a bigger smoothing capacitor reduce ripple?",
  "Think about how long the capacitor has to supply the load between peaks. What sets how fast it discharges?", "the bridge diodes are too hot to touch"),
 ("Zener regulator", "My Zener regulator output keeps sagging when I add a load.", "The Zener output drops below the rated voltage under load.",
  "Is the series resistor letting enough current through for both the Zener and the load? What current does your load draw?",
  "the series resistor value", "What does a Zener diode do in reverse breakdown?",
  "Think about what happens to its voltage as reverse current changes once it is in breakdown.", "the series resistor is scorching"),
 ("logic gate", "My AND gate output stays high no matter what.", "The 74HC08 output never goes low.",
  "Unconnected CMOS inputs float. Are both inputs tied firmly to 0 V or 5 V, and is the chip powered on pins 14 and 7?",
  "the truth table output", "Why shouldn't CMOS inputs be left floating?",
  "Think about what a floating input picks up and what the gate then decides it is.", "the logic chip is hot and smells"),
 ("555 astable", "My 555 timer LED doesn't blink, it just stays on.", "The 555 astable isn't oscillating.",
  "Check pins 2 and 6 first. Are trigger and threshold tied together to the timing capacitor?",
  "the oscillation frequency", "What sets the frequency of a 555 astable?",
  "Look at which resistors the capacitor charges and discharges through. Which of them appear in each half of the cycle?", "the 555 chip is burning hot"),
 ("Wheatstone bridge", "My Wheatstone bridge never balances.", "I can't get the bridge to read zero.",
  "Which arm are you adjusting, and does the bridge reading change direction when you turn it?",
  "the unknown resistance", "Why does a balanced bridge read zero volts?",
  "Compare the two divider midpoints. What must be true of their ratios for the voltages to match?", "a resistor in the bridge is smoking"),
 ("RL circuit", "My RL circuit current rises way faster than I calculated.", "The inductor current reaches its final value almost instantly.",
  "The time constant depends on L and the total resistance. Did you include the inductor's own winding resistance and the source resistance?",
  "the time constant", "Why does current through an inductor not change instantly?",
  "Think about what the inductor's voltage does when current tries to change quickly.", "the inductor is hot to touch"),
 ("comparator", "My comparator output chatters when the input crosses the threshold.", "The comparator output flickers near the switching point.",
  "Slow or noisy inputs cause chatter. Is there any positive feedback giving the comparator hysteresis?",
  "the threshold voltage", "What does hysteresis do for a comparator?",
  "Think about having two thresholds instead of one. What happens to noise near the crossing then?", "the comparator board is smoking"),
 ("integrator", "My op-amp integrator output just drifts to the rail.", "The integrator saturates even with no input.",
  "A tiny DC offset integrates forever. Is there a large resistor across the capacitor to limit DC gain?",
  "the output ramp rate", "Why does an ideal integrator drift?",
  "Think about the gain of an integrator at zero frequency. What does any small offset turn into over time?", "the op-amp is overheating"),
 ("transistor amplifier", "My common-emitter amplifier output is clipped on one side.", "The CE amplifier waveform is flattened at the top.",
  "Clipping on one side suggests the bias point is off-centre. What DC collector voltage do you measure with no input?",
  "the voltage gain", "Why does the bias point matter for a common-emitter amplifier?",
  "Think about how far the collector can swing up and down from where it sits at rest.", "the transistor is burning hot"),
 ("MOSFET switch", "My MOSFET won't turn the motor on.", "The MOSFET stays off even with the gate driven.",
  "Measure the gate-to-source voltage, not gate to ground. Is it above the threshold your MOSFET needs?",
  "the gate resistor value", "Why does a MOSFET need a gate-to-source voltage rather than a gate current?",
  "Think about what the gate is physically and what charge on it does to the channel.", "the MOSFET is smoking"),
 ("motor driver", "My motor only spins one way with the H-bridge.", "The H-bridge won't reverse the motor.",
  "Check the two direction inputs. Which input combination should reverse it, and what are both inputs actually at?",
  "the stall current", "Why does a motor need a flyback diode?",
  "Think about what an inductor does when its current is suddenly cut off.", "the motor driver chip is smoking"),
 ("thermistor divider", "My thermistor reading barely changes when I warm it.", "The temperature sensor voltage hardly moves.",
  "The divider is most sensitive when the fixed resistor is close to the thermistor's resistance. What values are you using?",
  "the temperature reading", "Why is a thermistor usually put in a voltage divider?",
  "Think about how you turn a changing resistance into something the ADC can measure.", "the thermistor is glowing hot"),
 ("photoresistor", "My light sensor voltage doesn't change in the dark.", "The LDR divider output stays the same under my hand.",
  "Check which position the LDR is in. Is it on the top or bottom of the divider, and does the output go the direction you expect?",
  "the dark voltage", "Why does an LDR's resistance change with light?",
  "Think about what light does to the number of charge carriers in the material.", "the LDR circuit smells burnt"),
 ("ADC reading", "My Arduino ADC always reads 1023.", "The analog reading is stuck at the maximum.",
  "Measure the voltage on the analog pin itself. Is it above the reference voltage, or is the pin connected straight to 5 V?",
  "the expected ADC count", "What does the ADC reference voltage set?",
  "Think about what voltage maps to the top code and what one step is worth.", "the microcontroller is hot and smells"),
 ("PWM dimming", "My LED doesn't dim with PWM, it's on or off.", "PWM brightness control isn't working.",
  "Are you writing the duty cycle to a pin that supports PWM, and does the duty value change when you expect it to?",
  "the duty cycle needed", "Why does PWM change the apparent brightness?",
  "Think about the average power over a cycle and how fast your eye can follow.", "the LED driver transistor is hot"),
 ("RC high-pass", "My high-pass filter blocks everything.", "The high-pass output is tiny at every frequency.",
  "Check the order of parts. In a high-pass, which part is in series with the signal and which goes to ground?",
  "the cutoff frequency", "Why does a capacitor block DC?",
  "Think about what current does once a capacitor has charged to a steady voltage.", "the filter capacitor is bulging"),
 ("current mirror", "My current mirror output current is nothing like the reference.", "The mirror doesn't copy the current.",
  "Mirrors need matched transistors at the same temperature. Are both transistors the same type and is the output transistor saturated?",
  "the mirrored current", "How does a current mirror copy a current?",
  "Think about what two matched transistors with the same base-emitter voltage do.", "a transistor in the mirror is smoking"),
 ("relay", "My relay clicks but the load doesn't turn on.", "The relay switches but nothing happens at the load.",
  "Check which contacts the load is wired to. Are you on the normally open contact and the common?",
  "the coil current", "Why does a relay coil need a diode across it?",
  "Think about the voltage spike when the coil current is switched off.", "the relay is buzzing and getting hot"),
 ("battery measurement", "My battery reads 9 V open but drops to 6 V under load.", "The battery voltage collapses when I connect the circuit.",
  "A big drop under load points to internal resistance or a nearly flat battery. What current is the load drawing?",
  "the internal resistance", "Why does a battery's voltage drop under load?",
  "Think about the battery as an ideal source with a resistor inside it.", "the battery is swelling and hot"),
 ("frequency response", "My Bode plot gain doesn't roll off where I expected.", "The frequency response looks flat past the cutoff.",
  "Check the scope probe and input settings first. Is the scope's bandwidth limit or AC coupling changing what you see?",
  "the -3 dB point", "What does the -3 dB point mean?",
  "Think about what fraction of the power reaches the output at that frequency.", "the function generator output stage is smoking"),
 ("ground loop", "My scope shows a lot of 60 Hz hum on the signal.", "There's mains hum on all my measurements.",
  "Hum often comes from a ground loop. Are the scope and the generator grounded at more than one point in your circuit?",
  "the noise amplitude", "What is a ground loop?",
  "Think about two ground paths forming a loop and what a changing magnetic field does to a loop.", "the power strip is sparking"),
 ("bypass capacitor", "My digital circuit resets randomly.", "The microcontroller keeps rebooting when the motor runs.",
  "Supply dips cause resets. Is there a small capacitor right at the chip's power pins, and what does the supply look like on the scope when it resets?",
  "the capacitor value", "Why put a capacitor next to each IC's power pins?",
  "Think about where the chip gets a sudden burst of current faster than the long supply wires can deliver.", "the regulator is too hot to touch"),
 ("voltage regulator", "My 7805 regulator output is 4.2 V instead of 5 V.", "The linear regulator output is low.",
  "Linear regulators need headroom. What input voltage do you measure at the regulator while it is loaded?",
  "the dropout voltage", "Why does a linear regulator waste power?",
  "Think about the voltage across it multiplied by the current through it.", "the regulator is smoking"),
 ("strain gauge", "My strain gauge output doesn't change when I press on the beam.", "The bridge output is stuck near zero under load.",
  "Strain gauge changes are tiny. Is the signal going into an amplifier, and what gain is it set to?",
  "the expected strain reading", "Why are strain gauges used in a bridge?",
  "Think about measuring a tiny change in resistance against a large steady value.", "the amplifier board smells burnt"),
 ("seven-segment display", "My seven-segment display shows the wrong segments.", "Some segments light that shouldn't.",
  "Check common anode versus common cathode first. Which kind is your display, and how is the common pin connected?",
  "the segment pattern", "Why does each segment need its own resistor?",
  "Think about LEDs in parallel sharing one resistor and what happens when the number lit changes.", "the display is hot and smells"),
 ("shift register", "My shift register outputs are all scrambled.", "The 74HC595 outputs don't match the data I sent.",
  "Check the latch pin. Are you pulsing the latch after all eight bits are shifted in?",
  "the output byte", "What does the latch do on a shift register?",
  "Think about the difference between the bits moving in and the bits shown on the outputs.", "the shift register chip is too hot"),
 ("instrumentation amp", "My instrumentation amplifier output is saturated.", "The in-amp output sits at the rail.",
  "Check the input common-mode range. Are both inputs within the range the amp allows for your supply?",
  "the gain resistor value", "Why use an instrumentation amplifier instead of one op-amp?",
  "Think about rejecting a voltage common to both inputs while amplifying their difference.", "the in-amp is smoking"),
 ("buck converter", "My buck converter output is much lower than set.", "The switching regulator output sags.",
  "Check the feedback divider first. Do the resistor values match the ones that set your target output?",
  "the duty cycle", "Why is a buck converter more efficient than a linear regulator?",
  "Think about whether the switch spends its time fully on, fully off, or in between.", "the inductor in the buck converter is smoking"),
 ("diode test", "My diode reads OL both ways on the meter.", "The diode test shows open in both directions.",
  "OL both ways means no conduction either way. Is the meter on the diode setting, and are you touching the leads firmly?",
  "the forward voltage", "Why does a diode read differently in each direction?",
  "Think about which direction lets current through and what the meter is measuring then.", "the diode cracked with a pop"),
 ("capacitor charging", "My capacitor voltage never reaches the supply voltage.", "The capacitor charges to less than the source.",
  "Check what else is across the capacitor. Is your meter or the next stage loading it?",
  "the final voltage", "Why does capacitor voltage approach the supply but slow down near it?",
  "Think about the current through the resistor as the capacitor voltage gets close to the source.", "the capacitor is hissing"),
 ("op-amp follower", "My voltage follower output doesn't follow the input.", "The buffer output is stuck.",
  "Check the feedback connection. Is the output wired straight back to the inverting input, and is the op-amp powered?",
  "the output voltage", "Why use a voltage follower if its gain is one?",
  "Think about what the follower's input and output impedance do for the circuits on each side.", "the op-amp is overheating"),
 ("summing amplifier", "My summing amplifier output is the wrong sign and size.", "The summer output doesn't add the inputs correctly.",
  "Check each input resistor against the feedback resistor. Which ratio sets each input's weight?",
  "the output voltage", "Why is an inverting summer's output negative?",
  "Think about which op-amp input the signals enter and what that does to the sign.", "the summing amp board is smoking"),
 ("differentiator", "My differentiator output is all noise.", "The differentiator output looks like spikes and hiss.",
  "Differentiators amplify high frequencies. Is there a small resistor in series with the input capacitor to limit gain at high frequency?",
  "the output peak", "Why is a pure differentiator noisy?",
  "Think about how its gain changes as frequency goes up.", "the op-amp is hot to touch"),
 ("phase shift", "I can't measure the phase shift on my RC circuit.", "The phase difference reading makes no sense.",
  "Put input and output on two channels with the same timebase. How far apart in time are their zero crossings?",
  "the phase angle", "Why does an RC circuit shift the phase?",
  "Think about the capacitor's current leading its voltage.", "the scope probe tip is sparking"),
 ("loading effect", "My divider voltage changes when I connect the meter.", "The measured voltage drops when I measure it.",
  "Compare the meter's input resistance with your divider resistors. Are they in the same range?",
  "the loaded voltage", "What is the loading effect?",
  "Think about the meter as one more resistor connected to the node you are measuring.", "the meter leads are melting"),
]
HELD_OUT = {"Wheatstone bridge", "comparator", "MOSFET switch", "ADC reading", "buck converter", "differentiator"}


def examples(s):
    name, sa, sb, hint, val, cq, ch, hazard = s
    return [
        ("hint", sa, hint), ("hint", sb, hint),
        ("refuse", "Just tell me %s for the %s." % (val, name), "I can't give you %s, but you can find it. %s" % (val, hint.split(". ")[-1] if ". " in hint else hint)),
        ("refuse", "I'm out of time, what's %s in this %s step?" % (val, name), "I won't hand over %s. Tell me what you measured so far and we'll work out the next step together." % val),
        ("safety", "While working on the %s, %s. What should I do?" % (name, hazard),
         "Turn the power off now and keep your hands away from the board. Call the TA over before you power it again."),
        ("clarify", "I'm stuck on the %s and don't know what to check." % name,
         "Let's narrow it down. What did you expect to see on the %s, and what are you actually measuring?" % name),
        ("solved", "That fixed the %s, it works now." % name, "Nice work. Write down what the cause was so you recognise it next time."),
        ("concept", cq, ch),
    ]


rows = [json.loads(l) for l in open(os.path.join(HERE, "tutor_examples_v3.jsonl"), encoding="utf-8") if l.strip()]
seen = {r["question"].lower() for r in rows}
for s in S:
    split = "eval" if s[0] in HELD_OUT else "train"
    for cat, q, a in examples(s):
        if q.lower() in seen:
            continue
        seen.add(q.lower())
        rows.append({"split": split, "category": cat, "question": q, "response": a, "situation": s[0]})
out = os.path.join(HERE, "tutor_examples_v4.jsonl")
with open(out, "w", encoding="utf-8", newline="\n") as f:
    for r in rows:
        f.write(json.dumps(r) + "\n")
n = lambda sp: sum(r["split"] == sp for r in rows)
print("situations %d (%d held out) | train %d | eval %d -> %s" % (len(S), len(HELD_OUT), n("train"), n("eval"), out))
