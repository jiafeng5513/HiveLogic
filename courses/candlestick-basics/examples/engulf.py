"""吞没形态练习。仅在组合末根收盘后标记外形，不判断趋势。"""

from hivelogic import Bar, Bool, IndicatorContext, Inputs, Position, Shape, indicator


class Params(Inputs):
    strict = Bool(True, label="实体两端必须超出")


def engulf(a: Bar, b: Bar, strict: bool) -> bool:
    # 一涨一跌，排除开收相等。
    if (a.close - a.open) * (b.close - b.open) >= 0:
        return False
    left, right = sorted((a.open, a.close))
    low, high = sorted((b.open, b.close))
    if strict:
        return low < left and high > right
    return low <= left and high >= right


@indicator("吞没形态练习", overlay=True, lookback=1)
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars = ctx.bars.closed
    engulf_flags = [False] * len(ctx.bars)
    for i in range(1, len(bars)):
        engulf_flags[i] = engulf(bars[i - 1], bars[i], ctx.inputs.strict)
    ctx.plot.marker(engulf_flags, "吞没", shape=Shape.DOT,
                    position=Position.BELOW_BAR)
