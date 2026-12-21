"""Settings for the RAG service, read from environment variables (or Intelligence/.env)."""

import os
from dataclasses import dataclass
from pathlib import Path

INTELLIGENCE_DIR = Path(__file__).resolve().parent.parent

# Must match the model used by embed_folder.py / upload_to_supabase.py.
# Questions embedded with a different model silently retrieve the wrong chunks.
EMBEDDING_MODEL = "sentence-transformers/all-MiniLM-L6-v2"
EMBEDDING_DIM = 384


def load_env(path: Path = INTELLIGENCE_DIR / ".env") -> None:
    """Minimal .env loader (same behavior as upload_to_supabase.py). Real env vars win."""
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip("'\""))


@dataclass(frozen=True)
class Settings:
    supabase_url: str
    supabase_key: str  # service-role key: tables have RLS with no policies
    llm_backend: str  # mock | anthropic | openai_compatible
    llm_model: str | None
    llm_base_url: str | None
    match_count: int
    min_similarity: float
    max_history_turns: int
    log_queries: bool
    intent_backend: str = "none"  # none | laya (see rag/intent.py)
    intent_model: str = "convaiinnovations/laya"  # hub ID or a fine-tuned checkpoint directory
    intent_min_confidence: float | None = None  # Laya confidence gate; set it after fine-tuning
    graded_match_count: int = 3  # separate lookup over assessed_question chunks only
    graded_min_similarity: float = 0.3  # cutoff for that lookup; tuned with evals/run_retrieval_eval.py
    active_question_turns: int = 3  # forget a session's graded question after this many unrelated turns

    @classmethod
    def from_env(cls) -> "Settings":
        load_env()
        return cls(
            supabase_url=os.environ.get("SUPABASE_URL", ""),
            supabase_key=os.environ.get("SUPABASE_SERVICE_ROLE_KEY", ""),
            llm_backend=os.environ.get("LLM_BACKEND", "mock"),
            llm_model=os.environ.get("LLM_MODEL") or None,
            llm_base_url=os.environ.get("LLM_BASE_URL") or None,
            match_count=int(os.environ.get("RAG_MATCH_COUNT", "5")),
            # Tuned 2026-11-15 with evals/run_retrieval_eval.py (Lab 5): 0.25 answers 96-99% of
            # in-scope questions and turns away 95% of off-topic ones; 0.3 refused 20% of real questions.
            min_similarity=float(os.environ.get("RAG_MIN_SIMILARITY", "0.25")),
            max_history_turns=int(os.environ.get("RAG_MAX_HISTORY_TURNS", "6")),
            log_queries=os.environ.get("RAG_LOG_QUERIES", "true").lower() == "true",
            intent_backend=os.environ.get("INTENT_BACKEND", "none"),
            intent_model=os.environ.get("INTENT_MODEL") or "convaiinnovations/laya",
            intent_min_confidence=float(os.environ["INTENT_MIN_CONFIDENCE"])
            if os.environ.get("INTENT_MIN_CONFIDENCE") else None,
            graded_match_count=int(os.environ.get("RAG_GRADED_MATCH_COUNT", "3")),
            graded_min_similarity=float(os.environ.get("RAG_GRADED_MIN_SIMILARITY", "0.3")),
            active_question_turns=int(os.environ.get("RAG_ACTIVE_QUESTION_TURNS", "3")),
        )
