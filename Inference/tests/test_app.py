"""Tests for the FastAPI gateway (co_ta_inference.app) against a fake manager and a fake upstream."""

from __future__ import annotations

import asyncio
import contextlib
import json
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator, Awaitable, Callable

import httpx
import openai
import pytest
from fastapi.testclient import TestClient

from co_ta_inference import __version__
from co_ta_inference.app import create_app
from co_ta_inference.catalog import ModelSpec
from co_ta_inference.config import Settings
from co_ta_inference.manager import (
    CapacityError,
    ModelLoadError,
    ModelNotFound,
    ModelState,
    ModelStatus,
)

MANAGED_BASE = "http://127.0.0.1:20001/v1"
REMOTE_BASE = "http://remote-host:8000/v1"


def make_spec(
    name: str,
    *,
    base_url: str | None = None,
    upstream_model: str | None = None,
    version: str = "v-test",
    default_params: dict[str, Any] | None = None,
    description: str = "",
) -> ModelSpec:
    return ModelSpec(
        name=name,
        model=None if base_url else f"org/{name}",
        version=version,
        launcher=("vllm", "serve"),
        args=(),
        base_url=base_url,
        upstream_model=upstream_model or name,
        default_params=default_params or {},
        startup_timeout_s=30.0,
        env={},
        description=description,
    )


def make_catalog() -> dict[str, ModelSpec]:
    return {
        "co_ta": make_spec(
            "co_ta",
            version="gemma-4-31b-it-qat@2026-11",
            default_params={
                "chat_template_kwargs": {"enable_thinking": False},
                "temperature": 0.2,
                "top_p": 0.9,
            },
            description="Primary tutor model",
        ),
        "remote": make_spec(
            "remote", base_url=REMOTE_BASE, upstream_model="actual-remote-name", version="r1"
        ),
    }


# --------------------------------------------------------------------------- fakes


class FakeManager:
    """Implements the ModelManager interface from SPEC.md without launching anything."""

    def __init__(self, catalog: dict[str, ModelSpec], settings: Settings) -> None:
        self.catalog = catalog
        self.settings = settings
        self._status = {
            name: ModelStatus(
                name=name,
                state=ModelState.UNLOADED if spec.managed else ModelState.READY,
                version=spec.version,
                managed=spec.managed,
                base_url=spec.base_url,
            )
            for name, spec in catalog.items()
        }
        self.errors: dict[str, BaseException] = {}
        self.load_gate: asyncio.Event | None = None
        self.calls: list[tuple[str, str]] = []
        self.started = False
        self.stopped = False

    def resolve_name(self, requested: str | None) -> str:
        if not requested or requested == "default":
            if self.settings.default_model:
                requested = self.settings.default_model
            elif len(self.catalog) == 1:
                return next(iter(self.catalog))
            else:
                raise ModelNotFound("No default model configured.")
        if requested not in self.catalog:
            raise ModelNotFound(f"The model '{requested}' does not exist.")
        return requested

    def spec(self, name: str) -> ModelSpec:
        if name not in self.catalog:
            raise ModelNotFound(f"The model '{name}' does not exist.")
        return self.catalog[name]

    def status(self, name: str) -> ModelStatus:
        self.spec(name)
        return self._status[name]

    def list_status(self) -> list[ModelStatus]:
        return [self._status[n] for n in self.catalog]

    async def start(self) -> None:
        self.started = True

    async def shutdown(self) -> None:
        self.stopped = True

    async def ensure_ready(self, name: str) -> str:
        self.calls.append(("ensure_ready", name))
        spec, st = self.spec(name), self._status[name]
        if name in self.errors:
            raise self.errors[name]
        if not spec.managed:
            return spec.base_url  # type: ignore[return-value]
        if st.state is not ModelState.READY:
            st.state = ModelState.LOADING
            if self.load_gate is not None:
                await self.load_gate.wait()
            st.state, st.base_url, st.loaded_at = ModelState.READY, MANAGED_BASE, 1.0
        return MANAGED_BASE

    async def load(self, name: str) -> ModelStatus:
        self.calls.append(("load", name))
        await self.ensure_ready(name)
        return self.status(name)

    async def unload(self, name: str) -> ModelStatus:
        self.calls.append(("unload", name))
        st = self.status(name)
        if self.spec(name).managed:
            st.state, st.base_url, st.loaded_at = ModelState.UNLOADED, None, None
        return st

    @asynccontextmanager
    async def use(self, name: str) -> AsyncIterator[str]:
        base_url = await self.ensure_ready(name)
        st = self._status[name]
        st.in_flight += 1
        st.last_used = 2.0
        try:
            yield base_url
        finally:
            st.in_flight -= 1


