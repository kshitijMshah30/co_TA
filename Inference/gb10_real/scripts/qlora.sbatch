#!/usr/bin/env bash
#SBATCH -A mithuna
#SBATCH -p gb10
#SBATCH --gres=gpu:1
#SBATCH -c 20
#SBATCH -t 01:00:00
#SBATCH -J qlora
#SBATCH -o /scratch/rowdy/<purdue-user>/t23/logs/%x-%j.out
#SBATCH -e /scratch/rowdy/<purdue-user>/t23/logs/%x-%j.out
#
# Task 4: QLoRA train -> save -> reload -> held-out eval on a real Qwen base.
#   sbatch --export=ALL,MODEL=qwen3.5-4b qlora.sbatch          (MODE=bf16 to skip 4-bit)
S=/scratch/rowdy/<purdue-user>; T=$S/t23; cd $T
MODEL=${MODEL:-qwen3.5-4b}; MODE=${MODE:-4bit}
OUT=$T/results/qlora_${MODEL}_${MODE}_${SLURM_JOB_ID}; mkdir -p $OUT
export APPTAINERENV_HF_HUB_OFFLINE=1 APPTAINERENV_TRANSFORMERS_OFFLINE=1 APPTAINERENV_PYTHONUNBUFFERED=1
# peft / bitsandbytes / accelerate live in a scratch folder (not in the container image)
export APPTAINERENV_PYTHONPATH=$T/pylib
hostname; date; nvidia-smi --query-gpu=name,driver_version --format=csv,noheader
apptainer exec --nv -B $S $S/vllm.sif python3 -c "import peft,bitsandbytes,accelerate;print('peft',peft.__version__,'bitsandbytes',bitsandbytes.__version__,'accelerate',accelerate.__version__)" 2>&1 | tail -3
apptainer exec --nv -B $S $S/vllm.sif python3 $T/qlora_train.py --model $S/models/$MODEL \
  --data $T/${DATA:-tutor_examples.jsonl} --out $OUT --mode $MODE --epochs ${EPOCHS:-4}
echo "rc=$?"; ls -la $OUT $OUT/adapter 2>/dev/null
