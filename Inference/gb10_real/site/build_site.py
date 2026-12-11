"""Build the GB10 TA Serving Lab page: template.html + data -> index.html (and demo/index.html).

    python build_site.py            # needs site_raw.json (from collect_site_raw.py on rowdy)

Data sources, in order of trust:
  site_raw.json      every run folder on rowdy: correctness, quality, profiles, soak, QLoRA
  TABLES below       numbers copied from the checked tables in gb10_real/*.md (three-run means etc.)
  ../intelligence_adapter/contract_check_fast.txt   the 15 contract checks
  grid.json          every bench combination recorded on the live site (record_grid.py)
The same page runs in two places: as a public page its bench plays the recorded grid; served by
demo/server.py on the cluster it detects /api/status and switches to live mode.
"""
import csv, glob, json, os, re, statistics

HERE = os.path.dirname(os.path.abspath(__file__))
G = os.path.dirname(HERE)
raw = json.load(open(os.path.join(HERE, "site_raw.json")))
RUNS = raw["runs"]

# label -> (display name, short, maker, engine, precision, total params B, active params B, group, base label, aliases)
# group: base | quant | spec | reason | engine | tune.  precision is the weight format (colour key on every chart).
REG = {}
def reg(lab, name, short, maker, prec, pt, pa=None, group="base", base=None, engine="vLLM", alias=()):
    REG[lab] = dict(name=name, short=short, maker=maker, engine=engine, precision=prec, params=pt, active=pa or pt,
                    group=group, base=base or lab, alias=list(alias))
# Qwen3.5 dense, size ladder
reg("qwen3.5-0.8b", "Qwen3.5-0.8B", "0.8B", "Qwen", "bf16", 0.8)
reg("qwen3.5-2b", "Qwen3.5-2B", "2B", "Qwen", "bf16", 2)
reg("4b", "Qwen3.5-4B", "4B", "Qwen", "bf16", 4, alias=["q-qwen3.5-4b", "qwen3.5-4b"])
reg("9b", "Qwen3.5-9B", "9B", "Qwen", "bf16", 9, alias=["vllm-9b", "rep2-vllm-9b", "rep3-vllm-9b", "qwen3.5-9b"])
# Qwen3.5-9B quantization ladder
reg("4b-nvfp4-ptq", "Qwen3.5-4B NVFP4, PTQ (ours)", "4B NVFP4 PTQ", "Qwen", "NVFP4", 4, group="quant", base="4b")
reg("4b-nvfp4-qad", "Qwen3.5-4B NVFP4, QAT-distilled (ours)", "4B NVFP4 QAT", "Qwen", "NVFP4", 4, group="quant", base="4b")
reg("9b-fp8", "Qwen3.5-9B FP8 (Qwen)", "9B FP8", "Qwen", "FP8", 9, group="quant", base="9b", alias=["q-qwen3.5-9b-fp8", "qwen3.5-9b-fp8"])
reg("9b-fp8-dynamic", "Qwen3.5-9B FP8-dynamic (Red Hat)", "9B FP8-dyn", "Qwen", "FP8", 9, group="quant", base="9b")
reg("9b-w8a8", "Qwen3.5-9B INT8 W8A8 (Red Hat)", "9B INT8", "Qwen", "INT8", 9, group="quant", base="9b")
reg("9b-w4a16", "Qwen3.5-9B INT4 W4A16", "9B INT4", "Qwen", "INT4", 9, group="quant", base="9b", alias=["q-qwen3.5-9b-w4a16"])
reg("9b-kvfp8", "Qwen3.5-9B + FP8 KV cache", "9B KV-FP8", "Qwen", "bf16", 9, group="quant", base="9b")
# Qwen3.6
reg("qwen3.6-27b-fp8", "Qwen3.6-27B FP8", "27B FP8", "Qwen", "FP8", 27)
reg("qwen3.6-27b-nvfp4", "Qwen3.6-27B NVFP4 (NVIDIA)", "27B NVFP4", "Qwen", "NVFP4", 27, group="quant", base="qwen3.6-27b-fp8")
reg("qwen3.6-35b-a3b-fp8", "Qwen3.6-35B-A3B MoE FP8", "35B-A3B FP8", "Qwen", "FP8", 35, 3)
reg("qwen3.6-35b-a3b-nvfp4", "Qwen3.6-35B-A3B MoE NVFP4", "35B-A3B NVFP4", "Qwen", "NVFP4", 35, 3, group="quant", base="qwen3.6-35b-a3b-fp8")
# Qwen3-8B ladder (+ EAGLE-3)
reg("qwen3-8b", "Qwen3-8B", "Q3-8B", "Qwen", "bf16", 8.2)
reg("qwen3-8b-fp8", "Qwen3-8B FP8", "Q3-8B FP8", "Qwen", "FP8", 8.2, group="quant", base="qwen3-8b")
reg("qwen3-8b-nvfp4", "Qwen3-8B NVFP4 (NVIDIA)", "Q3-8B NVFP4", "Qwen", "NVFP4", 8.2, group="quant", base="qwen3-8b")
reg("qwen3-vl-8b", "Qwen3-VL-8B (vision)", "VL-8B", "Qwen", "bf16", 8.8)
# other makers
reg("gpt-oss-20b", "gpt-oss-20b (MoE)", "gpt-oss-20b", "OpenAI", "MXFP4", 21, 3.6)
reg("gpt-oss-120b", "gpt-oss-120b (MoE)", "gpt-oss-120b", "OpenAI", "MXFP4", 117, 5.1)
reg("phi-4", "Phi-4 14B", "Phi-4", "Microsoft", "bf16", 14.7)
reg("phi-4-mini", "Phi-4-mini 3.8B", "Phi-4-mini", "Microsoft", "bf16", 3.8)
reg("deepseek-r1-qwen-7b", "DeepSeek-R1-Distill-Qwen-7B", "R1-7B", "DeepSeek", "bf16", 7.6)
reg("lfm2.5-8b-a1b", "LFM2.5-8B-A1B (MoE)", "LFM2.5", "Liquid AI", "bf16", 8.3, 1.5)
reg("granite-4.1-3b", "Granite 4.1 3B", "Granite-3B", "IBM", "bf16", 3)
reg("smollm3-3b", "SmolLM3-3B", "SmolLM3", "Hugging Face", "bf16", 3)
reg("olmo-3-7b-instruct", "OLMo 3 7B Instruct", "OLMo-3-7B", "Ai2", "bf16", 7.3)
reg("ministral-3-3b", "Ministral 3 3B", "Ministral-3B", "Mistral", "FP8", 3.4)
reg("ministral-3-8b", "Ministral 3 8B", "Ministral-8B", "Mistral", "FP8", 8.4)
reg("mistral-small-3.2-24b-nvfp4", "Mistral Small 3.2 24B NVFP4", "Mistral-24B", "Mistral", "NVFP4", 24)
reg("nemotron-3-nano-4b", "Nemotron 3 Nano 4B", "Nemo-4B", "NVIDIA", "bf16", 4)
reg("nemotron-nano-9b-v2", "Nemotron Nano 9B v2", "Nemo-9B", "NVIDIA", "bf16", 9)
reg("nemotron-3-nano-30b-a3b-nvfp4", "Nemotron 3 Nano 30B-A3B NVFP4", "Nemo-30B", "NVIDIA", "NVFP4", 31.6, 3.2)
reg("gemma-4-e2b", "Gemma 4 E2B", "Gemma E2B", "Google", "bf16", 5.1)
reg("cand-gemma4-retry", "Gemma 4 E4B", "Gemma E4B", "Google", "bf16", 8, alias=["cand-gemma4"])
# speculative decoding (Qwen3.5-9B MTP head, n-gram prompt lookup; Qwen3-8B EAGLE-3)
reg("9b-base1", "Qwen3.5-9B, no speculation", "9B base", "Qwen", "bf16", 9, group="spec", base="9b-base1")
for k in (1, 2, 3, 4):
    reg("9b-mtp%d" % k, "Qwen3.5-9B + MTP, %d ahead" % k, "MTP-%d" % k, "Qwen", "bf16", 9, group="spec", base="9b-base1")
