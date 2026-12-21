> **Superseded (Oct 8, 2026):** the commands below were written before the first real run and do not work as written on rowdy. Use `gb10_real/TASK2_TASK3_RESULTS.md` and `gb10_real/scripts/serve_bench.sbatch`.

# Task 2 Runbook: vLLM on the rowdy GB10 (one 30-minute GPU session)

Agreed model per the inference lead's brief: Qwen3.5-9B (confirm the exact
HF repo id on the Hugging Face hub before staging; text-only serving first,
multimodal after the text baseline works). Everything in stage A uses ZERO
GPU time.

## A. Prestage on the login node (no GPU allocation)

    # storage: keep everything off home quota
    export SCRATCH=$RCAC_SCRATCH            # or the path `myquota` shows
    export HF_HOME=$SCRATCH/hf
    export APPTAINER_CACHEDIR=$SCRATCH/apptainer

    # container: arm64 NGC vLLM image (rowdy GB10 nodes are Grace = arm64;
    # amd64 images fail with "exec format error")
    apptainer pull $SCRATCH/vllm.sif docker://nvcr.io/nvidia/vllm:latest
    # if the tag is wrong, list current tags in the NGC catalog entry for vLLM

    # model weights
    pip install -U "huggingface_hub[cli]" --user
    hf download <Qwen3.5-9B-repo-id> --local-dir $SCRATCH/models/qwen3.5-9b

## B. GPU session (sinteractive -A mithuna -p gb10 -c 20 --gres=gpu:1 -t 30:00)

    # 1. record environment (reproducible setup notes requirement)
    nvidia-smi; nvidia-smi -q | grep -i cuda; uname -m
    apptainer exec --nv $SCRATCH/vllm.sif python -c "import vllm; print(vllm.__version__)"

    # 2. launch, timing STARTUP separately (task asks startup vs warm split)
    date +%s > startup_begin
    apptainer exec --nv $SCRATCH/vllm.sif \
      vllm serve $SCRATCH/models/qwen3.5-9b \
        --host 0.0.0.0 --port 8000 \
        --max-model-len 16384 \
        --gpu-memory-utilization 0.85 \
        --max-num-seqs 32 &
    # startup time = first successful `curl localhost:8000/v1/models` minus startup_begin

    # 3. GPU telemetry alongside every test (background)
    nvidia-smi dmon -s um -o T -f dmon.log &

    # 4. warm single-request profiles (short / code / long context)
    #    then the shared load tests with the Task 1 owner:
    python loadgen.py --base-url http://localhost:8000/v1 \
        --model <served-model-name> --engine vllm \
        --mode closed --conc 1 4 8 --per-cell 18
    python loadgen.py --base-url http://localhost:8000/v1 \
        --model <served-model-name> --engine vllm \
        --mode open --rate 0.5 1 2 --duration 45 --workloads ctx4k

    # 5. KV cache and batching introspection (explains slowdowns):
    #    vLLM logs running/waiting sequence counts and KV cache usage %
    #    each second; capture stdout to a file and quote it in the writeup.

## C. Version pinning (record in the setup notes)
vllm version, container tag, model repo revision, CUDA driver from nvidia-smi,
and the exact launch flags above. A benchmark without versions is a rumor.

## Watchouts
1. Port reachability: other machines cannot hit the compute node directly;
   run clients on the same node or via SSH tunnel through login00.
2. First request after launch includes CUDA graph capture and cache warmup;
   discard it from stats (loadgen already reports per-request rows, so drop
   row 1 in analysis).
3. If the model OOMs at 16K context, halve --max-model-len before touching
   anything else, and record it: that IS a Task 2 finding.
