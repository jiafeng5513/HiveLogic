"""Public SDK contract, including expected errors checked by Pyright."""
from typing import assert_type

from hivelogic import (
    Bool, Choice, Color, ColorInput, Float, Group, IndicatorContext, Inputs, Int,
    Intent, Position, Shape, StrategyContext, Text, indicator, strategy,
)
from library.patterns import Breakout, breakout_details, valid_breakout


class Boll(Inputs):
    period = Int(20, min=1)
    std = Float(2, min=0)


class Params(Inputs):
    boll = Group(Boll, label="布林带")
    period = Int(3, min=1)
    enabled = Bool(True)
    title = Text("前高")
    mode = Choice("EMA", options=["EMA", "SMA"])
    color = ColorInput(Color.YELLOW)


@indicator("突破", overlay=True, lookback=Params.period)
def calculate(ctx: IndicatorContext[Params]) -> None:
    assert_type(Params.period, Int)
    assert_type(ctx.inputs.period, int)
    assert_type(ctx.inputs.boll, Boll)
    assert_type(ctx.inputs.boll.period, int)
    assert_type(ctx.inputs.boll.std, float)
    assert_type(ctx.inputs.enabled, bool)
    assert_type(ctx.inputs.title, str)
    assert_type(ctx.inputs.mode, str)
    assert_type(ctx.inputs.color, str)
    signal = valid_breakout(ctx.bars.closed, ctx.inputs.period)
    ctx.plot.marker(signal, "突破", shape=Shape.TRIANGLE_UP,
                    position=Position.BELOW_BAR, color=Color.YELLOW)
    ctx.inputs.period = 12  # pyright: ignore[reportAttributeAccessIssue]
    _ = ctx.inputs.boll.peroid  # pyright: ignore[reportAttributeAccessIssue]
    _ = ctx.trade  # pyright: ignore[reportAttributeAccessIssue]
    _ = ctx.position  # pyright: ignore[reportAttributeAccessIssue]
    _ = Shape.TRIANGE  # pyright: ignore[reportAttributeAccessIssue]
    ctx.plot.line(1.0, "前高")  # pyright: ignore[reportArgumentType]
    ctx.plot.marker(signal, "突破", shape="up")  # pyright: ignore[reportArgumentType]


@strategy("突破策略", warmup=Params.period)
def on_bar(ctx: StrategyContext[Params]) -> Intent | None:
    setup = breakout_details(ctx.bars, ctx.inputs.period)
    assert_type(setup, Breakout)
    high = setup.resistance[-1]
    ctx.plot.line(high, "前高")
    ctx.record.observe(前高=high, 收盘=ctx.bars.close[-1])
    ctx.record.check(突破=setup.signal[-1])
    ctx.plot.line(ctx.bars.high, "前高")  # pyright: ignore[reportArgumentType]
    _ = ctx.report  # pyright: ignore[reportAttributeAccessIssue]
    if ctx.position.active and len(ctx.bars) >= 2:
        if ctx.bars[-1].close < ctx.bars[-2].low:
            return ctx.trade.exit_long(reason="跌破上一根最低价")
    if setup.signal[-1] is True:
        return ctx.trade.enter_long(reason="收盘突破前高")
    return None


@indicator("无参数")
def minimal(ctx: IndicatorContext[Inputs]) -> None:
    ctx.plot.line(ctx.bars.close, "收盘")
    _ = ctx.inputs.period  # pyright: ignore[reportAttributeAccessIssue]


strategy("非法预热", warmup=Boll.std)  # pyright: ignore[reportArgumentType]
