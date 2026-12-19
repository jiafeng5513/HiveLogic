"""Indicator / strategy contracts (documentation + typing; scripts stay duck-typed)."""

from __future__ import annotations

from inspect import iscoroutinefunction, signature
from typing import Any, Protocol, runtime_checkable

from .backtest import Context, Intent


@runtime_checkable
class IndicatorProtocol(Protocol):
    """
    Workspace indicator module shape (not a required base class).

    Modules should expose:
      META: dict
      calculate(bars, inputs) -> dict[str, list]
      update(bars, inputs, prev, from_index) -> dict  # optional

    Return shapes (both legal):
      Legacy:  {plotKey: [float|None, ...], ...}
      Envelope: {
        "series": {plotKey: [...], auxKey: [...]},
        "palette": ["#rrggbb", ...],   # optional
        "drawings": [...],             # optional; I5+
      }

    Optional third argument ``context`` (I6+):
      calculate(bars, inputs, context) where context may include
      symbol / timeframe / timezone. Runtime keeps two-arg calculate working.
    """

    META: dict[str, Any]

    def calculate(
        self, bars: list[dict[str, Any]], inputs: dict[str, Any]
    ) -> dict[str, list[Any]]: ...


@runtime_checkable
class StrategyProtocol(Protocol):
    """A strategy is a module or object receiving a single close-time context."""

    def on_bar(self, ctx: Context) -> Intent | None: ...


def validate_strategy_module(module: Any) -> list[str]:
    """Validate without executing the strategy or retrying on user errors."""
    issues: list[str] = []
    if not isinstance(getattr(module, "META", {}), dict):
        issues.append("META must be a dict when present")
    callback = getattr(module, "on_bar", None)
    if not callable(callback) or iscoroutinefunction(callback):
        issues.append("strategy must define synchronous on_bar(ctx)")
    else:
        try:
            signature(callback).bind(object())
        except (ValueError, TypeError):
            issues.append("on_bar(ctx) must accept one positional context")
    return issues
