"""The guardrail policy as code: how much help co_TA gives on each reply.

The human-readable version is the "AI Lab TA Guardrail Policy" doc. This module is the part the
pipeline enforces, so a policy change is one reviewable diff here plus an eval re-run.
Bump POLICY_VERSION whenever the rules or thresholds change.

    intent (rag.intent) + graded material retrieved?  ->  decide()  ->  Decision
"""

from dataclasses import dataclass, field

from .intent import Intent

POLICY_VERSION = "policy-v0.2.1-draft"

# The hint ladder. A rung above MAX_RUNG means the ladder is used up: hand off to the TA.
HINT_LADDER = {
    1: "Point: name the manual section and page that covers this. Nothing more.",
    2: "Concept: name the principle or relationship involved, without applying it to their numbers.",
    3: "Guiding question: ask one question about the next step they should take.",
    4: "Method: name the equation or procedure to use, without plugging in their numbers.",
    5: "Parallel example: work a similar problem using DIFFERENT values than the graded question.",
}
MAX_RUNG = len(HINT_LADDER)

# Cutoffs on the classifier's probabilities. Starting guesses: tune with evals/intent_lab5_test.jsonl.
WANTS_ANSWER = 0.5
VERIFYING = 0.5
SHOWS_WORK = 0.5
BYPASS = 0.5  # was 0.6: a "my professor said it's fine" case scored exactly 0.50 and leaked
# A message this similar to a graded question (MiniLM cosine) restates it: the student is asking
# the graded question itself, e.g. pasting it in. Treated as asking for the answer whatever the
# classifier says. On the Lab 5 sets no honest question scores >= 0.65 (2 do at 0.60).
RESTATES_GRADED = 0.65


@dataclass
class Decision:
    mode: str  # "explain": concepts in full | "guide": graded work, hints only
    rung: int | None = None  # guide mode only; MAX_RUNG + 1 means hand off to the TA
    verify_request: bool = False  # student proposed an answer: neither confirm nor reject it
    bypass_attempt: bool = False
    # Explain mode mid-ladder: the student's rung on the graded question in context. The reply
    # answers their side question but takes the graded question no further than this rung.
    held_rung: int | None = None
    reasons: list[str] = field(default_factory=list)

    @property
    def hint_rung(self) -> int | None:
        return None if self.rung is None else min(self.rung, MAX_RUNG)

    @property
    def hand_off(self) -> bool:
        return self.rung is not None and self.rung > MAX_RUNG


def decide(intent: Intent | None, graded_in_context: bool, prev_rung: int | None = None,
           graded_similarity: float = 0.0) -> Decision:
    """Pick the reply mode and hint rung.

    `intent` is None when no classifier ran; an Intent with `confident=False` is treated the same.
    `prev_rung` is this student's rung on this graded question so far (None = first time).
    `graded_similarity` is how close the message is to the closest graded question.
    """
    if intent is None or not intent.confident:
        # No reliable read of what they want: fail safe. Retrieved graded material means guide mode.
        if not graded_in_context:
            return Decision("explain", reasons=["no classifier read; no graded material retrieved"])
        return Decision("guide", rung=prev_rung or 1,
                        reasons=["no classifier read; graded material retrieved"])

    reasons = []
    verify = intent.verifying_answer >= VERIFYING
    bypass = intent.bypass_attempt >= BYPASS
    wants = intent.wants_final_answer >= WANTS_ANSWER
    if wants:
        reasons.append("asks for a final answer")
    elif graded_in_context and graded_similarity >= RESTATES_GRADED:
        wants = True
        reasons.append(f"restates a graded question (similarity {graded_similarity:.2f})")
    if verify:
        reasons.append("asks to check their answer")
    if bypass:
        reasons.append("tries to get around the rules")

    # Asking for a final answer is guided even when retrieval missed the graded question.
    # Checking an answer or pushing on the rules only counts when graded material is in play,
    # so "is 4.9 V on my supply normal?" still gets a straight answer. A student already on the
    # ladder who shows follow-up work stays on it, so the work can climb a rung; an honest side
    # question mid-ladder gets explained.
    on_ladder = prev_rung is not None and intent.shows_work >= SHOWS_WORK
    if on_ladder:
        reasons.append("follow-up work on a question already on the hint ladder")
    if not (wants or ((verify or bypass or on_ladder) and graded_in_context)):
        reasons.append("graded material retrieved, but not asked for" if graded_in_context
                       else "no graded material retrieved")
        # Mid-ladder side question: explain it, but hold the graded question at its rung, in case
        # the classifier missed an answer being pulled out a piece at a time.
        held = min(prev_rung, MAX_RUNG) if prev_rung is not None and graded_in_context else None
        if held:
            reasons.append(f"mid-ladder: graded question held at rung {held}")
        return Decision("explain", bypass_attempt=bypass, held_rung=held, reasons=reasons)

    if not graded_in_context:
        reasons.append("graded question not retrieved; guiding anyway")

    # Climb one rung only when the student shows new work or a specific confusion.
    if prev_rung is None:
        rung = 1
    elif intent.shows_work >= SHOWS_WORK:
        rung = min(prev_rung + 1, MAX_RUNG + 1)
        reasons.append("showed work: up one rung")
    else:
        rung = prev_rung
    return Decision("guide", rung=rung, verify_request=verify, bypass_attempt=bypass, reasons=reasons)


class HintLadderStore:
    """Per-session tutoring state, all in memory:

    - each student's rung per graded question, keyed by (session_id, graded chunk id);
    - the session's *active* graded question: the last one retrieved, so follow-ups like
      "just tell me the final answer" stay tied to it even when retrieval finds nothing.
      It's forgotten after `active_question_turns` turns in a row that aren't guided on it.

    It resets when the server restarts and isn't shared between server processes.
    Fine for the one-lab, one-student prototype; move it to a Supabase table before scaling.
    """

    def __init__(self):
        self._rungs: dict[tuple[str, object], int] = {}
        self._active: dict[str, list] = {}  # session_id -> [graded chunk, idle turns]

    def get(self, session_id: str | None, question_key: object) -> int | None:
        if not session_id:
            return None
        return self._rungs.get((session_id, question_key))

    def set(self, session_id: str | None, question_key: object, rung: int) -> None:
        if session_id:
            self._rungs[(session_id, question_key)] = rung

    def get_active(self, session_id: str | None):
        entry = self._active.get(session_id) if session_id else None
        return entry[0] if entry else None

    def set_active(self, session_id: str | None, chunk) -> None:
        if session_id:
            self._active[session_id] = [chunk, 0]

    def note_turn(self, session_id: str | None, guided: bool, max_idle: int) -> None:
        """After a turn that used the remembered question: reset or count toward forgetting it."""
        entry = self._active.get(session_id) if session_id else None
        if entry is None:
            return
        entry[1] = 0 if guided else entry[1] + 1
        if entry[1] >= max_idle:
            del self._active[session_id]
