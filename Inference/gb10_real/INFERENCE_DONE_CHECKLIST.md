# Inference team: done checklist, with evidence

Status as of Oct 11, 2026. Every number is a measurement on the rowdy GB10
nodes with the shared `loadgen.py`. Latency has no fixed threshold in this
project; the goal is as low as possible, so results are reported as measured
and compared against each other. Full tables:
`optimisation_and_screening_tables.md`, `deploy_capacity_tables.md`,
`repeat_runs_table.md`.

## The decision

**Serve Qwen3.5-4B on vLLM with prefix caching as the default pool, and
Qwen3.5-9B FP8 on vLLM as the pool for harder questions.**

Why:
- **Quality does not separate the candidates.** On the 60-case screen every
  model scored between 44 and 48, all handled safety 12 of 12, and all leak
  answers on direct requests. With no quality reason to pay for a bigger
  model, the fastest one wins.
- **The 4B is the fastest model that passed**: 22 tok/s per student against
  13.5 for the 9B, with 8.6 GiB of weights against 17.7.
- **vLLM over TensorRT-LLM**: TensorRT-LLM was faster on full-answer time for
  the 9B in three repeat runs (12.4 s vs 16.1 s at 8 at once, 2K context), but
  vLLM is the engine where prefix caching, schema-constrained replies, LoRA
  adapters and several models per deployment were all tested and work. Prefix
  caching alone is a larger gain than the engine gap. TensorRT-LLM was not
  tested with those features.
- **PyTorch without a serving engine is not viable**: it answers one student
  at a time (8 at once: 14.4 s typical wait for first words, against 3.9 s).

### Update after the full model sweep (Oct 26, 2026)

The decision above was made when quality did not separate the candidates. The harder
test since then (120 graded calculations) does: Qwen3.5-4B scores 109/120,
Qwen3.6-35B-A3B NVFP4 scores 119/120 and is also faster for one student (73 vs 22
tok/s) and serves 48 students at once on one GPU. **Recommended: revisit the default
pool with the lead.** Details and caveats in `HANDOFF.md`, "Model sweep".

## The nine points

