"""Real CLI/HTTP integration tests, using owned mock subprocesses instead of a GPU."""

from __future__ import annotations

import asyncio
import json
import os
import signal
import socket
import subprocess
import sys
import time
import uuid
from contextlib import asynccontextmanager, suppress
from pathlib import Path

import httpx
import pytest
import yaml


INFERENCE_DIR = Path(__file__).resolve().parents[1]
API_KEY = "e2e-api-key"
ADMIN_TOKEN = "e2e-admin-token"


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def _alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


async def _until(predicate, timeout: float = 8.0):
    deadline = time.monotonic() + timeout
    while True:
        result = await predicate()
        if result:
            return result
        assert time.monotonic() < deadline, "gateway condition did not become true in time"
        await asyncio.sleep(0.05)


class Gateway:
    def __init__(self, directory: Path, model_env: dict[str, str] | None = None):
        self.directory = directory
        self.marker = f"gateway-e2e-{uuid.uuid4().hex}"
        self.port = _free_port()
        backend_port = _free_port()
        while backend_port == self.port:
            backend_port = _free_port()
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.log_path = directory / "gateway.log"
        self.model_log_dir = directory / "models"
        self.pids: set[int] = set()
        models = {
            name: {
                "model": f"mock/{self.marker}-{name}",
                "version": "e2e-v1",
                "env": model_env or {},
                "default_params": {
                    "max_tokens": 4,
                    "chat_template_kwargs": {"enable_thinking": False, "retained": "yes"},
                },
            }
            for name in ("alpha", "beta")
        }
        catalog = directory / "models.yaml"
        catalog.write_text(yaml.safe_dump({
            "defaults": {
                "launcher": ["{python}", "-m", "co_ta_inference.mock_server"],
                "startup_timeout_s": 90,
            },
            "models": models,
        }))
        self.env = {
            key: value for key, value in os.environ.items()
            if not key.startswith(("INFERENCE_", "MOCK_"))
        }
        self.env.update({
            "INFERENCE_MODELS_FILE": str(catalog),
            "INFERENCE_DEFAULT_MODEL": "alpha",
            "INFERENCE_API_KEY": API_KEY,
            "INFERENCE_ADMIN_TOKEN": ADMIN_TOKEN,
            "INFERENCE_HOST": "127.0.0.1",
            "INFERENCE_PORT": str(self.port),
            "INFERENCE_BACKEND_HOST": "127.0.0.1",
            "INFERENCE_PORT_RANGE": f"{backend_port}-{min(backend_port + 31, 65535)}",
            "INFERENCE_LOG_DIR": str(self.model_log_dir),
            "INFERENCE_REQUEST_TIMEOUT_S": "90",
            "PYTHONUNBUFFERED": "1",
        })
        self.log_file = self.log_path.open("wb")
        self.proc = subprocess.Popen(
            [sys.executable, "-m", "co_ta_inference"],
            cwd=INFERENCE_DIR,
            env=self.env,
            stdin=subprocess.DEVNULL,
            stdout=self.log_file,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        self.client = httpx.AsyncClient(
            base_url=self.base_url,
            headers={"Authorization": f"Bearer {API_KEY}"},
            trust_env=False,
            timeout=15,
        )

    async def ready(self) -> bool:
        if self.proc.poll() is not None:
            raise AssertionError(f"gateway exited during startup\n{self.tail()}")
        try:
            return (await self.client.get("/health")).status_code == 200
        except httpx.ConnectError:
            return False

    def tail(self) -> str:
        with self.log_path.open("rb") as stream:
            stream.seek(max(0, self.log_path.stat().st_size - 8192))
            return stream.read().decode(errors="replace")

    async def statuses(self) -> dict[str, dict]:
        response = await self.client.get(
            "/admin/models", headers={"Authorization": f"Bearer {ADMIN_TOKEN}"}
        )
        response.raise_for_status()
        statuses = {item["name"]: item for item in response.json()}
        self.pids.update(item["pid"] for item in statuses.values() if item["pid"] is not None)
        return statuses

    async def state(self, name: str, expected: str) -> dict | None:
        status = (await self.statuses())[name]
        return status if status["state"] == expected else None

    async def chat(self, model: str = "alpha", **extra) -> httpx.Response:
        return await self.client.post("/v1/chat/completions", json={
            "model": model,
            "messages": [{"role": "user", "content": "one two three four five six"}],
            **extra,
        })

    def owned_processes(self) -> set[int]:
        """Find only mock processes carrying this test's unique catalog marker."""
        output = subprocess.run(
            ["ps", "-axo", "pid=,command="], capture_output=True, text=True, check=True
        ).stdout
        return {
            int(line.split(None, 1)[0]) for line in output.splitlines()
            if self.marker in line and "co_ta_inference.mock_server" in line
        }

    async def close(self) -> None:
        if self.proc.poll() is None:
            with suppress(httpx.HTTPError):
                await self.statuses()
            self.proc.send_signal(signal.SIGTERM)
            try:
                await asyncio.to_thread(self.proc.wait, 8)
            except subprocess.TimeoutExpired:
                os.killpg(self.proc.pid, signal.SIGKILL)
                await asyncio.to_thread(self.proc.wait, 3)
        # A failing test must not leave a mock behind even if gateway cleanup is broken.
        leftovers = self.owned_processes()
        for pid in leftovers:
            with suppress(ProcessLookupError):
                os.killpg(pid, signal.SIGKILL)
        await self.client.aclose()
        self.log_file.close()


@asynccontextmanager
async def _gateway(tmp_path: Path, model_env: dict[str, str] | None = None):
    gateway = Gateway(tmp_path, model_env)
    try:
        await _until(gateway.ready)
        yield gateway
    finally:
        await gateway.close()


async def test_lazy_load_defaults_auth_and_intelligence_client(tmp_path: Path):
    async with _gateway(tmp_path) as gateway:
        assert (await gateway.statuses())["alpha"]["state"] == "unloaded"
        for path, token in (
            ("/v1/models", ""),
            ("/v1/models", ADMIN_TOKEN),
            ("/admin/models", ""),
            ("/admin/models", API_KEY),
        ):
            response = await gateway.client.get(
                path, headers={"Authorization": f"Bearer {token}" if token else ""}
            )
            assert response.status_code == 401
            assert response.json()["error"]["type"] == "authentication_error"
        assert (await gateway.client.get("/health", headers={"Authorization": ""})).status_code == 200
        assert (await gateway.statuses())["alpha"]["pid"] is None

        replies = await asyncio.gather(*(gateway.chat(max_tokens=8) for _ in range(8)))
        assert all(reply.status_code == 200 for reply in replies)
        status = (await gateway.statuses())["alpha"]
        assert status["state"] == "ready"
        assert status["in_flight"] == 0
        assert gateway.owned_processes() == {status["pid"]}
        with (gateway.model_log_dir / "alpha.log").open("rb") as stream:
            stream.seek(max(0, stream.seek(0, os.SEEK_END) - 8192))
            assert stream.read().count(b"launching 'alpha'") == 1

        response = await gateway.chat(chat_template_kwargs={"client_option": "on"})
        assert response.status_code == 200
        assert response.json()["mock_received"] == {
            "max_tokens": 4,
            "chat_template_kwargs": {
                "enable_thinking": False, "retained": "yes", "client_option": "on",
            },
        }
        assert response.json()["choices"][0]["message"]["content"] == "[mock alpha] one two"
        assert response.headers["x-inference-model"] == "alpha"
        assert response.headers["x-inference-model-version"] == "e2e-v1"

        for requested in (None, "", "default"):
            body = {"messages": [{"role": "user", "content": "hello"}]}
            if requested is not None:
                body["model"] = requested
            response = await gateway.client.post("/v1/chat/completions", json=body)
            assert response.status_code == 200
            assert response.json()["model"] == "alpha"

        listed = (await gateway.client.get("/v1/models")).json()
        assert {item["id"] for item in listed["data"]} == {"alpha", "beta"}
        smoke_env = {
            key: value for key, value in gateway.env.items()
            if key.lower() not in ("http_proxy", "https_proxy", "all_proxy")
        }
        smoke = await asyncio.to_thread(
            subprocess.run,
            [sys.executable, "examples/intelligence_smoke.py", "--base-url", f"{gateway.base_url}/v1",
             "--model", "alpha", "--api-key", API_KEY],
            cwd=INFERENCE_DIR,
            env=smoke_env,
            capture_output=True,
            text=True,
            timeout=15,
        )
        assert smoke.returncode == 0, (smoke.stdout + smoke.stderr)[-8192:]
        assert "Intelligence rag.llm.OpenAICompatibleLLM" in smoke.stdout
        assert "[mock alpha] Manual excerpts:" in smoke.stdout
        assert "Student question: How do I pick R and C" in smoke.stdout


async def test_completed_sse_and_legacy_completion(tmp_path: Path):
    async with _gateway(tmp_path) as gateway:
        async with gateway.client.stream("POST", "/v1/chat/completions", json={
            "model": "alpha", "stream": True, "max_tokens": 20,
            "stream_options": {"include_usage": True},
            "messages": [{"role": "user", "content": "hello streamed world"}],
        }) as response:
            assert response.status_code == 200
            assert response.headers["content-type"].startswith("text/event-stream")
            assert response.headers["x-inference-model"] == "alpha"
            assert response.headers["x-inference-model-version"] == "e2e-v1"
            events = [line[6:] async for line in response.aiter_lines() if line.startswith("data: ")]
        assert events[-1] == "[DONE]"
        chunks = [json.loads(event) for event in events[:-1]]
        assert all(chunk["model"] == "alpha" for chunk in chunks)
        text = "".join(
            choice["delta"].get("content", "") for chunk in chunks for choice in chunk["choices"]
        )
        assert text == "[mock alpha] hello streamed world"
        assert any(choice["finish_reason"] == "stop" for chunk in chunks for choice in chunk["choices"])
        assert chunks[-1]["usage"]["completion_tokens"] == 5
        assert (await gateway.statuses())["alpha"]["in_flight"] == 0
        legacy = await gateway.client.post("/v1/completions", json={"model": "alpha", "prompt": "legacy"})
        assert legacy.status_code == 200
        assert legacy.json()["choices"][0]["text"] == "[mock alpha] legacy"


async def test_busy_stream_disconnect_then_lru_swap(tmp_path: Path):
    async with _gateway(tmp_path, {"MOCK_TOKEN_DELAY_S": "0.03"}) as gateway:
        async with gateway.client.stream("POST", "/v1/chat/completions", json={
            "model": "alpha", "stream": True, "max_tokens": 2000,
            "messages": [{"role": "user", "content": "word " * 2000}],
        }) as stream:
            assert stream.status_code == 200
            lines = stream.aiter_lines()
            assert (await anext(lines)).startswith("data: ")
            status = (await gateway.statuses())["alpha"]
            alpha_pid = status["pid"]
            assert status["in_flight"] == 1
            at_capacity = await gateway.chat("beta")
            assert at_capacity.status_code == 503
            assert at_capacity.headers["retry-after"] == "30"
            assert at_capacity.json()["error"]["type"] == "capacity_error"
            unload = await gateway.client.post(
                "/admin/models/alpha/unload", headers={"Authorization": f"Bearer {ADMIN_TOKEN}"}
            )
            assert unload.status_code == 503
            assert unload.json()["error"]["type"] == "capacity_error"
            assert (await gateway.statuses())["alpha"]["pid"] == alpha_pid

        async def stream_released():
            return (await gateway.statuses())["alpha"]["in_flight"] == 0

        await _until(stream_released)
        swapped = await gateway.chat("beta")
        assert swapped.status_code == 200, swapped.text
        assert swapped.json()["model"] == "beta"
        statuses = await gateway.statuses()
        assert statuses["alpha"]["state"] == "unloaded"
        assert statuses["beta"]["state"] == "ready"
        assert not _alive(alpha_pid)


async def test_backend_crash_recovers_on_next_request(tmp_path: Path):
    async with _gateway(tmp_path) as gateway:
        assert (await gateway.chat()).status_code == 200
        pid = (await gateway.statuses())["alpha"]["pid"]
        os.kill(pid, signal.SIGKILL)
        await _until(lambda: gateway.state("alpha", "failed"))
        recovered = await gateway.chat()
        assert recovered.status_code == 200, recovered.text
        status = (await gateway.statuses())["alpha"]
        assert status["state"] == "ready"
        assert status["pid"] != pid
        assert not _alive(pid)
        assert gateway.owned_processes() == {status["pid"]}


@pytest.mark.parametrize("shutdown_signal", [signal.SIGTERM, signal.SIGINT], ids=["SIGTERM", "SIGINT"])
@pytest.mark.parametrize("phase", ["loading", "streaming"])
async def test_shutdown_during_inference(tmp_path: Path, shutdown_signal: int, phase: str):
    knobs = {"MOCK_STARTUP_DELAY_S": "60"} if phase == "loading" else {"MOCK_TOKEN_DELAY_S": "0.03"}
    async with _gateway(tmp_path, knobs) as gateway:
        request = None
        stream = None
        try:
            if phase == "loading":
                request = asyncio.create_task(gateway.chat())

                async def backend_started():
                    status = (await gateway.statuses())["alpha"]
                    return status if status["pid"] is not None else None

                await _until(backend_started)
            else:
                stream = gateway.client.stream("POST", "/v1/chat/completions", json={
                    "model": "alpha", "stream": True, "max_tokens": 2000,
                    "messages": [{"role": "user", "content": "word " * 2000}],
                })
                response = await stream.__aenter__()
                assert response.status_code == 200
                lines = response.aiter_lines()
                await anext(lines)
                await gateway.statuses()

            owned_pids = set(gateway.pids)
            assert owned_pids
            gateway.proc.send_signal(shutdown_signal)
            try:
                await asyncio.to_thread(gateway.proc.wait, 12)
            except subprocess.TimeoutExpired:
                pytest.fail(f"gateway did not stop within 12s during {phase}\n{gateway.tail()}")
            assert gateway.proc.returncode in (0, -shutdown_signal, 128 + shutdown_signal)
            assert not gateway.owned_processes(), "gateway left an owned model process alive"
            assert all(not _alive(pid) for pid in owned_pids)
        finally:
            if stream is not None:
                await stream.__aexit__(None, None, None)
            if request is not None:
                request.cancel()
                with suppress(asyncio.CancelledError, httpx.HTTPError):
                    await request
