"""Checks on the real models.yaml shipped with the gateway (not a fixture)."""

from __future__ import annotations

import sys

import pytest

from co_ta_inference.catalog import load_catalog
from co_ta_inference.config import DEFAULT_MODELS_FILE

MIN_CONTEXT = 8192  # API_CONTRACT.md section 2: at least an 8k context window


@pytest.fixture(scope="module")
def catalog():
    return load_catalog(DEFAULT_MODELS_FILE)


def _flag_value(args: tuple[str, ...], flag: str) -> str | None:
    """Last value given for `flag` (vLLM's argparse keeps the last one), in either `--f v` or `--f=v` form."""
    value = None
    for i, arg in enumerate(args):
        if arg == flag and i + 1 < len(args):
            value = args[i + 1]
        elif arg.startswith(flag + "="):
            value = arg.split("=", 1)[1]
    return value


def test_parses_with_required_entries(catalog):
    assert {"co_ta", "mock"} <= set(catalog)


def test_every_model_has_a_version(catalog):
    for name, spec in catalog.items():
        assert spec.version and spec.version != "unknown", name


def test_managed_models_have_at_least_8k_context(catalog):
    managed = [spec for spec in catalog.values() if spec.managed]
    assert managed
    for spec in managed:
        value = _flag_value(spec.args, "--max-model-len")
        assert value is not None, f"{spec.name}: no --max-model-len"
        assert int(value) >= MIN_CONTEXT, f"{spec.name}: --max-model-len {value}"


def test_mock_uses_python_launcher(catalog):
    mock = catalog["mock"]
    assert mock.managed
    assert mock.launcher == ("{python}", "-m", "co_ta_inference.mock_server")
    assert mock.command("127.0.0.1", 20000)[0] == sys.executable


def test_mock_keeps_its_launcher_when_vllm_cmd_is_set():
    cat = load_catalog(DEFAULT_MODELS_FILE, vllm_cmd=("/opt/ctr", "vllm", "serve"))
    assert cat["mock"].launcher[0] == "{python}"
    assert cat["co_ta"].launcher == ("/opt/ctr", "vllm", "serve")


def test_co_ta_disables_thinking(catalog):
    co_ta = catalog["co_ta"]
    assert co_ta.model == "google/gemma-4-31B-it-qat-w4a16-ct"
    assert co_ta.default_params["chat_template_kwargs"]["enable_thinking"] is False


def test_co_ta_keeps_prefix_caching_on(catalog):
    assert "--no-enable-prefix-caching" not in catalog["co_ta"].args


def test_gpu_memory_utilization_within_gb10_limit(catalog):
    for spec in catalog.values():
        value = _flag_value(spec.args, "--gpu-memory-utilization")
        if value is not None:
            assert float(value) <= 0.85, f"{spec.name}: GB10 workaround D wants <= 0.85"
