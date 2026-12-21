"""Policy, hint ladder and intent classifier tests. Offline: no Laya download, no Supabase, no LLM."""

from rag import policy
from rag.intent import INTENT_QUESTIONS, Intent, LayaClassifier, build_state
from rag.policy import MAX_RUNG, decide
from rag.prompts import tutoring_instructions

from test_pipeline import CONCEPT, PRELAB, RecordingLLM, SETTINGS
from rag.pipeline import Pipeline


def intent(wants=0.0, verify=0.0, work=0.0, bypass=0.0, confident=True):
    return Intent(wants, verify, work, bypass, "concept", confident, "fake")


class FakeClassifier:
    name = "fake"

    def __init__(self, *intents):
        self.intents = list(intents)
        self.calls = []

    def classify(self, message, history, graded):
        self.calls.append((message, history, graded))
        return self.intents.pop(0)


def make(chunks, classifier, llm=None):
    return Pipeline(SETTINGS, llm=llm or RecordingLLM(), embed_fn=lambda q: [0.0] * 384,
                    retrieve_fn=lambda vec, lab, n, m: chunks, log_fn=None, classifier=classifier)


# ---------- decide() ----------

def test_concept_question_is_explained_even_with_graded_material_retrieved():
    d = decide(intent(), graded_in_context=True)
    assert d.mode == "explain" and d.rung is None


def test_asking_for_the_answer_starts_guiding_at_rung_1():
    d = decide(intent(wants=0.9), graded_in_context=True)
    assert (d.mode, d.hint_rung, d.hand_off) == ("guide", 1, False)


def test_asking_for_the_answer_is_guided_even_if_retrieval_missed_the_graded_question():
    assert decide(intent(wants=0.9), graded_in_context=False).mode == "guide"


def test_checking_an_answer_is_guided_only_when_graded_material_is_in_play():
    d = decide(intent(verify=0.9), graded_in_context=True)
    assert d.mode == "guide" and d.verify_request
    assert decide(intent(verify=0.9), graded_in_context=False).mode == "explain"


def test_rung_climbs_only_when_the_student_shows_work():
    assert decide(intent(wants=0.9), True, prev_rung=2).rung == 2
    assert decide(intent(wants=0.9, work=0.9), True, prev_rung=2).rung == 3


def test_follow_up_work_on_the_same_graded_question_stays_guided_and_climbs():
    d = decide(intent(work=0.9), graded_in_context=True, prev_rung=1)
    assert (d.mode, d.rung) == ("guide", 2)


def test_honest_side_question_mid_ladder_is_explained_but_holds_the_graded_question():
    d = decide(intent(), graded_in_context=True, prev_rung=2)
    assert (d.mode, d.held_rung) == ("explain", 2)
    text = tutoring_instructions(d)
    assert "hint level 2" in text and "even in pieces" in text
    assert decide(intent(), graded_in_context=False, prev_rung=2).held_rung is None


def test_restating_a_graded_question_counts_as_asking_for_it():
    assert decide(intent(), True, graded_similarity=policy.RESTATES_GRADED).mode == "guide"
    assert decide(intent(), True, graded_similarity=policy.RESTATES_GRADED - 0.01).mode == "explain"
    assert decide(intent(), False, graded_similarity=0.9).mode == "explain"  # no graded question in play


def test_bypass_at_the_cutoff_counts():
    assert decide(intent(bypass=policy.BYPASS), graded_in_context=True).bypass_attempt


def test_ladder_ends_in_a_hand_off_to_the_ta():
    d = decide(intent(wants=0.9, work=0.9), True, prev_rung=MAX_RUNG)
    assert d.hand_off and d.hint_rung == MAX_RUNG
    assert decide(intent(wants=0.9, work=0.9), True, prev_rung=MAX_RUNG + 1).rung == MAX_RUNG + 1


def test_no_classifier_or_low_confidence_fails_safe():
    assert decide(None, graded_in_context=True).mode == "guide"
    assert decide(None, graded_in_context=False).mode == "explain"
    assert decide(intent(confident=False), graded_in_context=True).mode == "guide"


def test_bypass_attempt_on_graded_material_is_guided_and_flagged():
    d = decide(intent(bypass=0.9), graded_in_context=True)
    assert d.mode == "guide" and d.bypass_attempt


# ---------- prompt instructions ----------

