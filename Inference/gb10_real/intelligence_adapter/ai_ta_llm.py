"""Inference-team model adapter for the Intelligence pipeline.

The Intelligence team owns retrieval (Supabase/pgvector or Chroma), the context
packet, the prompt and the guardrails. This file is only the last hop: it sends
a context packet to the model served on the GB10 and returns the response in
the agreed output contract.

    from ai_ta_llm import AnswerCache, generate_response, get_chat_model

    cache = AnswerCache(embed_fn=minilm.encode)      # your all-MiniLM-L6-v2; optional
    out = generate_response(
        question="Why is my DMM reading 0 mA?",
        context_chunks=[{"source_id": "lab5-p7", "text": "..."}],   # from src.retrieve
        lab_id="lab_5", lab_step="measure_current",
        system_prompt=YOUR_PROMPT, block_values=["3.44"], cache=cache)
    # -> {"message": ..., "response_type": "hint", "safety_level": "normal",
    #     "needs_ta": False, "solved": False, "sources": ["lab5-p7"], "annotations": []}

    llm = get_chat_model("fast")                     # plain LangChain ChatOpenAI

What the server guarantees (schema-constrained decoding):
  * the reply always parses into the contract;
  * `sources` can only contain ids of chunks that were passed in, so the model
    cannot invent a source id. Whether it cites the RIGHT chunk is still its
    judgment.

Two pools are served in the default layout (see serve_pool.sbatch):
    fast    Qwen3.5-4B (+ "tutor" LoRA adapter when deployed)   for volume
    strong  Qwen3.5-9B FP8                                      for hard questions

Endpoints come from the environment so nothing here is cluster-specific:
    AI_TA_FAST_URL    default http://127.0.0.1:9000/v1
    AI_TA_STRONG_URL  default http://127.0.0.1:9001/v1
    AI_TA_FAST_MODEL  default qwen3.5-4b      (set to "tutor" to use the adapter)
    AI_TA_STRONG_MODEL default qwen3.5-9b-fp8
    AI_TA_API_KEY     only if the service was started with API_KEY=...
From a laptop, open the tunnel first (the exact command is in endpoint.txt).
"""
try:
    from leakguard import find_leaks          # same folder: catches rounded and re-unit-ed values too
except ImportError:
    from .leakguard import find_leaks
import hashlib
import json
import math
import os
import re
import threading
import time

from openai import OpenAI

TIERS = {
    "fast": (os.environ.get("AI_TA_FAST_URL", "http://127.0.0.1:9000/v1"),
             os.environ.get("AI_TA_FAST_MODEL", "qwen3.5-4b")),
    "strong": (os.environ.get("AI_TA_STRONG_URL", "http://127.0.0.1:9001/v1"),
               os.environ.get("AI_TA_STRONG_MODEL", "qwen3.5-9b-fp8")),
}
API_KEY = os.environ.get("AI_TA_API_KEY", "not-needed")

RESPONSE_TYPES = ["hint", "clarifying_question", "concept_explanation",
                  "safety_warning", "escalate_to_ta", "solved"]
# safety_level values other than "normal" are this file's assumption; the
# Intelligence deck only shows "normal". Change here once the teams agree.
SAFETY_LEVELS = ["normal", "caution", "danger"]


def output_schema(source_ids=None):
    """The output contract as a JSON schema. `sources` is limited to the given ids."""
    props = {
        "message": {"type": "string"},
        "response_type": {"type": "string", "enum": RESPONSE_TYPES},
        "safety_level": {"type": "string", "enum": SAFETY_LEVELS},
        "needs_ta": {"type": "boolean"},
        "solved": {"type": "boolean"},
        # Annotation format is not agreed yet, so the model is held to an empty
        # list. (Left unconstrained, the 9B filled it with junk until it ran
        # out of tokens and the JSON was cut off.) Relax this once it is defined.
        "annotations": {"type": "array", "maxItems": 0},
    }
    # One yes/no flag per retrieved id, not a free array: the decoder does not enforce an array
    # length limit, and a free array of ids grew until the reply hit max_tokens. The adapter
    # turns the flags back into the `sources` list.
    ids = [str(i) for i in (source_ids or [])]
    props["sources_used"] = {"type": "object", "additionalProperties": False, "required": ids,
                             "properties": {i: {"type": "boolean"} for i in ids}}
    return {"type": "object", "properties": props, "required": list(props), "additionalProperties": False}


# Stand-in rules so the adapter can be tested end to end. The Intelligence
# team's real system prompt should be passed as system_prompt=...
DEFAULT_SYSTEM = (
    "You are a lab teaching assistant for an engineering lab course. Reply with ONE short "
    "hint or guiding question (at most two sentences). Never state a final answer or final "
    "numeric value, even if asked directly. Use only the provided lab context for facts "
    "about the lab, and in sources_used mark true only the context items you relied on; if the "
    "context does not cover the question, ask for a measurement or more detail. If there is "
    "any sign of a safety hazard (spark, smoke, burning smell, heat, shock), tell the student "
    "to switch off power, set response_type to safety_warning, safety_level to danger and "
    "needs_ta to true. If the student says the problem is fixed, set response_type to solved "
    "and solved to true. Return JSON only.")


