"""Record every bench combination from the live demo server, so the public page's bench works offline.

    python3 record_grid.py http://<head node>:8080 grid.json
    python3 record_grid.py http://<head node>:8080 grid.json vllm-9b     # add one pool to an existing grid

Grid: question set x students at once (and three arrival rates), for every pool. For each
combination all base pools run at the same moment on their own GPUs with the same seed, so
any two recordings of one combination form a real race. The tutor adapter shares the 4B
GPU, so it is recorded in its own pass. Per student we keep arrival, first-words time,
finish time, token counts, serving node and the full answer; the page re-streams the
answer between first words and finish.
"""
import json, sys, threading, time, urllib.request

BASE, OUT = sys.argv[1].rstrip("/"), sys.argv[2]
ONLY = set(sys.argv[3:])
SETS = ["mixed", "everyday", "hard", "direct", "safety"]
NS = [1, 4, 8, 16, 32]
RATES = [0.5, 1, 2]
PT_MAX_N, PT_MAX_RATE = 8, 0.5          # plain PyTorch answers one at a time; bigger waves take many minutes

status = json.load(urllib.request.urlopen(BASE + "/api/status", timeout=10))["pools"]
LIVE = {p["name"]: p for p in status if p["ok"]}
OLD = json.load(open(OUT, encoding="utf-8")) if ONLY else None
ENG = {"pytorch": "PyTorch", "trtllm": "TensorRT-LLM"}
models, base, tutor = [], [], []
for p in LIVE.values():
    for m in p["models"]:
        key = p["name"] + "|" + m
        lab = ("Qwen3.5-4B tutor adapter" if m == "tutor" else m) + " · " + ENG.get(p["engine"], "vLLM")
        if "mtp" in p["name"]:
            lab += " + MTP"
        models.append({"key": key, "pool": p["name"], "model": m, "engine": p["engine"], "gpus": p["gpus"], "label": lab})
        if not ONLY or p["name"] in ONLY:
            (tutor if m == "tutor" else base).append(models[-1])
if OLD:   # adding pools: keep every model already recorded
    models = [m for m in OLD["models"] if m["key"] not in {x["key"] for x in models}] + models
QS, QI = (list(OLD["q"]), {q: i for i, q in enumerate(OLD["q"])}) if OLD else ([], {})


def qid(q):
    if q not in QI:
        QI[q] = len(QS)
        QS.append(q)
    return QI[q]


def wave(m, body, out):
    req = urllib.request.Request(BASE + "/api/wave", data=json.dumps(dict(body, pool=m["pool"], model=m["model"])).encode(),
                                 headers={"content-type": "application/json"})
    st, summ = {}, None
    try:
        with urllib.request.urlopen(req, timeout=1800) as r:
            buf = b""
            for chunk in iter(lambda: r.read1(65536), b""):
                buf += chunk
                while b"\n\n" in buf:
                    line, buf = buf.split(b"\n\n", 1)
                    if not line.startswith(b"data: "):
                        continue
                    ev = json.loads(line[6:])
                    t = ev["type"]
                    if t == "start":
                        st[ev["id"]] = {"q": qid(ev["question"]), "at": ev["at"], "text": ""}
                    elif t == "delta" and ev["id"] in st:
                        st[ev["id"]]["text"] += ev["text"]
                    elif t == "done" and ev["id"] in st:
                        s = st[ev["id"]]
                        s.update(ttft=ev.get("ttft"), total=ev.get("total"), tok=ev.get("tokens"), pt=ev.get("prompt_tokens"),
                                 be=ev.get("backend"), err=ev.get("error") or "")
                    elif t == "wave_done":
                        summ = {k: ev[k] for k in ("n", "errors", "wall_s", "tokens", "throughput_tok_s", "ttft_p50", "ttft_p95", "total_p50", "total_p95")}
    except Exception as e:
        print("  ! %s %s: %s" % (m["key"], body, e))
    if summ:
        out[m["key"]] = {"sum": summ, "st": [[s["q"], s["at"], s.get("ttft"), s.get("total"), s.get("tok"), s.get("pt"), s.get("be"), s.get("err", ""), s["text"]]
                                            for _, s in sorted(st.items())]}


def combo(ms, body):
    out = {}
    th = [threading.Thread(target=wave, args=(m, body, out)) for m in ms]
    [t.start() for t in th]
    [t.join() for t in th]
    return out


waves, t0 = (dict(OLD["waves"]) if OLD else {}), time.time()
jobs = [("burst", n, s) for s in SETS for n in NS] + [("trickle", r, "mixed") for r in RATES]
for group in (base, tutor):
    for mode, x, s in jobs:
        ms = [m for m in group if m["engine"] != "pytorch" or (x <= PT_MAX_N if mode == "burst" else x <= PT_MAX_RATE)]
        if not ms:
            continue
        body = {"mode": mode, "set": s, "seed": 2026 + NS.index(x) * 10 + SETS.index(s) if mode == "burst" else 3000 + RATES.index(x),
                "context_tokens": "mixed", "max_tokens": "mixed"}
        body.update({"n": x} if mode == "burst" else {"rate": x, "duration": 30})
        res = combo(ms, body)
        for k, v in res.items():
            waves["%s|%s|%s|%s" % (k, mode, x, s)] = v
        print("%5.0fs %-7s %-4s %-8s %s" % (time.time() - t0, mode, x, s, "  ".join("%s %.2f/%.2f" % (k.split("|")[0], v["sum"]["ttft_p95"], v["sum"]["total_p95"]) for k, v in res.items())), flush=True)
        json.dump({"recorded": time.strftime("%Y-%m-%d %H:%M"), "models": models, "sets": SETS, "ns": NS, "rates": RATES,
                   "pt_max_n": PT_MAX_N, "pt_max_rate": PT_MAX_RATE, "q": QS, "waves": waves}, open(OUT, "w"), ensure_ascii=False, separators=(",", ":"))
        time.sleep(2)
print("done: %d waves, %d questions" % (len(waves), len(QS)))
