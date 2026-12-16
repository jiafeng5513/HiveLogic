"""Indicator / strategy contracts (documentation + typing; scripts stay duck-typed)."""

from __future__ import annotations

from typing import Any, Protocol, runtime_checkable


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
    """
    Placeholder strategy contract — no runtime wiring in this milestone.

    Intended shape (subject to change):
      META: dict
      evaluate(bars, inputs) -> dict  # or on_bars; finalize when backtest lands
    """

    META: dict[str, Any]

    def evaluate(
        self, bars: list[dict[str, Any]], inputs: dict[str, Any]
    ) -> dict[str, Any]: ...


def validate_strategy_module(module: Any) -> list[str]:
    """Lightweight checks for future use; returns human-readable issues (may be empty)."""
    issues: list[str] = []
    meta = getattr(module, "META", None)
    if meta is not None and not isinstance(meta, dict):
        issues.append("META must be a dict when present")
    evaluate = getattr(module, "evaluate", None)
    on_bars = getattr(module, "on_bars", None)
    if evaluate is None and on_bars is None:
        issues.append("strategy should define evaluate(...) or on_bars(...)")
    elif evaluate is not None and not callable(evaluate):
        issues.append("evaluate must be callable")
    elif on_bars is not None and not callable(on_bars):
        issues.append("on_bars must be callable")
    return issues
