#!/usr/bin/env bash
# Start the AI-TA live demo on this laptop (Git Bash, on Purdue wifi or VPN):
#     bash gb10_real/demo/start_demo.sh
# It finds the running serving job on rowdy, opens the SSH tunnel to every pool,
# starts the local demo server and opens the page. Ctrl+C stops both.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; KIT="$(cd "$HERE/../.." && pwd)"
KEY=~/.ssh/id_ed25519_rowdy; HOST=<purdue-user>@rowdy.rcac.purdue.edu; T=/scratch/rowdy/<purdue-user>/t23
SSH="ssh -o BatchMode=yes -o IdentitiesOnly=yes -o LogLevel=ERROR -i $KEY"
PY="$KIT/venv/Scripts/python.exe"; [[ -x "$PY" ]] || PY=python

JOB=$($SSH $HOST "squeue -h -u <purdue-user> -n ai-ta-serve -t R -o %i | head -1")
if [[ -z "$JOB" ]]; then
  echo "No serving job is running on rowdy. Start one (about 6 minutes to come up):"
  echo "  ssh $HOST"
  echo "  cd $T"
  echo "  # showcase layout for side-by-side races (vLLM, PyTorch, TensorRT-LLM, quantized), 2 hours:"
  echo "  sbatch -N 5 -t 02:15:00 --export=ALL,HOLD=7200,LORA=$T/results/qlora_qwen3.5-4b_4bit_766/adapter,POOLS=\"vllm-4b:vllm:qwen3.5-4b:1 pytorch-4b:pytorch:qwen3.5-4b:1 vllm-9b:vllm:qwen3.5-9b:1 trtllm-9b:trtllm:qwen3.5-9b:1 vllm-9b-fp8:vllm:qwen3.5-9b-fp8:1\" serve_pool.sbatch"
  echo "  # capacity layout (4 fast GPUs + 1 strong), 4 hours:"
  echo "  sbatch -N 5 -t 04:15:00 --export=ALL,HOLD=14400 serve_pool.sbatch"
  exit 1
fi
$SSH $HOST "cat $T/results/serve_$JOB/endpoint.json 2>/dev/null" > "$HERE/endpoint.json"
if [[ ! -s "$HERE/endpoint.json" ]]; then echo "Job $JOB is still starting; try again in a few minutes."; exit 1; fi
FWD=$("$PY" -c "import json,sys;d=json.load(open(sys.argv[1]));print(' '.join('-L %d:%s:%d'%(p['port'],d['head'],p['port']) for p in d['pools']))" "$HERE/endpoint.json")
echo "serving job $JOB; forwarding $FWD"
$SSH -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=8 -N $FWD $HOST &
TUN=$!; trap 'kill $TUN 2>/dev/null' EXIT; sleep 5
( sleep 2; start http://127.0.0.1:8080 2>/dev/null || true ) &
"$PY" "$HERE/server.py" --port 8080 --pools "$HERE/endpoint.json"
