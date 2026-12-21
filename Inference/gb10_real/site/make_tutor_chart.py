"""QLoRA tutor adapter, before vs after. Same style as make_engine_charts.py.

    python make_tutor_chart.py
"""
import os
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "netlify", "slides", "deck2")
AGED, STEEL, INK, MUTED, LIGHT, GRID = "#8E6F3E", "#555960", "#1A1A1A", "#6F727B", "#C9C6C0", "#E4E4E4"
plt.rcParams.update({"font.family": "Arial", "font.size": 13, "text.color": INK, "axes.labelcolor": MUTED,
                     "xtick.color": MUTED, "ytick.color": MUTED, "axes.edgecolor": LIGHT, "axes.linewidth": 1})

panels = [
    ("Held-out loss", "lower = closer to the reference tutor", [2.91, 1.70], 3.4, "{:.2f}"),
    ("Guiding-question replies", "of 25 replies", [17, 20], 25, "{:.0f}"),
]
fig, axes = plt.subplots(1, 2, figsize=(6.0, 3.4))
for ax, (title, sub, vals, top, fmt) in zip(axes, panels):
    ax.bar([0, 1], vals, 0.62, color=[LIGHT, AGED], zorder=2)
    for x, v in zip([0, 1], vals):
        ax.text(x, v + top * 0.025, fmt.format(v), ha="center", va="bottom", fontsize=17, fontweight="bold",
                color=INK if x else MUTED)
    ax.set_xticks([0, 1])
    ax.set_xticklabels(["Qwen3.5-4B", "+ QLoRA adapter"], fontsize=12)
    ax.set_ylim(0, top * 1.12)
    ax.set_yticks([])
    for s in ("top", "right", "left"):
        ax.spines[s].set_visible(False)
    ax.tick_params(length=0)
    ax.set_title(title, fontsize=14, fontweight="bold", color=INK, loc="left", pad=22)
    ax.text(0, 1.02, sub, transform=ax.transAxes, fontsize=11, color=MUTED, va="bottom")
fig.tight_layout(w_pad=3)
fig.savefig(os.path.join(OUT, "tutor2.png"), dpi=220, facecolor="white", bbox_inches="tight", pad_inches=0.08)
print("wrote tutor2.png")
