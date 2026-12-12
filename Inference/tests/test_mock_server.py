"""mock_server.py: the stdlib OpenAI-compatible stand-in for `vllm serve`."""

from __future__ import annotations

import json
import os
import signal
import socket
import subprocess
import sys
import time

import httpx
import pytest

NAME = "mock-co_ta"


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def _spawn(port: int, env: dict[str, str] | None = None) -> subprocess.Popen:
    cmd = [sys.executable, "-m", "co_ta_inference.mock_server", "some/hf-model",
           "--served-model-name", NAME, "--host", "127.0.0.1", "--port", str(port),
           "--max-model-len", "16384", "--enable-prefix-caching", "--gpu-memory-utilization", "0.9"]
    return subprocess.Popen(cmd, env={**os.environ, **(env or {})},
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT)


def _wait_healthy(base: str, proc: subprocess.Popen, timeout: float = 10.0) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        assert proc.poll() is None, proc.stdout.read().decode()
        try:
            if httpx.get(f"{base}/health", timeout=1).status_code == 200:
                return
        except httpx.HTTPError:
            time.sleep(0.05)
    raise AssertionError("mock server never became healthy")


@pytest.fixture(scope="module")
def server():
    port = _free_port()
    proc = _spawn(port, {"MOCK_TOKEN_DELAY_S": "0"})
    base = f"http://127.0.0.1:{port}"
    try:
        _wait_healthy(base, proc)
        yield base
    finally:
        proc.terminate()
        proc.wait(timeout=10)
        proc.stdout.close()


def _chat(base: str, **body):
    body.setdefault("model", NAME)
    body.setdefault("messages", [{"role": "user", "content": "hello there world"}])
    return httpx.post(f"{base}/v1/chat/completions", json=body, timeout=10)


def _sse(text: str) -> list:
    events = [line[len("data: "):] for line in text.split("\n\n") if line.startswith("data: ")]
    assert events[-1] == "[DONE]"
    return [json.loads(e) for e in events[:-1]]


def test_health_and_models(server):
    r = httpx.get(f"{server}/health")
    assert r.status_code == 200 and r.content == b""
    models = httpx.get(f"{server}/v1/models").json()
    assert models["object"] == "list"
    assert [m["id"] for m in models["data"]] == [NAME]
    assert httpx.get(f"{server}/nope").status_code == 404


def test_chat_non_stream(server):
    r = _chat(server, messages=[{"role": "system", "content": "be nice"},
                                {"role": "user", "content": "first"},
                                {"role": "assistant", "content": "ok"},
                                {"role": "user", "content": "what is ohms law"}],
              chat_template_kwargs={"enable_thinking": False}, max_tokens=600)
    assert r.status_code == 200
    data = r.json()
    assert data["object"] == "chat.completion" and data["model"] == NAME
    choice = data["choices"][0]
    assert choice["message"] == {"role": "assistant", "content": f"[mock {NAME}] what is ohms law"}
    assert choice["finish_reason"] == "stop"
    assert data["usage"]["completion_tokens"] == 6  # "[mock", "NAME]" + 4 words
    assert data["usage"]["total_tokens"] == data["usage"]["prompt_tokens"] + 6
    assert data["mock_received"] == {"chat_template_kwargs": {"enable_thinking": False},
                                     "max_tokens": 600}


def test_chat_content_parts_and_max_tokens(server):
    r = _chat(server, messages=[{"role": "user", "content": [
        {"type": "text", "text": "one two"}, {"type": "text", "text": "three four five"}]}],
        max_tokens=4)
    choice = r.json()["choices"][0]
    assert choice["message"]["content"] == f"[mock {NAME}] one two"
    assert len(choice["message"]["content"].split()) == 4
    assert choice["finish_reason"] == "length"
    assert r.json()["mock_received"] == {"chat_template_kwargs": None, "max_tokens": 4}


def test_wrong_model_is_openai_404(server):
    r = _chat(server, model="other")
    assert r.status_code == 404
    err = r.json()["error"]
    assert "other" in err["message"] and err["code"] == "model_not_found"
    assert err["type"] == "invalid_request_error"


def test_bad_requests(server):
    r = httpx.post(f"{server}/v1/chat/completions", content=b"{nope",
                   headers={"Content-Type": "application/json"})
    assert r.status_code == 400 and "error" in r.json()
    assert _chat(server, messages="hi").status_code == 400


