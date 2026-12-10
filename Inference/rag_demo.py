"""Task 1, part 2: small LangChain + Chroma RAG demo with separated timings.

What the task plan asks for, implemented:
  1. a few synthetic lab documents, chunked and tagged with lab_id / lab_step /
     source_id metadata (mirrors the Intelligence team's Chroma design)
  2. retrieval connected to one OpenAI-compatible endpoint through LangChain
  3. RETRIEVAL TIME and MODEL TIME measured separately, per query
  4. a grounding check: does the answer actually use the retrieved sources?
     (echoes the Intelligence brief's "no invented source IDs" requirement)

Embedding note (honest): the real embedding model is the Intelligence team's
choice (their brief names Qwen3-VL-Embedding-2B). This demo uses a local
deterministic hashed bag-of-words embedding so the PIPELINE and TIMING
methodology run anywhere with zero downloads. Swapping in the real model is
one class: replace HashEmbeddings with a HuggingFaceEmbeddings instance on
rowdy. Retrieval-time numbers here are a floor, not the real cost; that is
exactly why retrieval is timed separately.

Usage:
  python rag_demo.py --base-url http://localhost:8001/v1 --model mock-a
"""
import argparse
import hashlib
import math
import re
import time

from langchain_chroma import Chroma
from langchain_core.embeddings import Embeddings
from langchain_core.prompts import ChatPromptTemplate
from langchain_openai import ChatOpenAI

# ------------------------------------------------------------ synthetic docs
DOCS = [
    ("lab1-setup-01", "lab_1", "setup",
     "Lab 1 setup: connect the DC power supply to the breadboard rails. Set "
     "the supply to 5.0 V with the current limit at 100 mA before wiring."),
    ("lab1-current-02", "lab_1", "measure_current",
     "Measuring current: the ammeter must be placed IN SERIES with the "
     "component. Move the red probe to the mA port of the DMM and select DC "
     "current mode."),
    ("lab1-current-03", "lab_1", "measure_current",
     "Common mistake: leaving the red probe in the voltage port while "
     "measuring current gives a reading of 0 mA. Check the probe port before "
     "rewiring."),
    ("lab1-divider-04", "lab_1", "voltage_divider",
     "Voltage divider: with Vin = 5.0 V, R1 = 1.0 kOhm and R2 = 2.2 kOhm, the "
     "expected Vout = Vin * R2 / (R1 + R2) = 3.44 V at node A."),
    ("lab1-divider-05", "lab_1", "voltage_divider",
     "If measured Vout is near 1.56 V instead of 3.44 V, R1 and R2 are likely "
     "swapped. Verify resistor color bands before changing the wiring."),
    ("lab1-safety-06", "lab_1", "safety",
     "Safety: if you smell burning or see a spark, disconnect power "
     "immediately and ask a TA before continuing."),
    ("lab2-opamp-07", "lab_2", "opamp",
     "Lab 2: the inverting amplifier gain is -Rf/Rin. Verify rail voltages "
     "before applying the input signal."),
]

# ------------------------------------------------- deterministic embeddings
class HashEmbeddings(Embeddings):
    """Hashed bag-of-words, 256-dim, L2-normalized. Deterministic, zero
    downloads. PLACEHOLDER for the Intelligence team's real embedding model."""
    DIM = 256
    def _vec(self, text):
        v = [0.0] * self.DIM
        for w in re.findall(r"[a-z0-9]+", text.lower()):
            h = int(hashlib.md5(w.encode()).hexdigest(), 16)
            v[h % self.DIM] += 1.0
        n = math.sqrt(sum(x * x for x in v)) or 1.0
        return [x / n for x in v]
    def embed_documents(self, texts):
        return [self._vec(t) for t in texts]
    def embed_query(self, text):
        return self._vec(text)

PROMPT = ChatPromptTemplate.from_messages([
    ("system",
     "You are a lab TA. Guide with hints, never final answers. Use ONLY the "
     "provided sources. Cite the source_id of every source you rely on in "
     "square brackets, like [lab1-current-03]. If the sources do not cover "
     "the question, say so.\n\nSources:\n{context}"),
    ("human", "{question}"),
])

QUERIES = [
    ("Why is my DMM reading 0 mA?", "lab_1"),
    ("My Vout is 1.56 V but I expected 3.44 V, what should I check?", "lab_1"),
    ("What gain should the inverting amplifier have?", "lab_2"),
]

def grounding_check(answer, retrieved_ids, retrieved_texts):
    cited = set(re.findall(r"\[([a-z0-9\-]+)\]", answer))
    valid = cited & set(retrieved_ids)
    invented = cited - set(retrieved_ids)
    ans_words = set(re.findall(r"[a-z]{4,}", answer.lower()))
    src_words = set(re.findall(r"[a-z]{4,}", " ".join(retrieved_texts).lower()))
    overlap = len(ans_words & src_words) / max(len(ans_words), 1)
    return valid, invented, overlap

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-url", default="http://localhost:8001/v1")
    ap.add_argument("--model", default="mock-a")
    ap.add_argument("--k", type=int, default=3)
    args = ap.parse_args()

    t0 = time.perf_counter()
    store = Chroma(collection_name="labdocs", embedding_function=HashEmbeddings())
    store.add_texts(
        texts=[d[3] for d in DOCS],
        metadatas=[{"source_id": d[0], "lab_id": d[1], "lab_step": d[2]}
                   for d in DOCS],
        ids=[d[0] for d in DOCS])
    print(f"indexed {len(DOCS)} chunks into Chroma in "
          f"{time.perf_counter()-t0:.3f}s (offline step)\n")

    llm = ChatOpenAI(base_url=args.base_url, api_key="not-needed",
                     model=args.model, temperature=0.3, timeout=120)

    print(f"{'query':<44} {'t_retrieve':>10} {'t_model':>9} {'t_total':>9}  grounding")
    for q, lab in QUERIES:
        t1 = time.perf_counter()
        hits = store.similarity_search(q, k=args.k, filter={"lab_id": lab})
        t_ret = time.perf_counter() - t1
        ids = [h.metadata["source_id"] for h in hits]
        ctx = "\n".join(f"[{h.metadata['source_id']}] {h.page_content}"
                        for h in hits)
        t2 = time.perf_counter()
        ans = (PROMPT | llm).invoke({"context": ctx, "question": q}).content
        t_mod = time.perf_counter() - t2
        valid, invented, overlap = grounding_check(ans, ids, [h.page_content for h in hits])
        g = (f"cited={sorted(valid) or 'NONE'} "
             f"invented={sorted(invented) or 'none'} overlap={overlap:.0%}")
        print(f"{q[:43]:<44} {t_ret:>9.3f}s {t_mod:>8.2f}s "
              f"{t_ret+t_mod:>8.2f}s  {g}")
        print(f"    retrieved: {ids}")
    print("\nNote: a mock model ignores citation instructions, so the "
          "grounding check should report cited=NONE here. That is the check "
          "working: it detects ungrounded answers instead of rubber-stamping.")

if __name__ == "__main__":
    main()
