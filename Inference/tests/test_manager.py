"""manager.py against real mock_server subprocesses (lazy load, sharing, eviction, failures)."""

from __future__ import annotations

import asyncio
import os
import signal
import time
import uuid
from pathlib import Path

import httpx
import pytest

from co_ta_inference.manager import (
    CapacityError, ModelLoadError, ModelManager, ModelNotFound, ModelState, ModelStatus,
)


def _model(**extra) -> dict:
    """A managed catalog entry whose argv carries a unique marker (for pgrep orphan checks)."""
    return {"model": f"mock/test-{uuid.uuid4().hex[:10]}", "version": "v-test", **extra}


async def _wait_for(predicate, timeout: float = 5.0) -> None:
    deadline = time.monotonic() + timeout
    while not predicate():
        if time.monotonic() > deadline:
            raise AssertionError("condition not met in time")
        await asyncio.sleep(0.05)


async def _get(url: str) -> httpx.Response:
    async with httpx.AsyncClient(trust_env=False) as client:
        return await client.get(url, timeout=5)


# --- resolve_name / lookup (no processes) ------------------------------------------------
def test_resolve_name_rules(write_catalog, make_settings):
    from co_ta_inference.catalog import load_catalog

    path = write_catalog({"a": _model(), "b": _model()})
    cat = load_catalog(path)
    mgr = ModelManager(cat, make_settings(path, default_model="b"))
    for alias in (None, "", "default"):
        assert mgr.resolve_name(alias) == "b"
    assert mgr.resolve_name("a") == "a"
    with pytest.raises(ModelNotFound, match="nope"):
        mgr.resolve_name("nope")
    with pytest.raises(ModelNotFound):
        mgr.resolve_name(["not", "a", "string"])  # type: ignore[arg-type]

    no_default = ModelManager(cat, make_settings(path))
    with pytest.raises(ModelNotFound, match="no default"):
        no_default.resolve_name(None)
    bad_default = ModelManager(cat, make_settings(path, default_model="ghost"))
    with pytest.raises(ModelNotFound, match="ghost"):
        bad_default.resolve_name("default")

    single_path = write_catalog({"only": _model()}, filename="single.yaml")
    single = ModelManager(load_catalog(single_path), make_settings(single_path))
    assert single.resolve_name(None) == "only" and single.resolve_name("default") == "only"

    for fn in (mgr.spec, mgr.status):
        with pytest.raises(ModelNotFound):
            fn("nope")
    assert isinstance(ModelNotFound("x"), KeyError) and str(ModelNotFound("msg")) == "msg"
    assert [s.name for s in mgr.list_status()] == ["a", "b"]
    assert all(s.state is ModelState.UNLOADED for s in mgr.list_status())


def test_status_to_dict_is_json_safe():
    st = ModelStatus(name="m", state=ModelState.READY, version="1", managed=True)
    d = st.to_dict()
    assert d["state"] == "ready" and d["name"] == "m" and d["in_flight"] == 0
    assert set(d) >= {"base_url", "pid", "port", "loaded_at", "last_used", "error", "log_path"}


# --- loading ---------------------------------------------------------------------------
async def test_lazy_load_to_ready_with_live_health(make_manager, proc_tools):
    mgr = make_manager({"m": _model()})
    st = mgr.status("m")
    assert st.state is ModelState.UNLOADED and st.pid is None and st.version == "v-test"

    base = await mgr.ensure_ready("m")
    st = mgr.status("m")
    assert st.state is ModelState.READY and st.base_url == base
    lo, hi = mgr.settings.port_range
    assert lo <= st.port <= hi and base == f"http://127.0.0.1:{st.port}/v1"
    assert proc_tools.alive(st.pid) and st.loaded_at and st.error is None
    assert (await _get(base.removesuffix("/v1") + "/health")).status_code == 200
    models = (await _get(f"{base}/models")).json()
    assert [m["id"] for m in models["data"]] == ["m"]  # served under the catalog name
    log_text = Path(st.log_path).read_text()
    assert "launching 'm'" in log_text and "--served-model-name m" in log_text

    assert await mgr.ensure_ready("m") == base  # already READY: no relaunch
    assert mgr.status("m").pid == st.pid
    loaded = await mgr.load("m")
    assert loaded.state is ModelState.READY and loaded.pid == st.pid


