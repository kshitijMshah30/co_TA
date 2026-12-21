## Deployment capacity (job 760): fast pool = 4 GPUs x Qwen3.5-4B, strong pool = 1 GPU x Qwen3.5-9B FP8

### Closed loop, 2K context

| pool / model | at once | n | errors | TTFT p50 / p95 (s) | full answer p50 / p95 (s) | throughput (tok/s) |
|---|---|---|---|---|---|---|
| fast, 4B base | 8 | 64 | 0 | 0.46 / 2.53 | 5.19 / 6.95 | 175 |
| fast, 4B base | 16 | 64 | 0 | 0.72 / 1.43 | 5.95 / 6.39 | 317 |
| fast, 4B base | 32 | 64 | 0 | 1.12 / 2.86 | 7.14 / 9.46 | 494 |
| fast, 4B base | 64 | 64 | 0 | 3.59 / 5.75 | 10.86 / 11.34 | 663 |
| fast, tutor adapter | 16 | 64 | 0 | 0.61 / 1.68 | 6.36 / 7.24 | 290 |
| strong, 9B FP8 | 1 | 16 | 0 | 0.48 / 0.51 | 6.83 / 6.86 | 17 |
| strong, 9B FP8 | 4 | 16 | 0 | 1.32 / 1.72 | 7.58 / 7.75 | 63 |
| strong, 9B FP8 | 8 | 16 | 0 | 1.54 / 3.10 | 9.44 / 11.00 | 101 |

### Open loop, Poisson arrivals, 4K context, fast pool (4B base)

| arrival rate (req/s) | n | errors | TTFT p50 / p95 (s) | full answer p50 / p95 (s) |
|---|---|---|---|---|
| 1 | 40 | 0 | 0.79 / 0.82 | 6.03 / 6.60 |
| 2 | 106 | 0 | 0.83 / 1.21 | 7.53 / 9.63 |
| 4 | 202 | 0 | 1.59 / 3.26 | 17.77 / 28.99 |
| 6 | 276 | 0 | 4.03 / 17.81 | 36.29 / 49.33 |
