"""Exercise the Slurm launcher locally with stand-ins for uv, ctr and curl."""

from __future__ import annotations

import json
import os
import shlex
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

import pytest


SCRIPT = Path(__file__).resolve().parents[1] / "deploy" / "serve_gateway.sbatch"


@pytest.fixture
def launch_job(tmp_path):
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    inference = tmp_path / "project" / "co_TA" / "Inference"
    inference.mkdir(parents=True)
    (inference / "deploy").mkdir()
    (inference / "deploy" / "preflight.py").symlink_to(SCRIPT.parent / "preflight.py")
    (inference / "pyproject.toml").touch()
    (inference / ".venv").symlink_to(SCRIPT.parents[1] / ".venv", target_is_directory=True)
    catalog = inference / "models.yaml"
    catalog.write_text(
        "models:\n  co_ta: {base_url: 'http://localhost:20000/v1'}\n"
        "  other: {base_url: 'http://localhost:20001/v1'}\n"
    )
    # Bash's printf %q emits ANSI-C quotes for this valid Unix path. Python's
    # shlex parser accepts POSIX shell quoting, not Bash's ANSI-C syntax.
    benchmarks = tmp_path / "models' and\nbenchmarks"
    benchmarks.mkdir()
    result = tmp_path / "gateway.json"
    terminated = tmp_path / "terminated"
    runtime = tmp_path / "runtime.py"
    runtime.write_text(
        "import json, os, signal, sys, time\n"
        "from pathlib import Path\n"
        "def stop(*_):\n"
        "    Path(os.environ['TERMINATED']).touch()\n"
        "    sys.exit(0)\n"
        "signal.signal(signal.SIGTERM, stop)\n"
        "Path(os.environ['RESULT']).write_text(json.dumps(dict(os.environ)))\n"
        "while True: time.sleep(0.02)\n"
    )
    uv = bin_dir / "uv"
    def uv_script(real_uv=False):
        gateway = [sys.executable, str(runtime)]
        preflight = [sys.executable]
        if real_uv:
            executable = shutil.which("uv")
            if executable is None:
                pytest.skip("uv is not installed")
            prefix = [executable, "run", "--offline", "--no-sync", "--project", str(SCRIPT.parents[1]), "python"]
            gateway = [*prefix, str(runtime)]
            preflight = prefix
        return (
            '#!/bin/sh\nfor argument do\n  case "$argument" in\n'
            f'    */preflight.py) exec {shlex.join(preflight)} "$argument" ;;\n'
            f'  esac\ndone\nexec {shlex.join(gateway)} "$@"\n'
        )

    uv.write_text(uv_script())
    uv.chmod(0o755)
    ctr = benchmarks / "ctr"
    ctr.write_text('#!/bin/sh\nexec "$@"\n')
    ctr.chmod(0o755)
    (bin_dir / "python3").symlink_to(sys.executable)
    curl = bin_dir / "curl"
    curl.write_text(
        f"#!{sys.executable}\n"
        "import json, os, time\nfrom pathlib import Path\n"
        "until = time.monotonic() + 2\n"
        "while not Path(os.environ['RESULT']).exists() and time.monotonic() < until: time.sleep(.01)\n"
        "state = os.environ.get('TEST_MODEL_STATE', 'ready')\n"
        "print(json.dumps({'models': {'co_ta': state, 'other': state}}))\n"
    )
    curl.chmod(0o755)
    date = bin_dir / "date"
    date.write_text(
        f"#!{sys.executable}\n"
        "import os, sys\nfrom pathlib import Path\n"
        "if sys.argv[1] == '+%s':\n"
        "    p = Path(os.environ['TEST_CLOCK'])\n"
        "    value = int(p.read_text()) + 1 if p.exists() else 1\n"
        "    p.write_text(str(value))\n    print(value)\n"
        "else: print('2026-11-11')\n"
    )
    date.chmod(0o755)
    for command in ("mkdir", "cat", "dirname", "sleep", "test"):
        (bin_dir / command).symlink_to(shutil.which(command))
    for command, output in (("hostname", "compute-node"), ("id", "cluster-test-user")):
        stub = bin_dir / command
        stub.write_text(f"#!/bin/sh\necho {output}\n")
        stub.chmod(0o755)
    processes = []

    def launch(*, runtime="host", dotenv="", real_uv=False, expected_error=None,
               missing_command=None, missing_venv=False, spool=False,
               explicit_dir=True, submit_dir="inference", **overrides):
        (inference / ".env").write_text(dotenv)
        uv.write_text(uv_script(real_uv))
        if missing_command:
            (bin_dir / missing_command).unlink()
        if missing_venv:
            (inference / ".venv").unlink()
        env = {
            key: value for key, value in os.environ.items()
            if not key.startswith("INFERENCE_")
            and key not in {"PORT", "CTR", "MB_ROOT", "GATEWAY_RUNTIME", "STARTUP_TIMEOUT_S"}
        }
        env.update(
            PATH=str(bin_dir),
            INFERENCE_DIR=str(inference), MB_ROOT=str(benchmarks),
            GATEWAY_RUNTIME=runtime, RESULT=str(result), TERMINATED=str(terminated),
            UV_CACHE_DIR=str(tmp_path / "uv-cache"),
            INFERENCE_MODELS_FILE=str(catalog),
            INFERENCE_API_KEY="test-api-key", INFERENCE_ADMIN_TOKEN="test-admin-token",
            TEST_CLOCK=str(tmp_path / "clock"),
        )
        env.update(overrides)
        script = SCRIPT
        if spool:
            script = tmp_path / "slurm" / "job123" / "slurm_script"
            script.parent.mkdir(parents=True)
            shutil.copyfile(SCRIPT, script)
            submitted = {
                "inference": inference, "co_TA": inference.parent,
                "project": inference.parents[1], "deploy": inference / "deploy",
            }
            env.update(SLURM_JOB_ID="123", SLURM_SUBMIT_DIR=str(submitted[submit_dir]))
        if not explicit_dir:
            env.pop("INFERENCE_DIR")
        logfile = (tmp_path / "job.log").open("w")
        proc = subprocess.Popen(
            ["/bin/bash", str(script)], env=env, stdout=logfile,
            stderr=subprocess.STDOUT, start_new_session=True,
        )
        logfile.close()
        processes.append(proc)
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            if result.exists() and expected_error is None:
                try:
                    return proc, json.loads(result.read_text()), benchmarks, terminated
                except json.JSONDecodeError:
                    pass
            if proc.poll() is not None:
                if expected_error is not None:
                    output = (tmp_path / "job.log").read_text()
                    assert proc.returncode != 0, output
                    assert expected_error in output
                    return proc, {}, benchmarks, terminated
                pytest.fail((tmp_path / "job.log").read_text())
            time.sleep(0.01)
        pytest.fail("deployment launcher did not start its gateway")

    yield launch
    for proc in processes:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait(timeout=3)


