"""Exercise the installed wheel away from the source checkout."""

from __future__ import annotations

import os
import subprocess
import sys
import zipfile
from pathlib import Path


def test_installed_wheel_has_a_usable_default_catalog(tmp_path: Path):
    project = Path(__file__).resolve().parents[1]
    dist = tmp_path / "dist"
    subprocess.run(
        [sys.executable, "-m", "hatchling", "build", "-t", "wheel", "-d", str(dist)],
        cwd=project, check=True, capture_output=True, text=True,
    )
    installed = tmp_path / "installed"
    with zipfile.ZipFile(next(dist.glob("*.whl"))) as wheel:
        wheel.extractall(installed)
    env = {**os.environ, "PYTHONPATH": str(installed)}
    result = subprocess.run(
        [sys.executable, "-c", "\n".join([
            "from co_ta_inference.catalog import load_catalog",
            "from co_ta_inference.config import Settings",
            "catalog = load_catalog(Settings.from_env({}).models_file)",
            "assert {'co_ta', 'mock'} <= set(catalog)",
        ])],
        cwd=tmp_path, env=env, capture_output=True, text=True,
    )
    assert result.returncode == 0, result.stdout + result.stderr
