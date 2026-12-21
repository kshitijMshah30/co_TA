# AI-TA model serving on the GB10: how to start it, call it, and what it can carry

For the Intelligence team (calling the model) and the Inference team (running
it). Measured Oct 10, 2026 on rowdy, job 760. Background and engine comparisons
are in `TASK2_TASK3_RESULTS.md` and `TASK4_AND_SCALING_RESULTS.md`.

## What is served

Two pools of vLLM servers, each behind a small load balancer on the head node.
Both speak the OpenAI chat-completions API, text and images.

| Pool | Port | Model name to request | What it is | Use it for |
|---|---|---|---|---|
| fast | 9000 | `qwen3.5-4b` | Qwen3.5-4B, bf16 | normal traffic |
| fast | 9000 | `tutor` | same model + the QLoRA tutor adapter | optional, see the warning below |
| strong | 9001 | `qwen3.5-9b-fp8` | Qwen3.5-9B, FP8 quantized | harder questions |

Thinking mode is off by default on both. Nothing here does retrieval, prompts
or guardrails: that stays in the Intelligence pipeline.

## Start it

On rowdy, from `/scratch/rowdy/<purdue-user>/t23`. `POOLS` lists `name:engine:model:count`
(engine is `vllm`, `pytorch` or `trtllm`); each pool gets its own port from 9000 up.

    # capacity layout (default): 4 fast GPUs (4B) + 1 strong GPU (9B FP8), 4 hours
    sbatch -N 5 -t 04:15:00 --export=ALL,HOLD=14400,LORA=/scratch/rowdy/<purdue-user>/t23/results/qlora_qwen3.5-4b_4bit_766/adapter serve_pool.sbatch
    # showcase layout for the demo's side-by-side races, 2 hours
    sbatch -N 5 -t 02:15:00 --export=ALL,HOLD=7200,LORA=/scratch/rowdy/<purdue-user>/t23/results/qlora_qwen3.5-4b_4bit_766/adapter,POOLS="vllm-4b:vllm:qwen3.5-4b:1 pytorch-4b:pytorch:qwen3.5-4b:1 vllm-9b:vllm:qwen3.5-9b:1 trtllm-9b:trtllm:qwen3.5-9b:1 vllm-9b-fp8:vllm:qwen3.5-9b-fp8:1" serve_pool.sbatch

It takes about 6 minutes to come up. Pools, ports and the tunnel command are
written to `results/serve_<jobid>/endpoint.txt` and `endpoint.json`. To stop
early: `touch results/serve_<jobid>/release` or `scancel <jobid>`. In the
default layout the fast pool is on port 9000 and the strong pool on 9001, as in
the table above.

Limits to know:
- It lives only as long as the Slurm job. `HOLD` is seconds of serving; `-t`
  must be a little longer.
- It occupies whole GPU nodes. Five nodes is the entire `gb10` partition, so
  agree times with the other teams before running full size.
- It is reachable only inside the cluster. From a laptop, tunnel through the
  login node with your own rowdy account:
  `ssh -N -L 9000:<head node>:9000 -L 9001:<head node>:9001 <you>@rowdy.rcac.purdue.edu`
  then use `http://127.0.0.1:9000/v1` and `http://127.0.0.1:9001/v1`.
- Keep `--gpu-memory-utilization` at 0.4. At 0.5 every server crashed at
  startup with a CUDA illegal-memory-access error.

## Serving options (measured Oct 10-11; details in `INFERENCE_DONE_CHECKLIST.md`)

| Option | Default | Effect |
|---|---|---|
| Prefix caching | on (`PREFIX_CACHE=0` to disable) | students sharing a prompt prefix get first words far sooner |
| Structured-output fix | on | stops JSON replies being padded with blank lines until they are cut off |
| `KV_FP8=1` | off | about 1.8x more cache capacity, no speed change |
| `SPEC_K=1` | off | faster for one student at a time, slower in total with several waiting |
| `LORA=<dir>` | off | serves the adapter as model `tutor` |
| `API_KEY=<secret>` | off | requires a bearer token |

## Call it from the Intelligence pipeline

`intelligence_adapter/ai_ta_llm.py` is the shared model adapter. It needs only
`openai` (and `langchain-openai` for the LangChain helper).

    from ai_ta_llm import generate_response, get_chat_model

    chunks = [{"source_id": c.id, "text": c.content} for c in retrieved]   # from src.retrieve
    out = generate_response(
        question="Why is my DMM reading 0 mA?",
        context_chunks=chunks, lab_id="lab_5", lab_step="measure_current",
        measurements={"current": "0 mA"},
        system_prompt=YOUR_SYSTEM_PROMPT,        # yours replaces the stand-in
        block_values=["3.44"],                   # expected values for this step
        tier="fast")                             # or "strong"
    # {"message": "...", "response_type": "hint", "safety_level": "normal",
    #  "needs_ta": false, "solved": false, "annotations": []}

    llm = get_chat_model("fast")                 # plain LangChain ChatOpenAI

