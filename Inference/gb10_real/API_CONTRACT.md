# AI-TA model endpoint: API contract (v1, frozen Oct 10, 2026)

This is the interface the Intelligence team codes against. The Inference team
will not change anything on this page without agreeing it with them first.
Everything here was exercised against the live endpoint; the checks are listed
at the end.

## Where it is

| | Default layout |
|---|---|
| Fast pool | `http://<head node>:9000/v1` |
| Strong pool | `http://<head node>:9001/v1` |
| From a laptop | tunnel first; the exact `ssh -N -L ...` line is in `results/serve_<jobid>/endpoint.txt` on rowdy, then use `http://127.0.0.1:9000/v1` and `:9001/v1` |
| Authentication | none by default. If the job was started with `API_KEY`, send `Authorization: Bearer <key>` |
| Health | `GET /health` on the same host and port returns 200 when the pool can serve (no key needed) |

The head node changes from job to job. Read it from `endpoint.txt` or
`endpoint.json`; do not hard-code it.

## Model names

| String to send as `model` | What answers | Pool |
|---|---|---|
| `qwen3.5-4b` | Qwen3.5-4B, bf16 | fast |
| `tutor` | the same model with the QLoRA tutor adapter (optional, not recommended as default) | fast |
| `qwen3.5-9b-fp8` | Qwen3.5-9B, FP8 quantized | strong |

Any other name returns HTTP 404. Both pools accept text and images.

## Request

OpenAI-compatible `POST /v1/chat/completions`.

| Field | Honoured | Notes |
|---|---|---|
| `model` | yes | one of the names above |
| `messages` | yes | roles `system`, `user`, `assistant`. User content may be a string, or a list of `{"type":"text"}` and `{"type":"image_url"}` parts (http URL or `data:` URL) |
| `max_tokens` | yes | hard cap on the reply |
| `temperature` | yes | 0 gives repeatable replies |
| `top_p` | yes | |
| `stop` | yes | string or list of strings |
| `stream` | yes | see Streaming |
| `stream_options.include_usage` | yes | adds a final chunk with token counts |
| `response_format` | yes | `{"type":"json_schema","json_schema":{"name":...,"schema":{...}}}` constrains the reply to that schema |
| `seed` | accepted | not relied on; use `temperature: 0` for repeatability |
| `tools`, `logprobs`, `n > 1` | not part of this contract | may work, not tested, may change |

Thinking mode is **off** by default on every pool. To turn it on for one
request, add `"chat_template_kwargs": {"enable_thinking": true}`; the reply
then starts with the model's reasoning and takes much longer.

## Response

Standard chat-completion object: the reply is in
`choices[0].message.content`, the reason it stopped in
`choices[0].finish_reason` (`stop` or `length`), and token counts in `usage`.

### Streaming

With `"stream": true` the response is `text/event-stream`. Each event is one
line `data: {json}` followed by a blank line; each JSON object is a
`chat.completion.chunk` whose new text is in `choices[0].delta.content`. The
first chunk carries only the role. The stream ends with `data: [DONE]`. Every
response also carries an `x-backend` header naming the GPU node that served it.

## Structured replies (the Intelligence output contract)

Send the schema in `response_format` and the reply is guaranteed to parse.
`intelligence_adapter/ai_ta_llm.py` does this for you and returns:

    {"message": str, "response_type": "hint" | "clarifying_question" | "concept_explanation"
                                     | "safety_warning" | "escalate_to_ta" | "solved",
     "safety_level": "normal" | "caution" | "danger",
     "needs_ta": bool, "solved": bool, "sources": [ids], "annotations": []}

- `sources` can only contain ids of chunks passed in with the request, so an
  invented source id is impossible. Citing the wrong chunk is still possible.
- Schema limits the server does **not** enforce: array length (`maxItems`). A
  free array let the reply run to the token limit, so the adapter asks for one
  true/false flag per source instead and builds the list itself. Keep schemas
  to objects, enums, booleans and strings.
- `annotations` is held empty until its format is agreed.
- `safety_level` values other than `normal` are a proposal, not yet agreed.

## Context window and token budget

Every pool is started with a 16,384-token limit covering prompt plus reply. A
request over the limit is rejected with HTTP 400, never silently truncated.

Proposed budget, to confirm against the Intelligence team's largest real prompt:

| Part | Budget |
|---|---|
| System prompt | up to 1,000 tokens |
| Retrieved chunks | up to 8,000 tokens |
| Conversation history and measurements | up to 3,000 tokens |
| Image | about 1,250 tokens for a 1280x960 photo |
| Reply (`max_tokens`) | up to 400 tokens |

That leaves about 2,700 tokens of headroom. The limit can be raised (the model
supports far more) at the cost of memory per student; ask before relying on it.

**Order the prompt with shared content first:** system prompt, then lab
chunks, then the student's history, measurements and question. The server
reuses work for any prefix it has seen, so students on the same lab step get
their first words much sooner (measured: 1.13 s to 0.09 s on a repeated
6.9K-token prompt). Putting the question first throws that away. Prefix reuse
is on by default in `serve_pool.sbatch`.

## Errors

| Status | Meaning | What to do |
|---|---|---|
| 400 | malformed request, unknown field value, or prompt over the token limit | fix the request; do not retry unchanged |
| 401 | missing or wrong API key (only when the job uses one) | send the key |
| 404 | unknown model name | use a name from the table |
| 503 / connection refused | no healthy server in that pool, or the job has ended | check `/health`; start a new serving job |

Under overload requests are not rejected: they queue and get slower. Set a
client timeout (the adapter uses 120 s).

## What is not promised

- The service lives only as long as its Slurm job and is reachable only inside
  the cluster or through an SSH tunnel.
- Latency has no guaranteed bound. Measured figures are in
  `INFERENCE_DONE_CHECKLIST.md`.
- The model's judgment: which hint, which source, whether it reveals a value.
  Guardrails stay in the Intelligence pipeline.

## How this page was verified

`intelligence_adapter/contract_check.py` tests 15 of the promises above against
a live pool: health, model listing, reply fields, the `x-backend` header,
`max_tokens`, `stop`, repeatability at temperature 0, the streaming format and
usage chunk, schema-constrained replies, HTTP 404 for an unknown model, HTTP
400 for an over-limit prompt, per-request thinking, and image input. On Oct 11,
2026 it passed 15 of 15 on both pools (`contract_check_fast.txt`,
`contract_check_strong.txt`). Rerun it after any change to the serving flags.
`test_cache_and_citations.py` checks that no reply cites a source id that was
not provided (0 of 5) and that the answer cache hits only on repeats.
