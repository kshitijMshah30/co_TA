# AI-TA inference: one-page handoff

Oct 11, 2026. Owner: Neha Mahesh (<purdue-user>@purdue.edu). Inference lead: Shivanya Chandra.

## What we serve

| Pool | Port | Model name | Model | For |
|---|---|---|---|---|
| fast | 9000 | `qwen3.5-4b` | Qwen3.5-4B, bf16, vLLM, prefix caching on | normal traffic |
| strong | 9001 | `qwen3.5-9b-fp8` | Qwen3.5-9B, FP8, vLLM | harder questions |

OpenAI-compatible chat completions, text and images, streaming, JSON-schema
replies. Full interface: `API_CONTRACT.md`.

## Start it

On rowdy (`ssh <you>@rowdy.rcac.purdue.edu`):

    cd /scratch/rowdy/<purdue-user>/t23
    sbatch -N 5 -t 04:15:00 --export=ALL,HOLD=14400 serve_pool.sbatch     # 4 fast GPUs + 1 strong
    sbatch -N 3 -t 04:15:00 --export=ALL,HOLD=14400,POOLS="fast:vllm:qwen3.5-4b:2 strong:vllm:qwen3.5-9b-fp8:1" serve_pool.sbatch

Up in about 6 minutes. Address and tunnel command: `results/serve_<jobid>/endpoint.txt`.
Stop it: `scancel <jobid>`. Check it: `curl http://<head node>:9000/health`.

## Use it

- **From code:** `intelligence_adapter/ai_ta_llm.py` (`generate_response`, `AnswerCache`, `get_chat_model`).
- **Verify the interface:** `python intelligence_adapter/contract_check.py http://127.0.0.1:9000 qwen3.5-4b` (expect 15 of 15).
- **Show it:** `bash gb10_real/demo/start_demo.sh`, then http://127.0.0.1:8080.
- **Benchmark it:** `loadgen.py` (`--workloads mixed` for realistic prompt sizes), `report.py`, `gb10_real/more_tables.py`.

## What it can carry

- Four fast GPUs: 32 students with a request in flight get first words within 2.9 s (95th percentile); 64 within 5.8 s. No failures.
- One fast GPU with shared prompt prefixes: 16 at once within 0.7 s for first words.
- A full 120-token answer takes about 5 to 7 s at best.
- Two hours of continuous load: 3,553 requests, none failed, memory flat.

## Limits you must know

