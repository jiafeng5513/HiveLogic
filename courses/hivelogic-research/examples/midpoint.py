"""乌云盖顶与刺透形态练习。仅在组合末根收盘后标记外形，不判断趋势。"""

from hivelogic import Bar, Bool, IndicatorContext, Inputs, Position, Shape, indicator


class Params(Inputs):
    gap = Bool(True, label="开盘必须越过前高或前低")


def midpoint(a: Bar, b: Bar, gap: bool) -> bool:
    mid = (a.open + a.close) / 2
    if a.close > a.open:
        return b.open >= a.close and (not gap or b.open > a.high) and a.open < b.close < mid
    if a.close < a.open:
        return b.open <= a.close and (not gap or b.open < a.low) and mid < b.close < a.open
    return False


@indicator("乌云盖顶与刺透形态练习", overlay=True, lookback=1)
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars = ctx.bars.closed
    midpoint_flags = [False] * len(ctx.bars)
    for i in range(1, len(bars)):
        midpoint_flags[i] = midpoint(bars[i - 1], bars[i], ctx.inputs.gap)
    ctx.plot.marker(midpoint_flags, "穿过中点", shape=Shape.SQUARE,
                    position=Position.BELOW_BAR)
