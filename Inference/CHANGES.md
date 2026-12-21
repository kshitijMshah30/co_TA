# Inference gateway: summary of changes

**Date:** 2026-11-11
**Author:** Vishy Gopal (Inference subteam), with Claude Code
**Status:** reviewed and fixed; **196 tests pass**, including real HTTP end-to-end, installed-wheel and launcher tests. The production GPU smoke passed on Rowdy **c001**, job **1194**. A representative fixed-300-token latency experiment is queued as job **1197**. **Nothing has been committed or pushed.**

## What changed

| Where | Change |
|---|---|
| `co_TA/` (repo) | `git pull`, fast-forwarded to `5529d35`. No tracked file was edited. |
| `co_TA/Inference/` | **New, untracked directory.** It holds the whole gateway (listed below). |
| `co_TA/API_CONTRACT.md` | Not changed. Changing it needs a PR that tags Intelligence and Human Interface. |
| `co_TA/Intelligence/` | Not changed. It works with the gateway as it is today. |
| `Model_Benchmarks/` | Not changed. The gateway has its own uv project, following `sweep/CONTRACTS.md`. |

## What it is

`API_CONTRACT.md` §2 says Intelligence calls Inference through any **OpenAI Chat Completions** server. The gateway is that server. It is a FastAPI service on **port 8001** that owns every part of model loading: starting `vllm serve`, health checks, swapping and unloading models, and restarting after a crash. Clients only ever see one stable URL.

```
Human Interface ──▶ Intelligence API (:8000, /v1/ask) ──▶ Inference gateway (:8001, /v1/chat/completions)
                                                              └─▶ vllm serve subprocess(es) on 127.0.0.1:20000–29999
```

Intelligence connects with **no code changes**:

```bash
LLM_BACKEND=openai_compatible
LLM_BASE_URL=http://<inference-host>:8001/v1
LLM_MODEL=co_ta
```

## Initial files (`co_TA/Inference/`)

Line counts below describe the original handoff. The review added `tests/test_gateway_e2e.py` and
`tests/test_deploy.py`; current verification is recorded below.

| File | Lines | Purpose |
|---|---:|---|
| `pyproject.toml` | 30 | uv project `co-ta-inference`. Depends on fastapi, uvicorn, httpx and pyyaml. Dev deps are pytest, pytest-asyncio and openai. |
| `co_ta_inference/__init__.py` | 3 | Package version `0.1.0`. |
| `co_ta_inference/config.py` | 114 | Frozen `Settings` dataclass, read from `INFERENCE_*` env vars. |
| `co_ta_inference/catalog.py` | 217 | Loads and validates `models.yaml` into `ModelSpec`s and builds each `vllm serve` command line. |
| `co_ta_inference/manager.py` | 483 | `ModelManager`, the model lifecycle (see "How models are managed" below). |
| `co_ta_inference/app.py` | 388 | FastAPI app: OpenAI-compatible proxy, admin API, auth, CORS, OpenAI-shaped errors. |
| `co_ta_inference/__main__.py` | 55 | `python -m co_ta_inference [--host --port --models-file --log-level]`. |
| `co_ta_inference/mock_server.py` | 241 | Stdlib fake vLLM server for laptop development and tests. No GPU needed. |
| `models.yaml` | 168 | Model catalog: `co_ta` (production), `ornith9b`, `swift27b`, `q36a3b` and `mock`. |
| `.env.example` | 36 | Every gateway setting, with comments. |
| `.gitignore` | 5 | Ignores `.venv/`, `logs/`, `__pycache__/`, `.pytest_cache/` and `.env`. |
| `README.md` | 178 | Quickstart, API, configuration, deployment on rowdy, troubleshooting. |
| `deploy/serve_gateway.sbatch` | 123 | Slurm job that runs the gateway and `co_ta` on a GB10 node. |
| `examples/intelligence_smoke.py` | 122 | Calls the gateway the same way `Intelligence/rag/llm.py` does. |
| `tests/` (6 files) | 1,634 | 107 tests: catalog, manager, mock server, app, `models.yaml` sanity. |
| `uv.lock`, `.venv/` | — | Created by `uv sync`. `.venv/` is gitignored. |

## API

| Method and path | Auth | What it does |
|---|---|---|
| `GET /health` | none | Gateway status and the state of each model. |
| `GET /v1/models`, `GET /v1/models/{name}` | API key | OpenAI-style model list, with version and load state. |
| `POST /v1/chat/completions` | API key | Loads the model if needed, then proxies the request, streaming or not. |
| `POST /v1/completions` | API key | The same, for the legacy completions endpoint. |
| `GET /admin/models` | admin token | Detailed status: pid, port, in-flight requests, errors, log path. |
| `POST /admin/models/{name}/load?wait=` | admin token | Preloads a model. With `wait=false` it returns 202 immediately. |
| `POST /admin/models/{name}/unload` | admin token | Stops an idle model; returns 503 if a request holds a lease. |

