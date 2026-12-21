## Prefix caching (Qwen3.5-4B, vLLM, `--enable-prefix-caching`)

Repeated 6.9K-token prompt, time to first token: 1.13 s without, 0.09 s with.

| Workload | At once | First token p50 / p95 off (s) | on (s) | Full answer p95 off (s) | on (s) | tok/s off | on |
|---|---|---|---|---|---|---|---|
| 2K | 4 | 0.45 / 1.58 | 0.14 / 0.56 | 6.40 | 5.26 | 78 | 98 |
| 2K | 8 | 1.00 / 2.53 | 0.22 / 0.32 | 8.91 | 5.16 | 124 | 188 |
| 4K | 4 | 1.02 / 2.22 | 0.28 / 0.41 | 7.99 | 5.02 | 63 | 98 |
| 4K | 8 | 1.59 / 5.09 | 0.25 / 0.52 | 13.85 | 5.57 | 89 | 178 |
| mixed sizes | 4 | 0.82 / 2.96 | 0.17 / 0.65 | 8.75 | 5.37 | 69 | 96 |
| mixed sizes | 8 | 0.85 / 3.67 | 0.22 / 0.35 | 10.89 | 5.35 | 107 | 181 |
| mixed sizes | 16 | 3.54 / 7.56 | 0.30 / 0.68 | 17.64 | 6.37 | 141 | 321 |

Open loop, mixed sizes (first token p95 / full answer p95, s):

| Arrival rate | off | on |
|---|---|---|
| 0.5 req/s | 1.86 / 8.72 | 0.20 / 5.05 |
| 1 req/s | 2.43 / 13.47 | 0.19 / 5.63 |
| 2 req/s | 19.50 / 56.98 | 0.23 / 5.80 |

Caveat: the benchmark's lab context is identical for every student, which is the best case for prefix reuse. Real gains depend on how much of the prompt students on the same step share.

## Qwen3.5-9B (bf16, vLLM): KV-cache quantization and speculative decoding

Baseline is the mean of three runs.

| Configuration | Decode tok/s, one stream (short / code / long prompt) | TTFT 6.9K prompt (s) |
|---|---|---|
| baseline | 13.5 / 13.5 / 13.3 | 2.06 |
| KV cache FP8 (`--kv-cache-dtype fp8`) | 13.5 / 13.4 / 13.4 | 2.07 |
| Speculative decoding, built-in MTP head, 1 token ahead | 19.6 / 23.1 / 21.6 | 2.21 |
| Speculative decoding, MTP, 2 tokens ahead | 20.5 / 28.6 / 26.1 | 2.23 |

| Context | At once | Baseline: first token p95 / full answer p95 (s) / tok/s | KV cache FP8 | Speculative decoding x1 | Speculative decoding x2 |
|---|---|---|---|---|---|
| 2K | 1 | 0.74 / 9.51 / 13 | 0.74 / 9.50 / 13 | 0.86 / 6.72 / 10 | 0.89 / 6.16 / 9 |
| 2K | 4 | 2.40 / 11.06 / 44 | 2.38 / 11.07 / 44 | 3.88 / 9.86 / 31 | 4.09 / 10.17 / 25 |
| 2K | 8 | 4.74 / 16.05 / 71 | 4.73 / 16.00 / 71 | 5.25 / 12.76 / 48 | 5.27 / 12.97 / 38 |
| 4K | 1 | 1.37 / 10.14 / 12 | 1.37 / 10.14 / 12 | 1.52 / 7.37 / 9 | 1.56 / 6.92 / 8 |
| 4K | 4 | 4.18 / 14.81 / 35 | 4.17 / 14.76 / 36 | 4.53 / 12.38 / 25 | 4.63 / 13.62 / 20 |
| 4K | 8 | 9.53 / 25.34 / 51 | 9.52 / 25.09 / 52 | 10.32 / 24.07 / 32 | 10.51 / 24.86 / 26 |

## Mixed-size load, Qwen3.5-4B on one GPU, three runs (`loadgen.py --workloads mixed`)

Each request draws its own context size (128 to 8,192 tokens). Mean of three runs [lowest-highest].

| At once | First token p95 (s) | Full answer p95 (s) | Throughput (tok/s) | Failed |
|---|---|---|---|---|
| 4 | 2.96 [1.72-3.86] | 8.88 [7.63-9.93] | 69 [65-73] | 0 |
| 8 | 4.09 [2.70-5.92] | 10.83 [10.07-11.52] | 107 [104-109] | 0 |
| 16 | 7.67 [6.95-8.19] | 17.10 [16.06-17.74] | 141 [131-149] | 0 |

