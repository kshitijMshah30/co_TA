#!/usr/bin/env bash
#SBATCH -A mithuna
#SBATCH -p gb10
#SBATCH --gres=gpu:1
#SBATCH -c 20
#SBATCH -t 03:00:00
#SBATCH -J qwen35b
#SBATCH -o qwen35b-%j.out
#
# Serve Qwen3.6-35B-A3B (NVFP4) on one rowdy GB10 with vLLM: the best model in our sweep
# (119/120 graded calculations, 73 tok/s for one student, 48 students at once on one GPU).
# Same flags as our measured runs (jobs 1028, 1151).
#
#   1. Download once, on the login node:
#        hf download nvidia/Qwen3.6-35B-A3B-NVFP4 --local-dir /scratch/rowdy/$USER/models/qwen3.6-35b-a3b-nvfp4
#   2. sbatch run_qwen35b.sbatch
#   3. tail -f qwen35b-<jobid>.out   until "Application startup complete" (about 5-7 minutes)
#   4. From your laptop (Purdue VPN):
#        ssh -N -L 8000:<node>:8000 $USER@rowdy.rcac.purdue.edu      (<node> is printed at the top of the log)
#      then any OpenAI client at http://127.0.0.1:8000/v1, model "qwen3.6-35b-a3b-nvfp4".
#
# Why each flag is there:
#   --safetensors-load-strategy eager   THE fix for "stuck loading weights". vLLM's default loader memory-maps
#                                       the weight files and copies them straight to the GPU; on the rowdy GB10
#                                       nodes that copy deadlocks after a couple of tensors. Eager loading reads
#                                       them into RAM first.
#   --gpu-memory-utilization 0.6        the 35B needs it; small models crash above 0.2-0.4, this one is fine at 0.6.
#   enable_thinking false               119/120 with thinking off at a tenth of the tokens (120 with it on).
#   no CUDA-graph memory estimate       on some nodes (c000, Oct 28) vLLM's estimate came out at 18.9 GiB instead
#                                       of 0.3, left a negative KV cache and refused to start. Tested on c001.
#   caches in /tmp                      several nodes compiling into the shared home cache at once fail with
#                                       "Stale file handle".
# For the FP8 version (Qwen/Qwen3.6-35B-A3B-FP8) also export APPTAINERENV_VLLM_USE_DEEP_GEMM=0:
# its block-scaled FP8 layers crash in DeepGEMM on the GB10.
MODEL_DIR=${MODEL_DIR:-/scratch/rowdy/$USER/models/qwen3.6-35b-a3b-nvfp4}
SIF=${SIF:-/scratch/rowdy/<purdue-user>/vllm.sif}          # vLLM 0.24 (NVIDIA NGC build) that every result was measured with;
                                                      # if you cannot read it, ask Neha to share it or copy it to your scratch
PORT=${PORT:-8000}
echo "node: $(hostname)   model: $MODEL_DIR   container: $SIF"
[[ -f $MODEL_DIR/config.json ]] || { echo "No model at $MODEL_DIR: run the download in step 1 first."; exit 1; }
export APPTAINERENV_VLLM_CACHE_ROOT=/tmp/$USER-vllm-cache APPTAINERENV_TORCHINDUCTOR_CACHE_DIR=/tmp/$USER-inductor-cache \
       APPTAINERENV_TRITON_CACHE_DIR=/tmp/$USER-triton-cache APPTAINERENV_HF_HUB_OFFLINE=1 \
       APPTAINERENV_VLLM_MEMORY_PROFILER_ESTIMATE_CUDAGRAPHS=0
apptainer exec --nv -B /scratch $SIF \
  vllm serve $MODEL_DIR --served-model-name qwen3.6-35b-a3b-nvfp4 --host 0.0.0.0 --port $PORT \
    --safetensors-load-strategy eager \
    --gpu-memory-utilization 0.6 --max-model-len 32768 \
    --enable-prefix-caching \
    --default-chat-template-kwargs '{"enable_thinking": false}'
