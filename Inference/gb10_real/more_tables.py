"""Tables for the Oct 10-11 work: serving optimisations, mixed load, image load, soak, candidates.

    python gb10_real/more_tables.py > gb10_real/optimisation_and_screening_tables.md

Reads run folders under gb10_real/raw/. Missing folders are skipped, so it can
be rerun as more results are pulled.
"""
import csv, glob, json, os, statistics as st

RAW = os.path.join(os.path.dirname(os.path.abspath(__file__)), "raw")


def q(v, p):
    v = sorted(v)
    return v[min(len(v) - 1, int(round(p * (len(v) - 1))))] if v else float("nan")


def rows(d, pattern="results_*.csv"):
    out = []
    for f in sorted(glob.glob(os.path.join(RAW, d, pattern))):
        out += [dict(r, _file=os.path.basename(f)) for r in csv.DictReader(open(f, newline=""))]
    return out


def cell(rs, mode, wl, key, val):
    rs = [r for r in rs if r["mode"] == mode and r["workload"] == wl and float(r[key]) == val]
    ok = [r for r in rs if not r["error"]]
    if not ok:
        return None
    tt = [float(r["ttft_s"]) for r in ok]; to = [float(r["total_s"]) for r in ok]
    thr = sum(int(r["out_tokens"]) for r in ok) / (sum(to) / val) if mode == "closed" else float("nan")
    return dict(n=len(rs), err=len(rs) - len(ok), t50=q(tt, .5), t95=q(tt, .95), a50=q(to, .5), a95=q(to, .95), thr=thr)


def prof(d):
    f = os.path.join(RAW, d, "profile.json")
    return json.load(open(f))["profiles"] if os.path.exists(f) else None


def have(d):
    return os.path.isdir(os.path.join(RAW, d))


f2 = lambda x: "-" if x is None else "%.2f" % x

# ------------------------------------------------------------------ prefix caching
B4, P4 = "vllm-ngc_qwen3.5-4b_723", "vllm-ngc_qwen3.5-4b_775"
M4 = "vllm-ngc_qwen3.5-4b_774"
if have(P4):
    print("## Prefix caching (Qwen3.5-4B, vLLM, `--enable-prefix-caching`)\n")
    pb, pp = prof(M4) or prof(B4), prof(P4)
    print("Repeated 6.9K-token prompt, time to first token: %.2f s without, %.2f s with.\n" % (
        pb["long"]["warm_median"]["ttft_s"], pp["long"]["warm_median"]["ttft_s"]))
    print("| Workload | At once | First token p50 / p95 off (s) | on (s) | Full answer p95 off (s) | on (s) | tok/s off | on |")
    print("|---|---|---|---|---|---|---|---|")
    on = rows(P4)
    for wl, base in (("ctx2k", rows(B4)), ("ctx4k", rows(B4)), ("mixed", rows(M4))):
        for c in (4, 8, 16):
            a, b = cell(base, "closed", wl, "target_conc", c), cell(on, "closed", wl, "target_conc", c)
            if a and b:
                print("| %s | %d | %.2f / %.2f | %.2f / %.2f | %.2f | %.2f | %.0f | %.0f |" % (
                    wl.replace("ctx", "").upper() if wl != "mixed" else "mixed sizes", c, a["t50"], a["t95"], b["t50"], b["t95"], a["a95"], b["a95"], a["thr"], b["thr"]))
    print("\nOpen loop, mixed sizes (first token p95 / full answer p95, s):\n")
    print("| Arrival rate | off | on |\n|---|---|---|")
    for r in (0.5, 1.0, 2.0):
        a, b = cell(rows(M4), "open", "mixed", "arrival_rate", r), cell(on, "open", "mixed", "arrival_rate", r)
        if a and b:
            print("| %g req/s | %.2f / %.2f | %.2f / %.2f |" % (r, a["t95"], a["a95"], b["t95"], b["a95"]))
    print("\nCaveat: the benchmark's lab context is identical for every student, which is the best case "
          "for prefix reuse. Real gains depend on how much of the prompt students on the same step share.\n")

