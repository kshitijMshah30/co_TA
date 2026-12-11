"""Charts for the co_TA Fall 2026 deck (Purdue template: white, gold, steel). Writes PNGs to site/netlify/slides/deck2/.

    python make_deck_charts.py [D.json]

Every number comes from the site's data block (build_site.py), so the deck and the website agree.
"""
import json, os, re, sys
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "netlify", "slides", "deck2")
os.makedirs(OUT, exist_ok=True)
if len(sys.argv) > 1:
    D = json.load(open(sys.argv[1]))
else:
    t = open(os.path.join(HERE, "index.html"), encoding="utf8").read()
    D = json.loads(re.search(r'<script[^>]*id="data"[^>]*>(.*?)</script>', t, re.S).group(1))
M = {m["id"]: m for m in D["models"]}

GOLD, AGED, STEEL, INK, MUTED, LIGHT, GRID = "#CFB991", "#8E6F3E", "#555960", "#1A1A1A", "#6F727B", "#C9C6C0", "#E4E4E4"
plt.rcParams.update({"font.family": "Arial", "font.size": 13, "text.color": INK, "axes.labelcolor": MUTED,
                     "xtick.color": MUTED, "ytick.color": MUTED, "axes.edgecolor": LIGHT, "axes.linewidth": 1})
W, H = 8.2, 4.85          # chart beside commentary; FULL for full-width charts
FULL = (12.3, 4.85)


def frame(ax, grid="y"):
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    ax.tick_params(length=0)
    if grid:
        ax.grid(axis=grid, color=GRID, linewidth=1)
        ax.set_axisbelow(True)


def save(fig, name):
    fig.savefig(os.path.join(OUT, name), dpi=220, facecolor="white", bbox_inches="tight", pad_inches=0.08)
    plt.close(fig)
    print("wrote", name)


NAMES = {"qwen3.6-35b-a3b-nvfp4": "Qwen3.6-35B-A3B NVFP4", "qwen3.6-35b-a3b-fp8": "Qwen3.6-35B-A3B FP8",
         "qwen3.6-27b-fp8": "Qwen3.6-27B FP8", "qwen3.6-27b-nvfp4": "Qwen3.6-27B NVFP4", "9b": "Qwen3.5-9B",
         "9b-fp8": "Qwen3.5-9B FP8", "gpt-oss-20b": "gpt-oss-20b", "gpt-oss-120b": "gpt-oss-120b", "phi-4": "Phi-4 14B",
         "4b": "Qwen3.5-4B", "qwen3-vl-8b": "Qwen3-VL-8B", "deepseek-r1-qwen-7b": "DeepSeek-R1-Distill 7B",
         "nemotron-3-nano-30b-a3b-nvfp4": "Nemotron-3-Nano 30B", "qwen3.5-2b": "Qwen3.5-2B", "qwen3-8b": "Qwen3-8B",
         "ministral-3-8b": "Ministral-3 8B", "mistral-small-3.2-24b-nvfp4": "Mistral-Small-3.2 24B",
         "lfm2.5-8b-a1b": "LFM2.5-8B-A1B", "olmo-3-7b-instruct": "OLMo-3 7B", "phi-4-mini": "Phi-4-mini",
         "granite-4.1-3b": "Granite-4.1 3B", "qwen3.5-0.8b": "Qwen3.5-0.8B", "nemotron-3-nano-4b": "Nemotron-3-Nano 4B",
         "smollm3-3b": "SmolLM3 3B", "ministral-3-3b": "Ministral-3 3B", "nemotron-nano-9b-v2": "Nemotron-Nano 9B v2",
         "9b-w4a16": "Qwen3.5-9B INT4", "qwen3-8b-fp8": "Qwen3-8B FP8", "qwen3-8b-nvfp4": "Qwen3-8B NVFP4"}
