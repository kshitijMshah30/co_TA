#!/usr/bin/env bash
# Launch the AI-TA website on the GB10 cluster and open it on this laptop.
#
#     bash gb10_real/demo/launch_site.sh            # v2 layout (35B MoE, gpt-oss 120b/20b, 4B + tutor, 9B FP8), 3 hours
#     HOURS=2 LAYOUT=capacity bash gb10_real/demo/launch_site.sh
#
# Needs Purdue wifi or the Purdue VPN. It copies the current website and adapter
# to rowdy, starts the models and the website as one Slurm job, waits until they
# are up, then tunnels to it and opens the page. The website itself runs on the
# cluster, so it keeps working for teammates after this laptop disconnects,
# until the job's time runs out.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; G="$(cd "$HERE/.." && pwd)"
KEY=~/.ssh/id_ed25519_rowdy; HOST=<purdue-user>@rowdy.rcac.purdue.edu; T=/scratch/rowdy/<purdue-user>/t23
SSH="ssh -o BatchMode=yes -o IdentitiesOnly=yes -o LogLevel=ERROR -o ConnectTimeout=20 -i $KEY"
SCP="scp -q -o BatchMode=yes -o IdentitiesOnly=yes -o LogLevel=ERROR -i $KEY"
HOURS=${HOURS:-3}; LAYOUT=${LAYOUT:-v2}
LORA=$T/results/qlora_qwen3.5-4b_4bit_766/adapter

$SSH $HOST true || { echo "Cannot reach rowdy. Connect to Purdue wifi or the Purdue VPN first."; exit 1; }
RUNNING=$($SSH $HOST "squeue -h -u <purdue-user> -n ai-ta-serve -t R,PD -o %i | head -1")
if [[ -z "$RUNNING" ]]; then
  echo "== copying website, adapter and scripts to rowdy"
  $SSH $HOST "mkdir -p $T/demo $T/intelligence_adapter"
  $SCP "$HERE/server.py" "$HERE/index.html" $HOST:$T/demo/
  $SCP "$HERE/labs.json" $HOST:$T/demo/
  $SCP "$G/intelligence_adapter/ai_ta_llm.py" "$G/intelligence_adapter/leakguard.py" $HOST:$T/intelligence_adapter/
  $SCP "$G/site/record_ask.py" "$G/site/record_grid.py" $HOST:$T/
  $SCP "$G/scripts/serve_pool.sbatch" "$G/scripts/lb.py" "$G/scripts/serve_hf2.py" $HOST:$T/
  $SSH $HOST "cd $T && sed -i 's/\r$//' serve_pool.sbatch lb.py serve_hf2.py demo/server.py intelligence_adapter/ai_ta_llm.py intelligence_adapter/leakguard.py record_ask.py"
  GMU=""
  if [[ $LAYOUT == v2 ]]; then   # the strongest models from the Oct 26 sweep, one GPU each, plus the 4B with the tutor adapter
    POOLS="moe-35b:vllm:qwen3.6-35b-a3b-nvfp4:1 oss-120b:vllm:gpt-oss-120b:1 oss-20b:vllm:gpt-oss-20b:1 vllm-4b:vllm:qwen3.5-4b:1 vllm-9b-fp8:vllm:qwen3.5-9b-fp8:1"; NN=5
    GMU="qwen3.6-35b-a3b-nvfp4=0.6 gpt-oss-120b=0.8 gpt-oss-20b=0.4 qwen3.5-4b=0.4 qwen3.5-9b-fp8=0.4"
  elif [[ $LAYOUT == showcase ]]; then
    POOLS="vllm-4b:vllm:qwen3.5-4b:1 pytorch-4b:pytorch:qwen3.5-4b:1 vllm-9b:vllm:qwen3.5-9b:1 trtllm-9b:trtllm:qwen3.5-9b:1 vllm-9b-fp8:vllm:qwen3.5-9b-fp8:1"; NN=5
  elif [[ $LAYOUT == capacity ]]; then POOLS="fast:vllm:qwen3.5-4b:4 strong:vllm:qwen3.5-9b-fp8:1"; NN=5
  else POOLS="fast:vllm:qwen3.5-4b:1 strong:vllm:qwen3.5-9b-fp8:1"; NN=2; fi
  HOLD=$(( HOURS * 3600 )); LIMIT=$(printf '%02d:15:00' $HOURS)
  RUNNING=$($SSH $HOST "cd $T && sbatch --parsable -N $NN -t $LIMIT --export=ALL,HOLD=$HOLD,DEMO=1,LORA=$LORA,GMU_MAP=\"$GMU\",POOLS=\"$POOLS\" serve_pool.sbatch")
  echo "== submitted job $RUNNING ($LAYOUT layout, $HOURS h); models take about 6 minutes to load"
else
  echo "== a serving job is already running or queued: $RUNNING"
fi
for i in $(seq 1 90); do
  if $SSH $HOST "grep -q 'serving; holding' $T/logs/ai-ta-serve-$RUNNING.out 2>/dev/null"; then break; fi
  if ! $SSH $HOST "squeue -h -j $RUNNING | grep -q ."; then
    echo "The job ended before the site came up. Last lines of its log:"; $SSH $HOST "tail -25 $T/logs/ai-ta-serve-$RUNNING.out"; exit 1
  fi
  (( i % 6 == 0 )) && echo "   still starting ($((i*10)) s)…"
  sleep 10
done
HEADN=$($SSH $HOST "grep -o 'head_node=.*' $T/results/serve_$RUNNING/endpoint.txt | cut -d= -f2")
$SSH $HOST "grep -E 'serves:|did not come up' $T/logs/ai-ta-serve-$RUNNING.out"
echo
echo "== the website is up on $HEADN"
echo "   Teammates (Purdue wifi or VPN, with their own rowdy login):"
echo "     ssh -N -L 8080:$HEADN:8080 <their username>@rowdy.rcac.purdue.edu"
echo "     then open http://127.0.0.1:8080"
echo "   Stop it early: ssh $HOST scancel $RUNNING"
echo
$SSH -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -N -L 8080:$HEADN:8080 $HOST &
TUN=$!; trap 'kill $TUN 2>/dev/null' EXIT; sleep 4
start http://127.0.0.1:8080 2>/dev/null || true
echo "== your tunnel is open (Ctrl+C closes only your tunnel; the site keeps running on the cluster)"
wait $TUN
