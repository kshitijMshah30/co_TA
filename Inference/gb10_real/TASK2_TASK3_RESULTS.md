# Tasks 2 and 3: Qwen3.5-9B served on the rowdy GB10 with vLLM, TensorRT-LLM and PyTorch

Run date: Oct 8, 2026. Owner: Neha Mahesh. Everything here is a real GPU
measurement on rowdy `gb10` nodes; nothing is from the mock engine.

## Outcome

- **The serving blocker is root-caused and fixed.** On these nodes, copying a
  memory-mapped safetensors tensor straight to the GPU deadlocks. That is the
  default weight-loading path in both vLLM and transformers, which is why every
  engine and both model sizes stalled at the same point. It is not a chip
  defect and not a storage problem.
- **Qwen3.5-9B (bf16, same checkpoint) now serves on all three stacks:** vLLM
  0.24 (NGC), TensorRT-LLM 1.3.0rc29, and a plain PyTorch baseline. Text and
  image requests both work on vLLM and TensorRT-LLM.
- **vLLM and TensorRT-LLM are close.** Both decode at about 13.5 tok/s per
  stream, which is the memory-bandwidth ceiling for an 18 GB model on this chip
  (273 GB/s / 18 GB = about 15 passes per second). TensorRT-LLM has faster
  prefill and lower full-answer latency at concurrency 4 to 8, while vLLM gets
  the first token out sooner at 4K concurrency 4; vLLM uses about 13
  GiB less memory.
- **The proposed target is not met as written.** A full 120-token answer takes
  9 to 10 s even for a single student, so "p95 < 3 s" fails in every cell if it
  means the whole answer. If it means time to first token with streaming, it
  passes at concurrency 4 for 2K contexts on both engines and fails at
  concurrency 4 for 4K and above. The team needs to decide which one the target means.
- **A compiled TensorRT engine does build and serve on this GPU, but only with
  TensorRT-LLM 1.2.1 and only for older Qwen models.** 0.21 fails on sm_121 and
  1.3 has removed the engine builder. The engine builder has no Qwen3.5
  architecture in any version, so the compiled-engine result is a small-model
  side comparison (Qwen2.5-0.5B), not a result for the team's model (section 6).

## 1. Root cause of the stall

Same file, same container, same node (`scripts/mmapcheck.py`, job 692):

| Path from disk to GPU | Result |
|---|---|
| `read()` whole file into RAM, then `.to("cuda")` | works, 0.2 s |
| mmap, `.clone()` into RAM, then `.to("cuda")` | works |
| mmap straight to `.to("cuda")`, file on NFS scratch | hangs after 2 tensors |
| mmap straight to `.to("cuda")`, file on `/dev/shm` | hangs after 2 tensors |

A stack dump of the hung transformers load shows every loader thread inside
`_materialize_copy` (the `tensor.to(device)` call) for 10 minutes at 1 of 290
tensors. A plain 4096x4096 matmul and a 1 GB RAM-to-GPU copy work in all three
PyTorch builds tested (community container, NGC container, bare miniforge env),
so the CUDA stack itself is healthy.

What this does and does not establish: the trigger is file-backed mmap pages
being copied to the GPU, on both NFS and tmpfs. I did not test local ext4
(`/localscratch` is not writable) and did not identify which layer (driver
595.58.03, kernel 7.0.11, or unified-memory handling) is at fault.

Fixes:
- vLLM: add `--safetensors-load-strategy eager`.
- transformers: load on CPU, clone every parameter, then move to the GPU
  (`scripts/serve_hf2.py`).
- TensorRT-LLM 1.3 loaded the 9B without any workaround. It logs "Skipping
  device transfer from cpu to cuda on integrated GPU".

Two things that looked like the same problem but were not:
- Apptainer binds only the current directory. Run from anywhere else and the
  model path is invisible in the container; pass `-B /scratch/rowdy/<purdue-user>`.
- The community `vllm-gb10.sif` (vLLM 0.31, torch 2.13.0+cu130) gets past
  weight loading with the eager flag, then dies with `CUDA error: an illegal
  memory access` in `torch.zeros(...)` while allocating the KV cache, in both
  compiled and eager mode, even at `--gpu-memory-utilization 0.1`. I stopped
  using that container.

