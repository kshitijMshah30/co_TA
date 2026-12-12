"""OpenAI-compatible stand-in for `vllm serve` (stdlib only) for dev on a Mac and for tests.

    python -m co_ta_inference.mock_server MODEL --served-model-name NAME --host H --port P [ignored...]

Env knobs: MOCK_STARTUP_DELAY_S (sleep before listening), MOCK_FAIL_STARTUP=1 (exit 3 at once),
MOCK_TOKEN_DELAY_S (sleep per streamed chunk).
Replies are "[mock NAME] " + the last user message, cut to `max_tokens` words.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import signal
import sys
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Iterator
from urllib.parse import urlsplit

FAIL_EXIT_CODE = 3


def _log(msg: str) -> None:
    print(f"mock_server: {msg}", file=sys.stderr, flush=True)


def _env_float(key: str) -> float:
    try:
        return max(0.0, float(os.environ.get(key, "0") or 0))
    except ValueError:
        return 0.0


def _text_of(content: Any) -> str:
    """Message content as text (string, or a list of OpenAI content parts)."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return " ".join(p.get("text", "") for p in content if isinstance(p, dict))
    return ""


def _limit_words(text: str, max_tokens: Any) -> tuple[str, bool]:
    """Cut `text` to at most `max_tokens` words; returns (text, truncated)."""
    if isinstance(max_tokens, int) and not isinstance(max_tokens, bool) and max_tokens >= 0:
        words = text.split()
        if len(words) > max_tokens:
            return " ".join(words[:max_tokens]), True
    return text, False


