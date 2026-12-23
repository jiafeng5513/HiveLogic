"""Hand-audited S0.2 replay and causal boundaries."""

from dataclasses import FrozenInstanceError
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace

import pytest

from hivelogic import Bars, FloatSeries
from hivelogic.backtest import check_prefixes, run
from hivelogic.ta import pivothigh

H = 3600000


@pytest.fixture
def strategy(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "workspace"))
    from strategies import breakout

    return breakout


def candles(closes, opens=None):
    opens = opens or {}
    rows = []
    for i, close in enumerate(closes):
        opening = opens.get(i, close)
        rows.append(
            {
                "time": i * H,
                "open": opening,
                "high": max(opening, close) + 1,
                "low": min(opening, close) - 1,
                "close": close,
                "volume": 100,
            }
        )
    return Bars(
        rows,
        exchange="binance",
        product="spot",
        symbol="BTCUSDT",
        timeframe="1h",
        as_of_ms=len(rows) * H,
    )


def sample():
    # 5th and 6th candles break out, 7th exits, 20th has no next open.
    return candles(
        [98, 99, 97, 100, 102, 104, 98, 100] + [100] * 11 + [110], {5: 100, 7: 110}
    )


def test_twenty_candles(strategy):
    replay = run(sample(), strategy, warmup=3)
    assert len(replay.steps) == 17
    assert [s.time // H + 1 for s in replay.steps if s.intent] == [5, 6, 7, 20]
    buy, sell = replay.fills
    assert (
        buy.signal_time == 4 * H and buy.time == replay.steps[1].available_time == 5 * H
    )
    assert (buy.quantity, buy.price, buy.fee, buy.cash_after) == (10, 100, 1, 0)
    assert replay.steps[2].status == "already_long"
    assert replay.steps[2].account.equity == 1040
    assert replay.steps[2].position.bars_held == 1
    assert replay.steps[3].position.bars_held == 2
    assert sell.signal_time == 6 * H and sell.time == 7 * H
    assert sell.price == 110 and sell.fee == Decimal("1.1")
    assert sell.realized_pnl == Decimal("97.9")
    assert sell.cash_after == replay.final_equity == Decimal("1098.9")
    assert replay.steps[-1].status == "no_next_open"
    assert not replay.steps[-1].position.active
    assert replay == run(sample(), strategy, cache=True, warmup=3)
    assert not run(sample(), strategy, inputs={"period": 20}).fills


def test_zero_trades_unclosed_position_slippage(strategy):
    assert run(sample()[:0], strategy).final_equity == 1001
    assert run(sample(), strategy, warmup=20).steps == ()
    idle = run(candles([100] * 20), strategy)
    assert idle.fills == () and all(s.account.equity == 1001 for s in idle.steps)
    partial = run(sample()[:6], strategy)
    assert len(partial.fills) == 1
    assert partial.steps[-1].account.unrealized_pnl == 39
    assert partial.final_equity == 1040
    slipped = run(sample(), strategy, initial_cash=1010, slippage=0.01, fee_rate=0)
    buy, sell = slipped.fills
    assert buy.price == 101 and sell.price == Decimal("108.9")
    assert slipped.final_equity == 1089


def test_future_replacement_and_truncation(strategy):
    bars = sample()
    full = run(bars, strategy)
    altered = candles(
        [98, 99, 97, 100, 102, 104, 98, 100] + [200] * 12, {5: 100, 7: 110}
    )
    assert run(altered, strategy).steps[:8] == full.steps[:8]
    for n in range(1, len(bars)):
        part = run(bars[:n], strategy)
        assert part.steps[:-1] == full.steps[: n - 1]
        # Only the final reporting status can change as new data arrives.
        a, b = part.steps[-1], full.steps[n - 1]
        assert (a.intent, a.fill, a.account, a.position) == (
            b.intent,
            b.fill,
            b.account,
            b.position,
        )


@pytest.mark.parametrize("cache", [False, True])
def test_compute_and_direct_agree(strategy, cache):
    from library.patterns import breakout_details, valid_breakout

    check_prefixes(sample(), breakout_details)
    check_prefixes(sample(), valid_breakout)

    def compare(ctx):
        managed = ctx.compute(breakout_details, period=3)
        again = ctx.compute(breakout_details, period=3)
        assert (managed is again) == cache
        direct = breakout_details(ctx.bars, period=3)
        assert type(managed) is type(direct)
        for col in ("resistance", "signal"):
            a, b = getattr(managed, col), getattr(direct, col)
            assert type(a) is type(b) and a.axis == b.axis == ctx.bars.axis
            assert list(a) == list(b)
            assert len(a.to_numpy()) == len(ctx.bars)
        assert ctx.bar.time == (len(ctx.bars) - 1) * H
        assert list(ctx.compute(valid_breakout)) == list(direct.signal)
        with pytest.raises(ValueError, match="axis"):
            ctx.compute(lambda bars: bars.close[:-1])
        with pytest.raises(TypeError):
            ctx.inputs["period"] = 99
        with pytest.raises(FrozenInstanceError):
            ctx.account.cash = 0

    run(sample(), SimpleNamespace(on_bar=compare), cache=cache)


def test_delayed_pivot_and_intentional_leak():
    bars = candles([100] * 99 + [120] + [100] * 11)

    def raw(bars):
        return FloatSeries(pivothigh(list(bars.high), 10, 10), axis=bars.axis)

    def confirmed(bars):
        return raw(bars).shift(10)

    with pytest.raises(ValueError, match="prefix=100"):
        check_prefixes(bars, raw)
    with pytest.raises(ValueError, match="prefix=1,"):
        check_prefixes(bars, lambda b: b.close.shift(-1))
    check_prefixes(bars, confirmed)

    def pivot(ctx):
        if ctx.compute(confirmed)[-1] is not None:
            return ctx.enter_long(reason="confirmed pivot")

    (fill,) = run(bars, SimpleNamespace(on_bar=pivot)).fills
    assert fill.signal_time == 109 * H and fill.time == 110 * H


def test_validation_and_no_retry():
    calls = []

    def broken(ctx):
        calls.append(ctx.bar.time)
        raise TypeError("inside callback")

    with pytest.raises(TypeError, match="inside callback"):
        run(sample(), SimpleNamespace(on_bar=broken))
    assert calls == [0]
    for bad in (None, lambda: None, lambda ctx, x: None, lambda ctx: "buy"):
        with pytest.raises(TypeError, match="on_bar"):
            run(sample(), SimpleNamespace(on_bar=bad))
    sell = SimpleNamespace(on_bar=lambda ctx: ctx.exit_long(reason="flat"))
    assert all(s.status == "flat" for s in run(sample(), sell).steps)
    for kwargs in (
        {"warmup": 21},
        {"initial_cash": 0},
        {"fee_rate": -1},
        {"slippage": 1},
    ):
        with pytest.raises(ValueError):
            run(sample(), sell, **kwargs)
    with pytest.raises(ValueError, match="ascending"):
        run(sample()[::-1], sell)


def test_uncacheable_parameters_and_per_bar_scope():
    calls = []

    def measure(bars, params):
        calls.append((len(bars), params[0]))
        return bars.close

    def inspect(ctx):
        params = [1]
        ctx.compute(measure, params)
        params[0] = 2
        ctx.compute(measure, params)
        if not ctx.position.active:
            return ctx.enter_long(reason="check fill feedback")
        assert ctx.last_fill.time == H
        assert ctx.position.bars_held == len(ctx.bars) - 1

    run(sample()[:3], SimpleNamespace(on_bar=inspect), cache=True)
    assert calls == [(1, 1), (1, 2), (2, 1), (2, 2), (3, 1), (3, 2)]


def test_recorded_prefix_is_causal_and_isolated():
    def on_bar(ctx):
        ctx.observe(**{"close": ctx.bar.close, "缺失": None}, 现金=ctx.account.cash)
        if ctx.bar.close < 100:
            return None
        ctx.check(突破=ctx.bar.close > 100, 未知=None)
        return ctx.enter_long(reason="test")

    def replay(last):
        return run(candles([99, 100, 101, last]), SimpleNamespace(on_bar=on_bar)).steps

    steps = replay(105)
    assert steps[:-1] == replay(80)[:-1]
    assert steps[0].observations == {"close": 99, "缺失": None, "现金": Decimal(1001)}
    assert not steps[0].checks
    assert steps[1].checks == {"突破": False, "未知": None}
    assert steps[2].checks["突破"] is True
    with pytest.raises(TypeError):
        steps[1].checks["突破"] = True


@pytest.mark.parametrize("name,value,error", [
    ("observe", True, TypeError), ("check", 1, TypeError),
    ("observe", float("nan"), ValueError), ("observe", Decimal("Infinity"), ValueError),
])
def test_record_type_errors(name, value, error):
    def on_bar(ctx):
        getattr(ctx, name)(test=value)

    with pytest.raises(error, match=name):
        run(candles([100]), SimpleNamespace(on_bar=on_bar))


@pytest.mark.parametrize("settings", [
    {"default_percent": 0.5}, {"default_amount": Decimal("500.5")},
])
def test_partial_cash_and_cost_basis(strategy, settings):
    from hivelogic.performance import performance

    replay = run(sample(), strategy, warmup=3, **settings)
    buy, sell = replay.fills
    assert buy.sizing == replay.default_size
    assert (buy.quantity, buy.fee, buy.cash_after) == (5, Decimal("0.5"), Decimal("500.5"))
    assert replay.steps[2].position.cost == Decimal("500.5")
    assert replay.steps[2].account.equity == Decimal("1020.5")
    assert sell.fee == Decimal("0.55")
    assert sell.realized_pnl == Decimal("48.95")
    assert sell.cash_after == replay.final_equity == Decimal("1049.95")
    stats = performance(replay, sample())
    assert Decimal(stats["net"]) == Decimal(stats["realized"]) == Decimal("48.95")
    assert float(stats["trades"][0]["returnRate"]) == pytest.approx(48.95 / 500.5)


def round_trip(**size):
    def on_bar(ctx):
        if len(ctx.bars) == 1:
            return ctx.enter_long(reason="entry", **size)
        if ctx.position.active:
            return ctx.exit_long(reason="exit")
        return None

    return SimpleNamespace(on_bar=on_bar)


def test_strategy_overrides_and_slippage():
    bars = candles([100, 100, 110])
    half = run(bars, round_trip(percent=0.5), default_amount=2000)
    assert half.fills[0].quantity == 5
    assert half.fills[0].sizing.source == "strategy"
    assert half.fills[0].sizing.kind == "percent"
    replay = run(bars, round_trip(quantity=2), default_percent=0.1, slippage=0.01)
    buy, sell = replay.fills
    assert buy.sizing.source == "strategy" and buy.sizing.value == 2
    assert (buy.quantity, buy.price, buy.fee) == (2, 101, Decimal("0.202"))
    assert buy.cash_after == Decimal("798.798")
    assert sell.price == Decimal("108.9") and sell.fee == Decimal("0.2178")
    assert sell.realized_pnl == Decimal("15.3802")
    assert replay.final_equity == Decimal("1016.3802")
    assert run(bars, round_trip(quantity=10)).fills[0].cash_after == 0


def test_gap_rejection_is_at_open_and_retry_uses_untouched_cash():
    def on_bar(ctx):
        if len(ctx.bars) == 2 and not ctx.position.active:
            assert ctx.last_fill is None and ctx.account.cash == 1001
        return ctx.enter_long(quantity=10, reason="retry")

    bars = candles([100, 101, 100])
    replay = run(bars, SimpleNamespace(on_bar=on_bar))
    cheaper = run(candles([100, 100]), SimpleNamespace(on_bar=on_bar))
    assert replay.steps[0] == cheaper.steps[0]
    failed = replay.steps[1]
    assert failed.rejection.required == Decimal("1011.01")
    assert failed.rejection.signal_time == 0 and failed.rejection.time == H
    assert failed.fill is None and not failed.position.active
    assert failed.account.cash == failed.account.equity == 1001
    assert len(replay.fills) == 1 and replay.fills[0].time == 2 * H
    for kwargs, strategy in [
        ({"default_amount": 1002}, round_trip()),
        ({"slippage": 0.01}, round_trip(quantity=10)),
    ]:
        rejected = run(candles([100, 100]), strategy, **kwargs)
        assert not rejected.fills and rejected.final_equity == 1001
        assert rejected.steps[1].rejection.reason == "insufficient_cash"


@pytest.mark.parametrize("size", [
    {"percent": 0}, {"percent": 1.01}, {"quantity": -1},
    {"quantity": float("inf")}, {"percent": True}, {"quantity": Decimal("NaN")},
    {"percent": 0.5, "quantity": 1},
])
def test_invalid_sizing(size):
    with pytest.raises((TypeError, ValueError)):
        run(candles([100, 100]), round_trip(**size))


@pytest.mark.parametrize("settings", [
    {"default_percent": 0.5, "default_amount": 10},
    {"default_amount": 0}, {"default_percent": -1}, {"default_percent": 2},
])
def test_invalid_default_sizing(settings):
    with pytest.raises(ValueError):
        run(candles([100]), round_trip(), **settings)