def chat_completion(body: dict[str, Any]) -> dict[str, Any]:
    last = body["messages"][-1]["content"]
    return {
        "id": "chatcmpl-test",
        "object": "chat.completion",
        "created": 0,
        "model": body["model"],
        "choices": [
            {
                "index": 0,
                "message": {"role": "assistant", "content": f"echo: {last}"},
                "finish_reason": "stop",
            }
        ],
        "usage": {"prompt_tokens": 3, "completion_tokens": 2, "total_tokens": 5},
        "received": body,
    }


def sse_chunks(model: str, words: list[str]) -> list[bytes]:
    out = []
    for i, word in enumerate(words):
        delta = {"role": "assistant", "content": word} if i == 0 else {"content": word}
        chunk = {
            "id": "chatcmpl-test",
            "object": "chat.completion.chunk",
            "created": 0,
            "model": model,
            "choices": [{"index": 0, "delta": delta, "finish_reason": None}],
        }
        out.append(f"data: {json.dumps(chunk)}\n\n".encode())
    final = {
        "id": "chatcmpl-test",
        "object": "chat.completion.chunk",
        "created": 0,
        "model": model,
        "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
    }
    out.append(f"data: {json.dumps(final)}\n\n".encode())
    out.append(b"data: [DONE]\n\n")
    return out


Override = Callable[[httpx.Request, dict[str, Any]], Awaitable[httpx.Response]]


