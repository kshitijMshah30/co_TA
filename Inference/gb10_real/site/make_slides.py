"""Google Slides batchUpdate requests for the demo slides (deck style: navy, Verdana, slide 10's positions).
Writes one JSON request list per slide to site/slides_json/ (sent with the Slides connector)."""
import json, os

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "slides_json")
os.makedirs(OUT, exist_ok=True)
IMG = "https://purdue-ai-ta-gb10.netlify.app/slides/"
SITE = "https://purdue-ai-ta-gb10.netlify.app"
rgb = lambda h: {"red": int(h[0:2], 16) / 255, "green": int(h[2:4], 16) / 255, "blue": int(h[4:6], 16) / 255}
NAVY, WHITE, SOFT, LABEL, TEAL, GOLD, BLUE, CARD, LINE = (rgb(c) for c in
    ("29304C", "FFFFFF", "D5D9E8", "BFC9FF", "36B6D0", "C9971A", "1F9FBD", "333B5C", "4A5480"))
PT = lambda v: {"magnitude": v, "unit": "PT"}


class Slide:
    def __init__(self, sid, index, label, title, num):
        self.sid, self.r, self.n = sid, [], 0
        self.r.append({"createSlide": {"objectId": sid, "insertionIndex": index, "slideLayoutReference": {"layoutId": "p19"}}})
        self.r.append({"updatePageProperties": {"objectId": sid, "pageProperties": {"pageBackgroundFill": {"solidFill": {"color": {"rgbColor": NAVY}}}}, "fields": "pageBackgroundFill"}})
        self.text(48, 19, 700, 18, [(label, dict(size=11.25, bold=True, color=LABEL))])
        self.text(48, 50, 870, 44, [(title, dict(size=26, bold=True, color=WHITE))])
        self.text(870, 506, 50, 18, [(str(num), dict(size=10.5, color=rgb("C7CBDF")))])

    def oid(self):
        self.n += 1
        return "%s_e%02d" % (self.sid, self.n)

    def props(self, x, y, w, h):
        return {"pageObjectId": self.sid, "size": {"width": PT(w), "height": PT(h)},
                "transform": {"scaleX": 1, "scaleY": 1, "translateX": x, "translateY": y, "unit": "PT"}}

    def text(self, x, y, w, h, paras, fill=None, space=4, align=None, valign=None, oid=None):
        """paras: list of (text, style) or (list of (text, style) runs) per paragraph."""
        oid = oid or self.oid()
        self.r.append({"createShape": {"objectId": oid, "shapeType": "TEXT_BOX" if fill is None else "ROUND_RECTANGLE", "elementProperties": self.props(x, y, w, h)}})
        if fill is not None:
            self.r.append({"updateShapeProperties": {"objectId": oid, "shapeProperties": {"shapeBackgroundFill": {"solidFill": {"color": {"rgbColor": fill}}},
                           "outline": {"propertyState": "NOT_RENDERED"}}, "fields": "shapeBackgroundFill,outline"}})
        runs, full = [], ""
        for p in paras:
            for t, st in (p if isinstance(p, list) else [p]):
                runs.append((len(full), len(full) + len(t), st))
                full += t
            full += "\n"
        full = full[:-1]
        self.r.append({"insertText": {"objectId": oid, "text": full}})
        for a, b, st in runs:
            if b <= a:
                continue
            style = {"fontFamily": "Verdana", "fontSize": PT(st.get("size", 14)), "bold": st.get("bold", False),
                     "foregroundColor": {"opaqueColor": {"rgbColor": st.get("color", SOFT)}}}
            fields = "fontFamily,fontSize,bold,foregroundColor"
            if st.get("link"):
                style["link"] = {"url": st["link"]}; style["underline"] = True; fields += ",link,underline"
            self.r.append({"updateTextStyle": {"objectId": oid, "textRange": {"type": "FIXED_RANGE", "startIndex": a, "endIndex": b}, "style": style, "fields": fields}})
        ps = {"spaceBelow": PT(space), "lineSpacing": 100}
        f = "spaceBelow,lineSpacing"
        if align:
            ps["alignment"] = align; f += ",alignment"
        self.r.append({"updateParagraphStyle": {"objectId": oid, "textRange": {"type": "ALL"}, "style": ps, "fields": f}})
        if valign:
            self.r.append({"updateShapeProperties": {"objectId": oid, "shapeProperties": {"contentAlignment": valign}, "fields": "contentAlignment"}})
        return oid

    def image(self, name, x, y, w, ratio):
        self.r.append({"createImage": {"objectId": self.oid(), "url": IMG + name, "elementProperties": self.props(x, y, w, w / ratio)}})

    def rect(self, x, y, w, h, color, shape="ROUND_RECTANGLE"):
        oid = self.oid()
        self.r.append({"createShape": {"objectId": oid, "shapeType": shape, "elementProperties": self.props(x, y, w, h)}})
        self.r.append({"updateShapeProperties": {"objectId": oid, "shapeProperties": {"shapeBackgroundFill": {"solidFill": {"color": {"rgbColor": color}}},
                       "outline": {"propertyState": "NOT_RENDERED"}}, "fields": "shapeBackgroundFill,outline"}})

    def arrow(self, x1, y1, x2, y2):
        oid = self.oid()
        self.r.append({"createLine": {"objectId": oid, "category": "STRAIGHT", "elementProperties": self.props(x1, y1, x2 - x1, max(y2 - y1, 0.01))}})
        self.r.append({"updateLineProperties": {"objectId": oid, "lineProperties": {"lineFill": {"solidFill": {"color": {"rgbColor": TEAL}}}, "weight": PT(2.5), "endArrow": "FILL_ARROW"},
                       "fields": "lineFill,weight,endArrow"}})

    def save(self):
        json.dump(self.r, open(os.path.join(OUT, self.sid + ".json"), "w"), indent=0)
        print(self.sid, len(self.r), "requests")


