# co_TA Inference gateway

The Inference side of [API_CONTRACT.md §2](../API_CONTRACT.md#2-intelligence--inference). It is a FastAPI service
that speaks the OpenAI API and owns all model loading. It starts `vllm serve` subprocesses on demand,
health-checks them, evicts and unloads them, and proxies requests to them.

```
 Human Interface ──/v1/ask──▶ Intelligence (RAG) ──/v1/chat/completions──▶ Inference gateway :8001 ──▶ vllm serve (one per model)
   (UI, sessions)              co_TA/Intelligence      LLM_BACKEND=openai_compatible     co_TA/Inference        127.0.0.1:20000-29999
```

Production runs on a rowdy GB10 node with vLLM inside the Model_Benchmarks Apptainer image. On a laptop, the
`mock` model stands in for vLLM, with no GPU needed.

## Quickstart (laptop, mock model)

```bash
cd co_TA/Inference
uv sync
INFERENCE_DEFAULT_MODEL=mock uv run python -m co_ta_inference      # http://localhost:8001
```

```bash
curl -s localhost:8001/health
curl -s localhost:8001/v1/models
curl -s localhost:8001/v1/chat/completions -H 'Content-Type: application/json' \
  -d '{"model": "mock", "messages": [{"role": "user", "content": "What is a time constant?"}], "max_tokens": 600}'
curl -sN localhost:8001/v1/chat/completions -H 'Content-Type: application/json' \
  -d '{"model": "mock", "messages": [{"role": "user", "content": "What is a time constant?"}], "stream": true}'
```

The first request to a model loads it. For the mock that takes under a second; for a real model it can take
minutes. `"model"` may be omitted or sent as `"default"` to use `INFERENCE_DEFAULT_MODEL`.

To check the path Intelligence uses, run its real client against the gateway (no Supabase needed):

```bash
uv run python examples/intelligence_smoke.py --model mock            # rag.llm.OpenAICompatibleLLM
uv run python examples/intelligence_smoke.py --model mock --direct   # plain openai client + version header
```

## Plugging in Intelligence

Set these in `co_TA/Intelligence/.env` (or the environment):

```bash
LLM_BACKEND=openai_compatible
LLM_BASE_URL=http://<host>:8001/v1      # e.g. http://localhost:8001/v1 through an ssh tunnel
LLM_MODEL=co_ta
OPENAI_API_KEY=<INFERENCE_API_KEY>      # use "not-needed" if the gateway has no API key
```

Intelligence sends a non-streaming chat completion with `max_tokens: 600` and reads
`choices[0].message.content`. The OpenAI SDK requires a nonempty API key even for an open gateway.
Buffered completion responses use the gateway name (`co_ta`) in the `model` field; SSE chunks are relayed
unchanged. Completion responses carry `X-Inference-Model` and `X-Inference-Model-Version` headers once a
model is resolved, including load, capacity and upstream connection errors. `/v1/models` lists each
model's `version`, so eval results can be tied to an exact checkpoint, as the contract asks.

## Calling it directly (frontend or anything else)

The API is plain OpenAI Chat Completions, so any OpenAI SDK works with `baseURL: "http://<host>:8001/v1"`,
including `stream: true`. For browser calls, list the page origins in `INFERENCE_CORS_ORIGINS`
(comma-separated). Per the contract, students should go through Intelligence. Direct browser access is only
for internal tools, and should sit behind `INFERENCE_API_KEY`.

## Running on rowdy

```bash
cd ~/AI_ECE_Tutor/co_TA/Inference
../../Model_Benchmarks/ctr uv sync --frozen   # prepare dependencies on a login node
# Set INFERENCE_API_KEY and INFERENCE_ADMIN_TOKEN in .env (chmod 600), then:
sbatch deploy/serve_gateway.sbatch
tail -f slurm-co_ta-gateway-<jobid>.out
```

[`deploy/serve_gateway.sbatch`](deploy/serve_gateway.sbatch) asks for one GB10 GPU (`-A mithuna -p gb10`, as in
`Model_Benchmarks/quant_qlora/serving/serve_lora.sbatch`). It sets the GB10 and offline-HF environment and points
`INFERENCE_VLLM_CMD` at `Model_Benchmarks/ctr vllm serve`. It preloads `co_ta`, serves on port 8001, and once
`co_ta` is ready prints the `LLM_BASE_URL` to use plus an `ssh -N -L 8001:<node>:8001 rowdy` tunnel command.
If `uv` is not on the node's PATH, the gateway runs inside the container instead (`GATEWAY_RUNTIME`, see the script
header). In that case, run `../../Model_Benchmarks/ctr uv sync --frozen` once in this directory on a login node.
Override settings with `sbatch --export=ALL,INFERENCE_PRELOAD=q36a3b,...`. Secrets go in `Inference/.env`
(chmod 600), which the script sources. Explicit job exports take precedence over this file.

