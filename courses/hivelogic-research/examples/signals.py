"""从指标到策略。仅使用已收盘行情。"""

from hivelogic import Bar, IndicatorContext, Inputs, Int, Shape, indicator


class Params(Inputs):
    ratio = Int(2, min=1, max=10, label="下影线倍数")


def matches(bar: Bar, ratio: int) -> bool:
    body = abs(bar.close - bar.open)
    lower = min(bar.open, bar.close) - bar.low
    upper = bar.high - max(bar.open, bar.close)
    return body > 0 and lower >= ratio * body and upper <= body


@indicator("从指标到策略练习", lookback=1)
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars = ctx.bars.closed
    flags = [False] * len(ctx.bars)
    for i, bar in enumerate(bars):
        flags[i] = matches(bar, ctx.inputs.ratio)
    ctx.plot.marker(flags, "原始候选（未检查仓位）", shape=Shape.DOT)
