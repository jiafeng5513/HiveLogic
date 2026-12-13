"""Optional helpers for indicator authors (not required)."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, TypeVar

F = TypeVar("F", bound=Callable[..., Any])


def indicator(fn: F) -> F:
    """
    No-op marker decorator for documentation / future tooling.

    Scripts remain META + calculate; inheritance is never required.
    """
    return fn


def align_none(values: list[Any], length: int) -> list[Any]:
    """Pad or trim a series to `length` with trailing/leading None as needed."""
    if len(values) == length:
        return values
    if len(values) > length:
        return values[:length]
    return list(values) + [None] * (length - len(values))
