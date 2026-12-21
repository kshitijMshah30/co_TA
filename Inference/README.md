# AI-TA Tasks 1-3 Kit: Status, Evidence, and Tonight's Script

## What is DONE and was actually executed (client-side, validated end to end)

1. **Shared benchmark client** (`loadgen.py`): ~500-query test flow with
   adjustable concurrency AND Poisson arrival rate, the team brief's workload
   matrix (2K/4K/8K context at concurrency 1/4/8), streaming TTFT capture,
   incremental Slurm-safe CSV in one shared results schema.
   Evidence: 516 real queries executed against two mock engines;
   `results/results.csv`.
2. **Analysis pipeline** (`report.py`): merges per-engine CSVs into the
   engine comparison table (TTFT/latency p50/p95, decode and aggregate
   throughput, error rate, PASS/FAIL against the agreed p95 < 3 s target),
   knee detection for "where waiting time begins to rise sharply," and two
   charts. Evidence: `results/comparison_table.md`, `latency_vs_load.png`,
   `throughput.png`.
3. **Methodology finding worth presenting**: closed-loop concurrency up to 8
   showed no knee, but open-loop Poisson arrivals at 3 req/s pushed p95 from
   ~2 s to ~5-6 s on the same endpoint. Queueing pain appears under arrival
   rate, not fixed concurrency. This is why the client implements both modes.
4. **LangChain + Chroma RAG demo** (`rag_demo.py`): synthetic lab chunks
   tagged with lab_id / lab_step / source_id (mirroring the Intelligence
   architecture), metadata-filtered retrieval, retrieval time vs model time
   measured separately (measured: ~2-5 ms retrieval vs ~2.5 s generation),
   and a grounding check for cited vs invented source IDs.
   Evidence: executed run in this kit's transcript; correct chunk retrieved
   top-1 for the DMM 0 mA case.
5. **Mock engine** (`mock_engine.py`): OpenAI-compatible, streaming and
   non-streaming, load-dependent latency profiles. Exists so every client
   piece was tested BEFORE spending a GPU minute.

## What is NOT done and needs the GPU (be explicit about this)

1. Task 2's working vLLM endpoint and real profiles -> one 30-minute session
   using `runbooks/task2_vllm_gb10.md` (prestage steps use zero GPU).
2. Task 3's TRT-LLM endpoint -> same, `runbooks/task3_trtllm_gb10.md`.
3. All real numbers. Nothing in results/ is a GPU measurement; every row is
   labeled mock-a / mock-b. Never present mock numbers as engine numbers.

## Tonight's script (3 minutes, honest and strong)

1. "Since last meeting I built and validated the entire client side of
   Tasks 1-3: the shared 500-query benchmark flow with adjustable concurrency
   and arrival rate, the comparison-table generator with knee detection, and
   the LangChain + Chroma RAG timing demo with a source-grounding check.
   Everything ran end to end today against a mock engine; here's the table,
   the charts, and the RAG timings."
2. Show the open-vs-closed loop finding. One sentence: "fixed concurrency
   understates queueing; arrival rate is what finds the knee, so the client
   does both."
3. "The two runbooks turn Tasks 2 and 3 into one 30-minute GPU session each:
   all pulls and downloads are staged with zero GPU time, and both engines
   get the identical client, so the first real comparison table exists the
   day we run them. I'd like to pair with the vLLM and TRT-LLM owners to run
   these this week."
4. Offer the shared pieces: "the CSV schema and the client are ready for both
   engine owners; if we agree on them tonight, all our numbers are comparable
   from day one."

## Suggested asks to close the meeting
1. Agree the shared CSV schema + client as the team standard
2. Book two GPU pairing sessions (Task 2, Task 3) this week
3. Confirm the exact Qwen3.5-9B HF repo id and text-first serving
4. Ask the Intelligence team for real context packets to replace the
   synthetic 2K/4K/8K padding

## Task 4 addendum (executed off-GPU, runbook for the real thing)

Validated for real in this kit: the complete LoRA lifecycle with peft on a
tiny zero-download base: 1.87% trainable params, loss 4.15 -> 3.69 over 120
steps in 1.5 s, adapter saved at 39 KB vs 1.8 MB base, reloaded onto a fresh
base, and held-out questions show nonzero logit deltas on every prompt
(the reload carried the training). Files: task4/lora_loop_demo.py,
task4/tutor_examples.jsonl (18 train + 6 held-out synthetic tutor examples),
runbooks/task4_qlora_gb10.md (real QLoRA on the 4B candidate, bitsandbytes
arm64 caveat, and vLLM --enable-lora serving so the adapter becomes one more
row in the shared comparison table).
One line for tonight: "Task 4's train-save-reload mechanics already run; the
GPU session only measures the real base's train time, memory, and outputs."
