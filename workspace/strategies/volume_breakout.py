"""Only enter on a close breakout confirmed by above-average volume."""

from hivelogic import Float, Group, Inputs, Int, Intent, StrategyContext, strategy
from library.patterns import breakout_details


class Breakout(Inputs):
    window = Int(3, min=1, max=100, label="回看根数")
    ratio = Float(1.5, min=0, label="放量倍数")


class Params(Inputs):
    breakout = Group(Breakout, label="放量突破")


@strategy("放量突破策略", warmup=Breakout.window)
def on_bar(ctx: StrategyContext[Params]) -> Intent | None:
    bars = ctx.bars
    window = ctx.inputs.breakout.window
    setup = breakout_details(bars, window)
    ctx.plot.line(setup.resistance[-1], "前高")
    if ctx.position.active:
        exit_ok = ctx.bars[-1].close < bars[-2].low
        ctx.record.check(跌破前低=exit_ok)
        if exit_ok:
            return ctx.trade.exit_long(reason="收盘跌破上一根最低价")
        return None

    price_ok = setup.signal[-1]
    ctx.record.observe(前高=setup.resistance[-1], 收盘=ctx.bars[-1].close)
    ctx.record.check(价格突破=price_ok)
    if price_ok is not True:
        return None

    average = sum(bars[i].volume for i in range(-window - 1, -1)) / window
    volume_ok = ctx.bars[-1].volume >= average * ctx.inputs.breakout.ratio if average > 0 else None
    ctx.record.observe(成交量倍数=ctx.bars[-1].volume / average if average > 0 else None, 放量阈值=ctx.inputs.breakout.ratio)
    ctx.record.check(放量确认=volume_ok)
    if volume_ok:
        return ctx.trade.enter_long(reason="放量突破前高")
    return None
