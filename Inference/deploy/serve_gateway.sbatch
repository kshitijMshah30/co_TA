#!/bin/bash
#SBATCH -A mithuna
#SBATCH -p gb10
#SBATCH --gres=gpu:1
#SBATCH -c 20
#SBATCH -t 08:00:00
#SBATCH -J co_ta-gateway
#SBATCH -o slurm-%x-%j.out
#
# Run the co_TA Inference gateway on one rowdy GB10 node. The gateway owns model loading: it starts
# `vllm serve` (inside the Model_Benchmarks Apptainer image, via ./ctr) for co_ta at startup and for other
# models on demand, and serves the OpenAI API on port 8001.
#
#   sbatch ~/AI_ECE_Tutor/co_TA/Inference/deploy/serve_gateway.sbatch
#   sbatch --export=ALL,INFERENCE_PRELOAD=q36a3b,INFERENCE_DEFAULT_MODEL=q36a3b .../serve_gateway.sbatch
#
# Account, partition, GPU and CPU flags follow Model_Benchmarks/quant_qlora/serving/serve_lora.sbatch.
# Check the partition's time limit with `sinfo -p gb10 -o %l` before raising -t.
#
# Where the gateway itself runs (GATEWAY_RUNTIME):
#   host       `uv run` on the node; vLLM goes through `ctr vllm serve`. Needs uv on the host PATH.
#   container  `ctr uv run` inside the Apptainer image (which ships uv); vLLM is called directly from the
#              Model_Benchmarks .venv, because apptainer cannot be nested. First sync once on a login node:
#                cd ~/AI_ECE_Tutor/co_TA/Inference && ~/AI_ECE_Tutor/Model_Benchmarks/ctr uv sync --frozen
#   auto       host if `uv` is on PATH, else container (default).
#
# Secrets: put INFERENCE_API_KEY / INFERENCE_ADMIN_TOKEN in Inference/.env (chmod 600). It is sourced below.
# Both credentials are required for nonloopback binding. Loopback deployment may run without keys.
set -uo pipefail

die() { echo "== ERROR: $*" >&2; exit 1; }
for required_command in python3 curl; do
  command -v "$required_command" >/dev/null 2>&1 || die "required command not found: $required_command"
done
if [[ -z ${INFERENCE_DIR:-} ]]; then
  project_candidates=()
  # Slurm executes a copy from its spool directory, so BASH_SOURCE identifies
  # the checkout only when this script is run directly outside a Slurm job.
  if [[ -z ${SLURM_JOB_ID:-} ]]; then
    project_candidates+=("$(dirname "${BASH_SOURCE[0]}")/..")
  fi
  if [[ -n ${SLURM_SUBMIT_DIR:-} ]]; then
    project_candidates+=("$SLURM_SUBMIT_DIR" "$SLURM_SUBMIT_DIR/Inference"
                        "$SLURM_SUBMIT_DIR/co_TA/Inference" "$SLURM_SUBMIT_DIR/..")
  fi
  project_candidates+=("$HOME/AI_ECE_Tutor/co_TA/Inference")
  for project_candidate in "${project_candidates[@]}"; do
    if [[ -f $project_candidate/pyproject.toml && -f $project_candidate/deploy/preflight.py ]]; then
      INFERENCE_DIR=$project_candidate
      break
    fi
  done
  [[ -n ${INFERENCE_DIR:-} ]] || die "cannot locate the Inference checkout; export INFERENCE_DIR before sbatch"
fi
cd "$INFERENCE_DIR" || { echo "no Inference dir at $INFERENCE_DIR"; exit 1; }
export INFERENCE_DIR=$PWD
DEPLOY_DIR=$INFERENCE_DIR/deploy
[[ -f $DEPLOY_DIR/preflight.py ]] || die "no deployment helper at $DEPLOY_DIR/preflight.py"
# Explicit job exports take precedence over local .env defaults.
gateway_overrides=()
while IFS= read -r override_key; do
  case $override_key in
    INFERENCE_*|MB_ROOT|CTR|GATEWAY_RUNTIME|PORT|STARTUP_TIMEOUT_S|HF_HOME|MAX_JOBS)
      gateway_overrides+=("$override_key=${!override_key}") ;;
  esac