async def test_concurrent_ensure_ready_launches_once(make_manager):
    mgr = make_manager({"m": _model()})
    urls = await asyncio.gather(*(mgr.ensure_ready("m") for _ in range(8)))
    assert len(set(urls)) == 1
    log_text = Path(mgr.status("m").log_path).read_text()
    assert log_text.count("launching 'm'") == 1


async def test_concurrent_models_reserve_distinct_ports(make_manager, monkeypatch):
    mgr = make_manager({"a": _model(), "b": _model()}, max_loaded=2)
    original_spawn = asyncio.create_subprocess_exec
    spawning = 0
    both_spawning = asyncio.Event()

    async def spawn_together(*args, **kwargs):
        nonlocal spawning
        spawning += 1
        if spawning == 2:
            both_spawning.set()
        await both_spawning.wait()
        return await original_spawn(*args, **kwargs)

    monkeypatch.setattr("co_ta_inference.manager.random.randrange", lambda size: 0)
    monkeypatch.setattr(asyncio, "create_subprocess_exec", spawn_together)
    urls = await asyncio.gather(mgr.ensure_ready("a"), mgr.ensure_ready("b"))
    assert urls[0] != urls[1]
    for name, base in zip(("a", "b"), urls):
        assert (await _get(f"{base}/models")).json()["data"][0]["id"] == name


async def test_start_returns_while_preload_is_loading(make_manager):
    mgr = make_manager(
        {"slow": _model(env={"MOCK_STARTUP_DELAY_S": "30"})}, preload=("slow",)
    )
    await asyncio.wait_for(mgr.start(), timeout=0.5)
    await _wait_for(lambda: mgr.status("slow").state is ModelState.LOADING)
    assert mgr.status("slow").state is ModelState.LOADING


async def test_admin_unload_rejects_a_leased_model(make_manager):
    mgr = make_manager({"a": _model()})
    async with mgr.use("a") as base:
        with pytest.raises(CapacityError, match="in use"):
            await mgr.unload("a")
        assert (await _get(base.removesuffix("/v1") + "/health")).status_code == 200
    assert (await mgr.unload("a")).state is ModelState.UNLOADED


async def test_use_tracks_in_flight_and_last_used(make_manager):
    mgr = make_manager({"m": _model()})
    async with mgr.use("m") as base:
        assert mgr.status("m").in_flight == 1
        async with mgr.use("m") as base2:
            assert base2 == base and mgr.status("m").in_flight == 2
        before = mgr.status("m").last_used
    st = mgr.status("m")
    assert st.in_flight == 0 and st.last_used >= before
    with pytest.raises(ModelNotFound):
        async with mgr.use("ghost"):
            pass


async def test_lru_eviction_with_max_loaded_1(make_manager, proc_tools):
    mgr = make_manager({"a": _model(), "b": _model()}, max_loaded=1)
    await mgr.ensure_ready("a")
    pid_a = mgr.status("a").pid
    await mgr.ensure_ready("b")
    assert mgr.status("a").state is ModelState.UNLOADED and mgr.status("a").pid is None
    assert not proc_tools.alive(pid_a)
    assert mgr.status("b").state is ModelState.READY


async def test_lru_picks_least_recently_used(make_manager):
    mgr = make_manager({"a": _model(), "b": _model(), "c": _model()}, max_loaded=2)
    await mgr.ensure_ready("a")
    await mgr.ensure_ready("b")
    async with mgr.use("a"):
        pass  # a is now more recently used than b
    await mgr.ensure_ready("c")
    states = {s.name: s.state for s in mgr.list_status()}
    assert states == {"a": ModelState.READY, "b": ModelState.UNLOADED, "c": ModelState.READY}