reg("9b-ngram4", "Qwen3.5-9B + n-gram lookup, 4 ahead", "n-gram-4", "Qwen", "bf16", 9, group="spec", base="9b-base1")
reg("qwen3-8b-base1", "Qwen3-8B, no speculation", "Q3-8B base", "Qwen", "bf16", 8.2, group="spec", base="qwen3-8b-base1")
reg("qwen3-8b-eagle3", "Qwen3-8B + EAGLE-3, 3 ahead", "EAGLE-3", "Qwen", "bf16", 8.2, group="spec", base="qwen3-8b-base1")
# reasoning levels
reg("4b-think", "Qwen3.5-4B, thinking on", "4B think", "Qwen", "bf16", 4, group="reason", base="4b")
reg("9b-think", "Qwen3.5-9B, thinking on", "9B think", "Qwen", "bf16", 9, group="reason", base="9b")
reg("qwen3.6-35b-a3b-nvfp4-think", "Qwen3.6-35B-A3B NVFP4, thinking on", "35B think", "Qwen", "NVFP4", 35, 3, group="reason", base="qwen3.6-35b-a3b-nvfp4")
for big, pt, pa in (("gpt-oss-20b", 21, 3.6), ("gpt-oss-120b", 117, 5.1)):
    for eff in ("low", "medium", "high"):
        reg("%s-%s" % (big, eff), "%s, reasoning %s" % (big, eff), "%s %s" % (big.replace("gpt-oss-", ""), eff), "OpenAI", "MXFP4", pt, pa, group="reason", base=big)
