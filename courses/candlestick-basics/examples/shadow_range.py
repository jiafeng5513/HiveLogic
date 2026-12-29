"""用整根振幅筛选长下影线，只标记已收盘的 K 线。"""

from hivelogic import IndicatorContext, Inputs, Shape, indicator


@indicator("长下影练习 · 振幅版", overlay=True, lookback=1)
def calculate(ctx: IndicatorContext[Inputs]) -> None:
    flags = [False] * len(ctx.bars)
    for i, bar in enumerate(ctx.bars.closed):
        body = abs(bar.close - bar.open)
        lower = min(bar.open, bar.close) - bar.low
        upper = bar.high - max(bar.open, bar.close)
        eligible = body > 0 and upper <= body
        span = bar.high - bar.low
        flags[i] = (eligible and 3 * lower > 2 * span)
    ctx.plot.marker(flags, "超过全长三分之二", shape=Shape.DIAMOND)