The launcher requires both credentials for a public bind. For an open, tunnel-only service, set
`INFERENCE_HOST=127.0.0.1`; the startup output prints a tunnel through the compute node. Gateway
development outside this launcher keeps its optional auth settings.

The launcher validates its runtime, model names and configuration before opening a socket. Compute
nodes use the already prepared environment offline; missing dependencies, failed preloads and startup
timeouts fail the job and stop its gateway. Slurm writes `slurm-%x-%j.out` in the submission directory,
so it needs no precreated log directory. Model logs still go to `logs/<jobid>/` by default.
For a custom checkout submitted from an unrelated directory, export an absolute `INFERENCE_DIR`
before `sbatch`. The launcher handles Slurm's copied script separately from the source checkout.

## Models ([`models.yaml`](models.yaml))

| Name | Checkpoint | Notes |
|---|---|---|
| `co_ta` | `google/gemma-4-31B-it-qat-w4a16-ct` | Production default. Verified GB10 recipe, thinking off, prefix caching on. |
| `ornith9b` | `ukisai/Swift-1.5-Ornith-9B` (bf16) | Alternate from the GB10 sweep, thinking off. |
| `swift27b` | `ukisai/Swift-1.5-Qwen3.8-27b` (bf16) | Alternate, thinking off. |
| `q36a3b` | `nvidia/Qwen3.6-35B-A3B-NVFP4` | Alternate, thinking off. Best measured accuracy in the sweep. |
| `mock` | none | Laptop/dev echo server (`co_ta_inference.mock_server`). |

**Latency caveat.** The contract targets p95 < 5 s for a 300-token reply. Gemma 4 31B W4A16 decodes at about
11.7 tok/s on GB10, which puts a 300-token reply near 26 s. The fastest sweep configs (Ornith NVFP4 and Qwen3.6-A3B
NVFP4, thinking off) measured 9.6-16.4 s p90 per full answer at 8 concurrent students
(`Model_Benchmarks/results/ece2k7-20261018/BENCHMARK_SUMMARY.md`). No measured config meets the target yet. Sources are cited in comments in `models.yaml`.

**Hardware validation (2026-11-11).** Rowdy job 1194 on c001 verified the pinned `co_ta` recipe with
16k context, explicit prefix caching and string content format. Health remained available during
preload; real chat, streaming, model/version headers and shutdown passed. The model loaded in 280.5 s;
a 37-token response took 4.96 s. This smoke test does not measure the 300-token p95 target.
See [`deploy/hardware_validation.json`](deploy/hardware_validation.json) for evidence and cleanup details.

The [latency investigation](deploy/latency_findings.md) compares the actual prior workloads and quality
results. A fixed-300-token Qwen feasibility experiment is queued as job 1197; its
[status and results](deploy/latency_validation.json) distinguish pending work from measurements.

**Adding a model.** Add an entry under `models:`. The key is the name clients send as `"model"`.

```yaml
  my-model:
    model: org/hf-id-or-/local/path        # passed to `vllm serve`
    version: "org/hf-id@<revision> (quant, settings)"   # reported to clients; pin with --revision
    args: ["--revision", "<sha>", "--gpu-memory-utilization", "0.85"]   # appended after defaults.args
    default_params:                        # deep-merged into every request; client keys win
      chat_template_kwargs: {enable_thinking: false}
    # env: {...}  launcher: [...]  startup_timeout_s: 1800  description: "..."
  someone-elses-server:                    # external: never launched, just proxied
    base_url: http://host:8000/v1
    upstream_model: their-name
    version: "..."
```

The gateway passes `--served-model-name <key> --host 127.0.0.1 --port <free port>` itself, and `defaults.args`
(`--max-model-len 16384`) applies to every managed model. Run `uv run pytest -q tests/test_models_yaml.py`
after editing.