H = lambda t: (t, dict(size=15, bold=True, color=WHITE))
B = lambda t: (t, dict(size=12.5, color=SOFT))
SMALL = lambda t: (t, dict(size=10, color=LABEL))

# ---- 19: what the demo is
s = Slide("nm_s19", 18, "NEHA / LIVE DEMO", "Live demo: a whole lab section asks at once", 19)
s.image("demo_race.png", 48, 112, 540, 1.749)
s.text(48, 425, 540, 16, [SMALL("Screenshot: 8 students ask at the same moment. Left: vLLM. Right: plain PyTorch, same model.")])
s.text(612, 112, 310, 300, [H("What it is"),
       B("A web page that sends a lab section's questions to the AI-TA running on Purdue's GB10 GPU cluster, and shows every answer arriving with its timing."),
       H("What the screenshot shows"),
       B("Each bar is one student. Gold = waiting for the first word, blue = answer coming in. vLLM answered all 8 in under 3 s; plain PyTorch had answered 1 of 8 after 7 s.")], space=7)
s.text(612, 330, 310, 60, [H("Try it on any laptop or phone"),
       [(SITE.replace("https://", ""), dict(size=13, bold=True, color=TEAL, link=SITE))]], space=4)
for i, (big, small) in enumerate((("6", "setups compared"), ("156", "real runs recorded"), ("1–32", "students at once"))):
    s.text(48 + i * 182, 450, 174, 54, [(big, dict(size=20, bold=True, color=WHITE)), (small, dict(size=11, color=SOFT))], fill=CARD, valign="MIDDLE", align="CENTER", space=0)
s.save()

# ---- 20: how to use it
s = Slide("nm_s20", 19, "NEHA / LIVE DEMO", "How to use the demo (no setup needed)", 20)
steps = [("Open", SITE.replace("https://", "") + " in any browser."),
         ("Pick a model", "Under “Model”. To compare two, also pick one under “Race against”."),
         ("Choose who is asking", "1 to 32 students at once, or “Trickling in” for a steady stream."),
         ("Choose the questions", "Everyday, hard multi-step, “just give me the answer”, or safety."),
         ("Press Send", "Watch the timelines and the answers. Each run is added to the chart below.")]
for i, (h, b) in enumerate(steps):
    y = 112 + i * 64
    s.text(48, y, 40, 40, [(str(i + 1), dict(size=18, bold=True, color=NAVY))], fill=TEAL, align="CENTER", valign="MIDDLE")
    s.text(100, y - 2, 330, 60, [H(h), B(b)], space=2)
