"""FastAPI app: OpenAI-compatible front door that proxies to managed vLLM backends."""

from __future__ import annotations

import asyncio
import hmac
import json
import logging
import math
from contextlib import AsyncExitStack, asynccontextmanager
from typing import Any, AsyncIterator

import anyio
import httpx
from fastapi import APIRouter, Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.types import Receive, Scope, Send

from . import __version__
from .catalog import deep_merge, load_catalog
from .config import Settings
from .manager import CapacityError, ModelLoadError, ModelManager, ModelNotFound

log = logging.getLogger("co_ta_inference.app")

OWNED_BY = "co_ta-inference"
CAPACITY_RETRY_AFTER_S = "30"


# --------------------------------------------------------------------------- errors


class APIError(Exception):
    """An error rendered in OpenAI's `{"error": {...}}` shape."""

    def __init__(
        self,
        status_code: int,
        message: str,
        type_: str,
        code: str | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.type = type_
        self.code = code
        self.headers = headers


def error_response(
    status_code: int,
    message: str,
    type_: str,
    code: str | None = None,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    body = {"error": {"message": message, "type": type_, "code": code}}
    return JSONResponse(body, status_code=status_code, headers=headers)


def _exc_message(exc: BaseException) -> str:
    if exc.args and isinstance(exc.args[0], str):
        return exc.args[0]
    return str(exc) or type(exc).__name__


async def _api_error_handler(_: Request, exc: Exception) -> Response:
    assert isinstance(exc, APIError)
    return error_response(exc.status_code, exc.message, exc.type, exc.code, exc.headers)


async def _model_not_found_handler(_: Request, exc: Exception) -> Response:
    return error_response(404, _exc_message(exc), "invalid_request_error", "model_not_found")


async def _model_load_error_handler(request: Request, exc: Exception) -> Response:
    log.warning("model load failed: %s", _exc_message(exc))
    return error_response(503, _exc_message(exc), "model_load_error",
                          headers=getattr(request.state, "inference_headers", None))


async def _capacity_error_handler(request: Request, exc: Exception) -> Response:
    return error_response(
        503, _exc_message(exc), "capacity_error",
        headers={**getattr(request.state, "inference_headers", {}),
                 "Retry-After": CAPACITY_RETRY_AFTER_S}
    )


async def _upstream_error_handler(request: Request, exc: Exception) -> Response:
    log.warning("upstream request failed: %r", exc)
    return error_response(502, f"Upstream model server error: {exc!r}", "upstream_error",
                          headers=getattr(request.state, "inference_headers", None))


async def _http_exception_handler(_: Request, exc: Exception) -> Response:
    assert isinstance(exc, StarletteHTTPException)
    type_ = "invalid_request_error" if exc.status_code < 500 else "server_error"
    return error_response(exc.status_code, str(exc.detail), type_, headers=exc.headers)


async def _validation_error_handler(_: Request, exc: Exception) -> Response:
    assert isinstance(exc, RequestValidationError)
    return error_response(400, f"Invalid request: {exc.errors()}", "invalid_request_error")


async def _unhandled_error_handler(_: Request, exc: Exception) -> Response:
    log.exception("unhandled error", exc_info=exc)
    return error_response(500, "Internal server error", "server_error")


# --------------------------------------------------------------------------- auth


def _check_bearer(request: Request, expected: str | None, code: str) -> None:
    if not expected:
        return
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(
        token.strip().encode(), expected.encode()
    ):
        raise APIError(
            401,
            "Invalid or missing bearer token.",
            "authentication_error",
            code,
            headers={"WWW-Authenticate": "Bearer"},
        )


async def require_api_key(request: Request) -> None:
    _check_bearer(request, request.app.state.settings.api_key, "invalid_api_key")


async def require_admin_token(request: Request) -> None:
    _check_bearer(request, request.app.state.settings.admin_token, "invalid_admin_token")


# --------------------------------------------------------------------------- proxy helpers


def _manager(request: Request) -> ModelManager:
    return request.app.state.manager


def _join(base_url: str, path: str) -> str:
    return base_url.rstrip("/") + path


def _finite_json_float(value: str) -> float:
    number = float(value)
    if not math.isfinite(number):
        raise ValueError("JSON numbers must be finite")
    return number


async def _read_json_object(request: Request, required: str) -> dict[str, Any]:
    try:
        body = json.loads(await request.body(), parse_float=_finite_json_float,
                          parse_constant=_finite_json_float)
        # JSON escape sequences can decode to lone surrogates that cannot be sent as UTF-8.
        json.dumps(body, ensure_ascii=False).encode("utf-8")
    except (ValueError, UnicodeDecodeError) as exc:
        raise APIError(400, f"Request body is not valid JSON: {exc}", "invalid_request_error")
    if not isinstance(body, dict):
        raise APIError(400, "Request body must be a JSON object.", "invalid_request_error")
    if required not in body:
        raise APIError(
            400, f"Missing required parameter: '{required}'.", "invalid_request_error", "missing_required_parameter"
        )
    model = body.get("model")
    if model is not None and not isinstance(model, str):
        raise APIError(400, "'model' must be a string.", "invalid_request_error")
    return body


def _relay_buffered(upstream: httpx.Response, name: str, headers: dict[str, str]) -> Response:
    """Return a fully-read upstream response, rewriting `model` back to the served name."""
    try:
        data = upstream.json()
    except ValueError:
        return Response(
            upstream.content,
            status_code=upstream.status_code,
            media_type=upstream.headers.get("content-type"),
            headers=headers,
        )
    if isinstance(data, dict) and "model" in data:
        data["model"] = name
    return JSONResponse(data, status_code=upstream.status_code, headers=headers)


class _UpstreamStream(StreamingResponse):
    """Relays an upstream SSE body; releases the model lease once the response is done."""

    def __init__(self, upstream: httpx.Response, lease: AsyncExitStack, headers: dict[str, str]):
        self._upstream = upstream
        self._lease = lease
        super().__init__(
            self._relay(),
            status_code=upstream.status_code,
            media_type="text/event-stream",
            headers={**headers, "Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    async def _relay(self) -> AsyncIterator[bytes]:
        try:
            async for chunk in self._upstream.aiter_bytes():
                yield chunk
        except httpx.HTTPError as exc:
            log.warning("upstream stream broke: %r", exc)
            err = {"error": {"message": f"Upstream stream error: {exc!r}", "type": "upstream_error", "code": None}}
            yield f"data: {json.dumps(err)}\n\n".encode()

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            # Runs on normal end, client disconnect and cancellation alike, in the request task.
            with anyio.CancelScope(shield=True):
                await self._lease.aclose()


async def _proxy(request: Request, path: str, required: str) -> Response:
    """Shared proxy for /v1/chat/completions and /v1/completions."""
    body = await _read_json_object(request, required)
    manager = _manager(request)
    name = manager.resolve_name(body.get("model"))
    spec = manager.spec(name)
    headers = {"X-Inference-Model": name, "X-Inference-Model-Version": spec.version}
    request.state.inference_headers = headers
    payload = deep_merge(spec.default_params, body)
    payload["model"] = spec.upstream_model
    client: httpx.AsyncClient = request.app.state.http_client

    async with AsyncExitStack() as stack:
        base_url = await stack.enter_async_context(manager.use(name))
        upstream_request = client.build_request("POST", _join(base_url, path), json=payload)
        if not payload.get("stream"):
            upstream = await client.send(upstream_request)
            return _relay_buffered(upstream, name, headers)

        upstream = await client.send(upstream_request, stream=True)
        stack.push_async_callback(upstream.aclose)
        is_sse = "text/event-stream" in upstream.headers.get("content-type", "")
        if upstream.status_code >= 400 or not is_sse:
            await upstream.aread()
            return _relay_buffered(upstream, name, headers)
        # Hand the open lease (manager.use + upstream response) over to the streaming response.
        lease = stack.pop_all()
    return _UpstreamStream(upstream, lease, headers)


def _model_object(manager: ModelManager, name: str) -> dict[str, Any]:
    spec = manager.spec(name)
    status = manager.status(name)
    return {
        "id": name,
        "object": "model",
        "created": 0,
        "owned_by": OWNED_BY,
        "version": spec.version,
        "state": status.state.value,
        "description": spec.description,
    }


# --------------------------------------------------------------------------- routes

public = APIRouter()
v1 = APIRouter(prefix="/v1", dependencies=[Depends(require_api_key)])
admin = APIRouter(prefix="/admin", dependencies=[Depends(require_admin_token)])


@public.get("/health")
async def health(request: Request) -> dict[str, Any]:
    manager = _manager(request)
    try:
        default_model: str | None = manager.resolve_name(None)
    except ModelNotFound:
        default_model = None
    return {
        "status": "ok",
        "version": __version__,
        "default_model": default_model,
        "models": {s.name: s.state.value for s in manager.list_status()},
    }


@v1.get("/models")
async def list_models(request: Request) -> dict[str, Any]:
    manager = _manager(request)
    return {"object": "list", "data": [_model_object(manager, s.name) for s in manager.list_status()]}


@v1.get("/models/{name:path}")
async def get_model(request: Request, name: str) -> dict[str, Any]:
    return _model_object(_manager(request), name)


@v1.post("/chat/completions")
async def chat_completions(request: Request) -> Response:
    return await _proxy(request, "/chat/completions", "messages")


@v1.post("/completions")
async def completions(request: Request) -> Response:
    return await _proxy(request, "/completions", "prompt")


@admin.get("/models")
async def admin_models(request: Request) -> list[dict[str, Any]]:
    return [s.to_dict() for s in _manager(request).list_status()]


async def _background_load(manager: ModelManager, name: str) -> None:
    try:
        await manager.load(name)
    except Exception as exc:  # noqa: BLE001 - background task: log, never raise
        log.warning("background load of %s failed: %s", name, _exc_message(exc))


@admin.post("/models/{name:path}/load")
async def admin_load(request: Request, name: str, wait: bool = True) -> Response:
    manager = _manager(request)
    name = manager.resolve_name(name)
    if wait:
        return JSONResponse((await manager.load(name)).to_dict())
    task = asyncio.create_task(_background_load(manager, name), name=f"load:{name}")
    tasks: set[asyncio.Task[None]] = request.app.state.background_tasks
    tasks.add(task)
    task.add_done_callback(tasks.discard)
    return JSONResponse(manager.status(name).to_dict(), status_code=202)


@admin.post("/models/{name:path}/unload")
async def admin_unload(request: Request, name: str) -> dict[str, Any]:
    manager = _manager(request)
    return (await manager.unload(manager.resolve_name(name))).to_dict()


# --------------------------------------------------------------------------- factory


def create_app(
    settings: Settings | None = None,
    manager: ModelManager | None = None,
    upstream_transport: httpx.AsyncBaseTransport | None = None,
) -> FastAPI:
    """Build the gateway app. Defaults come from the environment and models.yaml."""
    settings = settings or Settings.from_env()
    if manager is None:
        manager = ModelManager(load_catalog(settings.models_file, settings.vllm_cmd), settings)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.http_client = httpx.AsyncClient(
            timeout=settings.request_timeout_s,
            transport=upstream_transport,
            trust_env=False,  # never route localhost backends through a cluster HTTP proxy
        )
        try:
            await manager.start()
            yield
        finally:
            tasks = list(app.state.background_tasks)
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            await app.state.http_client.aclose()
            await manager.shutdown()

    app = FastAPI(title="co_TA Inference gateway", version=__version__, lifespan=lifespan)
    app.state.settings = settings
    app.state.manager = manager
    app.state.background_tasks = set()

    app.add_exception_handler(APIError, _api_error_handler)
    app.add_exception_handler(ModelNotFound, _model_not_found_handler)
    app.add_exception_handler(ModelLoadError, _model_load_error_handler)
    app.add_exception_handler(CapacityError, _capacity_error_handler)
    app.add_exception_handler(httpx.RequestError, _upstream_error_handler)
    app.add_exception_handler(StarletteHTTPException, _http_exception_handler)
    app.add_exception_handler(RequestValidationError, _validation_error_handler)
    app.add_exception_handler(Exception, _unhandled_error_handler)

    if settings.cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=list(settings.cors_origins),
            allow_methods=["*"],
            allow_headers=["*"],
            expose_headers=["X-Inference-Model", "X-Inference-Model-Version"],
        )

    app.include_router(public)
    app.include_router(v1)
    app.include_router(admin)
    return app