async def test_capacity_error_when_only_model_is_busy(make_manager):
    mgr = make_manager({"a": _model(), "b": _model()}, max_loaded=1)
    async with mgr.use("a"):
        with pytest.raises(CapacityError, match="busy"):
            await mgr.ensure_ready("b")
        assert mgr.status("a").state is ModelState.READY
        assert mgr.status("b").state is ModelState.UNLOADED
    await mgr.ensure_ready("b")  # once a is idle it can be evicted
    assert mgr.status("a").state is ModelState.UNLOADED


async def test_fail_startup_reports_log_tail_then_retry_succeeds(make_manager, monkeypatch):
    mgr = make_manager({"m": _model()})
    monkeypatch.setenv("MOCK_FAIL_STARTUP", "1")
    with pytest.raises(ModelLoadError) as exc_info:
        await mgr.ensure_ready("m")
    msg = str(exc_info.value)
    assert "exited with code 3" in msg and "MOCK_FAIL_STARTUP" in msg  # log tail included
    st = mgr.status("m")
    assert st.state is ModelState.FAILED and st.error == msg and st.pid is None

    monkeypatch.delenv("MOCK_FAIL_STARTUP")
    await mgr.ensure_ready("m")  # FAILED is not sticky
    st = mgr.status("m")
    assert st.state is ModelState.READY and st.error is None


async def test_concurrent_waiters_share_one_failure(make_manager, monkeypatch):
    mgr = make_manager({"m": _model()})
    monkeypatch.setenv("MOCK_FAIL_STARTUP", "1")
    results = await asyncio.gather(*(mgr.ensure_ready("m") for _ in range(4)),
                                   return_exceptions=True)
    assert all(isinstance(r, ModelLoadError) for r in results)
    assert Path(mgr.status("m").log_path).read_text().count("launching 'm'") == 1


async def test_startup_timeout_kills_process(make_manager, monkeypatch, proc_tools):
    entry = _model(startup_timeout_s=0.5)
    mgr = make_manager({"slow": entry})
    monkeypatch.setenv("MOCK_STARTUP_DELAY_S", "30")
    t0 = time.monotonic()
    with pytest.raises(ModelLoadError, match="did not become healthy within 0.5s"):
        await mgr.ensure_ready("slow")
    assert time.monotonic() - t0 < 5
    assert mgr.status("slow").state is ModelState.FAILED
    assert proc_tools.matching(entry["model"]) == []


async def test_launch_of_missing_executable_fails_cleanly(make_manager):
    mgr = make_manager({"m": _model(launcher=["/nonexistent/vllm-binary", "serve"])})
    with pytest.raises(ModelLoadError, match="could not launch"):
        await mgr.ensure_ready("m")
    assert mgr.status("m").state is ModelState.FAILED


async def test_watcher_marks_killed_process_failed_and_relaunches(make_manager, proc_tools):
    mgr = make_manager({"m": _model()})
    await mgr.ensure_ready("m")
    pid = mgr.status("m").pid
    os.kill(pid, signal.SIGKILL)
    await _wait_for(lambda: mgr.status("m").state is ModelState.FAILED)
    st = mgr.status("m")
    assert "exited unexpectedly with code -9" in st.error and st.pid is None
    assert not proc_tools.alive(pid)

    base = await mgr.ensure_ready("m")
    st = mgr.status("m")
    assert st.state is ModelState.READY and st.pid != pid
    assert (await _get(base.removesuffix("/v1") + "/health")).status_code == 200


async def test_exit_after_successful_health_check_does_not_leave_dead_model_ready(
    make_manager, monkeypatch, proc_tools,
):
    mgr = make_manager({"m": _model()})
    get = httpx.AsyncClient.get
    killed_pid = None

    async def exit_after_health(client, url, **kwargs):
        nonlocal killed_pid
        response = await get(client, url, **kwargs)
        if response.status_code == 200 and killed_pid is None:
            killed_pid = mgr.status("m").pid
            os.kill(killed_pid, signal.SIGKILL)
            await _wait_for(lambda: not proc_tools.alive(killed_pid))
        return response

    monkeypatch.setattr(httpx.AsyncClient, "get", exit_after_health)
    with pytest.raises(ModelLoadError, match="process exited"):
        await mgr.ensure_ready("m")
    assert mgr.status("m").state is ModelState.FAILED

    base = await mgr.ensure_ready("m")
    assert mgr.status("m").pid != killed_pid
    assert (await _get(base.removesuffix("/v1") + "/health")).status_code == 200


