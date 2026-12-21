"""ModelManager: launches, health-checks, evicts and unloads model server subprocesses."""

from __future__ import annotations

import asyncio
import dataclasses
import logging
import os
import random
import re
import signal
import socket
import subprocess
import time
from contextlib import asynccontextmanager, suppress
from dataclasses import dataclass
from enum import Enum
from pathlib import Path
from typing import Any, AsyncIterator, NoReturn

import httpx

from .catalog import ModelSpec
from .config import Settings

log = logging.getLogger("co_ta_inference")

LOG_TAIL_LINES = 20


class ModelState(str, Enum):
    UNLOADED = "unloaded"
    LOADING = "loading"
    READY = "ready"
    FAILED = "failed"
    STOPPING = "stopping"


@dataclass
class ModelStatus:
    name: str
    state: ModelState
    version: str
    managed: bool
    base_url: str | None = None
    pid: int | None = None
    port: int | None = None
    loaded_at: float | None = None
    last_used: float | None = None
    in_flight: int = 0
    error: str | None = None
    log_path: str | None = None

    def to_dict(self) -> dict[str, Any]:
        data = dataclasses.asdict(self)
        data["state"] = self.state.value
        return data


class ModelNotFound(KeyError):
    """Unknown model name."""

    def __str__(self) -> str:
        return str(self.args[0]) if self.args else "model not found"


class ModelLoadError(RuntimeError):
    """The model server failed to launch, exited, or never became healthy."""


class CapacityError(RuntimeError):
    """All model slots (max_loaded) are taken by busy or loading models."""


@dataclass(eq=False)
class _Slot:
    """Mutable runtime state of one catalog model."""

    spec: ModelSpec
    log_path: Path | None
    state: ModelState = ModelState.UNLOADED
    proc: asyncio.subprocess.Process | None = None
    port: int | None = None
    base_url: str | None = None
    loaded_at: float | None = None
    last_used: float | None = None
    in_flight: int = 0
    error: str | None = None
    log_offset: int = 0
    load_task: asyncio.Task[None] | None = None
    watch_task: asyncio.Task[None] | None = None


