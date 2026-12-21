## Startup vs warm, and peak memory

| engine | cold start to ready (s) | first request after start: TTFT / total (s) | warm short: TTFT / total (s) | peak engine GPU mem (GiB) | peak host mem used (GiB) | peak power (W) |
|---|---|---|---|---|---|---|
| vLLM | 131 | 0.97 / 1.24 | 0.02 / 0.28 | 10.2 | 21.7 | 50 |
| TRT-engine | 60 | 1.10 / 1.19 | 0.02 / 0.13 | 13.4 | 25.6 | 40 |

## Single-request profiles (warm median of 3; temperature 0)

| engine | prompt | input tok | output tok | TTFT (s) | total (s) | decode tok/s | GPU util mean % | engine mem (GiB) |
|---|---|---|---|---|---|---|---|---|
| vLLM | short | 52 | 48 | 0.02 | 0.28 | 177.4 | 72 | 10.2 |
| vLLM | code | 71 | 256 | 0.02 | 1.45 | 178.3 | 80 | 10.2 |
| vLLM | long | 6904 | 128 | 0.04 | 0.78 | 170.9 | 68 | 10.2 |
| TRT-engine | short | 52 | 18 | 0.02 | 0.13 | 153.3 | 39 | 13.4 |
| TRT-engine | code | 71 | 256 | 0.02 | 1.53 | 168.5 | 89 | 13.4 |
| TRT-engine | long | 6904 | 128 | 0.06 | 0.86 | 157.4 | 77 | 13.4 |

## Closed loop: time to first token vs full 120-token answer

| engine | workload | conc | n | err | TTFT p50 / p95 (s) | total p50 / p95 (s) | measured throughput (tok/s) | TTFT p95 < 3 s | total p95 < 3 s |
|---|---|---|---|---|---|---|---|---|---|
| vLLM | ctx2k | 1 | 18 | 0 | 0.03 / 0.03 | 0.70 / 0.71 | 162 | PASS | PASS |
| vLLM | ctx2k | 4 | 18 | 0 | 0.03 / 0.05 | 0.59 / 0.67 | 716 | PASS | PASS |
| vLLM | ctx2k | 8 | 18 | 0 | 0.05 / 0.08 | 0.53 / 0.75 | 1305 | PASS | PASS |
| vLLM | ctx4k | 1 | 18 | 0 | 0.03 / 0.04 | 0.65 / 0.73 | 164 | PASS | PASS |
| vLLM | ctx4k | 4 | 18 | 0 | 0.04 / 0.07 | 0.68 / 0.71 | 684 | PASS | PASS |
| vLLM | ctx4k | 8 | 18 | 0 | 0.06 / 0.11 | 0.59 / 0.82 | 1206 | PASS | PASS |
| vLLM | ctx8k | 1 | 18 | 0 | 0.05 / 0.06 | 0.73 / 0.77 | 153 | PASS | PASS |
| vLLM | ctx8k | 4 | 18 | 0 | 0.06 / 0.11 | 0.65 / 0.76 | 608 | PASS | PASS |
| vLLM | ctx8k | 8 | 18 | 0 | 0.07 / 0.20 | 0.84 / 0.99 | 1073 | PASS | PASS |
| TRT-engine | ctx2k | 1 | 18 | 0 | 0.03 / 0.04 | 0.57 / 0.75 | 146 | PASS | PASS |
| TRT-engine | ctx2k | 4 | 18 | 0 | 0.05 / 0.09 | 0.58 / 0.77 | 630 | PASS | PASS |
| TRT-engine | ctx2k | 8 | 18 | 0 | 0.07 / 0.15 | 0.62 / 0.85 | 1157 | PASS | PASS |
| TRT-engine | ctx4k | 1 | 18 | 0 | 0.05 / 0.05 | 0.55 / 0.78 | 148 | PASS | PASS |
| TRT-engine | ctx4k | 4 | 18 | 0 | 0.06 / 0.12 | 0.75 / 0.82 | 588 | PASS | PASS |
| TRT-engine | ctx4k | 8 | 18 | 0 | 0.09 / 0.22 | 0.81 / 0.95 | 1054 | PASS | PASS |
| TRT-engine | ctx8k | 1 | 18 | 0 | 0.07 / 0.07 | 0.59 / 0.83 | 137 | PASS | PASS |
| TRT-engine | ctx8k | 4 | 18 | 0 | 0.09 / 0.22 | 0.74 / 0.87 | 504 | PASS | PASS |
| TRT-engine | ctx8k | 8 | 18 | 0 | 0.18 / 0.38 | 0.90 / 1.17 | 873 | PASS | PASS |

## Open loop (Poisson arrivals, ctx4k): where waiting takes off

| engine | arrival rate (req/s) | n | err | TTFT p50 / p95 (s) | total p50 / p95 (s) |
|---|---|---|---|---|---|
| vLLM | 1 | 52 | 0 | 0.04 / 0.05 | 0.66 / 0.73 |
| vLLM | 2 | 100 | 0 | 0.04 / 0.05 | 0.68 / 0.71 |
| vLLM | 4 | 155 | 0 | 0.05 / 0.06 | 0.68 / 0.74 |
| vLLM | 8 | 378 | 0 | 0.05 / 0.07 | 0.71 / 0.81 |
| TRT-engine | 1 | 55 | 0 | 0.04 / 0.05 | 0.74 / 0.78 |
| TRT-engine | 2 | 94 | 0 | 0.04 / 0.05 | 0.68 / 0.78 |
| TRT-engine | 4 | 171 | 0 | 0.05 / 0.07 | 0.75 / 0.79 |
| TRT-engine | 8 | 336 | 0 | 0.05 / 0.09 | 0.77 / 0.85 |