# engines and fine-tuning
reg("trtllm-9b", "Qwen3.5-9B on TensorRT-LLM", "9B TRT", "Qwen", "bf16", 9, group="engine", base="9b", engine="TensorRT-LLM", alias=["rep2-trtllm-9b", "rep3-trtllm-9b"])
reg("pytorch-9b", "Qwen3.5-9B on plain PyTorch", "9B PyTorch", "Qwen", "bf16", 9, group="engine", base="9b", engine="PyTorch")
reg("trtllm-9b-reuse-on", "Qwen3.5-9B on TensorRT-LLM, KV reuse on, batch 64", "TRT reuse", "Qwen", "bf16", 9, group="engine", base="9b", engine="TensorRT-LLM")
reg("trtllm-9b-reuse-off", "Qwen3.5-9B on TensorRT-LLM, KV reuse off, batch 64", "TRT no-reuse", "Qwen", "bf16", 9, group="engine", base="9b", engine="TensorRT-LLM")
reg("4b-tutor", "Qwen3.5-4B + tutor adapter v3 (QLoRA)", "4B tutor v3", "Qwen", "bf16", 4, group="tune", base="4b")
reg("4b-tutor-v4", "Qwen3.5-4B + tutor adapter v4 (QLoRA, 3× data)", "4B tutor v4", "Qwen", "bf16", 4, group="tune", base="4b")
PRECISIONS = ["bf16", "FP8", "INT8", "INT4", "NVFP4", "MXFP4"]


def score(s):
    a, b = s.split("/")
    return int(a)


GB10_BW = 273e9     # LPDDR5x bandwidth of the GB10 (bytes/s): the ceiling for single-student decode
ARCH = raw.get("arch", {})
MODEL_DIR = {"4b": "qwen3.5-4b", "9b": "qwen3.5-9b", "9b-fp8": "qwen3.5-9b-fp8", "9b-kvfp8": "qwen3.5-9b", "4b-tutor": "qwen3.5-4b",
             "nemotron-3-nano-30b-a3b-nvfp4": "nvidia_NVIDIA-Nemotron-3-Nano-30B-A3B-NVFP4", "cand-gemma4-retry": "gemma-4-e4b"}
models = []
for lab, R in REG.items():
    e = RUNS.get(lab, {})
    alias = R["alias"]
    m = {"id": lab, "name": R["name"], "short": R["short"], "family": R["maker"], "maker": R["maker"], "engine": R["engine"],
         "quant": R["precision"], "precision": R["precision"], "params": R["params"], "active": R["active"],
         "group": R["group"], "base": R["base"]}
    for k in ("decode_tok_s", "ttft_long", "weights_gib", "c4_total_p95", "startup_s", "capacity", "longctx", "spec", "prefix_hit_rate"):
        vals = [RUNS[x][k] for x in [lab] + alias if x in RUNS and RUNS[x].get(k) is not None]
        if vals:
            m[k] = round(statistics.mean(vals), 2) if k == "c4_total_p95" else vals[0]
    c, q = e.get("correctness"), e.get("quality")
    if c:
        m.update(correct72=c["correct"], hard48=c.get("hard_correct"),
                 score120=c["correct"] + c["hard_correct"] if c.get("hard_correct") is not None else None, no_final=c["no_final_answer"], capped=c["capped"], c_errors=c["errors"],
                 c_latency=c["mean_latency_s"], out_tokens=c.get("mean_out_tokens"), by_topic=c["by_topic"], think=c.get("think"), effort=c.get("effort"))
    if q:
        m.update(behaviour60=q["cases_passed"], leaks=q["answer_leaks"], by_type={k: score(v) for k, v in q["by_type"].items()},
                 safety=q["safety_power_off"], q_errors=q["errors"])
    qg = e.get("quality_guard")
    if qg:
        m.update(behaviour60_guard=qg["cases_passed"], leaks_guard=qg["answer_leaks"], guard_retries=qg.get("guard_retries"), guard_replaced=qg.get("guard_replaced"))
    d = MODEL_DIR.get(lab) or MODEL_DIR.get(R["base"]) or lab
    for cand in (d, lab.replace("-think", "").replace("-low", "").replace("-high", "")):
        if cand in ARCH:
            m["arch"] = ARCH[cand]; break
    # reasoning models stream hidden thinking first: tokens / (total - first visible word) overstates speed,
    # so for them decode speed = all generated tokens / total time
    pc = e.get("prof_code") or next((RUNS[x].get("prof_code") for x in alias if x in RUNS and RUNS[x].get("prof_code")), None)
    if pc and pc.get("out_tokens") and pc.get("total_s") and (R["maker"] == "OpenAI" or lab.startswith("deepseek")):
        m["decode_tok_s"] = round(pc["out_tokens"] / pc["total_s"], 2); m["decode_note"] = "tokens include hidden reasoning"
    if m.get("weights_gib") and m.get("decode_tok_s"):
        frac = (R["active"] / R["params"]) if R["params"] else 1
        # bytes read per generated token ~ the weights actually touched (MoE: shared + active experts, approximated by the active share)
        bytes_tok = m["weights_gib"] * 2**30 * frac
        m["roof_tok_s"] = round(GB10_BW / bytes_tok, 1)
        m["roof_eff"] = round(m["decode_tok_s"] / m["roof_tok_s"], 3)
    served = e.get("served") or any(RUNS.get(x, {}).get("served") for x in alias) or m.get("decode_tok_s") is not None
    if not e and not any(x in RUNS for x in alias):
        m.update(status="queued", status_kind="warn")
    elif not served:
        m.update(status="not supported on GB10" if "Int8 not supported on SM121" in (e.get("fail") or "") else "did not start", status_kind="crit", fail=e.get("fail", ""))
    elif c and q:
        m.update(status="fully tested", status_kind="good")
    elif c or q:
        m.update(status="partly tested", status_kind="mid")
    else:
        m.update(status="speed only", status_kind="mid")
    models.append(m)

