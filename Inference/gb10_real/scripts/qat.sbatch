#!/usr/bin/env bash
#SBATCH -A mithuna
#SBATCH -p gb10
#SBATCH --gres=gpu:1
#SBATCH -c 20
#SBATCH -t 02:00:00
#SBATCH -J qat-nvfp4
#SBATCH -o /scratch/rowdy/<purdue-user>/t23/logs/%x-%j.out
#SBATCH -e /scratch/rowdy/<purdue-user>/t23/logs/%x-%j.out
#
# NVFP4 PTQ, then NVFP4 quantization-aware distillation, on Qwen3.5-4B with NVIDIA ModelOpt
# (from the TensorRT-LLM container). Both checkpoints are linked into $S/models so
# serve_bench.sbatch can serve and grade them like any other model:
#   qwen3.5-4b-nvfp4-ptq   qwen3.5-4b-nvfp4-qad
#   sbatch --export=ALL,STEPS=300 qat.sbatch
S=/scratch/rowdy/<purdue-user>; T=$S/t23; cd $T
MODEL=${MODEL:-qwen3.5-4b}
OUT=$T/results/qat_${MODEL}_${SLURM_JOB_ID}; mkdir -p $OUT
export APPTAINERENV_HF_HUB_OFFLINE=1 APPTAINERENV_TRANSFORMERS_OFFLINE=1 APPTAINERENV_PYTHONUNBUFFERED=1
hostname; date; nvidia-smi --query-gpu=name,driver_version --format=csv,noheader
run() {  # name steps
  apptainer exec --nv -B $S $S/containers/trtllm_1.3.0rc29.sif python3 $T/qat_nvfp4.py --model $S/models/$MODEL \
    --data $T/${DATA:-tutor_examples_v4.jsonl} --out $OUT/$1 --steps $2
  if [[ -f $OUT/$1/checkpoint/config.json ]]; then ln -sfn $OUT/$1/checkpoint $S/models/$MODEL-nvfp4-$1; echo "linked $S/models/$MODEL-nvfp4-$1"; fi
}
export APPTAINERENV_HF_ENABLE_PARALLEL_LOADING=false
run ptq 0
run qad ${STEPS:-300}
cat $OUT/*/qat_result.json
# fail the job unless both checkpoints exist, so evaluation jobs chained with afterok do not start
[[ -f $OUT/ptq/checkpoint/config.json && -f $OUT/qad/checkpoint/config.json ]] || exit 1
