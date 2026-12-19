"""Small-sample spot replay. Each callback only receives a closed prefix."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass, field, fields, is_dataclass
from decimal import Decimal, localcontext
from types import MappingProxyType
from typing import TYPE_CHECKING, Any, Concatenate, Literal, ParamSpec, TypeVar, cast

from .bars import _INTERVAL_MS, Bar, Bars
from .series import Result, Series

if TYPE_CHECKING:
    from .protocol import StrategyProtocol

P = ParamSpec("P")
T = TypeVar("T", bound=Series[Any] | Result)
Side = Literal["buy", "sell"]
ZERO = Decimal(0)


@dataclass(frozen=True, slots=True)
class Intent:
    side: Side
    reason: str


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

    @property
    def bar(self) -> Bar:
        return self.bars[-1]

    @staticmethod
    def enter_long(*, reason: str) -> Intent:
        return Intent("buy", reason)

    @staticmethod
    def exit_long(*, reason: str) -> Intent:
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


@dataclass(frozen=True, slots=True)
class Replay:
    initial_cash: Decimal
    fee_rate: Decimal
    slippage: Decimal
    steps: tuple[Step, ...]

    @property
    def fills(self) -> tuple[Fill, ...]:
        return tuple(s.fill for s in self.steps if s.fill is not None)

    @property
    def final_equity(self) -> Decimal:
        return self.steps[-1].account.equity if self.steps else self.initial_cash


def _execute(
    order: Step, bar: Bar, cash: Decimal, pos: Position, rate: Decimal, slip: Decimal
) -> tuple[Fill, Position]:
    intent = order.intent
    assert intent is not None
    opening = Decimal(str(bar.open))
    if intent.side == "buy":
        price = opening * (1 + slip)
        # Fractional units. Allocate all cash, including the buy fee.
        notional = cash / (1 + rate)
        quantity = notional / price
        fee = cash - notional
        return (
            Fill(order.time, bar.time, intent, price, quantity, fee, ZERO, None),
            Position(quantity, price, cash),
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
            proceeds - fee,
            proceeds - fee - pos.cost,
        ),
        Position(),
    )


def run(
    bars: Bars,
    strategy: StrategyProtocol,
    *,
    initial_cash: float | Decimal = 1001,
    fee_rate: float | Decimal = 0.001,
    slippage: float | Decimal = 0,
    warmup: int = 0,
    inputs: dict[str, Any] | None = None,
    cache: bool = False,
) -> Replay:
    """Run a module or stateless object defining on_bar(ctx). Rates are fractions."""
    from .protocol import validate_strategy_module
    from .runtime import merge_inputs

    issues = validate_strategy_module(strategy)
    if issues:
        raise TypeError("; ".join(issues))
    if type(warmup) is not int or not 0 <= warmup <= len(bars):
        raise ValueError("warmup must be within the supplied bars")
    interval = _INTERVAL_MS[bars.timeframe]
    if any(bars[i].time != bars[i - 1].time + interval for i in range(1, len(bars))):
        raise ValueError("replay requires ascending continuous bars")
    values = merge_inputs(getattr(strategy, "META", None) or {}, inputs)
    if any(type(x) not in (bool, int, float, str, type(None)) for x in values.values()):
        raise TypeError("S0.2 accepts only scalar inputs")
    params = MappingProxyType(values)
    start, rate, slip = (Decimal(str(x)) for x in (initial_cash, fee_rate, slippage))
    if (
        not all(x.is_finite() for x in (start, rate, slip))
        or start <= 0
        or not (0 <= rate < 1 and 0 <= slip < 1)
    ):
        raise ValueError("expected positive cash and fractional costs in [0, 1)")
    cash, pos = start, Position()
    steps: list[Step] = []
    last_fill = None
    with localcontext() as precision:
        precision.prec = 34
        for i in range(warmup, len(bars)):
            bar = bars[i]
            fill = None
            if steps and steps[-1].status == "queued":
                fill, pos = _execute(steps[-1], bar, cash, pos, rate, slip)
                last_fill, cash = fill, fill.cash_after
            if pos.active:
                pos = Position(
                    pos.quantity, pos.entry_price, pos.cost, pos.bars_held + 1
                )
            market_value = pos.quantity * Decimal(str(bar.close))
            account = Account(cash, cash + market_value, market_value - pos.cost)
            ctx = Context(
                bars[: i + 1], params, pos, account, last_fill, {} if cache else None
            )
            intent = strategy.on_bar(ctx)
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
                Step(bar.time, bar.time + interval, fill, account, pos, intent, status)
            )
    return Replay(start, rate, slip, tuple(steps))
