#!/usr/bin/env bash
# Pull the real GB10 run folders from rowdy and regenerate every table and chart.
# Run from Git Bash on the laptop while on Purdue wifi or the Purdue VPN:
#     bash gb10_real/pull_and_report.sh
set -euo pipefail
KIT="$(cd "$(dirname "$0")/.." && pwd)"; G="$KIT/gb10_real"
KEY=~/.ssh/id_ed25519_rowdy; HOST=<purdue-user>@rowdy.rcac.purdue.edu; T=/scratch/rowdy/<purdue-user>/t23
SSH="ssh -o BatchMode=yes -o IdentitiesOnly=yes -i $KEY $HOST"

# Final runs only (job ids): vLLM 9B matrix 700 + image 712, TRT-LLM 9B matrix 715
# + image 713 (705 = first launch, 8K cells rejected), PyTorch 9B 701, small-model
# vLLM 702, TRT-LLM 0.5B hang 708, compiled-engine crash 720.
$SSH "cd $T/results && tar czf ../results_pull.tgz \
  vllm-ngc_qwen3.5-9b_700 vllm-ngc_qwen3.5-9b_712 trtllm_qwen3.5-9b_715 trtllm_qwen3.5-9b_713 \
  trtllm_qwen3.5-9b_705 pytorch_qwen3.5-9b_701 vllm-ngc_qwen0.5b_702 trtllm_qwen0.5b_708 \
  trt-engine_qwen0.5b_720 ../logs ../trt_engines/qwen0.5b/build.log \
  ../trt_engines/qwen0.5b/build_nofmha.log ../trt_engines/qwen0.5b/engine/config.json \
  ../*.py ../*.sbatch ../*.jinja ../shim"
TMP="$G/raw.new"; rm -rf "$TMP"; mkdir -p "$TMP"
scp -q -o BatchMode=yes -o IdentitiesOnly=yes -i $KEY "$HOST:$T/results_pull.tgz" "$TMP/"
( cd "$TMP" && tar xzf results_pull.tgz && rm results_pull.tgz )
mkdir -p "$G/scripts"; mv "$TMP"/*.py "$TMP"/*.sbatch "$TMP"/*.jinja "$G/scripts/"
rm -rf "$G/raw"; mv "$TMP" "$G/raw"          # swap in only after a good download

cd "$KIT"; PY=venv/Scripts/python.exe
sed 's/,vllm-ngc,/,vllm,/' $G/raw/vllm-ngc_qwen3.5-9b_700/results_vllm-ngc.csv > $G/results_vllm.csv
cp $G/raw/trtllm_qwen3.5-9b_715/results_trtllm.csv $G/results_trtllm.csv
cp $G/raw/pytorch_qwen3.5-9b_701/results_pytorch.csv $G/results_pytorch.csv
$PY report.py --csv $G/results_vllm.csv $G/results_trtllm.csv --outdir $G/compare_vllm_vs_trtllm > /dev/null
$PY report.py --csv $G/results_vllm.csv $G/results_trtllm.csv $G/results_pytorch.csv --outdir $G/compare_all_engines > /dev/null
$PY gb10_real/summarize.py \
  vllm=raw/vllm-ngc_qwen3.5-9b_700,raw/vllm-ngc_qwen3.5-9b_712 \
  trtllm=raw/trtllm_qwen3.5-9b_715,raw/trtllm_qwen3.5-9b_713 \
  pytorch=raw/pytorch_qwen3.5-9b_701 > $G/summary_tables.md
echo "done: $G/summary_tables.md, compare_vllm_vs_trtllm/, compare_all_engines/"
