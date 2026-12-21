## Startup vs warm, and peak memory

| engine | cold start to ready (s) | first request after start: TTFT / total (s) | warm short: TTFT / total (s) | peak engine GPU mem (GiB) | peak host mem used (GiB) | peak power (W) |
|---|---|---|---|---|---|---|
| vllm | 332 | 1.07 / 5.68 | 0.11 / 4.73 | 35.7 | 52.4 | 101 |
| trtllm | 176 | 1.17 / 5.80 | 0.10 / 4.74 | 48.3 | 80.7 | 102 |
| pytorch | 45 | 1.68 / 7.52 | 0.22 / 6.00 | 21.0 | 34.5 | 69 |

## Single-request profiles (warm median of 3; temperature 0)

| engine | prompt | input tok | output tok | TTFT (s) | total (s) | decode tok/s | GPU util mean % | engine mem (GiB) |
|---|---|---|---|---|---|---|---|---|
| vllm | short | 35 | 63 | 0.11 | 4.73 | 13.4 | 94 | 35.7 |
| vllm | code | 54 | 256 | 0.11 | 19.13 | 13.4 | 95 | 35.7 |
| vllm | long | 6889 | 128 | 2.06 | 11.64 | 13.2 | 93 | 35.7 |
| trtllm | short | 35 | 64 | 0.10 | 4.74 | 13.6 | 90 | 45.7 |
| trtllm | code | 54 | 256 | 0.10 | 18.90 | 13.6 | 94 | 45.7 |
| trtllm | long | 6889 | 128 | 1.58 | 11.07 | 13.4 | 93 | 46.7 |
| pytorch | short | 35 | 64 | 0.22 | 6.00 | 10.9 | 87 | 17.0 |
| pytorch | code | 54 | 256 | 0.22 | 23.56 | 10.9 | 90 | 17.1 |
| pytorch | long | 6889 | 128 | 4.11 | 16.12 | 10.6 | 88 | 19.5 |

## Closed loop: time to first token vs full 120-token answer