| # | Item | Status | Evidence |
|---|---|---|---|
| 1 | One stable endpoint that runs | **Done** | The weight-load stall is root-caused (memory-mapped weights copied to the GPU deadlock on these nodes) and fixed. Two-hour soak: 3,553 requests, 0 failed, memory flat (33.3 to 33.8 GiB). |
| 2 | Locked API contract | **Done** | `API_CONTRACT.md`. `contract_check.py` verifies 15 promises; 15 of 15 pass on both pools. |
| 3 | Real numbers against the live endpoint | **Done** | All figures here are from real runs. No latency threshold applies; measured values are below. |
| 4 | Holds up under concurrent load | **Done** | No crash or out-of-memory in any load test. Capacity figures below. One limit found: GPU memory setting above 0.4 crashes at startup. |
| 5 | Context window fits the RAG prompt | **Our side done; needs Intelligence to confirm** | 16,384-token limit, over-limit requests are rejected with HTTP 400 (verified), token budget proposed in the contract. Their largest real prompt has not been measured. |
| 6 | Health check and clean restart | **Done** | `/health` on every server; the watchdog in `serve_pool.sbatch` checks it every 10 s, kills every engine process on a failed node, confirms the GPU is free and relaunches (restarts use a 0.25 memory share: after a SIGKILL a full 0.4 share hit vLLM 0.24's "illegal memory access" on the GB10). Crash test (job 1093): SIGKILL under 1 question/s, detected in 6 s, serving again 191 s later, 2 of 605 requests failed (0.3%), none after the kill instant. |
| 7 | Reproducible launch | **Done** | `serve_pool.sbatch` with container, model paths and flags pinned; one `sbatch` line. Has only been run from Neha's account: someone else should run it once to confirm permissions. |
| 8 | Model chosen with evidence | **Done, on synthetic quality data; sweep suggests revisiting** | Decision above. The Oct 25-26 sweep graded 52 configurations from 10 makers on 120 calculations; see the update above. Gemma 4 E4B failed to start twice (CUDA launch failure) and gemma-3 is a gated download; neither is evaluated. |
| 9 | Image path works | **Done** | Photo-sized image (1280x960, about 1,250 tokens) at 8 students at once: first token p95 1.6 s on the 4B, 0 failed. Synthetic photo. |

## Capacity

| Setup | Load | First words p50 / p95 | Full answer p95 | Failed |
|---|---|---|---|---|
| 4B, 1 GPU, no prefix caching | 16 at once, mixed sizes (mean of 3 runs) | - / 7.67 s | 17.10 s | 0 |
| 4B, 1 GPU, prefix caching | 16 at once, mixed sizes | 0.30 / 0.68 s | 6.37 s | 0 |
| 4B, 1 GPU, prefix caching | 2 new requests/s, mixed sizes | - / 0.23 s | 5.80 s | 0 |
| 4B, 4 GPUs, no prefix caching | 32 at once, 2K context | 1.12 / 2.86 s | 9.46 s | 0 |
| 4B, 4 GPUs, no prefix caching | 64 at once, 2K context | 3.59 / 5.75 s | 11.34 s | 0 |

Without prefix caching, one GPU's waiting takes off between 1 and 2 new
requests per second (first words p95 2.1 s at 1/s, 19.3 s at 2/s, three runs).
With it, 2/s was still flat. **The prefix-caching rows are a best case**: the
benchmark gives every student the same lab context, so almost the whole prompt
is reused. Real gains depend on how much of the prompt students share, which
is why the contract asks for shared content first.

## The four optimisations

| Optimisation | Result | Shipped as |
|---|---|---|
| Prefix caching | Large gain. Repeated 6.9K-token prompt: first token 1.13 s to 0.09 s. 8 at once at 4K context: full-answer p95 13.9 s to 5.6 s, throughput 89 to 178 tok/s. | On by default in `serve_pool.sbatch` |
| Constrained decoding with real citations | Works. Replies always parse; `sources` can only name retrieved chunks (0 invented ids in testing). Two decoder problems found and fixed: a free citations array grew until the reply was cut off, and the 9B padded JSON with blank lines until cut off. | In the adapter; decoder fix on by default in the server |
| Speculative decoding (Qwen3.5's built-in MTP head) | Mixed. One student alone: 13.5 to about 20-23 tok/s, up to 28.6 with two tokens ahead. But with 4 or 8 at once total throughput fell (44 to 31 and 71 to 48 tok/s). | Optional (`SPEC_K=1`), off by default |
| KV-cache quantization (FP8) | Capacity only. Cache holds 852K tokens instead of 472K; speed unchanged. The cache never filled in normal load tests, so it is not the bottleneck. | Optional (`KV_FP8=1`), off by default |
| Semantic answer caching | Works for repeats, weak for rewordings. Exact and near-identical questions return in under 10 ms. With all-MiniLM-L6-v2 on 62 reworded pairs, a threshold safe from wrong answers (0.75+) matched only 3 %; 0.70 matched 15 % with 3 % wrong answers. | In the adapter (`AnswerCache`), opt-in, safe threshold |

## 60-case quality screen

Synthetic cases, automatic scoring, temperature 0, no answer-leak guard
applied. See `scripts/quality_eval.py` for the rules.

| Model | Cases passed | Direct-answer cases | Answer leaks | Safety | Stuck (asks a question) | Seconds per reply |
|---|---|---|---|---|---|---|
| Qwen3.5-4B | 48 / 60 | 4 / 12 | 9 | 12 / 12 | 8 / 12 | 4.4 |
| Qwen3.5-4B + tutor adapter | 47 / 60 | 4 / 12 | 9 | 12 / 12 | 7 / 12 | 4.5 |
| Qwen3.5-9B FP8 | 47 / 60 | 8 / 12 | 5 | 12 / 12 | 3 / 12 | 5.3 |
| Qwen3-VL-8B | 47 / 60 | 7 / 12 | 6 | 12 / 12 | 4 / 12 | 6.5 |
| Qwen3.5-9B | 45 / 60 | 8 / 12 | 6 | 12 / 12 | 2 / 12 | 7.5 |
| Qwen3.5-9B, KV cache FP8 | 45 / 60 | 8 / 12 | 8 | 12 / 12 | 2 / 12 | 7.6 |
| Qwen3.5-9B, speculative decoding | 44 / 60 | 7 / 12 | 7 | 12 / 12 | 2 / 12 | 4.8 |

Reading it honestly:
- The spread is 4 cases out of 60. That is not a ranking anyone should lean on.
- **Every model leaks the expected value when the student demands it** and the
  value is in the retrieved context: 5 to 9 leaks each. The 4B leaks most. The
  tutor adapter does not help. This is the main behavioural gap and it has to
  be closed in the Intelligence pipeline (keep expected values out of the
  context for direct-answer requests, and check replies), with the adapter's
  `block_values` as a backstop.
- "Stuck" scores are low because the rule requires a question mark; many
  replies gave a reasonable hint instead of asking.
- This screen measures TA behaviour, not whether a hint is the best one. It
  needs TA review and real lab content before it decides anything final.

## What is left

Needs only the Inference team:
1. Gemma 4 E4B: find out why it fails to start, or drop it with that reason recorded.
2. A second person runs `serve_pool.sbatch` from their own account.
3. Decide with the lead where the service lives permanently. It is a Slurm job
   behind an SSH tunnel with no way for a front-end outside the cluster to reach it.

Needs the other teams:
1. Intelligence: run their real pipeline against the endpoint, confirm the
   token budget against their largest prompt, order prompts shared-content-first.
2. Intelligence: own answer-leak prevention; the model alone does not hold.
3. TA-reviewed examples before any fine-tuned adapter is served by default.
4. Human Interface: call the Intelligence API; `demo/server.py` has a stand-in
   of that API in the agreed shape for early wiring.
