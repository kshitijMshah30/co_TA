"""Record real AI-TA answers for the public page's "Ask the AI-TA" panel.

    python3 record_ask.py http://<head node>:8080 ask.json

For every live model (plain PyTorch excluded) and every example question of every lab in
demo/labs.json, POST /api/ai-ta/query once with the answer-leak guard on and once with it
off. The page replays these when the GPUs are out of reach; in live mode it asks the
cluster instead. Models run in parallel, questions one at a time per model.
"""
import json, sys, threading, time, urllib.request

BASE, OUT = sys.argv[1].rstrip("/"), sys.argv[2]
status = json.load(urllib.request.urlopen(BASE + "/api/status", timeout=10))["pools"]
labs = json.load(urllib.request.urlopen(BASE + "/api/labs", timeout=10))["labs"]
ENG = {"trtllm": "TensorRT-LLM"}
models = [{"key": p["name"] + "|" + m, "pool": p["name"], "model": m,
           "label": ("Qwen3.5-4B tutor adapter" if m == "tutor" else m) + " · " + ENG.get(p["engine"], "vLLM")}
          for p in status if p["ok"] and p["engine"] != "pytorch" for m in p["models"]]
answers, lock, t0 = {}, threading.Lock(), time.time()


def ask(body):
    req = urllib.request.Request(BASE + "/api/ai-ta/query", data=json.dumps(body).encode(), headers={"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=600) as r:
        return json.loads(r.read())


def run(m):
    for lab in labs:
        for q in lab["examples"]:
            for guard in (True, False):
                try:
                    o = ask({"question": q, "lab_id": lab["id"], "lab_step": "1", "tier": m["pool"], "model": m["model"], "guard": guard})
                except Exception as e:
                    print("  ! %s %s: %s" % (m["key"], q[:40], e), flush=True)
                    continue
                with lock:
                    answers.setdefault(m["key"], {}).setdefault(lab["id"], {})[q + ("" if guard else "|noguard")] = o
            print("%5.0fs %-28s %s" % (time.time() - t0, m["key"], q[:50]), flush=True)


th = [threading.Thread(target=run, args=(m,)) for m in models]
[t.start() for t in th]
[t.join() for t in th]
json.dump({"recorded": time.strftime("%Y-%m-%d %H:%M"), "models": [{"key": m["key"], "label": m["label"]} for m in models], "answers": answers},
          open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print("done: %d models, %d answers" % (len(models), sum(len(q) for a in answers.values() for q in a.values())))
