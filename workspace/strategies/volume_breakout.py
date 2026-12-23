"""Only enter on a close breakout confirmed by above-average volume."""

from hivelogic.backtest import Context, Intent
from library.patterns import breakout_details

META = {
    "warmup": "window",
    "inputs": {
        "window": {"kind": "int", "default": 3, "min": 1, "max": 100, "label": "回看根数"},
        "ratio": {"kind": "float", "default": 1.5, "min": 0, "label": "放量倍数"},
    },
}


def on_bar(ctx: Context) -> Intent | None:
    bars = ctx.bars
    if ctx.position.active:
        exit_ok = ctx.bar.close < bars[-2].low
        ctx.check(跌破前低=exit_ok)
        if exit_ok:
            return ctx.exit_long(reason="收盘跌破上一根最低价")
        return None

    window = ctx.inputs["window"]
    setup = breakout_details(bars, window)
    price_ok = setup.signal[-1]
    ctx.observe(前高=setup.resistance[-1], 收盘=ctx.bar.close)
    ctx.check(价格突破=price_ok)
    if price_ok is not True:
        return None

    average = sum(bars[i].volume for i in range(-window - 1, -1)) / window
    volume_ok = ctx.bar.volume >= average * ctx.inputs["ratio"] if average > 0 else None
    ctx.observe(成交量倍数=ctx.bar.volume / average if average > 0 else None, 放量阈值=ctx.inputs["ratio"])
    ctx.check(放量确认=volume_ok)
    if volume_ok:
        return ctx.enter_long(reason="放量突破前高")
    return None
