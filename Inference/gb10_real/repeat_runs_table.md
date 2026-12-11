## vLLM vs TensorRT-LLM on Qwen3.5-9B: three runs each (jobs 700/762/764 and 715/763/765)

Each cell: mean of the three runs, with the lowest and highest run in brackets. 18 requests per cell per run.

| Context | At once | vLLM first-token p95 (s) | TRT-LLM first-token p95 (s) | vLLM full-answer p95 (s) | TRT-LLM full-answer p95 (s) | vLLM tok/s | TRT-LLM tok/s | Separated? |
|---|---|---|---|---|---|---|---|---|
| 2K | 1 | 0.74 [0.73-0.75] | 0.62 [0.61-0.63] | 9.51 [9.49-9.54] | 9.31 [9.30-9.33] | 13 [13-13] | 13 [13-13] | TRT-LLM faster (full answer) |
| 2K | 4 | 2.40 [2.37-2.43] | 2.17 [2.11-2.23] | 11.06 [10.90-11.27] | 10.37 [10.26-10.55] | 44 [43-45] | 47 [46-47] | TRT-LLM faster (full answer) |
| 2K | 8 | 4.74 [4.70-4.76] | 3.89 [3.88-3.90] | 16.05 [15.90-16.25] | 12.38 [12.32-12.49] | 71 [70-72] | 80 [79-80] | TRT-LLM faster (full answer) |
| 4K | 1 | 1.37 [1.36-1.38] | 1.13 [1.11-1.14] | 10.14 [10.12-10.18] | 9.85 [9.84-9.85] | 12 [12-12] | 12 [12-12] | TRT-LLM faster (full answer) |
| 4K | 4 | 4.18 [4.15-4.22] | 4.35 [3.96-4.63] | 14.81 [14.70-14.99] | 13.35 [12.78-14.36] | 35 [35-36] | 39 [38-39] | TRT-LLM faster (full answer) |
| 4K | 8 | 9.53 [9.50-9.57] | 7.17 [6.74-7.81] | 25.34 [25.23-25.50] | 17.31 [16.74-17.65] | 51 [51-51] | 60 [59-60] | TRT-LLM faster (full answer) |