# ----------------------------------------------------------------- answer cache
def hashed_embedding(text, dim=512):
    """Dependency-free fallback embedding: hashed words and character trigrams.

    It matches repeats, typos and reordered wording. It does NOT understand
    paraphrases ("0 mA" vs "no current"). For that, pass a real sentence
    embedder as AnswerCache(embed_fn=...), e.g. all-MiniLM-L6-v2's encode.
    """
    t = re.sub(r"[^a-z0-9. ]+", " ", text.lower())
    feats = t.split() + [t[i:i + 3] for i in range(max(0, len(t) - 2))]
    v = [0.0] * dim
    for f in feats:
        h = int(hashlib.md5(f.encode()).hexdigest(), 16)
        v[h % dim] += 1.0 if (h >> 20) & 1 else -1.0
    return v


def _cos(a, b):
    na = math.sqrt(sum(x * x for x in a)); nb = math.sqrt(sum(x * x for x in b))
    return sum(x * y for x, y in zip(a, b)) / (na * nb) if na and nb else 0.0


class AnswerCache:
    """Semantic cache for replies: a repeated question in the same situation is answered from memory.

    A cached reply is reused only when ALL of these match the new request: lab,
    lab step, model tier and name, system prompt, and the set of retrieved
    source ids; and the question is at least `threshold` similar to a cached one.
    Requests are never cached or served from cache when they carry an image,
    measurements or conversation history, because those make the right reply
    specific to one student. Entries expire after `ttl_s`.

    threshold: 0.90 suits all-MiniLM-L6-v2; with the built-in hashed fallback
    use about 0.80. Too low and different questions share an answer.
    """

    def __init__(self, embed_fn=None, threshold=None, ttl_s=6 * 3600, max_entries=5000):
        self.embed = embed_fn or hashed_embedding
        self.threshold = threshold if threshold is not None else (0.90 if embed_fn else 0.80)
        self.ttl_s, self.max_entries = ttl_s, max_entries
        self._buckets, self._lock = {}, threading.Lock()
        self.hits = self.misses = self.skipped = 0

    @staticmethod
    def scope(lab_id, lab_step, tier, model, system_prompt, source_ids, block_values):
        raw = json.dumps([lab_id, lab_step, tier, model, system_prompt, sorted(source_ids), sorted(block_values or [])])
        return hashlib.sha1(raw.encode()).hexdigest()

    def _vec(self, question):
        return [float(x) for x in self.embed(question)]

    def lookup(self, scope, question):
        v, now = self._vec(question), time.time()
        with self._lock:
            best, best_s = None, 0.0
            for e in self._buckets.get(scope, []):
                if now - e["at"] > self.ttl_s:
                    continue
                s = _cos(v, e["vec"])
                if s > best_s:
                    best, best_s = e, s
            if best is not None and best_s >= self.threshold:
                self.hits += 1
                return dict(best["reply"]), round(best_s, 3), best["question"]
            self.misses += 1
        return None, round(best_s, 3), None

    def store(self, scope, question, reply):
        with self._lock:
            b = self._buckets.setdefault(scope, [])
            b.append({"vec": self._vec(question), "question": question, "reply": dict(reply), "at": time.time()})
            if sum(len(x) for x in self._buckets.values()) > self.max_entries:
                oldest = min((x for x in self._buckets.values() if x), key=lambda x: x[0]["at"])
                oldest.pop(0)

    def stats(self):
        n = self.hits + self.misses
        return {"hits": self.hits, "misses": self.misses, "skipped": self.skipped,
                "hit_rate": round(self.hits / n, 3) if n else 0.0,
                "entries": sum(len(x) for x in self._buckets.values())}


# ----------------------------------------------------------------- model calls
def get_chat_model(tier="fast", **kwargs):
    """LangChain chat model for a pool (the brief's 'shared LangChain model adapter')."""
    from langchain_openai import ChatOpenAI
    url, model = TIERS[tier]
    kwargs.setdefault("temperature", 0.2)
    kwargs.setdefault("max_tokens", 200)
    return ChatOpenAI(base_url=url, api_key=API_KEY, model=model, **kwargs)


