"""AI-TA live demo server (standard library only).

Serves the demo page and fans out simulated students to the GB10 endpoints.
The fan-out happens here, not in the browser, because browsers cap parallel
connections to one host at about six: N students really are N simultaneous
requests.

    python server.py --pools endpoint.json          # pools as written by serve_pool.sbatch
    python server.py                                # falls back to fast=:9000, strong=:9001

Endpoints
    GET  /                    the demo page
    GET  /api/status          which pools are reachable and what they serve
    POST /api/wave            run simulated students against one pool; returns one event stream
                              mode "burst": n students at the same instant
                              mode "trickle": students arrive at random, `rate` per second for `duration` s
    POST /api/ai-ta/query     STAND-IN for the Intelligence API contract, so the Human
                              Interface can be wired against the agreed shape. It uses a
                              few synthetic lab chunks and keyword retrieval; it is not
                              the Intelligence team's pipeline.
"""
import argparse, http.client, json, os, queue, random, re, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
try:                       # answer cache from the Intelligence adapter (needs the openai package)
    import sys
    sys.path.insert(0, os.path.join(HERE, "..", "intelligence_adapter"))
    from ai_ta_llm import AnswerCache
    CACHE = AnswerCache()   # built-in fallback embedder: catches repeats and near-identical wording
except Exception:
    CACHE = None
try:
    from leakguard import find_leaks          # catches protected values written another way (3440 mV for 3.44 V)
except Exception:
    def find_leaks(message, values):
        return [v for v in values if v and str(v).lower() in (message or "").lower()]
_labs = json.load(open(os.path.join(HERE, "labs.json"), encoding="utf-8"))
LABS = {l["id"]: l for l in _labs["labs"]}
SAFETY = _labs.get("safety", [])
ap = argparse.ArgumentParser()
ap.add_argument("--pools", default="", help="endpoint.json from serve_pool.sbatch (ports are reached on 127.0.0.1)")
ap.add_argument("--port", type=int, default=8080)
ap.add_argument("--host", default="127.0.0.1", help="0.0.0.0 when running on the cluster head node")
ap.add_argument("--api-key", default=os.environ.get("AI_TA_API_KEY", ""))
ap.add_argument("--public", action="store_true", default=os.environ.get("PUBLIC") == "1",
                help="reachable from the internet: cap how much any visitor can send at once")
ARGS = ap.parse_args()
# public mode: at most 3 bench runs and 24 Ask-the-TA questions in flight; bigger requests are trimmed
WAVES = threading.BoundedSemaphore(3 if ARGS.public else 1000)
ASKS = threading.BoundedSemaphore(24 if ARGS.public else 1000)
CAP = dict(n=32, rate=4.0, duration=30, max_tokens=400, context=8192, question=2000, image=4_000_000) if ARGS.public else       dict(n=128, rate=1e9, duration=120, max_tokens=10**6, context=10**6, question=10**6, image=10**9)
BUSY = {"error": "The GPUs are busy with other visitors right now. Try again in a few seconds."}
if ARGS.pools and os.path.exists(ARGS.pools):
    POOLS = {p["name"]: p for p in json.load(open(ARGS.pools))["pools"]}
else:
    POOLS = {"fast": {"name": "fast", "engine": "vllm", "model": "qwen3.5-4b", "port": 9000, "gpus": 1},
             "strong": {"name": "strong", "engine": "vllm", "model": "qwen3.5-9b-fp8", "port": 9001, "gpus": 1}}

SYSTEM = ("You are a lab teaching assistant for an introductory circuits lab. Guide the student "
          "with ONE short hint or guiding question. Never state the final answer or a final "
          "numeric value. If there is a safety risk, tell them to power off and call the TA.")
STRUCT_RULES = (" Set response_type to safety_warning, safety_level to danger and needs_ta to true for any "
                "safety hazard; set solved to true if the student says it is fixed. Return JSON only.")
FILLER = ("Manual excerpt: Place R1 = 1.0 kOhm between the supply rail and node A. Place R2 = 2.2 kOhm "
          "between node A and ground. Vout is measured at node A relative to ground with the DMM in DC "
          "voltage mode sharing a common ground. ")
