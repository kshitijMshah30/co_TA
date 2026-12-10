"""Run on rowdy: scan t23/results and write site_raw.json for build_site.py.

    python3 collect_site_raw.py /scratch/rowdy/<purdue-user>/t23 site_raw.json

Per run label it keeps the newest correctness.json and quality.json, and from the
same newest run folder the warm single-request profile, the weight memory the
server reported, the full-answer p95 at 4 at once (2K context) when that run had
a load test, and, when the server never came up, the error it died with.
Also: the two-hour soak in 5-minute windows and every QLoRA round.
"""
import csv, glob, json, os, re, sys

T, OUT = sys.argv[1], sys.argv[2]
R = os.path.join(T, "results")


def job(d):
    m = re.search(r"_(\d+)$", d.rstrip("/"))
    return int(m.group(1)) if m else 0


def label_of(d):
    for f in ("correctness.json", "quality.json", "quality_guard.json"):
        p = os.path.join(d, f)
        if os.path.exists(p):
            return json.load(open(p))["summary"]["label"]
    lg = glob.glob(os.path.join(T, "logs", "*-%d.out" % job(d)))
    if lg:
        name = os.path.basename(lg[0])[: -len("-%d.out" % job(d))]
        return re.sub(r"^(scr-|c-|s-)", "", name)   # job-name prefixes (suite jobs are s-<tag>); a run with no summary keeps its tag
    return None


def p95(xs):
    xs = sorted(xs)
    return xs[min(len(xs) - 1, int(round(0.95 * (len(xs) - 1))))] if xs else None


def run_info(d):
    info = {"job": job(d), "dir": os.path.basename(d)}
    pf = os.path.join(d, "profile.json")
    if os.path.exists(pf):
        p = json.load(open(pf))["profiles"]
        info["decode_tok_s"] = p.get("code", {}).get("warm_median", {}).get("decode_tok_s")
        info["ttft_long"] = p.get("long", {}).get("warm_median", {}).get("ttft_s")
        info["sample"] = p.get("short", {}).get("sample_output", "")[:400]
        info["prof_code"] = {k: p.get("code", {}).get("warm_median", {}).get(k) for k in ("ttft_s", "total_s", "out_tokens", "decode_tok_s")}
    log = os.path.join(d, "server.log")
    if os.path.exists(log):
        txt = open(log, errors="replace").read()
        m = re.findall(r"Model loading took ([\d.]+) GiB", txt)
        if m:
            info["weights_gib"] = float(m[-1])
        if "decode_tok_s" not in info:
            errs = [l.strip() for l in txt.splitlines() if re.search(r"(Error|error:|failed|FAILED)", l) and "WARNING" not in l]
            errs = [re.sub(r"^\(\w+ pid=\d+\)\s*", "", e) for e in errs]
            errs = [re.sub(r"^ERROR [\d-]+ [\d:]+ \[[^\]]+\]\s*", "", e) for e in errs]
            root = [e for e in errs if re.match(r"[\w.]+(Error|Exception): ", e) and not e.startswith(("UnicodeDecodeError", "RuntimeError: Engine core initialization"))]
            info["fail"] = (root or errs or ["server never became ready"])[-1][:220]
    st = os.path.join(d, "startup.txt")
    if os.path.exists(st):
        m = re.search(r"startup_s=([\d.]+)", open(st).read())
        if m:
            info["startup_s"] = round(float(m.group(1)))
    rows = []
    for f in glob.glob(os.path.join(d, "results_*.csv")):
        rows += list(csv.DictReader(open(f)))
    c4 = [float(r["total_s"]) for r in rows if r.get("target_conc") == "4" and r.get("workload") == "ctx2k" and not r.get("error")]
    if c4:
        info["c4_total_p95"] = round(p95(c4), 2)
    for f, k in (("capacity.json", "capacity"), ("longctx.json", "longctx")):
        pth = os.path.join(d, f)
        if os.path.exists(pth):
            j = json.load(open(pth))
            info[k] = j.get("curve") or j.get("rows")
    mt = os.path.join(d, "metrics.txt")
    if os.path.exists(mt):
        tot = {}
        for line in open(mt, errors="replace"):
            m = re.match(r"^(vllm:[a-z_]+?)(?:_total)?(?:\{[^}]*\})?\s+([0-9.eE+-]+)$", line.strip())
            if m and not line.startswith("#"):
                tot[m.group(1)] = tot.get(m.group(1), 0) + float(m.group(2))
        pos = [float(v) for k, v in re.findall(r'spec_decode_num_accepted_tokens_per_pos_total\{[^}]*position="(\d+)"[^}]*\}\s+([0-9.eE+-]+)', open(mt, errors="replace").read())]
        sd = {k.split("spec_decode_")[1]: v for k, v in tot.items() if "spec_decode" in k}
        if sd.get("num_draft_tokens"):
            info["spec"] = {"drafts": sd.get("num_drafts"), "draft_tokens": sd.get("num_draft_tokens"), "accepted": sd.get("num_accepted_tokens"),
                            "acceptance": round(sd["num_accepted_tokens"] / sd["num_draft_tokens"], 4),
                            "mean_accepted_per_draft": round(sd["num_accepted_tokens"] / max(sd.get("num_drafts") or 1, 1), 3), "per_pos": pos}
        q, h = tot.get("vllm:prefix_cache_queries"), tot.get("vllm:prefix_cache_hits")
        if q:
            info["prefix_hit_rate"] = round(h / q, 4)
    cp = os.path.join(d, "correctness.json")
    if os.path.exists(cp):
        import hashlib
        rows = json.load(open(cp)).get("rows", [])
        info["c_rows"] = [[r["id"], int(bool(r["correct"])), r.get("out_tokens"), r.get("latency_s"),
                           hashlib.md5((r.get("reply") or "").encode()).hexdigest()[:10], r["topic"]] for r in rows]
    return info


