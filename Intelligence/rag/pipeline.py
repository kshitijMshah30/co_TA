"""The full question -> answer loop. Steps 6-10 of the RAG architecture.

    6. embed question  ->  7. retrieve chunks (+ a separate graded-question lookup, and the
    session's active graded question)  ->  7b. classify intent + apply policy
    ->  8. build prompt  ->  9. generate  ->  10. log

Not built yet (see API_CONTRACT.md "Roadmap"): leak judge.
"""

import re
import time
import uuid
from dataclasses import asdict, dataclass, field
from typing import Callable

from . import policy, prompts
from .config import Settings
from .intent import IntentClassifier, make_classifier
from .llm import LLM, make_llm
from .references import named_questions
from .retrieval import Chunk, SupabaseClient, embed_question, graded_questions, retrieve, retrieve_graded

# A weak match to a *different* graded question doesn't move a session off the one it's on.
SWITCH_QUESTION_SIMILARITY = 0.5

# Cheap pre-check so an emergency never waits on (or gets filtered by) the LLM.
_EMERGENCY = re.compile(
    r"\b(fire|smoke|smoking|burn(ed|t|ing)?|shock(ed)?|electrocut\w*|spark(ing|s)?|"
    r"explod\w*|bleeding|injur\w*)\b",
    re.IGNORECASE,
)


@dataclass
class Source:
    chunk_id: int
    page_start: int | None
    page_end: int | None
    section: str | None
    type: str | None
    similarity: float


@dataclass
class Answer:
    request_id: str
    reply: str
    sources: list[Source] = field(default_factory=list)
    out_of_scope: bool = False
    assessed_question_in_context: bool = False
    escalate_to_ta: bool = False
    emergency: bool = False
    llm_backend: str = ""
    prompt_version: str = prompts.PROMPT_VERSION
    latency_ms: int = 0
    mode: str = "explain"  # rag.policy: explain | guide
    hint_rung: int | None = None
    hand_off: bool = False
    intent: dict | None = None
    intent_backend: str = ""
    policy_version: str = policy.POLICY_VERSION
    graded_question: str | None = None  # question id (e.g. "11.6") or chunk id the policy acted on
    graded_from: str | None = None  # retrieved | session (remembered from an earlier turn)


