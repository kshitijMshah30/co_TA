"""Validate the production launcher's configuration before opening its socket."""

from __future__ import annotations

import ipaddress
import json
import sys


def main() -> int:
    try:
        # Use the gateway environment so missing runtime dependencies fail now.
        import fastapi  # noqa: F401
        import httpx  # noqa: F401
        import uvicorn  # noqa: F401

        from co_ta_inference.catalog import load_catalog
        from co_ta_inference.config import Settings

        settings = Settings.from_env()
        try:
            loopback = ipaddress.ip_address(settings.host).is_loopback
        except ValueError:
            loopback = settings.host.lower() == "localhost"
        if not loopback and (not settings.api_key or not settings.admin_token):
            raise ValueError(
                "nonloopback deployment requires both INFERENCE_API_KEY and INFERENCE_ADMIN_TOKEN; "
                "set INFERENCE_HOST=127.0.0.1 for an open local tunnel"
            )

        catalog = load_catalog(settings.models_file, settings.vllm_cmd)
        names = [settings.default_model, *settings.preload]
        for name in names:
            resolved = settings.default_model if name == "default" else name
            if resolved is not None and resolved not in catalog:
                raise ValueError(f"model {resolved!r} is not in the catalog")
        print(json.dumps([
            settings.default_model if name == "default" else name for name in settings.preload
        ]))
    except (ImportError, OSError, ValueError) as exc:
        print(f"preflight failed: {exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
