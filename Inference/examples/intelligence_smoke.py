"""Smoke test: call the gateway exactly the way Intelligence does.

Default mode imports Intelligence's real client (co_TA/Intelligence/rag/llm.py, OpenAICompatibleLLM)
and calls .generate(system, messages), so a pass here means LLM_BACKEND=openai_compatible will work.
--direct uses the plain `openai` client instead and also prints the gateway's model/version headers.
Needs only the `openai` package (in this project's dev group); no Supabase, no embeddings.

  uv run python examples/intelligence_smoke.py                          # gateway on localhost:8001, co_ta
  uv run python examples/intelligence_smoke.py --model mock
  uv run python examples/intelligence_smoke.py --direct --base-url http://localhost:8001/v1

If the gateway has INFERENCE_API_KEY set, pass --api-key <key> or export OPENAI_API_KEY=<key> (Intelligence
reads OPENAI_API_KEY).
"""

from __future__ import annotations

import argparse
import ast
import os
import sys
import time
from pathlib import Path

CO_TA_DIR = Path(__file__).resolve().parents[2]
INTELLIGENCE_DIR = CO_TA_DIR / "Intelligence"
MAX_TOKENS = 600  # what Intelligence sends (rag/llm.py MAX_TOKENS)

FALLBACK_SYSTEM = (
    "You are co_TA, a teaching assistant for a university electronics lab. Use ONLY the manual "
    "excerpts provided. For GRADED QUESTION excerpts, never give the final answer; ask a guiding "
    "question instead. Be concise and friendly. Cite manual pages like (p. 3)."
)

# Same shape as rag.prompts.build_user_message: labelled manual excerpts, then the question.
USER_MESSAGE = """Manual excerpts:

[CONCEPT] (p. 3)
An RC circuit charges toward the source voltage with time constant tau = R*C. After one time
constant the capacitor reaches about 63% of the final voltage.

---

[GRADED QUESTION - guide only, never answer] (p. 10)
Prelab 1: Choose R and C so the capacitor reaches over 99% charge within 5 s.

---

Student question: How do I pick R and C for prelab question 1?"""


def tutor_system_prompt() -> str:
    """Intelligence's real TUTOR_RULES, read without importing rag.prompts (that pulls in `requests`)."""
    try:
        tree = ast.parse((INTELLIGENCE_DIR / "rag" / "prompts.py").read_text())
        for node in tree.body:
            if isinstance(node, ast.Assign) and any(
                isinstance(t, ast.Name) and t.id == "TUTOR_RULES" for t in node.targets
            ):
                return ast.literal_eval(node.value)
    except (OSError, SyntaxError, ValueError):
        pass
    return FALLBACK_SYSTEM


def run_intelligence_client(base_url: str, model: str, system: str, messages: list[dict]) -> str:
    sys.path.insert(0, str(INTELLIGENCE_DIR))
    from rag.llm import OpenAICompatibleLLM

    return OpenAICompatibleLLM(model=model, base_url=base_url).generate(system, messages)


def run_direct(base_url: str, model: str, system: str, messages: list[dict]) -> str:
    from openai import OpenAI

    client = OpenAI(base_url=base_url)
    raw = client.chat.completions.with_raw_response.create(
        model=model,
        max_tokens=MAX_TOKENS,
        messages=[{"role": "system", "content": system}, *messages],
    )
    resp = raw.parse()
    print(f"model: {resp.model}  version: {raw.headers.get('x-inference-model-version', '?')}")
    if resp.usage:
        print(f"tokens: prompt={resp.usage.prompt_tokens} completion={resp.usage.completion_tokens}")
    return resp.choices[0].message.content or ""


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base-url", default="http://localhost:8001/v1", help="gateway OpenAI base URL (LLM_BASE_URL)")
    ap.add_argument("--model", default="co_ta", help="model name (LLM_MODEL)")
    ap.add_argument("--direct", action="store_true", help="use the plain openai client, not Intelligence's")
    ap.add_argument("--api-key", help="gateway INFERENCE_API_KEY (default: $OPENAI_API_KEY, as Intelligence reads it)")
    a = ap.parse_args()

    if a.api_key:
        os.environ["OPENAI_API_KEY"] = a.api_key
    # The openai client refuses to start without a key; a gateway without INFERENCE_API_KEY accepts any value.
    os.environ.setdefault("OPENAI_API_KEY", "not-needed")
    system = tutor_system_prompt()
    messages = [{"role": "user", "content": USER_MESSAGE}]

    mode = "openai client (--direct)" if a.direct else "Intelligence rag.llm.OpenAICompatibleLLM"
    print(f"POST {a.base_url}/chat/completions  model={a.model}  via {mode}")
    t0 = time.perf_counter()
    try:
        if a.direct:
            reply = run_direct(a.base_url, a.model, system, messages)
        else:
            reply = run_intelligence_client(a.base_url, a.model, system, messages)
    except Exception as exc:  # report any client/connection error plainly
        print(f"FAILED after {time.perf_counter() - t0:.2f}s: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1
    print(f"latency: {time.perf_counter() - t0:.2f}s  reply chars: {len(reply)}")
    print("-" * 60)
    print(reply)
    return 0 if reply.strip() else 1


if __name__ == "__main__":
    sys.exit(main())