## 2. Launch commands and versions

All jobs: `sbatch` on partition `gb10`, account `mithuna`, 1 GPU, 20 cores.
One script runs every engine: `scripts/serve_bench.sbatch`.

    # vLLM
    sbatch -J vllm-9b --export=ALL,ENGINE=vllm-ngc,MODEL=qwen3.5-9b,EXTRA="--gpu-memory-utilization 0.4" serve_bench.sbatch
    # TensorRT-LLM
    sbatch -J trtllm-9b --export=ALL,ENGINE=trtllm,MODEL=qwen3.5-9b,KVFRAC=0.45,EXTRA="--max_batch_size 16 --max_num_tokens 16384" serve_bench.sbatch
    # PyTorch baseline
    sbatch -J pytorch-9b --export=ALL,ENGINE=pytorch,MODEL=qwen3.5-9b,PT_SIF=/scratch/rowdy/<purdue-user>/vllm.sif,PERCELL=6,RATES="0.1 0.2" serve_bench.sbatch

The server commands those expand to:

    apptainer exec --nv -B /scratch/rowdy/<purdue-user> vllm.sif \
      vllm serve /scratch/rowdy/<purdue-user>/models/qwen3.5-9b --served-model-name qwen3.5-9b \
      --host 127.0.0.1 --port 8000 --safetensors-load-strategy eager --max-model-len 16384 \
      --default-chat-template-kwargs '{"enable_thinking": false}' --gpu-memory-utilization 0.4

    apptainer exec --nv -B /scratch/rowdy/<purdue-user> containers/trtllm_1.3.0rc29.sif \
      trtllm-serve serve /scratch/rowdy/<purdue-user>/models/qwen3.5-9b --served_model_name qwen3.5-9b \
      --host 127.0.0.1 --port 8000 --max_seq_len 16384 --kv_cache_free_gpu_memory_fraction 0.45 \
      --no-telemetry --chat_template t23/qwen3.5_nothink.jinja --max_batch_size 16 --max_num_tokens 16384

| Item | Value |
|---|---|
| Node / GPU | rowdy c000-c004, NVIDIA GB10 (sm_121, arm64), 120 GB unified memory |
| Driver / CUDA / kernel | 595.58.03 / 13.2 / Linux 7.0.11 |
| Apptainer | 1.4.5 |
| Model | `Qwen/Qwen3.5-9B`, bf16, revision `c202236235762e1c871ad0ccb60c8ee5ba337b9a` |
| vLLM | 0.24.0+092c4842.dev, `nvcr.io/nvidia/vllm:26.07-py3`, torch 2.13.0a0 nv26.07, transformers 5.6.1 |
| TensorRT-LLM | 1.3.0rc29, `nvcr.io/nvidia/tensorrt-llm/release:1.3.0rc29`, torch 2.14.0a0 nv26.8, transformers 5.5.4 |
| PyTorch baseline | `serve_hf2.py` (transformers `generate`, one request at a time) inside `vllm.sif` |

The PyTorch baseline shares the vLLM container's torch build, so it is a
"no serving engine" baseline, not an independent software stack.

## 3. Startup vs warm, single-request profiles

Warm numbers are the median of 3 runs at temperature 0. Tokens are the
server's own usage counts.

| | vLLM | TensorRT-LLM | PyTorch |
|---|---|---|---|
| Cold start to ready | 332 s | 271 s | 45 s |
| Start with compile cache warm (second launch) | 166 s | 176 s | n/a |
| Weight load | 10.5 s | 14.7 s | 13.6 s |
| First request after start, TTFT / total | 1.07 / 5.68 s | 0.70 / 5.32 s | 1.68 / 7.52 s |
| Peak engine GPU memory | 35.7 GiB | 48.3 GiB | 21.0 GiB |
| Peak host memory used | 52.4 GiB | 80.7 GiB | 34.5 GiB |
| Peak power | 101 W | 102 W | 69 W |

vLLM's 332 s is 66 s of `torch.compile`, 84 s for its first profiling pass and
11 s of CUDA graph capture on top of loading.