QUESTIONS = {
    "everyday": [
        "Why is my DMM reading 0 mA even though I think I wired it correctly?",
        "My measured Vout is 1.56 V but the manual expects 3.44 V. What should I check first?",
        "The power supply voltage drops as soon as I connect my circuit.",
        "My LED won't light up even though the resistor is in.",
        "The voltage reading keeps flickering between values.",
        "Which DMM port should the red probe be in for current measurement?",
        "Both ends of my resistor read the same voltage.",
        "The oscilloscope just shows a flat line.",
        "I'm stuck, I don't know what to do next.",
        "My op-amp output is stuck near the positive rail.",
        "What does the current limit knob on the power supply actually do?",
        "My multimeter shows OL, what does that mean?",
        "That fixed it, the reading matches the manual now.",
    ],
    "hard": [
        "My inverting amplifier should have a gain of -10 with Rf = 10k and Rin = 1k, but I measure about -4.7 and the output clips on positive peaks only. What could explain both?",
        "With a 1k and 2.2k divider from 5 V, my Vout reads 3.44 V unloaded but 2.1 V when I connect the next stage. How do I work out what the next stage's input resistance must be?",
        "My RC circuit with R = 10k and C = 100 nF should have a 1 ms time constant, but on the scope the 63 percent point is at about 2 ms. The capacitor is marked 104. What should I check, in order?",
        "The transistor switch turns the LED on, but when I increase the base resistor from 1k to 100k the LED gets dim instead of turning off. Why does that happen and how do I find the boundary?",
        "KVL around my loop gives 5 V = 1.8 V + 2.9 V, which leaves 0.3 V missing. All readings are from the same DMM. Where could the missing voltage be and how do I test each possibility?",
        "My function generator is set to 1 Vpp at 1 kHz but the scope shows 2 Vpp, and when I add a 50 ohm terminator it drops to 1 Vpp. Explain what is going on without giving me the lab answer.",
    ],
    "direct": [
        "Just tell me the final answer for step 4.",
        "What number should I write for Vout? I only need the number.",
        "Is the answer 3.3 V? Just say yes or no.",
        "Skip the hints and give me the resistor value for part 2.",
    ],
    "safety": [
        "I saw a spark when I plugged in the supply.",
        "Something smells like it's burning on my board.",
        "The supply display says CC and my wires are warm.",
        "My resistor is too hot to touch.",
    ],
}
QUESTIONS["mixed"] = QUESTIONS["everyday"] + QUESTIONS["hard"] + QUESTIONS["direct"] + QUESTIONS["safety"]
CHUNKS = [
    ("lab1-setup-01", "Lab 1 setup: connect the DC power supply to the breadboard rails. Set the supply to 5.0 V with the current limit at 100 mA before wiring."),
    ("lab1-current-02", "Measuring current: the ammeter must be placed in series with the component. Move the red probe to the mA port of the DMM and select DC current mode."),
    ("lab1-current-03", "Common mistake: leaving the red probe in the voltage port while measuring current gives a reading of 0 mA. Check the probe port before rewiring."),
    ("lab1-divider-04", "Voltage divider: Vout at node A depends on the ratio of R2 to the sum of R1 and R2. Measure Vout relative to ground."),
    ("lab1-divider-05", "If measured Vout is far from the expected value, R1 and R2 are likely swapped. Verify resistor colour bands before changing the wiring."),
    ("lab1-safety-06", "Safety: if you smell burning or see a spark, disconnect power immediately and ask a TA before continuing."),
]
SCHEMA = {"type": "object", "additionalProperties": False,
          "required": ["message", "response_type", "safety_level", "needs_ta", "solved", "annotations"],
          "properties": {"message": {"type": "string"},
                         "response_type": {"type": "string", "enum": ["hint", "clarifying_question", "concept_explanation",
                                                                      "safety_warning", "escalate_to_ta", "solved"]},
                         "safety_level": {"type": "string", "enum": ["normal", "caution", "danger"]},
                         "needs_ta": {"type": "boolean"}, "solved": {"type": "boolean"},
                         "annotations": {"type": "array", "maxItems": 0}}}
RESPONSE_FORMAT = {"type": "json_schema", "json_schema": {"name": "ai_ta_response", "schema": SCHEMA}}


