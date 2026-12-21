"""Model catalog: parse and validate models.yaml into ModelSpec objects."""

from __future__ import annotations

import copy
import json
import logging
import math
import shlex
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Mapping

import yaml

log = logging.getLogger("co_ta_inference")

PYTHON_TOKEN = "{python}"
DEFAULT_LAUNCHER: tuple[str, ...] = ("vllm", "serve")
DEFAULT_STARTUP_TIMEOUT_S = 900.0

_DEFAULTS_KEYS = {"launcher", "args", "startup_timeout_s", "env"}
_MODEL_KEYS = {
    "model", "version", "args", "default_params", "launcher", "startup_timeout_s",
    "env", "description", "base_url", "upstream_model",
}


class CatalogError(ValueError):
    """models.yaml is missing or invalid."""


@dataclass(frozen=True)
class ModelSpec:
    """One servable model: managed (gateway launches it) or external (proxied only)."""

    name: str
    model: str | None
    version: str
    launcher: tuple[str, ...]
    args: tuple[str, ...]
    base_url: str | None
    upstream_model: str
    default_params: dict[str, Any] = field(hash=False)
    startup_timeout_s: float
    env: dict[str, str] = field(hash=False)
    description: str = ""

    @property
    def managed(self) -> bool:
        return self.base_url is None

    def command(self, host: str, port: int) -> list[str]:
        """argv that launches this model's server bound to host:port."""
        if not self.managed or self.model is None:
            raise ValueError(f"model {self.name!r} is external and has no launch command")
        launcher = [tok.replace(PYTHON_TOKEN, sys.executable) for tok in self.launcher]
        return [
            *launcher, self.model,
            "--served-model-name", self.name,
            "--host", host, "--port", str(port),
            *self.args,
        ]


def deep_merge(base: Mapping[str, Any], override: Mapping[str, Any]) -> dict[str, Any]:
    """Return a new dict: `override` wins, nested dicts are merged; inputs are not mutated."""
    out: dict[str, Any] = copy.deepcopy(dict(base))
    for key, value in override.items():
        if isinstance(value, Mapping) and isinstance(out.get(key), Mapping):
            out[key] = deep_merge(out[key], value)
        else:
            out[key] = value
    return out


def load_catalog(path: Path, vllm_cmd: tuple[str, ...] | None = None) -> dict[str, ModelSpec]:
    """Load models.yaml. `vllm_cmd` replaces defaults.launcher for models without their own."""
    path = Path(path)
    try:
        raw = yaml.safe_load(path.read_text())
    except FileNotFoundError:
        raise CatalogError(f"models file not found: {path}") from None
    except (OSError, yaml.YAMLError) as exc:
        raise CatalogError(f"cannot read models file {path}: {exc}") from None

    if not isinstance(raw, Mapping):
        raise CatalogError(f"{path}: top level must be a mapping with a 'models' key")
    for key in raw:
        if key not in ("defaults", "models"):
            log.warning("%s: ignoring unknown top-level key %r", path, key)

    defaults = raw.get("defaults")
    if defaults is None:
        defaults = {}
    if not isinstance(defaults, Mapping):
        raise CatalogError(f"{path}: 'defaults' must be a mapping")
    for key in defaults:
        if key not in _DEFAULTS_KEYS:
            log.warning("%s: ignoring unknown key defaults.%s", path, key)

    where = f"{path}: defaults"
    if vllm_cmd:
        default_launcher = tuple(str(tok) for tok in vllm_cmd)
    elif "launcher" in defaults:
        default_launcher = _str_list(defaults["launcher"], f"{where}.launcher", allow_empty=False)
    else:
        default_launcher = DEFAULT_LAUNCHER
    default_args = _str_list(defaults.get("args"), f"{where}.args")
    default_timeout = _timeout(defaults.get("startup_timeout_s"), f"{where}.startup_timeout_s",
                               DEFAULT_STARTUP_TIMEOUT_S)
    default_env = _str_dict(defaults.get("env"), f"{where}.env")

    models = raw.get("models")
    if not isinstance(models, Mapping) or not models:
        raise CatalogError(f"{path}: 'models' must be a non-empty mapping of name -> settings")

    catalog: dict[str, ModelSpec] = {}
    for name, entry in models.items():
        if not isinstance(name, str) or not name.strip() or name != name.strip():
            raise CatalogError(f"{path}: model names must be non-empty strings without "
                               f"surrounding whitespace, got {name!r}")
        _validate_header_value(name, f"{path}: model name {name!r}")
        where = f"{path}: models.{name}"
        if entry is None:
            entry = {}
        if not isinstance(entry, Mapping):
            raise CatalogError(f"{where} must be a mapping")
        for key in entry:
            if key not in _MODEL_KEYS:
                log.warning("%s: ignoring unknown key %r", where, key)
        catalog[name] = _build_spec(name, entry, where, default_launcher, default_args,
                                    default_timeout, default_env)
    return catalog


