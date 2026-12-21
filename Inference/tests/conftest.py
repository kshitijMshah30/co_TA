"""Shared fixtures: temp catalogs launching the stdlib mock server, settings and managers.

Self-contained on purpose (other test modules use these fixtures but import nothing from here).
"""

from __future__ import annotations

import os
import random
import subprocess
from pathlib import Path
from typing import Any, Callable

import pytest
import yaml

from co_ta_inference.catalog import load_catalog
from co_ta_inference.config import Settings
from co_ta_inference.manager import ModelManager

MOCK_LAUNCHER = ["{python}", "-m", "co_ta_inference.mock_server"]
PORT_BLOCK = 20
_next_port = random.randrange(31000, 39000, PORT_BLOCK)


def _port_block() -> tuple[int, int]:
    """A small, per-call port range so parallel managers never compete."""
    global _next_port
    lo = _next_port
    _next_port += PORT_BLOCK
    return (lo, lo + PORT_BLOCK - 1)


@pytest.fixture(autouse=True)
def _clean_mock_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """Mock-server knobs must come only from the test that sets them."""
    for key in ("MOCK_STARTUP_DELAY_S", "MOCK_FAIL_STARTUP", "MOCK_TOKEN_DELAY_S"):
        monkeypatch.delenv(key, raising=False)


@pytest.fixture
def mock_launcher() -> list[str]:
    return list(MOCK_LAUNCHER)


@pytest.fixture
def write_catalog(tmp_path: Path) -> Callable[..., Path]:
    """write_catalog(models, defaults=None, filename="models.yaml") -> Path of a models.yaml.

    Defaults launch the mock server with a 10 s startup timeout; `defaults` overrides them.
    """

    def _write(models: dict[str, Any], defaults: dict[str, Any] | None = None,
               filename: str = "models.yaml") -> Path:
        merged = {"launcher": list(MOCK_LAUNCHER), "args": ["--max-model-len", "8192"],
                  "startup_timeout_s": 10, "env": {}}
        merged.update(defaults or {})
        path = tmp_path / filename
        path.write_text(yaml.safe_dump({"defaults": merged, "models": models}, sort_keys=False))
        return path

    return _write


@pytest.fixture
def make_settings(tmp_path: Path) -> Callable[..., Settings]:
    """make_settings(models_file, **overrides) -> Settings with a tmp log_dir and a small port range."""

    def _make(models_file: Path, **overrides: Any) -> Settings:
        values: dict[str, Any] = {"models_file": Path(models_file), "log_dir": tmp_path / "logs",
                                  "port_range": _port_block(), "backend_host": "127.0.0.1"}
        values.update(overrides)
        return Settings(**values)

    return _make


@pytest.fixture
async def make_manager(write_catalog, make_settings):
    """make_manager(models, defaults=None, **settings_overrides) -> ModelManager (shut down after)."""
    managers: list[ModelManager] = []

    def _make(models: dict[str, Any], defaults: dict[str, Any] | None = None,
              **overrides: Any) -> ModelManager:
        path = write_catalog(models, defaults, filename=f"models_{len(managers)}.yaml")
        settings = make_settings(path, **overrides)
        manager = ModelManager(load_catalog(path, settings.vllm_cmd), settings)
        manager.health_interval_s = 0.05
        manager.stop_grace_s = 5.0
        managers.append(manager)
        return manager

    yield _make
    for manager in managers:
        await manager.shutdown()


def pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def pids_matching(pattern: str) -> list[int]:
    out = subprocess.run(["pgrep", "-f", pattern], capture_output=True, text=True).stdout
    return [int(p) for p in out.split()]


@pytest.fixture
def proc_tools() -> Any:
    """Namespace with pid_alive(pid) and pids_matching(pattern) for orphan checks."""

    class _Tools:
        alive = staticmethod(pid_alive)
        matching = staticmethod(pids_matching)

    return _Tools
