"""Internal helpers for ta primitives."""

from __future__ import annotations

from collections.abc import Sequence


def as_float_list(values: Sequence[float | int | None]) -> list[float | None]:
    out: list[float | None] = []
    for v in values:
        if v is None:
            out.append(None)
        else:
            out.append(float(v))
    return out


def empty_like(n: int) -> list[float | None]:
    return [None] * n