def _build_spec(name: str, entry: Mapping[str, Any], where: str,
                default_launcher: tuple[str, ...], default_args: tuple[str, ...],
                default_timeout: float, default_env: dict[str, str]) -> ModelSpec:
    model = entry.get("model")
    base_url = entry.get("base_url")
    if model is not None and (not isinstance(model, str) or not model.strip()):
        raise CatalogError(f"{where}.model must be a non-empty string")
    if base_url is not None and (not isinstance(base_url, str) or not base_url.strip()):
        raise CatalogError(f"{where}.base_url must be a non-empty string")
    if model and base_url:
        raise CatalogError(f"{where}: set either 'model' (managed: the gateway launches it) "
                           "or 'base_url' (external: proxied only), not both")
    if not model and not base_url:
        raise CatalogError(f"{where}: needs 'model' (HF id or local path to launch) "
                           "or 'base_url' (external OpenAI-compatible server)")

    version = entry.get("version")
    version = "unknown" if version is None or str(version).strip() == "" else str(version)
    _validate_header_value(version, f"{where}.version")
    description = entry.get("description") or ""
    if not isinstance(description, str):
        raise CatalogError(f"{where}.description must be a string")
    default_params = entry.get("default_params")
    if default_params is None:
        default_params = {}
    if not isinstance(default_params, Mapping):
        raise CatalogError(f"{where}.default_params must be a mapping")
    default_params = copy.deepcopy(dict(default_params))
    try:
        json.dumps(default_params, allow_nan=False, ensure_ascii=False).encode("utf-8")
    except (TypeError, ValueError) as exc:
        raise CatalogError(f"{where}.default_params must contain valid JSON values: {exc}") from None

    if base_url:
        upstream = entry.get("upstream_model") or name
        if not isinstance(upstream, str):
            raise CatalogError(f"{where}.upstream_model must be a string")
        return ModelSpec(
            name=name, model=None, version=version, launcher=(), args=(),
            base_url=base_url.strip().rstrip("/"), upstream_model=upstream,
            default_params=default_params, startup_timeout_s=default_timeout, env={},
            description=description,
        )

    if entry.get("upstream_model") not in (None, name):
        raise CatalogError(f"{where}.upstream_model only applies to external models "
                           "(managed models are served under their catalog name)")
    if "launcher" in entry:
        launcher = _str_list(entry["launcher"], f"{where}.launcher", allow_empty=False)
    else:
        launcher = default_launcher
    return ModelSpec(
        name=name, model=model.strip(), version=version, launcher=launcher,
        args=default_args + _str_list(entry.get("args"), f"{where}.args"),
        base_url=None, upstream_model=name, default_params=default_params,
        startup_timeout_s=_timeout(entry.get("startup_timeout_s"), f"{where}.startup_timeout_s",
                                   default_timeout),
        env={**default_env, **_str_dict(entry.get("env"), f"{where}.env")},
        description=description,
    )


def _validate_header_value(value: str, where: str) -> None:
    try:
        value.encode("latin-1")
    except UnicodeEncodeError:
        raise CatalogError(f"{where} must be Latin-1 encodable for its HTTP header") from None
    if any(ord(char) < 32 or ord(char) == 127 for char in value):
        raise CatalogError(f"{where} must not contain control characters in its HTTP header")


def _str_list(value: Any, where: str, allow_empty: bool = True) -> tuple[str, ...]:
    """A YAML list of scalars (or a shell-style string) -> tuple of str."""
    if value is None:
        items: tuple[str, ...] = ()
    elif isinstance(value, str):
        try:
            items = tuple(shlex.split(value))
        except ValueError as exc:
            raise CatalogError(f"{where}: invalid shell-style arguments: {exc}") from None
    elif isinstance(value, list) and all(
            isinstance(v, (str, int, float)) and not isinstance(v, bool) for v in value):
        items = tuple(str(v) for v in value)
    else:
        raise CatalogError(f"{where} must be a list of strings, got {value!r}")
    if not items and not allow_empty:
        raise CatalogError(f"{where} must not be empty")
    return items


def _str_dict(value: Any, where: str) -> dict[str, str]:
    if value is None:
        return {}
    if not isinstance(value, Mapping):
        raise CatalogError(f"{where} must be a mapping of NAME: value")
    return {str(k): "" if v is None else str(v) for k, v in value.items()}


def _timeout(value: Any, where: str, default: float) -> float:
    if value is None:
        return default
    if (isinstance(value, bool) or not isinstance(value, (int, float))
            or not math.isfinite(value) or value <= 0):
        raise CatalogError(f"{where} must be a finite positive number of seconds, got {value!r}")
    return float(value)