Generation defaults must contain JSON values. Model names and versions must be valid HTTP header
values (Latin-1 encodable, without control characters); descriptions may contain arbitrary Unicode.
The installed wheel includes its default catalog, and `INFERENCE_MODELS_FILE` selects a custom one.

## Model lifecycle

- **Lazy load.** A managed model starts on its first request, and that request waits until vLLM's `/health`
  returns 200. Concurrent requests for a loading model share one load.
- **Preload.** Models in `INFERENCE_PRELOAD` load in the background at startup. The gateway accepts
  connections immediately; `/health` reports each model's state, including `loading`. A completion
  request for a loading model waits for the shared load.
- **Eviction.** At most `INFERENCE_MAX_LOADED` managed models are resident (default 1, which is right for GB10).
  Loading another model stops the least-recently-used idle one. If every loaded model is busy, the request gets
  `503 capacity_error` with `Retry-After: 30`.
- **Idle unload.** With `INFERENCE_IDLE_UNLOAD_S` set, idle models are stopped after that many seconds.
- **Leases.** Requests hold their model through completion or stream disconnect. Automatic eviction and
  admin unload both respect active leases; attempting to unload a busy model returns `503 capacity_error`.
- **Failure and retry.** If vLLM exits or misses `startup_timeout_s`, the model goes to `failed` and the request
  gets `503 model_load_error` with the last log lines. A crash while serving also marks it `failed`. Failures
  are not sticky: the next request retries the load.
- **Logs.** Each subprocess appends to `INFERENCE_LOG_DIR/<model>.log` (default `logs/`; the sbatch script uses
  `logs/<jobid>/`).
- **Shutdown.** On SIGTERM or SIGINT the CLI allows active requests 5 s to finish, then cancels them
  and stops every subprocess: SIGTERM to its process group, 15 s grace, then SIGKILL.

## API

| Route | Auth | Purpose |
|---|---|---|
| `GET /health` | none | `{"status", "version", "default_model", "models": {name: state}}` |
| `GET /v1/models`, `GET /v1/models/{name}` | API key | OpenAI model list plus `version`, `state`, `description` |
| `POST /v1/chat/completions` | API key | Proxied to the model; `stream: true` relays SSE |
| `POST /v1/completions` | API key | Same, legacy completions |
| `GET /admin/models` | admin token | Full status per model: state, pid, port, in_flight, error, log_path |
| `POST /admin/models/{name}/load?wait=true` | admin token | Load now; `wait=false` returns 202 and loads in the background |
| `POST /admin/models/{name}/unload` | admin token | Stop an idle subprocess; 503 if in use |

States: `unloaded`, `loading`, `ready`, `failed`, `stopping`. With `INFERENCE_API_KEY` set, `/v1/*` need
`Authorization: Bearer <key>`. With `INFERENCE_ADMIN_TOKEN` set, `/admin/*` need `Authorization: Bearer <token>`.
If no admin token is set, the admin routes are open, which is only safe in dev.

```bash
curl -s -X POST -H "Authorization: Bearer $INFERENCE_ADMIN_TOKEN" "localhost:8001/admin/models/q36a3b/load?wait=false"
```

Errors are OpenAI-shaped: `{"error": {"message": ..., "type": ..., "code": ...}}`.

| Status | `type` | When |
|---|---|---|
| 400 | `invalid_request_error` | Body is not JSON, or has no `messages` (`prompt` for `/v1/completions`) |
| 401 | `authentication_error` | Missing or wrong bearer token |
| 404 | `invalid_request_error`, code `model_not_found` | Unknown model |
| 502 | `upstream_error` | vLLM unreachable or timed out (`INFERENCE_REQUEST_TIMEOUT_S`) |
| 503 | `model_load_error` | The model failed to start |
| 503 | `capacity_error` | All loaded models are busy and none can be evicted (`Retry-After: 30`) |

Upstream errors (for example a vLLM 400 for a too-long prompt) pass through with vLLM's status and body.

## Configuration

All settings are `INFERENCE_*` environment variables. [`.env.example`](.env.example) lists every one with its
default. The gateway does not read `.env` itself, so use `uv run --env-file .env python -m co_ta_inference`.
`python -m co_ta_inference --host/--port/--models-file/--log-level` override the environment.

## Tests

```bash
uv run pytest -q                              # unit tests and real HTTP/mock-subprocess E2E tests
uv run pytest -q tests/test_models_yaml.py    # just the shipped catalog
```