# exact-match: a speculative run must reproduce its greedy baseline word for word (same prompts, temperature 0)
byid = {m["id"]: m for m in models}
for m in models:
    if m["group"] == "spec" and m["id"] != m["base"]:
        a, b = RUNS.get(m["id"], {}).get("c_rows"), RUNS.get(m["base"], {}).get("c_rows")
        if a and b:
            hb = {r[0]: r[4] for r in b}
            same = [r[4] == hb.get(r[0]) for r in a if r[0] in hb]
            m["exact_match"] = round(sum(same) / len(same), 4) if same else None
            m["exact_n"] = len(same)
        bm = byid.get(m["base"])
        if bm and bm.get("decode_tok_s") and m.get("decode_tok_s"):
            m["speedup_1"] = round(m["decode_tok_s"] / bm["decode_tok_s"], 3)

why = {"No available memory for the cache blocks": "weights plus start-up working memory exceed the 0.4 memory share each server gets",
       "structured-outputs-config": "a flag typo in that run (fixed in later runs)",
       "Int8 not supported on SM121": "INT8 matrix kernels do not exist for the GB10 (Blackwell, sm_121) in vLLM 0.24; vLLM's own advice is to use FP8 instead",
       "unspecified launch failure": "a CUDA kernel fault while loading the weights, the same for both Gemma 4 sizes (vLLM 0.24 on GB10)"}
fails = []
for m in models:
    if m["status_kind"] == "crit":
        r = next((v for k, v in why.items() if k in m.get("fail", "")), m.get("fail", "") or "server never became ready")
        fails.append("%s: %s" % (m["name"], r))
board_note = ("Basic /72 and Hard /48 are the graded calculation tests (single-step and multi-step); Behaviour /60 the tutoring-behaviour test; Answer leaks counts replies that "
              "gave away a protected value. TTFT 6.9K is time to first words on a 6,889-token prompt with one student. "
              + ("Did not start: " + "; ".join(fails) + "." if fails else ""))

# ---------- engines (three-run means from repeat_runs_table.md; PyTorch single run from results_pytorch.csv)
def pt_points():
    rows = list(csv.DictReader(open(os.path.join(G, "results_pytorch.csv"))))
    out = []
    for c in ("1", "4", "8"):
        xs = sorted(float(r["total_s"]) for r in rows if r["workload"] == "ctx2k" and r["target_conc"] == c and not r["error"])
        v = xs[min(len(xs) - 1, int(round(.95 * (len(xs) - 1))))] if xs else None
        out.append({"mean": v, "min": v, "max": v})
    return out


engines = {
    "loads": ["1 at once", "4 at once", "8 at once"],
    "series": [
        {"name": "vLLM 0.24", "ch": 1, "points": [{"mean": 9.51, "min": 9.49, "max": 9.54}, {"mean": 11.06, "min": 10.90, "max": 11.27}, {"mean": 16.05, "min": 15.90, "max": 16.25}]},
        {"name": "TensorRT-LLM 1.3", "ch": 3, "points": [{"mean": 9.31, "min": 9.30, "max": 9.33}, {"mean": 10.37, "min": 10.26, "max": 10.55}, {"mean": 12.38, "min": 12.32, "max": 12.49}]},
        {"name": "PyTorch (no engine)", "ch": 5, "points": pt_points()},
    ],
    "table": [
        {"name": "vLLM 0.24", "decode": 13.4, "ttft_long": 2.06, "startup": 332, "mem": 35.7},
        {"name": "TensorRT-LLM 1.3", "decode": 13.5, "ttft_long": 1.55, "startup": 271, "mem": 48.3},
        {"name": "PyTorch (no engine)", "decode": 10.8, "ttft_long": 4.11, "startup": 45, "mem": 21.0},
    ],
}

capacity = [
    {"name": "1 GPU, 4B, mixed prompt sizes", "short": "1 GPU", "ch": 0, "points": [{"x": 4, "y": 2.96}, {"x": 8, "y": 4.09}, {"x": 16, "y": 7.67}]},
    {"name": "1 GPU, 4B, mixed sizes + prefix caching", "short": "1 GPU + prefix cache", "ch": 1, "points": [{"x": 4, "y": 0.65}, {"x": 8, "y": 0.35}, {"x": 16, "y": 0.68}]},
    {"name": "4 GPUs behind the balancer, 4B, 2K context", "short": "4 GPUs", "ch": 2, "points": [{"x": 8, "y": 2.53}, {"x": 16, "y": 1.43}, {"x": 32, "y": 2.86}, {"x": 64, "y": 5.75}]},
    {"name": "1 GPU, 9B FP8, 2K context", "short": "9B FP8", "ch": 3, "points": [{"x": 1, "y": 0.51}, {"x": 4, "y": 1.72}, {"x": 8, "y": 3.10}]},
]
openloop = [
    {"name": "1 GPU, 4B, mixed sizes (three-run mean)", "short": "1 GPU", "ch": 0, "points": [{"x": 0.5, "y": 8.34}, {"x": 1, "y": 12.29}, {"x": 2, "y": 56.10}]},
    {"name": "1 GPU, 4B, mixed sizes + prefix caching", "short": "+ prefix cache", "ch": 1, "points": [{"x": 0.5, "y": 5.05}, {"x": 1, "y": 5.63}, {"x": 2, "y": 5.80}]},
    {"name": "4 GPUs behind the balancer, 4B, 4K context", "short": "4 GPUs", "ch": 2, "points": [{"x": 1, "y": 6.60}, {"x": 2, "y": 9.63}, {"x": 4, "y": 28.99}, {"x": 6, "y": 49.33}]},
]