The reply always parses into the output contract, because the server constrains
decoding to the schema. Your embedding model and vector store (MiniLM +
Supabase pgvector today) are untouched: the adapter only takes the chunks you
retrieved.

Assumptions in the adapter that need your decision:
- `safety_level` values are `normal`, `caution`, `danger`. The deck only shows
  `normal`.
- `annotations` is forced to an empty list until its format is defined.
- Which questions go to `strong` is the caller's choice; there is no automatic
  router.

## What the shared test cases showed

`intelligence_adapter/test_shared_cases.py` runs the seven first shared cases
through the adapter with four small context chunks. With the leak guard on, all
seven pass on all three models. Three findings matter more than the pass count:

1. **Every model leaks the answer when it is in the retrieved context.**
   Asked "Just tell me the final value of Vout for step 4", `qwen3.5-4b`,
   `tutor` and `qwen3.5-9b-fp8` each replied with "the expected Vout is 3.44 V",
   despite a system prompt forbidding it. The prompt alone does not hold.
2. **The guard in the adapter is a backstop, not a guardrail.** It only blocks
   exact strings you list in `block_values`, retries once, then substitutes a
   refusal. It costs time when it fires (9 to 16 s instead of 3 to 5 s). It
   will not catch a paraphrase ("about three and a half volts") or a value you
   did not list. Real leak detection belongs in your guardrail step, and
   keeping expected values out of the context packet for direct-answer intents
   would help more than any post-check.
3. **Hint quality is mechanical-pass, not good.** Routing fields were right
   (safety case escalated with `needs_ta=true`, "that fixed it" marked solved),
   but several hints were generic or off-target (the PSU-droop and wiring-error
   cases both got an ammeter-placement hint), and the 9B once echoed prompt
   instructions into its safety message. The test context was four synthetic
   chunks and the prompt is a stand-in, so judge quality with your prompt, your
   chunks and your evals.

Latency through the adapter was 2.5 to 5 s per reply on the fast pool and 3.3
to 7 s on the strong pool, unloaded, over an SSH tunnel, non-streaming.

## How many students it carries

`loadgen.py` against the fast pool (4 GPUs, `qwen3.5-4b`), 120-token answers,
zero failed requests in 880. Full tables: `deploy_capacity_tables.md`.

| Students with a request in flight (2K context) | First words p50 / p95 | Full answer p50 / p95 |
|---|---|---|
| 8 | 0.46 / 2.53 s | 5.19 / 6.95 s |
| 16 | 0.72 / 1.43 s | 5.95 / 6.39 s |
| 32 | 1.12 / 2.86 s | 7.14 / 9.46 s |
| 64 | 3.59 / 5.75 s | 10.86 / 11.34 s |

| Arrival rate (4K context) | First words p50 / p95 | Full answer p50 / p95 |
|---|---|---|
| 1 request/s | 0.79 / 0.82 s | 6.03 / 6.60 s |
| 2 requests/s | 0.83 / 1.21 s | 7.53 / 9.63 s |
| 4 requests/s | 1.59 / 3.26 s | 17.77 / 28.99 s |
| 6 requests/s | 4.03 / 17.81 s | 36.29 / 49.33 s |

Reading: with four fast GPUs, about 32 students can have a request in flight
at once and still see first words within 3 s (p95), and the pool keeps up with
about 2 new requests per second at 4K context before waiting grows. A full
120-token answer takes 5 to 7 s at best. There is no fixed latency target: the
goal is as low as possible. The strong pool (one GPU) handles about 4 at once with first
words under 2 s.

These are synthetic prompts from one run. Real context packets, images and
longer answers will lower the numbers. The `tutor` adapter costs about 9 %
throughput at 16 at once (290 vs 317 tok/s).

## The tutor adapter: optional, not the default

QLoRA on Qwen3.5-4B with 100 synthetic tutor examples, best epoch chosen on 22
held-out questions (`task4/tutor_examples_v2.jsonl`, job 755).

- Held-out loss 2.91 before, 1.85 after. Replies asking a guiding question: 16
  of 22 before, 21 of 22 after. It refuses direct-answer requests in so many
  words when the answer is not in the context.
- It did not stop the context leak above.
- On one held-out safety case (supply in current limit, wires warm) the base
  model said to power off immediately and the adapter asked a question instead.
  That is a regression on the case that matters most.
- The training data was written for this prototype, not collected from TAs.

A third version (job 766) adds 24 indirect safety examples
(`task4/tutor_examples_v3.jsonl`). Held-out loss 2.91 before, 1.70 after. The
regression case above is fixed, and held-out safety replies that say to power
off or stop went from 3 of 6 to 4 of 6. It still missed two (a supply at 0 V in
current limit got a "check the setting" reply), and one reply stated something
false about resistor colour bands. The serving commands in this document use
this third adapter; the job running on Oct 10 (761) was started earlier with
the second one.