@pytest.mark.parametrize("source", ["environment", "dotenv"])
def test_deploy_honors_inference_port(launch_job, source):
    overrides = {"INFERENCE_PORT": "8123"} if source == "environment" else {}
    dotenv = "INFERENCE_PORT=8123\n" if source == "dotenv" else ""
    _, env, _, _ = launch_job(dotenv=dotenv, **overrides)
    assert env["INFERENCE_PORT"] == "8123"


def test_deploy_exported_settings_override_dotenv(launch_job):
    _, env, _, _ = launch_job(
        dotenv="INFERENCE_DEFAULT_MODEL=co_ta\nINFERENCE_PRELOAD=co_ta\n",
        INFERENCE_DEFAULT_MODEL="other", INFERENCE_PRELOAD="other",
    )
    assert env["INFERENCE_DEFAULT_MODEL"] == "other"
    assert env["INFERENCE_PRELOAD"] == "other"


@pytest.mark.parametrize("runtime", ["host", "container"])
def test_deploy_command_roundtrips_paths_through_shlex(launch_job, runtime):
    _, env, benchmarks, _ = launch_job(runtime=runtime)
    command = shlex.split(env["INFERENCE_VLLM_CMD"])
    if runtime == "host":
        assert command == [str(benchmarks / "ctr"), "vllm", "serve"]
    else:
        assert command == [str(benchmarks / ".venv" / "bin" / "vllm"), "serve"]