BEST = "qwen3.6-35b-a3b-nvfp4"
# one row per downloaded checkpoint: every base model plus the published quantized ones (not our own PTQ/QAT or config variants)
CKPT = [i for i in NAMES if M.get(i, {}).get("score120") is not None]
print("checkpoints graded:", len(CKPT), "| base models:", sum(1 for i in CKPT if M[i]["group"] == "base"))


# 1. Hero: correctness against speed for one student
fig, ax = plt.subplots(figsize=(W, H)); frame(ax, "both")
for i in CKPT:
    m = M[i]; best = i == BEST
    ax.scatter(m["decode_tok_s"], m["score120"], s=150 if best else 70, color=AGED if best else LIGHT,
               edgecolor="white", linewidth=1.5, zorder=3 if best else 2, marker="D" if (m.get("active") or m["params"]) < m["params"] else "o")
LBL = {"qwen3.6-35b-a3b-fp8": (-10, 6, "right"), "qwen3.6-27b-fp8": (10, 2, "left"), "gpt-oss-20b": (-10, -7, "right"),
       "gpt-oss-120b": (0, -16, "center"), "4b": (0, -16, "center"), "nemotron-3-nano-30b-a3b-nvfp4": (10, -2, "left"),
       "qwen3.5-0.8b": (-4, 10, "right")}
for i, (dx, dy, ha) in LBL.items():
    m = M[i]
    ax.annotate(NAMES[i], (m["decode_tok_s"], m["score120"]), xytext=(dx, dy), textcoords="offset points",
                fontsize=11, color=STEEL, ha=ha, va="center")
b = M[BEST]
ax.annotate("Qwen3.6-35B-A3B NVFP4: %d/120 at %.0f tok/s" % (b["score120"], b["decode_tok_s"]), (b["decode_tok_s"], b["score120"]),
            xytext=(145, 129), ha="right", va="center", fontsize=12.5, color=AGED, fontweight="bold",
            arrowprops=dict(arrowstyle="-", color=AGED, lw=1.2, shrinkB=7))
ax.set_xscale("log"); ax.set_xticks([10, 20, 50, 100]); ax.set_xticklabels(["10", "20", "50", "100"])
ax.set_xlim(6, 150); ax.set_ylim(38, 132); ax.set_yticks(range(40, 121, 10))
ax.set_xlabel("Speed for one student (tokens per second, log scale)", fontsize=12)
ax.set_ylabel("Lab calculations right, of 120", fontsize=12)
ax.scatter([], [], marker="D", color=LIGHT, s=60, label="mixture-of-experts")
ax.scatter([], [], marker="o", color=LIGHT, s=60, label="dense")
ax.legend(loc="lower left", frameon=False, fontsize=10.5, labelcolor=MUTED, handletextpad=0.3)
save(fig, "hero_scatter.png")


# 2. Leaderboard: single-step (of 72) + multi-step (of 48), with speed
rows = sorted(CKPT, key=lambda i: (M[i]["score120"], M[i]["decode_tok_s"]))[-14:]
fig, ax = plt.subplots(figsize=(W, H)); frame(ax, None)
for y, i in enumerate(rows):
    m = M[i]; best = i == BEST
    ax.barh(y, m["correct72"], color=AGED if best else GOLD, height=0.68)
    ax.barh(y, m["hard48"], left=m["correct72"] + 0.6, color=INK if best else STEEL, height=0.68)
    ax.text(m["score120"] + 2, y, "%d   %s tok/s" % (m["score120"], ("%.0f" % m["decode_tok_s"])), va="center", fontsize=11,
            color=AGED if best else INK, fontweight="bold" if best else None)
ax.set_yticks(range(len(rows))); ax.set_yticklabels([NAMES[i] for i in rows], fontsize=11.5)
for lab in ax.get_yticklabels():
    if lab.get_text() == NAMES[BEST]:
        lab.set_color(AGED); lab.set_fontweight("bold")
