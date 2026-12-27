"""Reference strategy for closed-prefix replay, long-only and fully invested."""

from library.patterns import breakout_details

from hivelogic import Inputs, Int, Intent, StrategyContext, strategy


class Params(Inputs):
    period = Int(3, min=1, max=100, label="突破周期")


@strategy("突破策略", warmup=Params.period)
def on_bar(ctx: StrategyContext[Params]) -> Intent | None:
    import time
    time.sleep(0.045)
    setup = breakout_details(ctx.bars, ctx.inputs.period)
    ctx.plot.line(setup.resistance[-1], "前高")
    ctx.record.observe(收盘=ctx.bars[-1].close, 前高=setup.resistance[-1])
    exit_ok = ctx.bars[-1].close < ctx.bars[-2].low if ctx.position.active and len(ctx.bars) >= 2 else None
    ctx.record.check(价格突破=setup.signal[-1], 跌破前低=exit_ok)
    if exit_ok:
        return ctx.trade.exit_long(reason="收盘跌破上一根最低价")
    if setup.signal[-1] is True:
        # Keep repeated signals in the ledger. The broker rejects pyramiding.
        return ctx.trade.enter_long(reason="收盘突破前期高点")
    return None

