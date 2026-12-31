# SPDX-License-Identifier: MPL-2.0
# Adapted from Vegas_Tunnel_Strategy.pine, © AnnaSkyWalker. https://mozilla.org/MPL/2.0/
"""Single-timeframe buy1 only. Use the backtest's default long position size."""

from hivelogic import Intent, StrategyContext, strategy
from hivelogic.ta import crossunder


def ema_pair(prices, period):
    # Seed at the first close, unlike the SDK's period-length SMA seed.
    current = prices[0]
    previous = current
    for price in prices[1:]:
        previous = current
        current += (price - current) * (2 / (period + 1))
    return previous, current


@strategy("S1 Vegas 单路多头（buy1）", warmup=1)
def on_bar(ctx: StrategyContext) -> Intent | None:
    bars = ctx.bars
    prices = list(bars.close)
    fast, mid, slow = (ema_pair(prices, n) for n in (36, 144, 576))
    spread = ema_pair(prices, 48)[1] - ema_pair(prices, 56)[1]
    # Default date window for the UTC spot sample, tested at bar open.
    in_range = 1514764800000 <= bars[-1].time < 1919721600000
    entry = crossunder(mid, fast)[-1]
    exit_signal = crossunder(mid, slow)[-1]
    ctx.plot.line(fast[1], "EMA36")
    ctx.plot.line(mid[1], "EMA144")
    ctx.plot.line(slow[1], "EMA576")
    ctx.record.observe(均线差=spread)
    ctx.record.check(日期内=in_range, 快线上穿=entry, 均线差为正=spread > 0, 中线下穿=exit_signal)
    if ctx.position.active:
        if exit_signal:
            return ctx.trade.exit_long(reason="EMA144 下穿 EMA576")
    elif in_range and entry and spread > 0:
        return ctx.trade.enter_long(reason="EMA36 上穿 EMA144 且均线差为正")
    return None