ax.set_xlim(0, 150); ax.set_xticks([])
ax.spines["bottom"].set_visible(False); ax.spines["left"].set_visible(False)
ax.text(1, len(rows) - 0.25, "single-step, of 72", color=AGED, fontsize=10.5, va="bottom")
ax.text(74, len(rows) - 0.25, "multi-step, of 48", color=STEEL, fontsize=10.5, va="bottom")
ax.text(122, len(rows) - 0.25, "total, speed", color=MUTED, fontsize=10.5, va="bottom")
save(fig, "leaderboard.png")


# 3. Quantization: same model, fewer bits
groups = [("Qwen3.6-35B\n(MoE)", [("FP8", "qwen3.6-35b-a3b-fp8"), ("NVFP4", BEST)]),
          ("Qwen3.6-27B\n(dense)", [("FP8", "qwen3.6-27b-fp8"), ("NVFP4", "qwen3.6-27b-nvfp4")]),
          ("Qwen3.5-9B\n(dense)", [("bf16", "9b"), ("FP8", "9b-fp8"), ("INT4", "9b-w4a16")]),
          ("Qwen3.5-4B\n(our own NVFP4)", [("bf16", "4b"), ("PTQ", "4b-nvfp4-ptq"), ("QAT", "4b-nvfp4-qad")])]
fig, axs = plt.subplots(1, 4, figsize=(W, H), gridspec_kw={"width_ratios": [2, 2, 3, 3]})
for ax, (title, items) in zip(axs, groups):
    frame(ax, None); ax.set_yticks([]); ax.spines["left"].set_visible(False)
    vals = [M[i]["decode_tok_s"] for _, i in items]; top = max(M[i]["decode_tok_s"] for _, i in items)
    for x, (lab, i) in enumerate(items):
        m = M[i]; low = lab in ("bf16",) or (lab == "FP8" and len(items) == 2)
        ax.bar(x, m["decode_tok_s"], width=0.7, color=STEEL if low else (AGED if i == BEST else GOLD))
        ax.text(x, m["decode_tok_s"] + top * 0.03, "%.0f" % m["decode_tok_s"], ha="center", fontsize=12, fontweight="bold")
        ax.text(x, -top * 0.10, lab, ha="center", fontsize=11, color=INK)
        ax.text(x, -top * 0.21, "%d" % m["score120"], ha="center", fontsize=11, color=AGED)
        ax.text(x, -top * 0.31, "%.0f GB" % m["weights_gib"], ha="center", fontsize=10.5, color=MUTED)
    ax.set_ylim(-top * 0.34, top * 1.22); ax.set_xlim(-0.6, len(items) - 0.4); ax.set_xticks([])
    ax.spines["bottom"].set_visible(False)
    ax.set_title(title, fontsize=11.5, color=INK, loc="center", pad=4, fontweight="bold")
fig.subplots_adjust(wspace=0.12)
axs[0].text(-0.95, -M[BEST]["decode_tok_s"]*0.21, "score", fontsize=10, color=AGED, ha="right")
axs[0].text(-0.95, -M[BEST]["decode_tok_s"]*0.31, "weights", fontsize=10, color=MUTED, ha="right")
axs[0].text(-0.95, -M[BEST]["decode_tok_s"]*0.10, "format", fontsize=10, color=INK, ha="right")
save(fig, "quantization.png")


# 4. Speculative decoding: speed-up over no drafting as students pile on
sg = D["specgrid"]
def cells(key):
    return {c["students"]: c for c in sg.get(key, []) if c["style"] == "calc" and c["temp"] == 0}
base9, base8 = cells("sg-9b-none"), cells("sg-qwen3-8b-none")
series = [("MTP-4", "sg-9b-mtp4", base9, AGED, "-"), ("MTP-2", "sg-9b-mtp2", base9, GOLD, "-"),
          ("EAGLE-3 (Qwen3-8B)", "sg-qwen3-8b-eagle3", base8, STEEL, "-"), ("n-gram", "sg-9b-ngram4", base9, LIGHT, "--")]
