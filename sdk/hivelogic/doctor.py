"""Environment capability probe: python -m hivelogic.doctor"""

from __future__ import annotations

import argparse
import json
import platform
import sys
from importlib import metadata
from typing import Any


MIN_PYTHON = (3, 11)


def _parse_version(text: str) -> tuple[int, ...]:
    parts: list[int] = []
    for chunk in text.split("."):
        digits = ""
        for ch in chunk:
            if ch.isdigit():
                digits += ch
            else:
                break
        if not digits:
            break
        parts.append(int(digits))
    return tuple(parts) if parts else (0,)


def probe(*, min_sdk: str = "0.2.0") -> dict[str, Any]:
    errors: list[str] = []
    py_version = platform.python_version()
    executable = sys.executable

    if sys.version_info < MIN_PYTHON:
        errors.append("python_too_old")

    sdk_version: str | None = None
    try:
        import hivelogic  # noqa: F401

        sdk_version = getattr(hivelogic, "__version__", None)
        if not sdk_version:
            try:
                sdk_version = metadata.version("hivelogic")
            except metadata.PackageNotFoundError:
                sdk_version = None
    except Exception:  # noqa: BLE001
        errors.append("hivelogic_not_installed")

    if sdk_version is not None and _parse_version(sdk_version) < _parse_version(min_sdk):
        errors.append("sdk_too_old")

    numpy_ok = False
    try:
        import numpy  # noqa: F401

        numpy_ok = True
    except Exception:  # noqa: BLE001
        errors.append("numpy_missing")

    runtime_ok = False
    try:
        import fastapi  # noqa: F401
        import uvicorn  # noqa: F401

        runtime_ok = True
    except Exception:  # noqa: BLE001
        errors.append("runtime_deps_missing")

    machine = platform.machine().lower()
    arch = "arm64" if machine in {"arm64", "aarch64"} else ("x86_64" if machine in {"x86_64", "amd64"} else machine)

    ok = len(errors) == 0
    return {
        "ok": ok,
        "python": py_version,
        "executable": executable,
        "sdkVersion": sdk_version,
        "minSdkRequired": min_sdk,
        "numpy": numpy_ok,
        "runtimeDeps": runtime_ok,
        "arch": arch,
        "isVenv": _is_venv(),
        "errors": errors,
    }


def _is_venv() -> bool:
    return getattr(sys, "base_prefix", sys.prefix) != sys.prefix or bool(
        getattr(sys, "real_prefix", None)
    )


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="HiveLogic environment doctor")
    parser.add_argument(
        "--min-sdk",
        default="0.2.0",
        help="Minimum hivelogic version required (default: 0.2.0)",
    )
    args = parser.parse_args(argv)
    report = probe(min_sdk=args.min_sdk)
    print(json.dumps(report, ensure_ascii=False))
    raise SystemExit(0 if report["ok"] else 1)


if __name__ == "__main__":
    main()