def test_chat_stream_with_usage(server):
    r = _chat(server, stream=True, stream_options={"include_usage": True})
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/event-stream")
    chunks = _sse(r.text)
    assert all(c["object"] == "chat.completion.chunk" and c["model"] == NAME for c in chunks)
    assert chunks[0]["choices"][0]["delta"]["role"] == "assistant"
    text = "".join(c["choices"][0]["delta"].get("content", "") for c in chunks if c["choices"])
    assert text == f"[mock {NAME}] hello there world"
    content_chunks = [c for c in chunks if c["choices"] and c["choices"][0]["delta"].get("content")]
    assert len(content_chunks) == 5  # one per word
    assert chunks[-2]["choices"][0]["finish_reason"] == "stop"
    assert chunks[-1]["choices"] == [] and chunks[-1]["usage"]["completion_tokens"] == 5


def test_chat_stream_without_usage(server):
    chunks = _sse(_chat(server, stream=True).text)
    assert chunks[-1]["choices"][0]["finish_reason"] == "stop"
    assert all("usage" not in c for c in chunks)


def test_completions_endpoint(server):
    r = httpx.post(f"{server}/v1/completions", json={"model": NAME, "prompt": "a b c"})
    data = r.json()
    assert data["object"] == "text_completion"
    assert data["choices"][0]["text"] == f"[mock {NAME}] a b c"
    chunks = _sse(httpx.post(f"{server}/v1/completions",
                             json={"model": NAME, "prompt": "x", "stream": True}).text)
    assert "".join(c["choices"][0]["text"] for c in chunks) == f"[mock {NAME}] x"


def test_openai_client_against_mock(server):
    openai = pytest.importorskip("openai")
    client = openai.OpenAI(base_url=f"{server}/v1", api_key="unused")
    resp = client.chat.completions.create(model=NAME, max_tokens=600, messages=[
        {"role": "system", "content": "sys"}, {"role": "user", "content": "explain KCL"}])
    assert resp.choices[0].message.content == f"[mock {NAME}] explain KCL"
    stream = client.chat.completions.create(model=NAME, stream=True,
                                            messages=[{"role": "user", "content": "a b"}])
    assert "".join(c.choices[0].delta.content or "" for c in stream if c.choices) == \
        f"[mock {NAME}] a b"


def test_token_delay_slows_stream():
    port = _free_port()
    proc = _spawn(port, {"MOCK_TOKEN_DELAY_S": "0.05"})
    base = f"http://127.0.0.1:{port}"
    try:
        _wait_healthy(base, proc)
        start = time.monotonic()
        _sse(_chat(base, stream=True).text)  # 7 chunks before [DONE]
        assert time.monotonic() - start >= 0.3
    finally:
        proc.terminate()
        proc.wait(timeout=10)
        proc.stdout.close()


def test_sigterm_exits_cleanly():
    port = _free_port()
    proc = _spawn(port)
    try:
        _wait_healthy(f"http://127.0.0.1:{port}", proc)
        proc.send_signal(signal.SIGTERM)
        assert proc.wait(timeout=10) == 0
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        proc.stdout.close()


def test_sigterm_during_startup_delay():
    proc = _spawn(_free_port(), {"MOCK_STARTUP_DELAY_S": "30"})
    time.sleep(0.5)
    proc.send_signal(signal.SIGTERM)
    assert proc.wait(timeout=5) == 0
    proc.stdout.close()


def test_fail_startup_exits_3():
    proc = _spawn(_free_port(), {"MOCK_FAIL_STARTUP": "1"})
    out, _ = proc.communicate(timeout=10)
    assert proc.returncode == 3
    assert b"MOCK_FAIL_STARTUP" in out


def test_startup_delay_postpones_listening():
    port = _free_port()
    proc = _spawn(port, {"MOCK_STARTUP_DELAY_S": "1.0"})
    try:
        time.sleep(0.4)
        with pytest.raises(httpx.ConnectError):
            httpx.get(f"http://127.0.0.1:{port}/health", timeout=1)
        _wait_healthy(f"http://127.0.0.1:{port}", proc)
    finally:
        proc.terminate()
        proc.wait(timeout=10)
        proc.stdout.close()
