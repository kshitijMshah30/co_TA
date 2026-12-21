# Inference latency investigation

Date: 2026-11-11. Sources are local first-party benchmark artifacts and read-only inspection of the installed Rowdy runtime/cache. No production model or API contract has been changed by this investigation.

## Current conclusion

The current Gemma 4 31B W4A16 model cannot meet a five-second **full 300-token reply** target on the measured GB10 configuration. Its measured single-stream decode rate is 11.66–11.7 tokens/s, so decoding 299 tokens after the first token alone takes about 25.6 seconds. A representative 2k-token prompt adds about 2.7 seconds of time to first token. Gateway overhead cannot remove this model/hardware limit. [Production recipe and measurements](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/quant_qlora/quant_compare/deployment_note.md:34), [raw quantized-model run](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/quant_qlora/quant_compare/results/quant.json).

A viable **single-request** candidate exists: cached Qwen3.6-35B-A3B NVFP4, thinking off, MTP 0. A historical one-student probe generated 284 tokens in 3.5942 s with a 231-token prompt; its two measured requests sustained 78.684 output tokens/s overall. This is useful evidence for testing, not proof for the contract's 1,500–3,000-token prompts or its p95. A new bounded, isolated experiment is Slurm job **1197**, using that exact cached revision and the previously validated gateway snapshot. [One-student raw records](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/results/ece2k7-20261018/stress/q36a3b-nvfp4-base.off.mtp0/20261019T014412/steps/001-students1/records.jsonl), [stress steps](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/results/ece2k7-20261018/stress/q36a3b-nvfp4-base.off.mtp0/20261019T014412/steps.csv).

No existing eligible eight-student configuration proves the target. The API contract specifies prompt size and p95 latency but leaves concurrency/arrival rate unspecified; that operating condition needs an explicit deployment decision. [Contract §2](/Users/vishy/Desktop/AI_ECE_Tutor/co_TA/API_CONTRACT.md:139).

## What the prior latency numbers actually measured

The October evaluation used eight concurrent students, variable-length naturally terminating answers, prefix caching disabled, and a provisional **30 s p90 full-answer** target. Consequently, its full-answer p90 is neither a fixed-300-token timing nor the API contract's five-second p95. [Evaluation protocol](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/results/ece2k7-20261018/README.md:22).

The table below summarizes raw successful thinking-off baseline records; near-300 ranges include responses with 275–325 output tokens. Median decode speed uses records with at least 100 answer tokens and the benchmark's `(output_tokens - 1) / (total_s - ttft_s)` convention. [Metric definition](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/loadgen/README.md:46).

| Model, eight concurrent students | Correct / 72 | Full-answer p90 | Median decode | Observed near-300 full latency |
| --- | ---: | ---: | ---: | --- |
| Current Gemma 31B W4A16 | 69 | 25.05 s | 9.85 tok/s | 298 tokens: 31.071 s; 324: 33.990 s |
| Ornith 9B NVFP4, MTP 0 | 68 | 9.64 s | 28.88 tok/s | roughly 9.4–10.8 s |
| Qwen3.6 A3B NVFP4, MTP 0 | 72 | 14.19 s | 34.56 tok/s | 22 replies: 6.571–9.505 s |
| Gemma E2B base | 45 | 11.85 s | 47.74 tok/s | roughly 5.9–6.8 s |

Sources: [final-answer scores and exact run paths](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/results/ece2k7-20261018/scores.csv), [Gemma records](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/results/ece2k7-20261018/runs/gemma431b-w4a16-base.off.mtp0/eval-20261018T224310278507/records.jsonl), [Ornith records](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/results/ece2k7-20261018/runs/ornith9b-nvfp4-base.off.mtp0/eval-20261018T233014206550/records.jsonl), [Qwen records](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/results/ece2k7-20261018/runs/q36a3b-nvfp4-base.off.mtp0/eval-20261019T012307092835/records.jsonl), [E2B records](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/results/ece2k7-20261018/runs/gemma4e2b-bf16-base.off.mtp0/eval-20261018T215133189325/records.jsonl).

The apparently fast E2B adapter is not a credible quality-preserving shortcut: its 3.73 s full-answer p90 accompanies 10/72 final-answer correctness, a capped looping answer, and an audit reporting contradictory explanations and incorrect oscilloscope advice. Final-answer grades do not validate tutoring explanations for any model. [Completed benchmark and quality limitations](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/results/ece2k7-20261018/BENCHMARK_SUMMARY.md), [answer audit](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/results/ece2k7-20261018/baseline_error_examples.md).

## Why the Qwen candidate deserves a focused test

The Qwen model's one-student stress records are materially faster than its eight-student results:

| Concurrent students | Measured output throughput per student | Full-answer p90 |
| ---: | ---: | ---: |
| 1 | 78.684 tok/s | 3.4853 s |
| 2 | 51.608 tok/s | 5.7888 s |
| 4 | 37.344 tok/s | 10.5664 s |
| 8 | 30.648 tok/s | 11.7390 s |