done < <(compgen -e)
if [[ -f .env ]]; then
  set -a
  source .env || die "cannot load $INFERENCE_DIR/.env"
  set +a
fi
if (( ${#gateway_overrides[@]} )); then export "${gateway_overrides[@]}"; fi

MB_ROOT=${MB_ROOT:-$(cd "$INFERENCE_DIR/../.." && pwd)/Model_Benchmarks}
CTR=${CTR:-$MB_ROOT/ctr}
GATEWAY_RUNTIME=${GATEWAY_RUNTIME:-auto}
PORT=${PORT:-${INFERENCE_PORT:-8001}}
STARTUP_TIMEOUT_S=${STARTUP_TIMEOUT_S:-1800}   # gateway up + preloaded model READY
[[ -x $CTR ]] || { echo "no ctr wrapper at $CTR"; exit 1; }

# Same environment as serve_lora.sbatch:25-26 and sweep/serve_lib.sh:27-32. The HF cache is the default
# ~/.cache/huggingface (on NFS), already populated by the benchmark jobs; nothing is downloaded on the node.
export HF_HOME=${HF_HOME:-$HOME/.cache/huggingface}
export HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 VLLM_NO_USAGE_STATS=1 DO_NOT_TRACK=1
export PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True   # GB10 workaround A
export MAX_JOBS=${MAX_JOBS:-6}                             # FlashInfer JIT parallelism (22 jobs OOM-killed job 815)
export PYTHONUNBUFFERED=1
# VLLM_CACHE_ROOT stays at vLLM's default (~/.cache/vllm) so compiled graphs survive restarts. The benchmarks
# used a per-job /tmp cache only to measure cold starts; GB10 /tmp has ~9 GB free.

export INFERENCE_HOST=${INFERENCE_HOST:-0.0.0.0}
export INFERENCE_PORT=$PORT
export INFERENCE_DEFAULT_MODEL=${INFERENCE_DEFAULT_MODEL:-co_ta}
export INFERENCE_PRELOAD=${INFERENCE_PRELOAD-co_ta}
export INFERENCE_MAX_LOADED=${INFERENCE_MAX_LOADED:-1}     # one big model per GB10 node
export INFERENCE_LOG_DIR=${INFERENCE_LOG_DIR:-$INFERENCE_DIR/logs/${SLURM_JOB_ID:-local}}
mkdir -p "$INFERENCE_LOG_DIR" || die "cannot create log directory $INFERENCE_LOG_DIR"

if [[ $GATEWAY_RUNTIME == auto ]]; then
  if command -v uv >/dev/null 2>&1; then GATEWAY_RUNTIME=host; else GATEWAY_RUNTIME=container; fi
fi
# Settings.from_env parses the launcher with shlex, which understands POSIX
# single quotes but not the ANSI-C quoting Bash printf %q can produce.
quote_command() { python3 -c 'import shlex,sys; print(" ".join(map(shlex.quote, sys.argv[1:])))' "$@"; }
case $GATEWAY_RUNTIME in
  host)
    command -v uv >/dev/null 2>&1 || die "required command not found: uv"
    [[ -x $INFERENCE_DIR/.venv/bin/python ]] || die "prepare the gateway environment first: cd $INFERENCE_DIR && uv sync --frozen"
    export INFERENCE_VLLM_CMD=${INFERENCE_VLLM_CMD:-"$(quote_command "$CTR" vllm serve)"}
    RUNTIME=(uv run --offline --frozen --no-sync) ;;
  container)
    "$CTR" test -x "$INFERENCE_DIR/.venv/bin/python" || die "prepare the gateway environment first: cd $INFERENCE_DIR && $CTR uv sync --frozen"
    export INFERENCE_VLLM_CMD=${INFERENCE_VLLM_CMD:-"$(quote_command "$MB_ROOT/.venv/bin/vllm" serve)"}
    RUNTIME=("$CTR" uv run --offline --frozen --no-sync) ;;
  *) echo "GATEWAY_RUNTIME must be auto, host or container (got $GATEWAY_RUNTIME)"; exit 1 ;;
esac
PRELOAD_NAMES=$("${RUNTIME[@]}" python "$DEPLOY_DIR/preflight.py") || die "deployment preflight failed"
GATEWAY=("${RUNTIME[@]}" python -m co_ta_inference)

