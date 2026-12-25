"""Small-sample spot replay. Each callback only receives a closed prefix."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass, field, fields, is_dataclass
from decimal import Decimal, localcontext
from math import isfinite
from types import MappingProxyType
from typing import TYPE_CHECKING, Any, Concatenate, Literal, ParamSpec, TypeVar, cast

from .bars import _INTERVAL_MS, Bar, Bars
from .series import Result, Series

if TYPE_CHECKING:
    from .protocol import StrategyProtocol
    from .strategy_runtime import StrategyLines

P = ParamSpec("P")
T = TypeVar("T", bound=Series[Any] | Result)
Side = Literal["buy", "sell"]
Number = int | float | Decimal
Observation = Number | None
ZERO = Decimal(0)


@dataclass(frozen=True, slots=True)
class Intent:
    side: Side
    reason: str
    percent: Number | None = None
    quantity: Number | None = None

    def __post_init__(self) -> None:
        if self.percent is not None and self.quantity is not None:
            raise ValueError("percent 与 quantity 不能同时指定")
        if self.side != "buy" and (self.percent is not None or self.quantity is not None):
            raise ValueError("平仓只支持全部卖出")
        if self.percent is not None:
            _positive("percent", self.percent)
        if self.quantity is not None:
            _positive("quantity", self.quantity)


def _positive(name: str, value: Number) -> Decimal:
    if type(value) not in (int, float, Decimal):
        raise TypeError(f"{name} 必须是数值")
    result = Decimal(str(value))
    if not result.is_finite() or result <= 0:
        raise ValueError(f"{name} 必须是有限正数")
    if name == "percent" and result > 1:
        raise ValueError("percent 必须在 (0, 1] 内")
    return result


@dataclass(frozen=True, slots=True)
class Sizing:
    source: Literal["default", "strategy"]
    kind: Literal["full", "amount", "percent", "quantity"]
    value: Decimal | None = None


def _default_size(amount: Number | None, percent: Number | None) -> Sizing:
    if amount is not None and percent is not None:
        raise ValueError("默认金额与比例不能同时指定")
    if amount is not None:
        return Sizing("default", "amount", _positive("amount", amount))
    if percent is not None:
        return Sizing("default", "percent", _positive("percent", percent))
    return Sizing("default", "full")


def _size(intent: Intent | None, default: Sizing) -> Sizing | None:
    if not intent or intent.side != "buy":
        return None
    if intent.quantity is not None:
        return Sizing("strategy", "quantity", Decimal(str(intent.quantity)))
    if intent.percent is not None:
        return Sizing("strategy", "percent", Decimal(str(intent.percent)))
    return default


@dataclass(frozen=True, slots=True)
class Rejection:
    signal_time: int
    time: int
    required: Decimal
    reason: Literal["insufficient_cash"] = "insufficient_cash"


def intent_id(signal_time: int, intent: Intent) -> str:
    """Within one replay a close can emit at most one intent."""
    return f"{signal_time}:{intent.side}"


@dataclass(frozen=True, slots=True)
class Fill:
    signal_time: int  # opening label of the decision candle
    time: int  # opening label of the execution candle
    intent: Intent
    price: Decimal
    quantity: Decimal
    fee: Decimal
    cash_after: Decimal
    realized_pnl: Decimal | None
    sizing: Sizing | None = None


@dataclass(frozen=True, slots=True)
class Position:
    quantity: Decimal = ZERO
    entry_price: Decimal = ZERO
    cost: Decimal = ZERO  # includes entry fee
    bars_held: int = 0

    @property
    def active(self) -> bool:
        return self.quantity > 0


@dataclass(frozen=True, slots=True)
class Account:
    cash: Decimal
    equity: Decimal
    unrealized_pnl: Decimal


@dataclass(frozen=True, slots=True)
class Context:
    bars: Bars
    inputs: Mapping[str, Any]
    position: Position
    account: Account
    last_fill: Fill | None
    _cache: dict[tuple, Any] | None = field(default=None, repr=False, compare=False)

    _observations: dict[str, Observation] = field(default_factory=dict, init=False, repr=False, compare=False)
    _checks: dict[str, bool | None] = field(default_factory=dict, init=False, repr=False, compare=False)

    def observe(self, /, **values: Observation) -> None:
        """Record numeric observations for this close. None means unavailable."""
        for name, value in values.items():
            if value is None or type(value) is int:
                continue
            if type(value) not in (float, Decimal):
                raise TypeError(f"observe({name}): expected a number or None")
            if not (value.is_finite() if isinstance(value, Decimal) else isfinite(value)):
                raise ValueError(f"observe({name}): expected a finite number")
        self._observations.update(values)

    def check(self, /, **conditions: bool | None) -> None:
        """Record explicit conditions. None and omitted checks are unevaluated."""
        for name, value in conditions.items():
            if value is not None and type(value) is not bool:
                raise TypeError(f"check({name}): expected a bool or None")
        self._checks.update(conditions)

    @property
    def bar(self) -> Bar:
        return self.bars[-1]

    @staticmethod
    def enter_long(
        *, reason: str = "", percent: Number | None = None, quantity: Number | None = None
    ) -> Intent:
        return Intent("buy", reason, percent, quantity)

    @staticmethod
    def exit_long(*, reason: str = "") -> Intent:
        return Intent("sell", reason)

    def compute(
        self,
        algorithm: Callable[Concatenate[Bars, P], T],
        /,
        *args: P.args,
        **kwargs: P.kwargs,
    ) -> T:
        """Optional memoization for pure algorithms within this one callback only."""
        key = None
        if self._cache is not None:
            params = (*args, *kwargs.values())
            if all(type(x) in (str, int, bool, float, type(None)) for x in params):
                key = (
                    id(algorithm),
                    tuple(kwargs),
                    tuple((type(x), x) for x in params),
                )
                hit = self._cache.get(key)
                if hit is not None and hit[0] is algorithm:
                    return cast(T, hit[1])
        output = algorithm(self.bars, *args, **kwargs)
        for name, column in _columns(output).items():
            if column.axis != self.bars.axis:
                raise ValueError(f"{name}: expected the visible market/time axis")
        if key is not None and self._cache is not None:
            self._cache[key] = (algorithm, output)
        return output


def _columns(value: Series[Any] | Result) -> dict[str, Series[Any]]:
    if isinstance(value, Series):
        return {"series": value}
    if isinstance(value, Result) and is_dataclass(value):
        columns = {f.name: getattr(value, f.name) for f in fields(value)}
        if columns:
            return columns
    raise TypeError("compute expects a Series or nonempty Result")


def check_prefixes(
    bars: Bars,
    algorithm: Callable[Concatenate[Bars, P], T],
    /,
    *args: P.args,
    **kwargs: P.kwargs,
) -> None:
    """Diagnose lookahead on this fixture. Never supply the batch result to a strategy."""
    full = algorithm(bars, *args, **kwargs)
    columns = _columns(full)
    if any(c.axis != bars.axis for c in columns.values()):
        raise ValueError("incorrect batch axis")
    for n in range(1, len(bars)):
        prefix = bars[:n]
        partial = algorithm(prefix, *args, **kwargs)
        if type(partial) is not type(full):
            raise ValueError(f"result type changed at prefix {n}")
        for name, visible in _columns(partial).items():
            batch = columns[name]
            if type(visible) is not type(batch) or visible.axis != prefix.axis:
                raise ValueError(f"{name}: incorrect type or axis at prefix {n}")
            for i, item in enumerate(visible):
                if item != batch[i]:
                    raise ValueError(
                        f"{name}: time={bars[i].time}, prefix={n}, "
                        f"visible={item!r}, batch={batch[i]!r}"
                    )


Status = Literal["idle", "already_long", "flat", "queued", "no_next_open"]


@dataclass(frozen=True, slots=True)
class Step:
    time: int
    available_time: int
    fill: Fill | None  # prior decision, executed at this open
    account: Account
    position: Position
    intent: Intent | None  # new decision at this close
    status: Status
    sizing: Sizing | None = None
    rejection: Rejection | None = None  # prior decision, rejected at this open
    observations: Mapping[str, Observation] = field(default_factory=lambda: MappingProxyType({}), hash=False)
    checks: Mapping[str, bool | None] = field(default_factory=lambda: MappingProxyType({}), hash=False)


@dataclass(frozen=True, slots=True)
class Replay:
    initial_cash: Decimal
    fee_rate: Decimal
    slippage: Decimal
    steps: tuple[Step, ...]
    default_size: Sizing = Sizing("default", "full")

    @property
    def fills(self) -> tuple[Fill, ...]:
        return tuple(s.fill for s in self.steps if s.fill is not None)

    @property
    def final_equity(self) -> Decimal:
        return self.steps[-1].account.equity if self.steps else self.initial_cash


def _buy_cost(
    size: Sizing, cash: Decimal, price: Decimal, rate: Decimal
) -> tuple[Decimal, Decimal, Decimal]:
    """Return quantity, fee and total debit at the actual execution price."""
    if size.kind == "quantity":
        assert size.value is not None
        notional = size.value * price
        fee = notional * rate
        return size.value, fee, notional + fee
    budget = cash
    if size.kind == "amount":
        assert size.value is not None
        budget = size.value
    elif size.kind == "percent":
        assert size.value is not None
        budget = cash * size.value
    notional = budget / (1 + rate)
    return notional / price, budget - notional, budget


def _execute(
    order: Step, bar: Bar, cash: Decimal, pos: Position, rate: Decimal, slip: Decimal
) -> tuple[Fill | Rejection, Position]:
    intent = order.intent
    assert intent is not None
    opening = Decimal(str(bar.open))
    if intent.side == "buy":
        price = opening * (1 + slip)
        assert order.sizing is not None
        quantity, fee, debit = _buy_cost(order.sizing, cash, price, rate)
        if debit > cash:
            return Rejection(order.time, bar.time, debit), pos
        return (
            Fill(order.time, bar.time, intent, price, quantity, fee, cash - debit, None, order.sizing),
            Position(quantity, price, debit),
        )
    price = opening * (1 - slip)
    proceeds = price * pos.quantity
    fee = proceeds * rate
    return (
        Fill(
            order.time,
            bar.time,
            intent,
            price,
            pos.quantity,
            fee,
            cash + (proceeds - fee),
            proceeds - fee - pos.cost,
        ),
        Position(),
    )


def run(
    bars: Bars,
    strategy: StrategyProtocol,
    *,
    initial_cash: float | Decimal = 1001,
    default_amount: Number | None = None,
    default_percent: Number | None = None,
    fee_rate: float | Decimal = 0.001,
    slippage: float | Decimal = 0,
    warmup: int = 0,
    inputs: dict[str, Any] | None = None,
    cache: bool = False,
    lines: StrategyLines | None = None,
    timezone: str = "UTC",
    progress: Callable[[int, int], None] | None = None,
) -> Replay:
    """Run a module or stateless object defining on_bar(ctx). Rates are fractions."""
    from .protocol import validate_strategy_module

    issues = validate_strategy_module(strategy)
    if issues:
        raise TypeError("; ".join(issues))
    if type(warmup) is not int or not 0 <= warmup <= len(bars):
        raise ValueError("warmup must be within the supplied bars")
    interval = _INTERVAL_MS[bars.timeframe]
    if any(bars[i].time != bars[i - 1].time + interval for i in range(1, len(bars))):
        raise ValueError("replay requires ascending continuous bars")
    values = dict(inputs or {})
    if any(type(x) not in (bool, int, float, str, type(None)) for x in values.values()):
        raise TypeError("S0.2 accepts only scalar inputs")
    if getattr(strategy.on_bar, "__hivelogic_strategy__", False):
        from .strategy_runtime import StrategyLines, StrategyRunner
        on_bar = StrategyRunner(strategy.on_bar, bars, values, lines or StrategyLines(False), timezone).on_bar
    else:
        # Direct engine callbacks receive the internal replay context.
        on_bar = cast(Callable[[Context], Intent | None], strategy.on_bar)
    params = MappingProxyType(values)
    start, rate, slip = (Decimal(str(x)) for x in (initial_cash, fee_rate, slippage))
    if (
        not all(x.is_finite() for x in (start, rate, slip))
        or start <= 0
        or not (0 <= rate < 1 and 0 <= slip < 1)
    ):
        raise ValueError("expected positive cash and fractional costs in [0, 1)")
    default = _default_size(default_amount, default_percent)
    cash, pos = start, Position()
    steps: list[Step] = []
    last_fill = None
    with localcontext() as precision:
        precision.prec = 34
        total = len(bars) - warmup
        if progress:
            progress(0, total)
        for i in range(warmup, len(bars)):
            bar = bars[i]
            fill = None
            rejection = None
            if steps and steps[-1].status == "queued":
                outcome, pos = _execute(steps[-1], bar, cash, pos, rate, slip)
                if isinstance(outcome, Rejection):
                    rejection = outcome
                else:
                    fill = last_fill = outcome
                    cash = fill.cash_after
            if pos.active:
                pos = Position(
                    pos.quantity, pos.entry_price, pos.cost, pos.bars_held + 1
                )
            market_value = pos.quantity * Decimal(str(bar.close))
            account = Account(cash, cash + market_value, market_value - pos.cost)
            ctx = Context(
                bars[: i + 1], params, pos, account, last_fill, {} if cache else None
            )
            intent = on_bar(ctx)
            status: Status
            if intent is None:
                status = "idle"
            elif (
                not isinstance(intent, Intent)
                or intent.side not in ("buy", "sell")
                or not isinstance(intent.reason, str)
            ):
                raise TypeError("on_bar must return an Intent with a reason or None")
            elif intent.side == "buy" and pos.active:
                status = "already_long"
            elif intent.side == "sell" and not pos.active:
                status = "flat"
            else:
                status = "queued" if i + 1 < len(bars) else "no_next_open"
            steps.append(
                Step(
                    bar.time, bar.time + interval, fill, account, pos, intent, status,
                    _size(intent, default), rejection,
                    MappingProxyType(ctx._observations.copy()),
                    MappingProxyType(ctx._checks.copy()),
                )
            )
            if progress and (len(steps) == total or len(steps) % max(1, total // 50) == 0):
                progress(len(steps), total)
    return Replay(start, rate, slip, tuple(steps), default)