@pytest.mark.parametrize("runtime", ["host", "container"])
@pytest.mark.parametrize("real_uv", [False, True])
@pytest.mark.parametrize("stop_signal", [signal.SIGTERM, signal.SIGINT])
def test_deploy_forwards_termination_and_waits_for_gateway(launch_job, runtime, real_uv, stop_signal):
    proc, _, _, terminated = launch_job(runtime=runtime, real_uv=real_uv)
    proc.send_signal(stop_signal)
    assert proc.wait(timeout=3) == 143
    assert terminated.exists()


@pytest.mark.parametrize("api,admin", [("", ""), ("key", ""), ("", "key"), (" ", " ")])
def test_deploy_requires_both_keys_for_public_binding(launch_job, api, admin):
    launch_job(INFERENCE_API_KEY=api, INFERENCE_ADMIN_TOKEN=admin,
               expected_error="both INFERENCE_API_KEY and INFERENCE_ADMIN_TOKEN")


@pytest.mark.parametrize("host", ["localhost", "127.0.0.1", "127.0.1.2", "::1"])
def test_deploy_allows_open_loopback_binding(launch_job, host):
    _, env, _, _ = launch_job(INFERENCE_HOST=host, INFERENCE_API_KEY="", INFERENCE_ADMIN_TOKEN="")
    assert env["INFERENCE_HOST"] == host


@pytest.mark.parametrize("command", ["uv", "python3", "curl"])
def test_deploy_rejects_missing_required_tool(launch_job, command):
    launch_job(missing_command=command, expected_error=f"required command not found: {command}")


def test_deploy_rejects_missing_environment(launch_job):
    launch_job(missing_venv=True, expected_error="uv sync --frozen")


@pytest.mark.parametrize("setting", ["INFERENCE_DEFAULT_MODEL", "INFERENCE_PRELOAD"])
def test_deploy_rejects_unknown_configured_model(launch_job, setting):
    launch_job(**{setting: "absent"}, expected_error="model 'absent' is not in the catalog")


def test_deploy_rejects_unusable_log_directory(launch_job, tmp_path):
    file = tmp_path / "file"
    file.touch()
    launch_job(INFERENCE_LOG_DIR=str(file / "logs"), expected_error="cannot create log directory")


@pytest.mark.parametrize("state,error", [("failed", "preload failed"), ("loading", "startup timed out")])
def test_deploy_fails_and_stops_gateway_when_preload_cannot_start(launch_job, state, error):
    _, _, _, terminated = launch_job(TEST_MODEL_STATE=state, STARTUP_TIMEOUT_S="0", expected_error=error)
    assert terminated.exists()


def test_deploy_loopback_instructions_tunnel_to_compute_node(launch_job, tmp_path):
    launch_job(INFERENCE_HOST="127.0.0.1", INFERENCE_API_KEY="", INFERENCE_ADMIN_TOKEN="")
    deadline = time.monotonic() + 3
    while time.monotonic() < deadline:
        output = (tmp_path / "job.log").read_text()
        if "LLM_BASE_URL=" in output:
            break
        time.sleep(.01)
    assert "ssh -J rowdy -N -L 8001:127.0.0.1:8001 cluster-test-user@compute-node" in output
    assert "LLM_BASE_URL=http://127.0.0.1:8001/v1" in output


@pytest.mark.parametrize("submit_dir", ["inference", "co_TA", "project", "deploy"])
def test_deploy_slurm_spool_locates_submitted_project(launch_job, tmp_path, submit_dir):
    _, env, _, _ = launch_job(spool=True, explicit_dir=False, submit_dir=submit_dir)
    project = tmp_path / "project" / "co_TA" / "Inference"
    assert Path(env["INFERENCE_LOG_DIR"]) == project / "logs" / "123"


def test_deploy_slurm_spool_honors_explicit_project_for_helper(launch_job):
    _, env, _, _ = launch_job(spool=True)
    assert env["INFERENCE_MODELS_FILE"].endswith("/project/co_TA/Inference/models.yaml")