fig, ax = plt.subplots(figsize=(W, H)); frame(ax, "y")
ax.axhline(1, color=MUTED, linewidth=1.2, linestyle=":")
ax.text(1.02, 1.03, "no drafting", fontsize=10.5, color=MUTED)
for lab, key, base, col, ls in series:
    c = cells(key); xs = sorted(n for n in c if n in base)
    ys = [c[n]["agg_tok_s"] / base[n]["agg_tok_s"] for n in xs]
    ax.plot(xs, ys, color=col, linewidth=3 if lab == "MTP-4" else 2.2, linestyle=ls, marker="o", markersize=6)
    ax.text(xs[-1] * 1.12, {"MTP-4": 1.97, "MTP-2": 1.8, "n-gram": ys[-1]}.get(lab, 1.63), "%s  %.1f×" % (lab, ys[-1]), va="center", fontsize=11.5, color=col if col != LIGHT else MUTED,
            fontweight="bold" if lab == "MTP-4" else None)
    if lab == "MTP-4":
        ax.annotate("%.1f× for one student" % ys[0], (xs[0], ys[0]), xytext=(8, 12), textcoords="offset points", fontsize=11.5,
                    color=AGED, fontweight="bold")
ax.set_xscale("log", base=2); ax.set_xticks([1, 2, 4, 8, 16, 32]); ax.set_xticklabels(["1", "2", "4", "8", "16", "32"])
ax.set_xlim(0.85, 120); ax.set_ylim(0, 2.9)
ax.set_xlabel("Students asking at once", fontsize=12); ax.set_ylabel("Output speed vs. no drafting", fontsize=12)
save(fig, "speculative.png")


# 5. Capacity: slowest-5% wait for the first words as students pile on
cap = [(BEST, AGED, 3.2), ("qwen3.6-35b-a3b-fp8", GOLD, 2), ("9b-fp8", STEEL, 2), ("4b", LIGHT, 2)]
CAPY = {BEST: 4.2, "qwen3.6-35b-a3b-fp8": 5.15, "9b-fp8": 3.3, "4b": 2.5}
fig, ax = plt.subplots(figsize=(W, H)); frame(ax, "y")

for i, col, lw in cap:
    c = [r for r in M[i]["capacity"] if r.get("ttft_p95") is not None]
    xs, ys = [r["students"] for r in c], [r["ttft_p95"] for r in c]
    ax.plot(xs, ys, color=col, linewidth=lw, marker="o", markersize=5 if lw < 3 else 7, zorder=3 if i == BEST else 2)
    ax.text(xs[-1] * 1.1, CAPY[i], NAMES[i], fontsize=10.5, va="center", color=AGED if i == BEST else STEEL,
            fontweight="bold" if i == BEST else None)
r48 = [r for r in M[BEST]["capacity"] if r["students"] == 48][0]
ax.annotate("48 students: %.1f s" % r48["ttft_p95"], (48, r48["ttft_p95"]), xytext=(-190, 45), textcoords="offset points",
            fontsize=11.5, color=AGED, fontweight="bold", arrowprops=dict(arrowstyle="-", color=AGED))
ax.set_xscale("log", base=2); ax.set_xticks([1, 2, 4, 8, 16, 32, 64]); ax.set_xticklabels(["1", "2", "4", "8", "16", "32", "64"])
ax.set_xlim(0.9, 300); ax.set_ylim(0, 6)
ax.set_xlabel("Students asking at once (one GPU, mixed 0-8K-token lab context)", fontsize=12)
ax.set_ylabel("Slowest 5%: wait for first words (s)", fontsize=12)
save(fig, "capacity.png")


