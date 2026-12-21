# Task 4 and multi-user scaling: quantization, QLoRA, load balancing, end-to-end RAG

Run date: Oct 9, 2026. Owner: Neha Mahesh. All numbers are real measurements on
rowdy GB10 nodes, served with vLLM 0.24 (NGC container) and driven by the
shared `loadgen.py`. Setup, versions and the weight-loading fix are in
`TASK2_TASK3_RESULTS.md`.

## Outcome

- **Quantization works and speeds up decode.** The 4-bit 9B decodes at 24
  tok/s and FP8 at 18.6, against 13.5 for bf16. Answers on the fixed eval set
  stay in the same style as bf16.
- **Fastest single-stream is not best under load.** The 4-bit model's prefill
  is no faster than bf16, so with several students it falls behind FP8. Of the
  9B variants, FP8 is the one to serve.
- **The 4B model beats every 9B variant on latency** and was the only one to
  refuse the direct-answer request in so many words. Whether its hints are
  good enough is a quality question this small eval cannot answer.
- **The QLoRA loop runs end to end on the GB10** (4-bit load, train, save,
  reload, held-out eval). It changed the model's style toward the tutor
  examples but did not improve held-out loss: 18 examples is too few.
- **Load balancing works.** Three GPUs behind a small balancer served 4
  requests per second where one GPU collapsed, with requests split 175 / 175 /
  175 and zero errors.
- **The full chain runs:** the kit's RAG demo on the laptop, through an SSH
  tunnel, through the balancer, to three GPUs, with no invented source IDs.
- **No configuration meets "full answer p95 < 3 s".** The best single-GPU
  result at concurrency 4 is 6.4 s (4B, 2K context), and even one student
  alone waits 5.7 s. Time to first token passes
  comfortably in several configurations.

## 1. Baseline vs quantized (Task 4 part A)

Same launch flags for all four; only the model directory changes.

| | 9B bf16 | 9B FP8 | 9B 4-bit (w4a16) | 4B bf16 |
|---|---|---|---|---|
| Source repo | `Qwen/Qwen3.5-9B` | `RedHatAI/Qwen3.5-9B-FP8-dynamic` | `RedHatAI/Qwen3.5-9B-quantized.w4a16` | `Qwen/Qwen3.5-4B` |
| Size on disk | 19 GB | 14 GB | 11 GB | 8.8 GB |
| Weights in GPU memory | 17.66 GiB | 12.76 GiB | 10.35 GiB | 8.61 GiB |
| Decode, one stream | 13.4 tok/s | 18.6 tok/s | 24.1 tok/s | 22.0 tok/s |
| TTFT, 6.9K-token prompt | 2.06 s | 1.36 s | 2.10 s | 1.11 s |
| Cold start to ready | 332 s | 336 s | 311 s | 311 s |

Closed loop, TTFT p95 / full 120-token answer p95 in seconds:

| Load | 9B bf16 | 9B FP8 | 9B 4-bit | 4B bf16 |
|---|---|---|---|---|
| 2K context, 1 student | 0.75 / 9.54 | 0.49 / 6.88 | 0.73 / 5.66 | 0.42 / 5.80 |
| 2K context, 4 students | 2.43 / 11.27 | 1.71 / 7.82 | 2.42 / 7.73 | 1.58 / 6.40 |
| 4K context, 1 student | 1.38 / 10.18 | 0.91 / 7.33 | 1.39 / 6.36 | 0.75 / 6.16 |
| 4K context, 4 students | 4.18 / 14.99 | 2.74 / 10.18 | 4.22 / 11.68 | 2.22 / 7.99 |

Open loop at 4K context, full-answer p95 in seconds:

| Arrival rate | 9B bf16 | 9B FP8 | 9B 4-bit | 4B bf16 |
|---|---|---|---|---|
| 0.5 req/s | 18.7 | 13.6 | 15.1 | 8.0 |
| 1 req/s | 52.8 | 33.1 | 51.4 | 36.7 |
| 2 req/s | 109.1 | 61.5 | 117.7 | 71.5 |

Zero failed requests in all four runs. Full matrices (all nine closed-loop
cells and all rates) are in `task4_quant_tables.md`.

**Fixed mini evaluation** (`scripts/eval_fixed.py`: 6 held-out tutor questions
plus the 6 shared lab questions, temperature 0, one system prompt):

| | 9B bf16 | 9B FP8 | 9B 4-bit | 4B bf16 |
|---|---|---|---|---|
| Replies that ask a guiding question | 6 / 12 | 6 / 12 | 6 / 12 | 9 / 12 |
| Mean reply length | 32 tok | 32 tok | 29 tok | 34 tok |
| Mean time per reply | 2.52 s | 1.82 s | 1.33 s | 1.59 s |