async def test_idle_unload(make_manager, proc_tools):
    mgr = make_manager({"m": _model(), "busy": _model()}, idle_unload_s=0.4, max_loaded=2)
    await mgr.start()
    await mgr.ensure_ready("m")
    pid = mgr.status("m").pid
    async with mgr.use("busy"):
        await _wait_for(lambda: mgr.status("m").state is ModelState.UNLOADED)
        assert not proc_tools.alive(pid)
        await asyncio.sleep(0.6)
        assert mgr.status("busy").state is ModelState.READY  # in use: never reaped
    await _wait_for(lambda: mgr.status("busy").state is ModelState.UNLOADED)


async def test_unload_and_unload_during_load(make_manager, monkeypatch, proc_tools):
    mgr = make_manager({"m": _model(), "slow": _model()})
    await mgr.ensure_ready("m")
    pid = mgr.status("m").pid
    st = await mgr.unload("m")
    assert st.state is ModelState.UNLOADED and not proc_tools.alive(pid)
    assert (await mgr.unload("m")).state is ModelState.UNLOADED  # idempotent

    monkeypatch.setenv("MOCK_STARTUP_DELAY_S", "30")
    waiter = asyncio.create_task(mgr.ensure_ready("slow"))
    await _wait_for(lambda: mgr.status("slow").pid is not None)
    slow_pid = mgr.status("slow").pid
    assert mgr.status("slow").state is ModelState.LOADING
    assert (await mgr.unload("slow")).state is ModelState.UNLOADED
    with pytest.raises(ModelLoadError, match="cancelled"):
        await waiter
    assert not proc_tools.alive(slow_pid)


async def test_external_model_ready_without_process(make_manager):
    mgr = make_manager({"ext": {"base_url": "http://somehost:9/v1/", "version": "e1"},
                        "m": _model()}, max_loaded=1)
    st = mgr.status("ext")
    assert st.state is ModelState.READY and not st.managed and st.pid is None
    assert st.base_url == "http://somehost:9/v1" and st.version == "e1"
    assert await mgr.ensure_ready("ext") == "http://somehost:9/v1"
    async with mgr.use("ext") as base:
        assert base == "http://somehost:9/v1" and mgr.status("ext").in_flight == 1
    assert (await mgr.unload("ext")).state is ModelState.READY  # no-op
    await mgr.ensure_ready("m")  # external models do not use the GPU budget
    assert mgr.status("ext").state is ModelState.READY


async def test_start_preloads_and_logs_failures(make_manager):
    mgr = make_manager({"a": _model(), "b": _model()}, preload=("a", "ghost"), max_loaded=2)
    await mgr.start()  # unknown preload name is logged, not raised
    await _wait_for(lambda: mgr.status("a").state is ModelState.READY)
    assert mgr.status("a").state is ModelState.READY
    assert mgr.status("b").state is ModelState.UNLOADED


async def test_shutdown_kills_everything(make_manager, monkeypatch, proc_tools):
    a, b, slow = _model(), _model(), _model()
    mgr = make_manager({"a": a, "b": b, "slow": slow}, max_loaded=3)
    await mgr.ensure_ready("a")
    await mgr.ensure_ready("b")
    pids = [mgr.status(n).pid for n in ("a", "b")]
    monkeypatch.setenv("MOCK_STARTUP_DELAY_S", "30")
    loading = asyncio.create_task(mgr.ensure_ready("slow"))
    await _wait_for(lambda: mgr.status("slow").pid is not None)
    pids.append(mgr.status("slow").pid)

    await mgr.shutdown()
    assert all(not proc_tools.alive(p) for p in pids)
    for entry in (a, b, slow):
        assert proc_tools.matching(entry["model"]) == []
    assert all(s.state is ModelState.UNLOADED for s in mgr.list_status())
    with pytest.raises(ModelLoadError):
        await loading
    with pytest.raises(ModelLoadError, match="shutting down"):
        await mgr.ensure_ready("a")