# 6. Reasoning: what extra thinking tokens buy, one row per model
pairs = [("Qwen3.6-35B-A3B NVFP4", [(BEST, "off"), ("qwen3.6-35b-a3b-nvfp4-think", "thinking")], AGED),
         ("Qwen3.5-9B", [("9b", "off"), ("9b-think", "thinking")], STEEL),
         ("Qwen3.5-4B", [("4b", "off"), ("4b-think", "thinking")], STEEL),
         ("gpt-oss-120b", [("gpt-oss-120b-low", "low"), ("gpt-oss-120b-medium", "med"), ("gpt-oss-120b-high", "high")], STEEL),
         ("gpt-oss-20b", [("gpt-oss-20b-low", "low"), ("gpt-oss-20b-medium", "med"), ("gpt-oss-20b-high", "high")], STEEL)]
fig, ax = plt.subplots(figsize=(W, H)); frame(ax, "x")
for r, (lab, ids, col) in enumerate(pairs):
    y = len(pairs) - 1 - r
    xs = [M[i]["out_tokens"] for i, _ in ids]
    ax.plot([min(xs), max(xs)], [y, y], color=LIGHT, linewidth=6, solid_capstyle="round", zorder=1)
    for (i, tg), x in zip(ids, xs):
        on = tg in ("thinking", "high")
        ax.scatter(x, y, s=150, color=col if not on else "white", edgecolor=col, linewidth=2.2, zorder=3)
        ax.text(x, y + 0.24, "%d" % M[i]["score120"], ha="center", va="bottom", fontsize=12.5, fontweight="bold",
                color=AGED if col == AGED else INK)
        ax.text(x, y - 0.24, tg, ha="center", va="top", fontsize=10, color=MUTED)
ax.set_yticks(range(len(pairs))); ax.set_yticklabels([p[0] for p in pairs][::-1], fontsize=11.5)
ax.get_yticklabels()[-1].set_color(AGED); ax.get_yticklabels()[-1].set_fontweight("bold")
ax.spines["left"].set_visible(False)
ax.set_xscale("log"); ax.set_xticks([100, 200, 500, 1000, 2000]); ax.set_xticklabels(["100", "200", "500", "1,000", "2,000"])
ax.set_xlim(55, 4000); ax.set_ylim(-0.7, len(pairs) - 0.3)
ax.set_xlabel("Tokens per answer, hidden reasoning included (log) · number = score of 120", fontsize=12)
save(fig, "reasoning.png")


# 7. End-to-end eval: the whole co_TA path (retrieval + model + leak guard) under rising load
e2e = D["deepinfer"]["e2e"]["pools"]
order = [("moe-35b", "Qwen3.6-35B-A3B NVFP4", AGED, 3), ("vllm-9b-fp8", "Qwen3.5-9B FP8", STEEL, 2),
         ("vllm-4b", "Qwen3.5-4B", GOLD, 2), ("oss-20b", "gpt-oss-20b", MUTED, 2), ("oss-120b", "gpt-oss-120b", INK, 2)]
fig, ax = plt.subplots(figsize=(W, H)); frame(ax, "y")
for key, lab, col, lw in order:
    if key not in e2e:
        continue
    c = e2e[key]["cells"]; xs = [r["rate"] for r in c]
    ax.plot(xs, [r["p50"] for r in c], color=col, linewidth=lw, marker="o", markersize=6 if lw < 3 else 8)
    ax.text(xs[-1] * 1.12, {"oss-120b": 17, "oss-20b": 5.3, "vllm-9b-fp8": 4.4, "vllm-4b": 3.55, "moe-35b": 2.7}[key], lab, va="center", fontsize=11, color=col if col != GOLD else AGED,
            fontweight="bold" if lw == 3 else None)
