> **Superseded (Oct 8, 2026):** the commands below were written before the first real run and do not work as written on rowdy. Use `gb10_real/TASK2_TASK3_RESULTS.md` and `gb10_real/scripts/serve_bench.sbatch`.

# Task 3 Runbook: TensorRT-LLM on the rowdy GB10

Same shape as Task 2 so results are comparable: prestage with zero GPU,
serve inside one allocation, run the IDENTICAL loadgen matrix. One extra
discipline: keep a dated issue log from minute one. The task plan explicitly
asks for "setup limitations and configuration differences that affect
comparability," and the inference lead's brief already flags that the
Qwen3.5-9B multimodal path in TRT-LLM is unverified. Expect friction; the
friction is data.

## Why friction is expected (say this in the meeting, it sounds like expertise)
The GB10 is sm_121 consumer-class Grace Blackwell. TensorRT-LLM's kernels and
release testing target datacenter GPUs (sm_100 Blackwell, Hopper). Support on
Spark is newer and thinner than vLLM's. Community benchmarks on this exact
box generally show vLLM ahead, because bandwidth-bound decode rewards
continuous batching over compiled kernels. Task 3's job is to verify or
refute that with our own numbers.

## A. Prestage (login node, zero GPU)

    export SCRATCH=$RCAC_SCRATCH
    export APPTAINER_CACHEDIR=$SCRATCH/apptainer
    apptainer pull $SCRATCH/trtllm.sif \
      docker://nvcr.io/nvidia/tensorrt-llm/release:latest
    # weights: reuse the same $SCRATCH/models/qwen3.5-9b from Task 2 —
    # same checkpoint requirement for engine comparability

## B. GPU session

    # 1. environment + issue log started
    nvidia-smi > issue_log.txt; date >> issue_log.txt

    # 2. serve via the OpenAI-compatible entrypoint (current TRT-LLM ships
    #    `trtllm-serve`, which handles engine build/load for supported models)
    apptainer exec --nv $SCRATCH/trtllm.sif \
      trtllm-serve $SCRATCH/models/qwen3.5-9b \
        --host 0.0.0.0 --port 8000 &
    # record: did it need an explicit conversion/build step? how long? -> log

    # 3. identical telemetry + identical shared client
    nvidia-smi dmon -s um -o T -f dmon_trt.log &
    python loadgen.py --base-url http://localhost:8000/v1 \
        --model <served-model-name> --engine trtllm \
        --mode closed --conc 1 4 8 --per-cell 18

    # 4. comparison uses BOTH engines' CSVs through one report:
    python report.py --csv results/results_vllm.csv results/results_trtllm.csv

## C. If the model is not supported on sm_121 (a real possibility)
That outcome still completes Task 3. Deliver:
1. the exact failure, versions, and error text (issue log)
2. which smaller/text-only model DOES serve (try the dense 4B candidate),
   with its numbers as the TRT-LLM datapoint
3. the comparability caveat stated plainly in the table

## Comparability checklist (put this at the top of the results writeup)
same checkpoint | same precision | same max context | same prompts |
same client + arrival process | same max_tokens | same GPU | versions pinned
Anything not identical gets a footnote, or the comparison is not honest.
