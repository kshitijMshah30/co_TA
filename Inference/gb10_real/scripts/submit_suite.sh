#!/usr/bin/env bash
# The full model / quantization / speculative-decoding / reasoning sweep, one Slurm job per row.
#   bash submit_suite.sh            # submit everything
#   bash submit_suite.sh 9b-mtp2    # submit only rows whose tag matches
# Row: tag | model dir | GPU memory share | max context | extra env (space separated K=V; EXTRA_ADD is appended to vLLM flags)
cd /scratch/rowdy/<purdue-user>/t23
BASE="CORRECT=1 CORRECT_CONC=8 QUALITY=1 CAPRAMP=1 LONGCTX=1 LOADTEST=0"
SPEC="CORRECT=1 CORRECT_CONC=1 CAPRAMP=1 LOADTEST=0"           # one question at a time: acceptance + exact-match vs baseline
THINKRUN="CORRECT=1 CORRECT_CONC=8 LOADTEST=0 CORRECT_TOKENS=6000"
GUARD="QUALITY_GUARD=1 LOADTEST=0"
ROWS=$(cat <<'EOF'
qwen3.6-35b-a3b-nvfp4|qwen3.6-35b-a3b-nvfp4|0.6|32768|BASE
gpt-oss-120b|gpt-oss-120b|0.8|32768|BASE
qwen3.5-0.8b|qwen3.5-0.8b|0.4|32768|BASE
qwen3.5-2b|qwen3.5-2b|0.4|32768|BASE
4b|qwen3.5-4b|0.4|32768|BASE
9b|qwen3.5-9b|0.4|32768|BASE
9b-fp8|qwen3.5-9b-fp8|0.4|32768|BASE
9b-fp8-dynamic|qwen3.5-9b-fp8-dynamic|0.4|32768|BASE
9b-w8a8|qwen3.5-9b-w8a8|0.4|32768|BASE
9b-w4a16|qwen3.5-9b-w4a16|0.4|32768|BASE
9b-kvfp8|qwen3.5-9b|0.4|32768|BASE EXTRA_ADD=--kv-cache-dtype=fp8
4b-nvfp4-ptq|qwen3.5-4b-nvfp4-ptq|0.4|32768|BASE
4b-nvfp4-qad|qwen3.5-4b-nvfp4-qad|0.4|32768|BASE
qwen3.6-27b-fp8|qwen3.6-27b-fp8|0.55|32768|BASE
qwen3.6-27b-nvfp4|qwen3.6-27b-nvfp4|0.5|32768|BASE
qwen3.6-35b-a3b-fp8|qwen3.6-35b-a3b-fp8|0.6|32768|BASE
qwen3-8b|qwen3-8b|0.4|32768|BASE
qwen3-8b-fp8|qwen3-8b-fp8|0.4|32768|BASE
qwen3-8b-nvfp4|qwen3-8b-nvfp4|0.4|32768|BASE
qwen3-vl-8b|qwen3-vl-8b|0.4|32768|BASE
gpt-oss-20b|gpt-oss-20b|0.4|32768|BASE
phi-4|phi-4|0.4|16384|BASE
phi-4-mini|phi-4-mini|0.4|32768|BASE
deepseek-r1-qwen-7b|deepseek-r1-qwen-7b|0.4|32768|BASE CORRECT_TOKENS=4000
lfm2.5-8b-a1b|lfm2.5-8b-a1b|0.4|32768|BASE
granite-4.1-3b|granite-4.1-3b|0.4|32768|BASE
smollm3-3b|smollm3-3b|0.4|32768|BASE
olmo-3-7b-instruct|olmo-3-7b-instruct|0.4|32768|BASE
ministral-3-3b|ministral-3-3b|0.4|32768|BASE
ministral-3-8b|ministral-3-8b|0.4|32768|BASE
mistral-small-3.2-24b-nvfp4|mistral-small-3.2-24b-nvfp4|0.5|32768|BASE
nemotron-3-nano-4b|nemotron-3-nano-4b|0.2|32768|BASE EXTRA_ADD=--max-num-seqs=128
nemotron-nano-9b-v2|nemotron-nano-9b-v2|0.4|32768|BASE
nemotron-3-nano-30b-a3b-nvfp4|nvidia_NVIDIA-Nemotron-3-Nano-30B-A3B-NVFP4|0.5|32768|BASE
9b-base1|qwen3.5-9b|0.4|16384|SPEC
9b-mtp1|qwen3.5-9b|0.4|16384|SPEC SPEC_JSON={"method":"mtp","num_speculative_tokens":1}
9b-mtp2|qwen3.5-9b|0.4|16384|SPEC SPEC_JSON={"method":"mtp","num_speculative_tokens":2}
9b-mtp3|qwen3.5-9b|0.4|16384|SPEC SPEC_JSON={"method":"mtp","num_speculative_tokens":3}
9b-mtp4|qwen3.5-9b|0.4|16384|SPEC SPEC_JSON={"method":"mtp","num_speculative_tokens":4}
9b-ngram4|qwen3.5-9b|0.5|16384|SPEC SPEC_JSON={"method":"ngram","num_speculative_tokens":4,"prompt_lookup_max":4,"prompt_lookup_min":2}
qwen3-8b-base1|qwen3-8b|0.4|16384|SPEC
qwen3-8b-eagle3|qwen3-8b|0.4|16384|SPEC SPEC_JSON={"method":"eagle3","model":"/scratch/rowdy/<purdue-user>/models/qwen3-8b-eagle3","num_speculative_tokens":3}
4b-think|qwen3.5-4b|0.4|16384|THINKRUN CORRECT_THINK=on
9b-think|qwen3.5-9b|0.4|16384|THINKRUN CORRECT_THINK=on
qwen3.6-35b-a3b-nvfp4-think|qwen3.6-35b-a3b-nvfp4|0.6|16384|THINKRUN CORRECT_THINK=on
gpt-oss-20b-low|gpt-oss-20b|0.4|16384|THINKRUN CORRECT_EFFORT=low
gpt-oss-20b-high|gpt-oss-20b|0.4|16384|THINKRUN CORRECT_EFFORT=high
gpt-oss-120b-low|gpt-oss-120b|0.8|16384|THINKRUN CORRECT_EFFORT=low
gpt-oss-120b-high|gpt-oss-120b|0.8|16384|THINKRUN CORRECT_EFFORT=high
4b-guard|qwen3.5-4b|0.4|16384|GUARD LABEL=4b
9b-fp8-guard|qwen3.5-9b-fp8|0.4|16384|GUARD LABEL=9b-fp8
qwen3.6-35b-a3b-nvfp4-guard|qwen3.6-35b-a3b-nvfp4|0.6|16384|GUARD LABEL=qwen3.6-35b-a3b-nvfp4
qwen3.6-27b-nvfp4-guard|qwen3.6-27b-nvfp4|0.5|16384|GUARD LABEL=qwen3.6-27b-nvfp4
gpt-oss-20b-guard|gpt-oss-20b|0.4|16384|GUARD LABEL=gpt-oss-20b
gpt-oss-120b-guard|gpt-oss-120b|0.8|16384|GUARD LABEL=gpt-oss-120b
gpt-oss-20b-qual|gpt-oss-20b|0.4|16384|QUALITY=1 LOADTEST=0 LABEL=gpt-oss-20b
gpt-oss-120b-qual|gpt-oss-120b|0.8|16384|QUALITY=1 LOADTEST=0 LABEL=gpt-oss-120b
sg-9b-none|qwen3.5-9b|0.4|16384|SPECGRID=1 LOADTEST=0
sg-9b-mtp1|qwen3.5-9b|0.4|16384|SPECGRID=1 LOADTEST=0 SPEC_JSON={"method":"mtp","num_speculative_tokens":1}
sg-9b-mtp2|qwen3.5-9b|0.4|16384|SPECGRID=1 LOADTEST=0 SPEC_JSON={"method":"mtp","num_speculative_tokens":2}
sg-9b-mtp3|qwen3.5-9b|0.4|16384|SPECGRID=1 LOADTEST=0 SPEC_JSON={"method":"mtp","num_speculative_tokens":3}
sg-9b-mtp4|qwen3.5-9b|0.4|16384|SPECGRID=1 LOADTEST=0 SPEC_JSON={"method":"mtp","num_speculative_tokens":4}
sg-9b-ngram4|qwen3.5-9b|0.5|16384|SPECGRID=1 LOADTEST=0 SPEC_JSON={"method":"ngram","num_speculative_tokens":4,"prompt_lookup_max":4,"prompt_lookup_min":2}
sg-qwen3-8b-none|qwen3-8b|0.4|16384|SPECGRID=1 LOADTEST=0
sg-qwen3-8b-eagle3|qwen3-8b|0.4|16384|SPECGRID=1 LOADTEST=0 SPEC_JSON={"method":"eagle3","model":"/scratch/rowdy/<purdue-user>/models/qwen3-8b-eagle3","num_speculative_tokens":3}
det-9b|qwen3.5-9b|0.4|16384|DETERMINISM=1 LOADTEST=0
det-9b-bi|qwen3.5-9b|0.4|16384|DETERMINISM=1 CAPRAMP=1 LOADTEST=0 APPTAINERENV_VLLM_BATCH_INVARIANT=1
det-35b|qwen3.6-35b-a3b-nvfp4|0.6|16384|DETERMINISM=1 LOADTEST=0
det-35b-bi|qwen3.6-35b-a3b-nvfp4|0.6|16384|DETERMINISM=1 CAPRAMP=1 LOADTEST=0 APPTAINERENV_VLLM_BATCH_INVARIANT=1
det-qwen3-8b|qwen3-8b|0.4|16384|DETERMINISM=1 LOADTEST=0
det-qwen3-8b-bi|qwen3-8b|0.4|16384|DETERMINISM=1 CAPRAMP=1 LOADTEST=0 APPTAINERENV_VLLM_BATCH_INVARIANT=1
det-oss20b|gpt-oss-20b|0.4|16384|DETERMINISM=1 LOADTEST=0
det-oss20b-bi|gpt-oss-20b|0.4|16384|DETERMINISM=1 CAPRAMP=1 LOADTEST=0 APPTAINERENV_VLLM_BATCH_INVARIANT=1
struct-9b|qwen3.5-9b|0.4|16384|STRUCTBENCH=1 LOADTEST=0
struct-35b|qwen3.6-35b-a3b-nvfp4|0.6|16384|STRUCTBENCH=1 LOADTEST=0
async-9b-on|qwen3.5-9b|0.4|16384|CAPRAMP=1 LOADTEST=0 EXTRA_ADD=--async-scheduling
async-9b-off|qwen3.5-9b|0.4|16384|CAPRAMP=1 LOADTEST=0 EXTRA_ADD=--no-async-scheduling
EOF
)
FILTER=${1:-}
while IFS='|' read -r tag model gmu maxlen env; do
  [[ -z $tag || ( -n $FILTER && $tag != *$FILTER* ) ]] && continue
  env=${env/BASE/$BASE}; env=${env/THINKRUN/$THINKRUN}; env=${env/GUARD/$GUARD}; env=${env/SPEC /$SPEC }; [[ $env == SPEC ]] && env=$SPEC
  add=""; specjson=""; vars=""; label=$tag
  for kv in $env; do
    case $kv in
      EXTRA_ADD=*) add="${kv#EXTRA_ADD=}" ;;
      SPEC_JSON=*) specjson="${kv#SPEC_JSON=}" ;;
      LABEL=*) label="${kv#LABEL=}" ;;
      *) vars="$vars,$kv" ;;
    esac
  done
  extra="--gpu-memory-utilization $gmu --structured-outputs-config.backend=xgrammar --structured-outputs-config.disable_any_whitespace=True --enable-prefix-caching ${add/=/ }"
  hrs=02:30:00; [[ $model == gpt-oss-120b || $model == qwen3.6-27b* ]] && hrs=04:00:00
  id=$(SPEC_JSON="$specjson" EXTRA="$extra" sbatch --parsable -J s-$tag -t $hrs \
       --export="ALL,ENGINE=vllm-ngc,MODEL=$model,TAGNAME=$label,MAXLEN=$maxlen${vars}" serve_bench.sbatch)
  echo "$id s-$tag ($model, mem $gmu, ctx $maxlen)"
done <<< "$ROWS"
