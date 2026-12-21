"""Two extra deck charts: engine comparison and open-loop arrivals. Same style as make_deck_charts.py.

    python make_engine_charts.py D.json
"""
import json, os, sys
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Patch

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "netlify", "slides", "deck2")
D = json.load(open(sys.argv[1], encoding="utf8"))
GOLD, AGED, STEEL, INK, MUTED, LIGHT, GRID = "#CFB991", "#8E6F3E", "#555960", "#1A1A1A", "#6F727B", "#C9C6C0", "#E4E4E4"
plt.rcParams.update({"font.family": "Arial", "font.size": 13, "text.color": INK, "axes.labelcolor": MUTED,
                     "xtick.color": MUTED, "ytick.color": MUTED, "axes.edgecolor": LIGHT, "axes.linewidth": 1})


def frame(ax):
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    ax.tick_params(length=0)
    ax.grid(axis="y", color=GRID, linewidth=1)
    ax.set_axisbelow(True)


def save(fig, name):
    fig.savefig(os.path.join(OUT, name), dpi=220, facecolor="white", bbox_inches="tight", pad_inches=0.08)
    plt.close(fig)
    print("wrote", name)


# ---- engines: slowest-5% full answer, Qwen3.5-9B, 2K context, mean of 3 runs ----
E = D["engines"]
cols = {"vLLM 0.24": AGED, "TensorRT-LLM 1.3": STEEL, "PyTorch (no engine)": LIGHT}
fig, ax = plt.subplots(figsize=(8.2, 4.85))
n = len(E["series"]); bw = 0.26
for k, s in enumerate(E["series"]):
    xs = [i + (k - 1) * (bw + 0.03) for i in range(len(E["loads"]))]
    ys = [p["mean"] for p in s["points"]]
    ax.bar(xs, ys, bw, color=cols[s["name"]], zorder=2)
    for x, y in zip(xs, ys):
        ax.text(x, y + 1.2, f"{y:.1f}", ha="center", va="bottom", fontsize=11.5,
                fontweight="bold" if s["name"] != "PyTorch (no engine)" else "normal", color=INK)
ax.set_xticks(range(len(E["loads"])))
ax.set_xticklabels(["1 student", "4 at once", "8 at once"])
ax.set_ylabel("Seconds")
ax.set_ylim(0, 88)
frame(ax)
ax.set_title("Slowest 5% wait for the full answer (Qwen3.5-9B, 2K context, mean of 3 runs)", fontsize=12, color=MUTED, loc="left", pad=10)
ax.legend(handles=[Patch(color=c, label=l) for l, c in cols.items()], frameon=False, loc="upper left", fontsize=12)
save(fig, "engines.png")

# ---- open loop: students arriving at random ----
O = {s["short"]: s for s in D["openloop"]}
fig, ax = plt.subplots(figsize=(8.2, 4.85))
for key, c, lab, dy in (("1 GPU", STEEL, "No prefix caching", 0), ("+ prefix cache", AGED, "Prefix caching on", 0)):
    xs = [p["x"] for p in O[key]["points"]]; ys = [p["y"] for p in O[key]["points"]]
    ax.plot(xs, ys, color=c, linewidth=2.5, marker="o", markersize=9, zorder=3)
    for j, (x, y) in enumerate(zip(xs, ys)):
        if key == "1 GPU" and j > 0:   # left of the point, clear of the rising line
            ax.text(x - 0.07, y + 0.8, f"{y:.1f} s", ha="right", va="bottom", fontsize=11.5, fontweight="bold", color=INK)
        elif key == "1 GPU":
            ax.text(x, y + 1.8, f"{y:.1f} s", ha="center", va="bottom", fontsize=11.5, fontweight="bold", color=INK)
        else:   # cached line: labels just below it
            ax.text(x, y - 1.6, f"{y:.1f} s", ha="center", va="top", fontsize=11.5, fontweight="bold", color=INK)
    ax.text(xs[-1] + 0.06, ys[-1], lab, va="center", fontsize=12.5, color=c, fontweight="bold")
ax.set_xticks([0.5, 1, 2])
ax.set_xticklabels(["0.5", "1", "2"])
ax.set_xlim(0.35, 2.75)
ax.set_ylim(0, 64)
ax.set_xlabel("Questions arriving per second, at random")
ax.set_ylabel("Seconds")
frame(ax)
ax.set_title("Slowest 5% wait for the full answer (Qwen3.5-4B, 1 GPU, mixed lab-text sizes)", fontsize=12, color=MUTED, loc="left", pad=10)
save(fig, "openloop.png")
