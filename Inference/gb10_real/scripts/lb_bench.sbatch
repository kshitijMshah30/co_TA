#!/usr/bin/env bash
#SBATCH -A mithuna
#SBATCH -p gb10
#SBATCH -N 3
#SBATCH --ntasks-per-node=1
#SBATCH --gres=gpu:1
#SBATCH -c 20
#SBATCH -t 01:15:00
#SBATCH -J lb-bench
#SBATCH -o /scratch/rowdy/<purdue-user>/t23/logs/%x-%j.out
#SBATCH -e /scratch/rowdy/<purdue-user>/t23/logs/%x-%j.out
#
# Multi-node serving: one vLLM per GB10 node, lb.py in front, shared loadgen
# through the balancer. Also measures ONE backend directly at the same loads so
# the scaling factor comes from the same job.
#   sbatch -N 3 --export=ALL,MODEL=qwen3.5-9b-w4a16 lb_bench.sbatch
S=/scratch/rowdy/<purdue-user>; T=$S/t23; cd $T
MODEL=${MODEL:-qwen3.5-9b-w4a16}; PORT=8000; LBPORT=9000
NODES=($(scontrol show hostnames $SLURM_JOB_NODELIST)); N=${#NODES[@]}
R=$T/results/lb${N}_${MODEL}_${SLURM_JOB_ID}; mkdir -p $R
export APPTAINERENV_HF_HUB_OFFLINE=1 APPTAINERENV_TRANSFORMERS_OFFLINE=1
export APPTAINERENV_VLLM_NO_USAGE_STATS=1 APPTAINERENV_PYTHONUNBUFFERED=1
say() { printf '\n===== %s (t+%ds) =====\n' "$*" "$SECONDS"; }

say "launch vLLM on ${NODES[*]}"
for n in "${NODES[@]}"; do
  srun -N1 -n1 -w $n --gres=gpu:1 -c 20 apptainer exec --nv -B $S $S/vllm.sif \
    vllm serve $S/models/$MODEL --served-model-name $MODEL --host 0.0.0.0 --port $PORT \
    --safetensors-load-strategy eager --max-model-len 16384 --gpu-memory-utilization 0.4 \
    --default-chat-template-kwargs '{"enable_thinking": false}' > $R/server_$n.log 2>&1 &
done
for i in $(seq 1 240); do
  up=0; for n in "${NODES[@]}"; do curl -sf http://$n:$PORT/v1/models >/dev/null && up=$((up+1)); done
  [[ $up == $N ]] && break
  (( i % 12 == 0 )) && echo "  t+$((i*5))s: $up/$N backends up"
  sleep 5
done
echo "backends up: $up/$N after ${SECONDS}s" | tee $R/startup.txt
[[ $up == $N ]] || { for n in "${NODES[@]}"; do tr '\r' '\n' < $R/server_$n.log | grep -v '^$' | tail -15 | cut -c1-300; done; exit 1; }

say "start load balancer"
BK=(); for n in "${NODES[@]}"; do BK+=($n:$PORT); done
python3 $T/lb.py --listen 0.0.0.0:$LBPORT --backends "${BK[@]}" > $R/lb.log 2>&1 &
LB=$!; sleep 8; cat $R/lb.log
curl -s http://127.0.0.1:$LBPORT/v1/models | cut -c1-200; echo
curl -s http://127.0.0.1:$LBPORT/v1/chat/completions -H 'content-type: application/json' \
  -d "{\"model\":\"$MODEL\",\"max_tokens\":40,\"temperature\":0,\"messages\":[{\"role\":\"user\",\"content\":\"In one sentence, what does a DMM measure?\"}]}" | cut -c1-400; echo

ONE=http://${NODES[0]}:$PORT/v1; ALL=http://127.0.0.1:$LBPORT/v1
CONC=${CONC:-"4 8 16 32"}; RATES=${RATES:-"0.5 1 2 4"}; PC=${PERCELL:-48}; DUR=${DUR:-45}
say "closed loop ctx2k conc $CONC: single backend, then $N backends behind the balancer"
python3 $S/loadgen.py --base-url $ONE --model $MODEL --engine single --mode closed --conc $CONC --per-cell $PC --workloads ctx2k --out $R/results_single.csv
python3 $S/loadgen.py --base-url $ALL --model $MODEL --engine lb$N    --mode closed --conc $CONC --per-cell $PC --workloads ctx2k --out $R/results_lb$N.csv
say "open loop ctx4k rates $RATES: single backend, then balancer"
python3 $S/loadgen.py --base-url $ONE --model $MODEL --engine single --mode open --rate $RATES --duration $DUR --workloads ctx4k --out $R/results_single.csv
python3 $S/loadgen.py --base-url $ALL --model $MODEL --engine lb$N    --mode open --rate $RATES --duration $DUR --workloads ctx4k --out $R/results_lb$N.csv

say "balancer distribution"; grep -v "^\[lb\] [0-9]* " $R/lb.log; tail -1 $R/lb.log
wc -l $R/results_*.csv
for f in $R/results_*.csv; do tr -d '\015' < $f | awk -F, -v f=$(basename $f) 'NR>1 && $12!=""{e++} END{print f, "error rows:", e+0}'; done
# Keep the endpoint up for an end-to-end demo through an SSH tunnel
# (ssh -N -L 9000:${NODES[0]}:9000 login). `touch $R/release` ends the hold early.
say "holding endpoint on ${NODES[0]}:$LBPORT for up to ${HOLD:-600}s"
echo "${NODES[0]}" > $R/lb_node.txt
for i in $(seq 1 $(( ${HOLD:-600} / 5 ))); do [[ -f $R/release ]] && break; sleep 5; done
tail -1 $R/lb.log
kill $LB; pkill -f "vllm serve"; sleep 2
say "end"
