"""Configuration errors should fail clearly before starting the server."""

from __future__ import annotations

import os
import subprocess
import sys

import pytest

from co_ta_inference.__main__ import _parser


@pytest.mark.parametrize("value", ["-1", "0", "65536"])
def test_cli_rejects_invalid_bind_ports(value):
    with pytest.raises(SystemExit) as error:
        _parser().parse_args(["--port", value])
    assert error.value.code == 2


def test_cli_reports_invalid_environment_without_traceback():
    env = {key: value for key, value in os.environ.items() if not key.startswith("INFERENCE_")}
    env["INFERENCE_REQUEST_TIMEOUT_S"] = "nan"
    result = subprocess.run(
        [sys.executable, "-m", "co_ta_inference"], env=env,
        capture_output=True, text=True, timeout=10,
    )
    assert result.returncode == 2
    assert "INFERENCE_REQUEST_TIMEOUT_S" in result.stderr
    assert "Traceback" not in result.stderr