| Prompt (input / output tokens) | Metric | vLLM | TensorRT-LLM | PyTorch |
|---|---|---|---|---|
| short (35 / 64) | TTFT / total | 0.11 / 4.73 s | 0.10 / 4.74 s | 0.22 / 6.00 s |
| code (54 / 256) | TTFT / total | 0.11 / 19.13 s | 0.10 / 18.89 s | 0.22 / 23.56 s |
| long (6889 / 128) | TTFT / total | 2.06 / 11.64 s | 1.55 / 11.03 s | 4.11 / 16.12 s |
| all three | decode tok/s | 13.2 to 13.4 | 13.4 to 13.6 | 10.6 to 10.9 |
| all three | mean GPU util | 93 to 95 % | 90 to 96 % | 87 to 90 % |

Prefill speed, from the long prompt: about 3,300 tok/s on vLLM, 4,400 on
TensorRT-LLM, 1,700 on PyTorch.

## 4. Shared load test (loadgen.py, 120 output tokens, temperature 0.3)

Zero failed requests on all three: vLLM 304 rows, TensorRT-LLM 334, PyTorch 72.

Closed loop, TTFT p50 / p95 and full-answer p50 / p95 in seconds:

| Context | Conc | vLLM TTFT | vLLM total | TRT-LLM TTFT | TRT-LLM total | PyTorch TTFT | PyTorch total |
|---|---|---|---|---|---|---|---|
| 2K | 1 | 0.74 / 0.75 | 9.53 / 9.54 | 0.60 / 0.61 | 9.28 / 9.30 | 1.40 / 2.84 | 12.27 / 13.93 |
| 2K | 4 | 1.84 / 2.43 | 11.16 / 11.27 | 2.04 / 2.16 | 10.21 / 10.31 | 26.52 / 39.30 | 37.66 / 50.17 |
| 2K | 8 | 2.35 / 4.74 | 13.88 / 16.25 | 3.85 / 3.89 | 12.28 / 12.32 | 26.04 / 63.71 | 36.99 / 78.81 |
| 4K | 1 | 1.37 / 1.38 | 10.18 / 10.18 | 1.13 / 1.14 | 9.84 / 9.85 | 2.69 / 2.75 | 13.65 / 13.76 |
| 4K | 4 | 2.66 / 4.18 | 13.76 / 14.99 | 4.05 / 4.47 | 12.38 / 12.78 | 30.04 / 43.65 | 41.00 / 54.60 |
| 4K | 8 | 3.00 / 9.52 | 18.99 / 25.50 | 4.09 / 6.97 | 16.69 / 16.74 | 30.11 / 71.04 | 41.06 / 82.03 |
| 8K | 1 | 2.73 / 2.73 | 11.60 / 11.61 | 2.05 / 2.08 | 10.83 / 10.85 | 5.42 / 5.61 | 16.64 / 16.84 |
| 8K | 4 | 4.21 / 8.43 | 19.04 / 23.24 | 4.08 / 6.08 | 16.53 / 16.61 | 38.80 / 55.39 | 50.01 / 66.61 |
| 8K | 8 | 4.35 / 19.47 | 29.72 / 44.79 | 6.05 / 14.16 | 25.05 / 33.18 | 38.65 / 84.64 | 46.01 / 95.88 |

**TensorRT-LLM note.** These are from job 715, launched with
`--max_num_tokens 16384`: 334 requests, zero errors. Its first launch (job 705)
used the default `max_num_tokens=8192` and the server rejected all 54 of the
8K-context requests, which is a configuration difference to record, not an
engine failure. Raising the limit cost some time to first token at 4K
concurrency 4 (p95 3.28 s in job 705, 4.47 s in job 715).

Measured aggregate throughput (tokens completed / wall time) at 2K context:
vLLM 13, 43, 70 tok/s at concurrency 1, 4, 8; TensorRT-LLM 13, 47, 80;
PyTorch 9, 13, 22. Batching is what the engines buy you: per-stream speed
barely drops from 1 to 4 students, so throughput nearly quadruples.

Open loop, Poisson arrivals at 4K context, total latency p50 / p95 in seconds:

| Arrival rate | vLLM | TensorRT-LLM | PyTorch |
|---|---|---|---|
| 0.1 req/s | | | 27.3 / 29.2 |
| 0.2 req/s | | | 91.4 / 159.8 |
| 0.25 req/s | 11.4 / 14.0 | 11.6 / 13.7 | |
| 0.5 req/s | 15.8 / 18.7 | 15.1 / 19.0 | |
| 1 req/s | 39.0 / 52.8 | 41.1 / 50.9 | |
| 2 req/s | 101.3 / 109.1 | 64.5 / 100.5 | |

Where waiting rises sharply: between 0.5 and 1 req/s for both engines at 4K
context (TTFT p95 goes from about 4 s to 9 s on vLLM and 37 s on
TensorRT-LLM). In closed loop the knee is concurrency 8 at 4K and concurrency
4 at 8K. PyTorch has no usable concurrency at all: requests queue one behind
another.

## 5. One-image requests (448x448 PNG, 48 output tokens)

| | vLLM | TensorRT-LLM |
|---|---|---|
| Input tokens | 237 | 237 |
| Warm single request, TTFT / total | 0.15 / 3.58 s | 0.16 / 3.57 s |
| Concurrency 4 (n=12), TTFT p50 / max | 0.40 / 0.41 s | 0.38 / 0.95 s |
| Concurrency 4, total p50 / max | 3.62 / 3.63 s | 3.54 / 4.11 s |
| Named all four quadrant colours correctly | yes | yes |

Under the proposed "< 5 s for one image at concurrency 4" both pass here, but
only because the answer was capped at 48 tokens and the image is synthetic. A
real breadboard photo is larger and a real hint is longer.

## 6. Task 3 specifics: TensorRT-LLM setup limits

| Attempt | Result |
|---|---|
| TRT-LLM 1.3.0rc29, Qwen3.5-9B, default KV settings | refused to start: its cache needs about 54 GB at the default batch size. Fixed with `--max_batch_size 16 --kv_cache_free_gpu_memory_fraction 0.45`. |
| TRT-LLM 1.3.0rc29, Qwen3.5-9B, tuned | serves text and images; full matrix run |
| TRT-LLM 1.3.0rc29, Qwen2.5-0.5B | hung at "Loading weights concurrently 0/488" for 15 minutes; not resolved (job 708) |
| TRT-LLM 0.21 `trtllm-build`, Qwen2.5-0.5B | abort: `Assertion failed: Unsupported architecture (fmhaRunner.cpp:86)` |
| Same, with `--context_fmha disable --use_paged_context_fmha disable` | engine builds in 178 s (1.28 GB) |
| Serving that engine | loads, then the first request aborts: `no kernel image is available for execution on the device` in the masked multi-head attention kernel (job 720) |
| TRT-LLM 0.21, Qwen3.5-9B | not attempted: 0.21 has no Qwen3.5 architecture |
| TRT-LLM 0.21 with a preload shim reporting the GPU as sm_120 (`scripts/smshim.c`) | did not work: the shim loads, but the library reads the GPU version through a path the shim does not intercept, so the same "Unsupported architecture" abort occurs |
| TRT-LLM 0.21 rebuilt from source | not attempted: 1.2.1 made it unnecessary |
| **TRT-LLM 1.2.1 `trtllm-build`, Qwen2.5-0.5B, default flags** | **engine builds in 92 s (1.28 GB) with fused attention enabled** |
| **Serving that engine (`--backend trt`)** | **works: full loadgen matrix, 818 requests, zero errors (job 752)** |
| TRT-LLM 1.2.1 or 1.3, engine build for Qwen3.5-9B | not possible: the engine builder's model list stops at Qwen3 |

Why 0.21 fails: its code accepts only an exact GPU version from the list
80/86/89/90/100/120, and the GB10 reports 121. Its sm_120 kernels are present
in the libraries but never selected, and the fallback attention kernel was not
compiled for this family. 1.2.1 (TensorRT 10.14, CUDA 13.1 build) handles the
GB10 without any workaround.

### Compiled TensorRT engine vs vLLM, Qwen2.5-0.5B

Same checkpoint, same client and matrix. Engine: TRT-LLM 1.2.1, fp16,
`--max_batch_size 8 --max_input_len 12288 --max_seq_len 16384
--max_num_tokens 16384`. vLLM: 0.24, bf16 (job 702).