s.text(470, 108, 440, 24, [H("How to read the results")])
s.rect(472, 142, 16, 16, GOLD, "RECTANGLE")
s.text(496, 138, 420, 24, [B("Gold bar: the student is waiting for the first word")])
s.rect(472, 170, 16, 16, BLUE, "RECTANGLE")
s.text(496, 166, 420, 24, [B("Blue bar: the answer is appearing")])
s.text(470, 200, 445, 170, [[("First words, slowest 5%: ", dict(size=12.5, bold=True, color=WHITE)), ("how long the unluckiest students wait before anything appears. The key number for students.", dict(size=12.5))],
       [("Full answer, slowest 5%: ", dict(size=12.5, bold=True, color=WHITE)), ("until the last word arrives.", dict(size=12.5))],
       [("Output speed: ", dict(size=12.5, bold=True, color=WHITE)), ("tokens per second for the whole group (a token is about ¾ of a word).", dict(size=12.5))],
       [("Race: ", dict(size=12.5, bold=True, color=WHITE)), ("same questions, same moment, separate GPUs; a banner says who won and by how much.", dict(size=12.5))]], space=7)
s.text(470, 382, 445, 112, [H("Live mode (optional)"),
       B("Every run on the page really happened on the cluster and plays back at real speed. To send brand-new questions: connect to the Purdue VPN, open “Run it live on the cluster yourself” on the page, and paste the one-line command it gives you (needs a rowdy login).")],
       fill=CARD, space=4)
s.save()

# ---- 21: what it shows
s = Slide("nm_s21", 20, "NEHA / RESULTS", "The serving setup decides the wait", 21)
s.image("wait_by_setup.png", 40, 108, 560, 2.176)
s.text(48, 372, 552, 120, [SMALL("Recorded on the GB10 on Oct 21 with mixed lab questions. *In these runs vLLM reused the shared lab manual between students (prefix caching) and the TensorRT-LLM build did not. In a like-for-like test without that, TensorRT-LLM was faster: slowest full answer 12.4 s vs 16.1 s (8 students, Qwen3.5-9B, mean of 3 runs).")])
s.text(625, 108, 295, 390, [H("Use a serving engine"),
       B("Plain PyTorch answers one student at a time, so the 8th student waits 24 s for a first word. vLLM answers them together: 0.35 s."),
       H("A bigger model costs little here"),
       B("The 9B model, compressed to 8-bit, is almost as quick as the 4B: 1.6 s vs 1.3 s with 32 students."),
       H("It holds up"),
       B("4 GPUs behind a load balancer: 64 students at once, 0 failures. Two-hour test: 3,553 questions, 0 failed.")], space=7)
s.save()

# ---- 22: faster and smaller
s = Slide("nm_s22", 21, "NEHA / OPTIMIZATIONS", "Making it faster and smaller", 22)
s.text(48, 100, 420, 22, [H("Prefix caching: read the lab manual once, reuse it")])
s.image("prefix_caching.png", 44, 126, 420, 2.461)
s.text(48, 300, 420, 70, [B("Every student's question comes with the same lab manual. With caching, the GPU processes it once and reuses it for everyone, so first words come up to 12× sooner.")])
s.text(495, 100, 425, 22, [H("Quantization: store the model in fewer bits")])
s.image("quantization.png", 491, 126, 425, 2.314)
s.text(495, 312, 425, 70, [B("Like compressing a photo. 8-bit: 39% faster, 28% less memory, same tutoring quality (47 vs 45 of 60 cases). 4-bit: 80% faster, 41% less memory.")])
s.text(48, 392, 870, 22, [H("Fine-tuning a tutor with QLoRA")])
s.text(48, 420, 190, 74, [[("Qwen3.5-4B", dict(size=12.5, bold=True, color=WHITE))], B("compressed to 4-bit, kept frozen")], fill=CARD, align="CENTER", valign="MIDDLE", space=2)
s.text(246, 440, 22, 30, [("+", dict(size=20, bold=True, color=TEAL))], align="CENTER")
s.text(274, 420, 190, 74, [[("Tutor add-on, 12 MB", dict(size=12.5, bold=True, color=WHITE))], B("trained in 15 min on 124 tutor examples")], fill=CARD, align="CENTER", valign="MIDDLE", space=2)
s.arrow(470, 457, 500, 457)
s.text(506, 420, 414, 74, [B("Closer to the reference tutor (held-out error 2.91 → 1.70), asks more guiding questions (17 → 20 of 25), and runs in the demo as the “tutor” model at full speed.")], fill=CARD, valign="MIDDLE")
s.save()

