#!/usr/bin/env bash
#SBATCH -A mithuna
#SBATCH -p gb10
#SBATCH --gres=gpu:1
#SBATCH -c 20
#SBATCH -t 02:30:00
#SBATCH -o /scratch/rowdy/<purdue-user>/t23/logs/%x-%j.out
#SBATCH -e /scratch/rowdy/<purdue-user>/t23/logs/%x-%j.out
#
# One engine per job: launch -> time startup -> profile -> shared load tests.
#   sbatch -J vllm-9b --export=ALL,ENGINE=vllm,MODEL=qwen3.5-9b serve_bench.sbatch
# ENGINE: vllm-ngc (official NGC vLLM) | vllm (community GB10 build) | pytorch | trtllm (1.3, PyTorch backend) | trt-engine (0.21 compiled engine)
# Optional: EXTRA="<more vllm flags>"  SMOKE=1 (tiny matrix)  MAXLEN=16384
S=/scratch/rowdy/<purdue-user>; T=$S/t23; cd $T
: "${ENGINE:?}" "${MODEL:?}"
MAXLEN=${MAXLEN:-16384}; EXTRA=${EXTRA:-}; PORT=8000
TAG=${ENGINE}_${MODEL}_${SLURM_JOB_ID}; R=$T/results/$TAG; mkdir -p $R
SLOG=$R/server.log; URL=http://127.0.0.1:$PORT/v1
export APPTAINERENV_HF_HUB_OFFLINE=1 APPTAINERENV_TRANSFORMERS_OFFLINE=1
export APPTAINERENV_VLLM_NO_USAGE_STATS=1 APPTAINERENV_PYTHONUNBUFFERED=1 APPTAINERENV_PYTHONFAULTHANDLER=1
say() { printf '\n===== %s (t+%ds) =====\n' "$*" "$SECONDS"; }

THINK=()
[[ $MODEL == qwen3* || $MODEL == smollm3* || $MODEL == nemotron* || $MODEL == nvidia_NVIDIA-Nemotron* ]] && THINK=(--default-chat-template-kwargs '{"enable_thinking": false}')
case $ENGINE in
  vllm)     SIF=$S/vllm-gb10.sif ;;
  vllm-ngc) SIF=$S/vllm.sif ;;
  pytorch)  SIF=${PT_SIF:-$S/vllm-gb10.sif} ;;
  trtllm)   SIF=$S/containers/trtllm_1.3.0rc29.sif ;;
  trt-engine) SIF=${TRT_SIF:-$S/containers/tritonserver_25_08-trtllm-python-py3.sif} ;;
esac
if [[ $ENGINE == pytorch ]]; then
  CMD=(python3 $T/serve_hf2.py --model $S/models/$MODEL --served-model-name $MODEL --port $PORT)
elif [[ $ENGINE == trt-engine ]]; then
  # Classic path: compiled TensorRT engine from trt_build.sbatch (TRT-LLM 0.21)
  # Open MPI inside the container must not see Slurm, or MPI_Comm_spawn tries srun and fails.
  # trtllm-llmapi-launch calls `python`; the container only ships python3.
  export APPTAINERENV_PREPEND_PATH=$T/shim
  AFLAGS="--cleanenv --env OMPI_MCA_plm=isolated,OMPI_MCA_rmaps_base_oversubscribe=1"
  # SMSHIM=1: see smshim.c (reports the GB10 as sm_120 so the 0.21 kernels are accepted)
  [[ ${SMSHIM:-0} == 1 ]] && AFLAGS="$AFLAGS --env LD_PRELOAD=$T/shim/libsmshim.so"
  CMD=(mpirun -n 1 --oversubscribe --allow-run-as-root trtllm-llmapi-launch trtllm-serve serve $T/trt_engines/$MODEL/engine${ETAG:-} --tokenizer $S/models/$MODEL --host 127.0.0.1 --port $PORT $EXTRA)