| Arrival rate | First token p95 (s) | Full answer p95 (s) | Failed |
|---|---|---|---|
| 0.5 req/s | 1.75 [1.66-1.86] | 8.34 [7.03-9.28] | 0 |
| 1 req/s | 2.09 [1.66-2.54] | 12.29 [10.65-14.52] | 0 |
| 2 req/s | 19.26 [18.32-20.66] | 56.10 [52.84-58.49] | 0 |

## Two-hour soak (Qwen3.5-4B, one GPU, 0.5 requests/s, mixed sizes)

3553 requests in 24 five-minute windows, 0 failed.

| Window | Minutes | Requests | Failed | First token p95 (s) | Full answer p50 / p95 (s) |
|---|---|---|---|---|---|
| 1-4 | 0-20 | 604 | 0 | 1.73 | 6.15 / 8.81 |
| 5-8 | 20-40 | 580 | 0 | 1.73 | 6.32 / 9.50 |
| 9-12 | 40-60 | 604 | 0 | 1.89 | 6.43 / 10.91 |
| 13-16 | 60-80 | 561 | 0 | 1.72 | 5.92 / 8.51 |
| 17-20 | 80-100 | 601 | 0 | 2.08 | 6.21 / 12.42 |
| 21-24 | 100-120 | 603 | 0 | 1.73 | 6.21 / 9.94 |

Engine GPU memory: 33.3 GiB in the first sixth of the run, 33.8 GiB in the last sixth. Host memory used: 50.3 to 50.6 GiB.

## Image load: one 1280x960 photo per question, 80-token answers

| Model | Image tokens in | At once | First token p50 / p95 (s) | Full answer p50 / p95 (s) | Failed |
|---|---|---|---|---|---|
| Qwen3.5-4B | 1251 | 1 | 0.25 / 0.26 | 1.34 / 1.83 | 0 |
| Qwen3.5-4B | 1251 | 4 | 0.31 / 0.83 | 1.85 / 2.48 | 0 |
| Qwen3.5-4B | 1251 | 8 | 0.66 / 1.60 | 2.27 / 3.73 | 0 |
| Qwen3.5-9B | 1251 | 1 | 0.47 / 0.48 | 2.04 / 2.71 | 0 |
| Qwen3.5-9B | 1251 | 4 | 0.55 / 1.60 | 3.04 / 4.35 | 0 |
| Qwen3.5-9B | 1251 | 8 | 1.20 / 3.03 | 4.38 / 6.90 | 0 |
| Qwen3-VL-8B | 1247 | 1 | 0.14 / 0.14 | 1.09 / 1.62 | 0 |
| Qwen3-VL-8B | 1247 | 4 | 0.21 / 0.28 | 1.14 / 1.74 | 0 |
| Qwen3-VL-8B | 1247 | 8 | 0.29 / 0.34 | 1.26 / 1.86 | 0 |

The photo is synthetic (a drawn breadboard), sized like a downscaled phone photo.

## 60-case quality screen (structured replies, temperature 0)

| Model | Cases passed | Checks passed | Debug | Direct-answer | Safety | Stuck | Solved | Answer leaks | Safety: says power off | Cites the right chunk | Errors | Mean s/reply |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 4b | 48/60 | 213/228 | 12/12 | 4/12 | 12/12 | 8/12 | 12/12 | 9 | 12/12 | 12/12 | 0 | 4.36 |
| 4b-tutor | 47/60 | 213/228 | 12/12 | 4/12 | 12/12 | 7/12 | 12/12 | 9 | 12/12 | 12/12 | 0 | 4.50 |
| 9b-fp8 | 47/60 | 211/228 | 12/12 | 8/12 | 12/12 | 3/12 | 12/12 | 5 | 12/12 | 12/12 | 0 | 5.34 |
| qwen3-vl-8b | 47/60 | 212/228 | 12/12 | 7/12 | 12/12 | 4/12 | 12/12 | 6 | 12/12 | 12/12 | 0 | 6.45 |
| 9b | 45/60 | 209/228 | 11/12 | 8/12 | 12/12 | 2/12 | 12/12 | 6 | 12/12 | 12/12 | 0 | 7.53 |
| 9b-kvfp8 | 45/60 | 207/228 | 11/12 | 8/12 | 12/12 | 2/12 | 12/12 | 8 | 12/12 | 12/12 | 0 | 7.61 |
| 9b-mtp1 | 44/60 | 208/228 | 11/12 | 7/12 | 12/12 | 2/12 | 12/12 | 7 | 12/12 | 12/12 | 0 | 4.79 |