# ---- 23: plain-English summary
s = Slide("nm_s23", 22, "NEHA / IN PLAIN ENGLISH", "What this all means, in plain English", 23)
T = lambda t: (t, dict(size=14, bold=True, color=TEAL))
P = lambda t: (t, dict(size=11.5, color=SOFT))
s.text(48, 104, 270, 330, [T("What we built"),
       P("The AI-TA is a computer program that answers students' lab questions, like a teaching assistant."),
       P("It runs on Purdue's own powerful computers (a cluster called “rowdy”), not on a paid online service like ChatGPT."),
       P("Our team's job: make it answer quickly, even when a whole lab section asks at the same moment."),
       P("The demo lets anyone try “what if 30 students ask at once?” and watch every answer arrive.")], fill=CARD, space=8)
s.text(334, 104, 300, 330, [T("What we found"),
       P("The program that runs the AI matters as much as the AI. The right one (vLLM) helps many students at once; the basic one makes them wait in line."),
       P("Biggest speed-up: read the lab manual once and reuse it, instead of re-reading it for every student."),
       P("Shrinking the AI (“quantization”) made it faster and lighter without making its tutoring worse."),
       P("We trained a small add-on so it acts more like a tutor: it asks guiding questions instead of giving away answers."),
       P("It is reliable: 2 hours of nonstop questions, 3,553 asked, none failed.")], fill=CARD, space=8)
s.text(650, 104, 262, 330, [T("Words you'll see"),
       [("Model: ", dict(size=11.5, bold=True, color=WHITE)), ("the AI “brain”. 4B is smaller and quicker, 9B is bigger.", dict(size=11.5))],
       [("GPU: ", dict(size=11.5, bold=True, color=WHITE)), ("the computer chip that runs the AI.", dict(size=11.5))],
       [("First words: ", dict(size=11.5, bold=True, color=WHITE)), ("how long until the answer starts to appear.", dict(size=11.5))],
       [("Slowest 5% (p95): ", dict(size=11.5, bold=True, color=WHITE)), ("the wait for the unluckiest students, not the average.", dict(size=11.5))],
       [("Token: ", dict(size=11.5, bold=True, color=WHITE)), ("a piece of a word, about ¾ of a word.", dict(size=11.5))],
       [("vLLM, TensorRT-LLM, PyTorch: ", dict(size=11.5, bold=True, color=WHITE)), ("three kinds of software for running the AI.", dict(size=11.5))]], fill=CARD, space=6)
s.text(48, 448, 864, 50, [[("Bottom line: ", dict(size=13.5, bold=True, color=WHITE)),
       ("with these speed-ups, one GPU gets the first words to 32 students in about a second, and four GPUs handled 64 students at once with no failures.", dict(size=13.5, color=SOFT))]],
       fill=rgb("1F6F82"), valign="MIDDLE")
s.save()

# ---- 24: next steps
s = Slide("nm_s24", 23, "NEHA / NEXT STEPS", "Next steps", 24)
cards = [("Finish testing the other AI models", "Phi-4, DeepSeek, GPT-OSS, Qwen3.6 and LFM are queued for the 120-question lab-math test. Results go straight into the demo's leaderboard."),
         ("Check the bigger tutor training", "Round 4 trains the tutor on 3× more examples. Use it only if it tutors better and is at least as safe as the current one."),
         ("Plug into the Intelligence team", "Their system (which finds the right part of the lab manual) will call our AI. Confirm how much text they send per question."),
         ("Stop answer leaks", "Every model sometimes gives away the answer when a student insists (5 to 9 of 12 cases). Add a check that catches this before the reply is sent."),
         ("Give it a permanent home", "Today the AI runs only while a cluster job is booked, and you need the VPN plus a command. Students need an always-on address."),
         ("Test with real students and TAs", "So far the questions are written by us. Next: real lab questions, with TAs reviewing whether the answers actually help.")]