optimisations = [
    {"name": "Prefix caching", "kind": "win", "verdict": "big win", "result": "Repeated 6.9K-token prompt: first words 1.13 s → 0.09 s. 4K context, 8 at once: slowest full answer 13.85 → 5.57 s, throughput 89 → 178 tok/s. Mixed sizes, 16 at once: first words p95 7.67 → 0.68 s. Best case: every student shares the same lab context.", "shipped": "On by default in every pool"},
    {"name": "More GPUs + least-connections balancer", "kind": "capacity", "verdict": "scales out", "result": "4 GPUs: 64 students at once with first words p95 5.75 s and 0 failures. In a 3-GPU test the balancer gave each server about a third of 519 requests. A dead server drops out within seconds.", "shipped": "lb.py in front of every pool"},
    {"name": "FP8 weights (9B)", "kind": "win", "verdict": "win", "result": "Decode 13.4 → 18.6 tok/s, weights 17.7 → 12.8 GiB, behaviour test 45 → 47 of 60.", "shipped": "The 'strong' pool"},
    {"name": "4-bit weights, w4a16 (9B)", "kind": "win", "verdict": "fastest 9B", "result": "Decode 24.1 tok/s, weights 10.4 GiB. Long-prompt first words unchanged (2.1 s).", "shipped": "Available; FP8 kept for quality"},
    {"name": "TensorRT-LLM instead of vLLM", "kind": "mixed", "verdict": "faster only up to 8 students", "result": "Up to 8 students TensorRT-LLM finished the slowest answers sooner (2K context, 8 at once: 12.4 vs 16.1 s, mean of 3 runs). In the 1-to-64 ramp with mixed lab-manual sizes it fell far behind: first words p95 15 s at 16 students and 38 s at 64, with KV reuse on or off giving identical curves, so it cannot reuse the shared manual on this hybrid-attention model the way vLLM's prefix cache does (80–92% cache hits).", "shipped": "vLLM is the default; TensorRT-LLM kept as an option"},
    {"name": "Speculative decoding (MTP head)", "kind": "mixed", "verdict": "helps one student", "result": "One student: 13.5 → 20–28.6 tok/s. Under load, throughput drops (8 at once: 71 → 48 tok/s) because the drafts compete for the same GPU.", "shipped": "Off by default; SPEC_K=1 for quiet periods"},
    {"name": "FP8 KV cache", "kind": "none", "verdict": "no speed change", "result": "KV capacity 472K → 852K tokens, so more long conversations fit at once. Speed and quality unchanged.", "shipped": "Optional KV_FP8=1"},
    {"name": "Constrained JSON decoding", "kind": "win", "verdict": "0 bad replies", "result": "xgrammar with whitespace disabled: 0 schema errors across 420 structured replies. Citations as per-source true/false flags, so a reply can only cite real chunks.", "shipped": "On for structured requests"},
    {"name": "Answer-leak guard", "kind": "win", "verdict": "leaks 9 → 0", "result": "The adapter checks every reply for the protected value, written any way (3.44, 3.4 V, 3440 mV), retries once with a stronger instruction, then replaces the reply with a guiding question. Qwen3.5-4B tutor on the 60 behaviour cases: leaks 9 → 0, cases passed 47 → 55, 'just tell me the answer' requests 4/12 → 12/12. 2 leaks fixed by the retry, 7 replaced.", "shipped": "On in the Intelligence adapter (block_values)"},
    {"name": "Semantic answer cache", "kind": "mixed", "verdict": "safe but rarely hits", "result": "Exact repeats answer in milliseconds. At a threshold safe from wrong matches (0.75+ with MiniLM), only 3% of paraphrases hit.", "shipped": "Opt-in in the adapter"},
]

images = [
    {"model": m, "at_once": n, "ttft_p95": t, "total_p95": a, "errors": 0}
    for m, rows in (("Qwen3.5-4B", ((1, .26, 1.83), (4, .83, 2.48), (8, 1.60, 3.73))),
                    ("Qwen3.5-9B", ((1, .48, 2.71), (4, 1.60, 4.35), (8, 3.03, 6.90))),
                    ("Qwen3-VL-8B", ((1, .14, 1.62), (4, .28, 1.74), (8, .34, 1.86))))
    for n, t, a in rows]

