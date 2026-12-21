"""Tasks 2/3: turn the raw GB10 run folders into the tables used in the writeup.

Reads raw/<engine>_<model>_<jobid>/{startup.txt,versions.txt,profile.json,
image.json,telemetry.csv,results_*.csv} and prints markdown. report.py still
produces the shared closed-loop comparison table and charts; this adds the
per-engine profiling views Task 2/3 ask for.

Usage:  python gb10_real/summarize.py vllm=raw/vllm-ngc_qwen3.5-9b_700,raw/vllm-ngc_qwen3.5-9b_712 \
            trtllm=raw/<run>,raw/<image run> pytorch=raw/<run>
        (the part after the comma is the folder holding image.json, if separate)
"""
import csv, glob, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))


def q(vals, p):
    vals = sorted(vals)
    if not vals:
        return float("nan")
    i = min(len(vals) - 1, max(0, int(round(p * (len(vals) - 1)))))
    return vals[i]


def load(path):
    d = {"dir": path}
    st = open(os.path.join(path, "startup.txt")).read()
    d["startup_s"] = float(st.split("startup_s=")[1])
    for name in ("profile", "image"):
        f = os.path.join(path, name + ".json")
        d[name] = json.load(open(f)) if os.path.exists(f) else None
    mem = host = watts = 0.0
    for r in csv.reader(open(os.path.join(path, "telemetry.csv"))):
        try:
            watts = max(watts, float(r[3] or 0)); mem = max(mem, float(r[4] or 0))
            host = max(host, float(r[5] or 0))
        except (ValueError, IndexError):
            pass
    d.update(peak_engine_gib=mem / 1024, peak_host_gib=host / 1024, peak_w=watts)
    rows = []
    for f in glob.glob(os.path.join(path, "results_*.csv")):
        rows += list(csv.DictReader(open(f, newline="")))
    d["rows"] = rows
    return d


def main():
    runs = {}
    for arg in sys.argv[1:]:
        label, path = arg.split("=", 1)
        path, _, img_path = path.partition(",")     # optional: image run from a separate launch
        runs[label] = load(os.path.join(HERE, path))
        if img_path:
            runs[label]["image"] = json.load(open(os.path.join(HERE, img_path, "image.json")))

    print("## Startup vs warm, and peak memory\n")
    print("| engine | cold start to ready (s) | first request after start: TTFT / total (s) | "
          "warm short: TTFT / total (s) | peak engine GPU mem (GiB) | peak host mem used (GiB) | peak power (W) |")
    print("|---|---|---|---|---|---|---|")
    for e, d in runs.items():
        p = d["profile"]["profiles"]["short"]
        f, w = p["first_request"], p["warm_median"]
        print(f"| {e} | {d['startup_s']:.0f} | {f['ttft_s']:.2f} / {f['total_s']:.2f} | "
              f"{w['ttft_s']:.2f} / {w['total_s']:.2f} | {d['peak_engine_gib']:.1f} | "
              f"{d['peak_host_gib']:.1f} | {d['peak_w']:.0f} |")

    print("\n## Single-request profiles (warm median of 3; temperature 0)\n")
    print("| engine | prompt | input tok | output tok | TTFT (s) | total (s) | decode tok/s | GPU util mean % | engine mem (GiB) |")
    print("|---|---|---|---|---|---|---|---|---|")
    for e, d in runs.items():
        for name in ("short", "code", "long"):
            w = d["profile"]["profiles"][name]["warm_median"]
            print(f"| {e} | {name} | {w['prompt_tokens']:.0f} | {w['out_tokens']:.0f} | {w['ttft_s']:.2f} | "
                  f"{w['total_s']:.2f} | {w['decode_tok_s']:.1f} | {w['gpu_util_mean']:.0f} | "
                  f"{(w['engine_mem_mib'] or 0) / 1024:.1f} |")

    print("\n## Closed loop: time to first token vs full 120-token answer\n")
    print("| engine | workload | conc | n | err | TTFT p50 / p95 (s) | total p50 / p95 (s) | "
          "measured throughput (tok/s) | TTFT p95 < 3 s | total p95 < 3 s |")
    print("|---|---|---|---|---|---|---|---|---|---|")
    for e, d in runs.items():
        cells = {}
        for r in d["rows"]:
            if r["mode"] == "closed":
                cells.setdefault((r["workload"], int(r["target_conc"])), []).append(r)
        for (wl, c), rs in sorted(cells.items()):
            ok = [r for r in rs if not r["error"]]
            if not ok:
                print(f"| {e} | {wl} | {c} | {len(rs)} | {len(rs)} | - | - | - | - | - |")
                continue
            tt = [float(r["ttft_s"]) for r in ok]; to = [float(r["total_s"]) for r in ok]
            toks = sum(int(r["out_tokens"]) for r in ok)
            # closed loop: c workers each run sequential requests, so wall ~= sum(total)/c
            thr = toks / (sum(to) / c)
            print(f"| {e} | {wl} | {c} | {len(rs)} | {len(rs) - len(ok)} | {q(tt, .5):.2f} / {q(tt, .95):.2f} | "
                  f"{q(to, .5):.2f} / {q(to, .95):.2f} | {thr:.0f} | "
                  f"{'PASS' if q(tt, .95) < 3 else 'FAIL'} | {'PASS' if q(to, .95) < 3 else 'FAIL'} |")

    print("\n## Open loop (Poisson arrivals, ctx4k): where waiting takes off\n")
    print("| engine | arrival rate (req/s) | n | err | TTFT p50 / p95 (s) | total p50 / p95 (s) |")
    print("|---|---|---|---|---|---|")
    for e, d in runs.items():
        cells = {}
        for r in d["rows"]:
            if r["mode"] == "open":
                cells.setdefault(float(r["arrival_rate"]), []).append(r)
        for rate, rs in sorted(cells.items()):
            ok = [r for r in rs if not r["error"]]
            tt = [float(r["ttft_s"]) for r in ok]; to = [float(r["total_s"]) for r in ok]
            print(f"| {e} | {rate:g} | {len(rs)} | {len(rs) - len(ok)} | {q(tt, .5):.2f} / {q(tt, .95):.2f} | "
                  f"{q(to, .5):.2f} / {q(to, .95):.2f} |")

    if any(d["image"] for d in runs.values()):
        print("\n## One-image requests (448x448 PNG, 48 output tokens)\n")
        print("| engine | input tok | first: TTFT / total (s) | warm: TTFT / total (s) | "
              "conc 4 (n=12): TTFT p50 / max (s) | conc 4: total p50 / max (s) | answer correct |")
        print("|---|---|---|---|---|---|---|")
        for e, d in runs.items():
            im = d["image"]
            if not im or not im.get("ok"):
                continue
            f, w, c4 = im["first"], im["warm"][-1], im["conc4"]
            print(f"| {e} | {f['prompt_tokens']} | {f['ttft_s']:.2f} / {f['total_s']:.2f} | "
                  f"{w['ttft_s']:.2f} / {w['total_s']:.2f} | {c4['ttft_p50']:.2f} / {c4['ttft_max']:.2f} | "
                  f"{c4['total_p50']:.2f} / {c4['total_max']:.2f} | "
                  f"{'yes' if len(im['colours_named']) == 4 else 'no'} |")


if __name__ == "__main__":
    main()