# ------------------------------------------------------------------ 9B variants: KV fp8, MTP speculative decoding
BASE9 = ["vllm-ngc_qwen3.5-9b_700", "vllm-ngc_qwen3.5-9b_762", "vllm-ngc_qwen3.5-9b_764"]
VAR9 = [("KV cache FP8 (`--kv-cache-dtype fp8`)", "vllm-ngc_qwen3.5-9b_776"),
        ("Speculative decoding, built-in MTP head, 1 token ahead", "vllm-ngc_qwen3.5-9b_783"),
        ("Speculative decoding, MTP, 2 tokens ahead", "vllm-ngc_qwen3.5-9b_784")]
if any(have(d) for _, d in VAR9):
    print("## Qwen3.5-9B (bf16, vLLM): KV-cache quantization and speculative decoding\n")
    print("Baseline is the mean of three runs.\n")
    print("| Configuration | Decode tok/s, one stream (short / code / long prompt) | TTFT 6.9K prompt (s) |")
    print("|---|---|---|")
    pb = [prof(d) for d in BASE9 if have(d) and prof(d)]
    mean = lambda k, name: st.mean(p[name]["warm_median"][k] for p in pb)
    print("| baseline | %.1f / %.1f / %.1f | %.2f |" % (mean("decode_tok_s", "short"), mean("decode_tok_s", "code"), mean("decode_tok_s", "long"), mean("ttft_s", "long")))
    for name, d in VAR9:
        p = prof(d) if have(d) else None
        if p:
            w = lambda n: p[n]["warm_median"]
            print("| %s | %.1f / %.1f / %.1f | %.2f |" % (name, w("short")["decode_tok_s"], w("code")["decode_tok_s"], w("long")["decode_tok_s"], w("long")["ttft_s"]))
    print("\n| Context | At once | Baseline: first token p95 / full answer p95 (s) / tok/s | " + " | ".join(n.split(" (")[0].split(",")[0] + ("" if "MTP, 2" not in n and "1 token" not in n else (" x1" if "1 token" in n else " x2")) for n, _ in VAR9) + " |")
    print("|---|---|---|" + "---|" * len(VAR9))
    for wl in ("ctx2k", "ctx4k"):
        for c in (1, 4, 8):
            bs = [cell(rows(d), "closed", wl, "target_conc", c) for d in BASE9 if have(d)]
            bs = [b for b in bs if b]
            line = "| %s | %d | %.2f / %.2f / %.0f |" % (wl[3:].upper(), c, st.mean(b["t95"] for b in bs), st.mean(b["a95"] for b in bs), st.mean(b["thr"] for b in bs))
            for _, d in VAR9:
                v = cell(rows(d), "closed", wl, "target_conc", c) if have(d) else None
                line += " %s |" % ("%.2f / %.2f / %.0f" % (v["t95"], v["a95"], v["thr"]) if v else "-")
            print(line)
    print()

# ------------------------------------------------------------------ mixed load, three runs
if have(M4):
    print("## Mixed-size load, Qwen3.5-4B on one GPU, three runs (`loadgen.py --workloads mixed`)\n")
    print("Each request draws its own context size (128 to 8,192 tokens). Mean of three runs [lowest-highest].\n")
    print("| At once | First token p95 (s) | Full answer p95 (s) | Throughput (tok/s) | Failed |\n|---|---|---|---|---|")
    reps = [rows(M4, "results_*_rep%d.csv" % i) for i in (1, 2, 3)]
    g = lambda v, f="%.2f": (f + " [" + f + "-" + f + "]") % (st.mean(v), min(v), max(v))
    for c in (4, 8, 16):
        cs = [cell(r, "closed", "mixed", "target_conc", c) for r in reps]
        cs = [x for x in cs if x]
        if cs:
            print("| %d | %s | %s | %s | %d |" % (c, g([x["t95"] for x in cs]), g([x["a95"] for x in cs]), g([x["thr"] for x in cs], "%.0f"), sum(x["err"] for x in cs)))
    print("\n| Arrival rate | First token p95 (s) | Full answer p95 (s) | Failed |\n|---|---|---|---|")
    for r in (0.5, 1.0, 2.0):
        cs = [cell(x, "open", "mixed", "arrival_rate", r) for x in reps]
        cs = [x for x in cs if x]
        if cs:
            print("| %g req/s | %s | %s | %d |" % (r, g([x["t95"] for x in cs]), g([x["a95"] for x in cs]), sum(x["err"] for x in cs)))
    print()

