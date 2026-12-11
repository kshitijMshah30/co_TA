"""Plain-PyTorch (HF Transformers) OpenAI-compatible baseline server for the GB10.

Differences from serve_hf.py:
  * weights are loaded on CPU and cloned into anonymous RAM before the move to
    the GPU. On the rowdy GB10 nodes a direct mmap-backed safetensors -> cuda
    copy deadlocks (see SETUP_NOTES); this avoids that path.
  * streams one SSE chunk per generated token so the shared loadgen client's
    token counts are comparable with vLLM / TRT-LLM.
  * thinking is disabled in the chat template (same as the vLLM launch).
"""
import argparse, json, queue, threading, time, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import torch
from transformers import AutoModelForCausalLM, AutoTokenizer
from transformers.generation.streamers import BaseStreamer

ap = argparse.ArgumentParser()
ap.add_argument("--model", required=True)
ap.add_argument("--served-model-name", default="qwen3.5-9b")
ap.add_argument("--host", default="127.0.0.1")
ap.add_argument("--port", type=int, default=8000)
args = ap.parse_args()

t0 = time.time()
tok = AutoTokenizer.from_pretrained(args.model, local_files_only=True)
model = AutoModelForCausalLM.from_pretrained(args.model, dtype=torch.bfloat16,
                                             local_files_only=True)
print(f"[serve_hf2] cpu load {time.time()-t0:.1f}s", flush=True)
with torch.no_grad():
    for p in model.parameters():          # un-mmap before touching the GPU
        p.data = p.data.clone()
    for _, b in model.named_buffers():
        b.data = b.data.clone()
model = model.to("cuda").eval()
print(f"[serve_hf2] on cuda after {time.time()-t0:.1f}s, "
      f"{torch.cuda.memory_allocated()/1e9:.1f} GB. READY.", flush=True)

# HF generate is not safe to call concurrently on one model, so requests
# serialize. That is the point of this baseline: no batching.
_gen_lock = threading.Lock()
SPECIAL = set(tok.all_special_ids)


class TokenStreamer(BaseStreamer):
    def __init__(self):
        self.q = queue.Queue()
        self.first = True

    def put(self, value):
        if self.first:                    # generate() echoes the prompt first
            self.first = False
            return
        for t in value.flatten().tolist():
            self.q.put(t)

    def end(self):
        self.q.put(None)


def build(messages):
    try:
        return tok.apply_chat_template(messages, tokenize=False,
                                       add_generation_prompt=True, enable_thinking=False)
    except Exception:
        return tok.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, obj, code=200):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        if self.path.rstrip("/") == "/v1/models":
            self._json({"object": "list", "data": [
                {"id": args.served_model_name, "object": "model", "owned_by": "local"}]})
        elif self.path.rstrip("/") == "/health":
            self._json({"status": "ok"})
        else:
            self._json({"error": "not found"}, 404)

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or "{}")
        for m in req.get("messages", []):          # text-only baseline: keep the text parts
            if isinstance(m.get("content"), list):
                m["content"] = "\n".join(p.get("text", "") for p in m["content"] if p.get("type") == "text")
        max_new = int(req.get("max_tokens") or req.get("max_completion_tokens") or 128)
        temp = float(req.get("temperature", 0.3))
        inputs = tok(build(req.get("messages", [])), return_tensors="pt").to("cuda")
        n_in = inputs["input_ids"].shape[1]
        cid, created = "chatcmpl-" + uuid.uuid4().hex[:24], int(time.time())
        st = TokenStreamer()
        kw = dict(**inputs, max_new_tokens=max_new, do_sample=temp > 0,
                  pad_token_id=tok.eos_token_id, streamer=st)
        if temp > 0:
            kw["temperature"] = temp

        def run():
            try:
                with _gen_lock, torch.no_grad():
                    model.generate(**kw)
            except Exception as e:
                print("[serve_hf2] generate error", repr(e), flush=True)
                st.q.put(None)

        th = threading.Thread(target=run)
        th.start()
        stream = bool(req.get("stream"))
        if stream:
            self.send_response(200)
            self.send_header("content-type", "text/event-stream")
            self.end_headers()

        def emit(delta, finish=None, usage=None):
            ch = {"id": cid, "object": "chat.completion.chunk", "created": created,
                  "model": args.served_model_name,
                  "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}
            if usage:
                ch["choices"], ch["usage"] = [], usage
            self.wfile.write(f"data: {json.dumps(ch)}\n\n".encode())
            self.wfile.flush()

        ids, sent, n_out = [], "", 0
        if stream:
            emit({"role": "assistant"})
        while True:
            t = st.q.get()
            if t is None:
                break
            n_out += 1
            if t in SPECIAL:
                continue
            ids.append(t)
            text = tok.decode(ids, skip_special_tokens=True)
            if text.endswith("�"):   # incomplete multi-byte char, wait
                continue
            piece, sent = text[len(sent):], text
            if stream and piece:
                emit({"content": piece})
        th.join()
        usage = {"prompt_tokens": n_in, "completion_tokens": n_out,
                 "total_tokens": n_in + n_out}
        if stream:
            emit({}, "stop")
            emit({}, usage=usage)
            self.wfile.write(b"data: [DONE]\n\n")
            self.wfile.flush()
        else:
            self._json({"id": cid, "object": "chat.completion", "created": created,
                        "model": args.served_model_name,
                        "choices": [{"index": 0, "finish_reason": "stop",
                                     "message": {"role": "assistant", "content": sent}}],
                        "usage": usage})


srv = ThreadingHTTPServer((args.host, args.port), H)
print(f"[serve_hf2] listening on http://{args.host}:{args.port}", flush=True)
srv.serve_forever()