class MockHandler(BaseHTTPRequestHandler):
    server_version = "co_ta-mock-vllm/0.1"
    served_name = "mock"
    model_path = "mock"
    token_delay_s = 0.0

    # --- helpers -------------------------------------------------------------
    def log_message(self, fmt: str, *args: Any) -> None:
        _log(f"{self.address_string()} {fmt % args}")

    def _send_json(self, obj: Any, code: int = 200) -> None:
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _error(self, code: int, message: str, type_: str = "invalid_request_error",
               err_code: str | None = None, param: str | None = None) -> None:
        self._send_json({"error": {"message": message, "type": type_, "param": param,
                                   "code": err_code}}, code)

    # --- routes --------------------------------------------------------------
    def do_GET(self) -> None:
        path = urlsplit(self.path).path
        if path == "/health":
            self.send_response(200)
            self.send_header("Content-Length", "0")
            self.end_headers()
        elif path == "/v1/models":
            self._send_json({"object": "list", "data": [{
                "id": self.served_name, "object": "model", "created": 0,
                "owned_by": "mock", "root": self.model_path, "max_model_len": 16384}]})
        elif path == "/version":
            self._send_json({"version": "mock"})
        else:
            self._error(404, f"no route for GET {path}", err_code="not_found")

    def do_POST(self) -> None:
        path = urlsplit(self.path).path
        if path not in ("/v1/chat/completions", "/v1/completions"):
            self._error(404, f"no route for POST {path}", err_code="not_found")
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(length) or b"null")
        except (ValueError, UnicodeDecodeError) as exc:
            self._error(400, f"invalid JSON body: {exc}")
            return
        if not isinstance(body, dict):
            self._error(400, "request body must be a JSON object")
            return
        requested = body.get("model", self.served_name)
        if requested != self.served_name:
            self._error(404, f"The model `{requested}` does not exist.",
                        err_code="model_not_found", param="model")
            return
        chat = path == "/v1/chat/completions"
        if chat:
            messages = body.get("messages")
            if not isinstance(messages, list):
                self._error(400, "'messages' must be a list", param="messages")
                return
            users = [m for m in messages if isinstance(m, dict) and m.get("role") == "user"]
            prompt = _text_of(users[-1].get("content")) if users else ""
            prompt_tokens = sum(len(_text_of(m.get("content")).split())
                                for m in messages if isinstance(m, dict))
        else:
            raw = body.get("prompt", "")
            prompt = raw if isinstance(raw, str) else " ".join(map(str, raw or []))
            prompt_tokens = len(prompt.split())

        max_tokens = body.get("max_tokens", body.get("max_completion_tokens"))
        text, truncated = _limit_words(f"[mock {self.served_name}] {prompt}", max_tokens)
        finish = "length" if truncated else "stop"
        usage = {"prompt_tokens": prompt_tokens, "completion_tokens": len(text.split()),
                 "total_tokens": prompt_tokens + len(text.split())}
        rid = f"{'chatcmpl' if chat else 'cmpl'}-mock-{uuid.uuid4().hex[:12]}"
        if body.get("stream"):
            include_usage = bool((body.get("stream_options") or {}).get("include_usage"))
            self._stream(rid, chat, text, finish, usage if include_usage else None)
            return
        if chat:
            choice = {"index": 0, "message": {"role": "assistant", "content": text},
                      "logprobs": None, "finish_reason": finish}
        else:
            choice = {"index": 0, "text": text, "logprobs": None, "finish_reason": finish}
        self._send_json({
            "id": rid, "object": "chat.completion" if chat else "text_completion",
            "created": int(time.time()), "model": self.served_name,
            "choices": [choice], "usage": usage,
            "mock_received": {"chat_template_kwargs": body.get("chat_template_kwargs"),
                              "max_tokens": body.get("max_tokens")},
        })

    def _stream(self, rid: str, chat: bool, text: str, finish: str,
                usage: dict[str, int] | None) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        created = int(time.time())
        obj = "chat.completion.chunk" if chat else "text_completion"

        def chunk(piece: str | None, finish_reason: str | None = None) -> dict[str, Any]:
            if chat:
                delta: dict[str, Any] = {} if piece is None else {"content": piece}
                if piece == "" and finish_reason is None:
                    delta["role"] = "assistant"
                choice: dict[str, Any] = {"index": 0, "delta": delta, "logprobs": None,
                                          "finish_reason": finish_reason}
            else:
                choice = {"index": 0, "text": piece or "", "logprobs": None,
                          "finish_reason": finish_reason}
            return {"id": rid, "object": obj, "created": created,
                    "model": self.served_name, "choices": [choice]}

        def events() -> Iterator[dict[str, Any]]:
            if chat:
                yield chunk("")
            for word in re.findall(r"\S+\s*", text):
                yield chunk(word)
            yield chunk(None, finish)
            if usage is not None:
                yield {"id": rid, "object": obj, "created": created,
                       "model": self.served_name, "choices": [], "usage": usage}

        try:
            for event in events():
                if self.token_delay_s:
                    time.sleep(self.token_delay_s)
                self.wfile.write(f"data: {json.dumps(event)}\n\n".encode())
                self.wfile.flush()
            self.wfile.write(b"data: [DONE]\n\n")
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            _log("client disconnected mid-stream")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="python -m co_ta_inference.mock_server",
                                     description="Mock OpenAI-compatible vLLM server.")
    parser.add_argument("model", help="model id/path (only reported back)")
    parser.add_argument("--served-model-name", default=None)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    args, ignored = parser.parse_known_args(argv)
    args.ignored = ignored
    args.served_model_name = args.served_model_name or args.model
    return args


def _on_sigterm(signum: int, frame: Any) -> None:
    raise SystemExit(0)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    signal.signal(signal.SIGTERM, _on_sigterm)
    if os.environ.get("MOCK_FAIL_STARTUP", "").strip() not in ("", "0"):
        _log(f"MOCK_FAIL_STARTUP is set; exiting with code {FAIL_EXIT_CODE}")
        return FAIL_EXIT_CODE
    delay = _env_float("MOCK_STARTUP_DELAY_S")
    _log(f"loading {args.model!r} as {args.served_model_name!r} (startup delay {delay}s, "
         f"ignored args: {args.ignored})")
    if delay:
        time.sleep(delay)

    handler = type("BoundMockHandler", (MockHandler,), {
        "served_name": args.served_model_name, "model_path": args.model,
        "token_delay_s": _env_float("MOCK_TOKEN_DELAY_S")})
    server = ThreadingHTTPServer((args.host, args.port), handler)
    server.daemon_threads = True
    _log(f"listening on http://{args.host}:{args.port} (pid {os.getpid()})")
    try:
        server.serve_forever(poll_interval=0.2)
    except (SystemExit, KeyboardInterrupt):
        _log("shutting down")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