1. **It is a Slurm job.** It ends when its time runs out, holds whole GPU nodes (five is the entire partition), and is reachable only inside the cluster or through an SSH tunnel.
2. **GPU memory share depends on model size.** Small models (0.8B, 2B, Nemotron 4B) crash with "illegal memory access" at 0.4: use 0.2. 4B to 9B: 0.4. Qwen3.6-35B-A3B: 0.6. gpt-oss-120b: 0.8. `GMU_MAP` in `serve_pool.sbatch` sets it per model.
3. **Weights must load with `--safetensors-load-strategy eager`** (already in the scripts). Without it, loading hangs on these nodes.
4. **A server that dies mid-run may not restart inside the job.** Start a new job.
5. **The models reveal expected values when asked directly** if the value is in the context. Guard this in the Intelligence pipeline; the adapter's `block_values` is only a backstop.
6. **Send shared content first in the prompt** (system prompt, lab chunks, then the student's own text) or the prefix-caching gain is lost.
7. **Keep JSON schemas to objects, enums, booleans and strings.** Array length limits are not enforced.
8. **The `tutor` adapter is a demonstration**, trained on synthetic examples. Do not make it the default.

## Where things are

| What | Where |
|---|---|
| Scripts, models, containers, all run results | rowdy: `/scratch/rowdy/<purdue-user>/` (`t23/` for scripts and results) |
| Docs, adapter, demo, result tables | laptop kit: `ai-ta-tasks123/gb10_real/` |
| Status against the done checklist | `INFERENCE_DONE_CHECKLIST.md` |
| Engine comparison, root cause of the load stall | `TASK2_TASK3_RESULTS.md` |
| Quantization, QLoRA, load balancing | `TASK4_AND_SCALING_RESULTS.md` |
| Deployment layouts, demo, integration findings | `DEPLOYMENT_AND_INTEGRATION.md` |

## Open items

- Gemma 4 E4B fails to start (CUDA launch failure, twice); not evaluated.
- Nobody but Neha has launched the service yet.
- No permanent home for the service; needs a decision with the lead and RCAC.
- Not yet run inside the Intelligence team's real pipeline or behind the front-end.

## The website (GB10 TA Serving Lab)

One page, two homes:

- **Public link** (replays recorded runs, all charts and tables): https://claude.ai/artifact/HMK6X6r2Bj1HqJpnibYRpk
- **Live on the cluster** (Purdue wifi or VPN): `bash gb10_real/demo/launch_site.sh` starts the models and the site as one Slurm job and opens it. Teammates tunnel with `ssh -N -L 8080:<head node>:8080 <login>@rowdy.rcac.purdue.edu` and open http://127.0.0.1:8080. The page detects the cluster and switches to live mode.

To rebuild after new runs:

1. On rowdy: `cd /scratch/rowdy/<purdue-user>/t23 && python3 site/collect_site_raw.py . site_raw.json`
2. Copy `site_raw.json` to `gb10_real/site/`. Also copy new recordings: `python3 site/record_replays.py http://<head>:8080 site/replay/` while the showcase runs, then copy that `replay/` folder.
3. `python gb10_real/site/build_site.py` writes `site/index.html` and `demo/index.html`.

Files: `site/template.html` (page), `site/build_site.py` (data; verified table numbers live there with their source), `site/collect_site_raw.py`, `site/record_replays.py`.

## Model sweep, Oct 25-26 2026

Every model was served by vLLM 0.24 on one GB10 and graded on the same tests: 120 circuit
questions (72 basic + 48 harder, exact numeric answers), the 60-case behaviour screen,
a capacity ramp (1 to 64 students at once), long context to 64K and engine speed counters.
59 configurations from 10 makers; 52 fully graded. All numbers are on the website.

**Recommendation for the lead (not yet decided):** Qwen3.6-35B-A3B in NVFP4 is the
strongest candidate for the main pool. 119/120 (120 with thinking on), 73 tok/s for one
student (a mixture-of-experts model reads only 3B parameters per token), 48 students at
once within 3 s to first words and 20 s to a full answer, on one GPU at a 0.6 memory share.
The current default (Qwen3.5-4B) scores 109/120 at 22 tok/s.

| Configuration | Score /120 | Decode tok/s, 1 student | Note |
|---|---|---|---|
| Qwen3.6-35B-A3B MoE NVFP4 | 119 | 73 | best speed and quality together |
| Qwen3.6-35B-A3B MoE FP8 | 120 | 54 | needs `VLLM_USE_DEEP_GEMM=0` |
| Qwen3.6-27B dense FP8 / NVFP4 | 120 / 118 | 8 / 13 | slow: dense 27B on 273 GB/s memory |
| gpt-oss-120b (MXFP4 MoE), reasoning low | 120 | 37 | largest model on one GPU |
| gpt-oss-20b | 117 | 52 | |
| Qwen3.5-9B | 118 | 13.5 | |
| Qwen3.5-4B (current default) | 109 | 22 | |

Findings everyone serving on the GB10 needs (all also on the site under "GB10 field notes"):

1. INT8 W8A8 checkpoints do not run (no sm_121 kernel). Use FP8 or W4A16.
2. Block-scaled FP8 models crash in DeepGEMM: set `VLLM_USE_DEEP_GEMM=0`.
3. Hybrid models (Qwen3.6-27B, Nemotron-H) need `--max-num-seqs 64` / `128`.
4. Repos whose `tokenizer_config.json` says `LlamaTokenizerFast` over a byte-level vocabulary
   (DeepSeek-R1-Distill, Mistral-Small NVFP4) return garbage (Ġ, Ċ) and score 0: change the
   class (originals kept as `tokenizer_config.json.orig`). DeepSeek then scored 108, Mistral 92.
5. **n-gram speculative decoding corrupts answers on Qwen3.5** (hybrid model): 1.65x faster,
   but 42 of 120 answers changed and the score fell from 116 to 74. MTP is safe (116-118) and
   gives a similar speed-up. Always compare answers against the no-speculation server.
6. Node c003 segfaulted in vLLM's model registry three times; exclude it for big models.
7. gpt-oss puts hidden reasoning in the same token budget: give it `reasoning_effort=low` and
   ~2,000 tokens, or JSON replies come back empty.

Other results:
- **Answer-leak guard** (adapter, `leakguard.py`): leaks went to 0 on every model tested
  (Qwen 4B, 9B FP8, 27B, 35B, gpt-oss 20b and 120b).
- **Our own NVFP4 + QAT** (`scripts/qat.sbatch`, NVIDIA ModelOpt 0.45): Qwen3.5-4B MLP layers
  to NVFP4. 300 steps of distillation from the bf16 model cut its divergence (held-out KL)
  from 0.077 to 0.033 in 14 minutes. Graded: bf16 109, PTQ 108, QAT 101 of 120. Plain PTQ is
  the result to use (35 vs 22 tok/s, 5.6 vs 8.6 GiB, 1 point lost). QAT matched the bf16 model
  better on the short tutor hints it was trained on but drifted on multi-step calculations:
  distillation data must cover the tasks you grade on.
- **Speculative-decoding grid** (`scripts/spec_grid.py`): each drafter x 6 load levels x
  2 temperatures x 2 answer styles, 192 cells. MTP-4 is 2.4x faster at 1 student and still 1.8x
  at 32; EAGLE-3 on Qwen3-8B 2.1x to 1.7x; n-gram drops below 1x from 8 students. Acceptance is
  ~90% on calculations and ~60% on prose. These use short prompts; with 2K-8K-token lab-manual
  prompts MTP was slower at 4+ students, so keep it off for RAG-heavy traffic.
- **Demo bench:** 11 setups and 296 recorded races, now including Qwen3.6-35B, 27B,
  gpt-oss-120b/20b and 9B+MTP (showcase job 1135, 0 failed requests).
- **Self-healing:** a killed GPU server is detected in 6 s and serving again 191 s later;
  2 of 605 requests failed.

Re-run any row: `bash scripts/submit_suite.sh <tag>` on rowdy (rows in that file).

## Ideas from DeepSeek DeepInfer, tested on the GB10 (Oct 27-28 2026)

DeepInfer itself targets SM100 / Ascend only, so each idea was measured with its vLLM 0.24 equivalent.
Website section "Engine" has the tables.
- **Same question, same answer?** (`scripts/determinism.py`, 12 questions, greedy). Alone, answers repeat
  on most models, but in a crowd of 32 they drift: Qwen3.5-9B 5/12 identical, Qwen3.6-35B 1/12,
  Qwen3-8B 7/12; gpt-oss-20b stayed 12/12. **Batch-invariant mode** (`VLLM_BATCH_INVARIANT=1`) fixes it
  completely on Qwen3-8B (12/12 in every crowd, job 1147) for 21% less throughput, but vLLM 0.24
  refuses it on the GB10 for the Qwen3.5/3.6 hybrids (no Gated DeltaNet kernel) and for gpt-oss (no
  MXFP4 MoE kernel). So for the 35B, identical regrades are not available today; store answers instead.
- **Structured outputs** (`scripts/structured_bench.py`): regex and EBNF grammar replies always have the
  required shape (100% at 1 and 32 students, 0.2-0.9 s). Forcing "answer only" costs accuracy on the
  9B (50% right); the 35B kept 100%. JSON schema replies can contain raw control characters (LaTeX
  `\tau` becomes a TAB), so parse with `json.loads(..., strict=False)` (done in the adapter and server).
- **Async scheduling** (`--async-scheduling`): about +2% throughput at 32 students. Harmless, small.
- **Prefix-cache-aware routing** (`lb.py --policy prefix`, job 1153): 48 students x 5 turns on 4 GPUs,
  each turn carrying a ~3K lab manual and a ~4K personal report. Cache hits 48% -> 51%, first-words
  p95 8.3 -> 7.8 s versus least-connections. A small win: least-connections already keeps most turns
  on one GPU (1.2-1.3 GPUs per conversation). Lesson: key the route on the whole conversation start,
  not the first N characters, or every student in a lab lands on the same GPU.
- **Whole-system load test** (`site/e2e_load.py`, job 1150): the full AI-TA path (retrieval, model,
  leak guard) at 0.5-4 questions/s on each model. Qwen3.6-35B: 433 of 433 answered, p50 1.1-3.3 s,
  p95 at most 5.0 s, every safety case caught. gpt-oss-120b was 5-17 s p50 at the same rates.

## The AI-TA prototype ("Ask the AI-TA" on the website)

A usable student path, end to end: pick a lab (3 labs in `demo/labs.json`: divider/DMM, RC/scope,
op-amp), a step and a model, type a question, add measurements or a breadboard photo, and get the
structured reply. Next to it, an inspector shows the retrieved manual passages, the reply fields
(response_type, safety_level, needs_ta, solved), what the leak guard did, latency and the exact
request/response JSON of `POST /api/ai-ta/query`.

- **Public link:** the 16 example questions play real answers from 6 models, guard on and off
  (192 answers recorded by job 1136, `site/record_ask.py`). Typed questions need live mode.
- **Live (Purdue VPN):** `bash gb10_real/demo/launch_site.sh` starts the v2 layout (Qwen3.6-35B-A3B
  NVFP4, gpt-oss-120b, gpt-oss-20b, Qwen3.5-4B + tutor adapter, Qwen3.5-9B FP8; about 7 minutes to
  load) and opens the page; then any question goes to the GPUs. Teammates tunnel as above.
- **Findings from the recording:** with lab manuals that do not contain the answers, every model
  refused "just give me the number" on its own (guard never fired, 96 of 96 clean); all six told
  the student to power off for a hot op-amp. The tutor adapter mislabels ordinary hints as
  `safety_warning`: one more reason not to make it the default.
- **To add a lab:** add an entry to `demo/labs.json` (chunks, protected answers, example questions);
  the server and the page both read it.