Details:

- **Model resolution:** if `model` is missing, empty or `"default"`, the request goes to `INFERENCE_DEFAULT_MODEL`.
- **Defaults merge:** each model's `default_params` are deep-merged into the request; client values win. `co_ta` defaults to `enable_thinking: false`.
- **Response headers:** completion responses carry `X-Inference-Model` and `X-Inference-Model-Version` after a model is resolved, including load, capacity and upstream connection errors. Model list entries also report their version.
- **Errors** use the OpenAI shape:

  | Status | Error | Notes |
  |---|---|---|
  | 404 | unknown model | |
  | 503 | load failure | |
  | 503 | at capacity | Sent with `Retry-After: 30`. |
  | 502 | upstream error | |
  | 401 | auth | |
  | 400 | bad request | |

## How models are managed

- **Lazy load:** the first request for a model starts its vLLM process. Concurrent requests share that one load.
- **Preload:** models listed in `INFERENCE_PRELOAD` load in the background; `/health` remains available and reports each model's load state.
- **LRU eviction:** at most `INFERENCE_MAX_LOADED` models run at once (default 1). When a new model is needed, the least recently used idle model is unloaded. If every loaded model is busy, the request gets a 503 capacity error.
- **Idle unload:** `INFERENCE_IDLE_UNLOAD_S` (optional) unloads models nobody has used for that long.
- **Crash recovery:** a watcher marks a dead vLLM process FAILED. The next request reloads it.
- **Leases:** a model in use, including for a whole stream, is never evicted underneath a request.
- **Clean shutdown:** SIGTERM/SIGINT allow active requests 5 s to finish, then cancel them and stop each vLLM process group (SIGTERM, 15 s grace, then SIGKILL). Each model logs to `logs/<model>.log` on a reserved free port in 20000–29999.

## Configuration (`INFERENCE_*` env vars)

| Variable | Default | Meaning |
|---|---|---|
| `INFERENCE_HOST`, `INFERENCE_PORT` | `0.0.0.0`, `8001` | Address the gateway listens on. |
| `INFERENCE_MODELS_FILE` | `Inference/models.yaml` | Catalog to load. |
| `INFERENCE_DEFAULT_MODEL` | — | Model used when a request names none. |
| `INFERENCE_PRELOAD` | — | Comma-separated models to load at startup. |
| `INFERENCE_MAX_LOADED` | `1` | Maximum models running at once. |
| `INFERENCE_IDLE_UNLOAD_S` | off | Idle time before a model is unloaded. |
| `INFERENCE_API_KEY` | none | Bearer key for `/v1/*`. Unset means open. |
| `INFERENCE_ADMIN_TOKEN` | none | Bearer token for `/admin/*`. |
| `INFERENCE_CORS_ORIGINS` | — | Allowed browser origins. |
| `INFERENCE_VLLM_CMD` | — | Overrides the catalog launcher, for example to run vLLM inside the container. |
| `INFERENCE_BACKEND_HOST`, `INFERENCE_PORT_RANGE` | `127.0.0.1`, `20000-29999` | Where the vLLM processes listen. |
| `INFERENCE_LOG_DIR`, `INFERENCE_REQUEST_TIMEOUT_S` | `logs`, `600` | Per-model logs, and the upstream request timeout. |

## Model catalog (`models.yaml`)

- **`co_ta` (production):**
  - Model: `google/gemma-4-31B-it-qat-w4a16-ct`, pinned with `--revision`.
  - Context and memory: 16k context, `--kv-cache-memory-bytes 16G`, `--gpu-memory-utilization 0.80`.
  - Generation settings: prefix caching on, thinking off, `--chat-template-content-format string`, `--language-model-only`.
  - Source: the recipe in `quant_qlora/quant_compare/deployment_note.md`.
- **`ornith9b`, `swift27b`, `q36a3b`:** the benchmark models from `Model_Benchmarks/sweep/registry.py`. They run with `--reasoning-parser qwen3` and thinking off.
- **`mock`:** runs `co_ta_inference.mock_server`, so you can develop on a laptop without a GPU.
- **Commented-out examples:** an external `base_url` model and the LoRA adapter `tutor_kv`.

## How to run

```bash
cd co_TA/Inference
uv sync
uv run pytest -q                                   # 196 tests, including real HTTP E2E

# Laptop, mock model:
INFERENCE_DEFAULT_MODEL=mock uv run python -m co_ta_inference
curl localhost:8001/health
uv run python examples/intelligence_smoke.py       # calls the gateway like Intelligence does

# Rowdy, real model:
mkdir -p logs && sbatch deploy/serve_gateway.sbatch   # preloads co_ta on :8001
```

## Review fixes and verification

- **Standards review:** no documented coding-standard violations found. Correctness review identified
  port reservation and shutdown problems; fixes were applied and reviewed again.