class FakeUpstream:
    """httpx.MockTransport handler standing in for vLLM's OpenAI server."""

    def __init__(self, manager: FakeManager) -> None:
        self.manager = manager
        self.requests: list[httpx.Request] = []
        self.bodies: list[dict[str, Any]] = []
        self.words = ["Ohm's", "law", "is", "V=IR."]
        self.chunk_delay_s = 0.0
        self.in_flight_seen: list[int] = []
        self.chunks_sent: list[bytes] = []
        self.override: Override | None = None

    async def __call__(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        self.requests.append(request)
        self.bodies.append(body)
        if self.override is not None:
            return await self.override(request, body)
        if request.url.path.endswith("/chat/completions"):
            if body.get("stream"):
                return httpx.Response(
                    200,
                    headers={"content-type": "text/event-stream"},
                    content=self._stream(body["model"]),
                )
            return httpx.Response(200, json=chat_completion(body))
        if request.url.path.endswith("/completions"):
            return httpx.Response(
                200,
                json={
                    "id": "cmpl-test",
                    "object": "text_completion",
                    "created": 0,
                    "model": body["model"],
                    "choices": [{"index": 0, "text": " world", "finish_reason": "stop"}],
                    "received": body,
                },
            )
        return httpx.Response(404, json={"error": {"message": "no route", "type": "x", "code": None}})

    async def _stream(self, model: str) -> AsyncIterator[bytes]:
        for chunk in sse_chunks(model, self.words):
            self.in_flight_seen.append(self.manager.status("co_ta").in_flight)
            self.chunks_sent.append(chunk)
            yield chunk
            await asyncio.sleep(self.chunk_delay_s)


class Gateway:
    """An app wired to a FakeManager and FakeUpstream."""

    def __init__(self, **settings_kw: Any) -> None:
        settings_kw.setdefault("default_model", "co_ta")
        self.settings = Settings(models_file=Path("unused-models.yaml"), **settings_kw)
        self.manager = FakeManager(make_catalog(), self.settings)
        self.upstream = FakeUpstream(self.manager)
        self.app = create_app(self.settings, self.manager, httpx.MockTransport(self.upstream))
        self.client: httpx.AsyncClient

    @asynccontextmanager
    async def running(self) -> AsyncIterator[httpx.AsyncClient]:
        async with self.app.router.lifespan_context(self.app):
            transport = httpx.ASGITransport(app=self.app)
            async with httpx.AsyncClient(transport=transport, base_url="http://gateway") as client:
                self.client = client
                yield client


@pytest.fixture
async def gw() -> AsyncIterator[Gateway]:
    g = Gateway()
    async with g.running():
        yield g


CHAT = {"messages": [{"role": "user", "content": "What is Ohm's law?"}]}


def assert_error(resp: httpx.Response, status: int, type_: str, code: str | None = None) -> None:
    assert resp.status_code == status, resp.text
    err = resp.json()["error"]
    assert err["type"] == type_
    assert isinstance(err["message"], str) and err["message"]
    if code is not None:
        assert err["code"] == code


# --------------------------------------------------------------------------- health + models


async def test_health_and_lifespan() -> None:
    g = Gateway()
    async with g.running() as client:
        assert g.manager.started and not g.manager.stopped
        resp = await client.get("/health")
    assert g.manager.stopped
    assert resp.status_code == 200
    assert resp.json() == {
        "status": "ok",
        "version": __version__,
        "default_model": "co_ta",
        "models": {"co_ta": "unloaded", "remote": "ready"},
    }


async def test_list_models(gw: Gateway) -> None:
    resp = await gw.client.get("/v1/models")
    assert resp.status_code == 200
    body = resp.json()
    assert body["object"] == "list"
    assert [m["id"] for m in body["data"]] == ["co_ta", "remote"]
    first = body["data"][0]
    assert first == {
        "id": "co_ta",
        "object": "model",
        "created": 0,
        "owned_by": "co_ta-inference",
        "version": "gemma-4-31b-it-qat@2026-11",
        "state": "unloaded",
        "description": "Primary tutor model",
    }


async def test_get_single_model_and_404(gw: Gateway) -> None:
    resp = await gw.client.get("/v1/models/remote")
    assert resp.status_code == 200
    assert resp.json()["id"] == "remote" and resp.json()["version"] == "r1"
    assert_error(await gw.client.get("/v1/models/nope"), 404, "invalid_request_error", "model_not_found")


# --------------------------------------------------------------------------- chat proxy


async def test_chat_non_stream_rewrites_model_and_merges_defaults(gw: Gateway) -> None:
    payload = {
        "model": "remote",
        "messages": [{"role": "user", "content": "hi"}],
        "temperature": 0.7,
        "chat_template_kwargs": {"extra": 1},
    }
    gw.manager.catalog["remote"] = make_spec(
        "remote",
        base_url=REMOTE_BASE,
        upstream_model="actual-remote-name",
        version="r1",
        default_params={"temperature": 0.1, "top_p": 0.9, "chat_template_kwargs": {"enable_thinking": False}},
    )
    resp = await gw.client.post("/v1/chat/completions", json=payload)
    assert resp.status_code == 200, resp.text
    assert resp.headers["x-inference-model"] == "remote"
    assert resp.headers["x-inference-model-version"] == "r1"
    body = resp.json()
    assert body["model"] == "remote"
    assert body["choices"][0]["message"]["content"] == "echo: hi"

    (req,) = gw.upstream.requests
    assert str(req.url) == f"{REMOTE_BASE}/chat/completions"
    sent = gw.upstream.bodies[0]
    assert sent["model"] == "actual-remote-name"
    assert sent["temperature"] == 0.7  # client wins
    assert sent["top_p"] == 0.9  # default filled in
    assert sent["chat_template_kwargs"] == {"enable_thinking": False, "extra": 1}  # deep-merged
    assert "authorization" not in req.headers
    assert gw.manager.status("remote").in_flight == 0


async def test_chat_managed_model_uses_manager_base_url(gw: Gateway) -> None:
    resp = await gw.client.post("/v1/chat/completions", json={"model": "co_ta", **CHAT})
    assert resp.status_code == 200
    assert str(gw.upstream.requests[0].url) == f"{MANAGED_BASE}/chat/completions"
    sent = gw.upstream.bodies[0]
    assert sent["model"] == "co_ta"
    assert sent["chat_template_kwargs"] == {"enable_thinking": False}
    assert sent["temperature"] == 0.2
    assert resp.headers["x-inference-model-version"] == "gemma-4-31b-it-qat@2026-11"
    assert gw.manager.status("co_ta").state is ModelState.READY


async def test_missing_model_uses_default(gw: Gateway) -> None:
    resp = await gw.client.post("/v1/chat/completions", json=CHAT)
    assert resp.status_code == 200
    assert resp.headers["x-inference-model"] == "co_ta"
    assert resp.json()["model"] == "co_ta"
    assert gw.upstream.bodies[0]["model"] == "co_ta"


async def test_unknown_model_404(gw: Gateway) -> None:
    resp = await gw.client.post("/v1/chat/completions", json={"model": "gpt-9", **CHAT})
    assert_error(resp, 404, "invalid_request_error", "model_not_found")
    assert gw.upstream.requests == []


async def test_completions_proxy(gw: Gateway) -> None:
    resp = await gw.client.post(
        "/v1/completions", json={"model": "remote", "prompt": "hello", "max_tokens": 5}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["model"] == "remote"
    assert resp.json()["choices"][0]["text"] == " world"
    assert str(gw.upstream.requests[0].url) == f"{REMOTE_BASE}/completions"
    assert gw.upstream.bodies[0]["model"] == "actual-remote-name"
    assert gw.upstream.bodies[0]["max_tokens"] == 5
    assert resp.headers["x-inference-model"] == "remote"


async def test_upstream_error_status_passthrough(gw: Gateway) -> None:
    async def bad(_: httpx.Request, __: dict[str, Any]) -> httpx.Response:
        err = {"error": {"message": "max_tokens too large", "type": "BadRequestError", "code": 400}}
        return httpx.Response(400, json=err)

    gw.upstream.override = bad
    for stream in (False, True):
        resp = await gw.client.post("/v1/chat/completions", json={**CHAT, "stream": stream})
        assert resp.status_code == 400
        assert resp.json()["error"]["message"] == "max_tokens too large"
        assert resp.headers["x-inference-model"] == "co_ta"
        assert gw.manager.status("co_ta").in_flight == 0


# --------------------------------------------------------------------------- streaming


async def test_chat_stream_relays_chunks_in_order(gw: Gateway) -> None:
    async with gw.client.stream(
        "POST", "/v1/chat/completions", json={"model": "co_ta", "stream": True, **CHAT}
    ) as resp:
        assert resp.status_code == 200
        assert resp.headers["content-type"].startswith("text/event-stream")
        assert resp.headers["x-inference-model"] == "co_ta"
        assert resp.headers["x-inference-model-version"] == "gemma-4-31b-it-qat@2026-11"
        data = b"".join([chunk async for chunk in resp.aiter_bytes()])
    assert data == b"".join(gw.upstream.chunks_sent)
    assert data.endswith(b"data: [DONE]\n\n")
    assert gw.upstream.bodies[0]["stream"] is True
    assert gw.manager.status("co_ta").in_flight == 0


def _http_scope(path: str, body: bytes, spec_version: str) -> dict[str, Any]:
    return {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": spec_version},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "root_path": "",
        "query_string": b"",
        "headers": [
            (b"host", b"gateway"),
            (b"content-type", b"application/json"),
            (b"content-length", str(len(body)).encode()),
        ],
        "client": ("127.0.0.1", 50000),
        "server": ("gateway", 80),
    }


@pytest.mark.parametrize("spec_version", ["2.3", "2.4"])
async def test_stream_holds_in_flight_until_fully_sent(spec_version: str) -> None:
    """Drive the ASGI app directly so we can observe in_flight between body chunks."""
    g = Gateway()
    g.upstream.chunk_delay_s = 0.01
    body = json.dumps({"model": "co_ta", "stream": True, **CHAT}).encode()
    sent: list[dict[str, Any]] = []
    got_request = False

    async def receive() -> dict[str, Any]:
        nonlocal got_request
        if not got_request:
            got_request = True
            return {"type": "http.request", "body": body, "more_body": False}
        await asyncio.Event().wait()  # never disconnects; cancelled when the stream ends
        raise AssertionError("unreachable")

    async def send(message: dict[str, Any]) -> None:
        sent.append({**message, "in_flight": g.manager.status("co_ta").in_flight})

    async with g.app.router.lifespan_context(g.app):
        await asyncio.wait_for(g.app(_http_scope("/v1/chat/completions", body, spec_version), receive, send), 5)
        after = g.manager.status("co_ta").in_flight

    start = sent[0]
    assert start["type"] == "http.response.start" and start["status"] == 200
    body_msgs = [m for m in sent if m["type"] == "http.response.body"]
    streamed = [m for m in body_msgs if m.get("body")]
    assert b"".join(m["body"] for m in streamed) == b"".join(g.upstream.chunks_sent)
    assert len(streamed) == len(g.upstream.chunks_sent)
    assert all(m["in_flight"] == 1 for m in streamed)
    assert g.upstream.in_flight_seen and all(n == 1 for n in g.upstream.in_flight_seen)
    assert after == 0


@pytest.mark.parametrize("spec_version", ["2.3", "2.4"])
async def test_stream_client_disconnect_releases_model(spec_version: str) -> None:
    g = Gateway()
    g.upstream.words = [f"w{i}" for i in range(200)]
    g.upstream.chunk_delay_s = 0.02  # ~4 s if fully streamed
    body = json.dumps({"stream": True, **CHAT}).encode()
    first_chunk = asyncio.Event()
    got_request = False
    chunks = 0

    async def receive() -> dict[str, Any]:
        nonlocal got_request
        if not got_request:
            got_request = True
            return {"type": "http.request", "body": body, "more_body": False}
        await first_chunk.wait()
        return {"type": "http.disconnect"}

    async def send(message: dict[str, Any]) -> None:
        nonlocal chunks
        if message["type"] == "http.response.body" and message.get("body"):
            chunks += 1
            first_chunk.set()
            if spec_version == "2.4" and chunks > 1:
                raise OSError("client went away")

    async with g.app.router.lifespan_context(g.app):
        with contextlib.suppress(Exception):
            await asyncio.wait_for(
                g.app(_http_scope("/v1/chat/completions", body, spec_version), receive, send), 2
            )
        assert g.manager.status("co_ta").in_flight == 0
    assert chunks < 50


# --------------------------------------------------------------------------- errors


async def test_model_load_error_503(gw: Gateway) -> None:
    gw.manager.errors["co_ta"] = ModelLoadError("vllm exited with code 1\n<log tail>")
    resp = await gw.client.post("/v1/chat/completions", json=CHAT)
    assert_error(resp, 503, "model_load_error")
    assert "vllm exited" in resp.json()["error"]["message"]
    assert resp.headers["x-inference-model"] == "co_ta"
    assert resp.headers["x-inference-model-version"] == "gemma-4-31b-it-qat@2026-11"


async def test_capacity_error_503_retry_after(gw: Gateway) -> None:
    gw.manager.errors["co_ta"] = CapacityError("all loaded models are busy")
    for stream in (False, True):
        resp = await gw.client.post("/v1/chat/completions", json={**CHAT, "stream": stream})
        assert_error(resp, 503, "capacity_error")
        assert resp.headers["retry-after"] == "30"
        assert resp.headers["x-inference-model"] == "co_ta"


async def test_upstream_connect_error_502(gw: Gateway) -> None:
    async def refuse(request: httpx.Request, _: dict[str, Any]) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    gw.upstream.override = refuse
    for stream in (False, True):
        resp = await gw.client.post("/v1/chat/completions", json={**CHAT, "stream": stream})
        assert_error(resp, 502, "upstream_error")
        assert resp.headers["x-inference-model-version"] == "gemma-4-31b-it-qat@2026-11"
        assert gw.manager.status("co_ta").in_flight == 0


async def test_upstream_timeout_502(gw: Gateway) -> None:
    async def slow(request: httpx.Request, _: dict[str, Any]) -> httpx.Response:
        raise httpx.ReadTimeout("timed out", request=request)

    gw.upstream.override = slow
    assert_error(await gw.client.post("/v1/chat/completions", json=CHAT), 502, "upstream_error")


@pytest.mark.parametrize(
    "content",
    [b"{not json", b"[1, 2]", b'"text"', json.dumps({"model": "co_ta"}).encode(), b"\xff\xfe",
     b'{"messages": [], "temperature": NaN}',
     b'{"messages": [], "temperature": Infinity}',
     b'{"messages": [], "temperature": 1e999}',
     b'{"messages": [{"role": "user", "content": "\\ud800"}]}'],
)
async def test_bad_request_400(gw: Gateway, content: bytes) -> None:
    resp = await gw.client.post(
        "/v1/chat/completions", content=content, headers={"content-type": "application/json"}
    )
    assert_error(resp, 400, "invalid_request_error")
    assert gw.upstream.requests == []


async def test_completions_requires_prompt(gw: Gateway) -> None:
    assert_error(await gw.client.post("/v1/completions", json={"model": "co_ta"}), 400, "invalid_request_error")


# --------------------------------------------------------------------------- auth


async def test_api_key_auth() -> None:
    g = Gateway(api_key="sk-secret")
    async with g.running() as client:
        assert (await client.get("/health")).status_code == 200
        for headers in ({}, {"Authorization": "Bearer wrong"}, {"Authorization": "sk-secret"}):
            assert_error(await client.get("/v1/models", headers=headers), 401, "authentication_error")
            resp = await client.post("/v1/chat/completions", json=CHAT, headers=headers)
            assert_error(resp, 401, "authentication_error")
        good = {"Authorization": "Bearer sk-secret"}
        assert (await client.get("/v1/models", headers=good)).status_code == 200
        assert (await client.get("/v1/models/co_ta", headers=good)).status_code == 200
        resp = await client.post("/v1/chat/completions", json=CHAT, headers=good)
        assert resp.status_code == 200
        # admin is open when admin_token is unset (dev mode), even if api_key is set
        assert (await client.get("/admin/models")).status_code == 200
    assert len(g.upstream.requests) == 1


async def test_admin_token_auth() -> None:
    g = Gateway(api_key="sk-secret", admin_token="adm-secret")
    async with g.running() as client:
        for headers in ({}, {"Authorization": "Bearer wrong"}, {"Authorization": "Bearer sk-secret"}):
            assert_error(await client.get("/admin/models", headers=headers), 401, "authentication_error")
            resp = await client.post("/admin/models/co_ta/load", headers=headers)
            assert_error(resp, 401, "authentication_error")
        resp = await client.get("/admin/models", headers={"Authorization": "Bearer adm-secret"})
        assert resp.status_code == 200
        assert [m["name"] for m in resp.json()] == ["co_ta", "remote"]
        assert resp.json()[0]["state"] == "unloaded"
    assert ("load", "co_ta") not in g.manager.calls


# --------------------------------------------------------------------------- admin


async def test_admin_load_wait_and_unload(gw: Gateway) -> None:
    resp = await gw.client.post("/admin/models/co_ta/load")
    assert resp.status_code == 200
    assert resp.json()["name"] == "co_ta" and resp.json()["state"] == "ready"
    assert ("load", "co_ta") in gw.manager.calls

    resp = await gw.client.post("/admin/models/co_ta/unload")
    assert resp.status_code == 200
    assert resp.json()["state"] == "unloaded"
    assert ("unload", "co_ta") in gw.manager.calls

    assert_error(await gw.client.post("/admin/models/nope/load"), 404, "invalid_request_error", "model_not_found")
    assert_error(await gw.client.post("/admin/models/nope/unload"), 404, "invalid_request_error")


async def test_admin_load_no_wait_202(gw: Gateway) -> None:
    gw.manager.load_gate = asyncio.Event()
    resp = await gw.client.post("/admin/models/co_ta/load", params={"wait": "false"})
    assert resp.status_code == 202
    assert resp.json()["state"] in ("unloaded", "loading")
    assert gw.manager.status("co_ta").state is not ModelState.READY
    gw.manager.load_gate.set()
    for _ in range(100):
        if gw.manager.status("co_ta").state is ModelState.READY:
            break
        await asyncio.sleep(0.01)
    assert gw.manager.status("co_ta").state is ModelState.READY


async def test_admin_load_failure_503(gw: Gateway) -> None:
    gw.manager.errors["co_ta"] = ModelLoadError("health check timed out")
    assert_error(await gw.client.post("/admin/models/co_ta/load"), 503, "model_load_error")
    # background load failure is logged, not raised
    resp = await gw.client.post("/admin/models/co_ta/load?wait=false")
    assert resp.status_code == 202


# --------------------------------------------------------------------------- CORS


async def test_cors_headers() -> None:
    origin = "http://localhost:5173"
    g = Gateway(cors_origins=(origin,), api_key="sk-secret")
    async with g.running() as client:
        resp = await client.get("/health", headers={"Origin": origin})
        assert resp.headers["access-control-allow-origin"] == origin
        preflight = await client.options(
            "/v1/chat/completions",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "authorization,content-type",
            },
        )
        assert preflight.status_code == 200
        assert preflight.headers["access-control-allow-origin"] == origin
        resp = await client.get("/health", headers={"Origin": "http://evil.example"})
        assert "access-control-allow-origin" not in resp.headers


async def test_no_cors_when_unset(gw: Gateway) -> None:
    resp = await gw.client.get("/health", headers={"Origin": "http://localhost:5173"})
    assert "access-control-allow-origin" not in resp.headers


# --------------------------------------------------------------------------- openai client


def test_openai_client_compat() -> None:
    """Exactly how Intelligence calls us: openai.OpenAI(base_url=...).chat.completions.create."""
    g = Gateway(api_key="sk-secret")
    with TestClient(g.app, base_url="http://gateway") as http:
        client = openai.OpenAI(
            base_url="http://gateway/v1", api_key="sk-secret", http_client=http, max_retries=0
        )
        resp = client.chat.completions.create(
            model="co_ta",
            max_tokens=600,
            messages=[
                {"role": "system", "content": "You are a TA."},
                {"role": "user", "content": "What is Ohm's law?"},
            ],
        )
        assert resp.choices[0].message.content == "echo: What is Ohm's law?"
        assert resp.model == "co_ta"
        assert g.upstream.bodies[-1]["max_tokens"] == 600

        stream = client.chat.completions.create(
            model="co_ta", messages=[{"role": "user", "content": "hi"}], stream=True
        )
        text = " ".join(c.choices[0].delta.content or "" for c in stream if c.choices).split()
        assert text == g.upstream.words

        models = client.models.list()
        assert [m.id for m in models.data] == ["co_ta", "remote"]

        with pytest.raises(openai.NotFoundError):
            client.chat.completions.create(model="nope", messages=[{"role": "user", "content": "x"}])

        bad = openai.OpenAI(base_url="http://gateway/v1", api_key="wrong", http_client=http, max_retries=0)
        with pytest.raises(openai.AuthenticationError):
            bad.chat.completions.create(model="co_ta", messages=[{"role": "user", "content": "x"}])