elif [[ $ENGINE == trtllm ]]; then
  # TRT-LLM 1.3: PyTorch backend is the only serve backend. Thinking is turned
  # off through a patched copy of the model's own chat template.
  TPL=(); [[ $MODEL == qwen3.5* ]] && TPL=(--chat_template $T/qwen3.5_nothink.jinja)
  CMD=(trtllm-serve serve $S/models/$MODEL --served_model_name $MODEL --host 127.0.0.1 --port $PORT
       --max_seq_len $MAXLEN --kv_cache_free_gpu_memory_fraction ${KVFRAC:-0.3} --no-telemetry "${TPL[@]}" $EXTRA)
else
  # --safetensors-load-strategy eager is REQUIRED on the rowdy GB10 nodes:
  # the default mmap -> cuda weight copy deadlocks (see SETUP_NOTES).
  # SPEC_DRAFT=<model dir>: speculative decoding with a small draft model (SPEC_K tokens ahead)
  SPEC=()
  [[ -n ${SPEC_DRAFT:-} ]] && SPEC=(--speculative-config "{\"method\": \"${SPEC_METHOD:-draft_model}\", \"model\": \"$S/models/$SPEC_DRAFT\", \"num_speculative_tokens\": ${SPEC_K:-4}}")
  # SPEC_JSON='<raw json>': any other method, e.g. {"method":"ngram","num_speculative_tokens":4,"prompt_lookup_max":4}
  [[ -n ${SPEC_JSON:-} ]] && SPEC=(--speculative-config "$SPEC_JSON")
  CMD=(vllm serve $S/models/$MODEL --served-model-name $MODEL --host 127.0.0.1 --port $PORT
       --safetensors-load-strategy eager --max-model-len $MAXLEN "${THINK[@]}" "${SPEC[@]}" $EXTRA)
fi

say "environment"
{
  hostname; date; uname -srm
  nvidia-smi --query-gpu=name,driver_version --format=csv,noheader
  nvidia-smi | grep -o "CUDA Version: [0-9.]*"
  apptainer --version; echo "container: $SIF"
  apptainer exec --nv -B $S $SIF python3 $T/versions.py 2>/dev/null
  echo "launch: apptainer exec --nv -B $S $SIF ${CMD[*]}"
} | tee $R/versions.txt

( while true; do
    g=$(nvidia-smi --query-gpu=utilization.gpu,temperature.gpu,power.draw --format=csv,noheader,nounits | tr -d ' ')
    m=$(nvidia-smi --query-compute-apps=used_memory --format=csv,noheader,nounits | paste -sd+ | bc 2>/dev/null)
    f=$(free -m | awk '/Mem:/{print $3","$7}')
    echo "$(date +%s),$g,$m,$f"; sleep 2
  done ) > $R/telemetry.csv 2>/dev/null &
TELE=$!

say "launch"
t0=$(date +%s.%N)
apptainer exec --nv ${AFLAGS:-} -B $S $SIF "${CMD[@]}" > $SLOG 2>&1 &
ready=0
sleep 5   # give the server process time to appear before the "exited early" check
for i in $(seq 1 ${WAITSTEPS:-360}); do
  if curl -sf $URL/models >/dev/null; then ready=1; break; fi
  if ! pgrep -f "serve_hf2.py|vllm serve|trtllm-serve" >/dev/null; then echo "server exited early"; break; fi
  if (( i % 12 == 0 )); then
    echo "  waiting t+$((i*5))s: $(tr '\r' '\n' < $SLOG | grep -v '^$' | tail -1 | cut -c1-160)"
  fi
  sleep 5
done
STARTUP=$(echo "$(date +%s.%N) - $t0" | bc)
echo "ready=$ready startup_s=$STARTUP" | tee $R/startup.txt
if [[ $ready != 1 ]]; then
  pkill -ABRT -f "trtllm-serve|vllm serve|serve_hf2.py"; sleep 5   # faulthandler stack dump
  say "SERVER FAILED - log tail"
  tr '\r' '\n' < $SLOG | grep -v '^$' | tail -${FAILTAIL:-80} | cut -c1-400
  kill $TELE; pkill -f "serve_hf2.py|vllm serve|trtllm-serve"; exit 1
