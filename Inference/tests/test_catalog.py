"""catalog.py: models.yaml parsing, validation, launch commands and deep_merge."""

from __future__ import annotations

import sys

import pytest
import yaml

from co_ta_inference.catalog import CatalogError, deep_merge, load_catalog
from co_ta_inference.config import Settings


def _write(tmp_path, data) -> object:
    path = tmp_path / "models.yaml"
    path.write_text(data if isinstance(data, str) else yaml.safe_dump(data, sort_keys=False))
    return path


FULL = {
    "defaults": {"launcher": ["vllm", "serve"], "args": ["--max-model-len", 16384],
                 "startup_timeout_s": 900, "env": {"HF_HOME": "/hf", "A": "1"}},
    "models": {
        "co_ta": {
            "model": "google/gemma-4-31B-it-qat-w4a16-ct", "version": 1.5,
            "args": ["--gpu-memory-utilization", "0.85"],
            "default_params": {"chat_template_kwargs": {"enable_thinking": False}},
            "env": {"A": "2"}, "startup_timeout_s": 1200, "description": "main tutor",
        },
        "tiny": {"model": "Qwen/Qwen3-0.6B", "launcher": ["{python}", "-m", "mod"]},
        "remote": {"base_url": "http://somehost:8000/v1/", "upstream_model": "actual-name",
                   "version": "r1"},
        "remote2": {"base_url": "http://other:9000/v1"},
    },
}


def test_load_full_catalog(tmp_path):
    cat = load_catalog(_write(tmp_path, FULL))
    assert list(cat) == ["co_ta", "tiny", "remote", "remote2"]

    co = cat["co_ta"]
    assert co.managed and co.base_url is None
    assert co.version == "1.5" and co.description == "main tutor"
    assert co.launcher == ("vllm", "serve")
    assert co.args == ("--max-model-len", "16384", "--gpu-memory-utilization", "0.85")
    assert co.env == {"HF_HOME": "/hf", "A": "2"}
    assert co.startup_timeout_s == 1200.0
    assert co.upstream_model == "co_ta"
    assert co.default_params == {"chat_template_kwargs": {"enable_thinking": False}}

    tiny = cat["tiny"]
    assert tiny.version == "unknown" and tiny.startup_timeout_s == 900.0
    assert tiny.args == ("--max-model-len", "16384")

    remote = cat["remote"]
    assert not remote.managed and remote.model is None
    assert remote.base_url == "http://somehost:8000/v1"  # trailing slash stripped
    assert remote.upstream_model == "actual-name" and remote.version == "r1"
    assert cat["remote2"].upstream_model == "remote2"


def test_command_layout_and_python_substitution(tmp_path):
    cat = load_catalog(_write(tmp_path, FULL))
    assert cat["co_ta"].command("127.0.0.1", 20001) == [
        "vllm", "serve", "google/gemma-4-31B-it-qat-w4a16-ct",
        "--served-model-name", "co_ta", "--host", "127.0.0.1", "--port", "20001",
        "--max-model-len", "16384", "--gpu-memory-utilization", "0.85",
    ]
    cmd = cat["tiny"].command("0.0.0.0", 5)
    assert cmd[:3] == [sys.executable, "-m", "mod"]
    assert "{python}" not in " ".join(cmd)
    with pytest.raises(ValueError):
        cat["remote"].command("127.0.0.1", 1)


def test_vllm_cmd_overrides_default_launcher_only(tmp_path):
    cat = load_catalog(_write(tmp_path, FULL), vllm_cmd=("/opt/ctr", "vllm", "serve"))
    assert cat["co_ta"].launcher == ("/opt/ctr", "vllm", "serve")
    assert cat["tiny"].launcher == ("{python}", "-m", "mod")  # own launcher wins
    assert cat["remote"].launcher == ()


def test_vllm_cmd_from_settings_env(tmp_path):
    settings = Settings.from_env({"INFERENCE_VLLM_CMD": "/p/ctr vllm serve",
                                  "INFERENCE_MODELS_FILE": str(_write(tmp_path, FULL))})
    cat = load_catalog(settings.models_file, settings.vllm_cmd)
    assert cat["co_ta"].command("h", 1)[:4] == ["/p/ctr", "vllm", "serve",
                                                "google/gemma-4-31B-it-qat-w4a16-ct"]


def test_defaults_section_optional(tmp_path):
    cat = load_catalog(_write(tmp_path, {"models": {"m": {"model": "x"}}}))
    assert cat["m"].launcher == ("vllm", "serve") and cat["m"].args == ()
    assert cat["m"].startup_timeout_s == 900.0 and cat["m"].env == {}