runs = {}
for d in sorted(glob.glob(os.path.join(R, "*_*_*")), key=job):
    if os.path.basename(d).startswith(("qlora", "serve", "lb", "trt-engine")):
        continue
    lab = label_of(d)
    if not lab:
        continue
    e = runs.setdefault(lab, {"label": lab, "jobs": []})
    e["jobs"].append(job(d))
    info = run_info(d)
    for f, k in (("correctness.json", "correctness"), ("quality.json", "quality"), ("quality_guard.json", "quality_guard")):
        p = os.path.join(d, f)
        if os.path.exists(p):
            e[k] = json.load(open(p))["summary"]
            e[k + "_job"] = job(d)
    for f, k in (("determinism.json", "determinism"), ("structured.json", "structured")):
        if os.path.exists(os.path.join(d, f)):
            e[k] = json.load(open(os.path.join(d, f)))
    sg = os.path.join(d, "spec_grid.json")
    if os.path.exists(sg):
        e["spec_grid"] = json.load(open(sg))["cells"]
    # keep the newest speed numbers; newest failure only if nothing ever served
    for k in ("decode_tok_s", "ttft_long", "weights_gib", "c4_total_p95", "startup_s", "sample", "prof_code", "capacity", "longctx", "spec", "prefix_hit_rate", "c_rows"):
        if info.get(k) is not None:
            e[k] = info[k]
    if "decode_tok_s" in info:
        e["served"] = True
        e.pop("fail", None)
    elif "fail" in info and not e.get("served"):
        e["fail"], e["fail_job"] = info["fail"], info["job"]

soak = []
sf = os.path.join(R, "vllm-ngc_qwen3.5-4b_773", "soak.csv")
if os.path.exists(sf):
    W = {}
    for r in csv.DictReader(open(sf)):
        W.setdefault(r["engine"], []).append(r)
    for i, (w, rs) in enumerate(sorted(W.items())):
        ok = [r for r in rs if not r["error"]]
        soak.append({"minute": 5 * (i + 1), "n": len(rs), "err": len(rs) - len(ok),
                     "ttft95": round(p95([float(r["ttft_s"]) for r in ok]), 2),
                     "total95": round(p95([float(r["total_s"]) for r in ok]), 2)})