fi
tr '\r' '\n' < $SLOG | grep -E "Model loading took|TRT-LLM|Loading weights|KV cache|max_seq_len|took [0-9.]+ s|Loading weights took|Graph capturing|KV cache|Maximum concurrency|attention backend|cpu load|on cuda" | cut -c1-220 | tail -20

say "smoke request"
curl -s $URL/chat/completions -H 'content-type: application/json' \
  -d "{\"model\":\"$MODEL\",\"max_tokens\":60,\"temperature\":0,\"messages\":[{\"role\":\"user\",\"content\":\"In one sentence, what does a DMM measure?\"}]}" \
  | tee $R/smoke.json | cut -c1-700; echo

PY=python3
say "profiles (startup vs warm; short / code / long)"
$PY $T/prof_requests.py --base-url $URL --model $MODEL --engine $ENGINE --out $R/profile.json

if [[ ${IMAGE:-0} == 1 ]]; then
  say "image request (multimodal path)"
  $PY $T/image_smoke.py --base-url $URL --model $MODEL --engine $ENGINE --out $R/image.json
fi
if [[ ${EVAL:-0} == 1 ]]; then
  say "fixed mini evaluation (Task 4 quality check)"
  $PY $T/eval_fixed.py --base-url $URL --model ${EVAL_MODEL:-$MODEL} --label ${EVAL_MODEL:-$MODEL} \
    --data $T/tutor_examples.jsonl --out $R/eval.json
fi
if [[ ${QUALITY:-0} == 1 ]]; then
  say "60-case quality screen (structured replies, citations restricted to retrieved ids)"
  $PY $T/quality_eval.py --base-url $URL --model ${EVAL_MODEL:-$MODEL} --label ${TAGNAME:-$MODEL} --out $R/quality.json
fi
if [[ ${QUALITY_GUARD:-0} == 1 ]]; then
  say "60-case quality screen through the adapter's leak guard"
  $PY $T/quality_eval.py --base-url $URL --model ${EVAL_MODEL:-$MODEL} --label ${TAGNAME:-$MODEL} --guard --out $R/quality_guard.json
fi
if [[ ${CORRECT:-0} == 1 ]]; then
  say "72-question graded correctness test"
  $PY $T/correctness_eval.py --base-url $URL --model ${EVAL_MODEL:-$MODEL} --label ${TAGNAME:-$MODEL} --max-tokens ${CORRECT_TOKENS:-600} --conc ${CORRECT_CONC:-1} --think ${CORRECT_THINK:-default} ${CORRECT_EFFORT:+--effort $CORRECT_EFFORT} --out $R/correctness.json
fi
if [[ ${CAPRAMP:-0} == 1 ]]; then
  say "capacity ramp: 1 to 64 students at once, mixed prompt sizes"
  $PY $T/capacity_ramp.py --base-url $URL --model ${EVAL_MODEL:-$MODEL} --label ${TAGNAME:-$MODEL}     ${RAMP_STEPS:+--steps $RAMP_STEPS} ${RAMP_EXTRA:+--extra "$RAMP_EXTRA"} --out $R/capacity.json
fi
if [[ ${DETERMINISM:-0} == 1 ]]; then
  say "batch invariance and deterministic sampling: same questions alone, in crowds of 8 and 32, seeded"
  $PY $T/determinism.py --base-url $URL --model ${EVAL_MODEL:-$MODEL} --label ${TAGNAME:-$MODEL} --out $R/determinism.json
fi
if [[ ${STRUCTBENCH:-0} == 1 ]]; then
  say "structured outputs: free text vs JSON schema vs regex vs EBNF grammar vs choice, 1 / 8 / 32 students"
  $PY $T/structured_bench.py --base-url $URL --model ${EVAL_MODEL:-$MODEL} --label ${TAGNAME:-$MODEL} --out $R/structured.json
fi
if [[ ${SPECGRID:-0} == 1 ]]; then
  say "speculative-decoding grid: students x temperature x answer style, fixed 256-token answers"
  $PY $T/spec_grid.py --base-url $URL --model ${EVAL_MODEL:-$MODEL} --label ${TAGNAME:-$MODEL} --out $R/spec_grid.json