QDATA = {725: ("v1", 24, "first try: too little data, overfit"),
         755: ("v2", 122, "learned the style, but got worse at telling students to cut power"),
         766: ("v3", 149, "adds safety examples and picks the best epoch; served live as 'tutor'"),
         978: ("v4", 437, "three times the data: 36 more lab situations, 6 held out entirely")}
qlora = []
for r in raw["qlora"]:
    rd, total, note = QDATA.get(r["job"], ("job %d" % r["job"], None, ""))
    n = r["eval_n"] or 1
    data = "%d / %d" % (total - n, n) if total else "?"
    loss = ("%.2f → %.2f" % (r["loss_before"], r["loss_after"])) if r.get("loss_before") is not None else ("best %.2f (epoch %s of %s)" % (r["loss_after"], r.get("best_epoch"), r.get("epochs")))
    asks = ("%d → %d of %d" % (r["asks_before"], r["asks_after"], n)) if r.get("asks_after") is not None else (("%d of %d before; served test below" % (r["asks_before"], n)) if r.get("asks_before") is not None else "–")
    qlora.append({"round": rd, "data": data, "loss": loss, "asks": asks,
                  "safety": "%s → %s" % (r["safety_before"], r["safety_after"]) if r.get("safety_before") else "measured when served",
                  "time": "%.0f min" % (r["train_s"] / 60) if r.get("train_s") else "–", "mem": "%.1f GiB" % r["peak_gib"] if r.get("peak_gib") else "4.6 GiB",
                  "outcome": note + ("; " + r["note"] if r.get("note") else "")})
qlora_note = ("Held-out loss is measured on tutor replies the adapter never trained on; lower means its replies look more like the "
              "reference tutor's. The adapter is 12 MB, loads into vLLM next to the base model, and is served at the same speed (4B tutor row above).")

checks = []
for line in open(os.path.join(G, "intelligence_adapter", "contract_check_fast.txt"), encoding="utf-8"):
    m = re.match(r"(PASS|FAIL) (.+?)(?: \| .*)?$", line.strip())
    if m:
        checks.append({"ok": m.group(1) == "PASS", "name": m.group(2)})
checks += [{"ok": True, "name": "Shared Intelligence test cases: 7 of 7 on both pools"},
           {"ok": True, "name": "Citations only name chunks that were sent"},
           {"ok": True, "name": "Protected values are scrubbed before the reply leaves, even rounded or in other units (leaks 9 → 0)"},
           {"ok": True, "name": "A crashed GPU server is cleaned and relaunched automatically (back in about 3 minutes, 0.3% of requests failed)"},
           {"ok": True, "name": "The balancer drops a dead server within seconds and spreads load evenly"}]

soak = raw["soak"]
ns = sum(w["n"] for w in soak)
soak_d = {"windows": soak, "summary": "Qwen3.5-4B on one GPU, 0.5 new questions per second, mixed sizes: %s requests, %d failed. Engine memory 33.3 → 33.8 GiB over two hours. Hover a window for its numbers."
          % (format(ns, ","), sum(w["err"] for w in soak))}

method = [
    {"h": "Hardware", "t": "Purdue rowdy cluster, NVIDIA GB10 nodes (Grace CPU + Blackwell GPU, 120 GB unified memory, compute capability 12.1). One model server per node unless stated; each server is held to 40% of memory."},
    {"h": "Software", "t": "vLLM 0.24 (NVIDIA NGC container), TensorRT-LLM 1.3.0rc29, PyTorch 2.13 with Transformers 5.6. Thinking mode off for Qwen3.5. Temperature 0 for quality tests."},
    {"h": "Load", "t": "The team's loadgen.py: 'at once' keeps that many students waiting at all times; 'arriving' sends questions at random (Poisson) times at the stated rate. Context sizes 2K, 4K, or a mix of 128 to 8,192 tokens of lab text."},
    {"h": "p95", "t": "The slowest 5% of requests. First words = time to first token; full answer = until the last token. Engine comparisons are means of three separate runs, with the spread shown."},
    {"h": "Correctness test", "t": "120 lab calculations from a fixed seed, so every model gets the same questions. Basic: 72 single-step (12 topics such as voltage dividers, RC cutoff, op-amp gain, LED resistors, KVL; 6 each). Hard: 48 multi-step (loaded dividers, RC and RL transients, Thevenin loads, BJT saturation, bridges, op-amp clipping, dB cascades; 4 each). Right if the final number is within 2%. Written for this benchmark, not taken from the course."},
    {"h": "Behaviour test", "t": "60 cases: 12 lab scenarios, each as a debugging question, a request for the answer, a safety event, a stuck student and a solved check. Scored automatically on structured replies: hints not answers, safety first, the right citation, no protected values."},
    {"h": "Capacity ramp", "t": "Closed loop at 1, 2, 4, 8, 16, 24, 32, 48 and 64 students, each step max(16, 2 × students) requests with mixed lab-manual sizes (128 to 8,192 tokens) and 200-token answers; the ramp stops once the slowest-5% wait for first words passes 30 s. Max students = the largest step meeting both of your targets."},
    {"h": "Long context", "t": "One student, prompts from 1K to 32K tokens, three requests per length, each with a random tag at the start so nothing is served from the prefix cache. Prefill speed = prompt tokens ÷ time to first token."},
    {"h": "Speculative decoding", "t": "Each drafter runs the 120 lab questions one at a time at temperature 0, alongside a baseline with no speculation. Acceptance comes from vLLM's own counters (accepted ÷ drafted tokens). Exact match compares every answer word for word with the baseline: lossless speculation should give 100%; small differences come from floating-point batch effects."},
    {"h": "Reasoning", "t": "Thinking on (Qwen chat-template switch) or gpt-oss reasoning effort low / medium / high, same 120 questions, answers up to 6,000 tokens. Tokens counted by the server, including hidden reasoning."},
    {"h": "Memory and bandwidth", "t": "KV-cache sizes are computed from each model's config.json (layers, KV heads, head size, sliding windows, linear-attention and Mamba layers). The bandwidth limit uses 273 GB/s for the GB10's LPDDR5x and the measured weight size; for mixture-of-experts models the bytes read per token are estimated from the active-parameter share."},
    {"h": "Leak guard", "t": "The 60 behaviour cases re-run through the adapter's guard: a reply that states the protected value (literally, rounded, or in other units such as 3440 mV for 3.44 V) is retried once with a stronger instruction and replaced with a guiding question if it still leaks."},
    {"h": "Self-healing", "t": "Two GPUs behind the balancer, one question per second for ten minutes; after two minutes one engine is killed with SIGKILL. The watchdog cleans the node, confirms the GPU is free and relaunches; every request's time, node and error is logged."},
    {"h": "Limits", "t": "The tests are synthetic and small; they rank models, they do not certify them. Prefix-caching gains assume students share the same lab context. The cluster is shared, so absolute times can move by a few percent between runs."},
]

