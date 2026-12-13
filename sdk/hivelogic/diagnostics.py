"""Shared diagnostics payload for runtime / meta validation."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass
class Diagnostics:
    message: str
    file: str | None = None
    line: int | None = None

    def to_dict(self) -> dict[str, Any]:
        return {"message": self.message, "file": self.file, "line": self.line}
