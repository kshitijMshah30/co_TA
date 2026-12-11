#!/usr/bin/env bash
#SBATCH -A mithuna
#SBATCH -p gb10
#SBATCH --ntasks-per-node=1
#SBATCH --gres=gpu:1
#SBATCH -c 20
#SBATCH -J ai-ta-serve
#SBATCH -o /scratch/rowdy/<purdue-user>/t23/logs/%x-%j.out
#SBATCH -e /scratch/rowdy/<purdue-user>/t23/logs/%x-%j.out
#
# AI-TA serving deployment: one model server per GB10 node, grouped into pools,
# one load balancer per pool on the head node (ports 9000, 9001, ...).
#
# POOLS is a space-separated list of  name:engine:model:count
#   engine = vllm | pytorch | trtllm          model = a directory under models/
#
#   # capacity layout (default): 4 fast GPUs + 1 strong GPU
#   sbatch -N 5 -t 04:15:00 --export=ALL,HOLD=14400 serve_pool.sbatch
#   # small layout
#   sbatch -N 2 -t 04:15:00 --export=ALL,HOLD=14400,POOLS="fast:vllm:qwen3.5-4b:1 strong:vllm:qwen3.5-9b-fp8:1" serve_pool.sbatch
#   # showcase layout for the demo's side-by-side races (one GPU each):
#   sbatch -N 5 -t 02:15:00 --export=ALL,HOLD=7200,POOLS="vllm-4b:vllm:qwen3.5-4b:1 pytorch-4b:pytorch:qwen3.5-4b:1 vllm-9b:vllm:qwen3.5-9b:1 trtllm-9b:trtllm:qwen3.5-9b:1 vllm-9b-fp8:vllm:qwen3.5-9b-fp8:1" serve_pool.sbatch
#
# Other options
#   LORA=<adapter dir>   served as model "tutor" on every vllm pool whose model is LORA_MODEL (default qwen3.5-4b)
#   HOLD=<seconds>       how long to keep serving (touch <results>/release to stop early)
#   BENCH=1              run the shared loadgen capacity test on the first pool before the hold
#   API_KEY=<secret>     require "Authorization: Bearer <secret>" (vllm pools only)
#   RESUBMIT=<n>         when HOLD runs out, submit this job again, up to n more times (untested)
# Reach it from a laptop:  see the tunnel line in <results>/endpoint.txt
S=/scratch/rowdy/<purdue-user>; T=$S/t23; cd $T
NODES=($(scontrol show hostnames $SLURM_JOB_NODELIST)); N=${#NODES[@]}
if [[ -z ${POOLS:-} ]]; then
  if (( N > 1 )); then POOLS="fast:vllm:qwen3.5-4b:$((N-1)) strong:vllm:qwen3.5-9b-fp8:1"; else POOLS="fast:vllm:qwen3.5-4b:1"; fi
fi
R=$T/results/serve_${SLURM_JOB_ID}; mkdir -p $R
export APPTAINERENV_HF_HUB_OFFLINE=1 APPTAINERENV_TRANSFORMERS_OFFLINE=1
export APPTAINERENV_VLLM_NO_USAGE_STATS=1 APPTAINERENV_PYTHONUNBUFFERED=1
say() { printf '\n===== %s (t+%ds) =====\n' "$*" "$SECONDS"; }
declare -A PID ENGINE MODEL TRIES RELAUNCH
AUTH=(); KEYARG=()
if [[ -n ${API_KEY:-} ]]; then AUTH=(-H "Authorization: Bearer $API_KEY"); KEYARG=(--api-key "$API_KEY"); fi

# vLLM serving options, from the Oct 10-11 measurements:
#   prefix caching            ON  (PREFIX_CACHE=0 to disable): students who share a prompt prefix get first
#                                 words far sooner; no cost seen.
#   structured-output fix     ON: xgrammar backend with whitespace padding disabled. Without it the 9B padded
#                                 JSON replies with blank lines until max_tokens and the JSON was cut off.
#   KV_FP8=1                  OFF by default: about 1.8x more KV-cache capacity, no speed change. Turn on only
#                                 if the cache fills.
#   SPEC_K=<n>                OFF by default: speculative decoding with Qwen3.5's built-in MTP head. Much faster
#                                 for one student at a time, but slower in total once several are waiting.
OPT=(--structured-outputs-config.backend=xgrammar --structured-outputs-config.disable_any_whitespace=True)
[[ ${PREFIX_CACHE:-1} == 1 ]] && OPT+=(--enable-prefix-caching)
[[ ${KV_FP8:-0} == 1 ]] && OPT+=(--kv-cache-dtype fp8)

# GMU_MAP="gpt-oss-120b=0.8 qwen3.6-35b-a3b-nvfp4=0.6": per-model GPU memory share (default GPUFRAC or 0.4)
gmu() { local m=$1 kv; for kv in ${GMU_MAP:-}; do [[ ${kv%%=*} == $m ]] && { echo ${kv#*=}; return; }; done; echo ${GPUFRAC:-0.4}; }
launch() {  # node
  local n=$1 m=${MODEL[$1]} lora=() tpl=()
  case ${ENGINE[$n]} in
    vllm)
      [[ -n ${LORA:-} && $m == ${LORA_MODEL:-qwen3.5-4b} ]] && lora=(--enable-lora --max-lora-rank 16 --lora-modules tutor=$LORA)
      [[ $m == qwen3.6-27b* ]] && lora+=(--max-num-seqs 64)   # hybrid model: only 112 Mamba cache blocks, the default 256 sequences fails
      [[ -n ${SPEC_K:-} && $m == qwen3.5* ]] && lora+=(--speculative-config "{\"method\": \"mtp\", \"model\": \"$S/models/$m\", \"num_speculative_tokens\": $SPEC_K}")
      # Node-local compile cache: nodes compiling the same model into the shared NFS
      # home cache at once fail with "Stale file handle". Keep GPU memory at 0.4:
      # at 0.5 every server crashed at startup with a CUDA illegal-memory-access error.
      srun -N1 -n1 -w $n --gres=gpu:1 -c 20 apptainer exec --nv \
        --env VLLM_CACHE_ROOT=/tmp/$USER-vllm-cache,TORCHINDUCTOR_CACHE_DIR=/tmp/$USER-inductor-cache,TRITON_CACHE_DIR=/tmp/$USER-triton-cache \
        -B $S $S/vllm.sif \
        vllm serve $S/models/$m --served-model-name $m --host 0.0.0.0 --port 8000 \
        --safetensors-load-strategy eager --max-model-len 16384 --gpu-memory-utilization $(gmu $m) \
        --default-chat-template-kwargs '{"enable_thinking": false}' "${KEYARG[@]}" "${lora[@]}" "${OPT[@]}" ${RELAUNCH[$n]:+${RELAUNCH_FLAGS:---enforce-eager --gpu-memory-utilization 0.25}} >> $R/server_$n.log 2>&1 &
      ;;
    pytorch)   # plain transformers generate(), one request at a time: the "no serving engine" baseline
      srun -N1 -n1 -w $n --gres=gpu:1 -c 20 apptainer exec --nv -B $S $S/vllm.sif \
        python3 $T/serve_hf2.py --model $S/models/$m --served-model-name $m --host 0.0.0.0 --port 8000 >> $R/server_$n.log 2>&1 &
      ;;
    trtllm)
      [[ $m == qwen3.5* ]] && tpl=(--chat_template $T/qwen3.5_nothink.jinja)
      # --cleanenv: inside a multi-node job TRT-LLM's MPI sees the Slurm allocation and
      # tries to spawn its worker remotely ("MPI_ERR_UNKNOWN"); hide Slurm so it forks locally.
      srun -N1 -n1 -w $n --gres=gpu:1 -c 20 apptainer exec --nv --cleanenv \
        --env HF_HUB_OFFLINE=1,TRANSFORMERS_OFFLINE=1,OMPI_MCA_plm=isolated,OMPI_MCA_rmaps_base_oversubscribe=1 \
        -B $S $S/containers/trtllm_1.3.0rc29.sif \
        trtllm-serve serve $S/models/$m --served_model_name $m --host 0.0.0.0 --port 8000 --max_seq_len 16384 \
        --kv_cache_free_gpu_memory_fraction 0.45 --max_batch_size 16 --max_num_tokens 16384 --no-telemetry "${tpl[@]}" >> $R/server_$n.log 2>&1 &
      ;;
    *) echo "unknown engine ${ENGINE[$n]}"; exit 2 ;;
  esac
  PID[$n]=$!
}