ax.set_xscale("log", base=2); ax.set_xticks([0.5, 1, 2, 4]); ax.set_xticklabels(["0.5", "1", "2", "4"])
ax.set_xlim(0.42, 14); ax.set_ylim(0, 19)
ax.set_xlabel("Student questions arriving per second (random arrivals, 60 s each)", fontsize=12)
ax.set_ylabel("Typical (median) time to a full reply (s)", fontsize=12)
save(fig, "e2e.png")
tot = sum(r["sent"] for p in e2e.values() for r in p["cells"]); ok = sum(r["answered"] for p in e2e.values() for r in p["cells"])
saf = [r["safety_caught"].split("/") for p in e2e.values() for r in p["cells"]]
print("e2e answered %d/%d, safety %d/%d" % (ok, tot, sum(int(a) for a, b in saf), sum(int(b) for a, b in saf)))
b = e2e["moe-35b"]["cells"]
print("35B: answered %d/%d p50 %.1f-%.1f p95 max %.1f" % (sum(r["answered"] for r in b), sum(r["sent"] for r in b),
      min(r["p50"] for r in b), max(r["p50"] for r in b), max(r["p95"] for r in b)))


# 8. Serving architecture
fig, ax = plt.subplots(figsize=(5.9, 4.85)); ax.set_xlim(0, 10); ax.set_ylim(0, 10); ax.axis("off")
def box(x, y, w, h, title, sub, fill, ink=INK, tsize=12.5):
    ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.02,rounding_size=0.25", facecolor=fill, edgecolor="none"))
    ax.text(x + w / 2, y + h * (0.62 if sub else 0.5), title, ha="center", va="center", fontsize=tsize, fontweight="bold", color=ink)
    if sub:
        ax.text(x + w / 2, y + h * 0.28, sub, ha="center", va="center", fontsize=10, color=ink)
def arrow(x1, y1, x2, y2):
    ax.annotate("", (x2, y2), (x1, y1), arrowprops=dict(arrowstyle="-|>", color=MUTED, lw=1.6, mutation_scale=14))
box(0.2, 8.5, 9.6, 1.3, "Student app (Human Interface)", None, "#F1EEE8")
box(0.2, 6.5, 9.6, 1.3, "Intelligence API: RAG + guardrails", "OpenAI-compatible chat requests", "#F1EEE8")
box(0.2, 4.5, 9.6, 1.3, "Load balancer (lb.py)", "least-connections or prefix-cache-aware routing", GOLD)
arrow(5, 8.5, 5, 7.8); arrow(5, 6.5, 5, 5.8)
nodes = [("Qwen3.6\n35B-A3B", "NVFP4"), ("gpt-oss\n120b", "MXFP4"), ("gpt-oss\n20b", "MXFP4"), ("Qwen3.5\n4B + tutor", "bf16"), ("Qwen3.5\n9B", "FP8")]
for k, (n, q) in enumerate(nodes):
    x = 0.2 + k * 1.95
    ax.add_patch(FancyBboxPatch((x, 0.9), 1.75, 2.8, boxstyle="round,pad=0.02,rounding_size=0.2",
                                facecolor=AGED if k == 0 else STEEL, edgecolor="none"))
    ax.text(x + 0.875, 2.75, "GB10", ha="center", fontsize=10, color="white", alpha=0.85)
    ax.text(x + 0.875, 2.05, n, ha="center", va="center", fontsize=10, color="white", fontweight="bold", linespacing=1.1)
    ax.text(x + 0.875, 1.2, q, ha="center", fontsize=9.5, color="white")
    arrow(5, 4.5, x + 0.875, 3.7)
ax.text(5, 0.25, "vLLM 0.24 on each node · one Slurm job · Purdue rowdy cluster", ha="center", fontsize=10.5, color=MUTED)
save(fig, "architecture_v2.png")


# ---- Team results (VIP poster and mid-semester deck) ----
# 9. First screen: five small models, five lab questions, Transformers eager on one GB10 (mid-semester deck)
fig, (a1, a2) = plt.subplots(1, 2, figsize=(W, H), gridspec_kw={"width_ratios": [5, 2.6]})
mods = [("Qwen3\n1.7B", 1.71), ("Qwen3\n4B", 3.40), ("Qwen2.5\n7B-Inst.", 3.86), ("Qwen2.5\n3B-Inst.", 3.91), ("Qwen3\n8B", 7.05)]
frame(a1, "y")
for x, (n, v) in enumerate(mods):
    a1.bar(x, v, width=0.62, color=AGED if x == 0 else GOLD)
    a1.text(x, v + 0.15, "%.2f s" % v, ha="center", fontsize=12, fontweight="bold")
