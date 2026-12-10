#!/usr/bin/env bash
#SBATCH -A mithuna
#SBATCH -p gb10
#SBATCH --gres=gpu:1
#SBATCH -c 20
#SBATCH -t 00:40:00
#SBATCH -J t23-diag
#SBATCH -o /scratch/rowdy/<purdue-user>/t23/logs/%x-%j.out
#SBATCH -e /scratch/rowdy/<purdue-user>/t23/logs/%x-%j.out
S=/scratch/rowdy/<purdue-user>; T=$S/t23; cd $T
export APPTAINERENV_HF_HUB_OFFLINE=1 APPTAINERENV_TRANSFORMERS_OFFLINE=1 APPTAINERENV_VLLM_NO_USAGE_STATS=1 APPTAINERENV_PYTHONUNBUFFERED=1
export HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 PYTHONUNBUFFERED=1
say() { printf '\n===== %s (t+%ds) =====\n' "$*" "$SECONDS"; }
say "env"; hostname; date; uname -r; nvidia-smi; df -h /tmp /dev/shm $S | cat; mount | grep -E "scratch| /tmp" | cat; ulimit -a | grep -E "open files|locked"
apptainer --version
say "gpucheck: vllm-gb10.sif";  timeout 300 apptainer exec --nv $S/vllm-gb10.sif python3 $T/gpucheck.py; echo "rc=$?"
say "gpucheck: vllm.sif";       timeout 300 apptainer exec --nv $S/vllm.sif python3 $T/gpucheck.py; echo "rc=$?"
say "gpucheck: bare miniforge gb10 env"; ls $HOME/miniforge3/envs; timeout 300 $HOME/miniforge3/envs/gb10/bin/python $T/gpucheck.py; echo "rc=$?"
say "loadcheck 0.5b: vllm-gb10.sif"; timeout 600 apptainer exec --nv $S/vllm-gb10.sif python3 $T/loadcheck.py $S/models/qwen0.5b; echo "rc=$?"
say "loadcheck 0.5b: vllm.sif";      timeout 600 apptainer exec --nv $S/vllm.sif python3 $T/loadcheck.py $S/models/qwen0.5b; echo "rc=$?"
say "end"; nvidia-smi --query-gpu=memory.used --format=csv