- **Spec review:** fixed blocking preloads, request lease safety during admin unload, completion error
  version headers, and Intelligence setup documentation. The OpenAI SDK needs a nonempty
  `OPENAI_API_KEY` even for an open gateway; use `not-needed` in that case.
- Reserve backend ports before awaiting subprocess creation, so simultaneous model loads cannot choose
  the same port. Shutdown now reaches process cleanup even during a long load or stream.
- Reject nonfinite configuration timeouts and request numbers; normalize malformed shell-style catalog
  arguments to `CatalogError`. Add `.ruff_cache/` to `.gitignore`.
- Fix launcher environment precedence, honor `INFERENCE_PORT`, and quote commands compatibly with
  Python's `shlex`. Explicit job exports override `.env` defaults.
- Regression failures were reproduced before fixes. Final `uv run --frozen pytest -q --tb=short`:
  **196 passed in 75.83 s**. `bash -n deploy/serve_gateway.sbatch` also passes.
- Eight real CLI/HTTP E2E cases cover the actual Intelligence client, concurrent lazy loading, defaults,
  auth, SSE, legacy completions, stream disconnect/leases, LRU swaps, `kill -9` recovery, and SIGTERM/SIGINT
  during loading and streaming. Thirty-six launcher tests include signal forwarding through real `uv`.
  No E2E mock processes remained.
- Live read-only `sinfo` on Rowdy verified `gb10` is up, with an infinite partition time limit and
  `gpu:nvidia_gb10:1`; the Slurm header agrees with the existing serving recipe.
- **Real GPU smoke:** Rowdy job **1194**, c001, used the exact pinned `co_ta` recipe with 16k context,
  explicit prefix caching and string content format. Health answered during preload in about 2 s;
  the model reached READY in **280.493 s**. Chat returned **37 output tokens in 4.958 s** with the
  expected model/version headers. SSE returned **33 chunks plus `[DONE]` in 2.792 s**. SIGTERM cleanup
  took **1.273 s**, with no forced gateway or backend fallback kills. All recorded test process PIDs
  were absent during Slurm step teardown. See [`deploy/hardware_validation.json`](deploy/hardware_validation.json)
  for source fingerprints, command, timings and the precise scope of cleanup observations.

## Follow-up fixes

- A backend exiting immediately after a successful health check can no longer be published as READY;
  a real-process regression verifies the failure and subsequent recovery.
- Installed wheels now contain their default model catalog. A wheel is built and loaded outside the
  checkout in the regression test. Hatchling is an explicit development dependency for this check.
- Malformed Unicode requests return OpenAI-shaped 400 errors. Invalid JSON defaults and metadata that
  cannot safely be used as HTTP headers fail catalog validation. Invalid bind ports and environment
  settings fail with a concise CLI configuration error.
- The Slurm launcher requires both API/admin credentials for public binding and supports an open
  loopback tunnel. Preflight checks runtime imports, prepared environments, model names and log paths;
  failed preloads or startup timeouts fail the job and stop its gateway.
- Checkout discovery accounts for Slurm's copied spool script, explicit `INFERENCE_DIR` and supported
  submission-directory layouts. Preflight comes from the selected checkout. Slurm output uses the
  submission directory without a precreated `logs/` directory.
- Loopback tunnel commands reach the compute node's bind address and include the cluster username,
  rather than assuming the laptop username.

## Known issues and open items

1. **Latency does not meet the contract.** The target remains p95 under 5 s for a 300-token reply.
   Current Gemma decode measurements cannot support that target. A cached Qwen NVFP4 model has
   promising short-prompt single-user measurements and stronger stored final-answer scores, but these
   do not establish representative prompt p95 or eight-student capacity. Job **1197** tests exactly
   300 output tokens with 1500/2250/3000-token prompts at concurrency 1 and 8; it is queued because
   the usable GB10 nodes are occupied. The [latency findings](deploy/latency_findings.md) cite the raw
   evidence; [latency validation](deploy/latency_validation.json) records live status and eventual
   results. No production model or `API_CONTRACT.md` change has been made.

Production setup now fails clearly if dependencies or credentials are missing. Prepare the uv
environment and cache HF snapshots on a login node before serving offline. The library/development
gateway retains optional auth; the public Slurm launcher requires both credentials.

The GPU test used an explicitly authorized temporary snapshot at
`/scratch/rowdy/gopal21/co_ta_gateway_smoke.RTfZTfUH`, localhost-only binding, and one GB10/20 CPUs
with a 15-minute job limit. The expected Unison-synced gateway path was absent at submission time.
The test service has been stopped; temporary logs remain for inspection.

## Next steps

- Commit `Inference/` to co_TA on a branch and open a PR. This waits for your go-ahead.
- Optionally, open a PR against `API_CONTRACT.md` §2 to record the gateway URL, the model name and version headers, and the gap against the latency target.
