"""Indicator / strategy contracts (documentation + typing; scripts stay duck-typed)."""

from __future__ import annotations

from inspect import iscoroutinefunction, signature
from typing import Any, Protocol, runtime_checkable

from .authoring import IndicatorContext, StrategyContext
from .backtest import Intent


@runtime_checkable
class IndicatorProtocol(Protocol):
    def calculate(self, ctx: IndicatorContext[Any]) -> None: ...


@runtime_checkable
class StrategyProtocol(Protocol):
    """A strategy is a module or object receiving a single close-time context."""

    def on_bar(self, ctx: StrategyContext[Any]) -> Intent | None: ...


def validate_strategy_module(module: Any) -> list[str]:
    """Validate without executing the strategy or retrying on user errors."""
    issues: list[str] = []
    if hasattr(module, "META"):
        issues.append("旧版 META 已停用，请参见 strategies/breakout.py")
    callback = getattr(module, "on_bar", None)
    if not callable(callback) or iscoroutinefunction(callback):
        issues.append("strategy must define synchronous on_bar(ctx)")
    else:
        try:
            signature(callback).bind(object())
        except (ValueError, TypeError):
            issues.append("on_bar(ctx) must accept one positional context")
    return issues
