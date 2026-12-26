"策略模板测试"

from hivelogic.backtest import Context, Intent

META = {
    "warmup": "period",
    "inputs": {
        "period": {
            "kind": "int", "default": 1, "min": 1, "max": 100,
            "label": "回看根数",
        },
    },
}


def on_bar(ctx: Context) -> Intent | None:
    period: int = ctx.inputs["period"]
    if len(ctx.bars) <= period:
        return None

    prior = ctx.bars[-period - 1].close
    rising = ctx.bar.close > prior
    falling = ctx.bar.close < prior
    ctx.observe(收盘=ctx.bar.close, 参考收盘=prior)
    ctx.check(上涨=rising, 下跌=falling)

    if not ctx.position.active and rising:
        return ctx.enter_long(reason="收盘高于参考价")
    if ctx.position.active and falling:
        return ctx.exit_long(reason="收盘低于参考价")
    return None
