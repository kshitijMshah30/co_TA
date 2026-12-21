"""How well does the answer cache tell "same question, different words" from "different question"?

Uses the tutor dataset, where every training seed has two phrasings that share
one reply. For each embedder and threshold it reports:
  paraphrase hits  share of phrasing pairs that would be served from cache (wanted)
  wrong hits       share of questions whose nearest DIFFERENT-answer question is
                   above the threshold, i.e. would get someone else's answer (unwanted)

    python cache_threshold_eval.py ../../task4/tutor_examples_v3.jsonl [path-or-name of all-MiniLM-L6-v2]

MiniLM is computed with plain transformers (mean pooling), so sentence-transformers
is not required. Without the second argument only the built-in fallback is scored.
"""
import json, sys

from ai_ta_llm import _cos, hashed_embedding


def minilm(path):
    import torch
    from transformers import AutoModel, AutoTokenizer
    tok, model = AutoTokenizer.from_pretrained(path), AutoModel.from_pretrained(path).eval()

    def embed(text):
        with torch.no_grad():
            b = tok([text], padding=True, truncation=True, return_tensors="pt")
            h = model(**b).last_hidden_state
            m = b["attention_mask"].unsqueeze(-1).float()
            return ((h * m).sum(1) / m.sum(1))[0].tolist()
    return embed


rows = [json.loads(l) for l in open(sys.argv[1], encoding="utf-8") if l.strip()]
train = [r for r in rows if r["split"] == "train"]
groups = {}
for r in train:
    groups.setdefault(r["response"], []).append(r["question"])
pairs = [(q[0], q[1]) for q in groups.values() if len(q) == 2]
embedders = {"built-in hashed fallback": hashed_embedding}
if len(sys.argv) > 2:
    embedders["all-MiniLM-L6-v2"] = minilm(sys.argv[2])
print("%d paraphrase pairs, %d questions" % (len(pairs), len(train)))
out = {}
for name, emb in embedders.items():
    vec = {r["question"]: emb(r["question"]) for r in train}
    pos = [_cos(vec[a], vec[b]) for a, b in pairs]
    neg = []
    for r in train:
        others = [_cos(vec[r["question"]], vec[o["question"]]) for o in train if o["response"] != r["response"]]
        neg.append(max(others))
    print("\n%s" % name)
    print("  threshold | paraphrase hits | wrong hits")
    out[name] = []
    for t in (0.60, 0.70, 0.75, 0.80, 0.85, 0.90, 0.95):
        ph = sum(p >= t for p in pos) / len(pos)
        wh = sum(n >= t for n in neg) / len(neg)
        out[name].append({"threshold": t, "paraphrase_hits": round(ph, 3), "wrong_hits": round(wh, 3)})
        print("     %.2f    |     %5.1f %%     |  %5.1f %%" % (t, 100 * ph, 100 * wh))
json.dump(out, open("cache_threshold_eval.json", "w"), indent=1)