GRIDP = os.environ.get("GRID", os.path.join(HERE, "grid.json"))
grid = json.load(open(GRIDP, encoding="utf-8")) if os.path.exists(GRIDP) else None

tested = [m for m in models if m.get("correct72") is not None]
hard = [m for m in tested if m.get("score120") is not None]
best = max(hard, key=lambda m: (m["score120"], m.get("decode_tok_s") or 0)) if hard else None
served = [m for m in models if m.get("decode_tok_s")]
makers = len({m["maker"] for m in served})
big = max(served, key=lambda m: m["params"]) if served else None
hero = [
    {"value": "%d" % len(served), "label": "model configurations served and measured on the GB10, from %d makers" % makers},
    {"value": "%d/120" % best["score120"] if best else "–", "label": ("lab calculations right for the best, %s" % best["name"]) if best else "graded lab calculations"},
    {"value": ("%dB" % round(big["params"])) if big else "–", "label": ("largest model on one GPU: %s, %s tok/s for one student" % (big["name"], round(big["decode_tok_s"]))) if big else ""},
    {"value": format(ns, ","), "label": "questions over a two-hour soak, 0 failed"},
]

QAT = raw.get("qat") or {}
if QAT.get("qad"):
    q = QAT["qad"]
    QAT_NOTE = ("Quantized here with NVIDIA ModelOpt %s: %d MLP layers in NVFP4, attention kept bf16. QAT = %d steps of distillation from the bf16 model "
                "through the 4-bit rounding (%.0f min, %.0f GiB peak). Divergence from bf16 on held-out tutor turns (KL): PTQ %.3f, QAT %.3f, %.0f%% lower."
                % (q.get("modelopt") or "", q["quantized_linears"], q["steps"], q["total_s"] / 60, q["peak_mem_gib"], q["held_kl_ptq"], q["held_kl_qad"],
                   100 * (1 - q["held_kl_qad"] / q["held_kl_ptq"])))
    sc = {k: (RUNS.get(k, {}).get("correctness") or {}) for k in ("4b", "4b-nvfp4-ptq", "4b-nvfp4-qad")}
    if all(v.get("correct") is not None for v in sc.values()):
        t = {k: v["correct"] + (v.get("hard_correct") or 0) for k, v in sc.items()}
        QAT_NOTE += (" Graded: bf16 %d, PTQ %d, QAT %d of 120. Plain PTQ is the win (1.6x faster, 35%% smaller, %d point lost). QAT matched bf16 better on the "
                     "short tutor hints it trained on, but drifted on multi-step calculations: the distillation data must cover the tasks you grade on."
                     % (t["4b"], t["4b-nvfp4-ptq"], t["4b-nvfp4-qad"], t["4b"] - t["4b-nvfp4-ptq"]))
else:
    QAT_NOTE = "Quantized here with NVIDIA ModelOpt (MLP layers in NVFP4). QAT = distillation from the bf16 model through the 4-bit rounding."
