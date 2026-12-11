#!/usr/bin/env bash
#SBATCH -A mithuna
#SBATCH -p gb10
#SBATCH --gres=gpu:1
#SBATCH -c 20
#SBATCH -t 01:00:00
#SBATCH -J trt-build
#SBATCH -o /scratch/rowdy/<purdue-user>/t23/logs/%x-%j.out
#SBATCH -e /scratch/rowdy/<purdue-user>/t23/logs/%x-%j.out
#
# Task 3, classic path: build a real TensorRT engine with TensorRT-LLM 0.21
# (tritonserver 25.08 container). Only Qwen2-family checkpoints are supported
# by this builder, so the engine is built for Qwen2.5-0.5B-Instruct.
S=/scratch/rowdy/<purdue-user>; T=$S/t23; cd $T
MODEL=${MODEL:-qwen0.5b}
# TRT_SIF=.../trtllm_1.2.1.sif selects the 1.2.1 builder instead of 0.21
SIF=${TRT_SIF:-$S/containers/tritonserver_25_08-trtllm-python-py3.sif}
W=$T/trt_engines/$MODEL; mkdir -p $W
export APPTAINERENV_HF_HUB_OFFLINE=1 APPTAINERENV_TRANSFORMERS_OFFLINE=1 APPTAINERENV_PYTHONUNBUFFERED=1
X="apptainer exec --nv -B $S $SIF"
say() { printf '\n===== %s (t+%ds) =====\n' "$*" "$SECONDS"; }

# SMSHIM=1: preload shim/libsmshim.so so the GB10 (12.1) is reported as 12.0 and
# TRT-LLM 0.21 accepts its sm_120 attention kernels. The shim is compiled here.
if [[ ${SMSHIM:-0} == 1 ]]; then
  mkdir -p $T/shim
  $X gcc -shared -fPIC -O2 -I/usr/local/cuda/include $T/smshim.c -o $T/shim/libsmshim.so -ldl && ls -la $T/shim/libsmshim.so
  X="apptainer exec --nv --env LD_PRELOAD=$T/shim/libsmshim.so -B $S $SIF"
fi
say "environment"
hostname; date; nvidia-smi --query-gpu=name,driver_version --format=csv,noheader
$X python3 $T/versions.py 2>&1 | tail -4


say "1. convert_checkpoint (HF -> TRT-LLM checkpoint)"
t=$SECONDS
CK=$W/ckpt${CTAG:-}
CONV=$($X bash -c "ls /app/examples/models/core/qwen/convert_checkpoint.py /app/tensorrt_llm/examples/models/core/qwen/convert_checkpoint.py 2>/dev/null | head -1" | tail -1)
echo "convert script: $CONV"
[[ -f $CK/rank0.safetensors ]] && echo "checkpoint already converted, reusing" ||
$X python3 $CONV \
  --model_dir $S/models/$MODEL --output_dir $CK --dtype float16 2>&1 | tail -25
echo "convert rc=${PIPESTATUS[0]} took $((SECONDS-t))s"; ls -la $CK 2>/dev/null

say "2. trtllm-build (TensorRT engine)"
t=$SECONDS
$X trtllm-build --checkpoint_dir $CK --output_dir $W/engine${BTAG:-} \
  --gemm_plugin float16 --max_batch_size 8 --max_input_len 12288 --max_seq_len 16384 ${BUILD_EXTRA:-} > $W/build${BTAG:-}.log 2>&1
rc=$?; grep -n -m1 -B25 -A6 -E "Error Code|Assertion|what\(\)|terminate called|Unsupported|not supported" $W/build${BTAG:-}.log | cut -c1-400; false
echo "build rc=$rc took $((SECONDS-t))s"; ls -la $W/engine${BTAG:-} 2>/dev/null; echo "smshim lines in log: $(grep -c smshim $W/build${BTAG:-}.log)"
[[ $rc != 0 ]] && tail -12 $W/build${BTAG:-}.log | cut -c1-300
say end
