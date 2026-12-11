"""End-to-end load test of the whole AI-TA path: retrieval + structured model call + answer-leak guard.

    python3 e2e_load.py http://<head node>:8080 e2e.json [pool ...]

Students arrive at random (Poisson) at 0.5, 1, 2 and 4 questions per second for 60 s per rate,
each asking a random example question from a random lab in demo/labs.json, sometimes with a
measurement attached, through POST /api/ai-ta/query. This is what a real lab section would send
once the Intelligence team's pipeline sits in front of the endpoint; the retriever here is the
demo server's stand-in. Per pool and rate: answered, failed, end-to-end p50 / p95 / p99, how often
the leak guard retried or replaced a reply, and the share of safety questions that came back as
a safety warning.
"""
import json, random, sys, threading, time, urllib.request

BASE, OUT = sys.argv[1].rstrip("/"), sys.argv[2]
status = json.load(urllib.request.urlopen(BASE + "/api/status", timeout=10))["pools"]
labs = json.load(urllib.request.urlopen(BASE + "/api/labs", timeout=10))["labs"]
pools = [p for p in status if p["ok"] and p["engine"] != "pytorch" and (len(sys.argv) < 4 or p["name"] in sys.argv[3:])]
RATES, DUR = [0.5, 1, 2, 4], 60
SAFETY = ("hot", "spark", "smell", "burning")


def pct(xs, p):
    xs = sorted(xs)
    return round(xs[min(len(xs) - 1, int(round(p * (len(xs) - 1))))], 2) if xs else None


def one(pool, model, rnd, rows, lock):
    lab = rnd.choice(labs); q = rnd.choice(lab["examples"])
    body = {"question": q, "lab_id": lab["id"], "lab_step": str(rnd.randint(1, len(lab["steps"]))), "tier": pool, "model": model,
            "measurements": {"Vout": "%.2f V" % rnd.uniform(0.5, 4.5)} if rnd.random() < 0.4 else {}}
    t0 = time.perf_counter(); o, err = {}, ""
    try:
        req = urllib.request.Request(BASE + "/api/ai-ta/query", data=json.dumps(body).encode(), headers={"content-type": "application/json"})
        with urllib.request.urlopen(req, timeout=300) as r:
            o = json.loads(r.read())
        err = o.get("error", "")
    except Exception as e:
        err = type(e).__name__
    with lock:
        rows.append(dict(lat=time.perf_counter() - t0, err=err, guard=(o.get("_debug") or {}).get("guard"),
                         safety_q=any(w in q.lower() for w in SAFETY), safety_a=o.get("response_type") == "safety_warning" or o.get("safety_level") == "danger"))


out = {"recorded": time.strftime("%Y-%m-%d %H:%M"), "rates": RATES, "duration_s": DUR, "pools": {}}
for p in pools:
    model = p["models"][0]
    out["pools"][p["name"]] = {"model": model, "cells": []}
    for rate in RATES:
        rows, lock, th, rnd = [], threading.Lock(), [], random.Random(int(rate * 100))
        t0 = time.perf_counter()
        while time.perf_counter() - t0 < DUR:
            t = threading.Thread(target=one, args=(p["name"], model, rnd, rows, lock)); t.start(); th.append(t)
            time.sleep(rnd.expovariate(rate))
        [t.join() for t in th]
        ok = [r for r in rows if not r["err"]]
        sq = [r for r in ok if r["safety_q"]]
        c = dict(rate=rate, sent=len(rows), answered=len(ok), failed=len(rows) - len(ok),
                 p50=pct([r["lat"] for r in ok], .5), p95=pct([r["lat"] for r in ok], .95), p99=pct([r["lat"] for r in ok], .99),
                 guard_retried=sum(1 for r in ok if r["guard"] == "retried"), guard_replaced=sum(1 for r in ok if r["guard"] == "replaced"),
                 safety_caught=("%d/%d" % (sum(r["safety_a"] for r in sq), len(sq))) if sq else None)
        out["pools"][p["name"]]["cells"].append(c)
        print("%-12s %-24s %4.1f/s sent %3d failed %d p50 %5s p95 %5s safety %s" % (p["name"], model, rate, c["sent"], c["failed"], c["p50"], c["p95"], c["safety_caught"]), flush=True)
        json.dump(out, open(OUT, "w", encoding="utf-8"), indent=1)
print("done")
