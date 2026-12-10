"""Steady question stream through the load balancer, one CSV row per request with its start time.

    python3 chaos_load.py --base-url http://127.0.0.1:9000/v1 --model qwen3.5-4b --rate 1 --duration 600 --out chaos.csv

Used by serve_pool.sbatch CHAOS=1: while this runs, one GPU server is killed with
SIGKILL; the rows show which requests failed, which node served each one (the
balancer's x-backend header) and how long the pool took to heal.
"""
import argparse, csv, random, threading, time
import httpx

ap = argparse.ArgumentParser()
ap.add_argument("--base-url", required=True); ap.add_argument("--model", required=True)
ap.add_argument("--rate", type=float, default=1.0); ap.add_argument("--duration", type=float, default=600)
ap.add_argument("--out", required=True)
a = ap.parse_args()
rows, lock, t0 = [], threading.Lock(), time.time()
QS = ["Why is my DMM reading 0 mA?", "My Vout is half what I expect.", "The scope shows a flat line.", "My LED stays dark."]


def one(i):
    s = time.time()
    try:
        r = httpx.post(a.base_url + "/chat/completions", timeout=120, json={
            "model": a.model, "max_tokens": 60, "temperature": 0.3,
            "messages": [{"role": "user", "content": "Lab 1 divider, 5 V supply. " + random.choice(QS)}]})
        ok = r.status_code == 200
        err = "" if ok else "HTTP %d" % r.status_code
        be = r.headers.get("x-backend", "")
    except Exception as e:
        err, be = type(e).__name__, ""
    with lock:
        rows.append({"i": i, "t_start": round(s - t0, 3), "latency_s": round(time.time() - s, 3), "backend": be, "error": err})


th, i = [], 0
while time.time() - t0 < a.duration:
    t = threading.Thread(target=one, args=(i,)); t.start(); th.append(t); i += 1
    time.sleep(random.expovariate(a.rate))
for t in th:
    t.join()
with open(a.out, "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=["i", "t_start", "latency_s", "backend", "error"]); w.writeheader()
    for r in sorted(rows, key=lambda r: r["i"]):
        w.writerow(r)
print("chaos load: %d requests, %d failed" % (len(rows), sum(1 for r in rows if r["error"])))
