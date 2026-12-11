# Engine comparison (closed-loop)

| engine | workload | conc | n | TTFT p50/p95 (s) | latency p50/p95 (s) | decode tok/s | agg tok/s | err % | p95<3s |
|---|---|---|---|---|---|---|---|---|---|
| mock-a | ctx2k | 1 | 18 | 0.20 / 0.31 | 1.58 / 1.89 | 43.5 | 43 | 0.0 | PASS |
| mock-a | ctx2k | 4 | 18 | 0.40 / 0.52 | 2.31 / 2.78 | 31.4 | 126 | 0.0 | PASS |
| mock-a | ctx2k | 8 | 18 | 0.43 / 0.53 | 2.47 / 2.61 | 29.6 | 237 | 0.0 | PASS |
| mock-a | ctx4k | 1 | 18 | 0.21 / 0.29 | 1.59 / 2.08 | 43.4 | 43 | 0.0 | PASS |
| mock-a | ctx4k | 4 | 18 | 0.47 / 0.53 | 2.20 / 2.79 | 33.9 | 136 | 0.0 | PASS |
| mock-a | ctx4k | 8 | 18 | 0.42 / 0.44 | 2.44 / 2.47 | 29.6 | 237 | 0.0 | PASS |
| mock-a | ctx8k | 1 | 18 | 0.20 / 0.30 | 1.58 / 2.03 | 43.4 | 43 | 0.0 | PASS |
| mock-a | ctx8k | 4 | 18 | 0.33 / 0.53 | 1.89 / 2.79 | 38.4 | 154 | 0.0 | PASS |
| mock-a | ctx8k | 8 | 18 | 0.39 / 0.41 | 2.29 / 2.32 | 31.4 | 252 | 0.0 | PASS |
| mock-b | ctx2k | 1 | 18 | 0.32 / 0.35 | 1.40 / 1.45 | 55.3 | 55 | 0.0 | PASS |
| mock-b | ctx2k | 4 | 18 | 0.39 / 0.43 | 2.02 / 2.34 | 37.3 | 149 | 0.0 | PASS |
| mock-b | ctx2k | 8 | 18 | 0.45 / 0.50 | 2.70 / 2.88 | 27.1 | 217 | 0.0 | PASS |
| mock-b | ctx4k | 1 | 18 | 0.32 / 0.37 | 1.41 / 1.74 | 55.3 | 55 | 0.0 | PASS |
| mock-b | ctx4k | 4 | 18 | 0.37 / 0.40 | 1.89 / 2.65 | 39.7 | 159 | 0.0 | PASS |
| mock-b | ctx4k | 8 | 18 | 0.50 / 0.52 | 2.88 / 2.90 | 25.2 | 202 | 0.0 | PASS |
| mock-b | ctx8k | 1 | 18 | 0.33 / 0.43 | 1.41 / 2.40 | 55.4 | 55 | 0.0 | PASS |
| mock-b | ctx8k | 4 | 18 | 0.37 / 0.38 | 1.87 / 1.88 | 40.2 | 161 | 0.0 | PASS |
| mock-b | ctx8k | 8 | 18 | 0.47 / 0.50 | 2.52 / 2.88 | 28.9 | 232 | 0.0 | PASS |

## Where waiting time begins to rise sharply

- mock-a / ctx2k: no knee up to concurrency 8 (p95 stays <= 2.78s)
- mock-a / ctx4k: no knee up to concurrency 8 (p95 stays <= 2.79s)
- mock-a / ctx8k: no knee up to concurrency 8 (p95 stays <= 2.79s)
- mock-b / ctx2k: no knee up to concurrency 8 (p95 stays <= 2.88s)
- mock-b / ctx4k: no knee up to concurrency 8 (p95 stays <= 2.90s)
- mock-b / ctx8k: no knee up to concurrency 8 (p95 stays <= 2.88s)

## Open-loop (Poisson arrivals) summary

- mock-a / ctx4k @ 1.0 req/s: n=20, p95=2.08s
- mock-a / ctx4k @ 3.0 req/s: n=64, p95=5.25s
- mock-b / ctx4k @ 1.0 req/s: n=28, p95=2.03s
- mock-b / ctx4k @ 3.0 req/s: n=80, p95=5.91s