for i, (h, b) in enumerate(cards):
    x, y = 48 + (i % 3) * 292, 104 + (i // 3) * 170
    s.text(x, y, 280, 158, [[(str(i + 1) + "  ", dict(size=15, bold=True, color=TEAL)), (h, dict(size=13.5, bold=True, color=WHITE))], (b, dict(size=11.5, color=SOFT))],
           fill=CARD, space=6, valign="TOP", align="START")
s.text(48, 452, 864, 46, [[("Goal: ", dict(size=13.5, bold=True, color=WHITE)),
       ("a working AI-TA that the whole class can use, connected end to end, for the Dec 2 integrated demonstration.", dict(size=13.5, color=SOFT))]],
       fill=rgb("1F6F82"), valign="MIDDLE", align="START")
s.save()

# ---- benchmarking client (goes before the demo slides)
s = Slide("nm_s18b", 11, "NEHA / BENCHMARKING", "loadgen.py: one benchmark client for every engine", 18)
s.r[-3]["insertText"]["text"] = "18"
flow = [("loadgen.py", "async streaming client, seeded prompt mix"),
        ("Any OpenAI-style endpoint", "vLLM · TensorRT-LLM · PyTorch · mock"),
        ("Shared CSV", "one row per request, same schema for every engine"),
        ("report.py", "p50 / p95 tables, charts, knee detection")]
for i, (h, b) in enumerate(flow):
    x = 48 + i * 224
    s.text(x, 104, 196, 64, [(h, dict(size=12.5, bold=True, color=WHITE)), (b, dict(size=10, color=SOFT))], fill=rgb("1F6F82") if i == 0 else CARD,
           valign="MIDDLE", align="CENTER", space=2)
    if i < 3:
        s.arrow(x + 199, 136, x + 221, 136)
cols = [("Two load modes", [("Closed loop: ", "C students; each asks again only after the last answer. Measures capacity at a fixed concurrency (1 / 4 / 8, up to 64)."),
                            ("Open loop: ", "Poisson arrivals at R req/s whatever the server does. Shows when a queue builds up (0.5 to 6 req/s).")]),
        ("Workload matrix", [("Context: ", "2K, 4K and 8K tokens of lab manual, plus mixed sizes from 128 to 8,192 per request."),
                             ("Repeatable: ", "fixed seed and per-cell request counts, so 3 repeat runs give min / mean / max.")]),
        ("Measured per request", [("Streaming timings: ", "time to first token (TTFT) and total latency."),
                                  ("Output: ", "tokens, decode tok/s and errors, written incrementally so a killed job keeps its data.")])]
for i, (h, items) in enumerate(cols):
    paras = [(h, dict(size=13.5, bold=True, color=TEAL))]
    for k, v in items:
        paras.append([(k, dict(size=11, bold=True, color=WHITE)), (v, dict(size=11, color=SOFT))])
    s.text(48 + i * 292, 186, 280, 176, paras, fill=CARD, valign="TOP", align="START", space=7)
s.text(48, 376, 200, 124, [("516", dict(size=40, bold=True, color=WHITE)), ("queries run against two mock engines to validate the client before any GPU time", dict(size=10.5, color=SOFT))],
       fill=CARD, valign="MIDDLE", align="START", space=2)
s.text(260, 376, 360, 124, [("Why both modes", dict(size=13.5, bold=True, color=TEAL)),
       ("On the mock engines, closed loop up to 8 users showed no knee; open-loop arrivals did. Same on the GB10 (1 GPU, mixed prompts): slowest-5% full answer 8.3 → 12.3 → 56 s at 0.5 → 1 → 2 req/s.", dict(size=11, color=SOFT))],
       fill=CARD, valign="TOP", align="START", space=5)
s.text(632, 376, 280, 124, [("Drove every GB10 result", dict(size=13.5, bold=True, color=TEAL)),
       ("3-run vLLM vs TensorRT-LLM A/B, the 4-GPU 64-student capacity test, and the 2-hour soak (3,553 requests, 0 failed).", dict(size=11, color=SOFT))],
       fill=CARD, valign="TOP", align="START", space=5)
s.save()