@pytest.mark.parametrize("data, match", [
    ({"models": {"m": {}}}, "needs 'model'"),
    ({"models": {"m": None}}, "needs 'model'"),
    ({"models": {"m": {"version": "1"}}}, "needs 'model'"),
    ({"models": {"m": {"model": "x", "base_url": "http://h/v1"}}}, "not both"),
    ({"models": {"": {"model": "x"}}}, "non-empty"),
    ({"models": {" m ": {"model": "x"}}}, "whitespace"),
    ({"models": {"m": {"model": ""}}}, "model must be a non-empty string"),
    ({"models": {}}, "non-empty mapping"),
    ({"models": ["a", "b"]}, "non-empty mapping"),
    ({"defaults": {}}, "non-empty mapping"),
    (["just", "a", "list"], "top level"),
    ({"models": {"m": "x"}}, "must be a mapping"),
    ({"models": {"m": {"model": "x", "args": {"a": 1}}}}, "args must be a list"),
    ({"models": {"m": {"model": "x", "startup_timeout_s": 0}}}, "positive number"),
    ({"models": {"m": {"model": "x", "startup_timeout_s": "soon"}}}, "positive number"),
    ({"models": {"m": {"model": "x", "default_params": [1]}}}, "default_params"),
    ({"models": {"m": {"model": "x", "env": ["A=1"]}}}, "env must be a mapping"),
    ({"models": {"m": {"model": "x", "launcher": []}}}, "launcher must not be empty"),
    ({"models": {"m": {"model": "x", "upstream_model": "y"}}}, "only applies to external"),
    ({"defaults": {"launcher": 5}, "models": {"m": {"model": "x"}}}, "launcher must be a list"),
])
def test_validation_errors(tmp_path, data, match):
    with pytest.raises(CatalogError, match=match):
        load_catalog(_write(tmp_path, data))


def test_missing_and_malformed_files(tmp_path):
    with pytest.raises(CatalogError, match="not found"):
        load_catalog(tmp_path / "nope.yaml")
    with pytest.raises(CatalogError, match="cannot read"):
        load_catalog(_write(tmp_path, "models: {a: [unclosed\n"))


def test_catalog_error_is_value_error():
    assert issubclass(CatalogError, ValueError)


@pytest.mark.parametrize("value", ["release—1", "release\nforged", "release\x00bad", "release\x7fbad"])
@pytest.mark.parametrize("field", ["name", "version"])
def test_catalog_rejects_metadata_that_cannot_be_an_http_header(tmp_path, field, value):
    name = value if field == "name" else "m"
    entry = {"model": "example/model", "version": value if field == "version" else "v1"}
    with pytest.raises(CatalogError, match="HTTP header"):
        load_catalog(_write(tmp_path, {"models": {name: entry}}))


@pytest.mark.parametrize("value", [float("nan"), float("inf"), b"binary"])
def test_catalog_rejects_defaults_that_cannot_be_sent_as_json(tmp_path, value):
    data = {"models": {"m": {"model": "example/model", "default_params": {"value": value}}}}
    with pytest.raises(CatalogError, match="default_params.*JSON"):
        load_catalog(_write(tmp_path, data))


@pytest.mark.parametrize("section", ["defaults", "default_params"])
def test_catalog_rejects_empty_list_in_mapping_sections(tmp_path, section):
    data = {"models": {"m": {"model": "example/model"}}}
    if section == "defaults":
        data["defaults"] = []
    else:
        data["models"]["m"]["default_params"] = []
    with pytest.raises(CatalogError, match="must be a mapping"):
        load_catalog(_write(tmp_path, data))


@pytest.mark.parametrize("value", [float("nan"), float("inf"), float("-inf")])
@pytest.mark.parametrize("scope", ["defaults", "model"])
def test_catalog_rejects_nonfinite_startup_timeout(tmp_path, value, scope):
    data = {"models": {"m": {"model": "example/model"}}}
    if scope == "defaults":
        data["defaults"] = {"startup_timeout_s": value}
    else:
        data["models"]["m"]["startup_timeout_s"] = value
    with pytest.raises(CatalogError, match="startup_timeout_s"):
        load_catalog(_write(tmp_path, data))


@pytest.mark.parametrize("field", ["args", "launcher"])
def test_catalog_wraps_malformed_shell_arguments(tmp_path, field):
    data = {"models": {"m": {"model": "example/model", field: "vllm 'unterminated"}}}
    with pytest.raises(CatalogError, match=f"models.m.{field}"):
        load_catalog(_write(tmp_path, data))