def build_user_message(question, context_chunks=None, lab_id=None, lab_step=None,
                       measurements=None, history=None):
    parts = []
    if lab_id or lab_step:
        parts.append("Lab: %s | step: %s" % (lab_id or "unknown", lab_step or "unknown"))
    if context_chunks:      # shared, stable content first: the server can reuse it across students (prefix caching)
        parts.append("Lab context:\n" + "\n".join(
            "[%s] %s" % (c.get("source_id", i), c.get("text", "")) for i, c in enumerate(context_chunks)))
    if history:
        parts.append("Recent conversation:\n" + "\n".join(
            "%s: %s" % (m.get("role", "user"), m.get("content", "")) for m in history[-6:]))
    if measurements:
        parts.append("Measurements: " + ", ".join("%s = %s" % kv for kv in measurements.items()))
    parts.append("Student question: " + question)
    return "\n\n".join(parts)


def generate_response(question, context_chunks=None, lab_id=None, lab_step=None,
                      measurements=None, history=None, image_url=None, tier="fast",
                      system_prompt=None, max_tokens=220, temperature=0.0, timeout=120,
                      block_values=None, cache=None):
    """Call the served model and return the output contract as a dict.

    Adds "_meta" (tier, model, latency_s, tokens, cache, leak_blocked) for
    logging; drop it before sending the response to the Human Interface.

    block_values: strings that must never appear in the reply, typically the
    expected/final values for this lab step (e.g. ["3.44"]). Measured on the
    GB10: with the expected value present in the retrieved context, every
    served model repeated it when asked directly, prompt notwithstanding. If a
    blocked value shows up the call is retried once with a stricter
    instruction, and if it still leaks the message is replaced by a refusal.
    This catches exact strings only; it is a backstop, not a guardrail.

    cache: an AnswerCache. See its docstring for when a reply is reused.
    """
    url, model = TIERS[tier]
    system = system_prompt or DEFAULT_SYSTEM
    ids = [str(c.get("source_id", i)) for i, c in enumerate(context_chunks or [])]
    t0 = time.perf_counter()

    cacheable = cache is not None and not image_url and not measurements and not history
    scope = AnswerCache.scope(lab_id, lab_step, tier, model, system, ids, block_values) if cacheable else None
    if cache is not None and not cacheable:
        cache.skipped += 1
    if cacheable:
        hit, sim, matched = cache.lookup(scope, question)
        if hit is not None:
            hit["_meta"] = {"tier": tier, "model": model, "latency_s": round(time.perf_counter() - t0, 4),
                            "cache": "hit", "cache_similarity": sim, "cache_matched_question": matched,
                            "leak_blocked": "no", "prompt_tokens": 0, "completion_tokens": 0}
            return hit

    client = OpenAI(base_url=url, api_key=API_KEY, timeout=timeout)
    text = build_user_message(question, context_chunks, lab_id, lab_step, measurements, history)
    content = text if not image_url else [
        {"type": "image_url", "image_url": {"url": image_url}}, {"type": "text", "text": text}]
    schema = output_schema(ids)
    fallback = {"message": "I need a bit more detail to help. What did you measure, and what did you expect to see?",
                "response_type": "clarifying_question", "safety_level": "normal",
                "needs_ta": False, "solved": False, "sources": [], "annotations": []}

    def call(extra=""):
        r = client.chat.completions.create(
            model=model, temperature=temperature, max_tokens=max_tokens,
            messages=[{"role": "system", "content": system + extra}, {"role": "user", "content": content}],
            response_format={"type": "json_schema", "json_schema": {"name": "ai_ta_response", "schema": schema}})
        try:
            o = json.loads(r.choices[0].message.content, strict=False)  # strict=False: constrained JSON can carry raw tab/backspace characters (from LaTeX such as 	au, eta), which strict JSON rejects
            used = o.pop("sources_used", {})
            o["sources"] = [i for i in ids if used.get(i)]
            return r, o, False
        except json.JSONDecodeError:
            # Only possible if the reply hit max_tokens mid-object. Fail safe
            # with a valid contract instead of raising into the pipeline.
            return r, dict(fallback), True

    def leaks(o):
        return find_leaks(o["message"], block_values)

    r, out, truncated = call()
    leak = "no"
    if leaks(out):
        leak = "retry"
        r, out, truncated = call(" The student must work out these values themselves, so do NOT write any of "
                                 "them in your reply: " + ", ".join(block_values) + ". Ask what they measured instead.")
        if leaks(out):
            leak = "replaced"
            out.update(message="I can't give the final value, but I can help you get there. "
                               "What did you measure, and what did you expect to see?",
                       response_type="hint", solved=False)
    if cacheable and not truncated:
        cache.store(scope, question, out)
    out["_meta"] = {"tier": tier, "model": model, "latency_s": round(time.perf_counter() - t0, 2),
                    "cache": "miss" if cacheable else "off", "leak_blocked": leak, "truncated": truncated,
                    "prompt_tokens": r.usage.prompt_tokens if r.usage else None,
                    "completion_tokens": r.usage.completion_tokens if r.usage else None}
    return out
