## Load balancer: 1 GPU vs 3 GPUs behind lb.py (Qwen3.5-9B w4a16, vLLM)

### Closed loop, 2K context, 48 requests per cell

| students at once | setup | errors | TTFT p50 / p95 (s) | full answer p50 / p95 (s) | throughput (tok/s) |
|---|---|---|---|---|---|
| 4 | 1 GPU | 0 | 0.78 / 3.24 | 7.04 / 8.29 | 66 |
| 4 | 3 GPUs + balancer | 0 | 0.76 / 0.79 | 5.65 / 6.22 | 83 |
| 8 | 1 GPU | 0 | 1.40 / 4.20 | 9.86 / 11.75 | 96 |
| 8 | 3 GPUs + balancer | 0 | 0.78 / 1.83 | 6.22 / 6.91 | 155 |
| 16 | 1 GPU | 0 | 2.05 / 9.73 | 16.50 / 23.09 | 117 |
| 16 | 3 GPUs + balancer | 0 | 1.44 / 3.37 | 8.17 / 9.55 | 239 |
| 32 | 1 GPU | 0 | 6.77 / 21.02 | 31.81 / 40.15 | 133 |
| 32 | 3 GPUs + balancer | 0 | 2.54 / 7.29 | 12.81 / 15.54 | 324 |

Throughput gain from 3 GPUs: 1.3x at 4, 1.6x at 8, 2.0x at 16, 2.4x at 32 students.

### Open loop, Poisson arrivals, 4K context, 45 s per rate

| arrival rate (req/s) | setup | n | errors | TTFT p50 / p95 (s) | full answer p50 / p95 (s) |
|---|---|---|---|---|---|
| 0.5 | 1 GPU | 22 | 0 | 1.83 / 3.26 | 15.67 / 22.15 |
| 0.5 | 3 GPUs + balancer | 19 | 0 | 1.39 / 1.68 | 6.32 / 7.57 |
| 1 | 1 GPU | 44 | 0 | 5.79 / 21.71 | 39.87 / 55.14 |
| 1 | 3 GPUs + balancer | 43 | 0 | 1.44 / 1.88 | 8.18 / 9.66 |
| 2 | 1 GPU | 68 | 0 | 30.15 / 60.63 | 85.92 / 96.20 |
| 2 | 3 GPUs + balancer | 90 | 0 | 2.04 / 4.66 | 21.70 / 35.15 |
| 4 | 1 GPU | 171 | 0 | 116.66 / 226.20 | 205.08 / 253.56 |
| 4 | 3 GPUs + balancer | 175 | 0 | 16.17 / 41.71 | 66.18 / 83.24 |