def test_deep_merge():
    base = {"a": 1, "nested": {"x": 1, "y": {"z": 1}}, "keep": [1, 2]}
    override = {"a": 2, "nested": {"y": {"w": 2}, "new": True}, "extra": "e"}
    merged = deep_merge(base, override)
    assert merged == {"a": 2, "nested": {"x": 1, "y": {"z": 1, "w": 2}, "new": True},
                      "keep": [1, 2], "extra": "e"}
    # inputs untouched, result does not alias base's nested containers
    assert base == {"a": 1, "nested": {"x": 1, "y": {"z": 1}}, "keep": [1, 2]}
    assert override == {"a": 2, "nested": {"y": {"w": 2}, "new": True}, "extra": "e"}
    merged["nested"]["y"]["z"] = 99
    merged["keep"].append(3)
    assert base["nested"]["y"]["z"] == 1 and base["keep"] == [1, 2]


def test_deep_merge_override_replaces_non_dicts():
    assert deep_merge({"k": {"a": 1}}, {"k": None}) == {"k": None}
    assert deep_merge({"k": 1}, {"k": {"a": 1}}) == {"k": {"a": 1}}
    assert deep_merge({}, {}) == {}
    # typical gateway use: client-supplied keys win over default_params
    defaults = {"chat_template_kwargs": {"enable_thinking": False}, "temperature": 0.2}
    body = {"model": "m", "temperature": 0.7, "chat_template_kwargs": {"foo": 1}}
    assert deep_merge(defaults, body) == {
        "model": "m", "temperature": 0.7,
        "chat_template_kwargs": {"enable_thinking": False, "foo": 1}}


def test_settings_from_env_parsing(tmp_path):
    s = Settings.from_env({
        "INFERENCE_MODELS_FILE": str(tmp_path / "m.yaml"), "INFERENCE_PORT": "9000",
        "INFERENCE_DEFAULT_MODEL": "co_ta", "INFERENCE_PRELOAD": "a, b,,",
        "INFERENCE_MAX_LOADED": "2", "INFERENCE_IDLE_UNLOAD_S": "0",
        "INFERENCE_API_KEY": "k", "INFERENCE_ADMIN_TOKEN": "",
        "INFERENCE_CORS_ORIGINS": "http://a,http://b", "INFERENCE_PORT_RANGE": "21000-21010",
        "INFERENCE_LOG_DIR": str(tmp_path / "logs"), "INFERENCE_REQUEST_TIMEOUT_S": "30",
    })
    assert s.models_file == tmp_path / "m.yaml" and s.port == 9000
    assert s.default_model == "co_ta" and s.preload == ("a", "b") and s.max_loaded == 2
    assert s.idle_unload_s is None and s.api_key == "k" and s.admin_token is None
    assert s.cors_origins == ("http://a", "http://b") and s.port_range == (21000, 21010)
    assert s.log_dir == tmp_path / "logs" and s.request_timeout_s == 30.0
    assert s.vllm_cmd is None and s.host == "0.0.0.0" and s.backend_host == "127.0.0.1"

    d = Settings.from_env({})
    assert d.models_file.name == "models.yaml" and d.port == 8001 and d.max_loaded == 1
    assert d.port_range == (20000, 29999) and d.idle_unload_s is None
    assert Settings.from_env({"INFERENCE_IDLE_UNLOAD_S": "1.5"}).idle_unload_s == 1.5


@pytest.mark.parametrize("env", [
    {"INFERENCE_PORT": "abc"}, {"INFERENCE_MAX_LOADED": "0"},
    {"INFERENCE_PORT": "0"}, {"INFERENCE_PORT": "-1"}, {"INFERENCE_PORT": "65536"},
    {"INFERENCE_PORT_RANGE": "300"}, {"INFERENCE_PORT_RANGE": "30-20"},
    {"INFERENCE_REQUEST_TIMEOUT_S": "-1"},
])
def test_settings_from_env_rejects_bad_values(env):
    with pytest.raises(ValueError):
        Settings.from_env(env)


@pytest.mark.parametrize("raw", ["nan", "inf", "-inf"])
@pytest.mark.parametrize("key", ["INFERENCE_REQUEST_TIMEOUT_S", "INFERENCE_IDLE_UNLOAD_S"])
def test_settings_rejects_nonfinite_timeouts(key, raw):
    with pytest.raises(ValueError, match=key):
        Settings.from_env({key: raw})


@pytest.mark.parametrize("raw", ["0", "-1"])
def test_settings_nonpositive_idle_timeout_disables_unloading(raw):
    assert Settings.from_env({"INFERENCE_IDLE_UNLOAD_S": raw}).idle_unload_s is None