| | vLLM | Compiled TRT engine |
|---|---|---|
| Cold start to ready | 131 s | 60 s (plus a one-time 92 s build) |
| Decode, one stream (256-token reply) | 178 tok/s | 169 tok/s |
| 2K context, 8 at once: full answer p95 / throughput | 0.75 s / 1305 tok/s | 0.85 s / 1157 tok/s |
| 8K context, 8 at once: full answer p95 / throughput | 0.99 s / 1073 tok/s | 1.17 s / 873 tok/s |
| Open loop 8 req/s, 4K context: full answer p95 | 0.81 s | 0.85 s |
| Failed requests | 0 of 847 | 0 of 818 |

On this GPU and this small model the compiled engine is slightly slower than
vLLM under load and starts faster. Full tables: `task3_trt_engine_tables.md`.

Caveats on this comparison: precision differs (fp16 engine vs bf16 vLLM); the
engine is capped at 8 concurrent requests by its build, which matters only at
the highest arrival rate; the engine's first build used the default
`max_num_tokens=8192` and rejected the 8K-context prompts until rebuilt; and
the engine gave shorter replies to the short profiling prompt (18 tokens vs
48), so its chat-template handling is not identical.

So "build the TRT engine" is done, for Qwen2.5-0.5B. For Qwen3.5-9B the
comparison remains vLLM vs TensorRT-LLM 1.3's PyTorch runtime, because no
TensorRT-LLM version can compile that model into an engine.

Serving an engine under Slurm needed three workarounds, all in
`serve_bench.sbatch`: `mpirun -n 1 trtllm-llmapi-launch`, `apptainer
--cleanenv` so Open MPI does not see Slurm, and a `python` shim because the
container only has `python3`.

## 7. Comparability

Same for both engines: checkpoint, bf16 precision, 16,384 max context, GPU
model, prompts, client, arrival process, 120 max output tokens, thinking
disabled, prefix caching off.

Different, and worth a footnote wherever the numbers are shown:
- Different nodes of the same type. The 2K and 4K closed-loop cells were
  repeated three times per engine on Oct 10 (`repeat_runs_table.md`): spread
  between runs is small and TensorRT-LLM is faster on full-answer p95 in all
  six cells. The 8K cells, open-loop rows and profiles are single runs.
- Max concurrent requests: TensorRT-LLM capped at 16, vLLM at its default.
  This matters only for the 1 and 2 req/s open-loop rows.
- Chunked prefill: on in vLLM, off in TensorRT-LLM.
- Thinking is disabled by a server flag in vLLM and by a patched copy of the
  model's chat template in TensorRT-LLM (one-line change, `t23/qwen3.5_nothink.jinja` on rowdy).
- KV cache budget: vLLM 16.3 GiB, TensorRT-LLM 26.0 GiB.
- PyTorch ran 6 requests per cell instead of 18.
- Prompts use synthetic repeated filler; loadgen's context sizes are
  character-based, so "8K" is about 9.4K real tokens.

## 8. What is still open

1. Team decision: does "p95 < 3 s" mean first token or full answer? At 13.5
   tok/s, 3 s is about 35 tokens of bf16 9B output.
2. The 4B candidate and quantization are the obvious levers for the full-answer
   target, since decode speed here scales with model bytes.
3. TensorRT-LLM 1.3 hang on Qwen2.5-0.5B is undiagnosed.
4. Report the mmap-to-GPU deadlock to RCAC with `scripts/mmapcheck.py` as the
   reproducer.

## Files

- `scripts/`: job scripts, profiler, image test, PyTorch server, diagnostics
- `results_vllm.csv`, `results_trtllm.csv`, `results_pytorch.csv`: shared-format CSVs
- `summary_tables.md`, `compare_vllm_vs_trtllm/`, `compare_all_engines/`: full tables and charts
- `raw/`: every run folder (server log, versions, startup, profile, telemetry, CSV)
- `summarize.py`, `pull_and_report.sh`: regenerate all tables and charts
- On rowdy: `/scratch/rowdy/<purdue-user>/t23/` holds `results/<engine>_<model>_<jobid>/`
  (server log, versions, startup, profile, telemetry, CSV) and `logs/`