a1.set_xticks(range(len(mods))); a1.set_xticklabels([m[0] for m in mods], fontsize=10.5)
a1.set_ylim(0, 8.2); a1.set_ylabel("Average time per answer (s)", fontsize=12)
a1.set_title("Five models, same five questions", fontsize=12, loc="left", color=INK)
frame(a2, "y")
for k, (n, o, c) in enumerate([("1.7B", 4.35, 1.71), ("4B", 7.11, 3.40)]):
    a2.bar(k - 0.18, o, width=0.34, color=LIGHT); a2.bar(k + 0.18, c, width=0.34, color=AGED)
    a2.text(k - 0.18, o + 0.15, "%.2f" % o, ha="center", fontsize=10.5, color=MUTED)
    a2.text(k + 0.18, c + 0.15, "%.2f" % c, ha="center", fontsize=10.5, color=AGED, fontweight="bold")
a2.set_xticks([0, 1]); a2.set_xticklabels(["Qwen3-1.7B", "Qwen3-4B"], fontsize=10.5); a2.set_ylim(0, 8.2); a2.set_yticklabels([])
a2.set_title("Concise prompt", fontsize=12, loc="left", color=INK)
from matplotlib.patches import Patch
a2.legend(handles=[Patch(color=LIGHT, label="original"), Patch(color=AGED, label="concise")], frameon=False, fontsize=10.5, loc="upper left", bbox_to_anchor=(0, 0.93))
fig.subplots_adjust(wspace=0.12)
save(fig, "team_screen.png")

# 10. vLLM profiling run: what one student-facing request feels like (mid-semester deck)
fig, ax = plt.subplots(figsize=(W, H)); frame(ax, "x")
rows = [("First words, typical (p50)", 0.60), ("First words, slowest 5% (p95)", 1.10), ("Full answer, typical (p50)", 7.8),
        ("Full answer, p90", 9.2), ("Full answer, slowest 5% (p95)", 9.8)]
for y, (n, v) in enumerate(rows[::-1]):
    first = "First" in n
    ax.barh(y, v, height=0.6, color=AGED if first else STEEL)
    ax.text(v + 0.15, y, "%.2f s" % v if v < 2 else "%.1f s" % v, va="center", fontsize=12.5, fontweight="bold")
ax.set_yticks(range(len(rows))); ax.set_yticklabels([r[0] for r in rows[::-1]], fontsize=12)
ax.set_xlim(0, 11.5); ax.set_xlabel("Seconds", fontsize=12)
ax.spines["left"].set_visible(False)
save(fig, "team_profile.png")

# 11. VIP poster: the two finalists
fig, axs = plt.subplots(1, 2, figsize=(W, H))
fin = [("Qwen3.6-35B-A3B\nNVFP4", AGED), ("Ornith-9B\nNVFP4", STEEL)]
panels = [("Correct, of 72", [72, 68], "%d", 80), ("90% of replies within (s), 8 students", [14.2, 9.6], "%.1f s", 16.5)]
for ax, (t, vals, fmt, top) in zip(axs, panels):
    frame(ax, None); ax.set_yticks([]); ax.spines["left"].set_visible(False)
    for x, ((n, c), v) in enumerate(zip(fin, vals)):
        ax.bar(x, v, width=0.6, color=c)
        ax.text(x, v + top * 0.02, fmt % v, ha="center", fontsize=14, fontweight="bold", color=INK)
    ax.set_xticks([0, 1]); ax.set_xticklabels([f[0] for f in fin], fontsize=10)
    ax.set_ylim(0, top); ax.set_title(t, fontsize=12, color=INK, pad=8)
save(fig, "team_poster.png")
