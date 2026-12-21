"""`python -m co_ta_inference`: run the gateway with uvicorn."""

from __future__ import annotations

import argparse
import dataclasses
import logging
from pathlib import Path


def _port(value: str) -> int:
    port = int(value)
    if not 1 <= port <= 65535:
        raise argparse.ArgumentTypeError("port must be between 1 and 65535")
    return port


def _parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="python -m co_ta_inference",
        description="co_TA Inference gateway (OpenAI-compatible; launches and proxies vLLM). "
        "Other settings come from INFERENCE_* environment variables.",
    )
    p.add_argument("--host", help="bind address (overrides INFERENCE_HOST)")
    p.add_argument("--port", type=_port, help="bind port (overrides INFERENCE_PORT)")
    p.add_argument("--models-file", type=Path, help="models.yaml path (overrides INFERENCE_MODELS_FILE)")
    p.add_argument(
        "--log-level",
        default="info",
        choices=["critical", "error", "warning", "info", "debug"],
        help="log level (default: info)",
    )
    return p


def main(argv: list[str] | None = None) -> None:
    parser = _parser()
    args = parser.parse_args(argv)

    import uvicorn

    from .app import create_app
    from .catalog import CatalogError
    from .config import Settings

    try:
        settings = Settings.from_env()
    except ValueError as exc:
        parser.exit(2, f"error: invalid configuration: {exc}\n")
    overrides = {"host": args.host, "port": args.port, "models_file": args.models_file}
    settings = dataclasses.replace(settings, **{k: v for k, v in overrides.items() if v is not None})

    logging.basicConfig(
        level=args.log_level.upper(),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    try:
        app = create_app(settings)
    except (CatalogError, OSError) as exc:
        parser.exit(2, f"error: cannot load model catalog {settings.models_file}: {exc}\n")
    uvicorn.run(
        app, host=settings.host, port=settings.port, log_level=args.log_level,
        # Finish lifespan cleanup even when a request is still waiting for a slow load/stream.
        timeout_graceful_shutdown=5.0,
    )


if __name__ == "__main__":
    main()
