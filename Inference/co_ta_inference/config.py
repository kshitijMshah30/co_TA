"""Gateway settings, read from INFERENCE_* environment variables."""

from __future__ import annotations

import math
import os
import shlex
from dataclasses import dataclass
from pathlib import Path
from typing import Mapping

INFERENCE_DIR = Path(__file__).resolve().parent.parent
_PACKAGED_MODELS_FILE = Path(__file__).resolve().parent / "models.yaml"
DEFAULT_MODELS_FILE = (_PACKAGED_MODELS_FILE if _PACKAGED_MODELS_FILE.is_file()
                       else INFERENCE_DIR / "models.yaml")


@dataclass(frozen=True)
class Settings:
    """Runtime configuration for the gateway and its model manager."""

    models_file: Path
    host: str = "0.0.0.0"
    port: int = 8001
    default_model: str | None = None
    preload: tuple[str, ...] = ()
    max_loaded: int = 1
    idle_unload_s: float | None = None
    api_key: str | None = None
    admin_token: str | None = None
    cors_origins: tuple[str, ...] = ()
    vllm_cmd: tuple[str, ...] | None = None
    backend_host: str = "127.0.0.1"
    port_range: tuple[int, int] = (20000, 29999)
    log_dir: Path = Path("logs")
    request_timeout_s: float = 600.0

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> "Settings":
        """Build Settings from `env` (default: os.environ). Raises ValueError on bad values."""
        env = os.environ if env is None else env

        def get(key: str) -> str | None:
            value = env.get(key)
            if value is None:
                return None
            value = value.strip()
            return value or None

        def as_int(key: str, default: int) -> int:
            raw = get(key)
            if raw is None:
                return default
            try:
                return int(raw)
            except ValueError:
                raise ValueError(f"{key} must be an integer, got {raw!r}") from None

        def as_float(key: str, default: float | None) -> float | None:
            raw = get(key)
            if raw is None:
                return default
            try:
                value = float(raw)
            except ValueError:
                raise ValueError(f"{key} must be a number, got {raw!r}") from None
            if not math.isfinite(value):
                raise ValueError(f"{key} must be a finite number, got {raw!r}")
            return value

        def as_list(key: str) -> tuple[str, ...]:
            raw = get(key) or ""
            return tuple(part.strip() for part in raw.split(",") if part.strip())

        max_loaded = as_int("INFERENCE_MAX_LOADED", 1)
        if max_loaded < 1:
            raise ValueError(f"INFERENCE_MAX_LOADED must be >= 1, got {max_loaded}")

        idle = as_float("INFERENCE_IDLE_UNLOAD_S", None)
        if idle is not None and idle <= 0:
            idle = None

        vllm_raw = get("INFERENCE_VLLM_CMD")
        vllm_cmd = tuple(shlex.split(vllm_raw)) if vllm_raw else None

        timeout = as_float("INFERENCE_REQUEST_TIMEOUT_S", 600.0)
        if timeout is None or timeout <= 0:
            raise ValueError(f"INFERENCE_REQUEST_TIMEOUT_S must be > 0, got {timeout}")

        port = as_int("INFERENCE_PORT", 8001)
        if not 1 <= port <= 65535:
            raise ValueError(f"INFERENCE_PORT must be between 1 and 65535, got {port}")

        return cls(
            models_file=Path(get("INFERENCE_MODELS_FILE") or DEFAULT_MODELS_FILE).expanduser(),
            host=get("INFERENCE_HOST") or "0.0.0.0",
            port=port,
            default_model=get("INFERENCE_DEFAULT_MODEL"),
            preload=as_list("INFERENCE_PRELOAD"),
            max_loaded=max_loaded,
            idle_unload_s=idle,
            api_key=get("INFERENCE_API_KEY"),
            admin_token=get("INFERENCE_ADMIN_TOKEN"),
            cors_origins=as_list("INFERENCE_CORS_ORIGINS"),
            vllm_cmd=vllm_cmd or None,
            backend_host=get("INFERENCE_BACKEND_HOST") or "127.0.0.1",
            port_range=_parse_port_range(get("INFERENCE_PORT_RANGE")),
            log_dir=Path(get("INFERENCE_LOG_DIR") or "logs").expanduser(),
            request_timeout_s=timeout,
        )


def _parse_port_range(raw: str | None) -> tuple[int, int]:
    """Parse "LOW-HIGH" (inclusive) into a tuple."""
    if raw is None:
        return (20000, 29999)
    low, sep, high = raw.partition("-")
    try:
        lo, hi = int(low), int(high)
    except ValueError:
        lo = hi = -1
    if not sep or not (1 <= lo <= hi <= 65535):
        raise ValueError(f"INFERENCE_PORT_RANGE must look like '20000-29999', got {raw!r}")
    return (lo, hi)