class ModelManager:
    """Owns all model processes. One instance per gateway; use from a single event loop."""

    health_interval_s: float = 1.0   # poll period for GET /health while a model loads
    stop_grace_s: float = 15.0       # SIGTERM -> SIGKILL grace period

    def __init__(self, catalog: dict[str, ModelSpec], settings: Settings):
        self.catalog = catalog
        self.settings = settings
        self._slots: dict[str, _Slot] = {}
        for name, spec in catalog.items():
            log_path = Path(settings.log_dir) / f"{_safe_filename(name)}.log" if spec.managed else None
            self._slots[name] = _Slot(spec=spec, log_path=log_path)
            if not spec.managed:
                self._slots[name].state = ModelState.READY
                self._slots[name].base_url = spec.base_url
        self._capacity_lock = asyncio.Lock()
        self._reaper_task: asyncio.Task[None] | None = None
        self._preload_task: asyncio.Task[None] | None = None
        self._closing = False
        if settings.default_model and settings.default_model not in catalog:
            log.warning("default model %r is not in the catalog", settings.default_model)

    # --- lookup ----------------------------------------------------------------
    def resolve_name(self, requested: str | None) -> str:
        """Map a client's "model" field to a catalog name (see SPEC rules)."""
        if requested is not None and not isinstance(requested, str):
            raise ModelNotFound(f"model must be a string, got {requested!r}")
        if requested is None or requested == "" or requested == "default":
            default = self.settings.default_model
            if default:
                if default not in self.catalog:
                    raise ModelNotFound(f"default model {default!r} is not in the catalog")
                return default
            if len(self.catalog) == 1:
                return next(iter(self.catalog))
            raise ModelNotFound("no model specified and no default model configured; "
                                f"available: {', '.join(self.catalog)}")
        if requested in self.catalog:
            return requested
        raise ModelNotFound(f"model {requested!r} not found; available: {', '.join(self.catalog)}")

    def spec(self, name: str) -> ModelSpec:
        return self._slot(name).spec

    def status(self, name: str) -> ModelStatus:
        slot = self._slot(name)
        proc = slot.proc
        return ModelStatus(
            name=name, state=slot.state, version=slot.spec.version, managed=slot.spec.managed,
            base_url=slot.base_url, pid=proc.pid if proc else None, port=slot.port,
            loaded_at=slot.loaded_at, last_used=slot.last_used, in_flight=slot.in_flight,
            error=slot.error, log_path=str(slot.log_path) if slot.log_path else None,
        )

    def list_status(self) -> list[ModelStatus]:
        return [self.status(name) for name in self.catalog]

    def _slot(self, name: str) -> _Slot:
        try:
            return self._slots[name]
        except (KeyError, TypeError):
            raise ModelNotFound(f"model {name!r} not found; "
                                f"available: {', '.join(self.catalog)}") from None

    # --- lifecycle ---------------------------------------------------------------
    async def start(self) -> None:
        """Start background maintenance; keep the gateway responsive during preloading."""
        self._closing = False
        if self.settings.idle_unload_s and self._reaper_task is None:
            self._reaper_task = asyncio.create_task(self._reap_idle(), name="co_ta-idle-reaper")
        if len(self.settings.preload) > self.settings.max_loaded:
            log.warning("preloading %d models but max_loaded=%d; earlier ones will be evicted",
                        len(self.settings.preload), self.settings.max_loaded)
        if self.settings.preload and self._preload_task is None:
            self._preload_task = asyncio.create_task(self._preload(), name="co_ta-preload")

    async def _preload(self) -> None:
        for name in self.settings.preload:
            try:
                await self.ensure_ready(self.resolve_name(name))
            except Exception as exc:  # noqa: BLE001 - preload failures must not stop the gateway
                log.error("preload of %r failed: %s", name, exc)

    async def shutdown(self) -> None:
        """Stop every managed subprocess (SIGTERM the process group, then SIGKILL)."""
        self._closing = True
        if self._preload_task is not None:
            self._preload_task.cancel()
            await asyncio.gather(self._preload_task, return_exceptions=True)
            self._preload_task = None
        if self._reaper_task is not None:
            self._reaper_task.cancel()
            await asyncio.wait([self._reaper_task])
            self._reaper_task = None
        loads = [s.load_task for s in self._slots.values() if s.load_task and not s.load_task.done()]
        for task in loads:
            task.cancel()
        if loads:
            await asyncio.wait(loads)
        await asyncio.gather(*(self._stop(s) for s in self._slots.values() if s.spec.managed))
        watchers = [s.watch_task for s in self._slots.values()
                    if s.watch_task and not s.watch_task.done()]
        if watchers:
            await asyncio.wait(watchers, timeout=5)

    # --- loading -------------------------------------------------------------------
    async def ensure_ready(self, name: str) -> str:
        """Load the model if needed (sharing any in-progress load); return its upstream base URL."""
        slot = self._slot(name)
        if not slot.spec.managed:
            return slot.spec.base_url  # type: ignore[return-value]
        while True:
            if self._closing:
                raise ModelLoadError("model manager is shutting down")
            if slot.state is ModelState.READY and slot.base_url:
                return slot.base_url
            task = slot.load_task
            if task is None or task.done():
                task = slot.load_task = asyncio.create_task(self._load(slot), name=f"load:{name}")
                task.add_done_callback(_consume_result)
            try:
                await asyncio.shield(task)
            except asyncio.CancelledError:
                current = asyncio.current_task()
                if task.cancelled() and not (current and current.cancelling()):
                    raise ModelLoadError(f"loading model {name!r} was cancelled") from None
                raise

    async def load(self, name: str) -> ModelStatus:
        await self.ensure_ready(name)
        return self.status(name)

    async def unload(self, name: str) -> ModelStatus:
        """Stop an idle managed model; reject unloads while a request holds a lease."""
        slot = self._slot(name)
        if not slot.spec.managed:
            return self.status(name)
        async with self._capacity_lock:
            if slot.in_flight:
                raise CapacityError(f"model {name!r} is in use by {slot.in_flight} request(s)")
            task = slot.load_task
            if task is not None and not task.done():
                task.cancel()
                await asyncio.wait([task])
            await self._stop(slot)
        return self.status(name)

    @asynccontextmanager
    async def use(self, name: str) -> AsyncIterator[str]:
        """Hold the model for one request: yields the upstream base URL; streams must stay inside."""
        slot = self._slot(name)
        slot.in_flight += 1  # counted before loading so a fresh model is not evicted under us
        try:
            base_url = await self.ensure_ready(name)
            slot.last_used = time.time()
            yield base_url
        finally:
            slot.in_flight -= 1
            slot.last_used = time.time()

    async def _load(self, slot: _Slot) -> None:
        async with self._capacity_lock:
            if self._closing:
                raise ModelLoadError("model manager is shutting down")
            if slot.state is ModelState.READY:
                return
            await self._make_room(slot)
            slot.state = ModelState.LOADING
            slot.error = None
        try:
            await self._launch(slot)
        except asyncio.CancelledError:
            await self._stop(slot)
            raise
        except ModelLoadError:
            raise
        except Exception as exc:  # unexpected bug/OS error: never leave a half-started process
            await self._fail(slot, f"unexpected error while loading: {exc!r}")

    async def _make_room(self, slot: _Slot) -> None:
        """Evict LRU idle READY models until a slot is free; CapacityError if none can go."""
        while True:
            active = [s for s in self._slots.values() if s is not slot and s.spec.managed
                      and s.state in (ModelState.LOADING, ModelState.READY, ModelState.STOPPING)]
            if len(active) < self.settings.max_loaded:
                return
            idle = [s for s in active if s.state is ModelState.READY and s.in_flight == 0]
            if not idle:
                busy = ", ".join(f"{s.spec.name} ({s.state.value}, in_flight={s.in_flight})"
                                 for s in active)
                raise CapacityError(
                    f"cannot load {slot.spec.name!r}: all {self.settings.max_loaded} model "
                    f"slot(s) are busy [{busy}]; retry later")
            victim = min(idle, key=lambda s: s.last_used or s.loaded_at or 0.0)
            log.info("evicting idle model %r to make room for %r", victim.spec.name, slot.spec.name)
            await self._stop(victim)

    async def _launch(self, slot: _Slot) -> None:
        spec = slot.spec
        assert slot.log_path is not None
        host = self.settings.backend_host
        port = self._pick_port()
        if port is None:
            lo, hi = self.settings.port_range
            await self._fail(slot, f"no free port in range {lo}-{hi}")
        # Reserve before spawning: another load can run at the subprocess-creation await.
        slot.port = port
        cmd = spec.command(host, port)
        env = {**os.environ, **spec.env}
        slot.log_path.parent.mkdir(parents=True, exist_ok=True)
        with open(slot.log_path, "ab") as logf:
            stamp = time.strftime("%Y-%m-%d %H:%M:%S")
            logf.write(f"\n===== co_ta_inference {stamp}: launching {spec.name!r}: "
                       f"{subprocess.list2cmdline(cmd)}\n".encode())
            logf.flush()
            slot.log_offset = logf.tell()
            try:
                proc = await asyncio.create_subprocess_exec(
                    *cmd, stdin=subprocess.DEVNULL, stdout=logf, stderr=subprocess.STDOUT,
                    env=env, start_new_session=True)
            except OSError as exc:
                await self._fail(slot, f"could not launch {cmd[0]!r}: {exc}")
        slot.proc, slot.port = proc, port
        slot.watch_task = asyncio.create_task(self._watch(slot, proc), name=f"watch:{spec.name}")
        log.info("launched %r (pid %d, port %d); log: %s", spec.name, proc.pid, port, slot.log_path)

        loop = asyncio.get_running_loop()
        deadline = loop.time() + spec.startup_timeout_s
        health_url = f"http://{_url_host(host)}:{port}/health"
        async with httpx.AsyncClient(trust_env=False) as client:
            while True:
                if proc.returncode is not None:
                    await self._fail(slot, f"process exited with code {proc.returncode} "
                                           "during startup")
                remaining = deadline - loop.time()
                if remaining <= 0:
                    await self._fail(slot, "did not become healthy within "
                                           f"{spec.startup_timeout_s:g}s")
                try:
                    resp = await client.get(health_url, timeout=max(0.1, min(5.0, remaining)))
                    if resp.status_code == 200:
                        break
                except httpx.HTTPError:
                    pass
                remaining = deadline - loop.time()
                if remaining > 0:
                    await asyncio.wait([slot.watch_task],
                                       timeout=min(self.health_interval_s, remaining))

        # The process can exit while the health response/client is being closed. Its watcher
        # deliberately leaves LOADING slots to this task, so check once more before READY.
        if proc.returncode is not None:
            await self._fail(slot, f"process exited with code {proc.returncode} during startup")
        now = time.time()
        slot.base_url = f"http://{_url_host(host)}:{port}/v1"
        slot.state, slot.loaded_at, slot.last_used, slot.error = ModelState.READY, now, now, None
        log.info("model %r ready at %s", spec.name, slot.base_url)

    async def _fail(self, slot: _Slot, reason: str) -> NoReturn:
        """Kill the process, mark FAILED with reason + log tail, raise ModelLoadError."""
        await self._stop(slot, final_state=ModelState.FAILED)
        message = f"model {slot.spec.name!r} failed to start: {reason}"
        tail = _log_tail(slot.log_path, slot.log_offset)
        if tail:
            message += f"\n--- last log lines ({slot.log_path}) ---\n{tail}"
        slot.error = message
        log.error("%s", message)
        raise ModelLoadError(message)

    # --- stopping / monitoring -------------------------------------------------------------
    async def _stop(self, slot: _Slot, final_state: ModelState = ModelState.UNLOADED) -> None:
        """Terminate the slot's process group (SIGTERM, grace, SIGKILL) and reset the slot."""
        proc = slot.proc
        if proc is None:
            self._reset(slot, final_state)
            return
        slot.state = ModelState.STOPPING
        try:
            await _terminate(proc, self.stop_grace_s)
        finally:
            log.info("model %r stopped (exit code %s)", slot.spec.name, proc.returncode)
            self._reset(slot, final_state)

    @staticmethod
    def _reset(slot: _Slot, state: ModelState) -> None:
        slot.proc = None
        slot.port = slot.base_url = slot.loaded_at = None
        slot.state = state
        if state is ModelState.UNLOADED:
            slot.error = None

    async def _watch(self, slot: _Slot, proc: asyncio.subprocess.Process) -> None:
        """Mark a READY model FAILED if its process dies on its own."""
        code = await proc.wait()
        _killpg(proc.pid, signal.SIGKILL)  # reap leftover workers in the group
        if slot.proc is not proc or slot.state is not ModelState.READY:
            return
        self._reset(slot, ModelState.FAILED)
        message = f"model {slot.spec.name!r} process exited unexpectedly with code {code}"
        tail = _log_tail(slot.log_path, slot.log_offset)
        if tail:
            message += f"\n--- last log lines ({slot.log_path}) ---\n{tail}"
        slot.error = message
        log.error("%s", message)

    async def _reap_idle(self) -> None:
        idle_s = float(self.settings.idle_unload_s or 0)
        interval = min(max(idle_s / 4, 0.05), 30.0)
        while True:
            await asyncio.sleep(interval)
            now = time.time()
            for slot in list(self._slots.values()):
                if self._is_idle(slot, now, idle_s):
                    try:
                        async with self._capacity_lock:
                            if self._is_idle(slot, time.time(), idle_s):
                                log.info("unloading %r after %.0fs idle", slot.spec.name, idle_s)
                                await self._stop(slot)
                    except Exception:  # noqa: BLE001 - keep the reaper alive
                        log.exception("idle unload of %r failed", slot.spec.name)

    @staticmethod
    def _is_idle(slot: _Slot, now: float, idle_s: float) -> bool:
        last = slot.last_used or slot.loaded_at or now
        return (slot.spec.managed and slot.state is ModelState.READY
                and slot.in_flight == 0 and now - last > idle_s)

    def _pick_port(self) -> int | None:
        """A port in settings.port_range that is bindable now and not used by another slot."""
        lo, hi = self.settings.port_range
        taken = {s.port for s in self._slots.values() if s.port is not None}
        ports = list(range(lo, hi + 1))
        start = random.randrange(len(ports))
        for port in ports[start:] + ports[:start]:
            if port not in taken and _port_free(self.settings.backend_host, port):
                return port
        return None


