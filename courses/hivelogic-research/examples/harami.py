"""判定实体、全幅和背景。方向标记只表示候选。"""
from hivelogic import Bar, Bool, IndicatorContext, Inputs, Position, Shape, indicator


class Params(Inputs):
    opposite = Bool(False, label="普通孕线要求异色")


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


def direction(bars, i: int) -> int:
    # 总共需要四根背景线和两根形态线。
    if i < 5:
        return 0
    a = bars[i - 1]
    prior = bars[i - 5:i - 1]
    change = prior[-1].close - prior[0].close
    if abs(a.close - a.open) <= max(abs(x.close - x.open) for x in prior):
        return 0
    if change < 0 and a.close < a.open:
        return 1
    if change > 0 and a.close > a.open:
        return -1
    return 0


@indicator("孕线与内包日练习", overlay=True, lookback=5)
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars = ctx.bars.closed
    ordinary, cross, inside, bull, bear = [[False] * len(ctx.bars) for _ in range(5)]
    for i in range(1, len(bars)):
        ordinary[i], cross[i], inside[i] = classify(bars[i-1], bars[i], ctx.inputs.opposite)
        side = direction(bars, i)
        bull[i] = (ordinary[i] or cross[i]) and side == 1
        bear[i] = (ordinary[i] or cross[i]) and side == -1
    ctx.plot.marker(ordinary, "普通包孕", shape=Shape.DOT, position=Position.TOP)
    ctx.plot.marker(cross, "十字孕线", shape=Shape.DIAMOND, position=Position.TOP)
    ctx.plot.marker(inside, "全幅内包", shape=Shape.SQUARE, position=Position.BOTTOM)
    ctx.plot.marker(bull, "看涨候选", shape=Shape.TRIANGLE_UP, position=Position.BELOW_BAR)
    ctx.plot.marker(bear, "看跌候选", shape=Shape.TRIANGLE_DOWN, position=Position.ABOVE_BAR)
