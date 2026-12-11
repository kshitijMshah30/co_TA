"""Charts for the team deck, in the deck's navy style. Writes PNGs to site/netlify/slides/."""
import os
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "netlify", "slides")
os.makedirs(OUT, exist_ok=True)
BG, INK, SOFT, GRID = "#29304C", "#FFFFFF", "#D5D9E8", "#3A4366"
A, B, WARN = "#36B6D0", "#8FD6E6", "#E0953A"
plt.rcParams.update({"font.family": "Verdana", "font.size": 13, "text.color": INK, "axes.labelcolor": SOFT,
                     "xtick.color": SOFT, "ytick.color": SOFT, "axes.edgecolor": GRID})


def frame(ax):
    ax.set_facecolor(BG)
    for s in ("top", "right", "left"):
        ax.spines[s].set_visible(False)
    ax.tick_params(length=0)


def save(fig, name):
    fig.savefig(os.path.join(OUT, name), dpi=200, facecolor=BG, bbox_inches="tight", pad_inches=0.15)
    plt.close(fig)


# 1. Wait for the first words, by setup (recorded today, mixed questions)
rows = [("Qwen3.5-4B · vLLM", 0.35, 1.34), ("Qwen3.5-9B FP8 · vLLM", 0.42, 1.57), ("Qwen3.5-9B · vLLM", 0.68, 2.28),
        ("Qwen3.5-9B · TensorRT-LLM*", 3.63, 19.09), ("Qwen3.5-4B · plain PyTorch", 24.07, None)]
fig, ax = plt.subplots(figsize=(8.2, 4.6), facecolor=BG); frame(ax)
y = range(len(rows))[::-1]
for yi, (lab, v8, v32) in zip(y, rows):
    ax.barh(yi + 0.19, v8, height=0.36, color=A)
    ax.text(v8 + 0.3, yi + 0.19, "%.1f s" % v8 if v8 >= 1 else "%.2f s" % v8, va="center", fontsize=12, color=INK)
    if v32 is not None:
        ax.barh(yi - 0.19, v32, height=0.36, color=B)
        ax.text(v32 + 0.3, yi - 0.19, "%.1f s" % v32, va="center", fontsize=12, color=INK)
    else:
        ax.text(0.3, yi - 0.19, "too slow to test at 32", va="center", fontsize=11, color=WARN)
ax.set_yticks(list(y)); ax.set_yticklabels([r[0] for r in rows], fontsize=12.5, color=INK)
ax.set_xlim(0, 28); ax.set_ylim(-0.75, len(rows) - 0.35); ax.xaxis.grid(True, color=GRID); ax.set_axisbelow(True)
ax.set_xlabel("seconds until the slowest 5% of students see the first word  (lower is better)", fontsize=11)
ax.legend(handles=[plt.Rectangle((0, 0), 1, 1, color=A), plt.Rectangle((0, 0), 1, 1, color=B)],
          labels=["8 students at once", "32 students at once"], loc="upper right", frameon=False, fontsize=12)
save(fig, "wait_by_setup.png")

# 2. Prefix caching: before / after
pairs = [("First words, 16 students\n(slowest 5%)", 7.67, 0.68, "s"), ("Full answer, 8 students\n4K-token lab manual", 13.85, 5.57, "s"),
         ("Repeated 6,900-token\nprompt, first words", 1.13, 0.09, "s")]
fig, axs = plt.subplots(1, 3, figsize=(8.2, 3.4), facecolor=BG)
for ax, (lab, off, on, u) in zip(axs, pairs):
    frame(ax); ax.spines["bottom"].set_visible(False)
    ax.bar([0, 1], [off, on], color=[WARN, A], width=0.62)
    for x, v in ((0, off), (1, on)):
        ax.text(x, v + off * 0.03, ("%.2f" if v < 1 else "%.1f") % v + " " + u, ha="center", va="bottom", fontsize=13, color=INK, fontweight="bold")
    ax.set_xticks([0, 1]); ax.set_xticklabels(["off", "on"], fontsize=12, color=INK); ax.set_yticks([])
    ax.set_ylim(0, off * 1.25); ax.set_title(lab, fontsize=11.5, color=SOFT, pad=8)
fig.tight_layout(w_pad=2)
save(fig, "prefix_caching.png")

# 3. Quantization: speed and memory of the same 9B model
labs, speed, mem = ["16-bit\n(original)", "8-bit\n(FP8)", "4-bit\n(w4a16)"], [13.4, 18.6, 24.1], [17.7, 12.8, 10.4]
fig, axs = plt.subplots(1, 2, figsize=(8.2, 3.6), facecolor=BG)
for ax, vals, title, fmt, col in ((axs[0], speed, "Speed for one student\n(tokens per second, higher is better)", "%.1f", A),
                                  (axs[1], mem, "GPU memory for the model\n(GiB, lower is better)", "%.1f GiB", B)):
    frame(ax); ax.spines["bottom"].set_visible(False)
    ax.bar(range(3), vals, color=[GRID, col, col], width=0.6, edgecolor=[SOFT, col, col], linewidth=1)
    for x, v in enumerate(vals):
        ax.text(x, v + max(vals) * 0.03, fmt % v, ha="center", va="bottom", fontsize=13, color=INK, fontweight="bold")
    ax.set_xticks(range(3)); ax.set_xticklabels(labs, fontsize=11.5, color=INK); ax.set_yticks([])
    ax.set_ylim(0, max(vals) * 1.25); ax.set_title(title, fontsize=11.5, color=SOFT, pad=8)
fig.tight_layout(w_pad=3)
save(fig, "quantization.png")
print("wrote", os.listdir(OUT))
