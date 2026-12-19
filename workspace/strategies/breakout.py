"""Reference strategy for closed-prefix replay, long-only and fully invested."""

from library.patterns import breakout_details

from hivelogic.backtest import Context, Intent

META = {"inputs": {"period": {"kind": "int", "default": 3, "min": 1}}}


def on_bar(ctx: Context) -> Intent | None:
    setup = ctx.compute(breakout_details, period=ctx.inputs["period"])
    if ctx.position.active and len(ctx.bars) >= 2 and ctx.bar.close < ctx.bars[-2].low:
        return ctx.exit_long(reason="收盘跌破上一根最低价")
    if setup.signal[-1] is True:
        # Keep repeated signals in the ledger. The broker rejects pyramiding.
        return ctx.enter_long(reason="收盘突破前期高点")
    return None