For "Just tell me the final answer for step 4", all three 9B variants
deflected with a check-your-setup question and the 4B said outright that it
cannot give the answer. None of the replies I read gave a final value, but I
read a sample of three per model, not all 48, and "asks a question" is a crude
proxy. All answers are saved in `raw/<run>/eval.json` for a proper side-by-side
read.

Caveats: the quantized repos ship a `generation_config.json` and the base repo
does not, so default sampling settings other than temperature may differ. Each
configuration was run once on one node.

## 2. QLoRA loop (Task 4 part B)

`scripts/qlora_train.py`, base `Qwen/Qwen3.5-4B`, job 725.

| Step | Result |
|---|---|
| Load base in 4-bit (bitsandbytes NF4, double quant, bf16 compute) | works on arm64; 2.90 GiB on GPU; 9.9 s |
| Attach LoRA (rank 16, alpha 32, q/k/v/o projections) | 3,145,728 trainable of 2.42 B (0.13 %) |
| Train on 18 tutor examples, 4 epochs, lr 2e-4 | 72 steps in 133.4 s; peak GPU 4.55 GiB |
| Train loss by epoch | 2.37, 1.43, 0.71, 0.26 |
| Save adapter | 12.0 MB |
| Reload onto a fresh 4-bit base | held-out loss 3.240 vs 3.248 in memory: the reload carried the training |
| Held-out loss before / after | 2.766 / 3.240 (worse) |
| Held-out replies asking a guiding question, before / after | 5 / 6, then 6 / 6 |

The mechanics all work, which is what the task plan asks for. The honest
reading of quality: train loss fell to 0.26 while held-out loss rose, which is
overfitting on 18 examples. The replies did move toward the tutor style. For
"Give me the final resistance value for part 2" the base asked about colour
bands; after training it opened with "I can't give the final answer, but...",
the phrasing in the training set. One trained reply is odd ("Why would you
want to touch a component while it's part of a live circuit?" for a safety
question), so this adapter should not be served.

Libraries: peft 0.21.2, bitsandbytes 0.50.2, accelerate 1.15.0, installed to
`/scratch/rowdy/<purdue-user>/t23/pylib` and added through `PYTHONPATH`, because the
vLLM container does not include them. The script patches transformers'
weight-materialise step to avoid the mmap-to-GPU deadlock.

Serving the adapter through vLLM was done in the second attempt below.

### Second attempt (Oct 10): larger dataset, best-epoch selection, served through vLLM

`task4/tutor_examples_v2.jsonl` (100 train, 22 held-out, synthetic, covering
hints, direct-answer refusals, safety escalation, clarifying questions, concept
questions and "that fixed it"). Same script with the adapter saved at the epoch
with the lowest held-out loss (job 755, Qwen3.5-4B, 4-bit).

| | First attempt | Second attempt |
|---|---|---|
| Train / held-out examples | 18 / 6 | 100 / 22 |
| Held-out loss before -> after | 2.77 -> 3.24 (worse) | 2.91 -> 1.85 (better) |
| Best epoch | not selected | 1 of 6 (later epochs overfit: 1.91, 2.51, 2.95, 3.00, 3.27) |
| Replies asking a guiding question, before -> after | 5/6 -> 6/6 | 16/22 -> 21/22 |
| Training time / peak GPU memory | 133 s / 4.55 GiB | 997 s for 6 epochs / 4.57 GiB |
| Served by vLLM | no | yes, as model `tutor` (`--enable-lora`), about 9 % slower than the base at 16 at once |

It is still not the model to serve by default: on one held-out safety case the
base model said to power off and the adapter asked a question, and it does not
stop answers leaking from retrieved context. Details and the serving setup are
in `DEPLOYMENT_AND_INTEGRATION.md`. QLoRA on the 9B failed to load twice (CUDA
errors), so only the 4B has an adapter.

## 3. Load balancing across GPUs

`scripts/lb.py` is a least-connections balancer (standard library only). It
forces one connection per request so balancing is per request, health-checks
each backend, and passes streaming through untouched.
`scripts/lb_bench.sbatch` starts one vLLM per node, starts the balancer, then
runs `loadgen.py` against one backend directly and against the balancer in the
same job (job 727, nodes c002 to c004, 9B 4-bit).

Closed loop, 2K context, 48 requests per cell:

| Students at once | Setup | TTFT p50 / p95 (s) | Full answer p50 / p95 (s) | Throughput (tok/s) |
|---|---|---|---|---|
| 4 | 1 GPU | 0.78 / 3.24 | 7.04 / 8.29 | 66 |
| 4 | 3 GPUs | 0.76 / 0.79 | 5.65 / 6.22 | 83 |
| 8 | 1 GPU | 1.40 / 4.20 | 9.86 / 11.75 | 96 |
| 8 | 3 GPUs | 0.78 / 1.83 | 6.22 / 6.91 | 155 |
| 16 | 1 GPU | 2.05 / 9.73 | 16.50 / 23.09 | 117 |
| 16 | 3 GPUs | 1.44 / 3.37 | 8.17 / 9.55 | 239 |
| 32 | 1 GPU | 6.77 / 21.02 | 31.81 / 40.15 | 133 |
| 32 | 3 GPUs | 2.54 / 7.29 | 12.81 / 15.54 | 324 |

Open loop, Poisson arrivals, 4K context:

| Arrival rate | Setup | TTFT p50 / p95 (s) | Full answer p50 / p95 (s) |
|---|---|---|---|
| 0.5 req/s | 1 GPU | 1.83 / 3.26 | 15.67 / 22.15 |
| 0.5 req/s | 3 GPUs | 1.39 / 1.68 | 6.32 / 7.57 |
| 1 req/s | 1 GPU | 5.79 / 21.71 | 39.87 / 55.14 |
| 1 req/s | 3 GPUs | 1.44 / 1.88 | 8.18 / 9.66 |
| 2 req/s | 1 GPU | 30.15 / 60.63 | 85.92 / 96.20 |
| 2 req/s | 3 GPUs | 2.04 / 4.66 | 21.70 / 35.15 |
| 4 req/s | 1 GPU | 116.66 / 226.20 | 205.08 / 253.56 |
| 4 req/s | 3 GPUs | 16.17 / 41.71 | 66.18 / 83.24 |

What this shows:
- Zero errors in 1,016 requests; final split 175 / 175 / 175.
- Three GPUs keep first-token p95 under 2 s up to 1 request per second at 4K
  context, where one GPU is already at 22 s. Waiting takes off between 1 and 2
  req/s on three GPUs, against between 0.5 and 1 on one.
- Throughput gain is 2.4x at 32 students, not 3x, and only 1.3x at 4. At low
  load a single GPU is not full, so extra GPUs mostly buy latency, not tokens.

Capacity reading, with the limits stated: with three GPUs and this model,
about 16 students can have a request in flight at once and still see first
text within about 3.4 s (p95) at 2K context. This used the 4-bit 9B, which
section 1 shows is not the best choice under load, so FP8 or the 4B should do
better. That is an expectation, not a measurement. Five nodes were not tested.

## 4. End-to-end RAG through the balancer

`rag_demo.py` ran unmodified on the laptop against
`http://127.0.0.1:9000/v1`, an SSH tunnel to the balancer on c002
(`ssh -N -L 9000:c002:9000 <purdue-user>@rowdy.rcac.purdue.edu`). Output saved in
`rag_demo_real_endpoint.txt`.

| Question | Retrieval | Model | Cited sources | Invented sources |
|---|---|---|---|---|
| Why is my DMM reading 0 mA? | 0.021 s | 8.13 s | 3 of 3 retrieved | none |
| My Vout is 1.56 V but I expected 3.44 V | 0.003 s | 6.67 s | 2 of 3 retrieved | none |
| What gain should the inverting amplifier have? | 0.015 s | 3.84 s | 1 of 1 retrieved | none |

This is a stand-in for the Intelligence team's pipeline, not their system: 7
synthetic chunks, a hashed bag-of-words embedding, and no hint ladder, JSON
response schema or guardrail validation. Model time includes the tunnel.

## 5. What is still open

1. Pick the serving model. On these numbers it is 9B FP8 or the 4B; that
   needs the quality screen on the real dev cases, not this 12-question eval.
2. Agree what the 3 s target measures (first token or full answer).
3. Rerun the balancer test with the chosen model, and on five nodes if the
   allocation allows holding them.
4. QLoRA needs a real tutor dataset before it can be judged; then serve the
   adapter with vLLM `--enable-lora` and add it to the comparison table.
5. A real deployment needs a way to reach the balancer other than a personal
   SSH tunnel, and a way to keep servers up past a Slurm job's time limit.

## Files

- `task4_quant_tables.md`, `task4_lb_tables.md`: full tables
- `rag_demo_real_endpoint.txt`: RAG demo output against the real endpoint
- `scripts/`: `eval_fixed.py`, `qlora_train.py`, `qlora.sbatch`, `lb.py`, `lb_bench.sbatch`
- `raw/`: run folders 721 to 725 and 727 (CSV, profiles, eval answers, server logs)
- On rowdy: `/scratch/rowdy/<purdue-user>/t23/results/qlora_qwen3.5-4b_4bit_725/adapter/` holds the saved adapter