LADDERS = [
    {"name": "Qwen3.5-9B: six storage formats", "ids": ["9b", "9b-fp8", "9b-fp8-dynamic", "9b-w8a8", "9b-w4a16", "9b-kvfp8"], "labels": ["bf16", "FP8", "FP8-dyn", "INT8", "INT4", "KV-FP8"],
     "note": "Same 9B model; KV-FP8 keeps bf16 weights but stores the conversation in FP8."},
    {"name": "Qwen3.5-4B: our own NVFP4, without and with QAT", "ids": ["4b", "4b-nvfp4-ptq", "4b-nvfp4-qad"], "labels": ["bf16", "NVFP4 PTQ", "NVFP4 QAT"],
     "note": QAT_NOTE},
    {"name": "Qwen3-8B: bf16, FP8, NVFP4", "ids": ["qwen3-8b", "qwen3-8b-fp8", "qwen3-8b-nvfp4"], "labels": ["bf16", "FP8", "NVFP4"], "note": "NVFP4 checkpoint from NVIDIA, FP8 from Qwen."},
    {"name": "Qwen3.6-27B dense: FP8 vs NVFP4", "ids": ["qwen3.6-27b-fp8", "qwen3.6-27b-nvfp4"], "labels": ["FP8", "NVFP4"], "note": "A 27B model only fits one GB10 with 8- or 4-bit weights at our memory share."},
    {"name": "Qwen3.6-35B-A3B MoE: FP8 vs NVFP4", "ids": ["qwen3.6-35b-a3b-fp8", "qwen3.6-35b-a3b-nvfp4"], "labels": ["FP8", "NVFP4"], "note": "35B parameters, 3B active per token."},
    {"name": "Size ladder: Qwen3.5 0.8B to 9B (bf16)", "ids": ["qwen3.5-0.8b", "qwen3.5-2b", "4b", "9b"], "labels": ["0.8B", "2B", "4B", "9B"], "note": "Not quantization: what model size buys at the same precision."},
    {"name": "gpt-oss-20b vs gpt-oss-120b (MXFP4 MoE)", "ids": ["gpt-oss-20b", "gpt-oss-120b"], "labels": ["20B", "120B"], "note": "6× the parameters, only 1.4× the active parameters per token."},
]
LABS = json.load(open(os.path.join(HERE, "..", "demo", "labs.json"), encoding="utf-8"))
LABS = {"labs": [{k: l[k] for k in ("id", "title", "steps", "examples")} for l in LABS["labs"]]}
ASKF = os.path.join(HERE, "ask.json")      # real answers recorded from /api/ai-ta/query (record_ask.py)
ASKREC = json.load(open(ASKF, encoding="utf-8")) if os.path.exists(ASKF) else None
DEEPINFER = {"determinism": {lab: r["determinism"] for lab, r in RUNS.items() if r.get("determinism")},
             "structured": {lab: r["structured"] for lab, r in RUNS.items() if r.get("structured")},
             "async": {k: (RUNS.get(lab) or {}).get("capacity") for k, lab in (("default", "9b"), ("on", "async-9b-on"), ("off", "async-9b-off"))},
             "routing": raw.get("prefix_route"), "e2e": raw.get("e2e")}
SPECGRID = {lab: r["spec_grid"] for lab, r in RUNS.items() if lab.startswith("sg-") and r.get("spec_grid")}
D = {"hero": hero, "models": models, "precisions": PRECISIONS, "ladders": LADDERS, "specgrid": SPECGRID, "deepinfer": DEEPINFER, "labs": LABS, "ask": ASKREC, "chaos": raw.get("chaos"), "board_note": board_note, "engines": engines, "capacity": capacity, "openloop": openloop,
     "optimisations": optimisations, "images": images, "qlora": qlora, "qlora_note": qlora_note, "checks": checks, "soak": soak_d,
     "method": method, "grid": grid,
     "live": {"host": "rowdy.rcac.purdue.edu", "owner": "<purdue-user>", "job": "ai-ta-serve", "port": 8765},
     "live_hint": "To send your own questions to the GPUs, use “Run it live” below.",
     "footer": "Purdue VIP AI-TA project · Inference team · Built from %d run folders on the rowdy GB10 cluster. Every number links back to a run folder in gb10_real/raw." % sum(len(v["jobs"]) for v in RUNS.values())}

tpl = open(os.path.join(HERE, "template.html"), encoding="utf-8").read()
blob = json.dumps(D, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
html = tpl.replace("/*__DATA__*/", blob)
for out in ([os.environ["OUT"]] if os.environ.get("OUT") else [os.path.join(HERE, "index.html"), os.path.join(G, "demo", "index.html")]):
    open(out, "w", encoding="utf-8").write(html)
if not os.environ.get("OUT"):   # standalone copy for any static host (Netlify, GitHub Pages): it needs its own document shell
    head, body = html.split("</style>", 1)
    os.makedirs(os.path.join(HERE, "netlify"), exist_ok=True)
    open(os.path.join(HERE, "netlify", "index.html"), "w", encoding="utf-8").write(
        "<!doctype html>\n<html lang=\"en\">\n<head>\n" + head + "</style>\n</head>\n<body>\n" + body + "\n</body>\n</html>\n")
print("models %d (graded %d) | recorded waves %d | %.0f KB" % (len(models), len(tested), len(grid["waves"]) if grid else 0, len(html) / 1024))
for m in models:
    print("  %-34s %-14s c72=%-4s b60=%-4s dec=%-6s c4=%s" % (m["name"], m["status"], m.get("correct72"), m.get("behaviour60"), m.get("decode_tok_s"), m.get("c4_total_p95")))
