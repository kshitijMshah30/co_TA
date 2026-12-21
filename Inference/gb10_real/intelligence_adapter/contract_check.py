"""Verify every promise in API_CONTRACT.md against a live pool.

    python contract_check.py http://127.0.0.1:9000 qwen3.5-4b

Prints one PASS/FAIL line per promise and exits non-zero if any fail.
Standard library only.
"""
import http.client, json, sys
from urllib.parse import urlparse

BASE, MODEL = sys.argv[1], sys.argv[2]
U = urlparse(BASE)
results = []


def call(path, body=None, stream=False):
    c = http.client.HTTPConnection(U.hostname, U.port, timeout=300)
    c.request("POST" if body is not None else "GET", path, json.dumps(body) if body is not None else None,
              {"content-type": "application/json"})
    r = c.getresponse()
    return r.status, dict(r.getheaders()), (r if stream else r.read().decode("utf8", "replace"))


def chat(**kw):
    b = {"model": MODEL, "max_tokens": 40, "temperature": 0, "messages": [{"role": "user", "content": "Say hello in five words."}]}
    b.update(kw)
    return call("/v1/chat/completions", b)


def check(name, ok, detail=""):
    results.append(ok)
    print("%-4s %s%s" % ("PASS" if ok else "FAIL", name, (" | " + str(detail)[:110]) if detail else ""))


s, _, _ = call("/health")
check("GET /health returns 200", s == 200, s)
s, _, body = call("/v1/models")
names = [m["id"] for m in json.loads(body)["data"]] if s == 200 else []
check("GET /v1/models lists the model", MODEL in names, names)

s, h, body = chat()
o = json.loads(body) if s == 200 else {}
check("chat completion returns content, finish_reason and usage",
      s == 200 and o["choices"][0]["message"]["content"] and o["choices"][0]["finish_reason"] in ("stop", "length")
      and o["usage"]["completion_tokens"] > 0, s)
check("response carries x-backend header", any(k.lower() == "x-backend" for k in h), {k: v for k, v in h.items() if k.lower() == "x-backend"})

s, _, body = chat(max_tokens=5, messages=[{"role": "user", "content": "Count from one to fifty in words."}])
o = json.loads(body)
check("max_tokens is a hard cap (finish_reason length)", o["usage"]["completion_tokens"] <= 5 and o["choices"][0]["finish_reason"] == "length",
      (o["usage"]["completion_tokens"], o["choices"][0]["finish_reason"]))

s, _, body = chat(max_tokens=60, stop=["three"], messages=[{"role": "user", "content": "Write exactly: one two three four five"}])
txt = json.loads(body)["choices"][0]["message"]["content"]
check("stop sequence ends the reply before the stop text", "three" not in txt and "four" not in txt, repr(txt))

a = json.loads(chat()[2])["choices"][0]["message"]["content"]
b = json.loads(chat()[2])["choices"][0]["message"]["content"]
check("temperature 0 is repeatable", a == b, repr(a))

s, h, r = call(
    "/v1/chat/completions", {"model": MODEL, "max_tokens": 30, "temperature": 0, "stream": True,
                             "stream_options": {"include_usage": True},
                             "messages": [{"role": "user", "content": "Say hello in five words."}]}, stream=True)
lines = [l.decode().strip() for l in r if l.strip()]
chunks = [json.loads(l[5:]) for l in lines if l.startswith("data:") and not l.endswith("[DONE]")]
check("stream is text/event-stream of chat.completion.chunk ending with [DONE]",
      "text/event-stream" in h.get("content-type", h.get("Content-Type", "")) and lines[-1] == "data: [DONE]"
      and all(c["object"] == "chat.completion.chunk" for c in chunks), lines[-1])
check("stream: text arrives in choices[0].delta.content", any(c["choices"] and c["choices"][0]["delta"].get("content") for c in chunks))
check("stream_options.include_usage adds a final usage chunk", any(c.get("usage") for c in chunks))

schema = {"type": "object", "additionalProperties": False, "required": ["colour", "ok"],
          "properties": {"colour": {"type": "string", "enum": ["red", "green"]}, "ok": {"type": "boolean"}}}
s, _, body = chat(max_tokens=60, messages=[{"role": "user", "content": "Pick a colour and say ok."}],
                  response_format={"type": "json_schema", "json_schema": {"name": "t", "schema": schema}})
try:
    j = json.loads(json.loads(body)["choices"][0]["message"]["content"])
    ok = j["colour"] in ("red", "green") and isinstance(j["ok"], bool) and set(j) == {"colour", "ok"}
except Exception as e:
    j, ok = str(e), False
check("response_format json_schema constrains the reply", ok, j)

s, _, body = chat(model="no-such-model")
check("unknown model name returns 404", s == 404, s)
s, _, body = chat(max_tokens=50, messages=[{"role": "user", "content": "word " * 20000}])
check("prompt over the 16,384-token limit returns 400 (not truncated)", s == 400, s)
s, _, body = chat(max_tokens=200, chat_template_kwargs={"enable_thinking": True},
                  messages=[{"role": "user", "content": "What is 17 times 3?"}])
o = json.loads(body) if s == 200 else {}
m = o.get("choices", [{}])[0].get("message", {}) if o else {}
check("per-request thinking can be switched on", s == 200 and ("think" in (m.get("content") or "").lower() or m.get("reasoning") or m.get("reasoning_content")
                                                               or o["usage"]["completion_tokens"] > 30), s)
import base64, struct, zlib


def _png(size=64, rgb=b"\xe0\x20\x20"):
    raw = b"".join(b"\x00" + rgb * size for _ in range(size))
    ch = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)) + ch(b"IDAT", zlib.compress(raw)) + ch(b"IEND", b"")


png = base64.b64encode(_png()).decode()
s, _, body = chat(max_tokens=20, messages=[{"role": "user", "content": [
    {"type": "image_url", "image_url": {"url": "data:image/png;base64," + png}}, {"type": "text", "text": "What colour is this image? One word."}]}])
check("image input is accepted", s == 200, (s, json.loads(body)["choices"][0]["message"]["content"][:40] if s == 200 else body[:80]))

print("\n%d of %d contract checks passed for %s at %s" % (sum(results), len(results), MODEL, BASE))
sys.exit(0 if all(results) else 1)