qlora = []
for d in sorted(glob.glob(os.path.join(R, "qlora_qwen3.5-4b_4bit_*")), key=job):
    p = os.path.join(d, "qlora_result.json")
    if not os.path.exists(p):
        # training finished but the post-training self-check crashed (v4: bitsandbytes segfault): read the job log
        lg = glob.glob(os.path.join(T, "logs", "qlora*-%d.out" % job(d)))
        if not lg or not os.path.exists(os.path.join(d, "adapter", "adapter_model.safetensors")):
            continue
        txt = open(lg[0], errors="replace").read()
        ep = [(float(a), float(b)) for a, b in re.findall(r"epoch \d+ mean train loss ([\d.]+) \| held-out loss ([\d.]+)", txt)]
        ask = re.search(r"before training: (\d+)/(\d+) held-out answers ask", txt)
        tr = re.findall(r"\[\s*([\d.]+)s\] epoch", txt)
        if ep:
            vl = [v for _, v in ep]; be = vl.index(min(vl)) + 1
            qlora.append({"job": job(d), "epochs": len(ep), "best_epoch": be, "eval_n": int(ask.group(2)) if ask else None,
                          "loss_before": None, "loss_after": min(vl), "heldout_losses": vl, "asks_before": int(ask.group(1)) if ask else None, "asks_after": None,
                          "safety_before": None, "safety_after": None, "train_s": float(tr[-1]) - 130 if tr else None, "peak_gib": None,
                          "note": "self-check after training crashed (bitsandbytes segfault); adapter saved from the best epoch"})
        continue
    q = json.load(open(p))
    l = q["log"]
    qlora.append({"job": job(d), "epochs": l.get("epochs"), "best_epoch": l.get("best_epoch"), "eval_n": len(q.get("before", [])),
                  "loss_before": l.get("heldout_loss_before"), "loss_after": l.get("heldout_loss_after_reload"),
                  "asks_before": l.get("asks_question_before"), "asks_after": l.get("asks_question_after"),
                  "safety_before": l.get("safety_says_power_off_before"), "safety_after": l.get("safety_says_power_off_after"),
                  "train_s": l.get("train_s"), "peak_gib": l.get("train_peak_gpu_gib"), "data": l.get("data") or l.get("data_path")})

chaos = None
for d in sorted(glob.glob(os.path.join(R, "serve_*")), key=job, reverse=True):
    cf, hl = os.path.join(d, "chaos.csv"), os.path.join(d, "heal.log")
    if os.path.exists(cf) and os.path.exists(hl) and "healthy again" in open(hl).read():
        rows = list(csv.DictReader(open(cf)))
        ev = [l.strip() for l in open(hl) if re.match(r"\d\d:\d\d:\d\d (chaos|heal)", l)]
        t0 = None; evs = []
        for l in ev:
            hh, mm, ss = map(int, l[:8].split(":")); sec = hh * 3600 + mm * 60 + ss
            if t0 is None and "SIGKILL" in l:
                kill_at = int(re.search(r"t\+(\d+)s", l).group(1)); t0 = sec - kill_at
            if t0 is not None:
                evs.append({"t": sec - t0, "what": l[9:]})
        bins = {}
        for r in rows:
            b = int(float(r["t_start"]) // 20) * 20
            k = "failed" if r["error"] else (r["backend"] or "?")
            bins.setdefault(b, {}).setdefault(k, 0); bins[b][k] += 1
        chaos = {"job": job(d), "requests": len(rows), "failed": sum(1 for r in rows if r["error"]),
                 "bins": [dict(t=b, **v) for b, v in sorted(bins.items())], "events": evs,
                 "nodes": sorted({r["backend"] for r in rows if r["backend"]})}
        break

arch = json.load(open(os.path.join(T, "model_arch.json"))) if os.path.exists(os.path.join(T, "model_arch.json")) else {}
# NVFP4 PTQ / quantization-aware distillation (qat.sbatch): newest successful run of each
qat = {}
for f in sorted(glob.glob(os.path.join(R, "qat_*", "*", "qat_result.json")), key=lambda f: job(os.path.dirname(os.path.dirname(f)))):
    d = json.load(open(f))
    if d.get("ok"):
        qat[os.path.basename(os.path.dirname(f))] = {k: d.get(k) for k in ("method", "steps", "lr", "quantized_linears", "held_kl_ptq", "held_kl_qad",
                                                                       "train_curve", "peak_mem_gib", "checkpoint_gib", "total_s", "modelopt")}
# prefix-cache-aware routing A/B (serve_pool.sbatch PREFIXBENCH=1): newest run
pr = sorted(glob.glob(os.path.join(R, "serve_*", "prefix_route.json")), key=lambda f: job(os.path.dirname(f)))
prefix_route = dict(json.load(open(pr[-1])), job=job(os.path.dirname(pr[-1]))) if pr else None
ee = sorted(glob.glob(os.path.join(R, "serve_*", "e2e.json")), key=lambda f: job(os.path.dirname(f)))
e2e = dict(json.load(open(ee[-1])), job=job(os.path.dirname(ee[-1]))) if ee else None
json.dump({"runs": runs, "soak": soak, "qlora": qlora, "arch": arch, "chaos": chaos, "qat": qat, "prefix_route": prefix_route, "e2e": e2e}, open(OUT, "w"))
print("labels:", ", ".join("%s%s" % (k, "" if "correctness" in v else " (no correctness)") for k, v in sorted(runs.items())))
print("soak windows:", len(soak), "| qlora rounds:", [q["job"] for q in qlora])
