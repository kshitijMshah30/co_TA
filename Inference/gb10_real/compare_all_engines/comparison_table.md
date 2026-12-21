# Engine comparison (closed-loop)

| engine | workload | conc | n | TTFT p50/p95 (s) | latency p50/p95 (s) | decode tok/s | agg tok/s | err % | p95<3s |
|---|---|---|---|---|---|---|---|---|---|
| pytorch | ctx2k | 1 | 6 | 1.53 / 2.62 | 12.39 / 13.69 | 11.0 | 11 | 0.0 | FAIL |
| pytorch | ctx2k | 4 | 6 | 32.89 / 39.29 | 43.89 / 50.16 | 11.0 | 44 | 0.0 | FAIL |
| pytorch | ctx2k | 8 | 6 | 32.20 / 60.45 | 43.14 / 74.51 | 11.0 | 88 | 0.0 | FAIL |
| pytorch | ctx4k | 1 | 6 | 2.69 / 2.74 | 13.67 / 13.76 | 10.9 | 11 | 0.0 | FAIL |
| pytorch | ctx4k | 4 | 6 | 36.83 / 43.64 | 47.79 / 54.60 | 10.9 | 44 | 0.0 | FAIL |
| pytorch | ctx4k | 8 | 6 | 36.91 / 67.63 | 47.86 / 78.62 | 11.0 | 88 | 0.0 | FAIL |
| pytorch | ctx8k | 1 | 6 | 5.42 / 5.57 | 16.65 / 16.80 | 10.7 | 11 | 0.0 | FAIL |
| pytorch | ctx8k | 4 | 6 | 47.04 / 55.37 | 58.26 / 66.60 | 10.7 | 43 | 0.0 | FAIL |
| pytorch | ctx8k | 8 | 6 | 45.03 / 80.50 | 54.34 / 91.73 | 10.7 | 85 | 0.0 | FAIL |
| trtllm | ctx2k | 1 | 18 | 0.60 / 0.76 | 9.28 / 9.44 | 13.8 | 14 | 0.0 | FAIL |
| trtllm | ctx2k | 4 | 18 | 2.05 / 2.16 | 10.21 / 10.31 | 14.7 | 59 | 0.0 | FAIL |
| trtllm | ctx2k | 8 | 18 | 3.85 / 3.89 | 12.28 / 12.32 | 14.2 | 114 | 0.0 | FAIL |
| trtllm | ctx4k | 1 | 18 | 1.13 / 1.14 | 9.84 / 9.85 | 13.8 | 14 | 0.0 | FAIL |
| trtllm | ctx4k | 4 | 18 | 4.05 / 4.47 | 12.38 / 12.78 | 14.4 | 58 | 0.0 | FAIL |
| trtllm | ctx4k | 8 | 18 | 4.10 / 7.13 | 16.70 / 16.91 | 12.3 | 98 | 0.0 | FAIL |
| trtllm | ctx8k | 1 | 18 | 2.05 / 2.09 | 10.83 / 10.87 | 13.7 | 14 | 0.0 | FAIL |
| trtllm | ctx8k | 4 | 18 | 4.10 / 6.38 | 16.53 / 16.91 | 11.4 | 46 | 0.0 | FAIL |
| trtllm | ctx8k | 8 | 18 | 6.05 / 14.47 | 25.05 / 33.48 | 6.3 | 50 | 0.0 | FAIL |
| vllm | ctx2k | 1 | 18 | 0.74 / 0.93 | 9.53 / 9.72 | 13.7 | 14 | 0.0 | FAIL |
| vllm | ctx2k | 4 | 18 | 1.84 / 2.47 | 11.16 / 11.36 | 13.1 | 53 | 0.0 | FAIL |
| vllm | ctx2k | 8 | 18 | 2.35 / 4.83 | 13.88 / 16.33 | 10.4 | 83 | 0.0 | FAIL |
| vllm | ctx4k | 1 | 18 | 1.37 / 1.38 | 10.18 / 10.18 | 13.6 | 14 | 0.0 | FAIL |
| vllm | ctx4k | 4 | 18 | 2.80 / 4.36 | 13.76 / 15.16 | 10.9 | 44 | 0.0 | FAIL |
| vllm | ctx4k | 8 | 18 | 3.00 / 9.70 | 18.99 / 25.68 | 7.5 | 60 | 0.0 | FAIL |
| vllm | ctx8k | 1 | 18 | 2.73 / 2.74 | 11.60 / 11.62 | 13.5 | 14 | 0.0 | FAIL |
| vllm | ctx8k | 4 | 18 | 4.21 / 8.79 | 19.04 / 23.60 | 8.1 | 32 | 0.0 | FAIL |
| vllm | ctx8k | 8 | 18 | 4.35 / 19.84 | 29.72 / 45.16 | 4.8 | 38 | 0.0 | FAIL |

## Where waiting time begins to rise sharply

- pytorch / ctx2k: waiting rises sharply at concurrency 4 (p95 50.16s vs 13.69s baseline)
- pytorch / ctx4k: waiting rises sharply at concurrency 4 (p95 54.60s vs 13.76s baseline)
- pytorch / ctx8k: waiting rises sharply at concurrency 4 (p95 66.60s vs 16.80s baseline)
- trtllm / ctx2k: no knee up to concurrency 8 (p95 stays <= 12.32s)
- trtllm / ctx4k: no knee up to concurrency 8 (p95 stays <= 16.91s)
- trtllm / ctx8k: waiting rises sharply at concurrency 8 (p95 33.48s vs 10.87s baseline)
- vllm / ctx2k: no knee up to concurrency 8 (p95 stays <= 16.33s)
- vllm / ctx4k: waiting rises sharply at concurrency 8 (p95 25.68s vs 10.18s baseline)
- vllm / ctx8k: waiting rises sharply at concurrency 4 (p95 23.60s vs 11.62s baseline)

## Open-loop (Poisson arrivals) summary

- pytorch / ctx4k @ 0.1 req/s: n=3, p95=28.97s
- pytorch / ctx4k @ 0.2 req/s: n=15, p95=162.49s
- trtllm / ctx4k @ 0.25 req/s: n=10, p95=13.38s
- trtllm / ctx4k @ 0.5 req/s: n=20, p95=19.02s
- trtllm / ctx4k @ 1.0 req/s: n=53, p95=51.31s
- trtllm / ctx4k @ 2.0 req/s: n=89, p95=100.44s
- vllm / ctx4k @ 0.25 req/s: n=10, p95=13.80s
- vllm / ctx4k @ 0.5 req/s: n=16, p95=18.98s
- vllm / ctx4k @ 1.0 req/s: n=35, p95=53.08s
- vllm / ctx4k @ 2.0 req/s: n=81, p95=109.07s
