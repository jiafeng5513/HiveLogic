"""带孕线的工具箱练习。仅在组合末根收盘后标记外形，不判断趋势。"""

from hivelogic import Bar, Bool, IndicatorContext, Inputs, Position, Shape, indicator


class Params(Inputs):
    show_harami = Bool(True, label="显示包孕外形")
    show_single = Bool(True, label="显示单根十字线")


def engulf(a: Bar, b: Bar, strict: bool) -> bool:
    # 一涨一跌，排除开收相等。
    if (a.close - a.open) * (b.close - b.open) >= 0:
        return False
    left, right = sorted((a.open, a.close))
    low, high = sorted((b.open, b.close))
    if strict:
        return low < left and high > right
    return low <= left and high >= right


def midpoint(a: Bar, b: Bar, gap: bool) -> bool:
    mid = (a.open + a.close) / 2
    if a.close > a.open:
        return b.open >= a.close and (not gap or b.open > a.high) and a.open < b.close < mid
    if a.close < a.open:
        return b.open <= a.close and (not gap or b.open < a.low) and mid < b.close < a.open
    return False


def doji(bar: Bar, percent: int) -> bool:
    span = bar.high - bar.low
    body = abs(bar.close - bar.open)
    return span > 0 and 100 * body <= percent * span


def star(a: Bar, b: Bar, c: Bar, percent: int) -> bool:
    first = abs(a.close - a.open)
    if first == 0 or 100 * abs(b.close - b.open) > percent * first:
        return False
    mid = (a.open + a.close) / 2
    if a.close < a.open:
        return max(b.open, b.close) <= a.close and c.close > c.open and c.close > mid
    return min(b.open, b.close) >= a.close and c.close < c.open and c.close < mid


def classify(a: Bar, b: Bar, opposite: bool):
    left, right = sorted((a.open, a.close))
    low, high = sorted((b.open, b.close))
    inside = b.low > a.low and b.high < a.high
    contained = left < low and high < right
    small = 2 * (high - low) <= right - left
    cross = contained and high == low
    different = (a.close - a.open) * (b.close - b.open) < 0
    ordinary = contained and small and not cross and (different or not opposite)
    return ordinary, cross, inside


@indicator("带孕线的工具箱练习", overlay=True, lookback=2)
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars = ctx.bars.closed
    engulf_flags = [False] * len(ctx.bars)
    for i in range(1, len(bars)):
        engulf_flags[i] = engulf(bars[i - 1], bars[i], True)
    ctx.plot.marker(engulf_flags, "吞没", shape=Shape.DOT,
                    position=Position.BELOW_BAR)

    midpoint_flags = [False] * len(ctx.bars)
    for i in range(1, len(bars)):
        midpoint_flags[i] = midpoint(bars[i - 1], bars[i], True)
    ctx.plot.marker(midpoint_flags, "穿过中点", shape=Shape.SQUARE,
                    position=Position.BELOW_BAR)

    doji_flags = [False] * len(ctx.bars)
    for i in range(0, len(bars)):
        doji_flags[i] = ctx.inputs.show_single and doji(bars[i], 10)
    ctx.plot.marker(doji_flags, "十字", shape=Shape.DIAMOND,
                    position=Position.ABOVE_BAR)

    stars_flags = [False] * len(ctx.bars)
    for i in range(2, len(bars)):
        stars_flags[i] = star(bars[i - 2], bars[i - 1], bars[i], 30)
    ctx.plot.marker(stars_flags, "星形组合", shape=Shape.TRIANGLE_UP,
                    position=Position.TOP)

    flags = [False] * len(ctx.bars)
    for i in range(1, len(bars)):
        ordinary, cross, _ = classify(bars[i-1], bars[i], False)
        flags[i] = ctx.inputs.show_harami and (ordinary or cross)
    ctx.plot.marker(flags, "包孕外形", shape=Shape.CROSS, position=Position.BOTTOM)
