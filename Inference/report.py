"""Task 1 analysis: shared CSV -> comparison table + charts + knee detection.

Reads the shared results format written by loadgen.py (any number of engines,
runs, and modes appended to one CSV) and produces:

  1. comparison_table.md   per engine x workload x concurrency:
                           TTFT p50/p95, total latency p50/p95, decode tok/s,
                           aggregate throughput, error rate, and a PASS/FAIL
                           column against the team's agreed target
                           (default: p95 total latency < 3.0 s, per the
                           inference lead's brief, text case, concurrency 4)
  2. latency_vs_load.png   p95 latency vs concurrency per engine/workload
  3. throughput.png        aggregate tok/s vs concurrency
  4. knee report           the concurrency where p95 latency first exceeds
                           KNEE_FACTOR x the single-stream baseline: "where
                           waiting time begins to rise sharply" (Task 1)

Usage:  python report.py --csv results/results.csv --outdir results
"""
import argparse
import os

import pandas as pd
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

KNEE_FACTOR = 2.0
TARGET_P95_S = 3.0     # team brief: student-visible p95 < 3 s (text)

def agg(df):
    g = df[df.error.isna() | (df.error == "")].groupby(
        ["engine", "workload", "target_conc"])
    out = g.agg(n=("total_s", "size"),
                ttft_p50=("ttft_s", lambda s: s.quantile(.5)),
                ttft_p95=("ttft_s", lambda s: s.quantile(.95)),
                lat_p50=("total_s", lambda s: s.quantile(.5)),
                lat_p95=("total_s", lambda s: s.quantile(.95)),
                dec_p50=("decode_tok_s", lambda s: s.quantile(.5)),
                toks=("out_tokens", "sum")).reset_index()
    err = df.groupby(["engine", "workload", "target_conc"]).error.apply(
        lambda s: (s.fillna("") != "").mean()).rename("err_rate").reset_index()
    out = out.merge(err, on=["engine", "workload", "target_conc"])
    # aggregate throughput estimate: completed tokens / busy wall time proxy
    out["agg_tok_s"] = out.dec_p50 * out.target_conc.astype(float)
    return out

def knees(t):
    lines = []
    for (e, w), sub in t.groupby(["engine", "workload"]):
        sub = sub.sort_values("target_conc")
        base = sub.iloc[0].lat_p95
        knee = sub[sub.lat_p95 > KNEE_FACTOR * base]
        lines.append(f"{e} / {w}: " + (
            f"waiting rises sharply at concurrency {int(knee.iloc[0].target_conc)} "
            f"(p95 {knee.iloc[0].lat_p95:.2f}s vs {base:.2f}s baseline)"
            if len(knee) else
            f"no knee up to concurrency {int(sub.target_conc.max())} "
            f"(p95 stays <= {sub.lat_p95.max():.2f}s)"))
    return lines

def table_md(t):
    rows = ["| engine | workload | conc | n | TTFT p50/p95 (s) | latency p50/p95 (s) "
            "| decode tok/s | agg tok/s | err % | p95<3s |",
            "|---|---|---|---|---|---|---|---|---|---|"]
    for _, r in t.sort_values(["engine", "workload", "target_conc"]).iterrows():
        rows.append(
            f"| {r.engine} | {r.workload} | {int(r.target_conc)} | {int(r.n)} "
            f"| {r.ttft_p50:.2f} / {r.ttft_p95:.2f} "
            f"| {r.lat_p50:.2f} / {r.lat_p95:.2f} "
            f"| {r.dec_p50:.1f} | {r.agg_tok_s:.0f} | {100*r.err_rate:.1f} "
            f"| {'PASS' if r.lat_p95 < TARGET_P95_S else 'FAIL'} |")
    return "\n".join(rows)

def charts(t, outdir):
    for metric, fname, ylab in (("lat_p95", "latency_vs_load.png", "p95 total latency (s)"),
                                ("agg_tok_s", "throughput.png", "aggregate tok/s (est)")):
        fig, ax = plt.subplots(figsize=(7, 4.2))
        for (e, w), sub in t.groupby(["engine", "workload"]):
            sub = sub.sort_values("target_conc")
            ax.plot(sub.target_conc, sub[metric], marker="o", label=f"{e} {w}")
        if metric == "lat_p95":
            ax.axhline(TARGET_P95_S, ls="--", lw=1, color="crimson")
            ax.annotate("team target p95 = 3s", xy=(0.02, TARGET_P95_S),
                        xycoords=("axes fraction", "data"), va="bottom",
                        fontsize=8, color="crimson")
        ax.set_xlabel("concurrency"); ax.set_ylabel(ylab)
        ax.legend(fontsize=8); ax.grid(alpha=.3); fig.tight_layout()
        fig.savefig(os.path.join(outdir, fname), dpi=130); plt.close(fig)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", nargs="+", default=["results/results.csv"],
                    help="one or more result CSVs (one per engine owner)")
    ap.add_argument("--outdir", default="results")
    a = ap.parse_args()
    COLS = ["run_id", "engine", "mode", "workload", "target_conc",
            "arrival_rate", "ctx_tokens_est", "ttft_s", "total_s",
            "out_tokens", "decode_tok_s", "error"]
    frames = []
    for path in a.csv:
        d = pd.read_csv(path, names=COLS, header=None)
        d = d[d.run_id != "run_id"]                 # drop stray header lines
        for c in ["ttft_s", "total_s", "out_tokens", "decode_tok_s"]:
            d[c] = pd.to_numeric(d[c], errors="coerce")
        frames.append(d)
    df = pd.concat(frames, ignore_index=True)
    closed = df[df["mode"] == "closed"].copy()
    closed["target_conc"] = pd.to_numeric(closed.target_conc)
    t = agg(closed)
    os.makedirs(a.outdir, exist_ok=True)
    md = ["# Engine comparison (closed-loop)", "", table_md(t), "",
          "## Where waiting time begins to rise sharply", ""]
    md += [f"- {ln}" for ln in knees(t)]
    open_df = df[df["mode"] == "open"]
    if len(open_df):
        md += ["", "## Open-loop (Poisson arrivals) summary", ""]
        g = open_df.groupby(["engine", "workload", "arrival_rate"]).agg(
            n=("total_s", "size"), lat_p95=("total_s", lambda s: s.quantile(.95)))
        for (e, w, r), row in g.iterrows():
            md.append(f"- {e} / {w} @ {r} req/s: n={int(row.n)}, "
                      f"p95={row.lat_p95:.2f}s")
    path = os.path.join(a.outdir, "comparison_table.md")
    with open(path, "w") as f:
        f.write("\n".join(md) + "\n")
    charts(t, a.outdir)
    print("\n".join(md))
    print(f"\nwrote {path}, latency_vs_load.png, throughput.png")

if __name__ == "__main__":
    main()
