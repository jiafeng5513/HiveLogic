"""早晨之星与黄昏之星练习。仅在组合末根收盘后标记外形，不判断趋势。"""

from hivelogic import Bar, Int, IndicatorContext, Inputs, Position, Shape, indicator


class Params(Inputs):
    percent = Int(30, min=0, max=100, label="中间实体最多占首根的百分比")


def star(a: Bar, b: Bar, c: Bar, percent: int) -> bool:
    first = abs(a.close - a.open)
    if first == 0 or 100 * abs(b.close - b.open) > percent * first:
        return False
    mid = (a.open + a.close) / 2
    if a.close < a.open:
        return max(b.open, b.close) <= a.close and c.close > c.open and c.close > mid
    return min(b.open, b.close) >= a.close and c.close < c.open and c.close < mid


@indicator("早晨之星与黄昏之星练习", overlay=True, lookback=2)
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars = ctx.bars.closed
    stars_flags = [False] * len(ctx.bars)
    for i in range(2, len(bars)):
        stars_flags[i] = star(bars[i - 2], bars[i - 1], bars[i], ctx.inputs.percent)
    ctx.plot.marker(stars_flags, "星形组合", shape=Shape.TRIANGLE_UP,
                    position=Position.TOP)