These are natural answers to the first benchmark questions, two measured questions per student; the one-student prompts contain 195 and 231 tokens, and outputs contain 196 and 284 tokens. They are not representative 2k prompts or fixed-length replies. [Settings](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/results/ece2k7-20261018/stress/q36a3b-nvfp4-base.off.mtp0/20261019T014412/summary.json), [steps](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/results/ece2k7-20261018/stress/q36a3b-nvfp4-base.off.mtp0/20261019T014412/steps.csv), [one-student records](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/results/ece2k7-20261018/stress/q36a3b-nvfp4-base.off.mtp0/20261019T014412/steps/001-students1/records.jsonl).

Its final-answer quality evidence is stronger than the existing production model on this stored lab-aligned set: Qwen scored 72/72 greedy and 212/216 (98.15%) across three model-card-sampling seeds; current Gemma W4A16 scored 69/72 greedy. This does not establish equivalent tutoring-policy behavior or explanation quality. [Results](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/results/ece2k7-20261018/RESULTS.md), [sampling confirmation](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/results/ece2k7-20261018/BENCHMARK_SUMMARY.md).

Read-only SSH on 2026-11-11 verified the gateway catalog's exact Qwen revision `1355db6a052410cfd62085d94b58866fd0f2c3c5`, three resolving safetensors shards, tokenizer, and chat template are cached. Its text configuration declares 262144 positions, 256 experts with eight selected per token, and one MTP layer. The test keeps context at the catalog's 16384 and does not enable MTP. [Validated inventory](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/results/ece2k7-20261018/inventory_validated.json), [catalog](/Users/vishy/Desktop/AI_ECE_Tutor/co_TA/Inference/models.yaml).

## Speculative decoding is currently diagnostic

For Qwen at eight students, measured MTP depths 1/2/3 raised median decode speed to about 44.85/50.00/52.99 tok/s. Near-300-token depth-3 answers still took about 5.1–7.6 s. Exact greedy agreement with MTP 0 was 0%/4%/6%; all three depths fail the sweep's unchanged strict agreement gate. Ornith's faster speculative depths also fail that gate. They cannot be silently enabled as a correctness-preserving fix. [Qwen depth selection and exact run paths](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/results/ece2k7-20261018/mtp_best_q36a3b-nvfp4-base.json), [Ornith depth selection](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/results/ece2k7-20261018/mtp_best_ornith9b-nvfp4-base.json), [strict gate](/Users/vishy/Desktop/AI_ECE_Tutor/Model_Benchmarks/sweep/README.md:76).

## Targeted experiment

One temporary job, 1197, requests one exclusive GB10 and 20 CPUs for at most 15 minutes. It leaves production sources/configuration untouched, reuses the previously uploaded gateway snapshot, binds only to loopback, uses cached checkpoints offline, and records/cleans its own processes. Evidence directory: `/scratch/rowdy/gopal21/co_ta_gateway_latency.qp1Zp1dL`. Its current scheduler state is **PENDING (Resources)**, with estimated start **2026-11-11 16:19:26 Eastern**; all usable GB10 nodes are occupied by another existing allocation. No measurements from this new job exist yet, and no other user's job has been changed.

Planned protocol:

- Qwen3.6 A3B NVFP4, exact pinned catalog revision, thinking off, MTP 0, 16384 context, existing catalog flags.
- Chat-template-tokenized prompts of exactly 1500, 2250, and 3000 tokens; server usage must confirm each target.
- `min_tokens=max_tokens=300`; server usage must confirm exactly 300 output tokens. Installed vLLM 0.30's `ChatCompletionRequest` declares `min_tokens` and passes it to `SamplingParams` (installed `chat_completion/protocol.py`, lines 275 and 745).
- Twenty-four measured requests at concurrency one and twenty-four at concurrency eight, budget permitting. Unmeasured warmups are excluded.
- Shared synthetic context after warmup versus a unique context identifier near the beginning of each user message; actual cache-token metadata retained where available. The system prompt remains shared.
- A small balanced direct-backend/proxy comparison if runtime permits; it does not duplicate the full workload.
- Empirical p95 by linear interpolation at sorted position `(n-1)*0.95`, with exact sample counts and all per-request latencies, usage, errors, and finish reasons retained. This is a feasibility sample, not a population confidence guarantee.
- Forced-length replies are performance probes. Existing same-checkpoint evaluation supplies the separate quality evidence; these capped synthetic outputs do not revalidate tutoring quality.

The operating decision follows the result: if only concurrency one meets five seconds, the deployment must explicitly choose an appropriate model/replica budget and admitted workload or negotiate the latency/load target. Streaming can improve perceived responsiveness but does not make a full 300-token non-streaming reply finish sooner. No contract edit or production model swap is justified by a short-answer smoke test alone.