| engine | workload | conc | n | err | TTFT p50 / p95 (s) | total p50 / p95 (s) | measured throughput (tok/s) | TTFT p95 < 3 s | total p95 < 3 s |
|---|---|---|---|---|---|---|---|---|---|
| vllm | ctx2k | 1 | 18 | 0 | 0.74 / 0.75 | 9.53 / 9.54 | 13 | PASS | FAIL |
| vllm | ctx2k | 4 | 18 | 0 | 1.84 / 2.43 | 11.16 / 11.27 | 43 | PASS | FAIL |
| vllm | ctx2k | 8 | 18 | 0 | 2.35 / 4.74 | 13.88 / 16.25 | 70 | FAIL | FAIL |
| vllm | ctx4k | 1 | 18 | 0 | 1.37 / 1.38 | 10.18 / 10.18 | 12 | PASS | FAIL |
| vllm | ctx4k | 4 | 18 | 0 | 2.66 / 4.18 | 13.76 / 14.99 | 35 | FAIL | FAIL |
| vllm | ctx4k | 8 | 18 | 0 | 3.00 / 9.52 | 18.99 / 25.50 | 51 | FAIL | FAIL |
| vllm | ctx8k | 1 | 18 | 0 | 2.73 / 2.73 | 11.60 / 11.61 | 10 | PASS | FAIL |
| vllm | ctx8k | 4 | 18 | 0 | 4.21 / 8.43 | 19.04 / 23.24 | 25 | FAIL | FAIL |
| vllm | ctx8k | 8 | 18 | 0 | 4.35 / 19.47 | 29.72 / 44.79 | 32 | FAIL | FAIL |
| trtllm | ctx2k | 1 | 18 | 0 | 0.60 / 0.61 | 9.28 / 9.30 | 13 | PASS | FAIL |
| trtllm | ctx2k | 4 | 18 | 0 | 2.04 / 2.16 | 10.21 / 10.31 | 47 | PASS | FAIL |
| trtllm | ctx2k | 8 | 18 | 0 | 3.85 / 3.89 | 12.28 / 12.32 | 80 | FAIL | FAIL |
| trtllm | ctx4k | 1 | 18 | 0 | 1.13 / 1.14 | 9.84 / 9.85 | 12 | PASS | FAIL |
| trtllm | ctx4k | 4 | 18 | 0 | 4.05 / 4.47 | 12.38 / 12.78 | 39 | FAIL | FAIL |
| trtllm | ctx4k | 8 | 18 | 0 | 4.09 / 6.97 | 16.69 / 16.74 | 60 | FAIL | FAIL |
| trtllm | ctx8k | 1 | 18 | 0 | 2.05 / 2.08 | 10.83 / 10.85 | 11 | PASS | FAIL |
| trtllm | ctx8k | 4 | 18 | 0 | 4.08 / 6.08 | 16.53 / 16.61 | 30 | FAIL | FAIL |
| trtllm | ctx8k | 8 | 18 | 0 | 6.05 / 14.16 | 25.05 / 33.18 | 39 | FAIL | FAIL |
| pytorch | ctx2k | 1 | 6 | 0 | 1.40 / 2.84 | 12.27 / 13.93 | 9 | PASS | FAIL |
| pytorch | ctx2k | 4 | 6 | 0 | 26.52 / 39.30 | 37.66 / 50.17 | 13 | FAIL | FAIL |
| pytorch | ctx2k | 8 | 6 | 0 | 26.04 / 63.71 | 36.99 / 78.81 | 22 | FAIL | FAIL |
| pytorch | ctx4k | 1 | 6 | 0 | 2.69 / 2.75 | 13.65 / 13.76 | 9 | PASS | FAIL |
| pytorch | ctx4k | 4 | 6 | 0 | 30.04 / 43.65 | 41.00 / 54.60 | 12 | FAIL | FAIL |
| pytorch | ctx4k | 8 | 6 | 0 | 30.11 / 71.04 | 41.06 / 82.03 | 20 | FAIL | FAIL |
| pytorch | ctx8k | 1 | 6 | 0 | 5.42 / 5.61 | 16.64 / 16.84 | 7 | FAIL | FAIL |
| pytorch | ctx8k | 4 | 6 | 0 | 38.80 / 55.39 | 50.01 / 66.61 | 10 | FAIL | FAIL |
| pytorch | ctx8k | 8 | 6 | 0 | 38.65 / 84.64 | 46.01 / 95.88 | 16 | FAIL | FAIL |

## Open loop (Poisson arrivals, ctx4k): where waiting takes off

| engine | arrival rate (req/s) | n | err | TTFT p50 / p95 (s) | total p50 / p95 (s) |
|---|---|---|---|---|---|
| vllm | 0.25 | 10 | 0 | 1.50 / 1.97 | 11.37 / 14.02 |
| vllm | 0.5 | 16 | 0 | 2.12 / 3.72 | 15.83 / 18.74 |
| vllm | 1 | 35 | 0 | 3.56 / 9.12 | 39.00 / 52.81 |
| vllm | 2 | 81 | 0 | 35.63 / 78.27 | 101.33 / 109.07 |
| trtllm | 0.25 | 10 | 0 | 1.28 / 1.74 | 11.59 / 13.73 |
| trtllm | 0.5 | 20 | 0 | 1.33 / 3.75 | 15.07 / 19.02 |
| trtllm | 1 | 53 | 0 | 18.28 / 37.27 | 41.13 / 50.94 |
| trtllm | 2 | 89 | 0 | 43.81 / 88.45 | 64.51 / 100.50 |
| pytorch | 0.1 | 3 | 0 | 16.34 / 18.19 | 27.29 / 29.15 |
| pytorch | 0.2 | 15 | 0 | 80.41 / 148.85 | 91.37 / 159.83 |

## One-image requests (448x448 PNG, 48 output tokens)

| engine | input tok | first: TTFT / total (s) | warm: TTFT / total (s) | conc 4 (n=12): TTFT p50 / max (s) | conc 4: total p50 / max (s) | answer correct |
|---|---|---|---|---|---|---|
| vllm | 237 | 0.96 / 4.37 | 0.15 / 3.58 | 0.40 / 0.41 | 3.62 / 3.63 | yes |
| trtllm | 237 | 1.88 / 5.28 | 0.16 / 3.57 | 0.38 / 0.95 | 3.54 / 4.11 | yes |