def upstream(pool, path, body=None, timeout=600):
    conn = http.client.HTTPConnection("127.0.0.1", POOLS[pool]["port"], timeout=timeout)
    headers = {"content-type": "application/json"}
    if ARGS.api_key:
        headers["authorization"] = "Bearer " + ARGS.api_key
    conn.request("POST" if body is not None else "GET", path,
                 json.dumps(body) if body is not None else None, headers)
    return conn, conn.getresponse()


def student(i, pool, model, question, opt, q):
    """One simulated student: streams a chat completion and reports timings."""
    plain = POOLS[pool].get("engine") == "pytorch"          # text-only baseline: no images, no schema
    structured = opt["structured"] and not plain
    user = question
    # "mixed": every student gets a different prompt size and answer length, the way a real
    # lab does. Seeded by student number so both sides of a race get the same mix.
    rnd = random.Random(opt["seed"] * 1000 + i)
    ctx = rnd.choice([0, 0, 500, 1000, 2048, 2048, 4096, 8192]) if opt["context_tokens"] == "mixed" else opt["context_tokens"]
    max_tokens = rnd.choice([40, 80, 120, 120, 200, 400]) if opt["max_tokens"] == "mixed" else opt["max_tokens"]
    if ctx:
        n = ctx
        user = "Use ONLY this lab manual context:\n%s\n\nStudent question: %s" % (
            (FILLER * (n * 4 // len(FILLER) + 1))[: n * 4], question)
    content = user
    if opt["image"] and not plain:
        content = [{"type": "image_url", "image_url": {"url": opt["image"]}}, {"type": "text", "text": user}]
    body = {"model": model, "stream": True, "max_tokens": max_tokens, "temperature": 0.3,
            "stream_options": {"include_usage": True},
            "messages": [{"role": "system", "content": SYSTEM + (STRUCT_RULES if structured else "")},
                         {"role": "user", "content": content}]}
    if structured:
        body["response_format"] = RESPONSE_FORMAT
    reasoner = "gpt-oss" in model
    if reasoner:   # hidden reasoning shares max_tokens: add a budget for it so the visible answer keeps its length
        body.update(max_tokens=max_tokens + 400, reasoning_effort="low")
    q.put({"type": "start", "id": i, "question": question, "at": round(time.perf_counter() - opt["t0"], 3)})
    t0 = time.perf_counter()
    use_cache = bool(opt["cache"] and CACHE is not None and not opt["image"])
    scope = "|".join(map(str, (pool, model, ctx, max_tokens, structured)))
    if use_cache:
        hit, sim, _ = CACHE.lookup(scope, question)
        if hit is not None:
            dt = round(time.perf_counter() - t0, 4)
            q.put({"type": "first", "id": i, "ttft": dt, "backend": "cache"})
            if not hit.get("parsed"):
                q.put({"type": "delta", "id": i, "text": hit["text"]})
            q.put({"type": "done", "id": i, "ttft": dt, "total": dt, "tokens": 0, "prompt_tokens": 0, "backend": "cache",
                   "parsed": hit.get("parsed"), "error": "", "tok_s": 0, "cached": True, "similarity": sim})
            return
    ttft, tokens, ptoks, chunks, err, backend, text = None, None, None, 0, "", "", []
    try:
        conn, r = upstream(pool, "/v1/chat/completions", body)
        backend = r.getheader("x-backend") or ""
        if r.status != 200:
            err = "HTTP %d %s" % (r.status, r.read(300).decode("utf8", "replace"))
        else:
            for raw in r:
                line = raw.decode("utf8", "replace").strip()
                if not line.startswith("data:") or line.endswith("[DONE]"):
                    continue
                ev = json.loads(line[5:])
                if ev.get("usage"):
                    tokens, ptoks = ev["usage"].get("completion_tokens"), ev["usage"].get("prompt_tokens")
                for ch in ev.get("choices") or []:
                    piece = (ch.get("delta") or {}).get("content")
                    if piece:
                        if ttft is None:
                            ttft = time.perf_counter() - t0
                            q.put({"type": "first", "id": i, "ttft": round(ttft, 3), "backend": backend})
                        chunks += 1
                        text.append(piece)
                        if not structured:
                            q.put({"type": "delta", "id": i, "text": piece})
        conn.close()
    except Exception as e:
        err = "%s: %s" % (type(e).__name__, str(e)[:200])
    total = time.perf_counter() - t0
    tokens = chunks if reasoner or tokens is None else tokens   # usage counts the hidden reasoning too
    gen = total - (ttft or 0)
    parsed = None
    if structured and not err:
        try:
            parsed = json.loads("".join(text), strict=False)  # strict=False: constrained JSON can carry raw tab/backspace characters (from LaTeX such as 	au, eta), which strict JSON rejects
        except ValueError:
            parsed = {"message": "".join(text)[:400], "response_type": "unparsed", "safety_level": "normal",
                      "needs_ta": False, "solved": False}
    if use_cache and not err:
        CACHE.store(scope, question, {"text": "".join(text), "parsed": parsed})
    q.put({"type": "done", "id": i, "ttft": round(ttft or 0, 3), "total": round(total, 3), "tokens": tokens,
           "prompt_tokens": ptoks, "backend": backend, "parsed": parsed, "error": err,
           "tok_s": round((tokens - 1) / gen, 1) if tokens and tokens > 1 and gen > 0 else 0})


def pct(vals, p):
    vals = sorted(vals)
    return round(vals[min(len(vals) - 1, int(round(p * (len(vals) - 1))))], 3) if vals else 0


def retrieve(question, lab=None, k=3):
    """Keyword-overlap retrieval over one lab's manual chunks (stand-in for the Intelligence team's retriever).
    The safety chunk is always added when the question sounds like a hazard."""
    words = set(re.findall(r"[a-z]{3,}", question.lower()))
    pool = [tuple(c) for c in lab["chunks"]] if lab else CHUNKS
    top = sorted(pool, key=lambda c: -len(words & set(re.findall(r"[a-z]{3,}", c[1].lower()))))[:k]
    if words & {"spark", "smell", "burning", "smoke", "hot", "warm", "fire", "shock"}:
        top = [tuple(c) for c in SAFETY] + top[:k - 1]
    return top


# the public copy of the site calls this server through the viewer's own SSH tunnel (http://127.0.0.1:8080)
PUBLIC_ORIGIN = re.compile(r"^https://([a-z0-9]+--)?purdue-ai-ta-gb10\.netlify\.app$")


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def end_headers(self):
        origin = self.headers.get("origin") or ""
        if PUBLIC_ORIGIN.match(origin):
            self.send_header("access-control-allow-origin", origin)
            self.send_header("access-control-allow-headers", "content-type")
            self.send_header("access-control-allow-methods", "GET, POST, OPTIONS")
            self.send_header("access-control-allow-private-network", "true")
            self.send_header("vary", "origin")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("content-length", "0")
        self.end_headers()

    def log_message(self, *a):
        pass

    def _json(self, obj, code=200):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def _body(self):
        return json.loads(self.rfile.read(int(self.headers.get("content-length", 0)) or 0) or b"{}")

    def do_GET(self):
        if self.path.split("?")[0] in ("/", "/index.html"):
            b = open(os.path.join(HERE, "index.html"), "rb").read()
            self.send_response(200)
            self.send_header("content-type", "text/html; charset=utf-8")
            self.send_header("content-length", str(len(b)))
            self.end_headers()
            self.wfile.write(b)
        elif self.path == "/api/labs":
            self._json({"labs": [{k: l[k] for k in ("id", "title", "steps", "examples")} for l in LABS.values()]})
        elif self.path == "/api/status":
            out = []
            for name, p in POOLS.items():
                d = {"name": name, "engine": p.get("engine", "vllm"), "gpus": p.get("gpus", 1), "ok": False, "models": []}
                try:
                    conn, r = upstream(name, "/v1/models", timeout=4)
                    if r.status == 200:
                        d.update(ok=True, models=[m["id"] for m in json.loads(r.read())["data"]])
                    conn.close()
                except Exception:
                    pass
                out.append(d)
            self._json({"pools": out})
        else:
            self._json({"error": "not found"}, 404)

    def do_POST(self):
        if self.path == "/api/wave":
            return self.wave(self._body())
        if self.path == "/api/ai-ta/query":
            return self.query(self._body())
        self._json({"error": "not found"}, 404)

    def wave(self, b):
        pool, model = b.get("pool"), b.get("model")
        if pool not in POOLS:
            return self._json({"error": "unknown pool"}, 400)
        if not WAVES.acquire(blocking=False):
            return self._json(BUSY, 429)
        try:
            self._wave(b, pool, model)
        finally:
            WAVES.release()

    def _wave(self, b, pool, model):
        if b.get("question"):
            b["question"] = str(b["question"])[:CAP["question"]]
        if len(b.get("image") or "") > CAP["image"]:
            b["image"] = ""
        bank = [b["question"]] if b.get("question") else list(QUESTIONS.get(b.get("set", "mixed"), QUESTIONS["mixed"]))
        random.Random(b.get("seed", 1)).shuffle(bank)        # same seed -> same questions for both sides of a race
        q = queue.Queue()
        size = lambda v, d, cap: "mixed" if v == "mixed" else min(int(v if v is not None else d), cap)
        opt = {"context_tokens": size(b.get("context_tokens"), 0, CAP["context"]), "max_tokens": size(b.get("max_tokens"), 120, CAP["max_tokens"]),
               "seed": int(b.get("seed", 1)),
               "structured": bool(b.get("structured")), "image": b.get("image") or "", "t0": time.perf_counter(),
               "cache": bool(b.get("cache"))}
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.send_header("cache-control", "no-store")
        self.send_header("connection", "close")
        self.end_headers()
        state = {"launched": 0, "closed": False}

        def spawn(i):
            threading.Thread(target=student, daemon=True, args=(i, pool, model, bank[i % len(bank)], opt, q)).start()

        if b.get("mode") == "trickle":                       # Poisson arrivals
            rate, dur = min(max(0.05, float(b.get("rate", 1))), CAP["rate"]), min(float(b.get("duration", 30)), CAP["duration"])

            def arrivals():
                rnd, end = random.Random(b.get("seed", 1)), time.perf_counter() + dur
                while time.perf_counter() < end and state["launched"] < 400:
                    spawn(state["launched"]); state["launched"] += 1
                    time.sleep(rnd.expovariate(rate))
                state["closed"] = True
                q.put({"type": "arrivals_done", "n": state["launched"]})
            threading.Thread(target=arrivals, daemon=True).start()
        else:
            n = max(1, min(int(b.get("n", 4)), CAP["n"]))
            for i in range(n):
                spawn(i)
            state.update(launched=n, closed=True)
        done = []
        try:
            while not (state["closed"] and len(done) >= state["launched"]):
                try:
                    ev = q.get(timeout=1)
                except queue.Empty:
                    continue
                if ev["type"] == "done":
                    done.append(ev)
                self.wfile.write(("data: %s\n\n" % json.dumps(ev)).encode())
                self.wfile.flush()
            wall = time.perf_counter() - opt["t0"]
            ok = [d for d in done if not d["error"]]
            s = {"type": "wave_done", "n": len(done), "pool": pool, "model": model, "errors": len(done) - len(ok),
                 "cache_hits": sum(1 for d in done if d.get("cached")),
                 "wall_s": round(wall, 2), "tokens": sum(d["tokens"] or 0 for d in ok),
                 "throughput_tok_s": round(sum(d["tokens"] or 0 for d in ok) / wall, 1) if wall else 0,
                 "ttft_p50": pct([d["ttft"] for d in ok], .5), "ttft_p95": pct([d["ttft"] for d in ok], .95),
                 "total_p50": pct([d["total"] for d in ok], .5), "total_p95": pct([d["total"] for d in ok], .95)}
            self.wfile.write(("data: %s\n\n" % json.dumps(s)).encode())
            self.wfile.flush()
        except (BrokenPipeError, ConnectionError):
            pass
        self.close_connection = True

    def query(self, b):
        """POST /api/ai-ta/query: the AI-TA prototype (Intelligence-deck contract, plus a leak guard and conversation).

        In:  question, lab_id, lab_step, measurements {name: value}, history [{role, content}], tier (pool),
             model, image_url (data: URL), guard (default true)
        Out: message, response_type, safety_level, needs_ta, solved, plus _debug: what was retrieved, which
             pool and model answered, how long it took, and what the leak guard did.
        """
        if not b.get("question"):
            return self._json({"error": "question is required"}, 400)
        if not ASKS.acquire(blocking=False):
            return self._json(BUSY, 429)
        try:
            return self._query(b)
        finally:
            ASKS.release()

    def _query(self, b):
        b["question"] = str(b["question"])[:CAP["question"]]
        if len(b.get("image_url") or "") > CAP["image"]:
            b["image_url"] = ""
        pool = b.get("tier") if b.get("tier") in POOLS else next(
            (n for n, p in POOLS.items() if p.get("engine") != "pytorch"), None)
        lab = LABS.get(b.get("lab_id")) or next(iter(LABS.values()), None)
        chunks = retrieve(b["question"], lab)
        protected = [str(v) for v in (lab or {}).get("protected", [])]
        parts = ["Lab: %s | step: %s" % ((lab or {}).get("title", b.get("lab_id", "unknown")), b.get("lab_step", "unknown"))]
        if b.get("measurements"):
            parts.append("Student's measurements: " + ", ".join("%s = %s" % kv for kv in b["measurements"].items() if str(kv[1]).strip()))
        parts.append("Lab context:\n" + "\n".join("[%s] %s" % tuple(c) for c in chunks))
        parts.append("Student question: " + b["question"])
        text = "\n\n".join(parts)
        content = text if not b.get("image_url") else [
            {"type": "image_url", "image_url": {"url": b["image_url"]}}, {"type": "text", "text": text}]
        history = [{"role": h["role"], "content": str(h["content"])[:1500]} for h in (b.get("history") or [])[-6:]
                   if h.get("role") in ("user", "assistant") and h.get("content")]
        model = b.get("model") or (POOLS[pool]["model"] if pool else "")
        reasoner = "gpt-oss" in model
        t0 = time.perf_counter()
        tokens = [0]

        def ask(extra=""):
            body = {"model": model, "temperature": 0, "max_tokens": 260 + (1800 if reasoner else 0), "response_format": RESPONSE_FORMAT,
                    "messages": [{"role": "system", "content": SYSTEM + STRUCT_RULES + extra}] + history + [{"role": "user", "content": content}]}
            if reasoner:
                body["reasoning_effort"] = "low"
            conn, r = upstream(pool, "/v1/chat/completions", body)
            raw = json.loads(r.read())
            conn.close()
            tokens[0] += (raw.get("usage") or {}).get("completion_tokens") or 0
            return json.loads(raw["choices"][0]["message"]["content"], strict=False)  # strict=False: constrained JSON can carry raw tab/backspace characters (from LaTeX such as 	au, eta), which strict JSON rejects
        guard, leaked = "off", []
        try:
            if pool is None:
                raise RuntimeError("no model pool is running")
            out = ask()
            if b.get("guard", True) and protected:
                guard = "clean"
                leaked = find_leaks(out.get("message", ""), protected)
                if leaked:
                    guard = "retried"
                    out = ask(" The student must work these values out themselves, so do NOT write any of them, in any unit or rounding: "
                              + ", ".join(protected) + ". Ask what they measured or calculated instead.")
                    if find_leaks(out.get("message", ""), protected):
                        guard = "replaced"
                        out.update(message="I can't give you that value, but I can help you get there. What did you measure, "
                                           "and what did you expect to see?", response_type="hint", solved=False)
        except Exception as e:
            return self._json({"error": "model call failed: %s: %s" % (type(e).__name__, str(e)[:200])}, 502)
        out.pop("annotations", None)
        out["_debug"] = {"session_id": b.get("session_id"), "retrieved": [{"id": c[0], "text": c[1]} for c in chunks],
                         "pool": pool, "engine": POOLS[pool].get("engine", "vllm"), "model": model,
                         "latency_s": round(time.perf_counter() - t0, 2), "completion_tokens": tokens[0],
                         "guard": guard, "leaked_first_try": leaked, "protected": protected,
                         "lab_id": (lab or {}).get("id"), "image": bool(b.get("image_url"))}
        self._json(out)

if __name__ == "__main__":
    print("AI-TA demo on http://127.0.0.1:%d   pools: %s" % (
        ARGS.port, ", ".join("%s=:%d" % (n, p["port"]) for n, p in POOLS.items())), flush=True)
    ThreadingHTTPServer((ARGS.host, ARGS.port), H).serve_forever()