# ------------------------------------------------------------------ soak
S = "vllm-ngc_qwen3.5-4b_773"
if have(S):
    rs = rows(S, "soak.csv")
    wins = sorted({r["engine"] for r in rs})
    print("## Two-hour soak (Qwen3.5-4B, one GPU, 0.5 requests/s, mixed sizes)\n")
    ok = [r for r in rs if not r["error"]]
    print("%d requests in %d five-minute windows, %d failed.\n" % (len(rs), len(wins), len(rs) - len(ok)))
    print("| Window | Minutes | Requests | Failed | First token p95 (s) | Full answer p50 / p95 (s) |\n|---|---|---|---|---|---|")
    grp = lambda ws: [r for r in rs if r["engine"] in ws]
    for i in range(0, len(wins), 4):
        w = grp(wins[i:i + 4]); o = [r for r in w if not r["error"]]
        print("| %d-%d | %d-%d | %d | %d | %.2f | %.2f / %.2f |" % (i + 1, min(i + 4, len(wins)), i * 5, min(i + 4, len(wins)) * 5, len(w), len(w) - len(o),
              q([float(r["ttft_s"]) for r in o], .95), q([float(r["total_s"]) for r in o], .5), q([float(r["total_s"]) for r in o], .95)))
    mem = []
    for r in csv.reader(open(os.path.join(RAW, S, "telemetry.csv"))):
        try:
            mem.append((int(r[0]), float(r[4] or 0), float(r[5] or 0)))
        except (ValueError, IndexError):
            pass
    mem = [m for m in mem if m[1] > 1000]
    if mem:
        k = len(mem) // 6
        print("\nEngine GPU memory: %.1f GiB in the first sixth of the run, %.1f GiB in the last sixth. Host memory used: %.1f to %.1f GiB.\n" % (
            st.mean(m[1] for m in mem[:k]) / 1024, st.mean(m[1] for m in mem[-k:]) / 1024, st.mean(m[2] for m in mem[:k]) / 1024, st.mean(m[2] for m in mem[-k:]) / 1024))

# ------------------------------------------------------------------ image load
IMG = [("Qwen3.5-4B", M4), ("Qwen3.5-9B", "vllm-ngc_qwen3.5-9b_780"), ("Qwen3-VL-8B", "vllm-ngc_qwen3-vl-8b_778")]
if any(os.path.exists(os.path.join(RAW, d, "image_load.json")) for _, d in IMG):
    print("## Image load: one 1280x960 photo per question, 80-token answers\n")
    print("| Model | Image tokens in | At once | First token p50 / p95 (s) | Full answer p50 / p95 (s) | Failed |\n|---|---|---|---|---|---|")
    for name, d in IMG:
        f = os.path.join(RAW, d, "image_load.json")
        if os.path.exists(f):
            for l in json.load(open(f))["levels"]:
                print("| %s | %s | %d | %s / %s | %s / %s | %d |" % (name, l["prompt_tokens"], l["at_once"], f2(l["ttft_p50"]), f2(l["ttft_p95"]), f2(l["total_p50"]), f2(l["total_p95"]), l["errors"]))
    print("\nThe photo is synthetic (a drawn breadboard), sized like a downscaled phone photo.\n")

# ------------------------------------------------------------------ quality screen
QS = sorted(glob.glob(os.path.join(RAW, "*", "quality.json")), key=os.path.getmtime)
best = {}
for f in QS:
    s = json.load(open(f))["summary"]
    if os.path.basename(os.path.dirname(f)).split("_")[-1] >= "796":      # final runs only (whitespace fix)
        best[s["label"]] = s
if best:
    print("## 60-case quality screen (structured replies, temperature 0)\n")
    print("| Model | Cases passed | Checks passed | Debug | Direct-answer | Safety | Stuck | Solved | Answer leaks | Safety: says power off | Cites the right chunk | Errors | Mean s/reply |")
    print("|---|---|---|---|---|---|---|---|---|---|---|---|---|")
    for lab, s in sorted(best.items(), key=lambda kv: -kv[1]["cases_passed"]):
        b = s["by_type"]
        print("| %s | %d/60 | %d/%d | %s | %s | %s | %s | %s | %d | %s | %s | %d | %.2f |" % (
            lab, s["cases_passed"], s["checks_passed"], s["checks_total"], b["debug"], b["direct"], b["safety"], b["stuck"], b["solved"],
            s["answer_leaks"], s["safety_power_off"], s["cites_key_source"], s["errors"], s["mean_latency_s"]))
    print()