NODE=$(hostname -s)
FQDN=$(hostname -f 2>/dev/null || echo "$NODE")
echo "== $(date -Is) job=${SLURM_JOB_ID:-none} node=$FQDN runtime=$GATEWAY_RUNTIME"
echo "== INFERENCE_VLLM_CMD=$INFERENCE_VLLM_CMD"
echo "== default=$INFERENCE_DEFAULT_MODEL preload=$INFERENCE_PRELOAD max_loaded=$INFERENCE_MAX_LOADED logs=$INFERENCE_LOG_DIR"
GW_PID=""
stop() {
  local status=$?
  trap - EXIT TERM INT
  # The gateway stops its vLLM subprocesses on SIGTERM (SIGTERM, 15 s grace, then SIGKILL).
  if [[ -n $GW_PID ]] && kill -0 "$GW_PID" 2>/dev/null; then
    kill -TERM "$GW_PID" 2>/dev/null || true
    wait "$GW_PID" || true
  fi
  exit "$status"
}
trap stop EXIT
trap 'exit 143' TERM INT

"${GATEWAY[@]}" </dev/null &
GW_PID=$!

# Wait until the gateway answers and the preloaded model is READY (or FAILED).
T0=$(date +%s)
STATE=""
case $INFERENCE_HOST in
  0.0.0.0|localhost) HEALTH_HOST=127.0.0.1 ;;
  ::) HEALTH_HOST='[::1]' ;;
  *:*) HEALTH_HOST="[$INFERENCE_HOST]" ;;
  *) HEALTH_HOST=$INFERENCE_HOST ;;
esac
while kill -0 "$GW_PID" 2>/dev/null; do
  HEALTH=$(curl -sf --connect-timeout 3 --max-time 5 "http://$HEALTH_HOST:$PORT/health" 2>/dev/null || true)
  if [[ -n $HEALTH ]]; then
    STATE=$(python3 -c 'import json,sys; models=json.loads(sys.argv[1])["models"]; states=[models.get(n) for n in json.loads(sys.argv[2])]; print("failed" if "failed" in states else "ready" if all(s == "ready" for s in states) else "loading")' \
              "$HEALTH" "$PRELOAD_NAMES" 2>/dev/null)
    [[ $STATE == failed ]] && die "preload failed; see $INFERENCE_LOG_DIR"
    [[ $STATE == ready ]] && break
  fi
  if (( $(date +%s) - T0 > STARTUP_TIMEOUT_S )); then die "startup timed out after ${STARTUP_TIMEOUT_S}s"; fi
  sleep 5
done
kill -0 "$GW_PID" 2>/dev/null || { echo "== gateway exited during startup"; wait "$GW_PID"; exit 2; }

case $INFERENCE_HOST in
  0.0.0.0|::) ACCESS_HOST=$FQDN ;;
  *) ACCESS_HOST=$HEALTH_HOST ;;
esac
TUNNEL_COMMAND="ssh -N -L $PORT:$NODE:$PORT rowdy"
case $INFERENCE_HOST in
  localhost|127.*|::1)
    cluster_user=$(id -un) || die "cannot identify the cluster user for the SSH tunnel"
    TUNNEL_COMMAND="ssh -J rowdy -N -L $PORT:$HEALTH_HOST:$PORT $cluster_user@$NODE" ;;
esac
cat <<EOF
== $(date -Is) gateway up after $(( $(date +%s) - T0 ))s: http://$ACCESS_HOST:$PORT  (preload state: ${STATE:-n/a})
   Intelligence settings (direct connection; loopback requires a tunnel):
     LLM_BACKEND=openai_compatible
     LLM_BASE_URL=http://$ACCESS_HOST:$PORT/v1
     LLM_MODEL=$INFERENCE_DEFAULT_MODEL
   From a laptop, tunnel through the login node ('rowdy' ssh alias), then use http://localhost:$PORT/v1:
     $TUNNEL_COMMAND
   Check: curl -s http://localhost:$PORT/health
EOF

wait "$GW_PID"
RC=$?
echo "== $(date -Is) gateway exited rc=$RC"
exit $RC