# ---- assign nodes to pools
i=0; PNAMES=(); declare -A PNODES PENG PMOD PPORT
for spec in $POOLS; do
  IFS=: read -r name eng mod cnt <<< "$spec"
  PNAMES+=($name); PENG[$name]=$eng; PMOD[$name]=$mod; PPORT[$name]=$((9000 + ${#PNAMES[@]} - 1)); PNODES[$name]=""
  for ((k=0; k<cnt && i<N; k++, i++)); do n=${NODES[$i]}; ENGINE[$n]=$eng; MODEL[$n]=$mod; PNODES[$name]+="$n "; done
done
USED=("${NODES[@]:0:$i}")
say "launch"; for p in "${PNAMES[@]}"; do echo "  pool $p (port ${PPORT[$p]}): ${PENG[$p]} ${PMOD[$p]} on ${PNODES[$p]}"; done
for n in "${USED[@]}"; do launch $n; done
U=${#USED[@]}
for t in $(seq 1 240); do
  up=0; for n in "${USED[@]}"; do curl -sf http://$n:8000/health >/dev/null && up=$((up+1)); done
  [[ $up == $U ]] && break
  dead=0; for n in "${USED[@]}"; do kill -0 ${PID[$n]} 2>/dev/null || dead=$((dead+1)); done
  (( up + dead >= U )) && break        # do not wait for a server that has already exited
  (( t % 12 == 0 )) && echo "  t+$((t*5))s: $up/$U servers up"
  sleep 5
done
echo "servers up: $up/$U after ${SECONDS}s" | tee $R/startup.txt
for n in "${USED[@]}"; do
  curl -sf http://$n:8000/health >/dev/null || { echo "--- $n (${ENGINE[$n]} ${MODEL[$n]}) did not come up"; tr '\r' '\n' < $R/server_$n.log | grep -v '^$' | tail -8 | cut -c1-300; }
done
(( up == 0 )) && exit 1

# ---- one balancer per pool; a pool with no healthy server is still listed and reports unreachable
HEAD=${NODES[0]}; TUN="ssh -N"; JSON=""
for p in "${PNAMES[@]}"; do
  B=(); for n in ${PNODES[$p]}; do B+=($n:8000); done
  python3 $T/lb.py --listen 0.0.0.0:${PPORT[$p]} --backends "${B[@]}" > $R/lb_$p.log 2>&1 &
  TUN+=" -L ${PPORT[$p]}:$HEAD:${PPORT[$p]}"
  JSON+="{\"name\":\"$p\",\"engine\":\"${PENG[$p]}\",\"model\":\"${PMOD[$p]}\",\"port\":${PPORT[$p]},\"gpus\":$(echo ${PNODES[$p]} | wc -w),\"nodes\":\"$(echo ${PNODES[$p]})\"},"
done
sleep 8
echo "{\"job\":$SLURM_JOB_ID,\"head\":\"$HEAD\",\"api_key_required\":$([[ -n ${API_KEY:-} ]] && echo true || echo false),\"pools\":[${JSON%,}]}" > $R/endpoint.json
# The demo website runs here on the head node, next to the balancers (DEMO=0 to skip).
# Anyone with a rowdy account opens it with: ssh -N -L 8080:<head node>:8080 <user>@rowdy.rcac.purdue.edu
if [[ ${DEMO:-1} == 1 ]]; then
  python3 $T/demo/server.py --host 0.0.0.0 --port 8080 --pools $R/endpoint.json > $R/demo.log 2>&1 &
  # PUBLIC=1: also open the website (only the website, not the model ports) to the internet through a
  # Cloudflare quick tunnel; the random https address lands in $R/public_url.txt. It dies with the job.
  if [[ ${PUBLIC:-} == 1 ]]; then
    $T/cloudflared tunnel --no-autoupdate --url http://127.0.0.1:8080 > $R/cloudflared.log 2>&1 &
    for k in $(seq 1 60); do
      u=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' $R/cloudflared.log | head -1); [[ -n $u ]] && break; sleep 2
    done
    echo "${u:-none}" > $R/public_url.txt; echo "public website: ${u:-tunnel failed, see $R/cloudflared.log}"
  fi
fi
{
  echo "head_node=$HEAD"
  for p in "${PNAMES[@]}"; do echo "pool $p: http://$HEAD:${PPORT[$p]}/v1  engine=${PENG[$p]}  model=${PMOD[$p]}  backends: ${PNODES[$p]}"; done
  echo "tunnel: $TUN <user>@rowdy.rcac.purdue.edu"
  [[ ${DEMO:-1} == 1 ]] && echo "website: ssh -N -L 8080:$HEAD:8080 <user>@rowdy.rcac.purdue.edu  then open http://127.0.0.1:8080"
  echo "job=$SLURM_JOB_ID  stop early: touch $R/release"
} | tee $R/endpoint.txt
for p in "${PNAMES[@]}"; do
  echo "  $p serves: $(curl -s -m 10 "${AUTH[@]}" http://127.0.0.1:${PPORT[$p]}/v1/models | python3 -c "import sys,json;print([m['id'] for m in json.load(sys.stdin)['data']])" 2>/dev/null || echo unreachable)"
done

if [[ ${BENCH:-0} == 1 && -z ${API_KEY:-} ]]; then
  p=${BENCH_POOL:-${PNAMES[0]}}; g=$(echo ${PNODES[$p]} | wc -w)
  say "capacity test on pool $p ($g GPUs, ${PMOD[$p]}): closed loop ctx2k, then open loop ctx4k"
  python3 $S/loadgen.py --base-url http://127.0.0.1:${PPORT[$p]}/v1 --model ${PMOD[$p]} --engine $p --mode closed --conc ${CONC:-8 16 32 64} --per-cell ${PERCELL:-64} --workloads ctx2k --out $R/results_$p.csv
  python3 $S/loadgen.py --base-url http://127.0.0.1:${PPORT[$p]}/v1 --model ${PMOD[$p]} --engine $p --mode open --rate ${RATES:-1 2 4 6} --duration 45 --workloads ctx4k --out $R/results_$p.csv
  tr -d '\015' < $R/results_$p.csv | awk -F, 'NR>1{n++; if($12!="")e++} END{print "rows:", n, "errors:", e+0}'
fi

# PREFIXBENCH=1: multi-turn sessions through the pool's least-connections balancer and through a second,
# prefix-cache-aware balancer on the same GPUs (port +100), in the order A B A so drift shows up.
if [[ ${PREFIXBENCH:-0} == 1 ]]; then
  p=${BENCH_POOL:-${PNAMES[0]}}; B=(); for n in ${PNODES[$p]}; do B+=($n:8000); done
  python3 $T/lb.py --listen 0.0.0.0:$(( ${PPORT[$p]} + 100 )) --policy prefix --backends "${B[@]}" > $R/lb_${p}_prefix.log 2>&1 &
  sleep 5
  say "prefix-aware routing A/B on pool $p (${#B[@]} GPUs, ${PMOD[$p]}): ${PB_STUDENTS:-48} students x 5 turns"
  for run in leastconn prefix leastconn2; do
    port=${PPORT[$p]}; [[ $run == prefix ]] && port=$(( ${PPORT[$p]} + 100 ))
    python3 $T/prefix_bench.py --base-url http://127.0.0.1:$port/v1 --model ${PMOD[$p]} --backends "${B[@]}" --run $run       --students ${PB_STUDENTS:-48} --out $R/prefix_route.json 2>&1 | tail -1
  done
  touch $R/release
fi

# ---- self-healing: a server that fails /health 3 checks in a row (10 s apart), or whose process
# exited, is cleaned off its node (every engine process killed, GPU memory confirmed free) and
# relaunched. The balancer stops routing to it within seconds and picks it up again once healthy.
declare -A FAILS GRACE RELAUNCH
heal() {  # node
  local n=$1 t0=$SECONDS
  echo "$(date +%T) heal: $n unhealthy (fails=${FAILS[$n]:-0}, pid alive=$(kill -0 ${PID[$n]} 2>/dev/null && echo yes || echo no)); cleaning up" | tee -a $R/heal.log
  kill ${PID[$n]} 2>/dev/null; sleep 3
  # bracketed patterns so pkill cannot match (and kill) this cleanup shell itself
  srun --overlap -N1 -n1 -w $n --gres=gpu:1 bash -c 'pkill -9 -f "[v]llm serve|[E]ngineCore|[V]LLM::|[s]erve_hf2.py|[t]rtllm-serve"; for i in $(seq 1 60); do c=$(nvidia-smi --query-compute-apps=pid --format=csv,noheader | grep -c .); [ "$c" = 0 ] && break; sleep 2; done; echo "gpu processes left: $c after $((i*2)) s"' 2>&1 | tee -a $R/heal.log
  # Restarts come back in a safer mode: smaller memory share (and no CUDA graphs). After a SIGKILL, vLLM 0.24 on the
  # GB10 hit "illegal memory access" while allocating a ~43 GiB KV cache; the same crash hits small models given a big share.
  RELAUNCH[$n]=1; sleep ${HEAL_SETTLE:-30}
  echo "$(date +%T) heal: $n clean after $((SECONDS - t0)) s; relaunching (restart $(( ${TRIES[$n]:-0} + 1 )) of ${MAX_RESTARTS:-5})" | tee -a $R/heal.log
  TRIES[$n]=$(( ${TRIES[$n]:-0} + 1 )); FAILS[$n]=0; GRACE[$n]=$(( SECONDS + ${HEAL_GRACE:-900} ))
  launch $n
}
if [[ ${CHAOS:-0} == 1 ]]; then
  p=${PNAMES[0]}; victim=$(echo ${PNODES[$p]} | awk '{print $NF}')
  say "chaos test: ${CHAOS_RATE:-1} req/s on pool $p for ${CHAOS_DUR:-600}s; SIGKILL the engine on $victim at t+${CHAOS_KILL_AT:-120}s"
  python3 $T/chaos_load.py --base-url http://127.0.0.1:${PPORT[$p]}/v1 --model ${PMOD[$p]} --rate ${CHAOS_RATE:-1} --duration ${CHAOS_DUR:-600} --out $R/chaos.csv > $R/chaos.log 2>&1 &
  CHAOS_START=$SECONDS
  ( sleep ${CHAOS_KILL_AT:-120}; echo "$(date +%T) chaos: SIGKILL EngineCore on $victim (t+$((SECONDS - CHAOS_START))s of load)" | tee -a $R/heal.log
    srun --overlap -N1 -n1 -w $victim --gres=gpu:1 pkill -9 -f "EngineCore|VLLM::EngineCore" ) &
  echo "chaos_start_epoch=$(date +%s) kill_at=${CHAOS_KILL_AT:-120} victim=$victim" > $R/chaos_meta.txt
fi
# RECORD=1: record every bench combination for these pools into a copy of $T/grid.json (the public page's
# offline bench), then release the nodes.
# RECORD_ASK=1: record real answers to every example question of demo/labs.json (guard on and off) into
# $R/ask.json for the public page's "Ask the AI-TA" panel, then release the nodes.
# E2E=1: end-to-end load test of /api/ai-ta/query (retrieval + model + leak guard), Poisson arrivals, every pool.
if [[ ${E2E:-0} == 1 ]]; then
  ( for i in $(seq 1 60); do curl -sf -m 5 http://127.0.0.1:8080/api/status >/dev/null && break; sleep 5; done
    python3 $T/e2e_load.py http://127.0.0.1:8080 $R/e2e.json > $R/e2e.log 2>&1; echo "e2e finished" >> $R/e2e.log; touch $R/release ) &
fi
if [[ ${RECORD_ASK:-0} == 1 ]]; then
  ( for i in $(seq 1 60); do curl -sf -m 5 http://127.0.0.1:8080/api/status >/dev/null && break; sleep 5; done
    python3 $T/record_ask.py http://127.0.0.1:8080 $R/ask.json > $R/record_ask.log 2>&1; echo "recording finished" >> $R/record_ask.log; touch $R/release ) &
fi
if [[ ${RECORD:-0} == 1 ]]; then
  cp $T/grid.json $R/grid.json
  ( for i in $(seq 1 60); do curl -sf -m 5 http://127.0.0.1:8080/api/status >/dev/null && break; sleep 5; done   # demo server up first
    python3 $T/record_grid.py http://127.0.0.1:8080 $R/grid.json "${PNAMES[@]}" > $R/record.log 2>&1; echo "recording finished" >> $R/record.log; touch $R/release ) &
fi
say "serving; holding up to ${HOLD:-3600}s"
released=0
for t in $(seq 1 $(( ${HOLD:-3600} / 5 ))); do
  if [[ -f $R/release ]]; then released=1; break; fi
  if ! pgrep -f "lb.py" >/dev/null; then echo "balancers died"; break; fi
  if (( t % 2 == 0 )); then          # watchdog every 10 s
    for n in "${USED[@]}"; do
      if curl -sf -m 5 http://$n:8000/health >/dev/null; then
        if (( ${FAILS[$n]:-0} > 0 || ${GRACE[$n]:-0} > 0 )) && (( ${GRACE[$n]:-0} > 0 )); then echo "$(date +%T) heal: $n healthy again" | tee -a $R/heal.log; GRACE[$n]=0; fi
        FAILS[$n]=0; continue
      fi
      (( SECONDS < ${GRACE[$n]:-0} )) && kill -0 ${PID[$n]} 2>/dev/null && continue    # still starting up after a relaunch
      FAILS[$n]=$(( ${FAILS[$n]:-0} + 1 ))
      if (( ( FAILS[$n] >= 3 || $(kill -0 ${PID[$n]} 2>/dev/null; echo $?) != 0 ) && ${TRIES[$n]:-0} < ${MAX_RESTARTS:-5} )); then heal $n; fi
    done
  fi
  if [[ ${CHAOS:-0} == 1 ]] && (( SECONDS - CHAOS_START > ${CHAOS_DUR:-600} + 150 )); then echo "chaos test finished"; cat $R/chaos.log; released=1; break; fi
  sleep 5
done
if [[ $released == 0 && ${RESUBMIT:-0} -gt 0 ]]; then
  LIMIT=$(squeue -h -j $SLURM_JOB_ID -o %l)
  echo "hold finished; resubmitting: $(sbatch --parsable -N $N -t $LIMIT --export=ALL,RESUBMIT=$((RESUBMIT-1)) $T/serve_pool.sbatch)"
fi
pkill -f "lb.py"; pkill -f "demo/server.py"; pkill -f "[v]llm serve|[s]erve_hf2.py|[t]rtllm-serve"; sleep 2
say "end"