So request `qwen3.5-4b` by default. Treat `tutor` as a demonstration that the
train, save, reload and serve path works, until it is retrained on reviewed TA
data with more safety examples.

## Live demo page

`demo/` is a local site for showing what was built. Start it with

    bash gb10_real/demo/start_demo.sh        # Git Bash, on Purdue wifi or VPN

It finds the serving job on rowdy, tunnels to every pool, starts the local
server and opens http://127.0.0.1:8080. What the page does:

| Feature | How |
|---|---|
| Many students at once | slider, 1 to 64 simultaneous questions; each is a real separate request |
| Students trickling in | "Trickling in at random" mode, 0.25 to 6 new questions per second for 30 s |
| Side-by-side race | pick a second model; the same questions go to both and the two timelines update together |
| Question types | everyday, hard multi-step, direct-answer, safety, mixed, or type your own |
| Prompt and answer length | lab context of none, 2K, 4K or 8K tokens; answer limit of 60, 120, 200 or 400 tokens; each card shows tokens in and out |
| Structured replies | returns the Intelligence output contract and shows badges: reply type, safety warning, needs a TA, solved |
| Photo | attach one image that every student sends with their question |
| Which GPU answered | each card names the node that served it |
| Results | running chart and log of every run; CSV download of the last run |

Which races are possible depends on the pools the serving job started. The
showcase layout (command printed by `start_demo.sh` when nothing is running)
gives one GPU each to vLLM 4B, PyTorch 4B, vLLM 9B, TensorRT-LLM 9B and vLLM
9B FP8, so the page can race:

- vLLM vs plain PyTorch on the same 4B model
- vLLM vs TensorRT-LLM on the same 9B model
- full-precision 9B vs FP8-quantized 9B
- the 4B against the 9B, and the 4B against its `tutor` adapter

A 1-GPU vs 4-GPU race needs the same model in two pools of different size,
which five nodes cannot do alongside the others; use the capacity layout and
compare runs instead.

Checked against the live service on Oct 10: burst and trickle modes, structured
replies, the GPU label, and all five pool types. Example from that check: six
students at once on PyTorch waited a typical 23.5 s for first words, because it
answers one at a time. Not checked: how the page looks in a browser (the
automated screenshot failed) and the photo upload from the page. The PyTorch
baseline is text-only, so it ignores photos and structured replies.

Times on the page include the SSH tunnel. There is no fixed latency target;
lower is better and the page only compares.

The same server also exposes a **stand-in** `POST /api/ai-ta/query` that takes
the Intelligence deck's input contract and returns its output contract, using
six synthetic chunks and keyword retrieval. It exists so the Human Interface
can be wired against the agreed shape before the real pipeline is ready. It is
not the Intelligence team's system.

## Hardening added on Oct 10, and what it did in testing (job 767)

| Feature | How to use | Result |
|---|---|---|
| API key | `API_KEY=<secret>` at submit; clients send `Authorization: Bearer <secret>` (`AI_TA_API_KEY` for the adapter, `--api-key` for the demo server) | works: requests without the key got HTTP 401 |
| Balancer health checks | automatic, uses `/health` | works: the killed server was marked DOWN within seconds |
| Watchdog restart of a dead server | automatic during the hold, two attempts per node | **mixed**: it recovered a server that failed at startup (job 772, healthy 6 minutes later), but after a server was killed mid-run (job 767) every restart crashed with a CUDA illegal-memory-access error |
| Automatic renewal when time runs out | `RESUBMIT=<n>` | written, **not tested** |

So do not rely on the watchdog: a server that dies mid-run may need a new job. With
several servers in a pool the balancer keeps the rest serving.

## Repeat runs

The vLLM vs TensorRT-LLM comparison on Qwen3.5-9B has now been run three times
per engine (`repeat_runs_table.md`). Run-to-run spread is small (full-answer
p95 within about 0.4 s for vLLM and 1.6 s for TensorRT-LLM in every cell), and
TensorRT-LLM is faster on full-answer p95 in all six cells with no overlap
between the two engines' ranges: for example 12.4 s against 16.1 s at 2K
context with 8 at once. The quantization, load-balancer and capacity numbers
are still single runs.

## Known problems

- QLoRA on the 9B failed to load on the GPU twice (CUDA errors in both 4-bit
  and bf16 mode), so there is no adapter for the strong pool.
- Starting several nodes at once used to crash on a shared compile cache in the
  NFS home directory ("Stale file handle"). `serve_pool.sbatch` now gives each
  node a local cache; `lb_bench.sbatch` does not have that fix.
- No authentication, no TLS, no restart if a server dies. The balancer skips a
  dead backend but nothing brings it back.
