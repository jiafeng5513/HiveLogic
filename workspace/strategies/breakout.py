"""Reference strategy for closed-prefix replay, long-only and fully invested."""

from library.patterns import breakout_details

from hivelogic.backtest import Context, Intent

META = {
    "warmup": "period",
    "inputs": {
        "period": {"kind": "int", "default": 3, "min": 1, "max": 100, "label": "周期"},
    },
}


def on_bar(ctx: Context) -> Intent | None:
    setup = ctx.compute(breakout_details, period=ctx.inputs["period"])
    ctx.observe(收盘=ctx.bar.close, 前高=setup.resistance[-1])
    exit_ok = ctx.bar.close < ctx.bars[-2].low if ctx.position.active and len(ctx.bars) >= 2 else None
    ctx.check(价格突破=setup.signal[-1], 跌破前低=exit_ok)
    if exit_ok:
        return ctx.exit_long(reason="收盘跌破上一根最低价")
    if setup.signal[-1] is True:
        # Keep repeated signals in the ledger. The broker rejects pyramiding.
        return ctx.enter_long(reason="收盘突破前期高点")
    return None