fi
if [[ ${LONGCTX:-0} == 1 ]]; then
  say "long-context sweep: cold prefill and decode speed vs prompt length"
  $PY $T/longctx.py --base-url $URL --model ${EVAL_MODEL:-$MODEL} --label ${TAGNAME:-$MODEL} --max-len $MAXLEN --out $R/longctx.json
fi
curl -s http://127.0.0.1:$PORT/metrics > $R/metrics.txt   # engine counters: prefix-cache hits, spec-decode acceptance
if [[ ${IMGLOAD:-0} == 1 ]]; then
  say "image load: photo-sized image, 1 / 4 / 8 students at once"
  $PY $T/image_load.py --base-url $URL --model $MODEL --label ${TAGNAME:-$MODEL} --image $T/breadboard_photo.jpg --out $R/image_load.json
fi
if [[ -n ${SOAK_MIN:-} ]]; then
  # Long-run stability: Poisson arrivals with mixed prompt sizes, in 5-minute windows.
  say "soak: ${SOAK_MIN} minutes at ${SOAK_RATE:-0.5} requests/s, mixed prompt sizes"
  for k in $(seq 1 $(( SOAK_MIN / 5 ))); do
    $PY $S/loadgen.py --base-url $URL --model $MODEL --engine $(printf 'w%02d' $k) --mode open --rate ${SOAK_RATE:-0.5} \
      --duration 300 --workloads mixed --out $R/soak.csv > /dev/null
    echo "  window $k done at t+${SECONDS}s: $(tr -d '\015' < $R/soak.csv | awk -F, -v w=$(printf 'w%02d' $k) '$2==w{n++; if($12!="")e++; s+=$9} END{printf "n=%d errors=%d mean total=%.2fs", n, e+0, (n? s/n : 0)}') | host used MiB $(free -m | awk '/Mem:/{print $3}')"
  done
  kill $TELE; pkill -f "serve_hf2.py|vllm serve|trtllm-serve"; sleep 3; say "end"; exit 0
fi
if [[ ${LOADTEST:-1} != 1 ]]; then
  kill $TELE; pkill -f "serve_hf2.py|vllm serve|trtllm-serve"; sleep 3; say "end"; exit 0
fi
CSV=$R/results_$ENGINE.csv
if [[ ${SMOKE:-0} == 1 ]]; then
  PC=2; RATES="1"; DUR=8; WL="ctx2k"; OPENWL="ctx2k"
else
  PC=${PERCELL:-18}; RATES=${RATES:-"0.25 0.5 1 2"}; DUR=${DUR:-45}
  WL=${WL:-"ctx2k ctx4k ctx8k"}; OPENWL=${OPENWL:-ctx4k}
fi
CSV0=$CSV
for rep in $(seq 1 ${REPS:-1}); do       # REPS=3 repeats the whole matrix into separate CSVs
  [[ ${REPS:-1} -gt 1 ]] && CSV=${CSV0%.csv}_rep$rep.csv
  say "shared load test (run $rep of ${REPS:-1}): closed loop conc ${CONCS:-1 4 8} x $WL, $PC per cell"
  $PY $S/loadgen.py --base-url $URL --model $MODEL --engine $ENGINE --mode closed \
    --conc ${CONCS:-1 4 8} --per-cell $PC --workloads $WL --out $CSV
  say "shared load test (run $rep): open loop Poisson rates $RATES on $OPENWL (${DUR}s each)"
  $PY $S/loadgen.py --base-url $URL --model $MODEL --engine $ENGINE --mode open \
    --rate $RATES --duration $DUR --workloads $OPENWL --out $CSV
done

say "results"
wc -l $CSV
tr -d '\015' < $CSV | awk -F, 'NR>1 && $12!=""{e++; k[$12]++} END{print "error rows:", e+0; for (x in k) print "  ", x, k[x]}'
grep -E "Avg prompt throughput" $SLOG | awk 'NR%12==0' | cut -c1-240 | tail -10
kill $TELE; pkill -f "serve_hf2.py|vllm serve|trtllm-serve"; sleep 3
say "end"