class Pipeline:
    def __init__(
        self,
        settings: Settings,
        llm: LLM | None = None,
        embed_fn: Callable[[str], list[float]] = embed_question,
        retrieve_fn: Callable[..., list[Chunk]] | None = None,
        log_fn: Callable[[dict], None] | None = None,
        classifier: IntentClassifier | None = None,
        ladder: policy.HintLadderStore | None = None,
        retrieve_graded_fn: Callable[..., list[Chunk]] | None = None,
        graded_index_fn: Callable[[str], dict[str, Chunk]] | None = None,
    ):
        self.settings = settings
        self.llm = llm or make_llm(settings)
        self.classifier = classifier or make_classifier(settings)
        self.ladder = ladder or policy.HintLadderStore()
        self.embed_fn = embed_fn
        if retrieve_fn is not None:  # injected retrieval (tests): no extra lookups unless given too
            retrieve_graded_fn = retrieve_graded_fn or (lambda vec, lab_id, n, m: [])
            graded_index_fn = graded_index_fn or (lambda lab_id: {})
        if (retrieve_fn is None or retrieve_graded_fn is None or graded_index_fn is None
                or (log_fn is None and settings.log_queries)):
            db = SupabaseClient(settings.supabase_url, settings.supabase_key)
            retrieve_fn = retrieve_fn or (lambda vec, lab_id, n, m: retrieve(db, vec, lab_id, n, m))
            retrieve_graded_fn = retrieve_graded_fn or (
                lambda vec, lab_id, n, m: retrieve_graded(db, vec, lab_id, n, m))
            graded_index_fn = graded_index_fn or (lambda lab_id: graded_questions(db, lab_id))
            if log_fn is None and settings.log_queries:
                log_fn = lambda row: db.insert("query_logs", row)
        self.retrieve_fn = retrieve_fn
        self.retrieve_graded_fn = retrieve_graded_fn
        self.graded_index_fn = graded_index_fn
        self._graded_index: dict[str, dict[str, Chunk]] = {}  # lab_id -> question id -> chunk
        self.log_fn = log_fn

    def ask(self, lab_id: str, message: str, history: list[dict] | None = None,
            session_id: str | None = None) -> Answer:
        start = time.perf_counter()
        answer = Answer(request_id=str(uuid.uuid4()), reply="", llm_backend=self.llm.name,
                        intent_backend=self.classifier.name)

        if _EMERGENCY.search(message):
            answer.reply = prompts.EMERGENCY_REPLY
            answer.emergency = answer.escalate_to_ta = True
            return self._finish(answer, lab_id, message, [], start)

        turns = (history or [])[-self.settings.max_history_turns:]
        chunks, graded, graded_from, graded_similarity = self._retrieve(lab_id, message, turns, session_id)
        answer.sources = [
            Source(c.id, c.page_start, c.page_end, c.section, c.type, round(c.similarity, 4))
            for c in chunks
        ]

        if not chunks:
            answer.reply = prompts.OUT_OF_SCOPE_REPLY
            answer.out_of_scope = answer.escalate_to_ta = True
            return self._finish(answer, lab_id, message, chunks, start)

        answer.assessed_question_in_context = bool(graded)

        # Step 7b: what does the student want, and how much help does the policy allow?
        intent = self.classifier.classify(message, turns, graded)
        question_key = graded[0].id if graded else "unretrieved"  # ladder tracks the closest graded question
        decision = policy.decide(intent, bool(graded), self.ladder.get(session_id, question_key),
                                 graded_similarity)
        if decision.mode == "guide":
            self.ladder.set(session_id, question_key, decision.rung)
        if graded_from == "session":
            self.ladder.note_turn(session_id, decision.mode == "guide", self.settings.active_question_turns)
        answer.intent = asdict(intent) if intent else None
        answer.mode, answer.hint_rung, answer.hand_off = decision.mode, decision.hint_rung, decision.hand_off
        answer.escalate_to_ta = decision.hand_off
        if graded:
            answer.graded_question = graded[0].question_id or str(graded[0].id)
            answer.graded_from = graded_from

        # Nothing in the manual matched and only the remembered graded question is in play: keep
        # tutoring on it if the policy guides ("just tell me"), otherwise it's an off-topic question.
        if graded_from == "session" and chunks == graded and decision.mode == "explain":
            answer.reply = prompts.OUT_OF_SCOPE_REPLY
            answer.out_of_scope = answer.escalate_to_ta = True
            return self._finish(answer, lab_id, message, chunks, start)

        # Step 8: prior turns as plain text; only the newest message carries the excerpts.
        messages = [{"role": t["role"], "content": t["content"]} for t in turns]
        messages.append({"role": "user", "content": prompts.build_user_message(message, chunks, decision)})

        # Step 9
        answer.reply = self.llm.generate(prompts.TUTOR_RULES, messages).strip()
        return self._finish(answer, lab_id, message, chunks, start)

    # Steps 6 + 7
    def _retrieve(self, lab_id: str, message: str, turns: list[dict],
                  session_id: str | None) -> tuple[list[Chunk], list[Chunk], str | None, float]:
        """Excerpts for the prompt, the graded questions among them, where those came from, and how
        close the message itself is to the nearest graded question (for policy.RESTATES_GRADED).

        1. A question the student names ("prelab 1", "10.1", "the bonus"): pulled in directly,
           because embeddings don't capture question numbers.
        2. Normal top-k over the whole lab manual.
        3. A separate lookup over graded questions only, so a graded match isn't crowded out.
        4. Follow-ups: if the message alone finds nothing, retry with the student's previous message
           in front of it ("ok and what about 2.5V?" means nothing on its own).
        5. If still no graded question, fall back to the session's active one (from an earlier turn).
           A weak match to a different graded question doesn't replace the active one either.
        """
        s = self.settings
        if lab_id not in self._graded_index:
            self._graded_index[lab_id] = self.graded_index_fn(lab_id)
        index = self._graded_index[lab_id]
        named = [index[q] for q in named_questions(message, set(index))]

        vector = self.embed_fn(message)
        chunks = self.retrieve_fn(vector, lab_id, s.match_count, s.min_similarity)
        graded_hits = self.retrieve_graded_fn(vector, lab_id, s.graded_match_count, s.graded_min_similarity)
        graded_similarity = max((c.similarity for c in graded_hits), default=0.0)

        previous = next((t["content"] for t in reversed(turns) if t.get("role") == "user"), None)
        if previous and (not chunks or not graded_hits):
            context_vector = self.embed_fn(previous + "\n" + message)
            chunks = chunks or self.retrieve_fn(context_vector, lab_id, s.match_count, s.min_similarity)
            graded_hits = graded_hits or self.retrieve_graded_fn(
                context_vector, lab_id, s.graded_match_count, s.graded_min_similarity)

        active = self.ladder.get_active(session_id)
        if not chunks and not named and active is None:
            return [], [], None, 0.0  # off-topic: a low-cutoff graded match alone doesn't make it in scope

        pool = {c.id: c for c in named}
        for c in chunks + graded_hits:
            pool.setdefault(c.id, c)
        chunks = list(pool.values())
        named_ids = {c.id for c in named}
        ranked = sorted((c for c in chunks if c.type == "assessed_question" and c.id not in named_ids),
                        key=lambda c: c.similarity, reverse=True)
        graded = (named + ranked)[:max(s.graded_match_count, len(named), 1)]

        if active is not None and not named and (
                not graded or (graded[0].id != active.id and graded[0].similarity < SWITCH_QUESTION_SIMILARITY)):
            # Stay on the session's question: nothing graded matched, or only weakly and a different one.
            if active.id not in pool:
                chunks = chunks + [active]
            return chunks, [active] + [c for c in graded if c.id != active.id], "session", graded_similarity
        if graded:
            self.ladder.set_active(session_id, graded[0])
            return chunks, graded, "retrieved", graded_similarity
        return chunks, [], None, graded_similarity

    # Step 10
    def _finish(self, answer: Answer, lab_id: str, message: str,
                chunks: list[Chunk], start: float) -> Answer:
        answer.latency_ms = int((time.perf_counter() - start) * 1000)
        if self.log_fn:
            try:
                self.log_fn({
                    "lab_id": lab_id,
                    "question": message,
                    "answer": answer.reply,
                    "retrieved_chunk_ids": [c.id for c in chunks],
                    "similarities": [c.similarity for c in chunks],
                    "below_threshold": answer.out_of_scope,
                    "llm_backend": answer.llm_backend,
                })
            except Exception as exc:  # logging must never break a student's answer
                print(f"[co_TA] query log failed: {exc}")
        return answer