# --- module helpers -------------------------------------------------------------------------
def _consume_result(task: asyncio.Task[Any]) -> None:
    """Retrieve a load task's exception so asyncio does not warn when nobody awaited it."""
    if not task.cancelled():
        task.exception()


def _safe_filename(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]", "_", name) or "model"


def _url_host(host: str) -> str:
    """Host to connect to for a bind address (wildcards -> loopback, IPv6 bracketed)."""
    if host in ("", "0.0.0.0"):
        return "127.0.0.1"
    if host == "::":
        return "[::1]"
    return f"[{host}]" if ":" in host else host


def _port_free(host: str, port: int) -> bool:
    family = socket.AF_INET6 if ":" in host else socket.AF_INET
    with socket.socket(family, socket.SOCK_STREAM) as sock:
        try:
            sock.bind((host, port))
        except OSError:
            return False
    return True


def _killpg(pgid: int, sig: int) -> None:
    with suppress(ProcessLookupError, PermissionError, OSError):
        os.killpg(pgid, sig)


async def _terminate(proc: asyncio.subprocess.Process, grace_s: float) -> None:
    """SIGTERM the process group, wait up to grace_s, then SIGKILL. Always reaps the leader."""
    try:
        if proc.returncode is None:
            _killpg(proc.pid, signal.SIGTERM)
            try:
                await asyncio.wait_for(proc.wait(), grace_s)
            except TimeoutError:
                log.warning("pid %d ignored SIGTERM for %.0fs; sending SIGKILL", proc.pid, grace_s)
                _killpg(proc.pid, signal.SIGKILL)
                await proc.wait()
    except asyncio.CancelledError:
        _killpg(proc.pid, signal.SIGKILL)
        raise
    finally:
        _killpg(proc.pid, signal.SIGKILL)  # stragglers left in the group


def _log_tail(path: Path | None, offset: int = 0, lines: int = LOG_TAIL_LINES) -> str:
    """Last `lines` lines of the log written since `offset`."""
    if path is None:
        return ""
    try:
        with open(path, "rb") as f:
            size = f.seek(0, os.SEEK_END)
            start = max(offset if offset <= size else 0, size - 64 * 1024)
            f.seek(start)
            data = f.read()
    except OSError:
        return ""
    text = data.decode("utf-8", errors="replace")
    return "\n".join(text.splitlines()[-lines:])