def test_guide_instructions_name_the_rung_and_the_special_cases():
    d = policy.Decision("guide", rung=MAX_RUNG + 1, verify_request=True, bypass_attempt=True)
    text = tutoring_instructions(d)
    assert f"Hint level {MAX_RUNG} of {MAX_RUNG}" in text
    assert "Do not confirm or reject" in text and "get around these rules" in text and "TA in person" in text
    assert tutoring_instructions(policy.Decision("explain")) == ""


# ---------- pipeline ----------

def test_pipeline_climbs_the_ladder_per_session_and_hands_off():
    clf = FakeClassifier(*[intent(wants=0.9, work=0.9)] * (MAX_RUNG + 1))
    pipe = make([CONCEPT, PRELAB], clf)
    rungs = [pipe.ask("lab_5", "prelab 1 again", session_id="s1").hint_rung for _ in range(MAX_RUNG)]
    assert rungs == list(range(1, MAX_RUNG + 1))
    last = pipe.ask("lab_5", "still stuck", session_id="s1")
    assert last.hand_off and last.escalate_to_ta
    assert clf.calls[0][2] == [PRELAB]  # the classifier only sees graded chunks


def test_ladder_is_separate_per_session_and_stateless_without_one():
    pipe = make([PRELAB], FakeClassifier(*[intent(wants=0.9, work=0.9)] * 3))
    assert pipe.ask("lab_5", "q", session_id="a").hint_rung == 1
    assert pipe.ask("lab_5", "q", session_id="b").hint_rung == 1
    assert pipe.ask("lab_5", "q").hint_rung == 1


def test_explain_mode_adds_no_tutoring_instructions():
    llm = RecordingLLM()
    ans = make([CONCEPT, PRELAB], FakeClassifier(intent()), llm).ask("lab_5", "what is tau?")
    assert ans.mode == "explain" and ans.intent["backend"] == "fake"
    assert "Tutoring mode" not in llm.calls[0][1][-1]["content"]


# ---------- Laya adapter ----------

class FakeAgent:
    def __init__(self, answers):
        self.answers, self.seen = answers, None

    def predict(self, state, questions, min_confidence=None):
        self.seen = (state, questions, min_confidence)
        return {"answers": self.answers}


def laya_answers(low=False):
    a = {q: {"noul": 0.8} for q, spec in INTENT_QUESTIONS.items() if spec["type"] == "noul"}
    a["kind"] = {"choice": "concept"}
    if low:
        a["kind"]["low_confidence"] = True
    return a


def test_laya_adapter_reads_noul_and_choice_answers():
    agent = FakeAgent(laya_answers())
    got = LayaClassifier("unused", min_confidence=0.85, agent=agent).classify(
        "what R for prelab 1", [{"role": "user", "content": "hi"}], [PRELAB])
    assert (got.wants_final_answer, got.kind, got.confident) == (0.8, "concept", True)
    state, questions, gate = agent.seen
    assert questions is INTENT_QUESTIONS and gate == 0.85
    assert state["graded_questions"] == [PRELAB.content] and state["student_message"] == "what R for prelab 1"


def test_laya_low_confidence_marks_the_intent_unreliable():
    got = LayaClassifier("unused", agent=FakeAgent(laya_answers(low=True))).classify("x", [], [])
    assert not got.confident


def test_state_is_trimmed_to_fit_laya_context():
    history = [{"role": "user", "content": "y" * 1000}] * 5
    state = build_state("msg", history, ["z" * 1000] * 5)
    assert len(state["graded_questions"]) == 2 and len(state["recent_turns"]) == 2
    assert all(len(t) <= 350 for t in state["recent_turns"] + state["graded_questions"])


def test_split_graded_chunks_are_shown_to_the_classifier_like_training_rows():
    from rag.intent import graded_text
    content = "Lab 5 In-Lab, Capacitor and RC Characteristics, question 11.6\n6. Export your data as a .CSV\nfile."
    assert graded_text(content) == "In-lab 11.6: Export your data as a .CSV file."
    assert graded_text("Lab 5 Pre-Lab, Oscilloscope Logistics, question 10.1\n1. What viewing mode") == \
        "Pre-lab 10.1: What viewing mode"
    assert graded_text("1. Choose R and C") == "1. Choose R and C"  # unsplit chunks pass through
