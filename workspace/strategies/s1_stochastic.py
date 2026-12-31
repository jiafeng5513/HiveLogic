# SPDX-License-Identifier: MPL-2.0
# Signal study adapted from HowTo.pine, © Peter_O. https://mozilla.org/MPL/2.0/
"""Only the two stochastic conditions. No leveraged orders or pyramiding."""

from hivelogic import StrategyContext, strategy
from hivelogic.ta import crossover, crossunder, highest, lowest, sma


@strategy("S1 随机指标交叉（仅记录信号）", warmup=18)
def on_bar(ctx: StrategyContext) -> None:
    # Two adjacent D values require 13 + (4 - 1) + (3 - 1) + 1 bars.
    bars = ctx.bars[-19:]
    highs = highest(bars.high, 13)
    lows = lowest(bars.low, 13)
    raw = [
        100 * (bar.close - lo) / (hi - lo)
        if hi is not None and lo is not None and hi > lo else None
        for bar, hi, lo in zip(bars, highs, lows)
    ]
    k = sma(raw, 4)
    d = sma(k, 3)
    up = crossover(k, d)[-1]
    down = crossunder(k, d)[-1]
    value = k[-1]
    ctx.record.observe(K=value, D=d[-1])
    ctx.record.check(
        上穿=up, 下穿=down,
        多头信号=None if value is None else up and value < 80,
        空头信号=None if value is None else down and value > 20,
    )
