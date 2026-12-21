#!/usr/bin/env bash
#SBATCH -A mithuna
#SBATCH -p gb10
#SBATCH --gres=gpu:1
#SBATCH -c 20
#SBATCH -t 00:45:00
#SBATCH -J t23-diag2
#SBATCH -o /scratch/rowdy/<purdue-user>/t23/logs/%x-%j.out
#SBATCH -e /scratch/rowdy/<purdue-user>/t23/logs/%x-%j.out
S=/scratch/rowdy/<purdue-user>; T=$S/t23; cd $T
export APPTAINERENV_HF_HUB_OFFLINE=1 APPTAINERENV_TRANSFORMERS_OFFLINE=1 APPTAINERENV_VLLM_NO_USAGE_STATS=1 APPTAINERENV_PYTHONUNBUFFERED=1 APPTAINERENV_PYTHONFAULTHANDLER=1
B="--nv -B $S"
say() { printf '\n===== %s (t+%ds) =====\n' "$*" "$SECONDS"; }
hostname; date
say "loadcheck 0.5b: vllm-gb10.sif"; timeout 600 apptainer exec $B $S/vllm-gb10.sif python3 $T/loadcheck.py $S/models/qwen0.5b; echo "rc=$?"
say "loadcheck 0.5b: vllm.sif";      timeout 600 apptainer exec $B $S/vllm.sif python3 $T/loadcheck.py $S/models/qwen0.5b; echo "rc=$?"
say "vllm serve 0.5b: vllm-gb10.sif"
LOG=$T/logs/vllm_small_$SLURM_JOB_ID.log
apptainer exec $B $S/vllm-gb10.sif vllm serve $S/models/qwen0.5b --served-model-name qwen0.5b --host 127.0.0.1 --port 8000 --max-model-len 4096 --gpu-memory-utilization 0.3 > $LOG 2>&1 &
t0=$SECONDS; ready=0
while [ $((SECONDS-t0)) -lt 900 ]; do
  if curl -sf http://127.0.0.1:8000/v1/models >/dev/null; then ready=1; break; fi
  if ! pgrep -f "vllm serve" >/dev/null; then echo "server process exited"; break; fi
  if [ $(( (SECONDS-t0) % 30 )) -lt 5 ]; then
    echo "-- t+$((SECONDS-t0))s"; ps -eo pid,stat,%cpu,rss,etime,comm,args | grep -E "vllm|VLLM|python" | grep -v grep | cut -c1-110
    tr '\r' '\n' < $LOG | grep -v '^$' | tail -1 | cut -c1-200
  fi
  sleep 5
done
echo "ready=$ready after $((SECONDS-t0))s"
if [ $ready = 1 ]; then
  curl -s http://127.0.0.1:8000/v1/models | cut -c1-300; echo
  time curl -s http://127.0.0.1:8000/v1/chat/completions -H 'content-type: application/json' -d '{"model":"qwen0.5b","max_tokens":40,"messages":[{"role":"user","content":"In one sentence, what does a DMM measure?"}]}'; echo
fi
say "server log tail"; tr '\r' '\n' < $LOG | grep -v '^$' | tail -60 | cut -c1-300
pkill -f "vllm serve"; sleep 3
say end
