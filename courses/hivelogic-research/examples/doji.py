"""十字线练习。仅在组合末根收盘后标记外形，不判断趋势。"""

from hivelogic import Bar, Int, IndicatorContext, Inputs, Position, Shape, indicator


class Params(Inputs):
    percent = Int(10, min=0, max=50, label="实体最多占振幅的百分比")


def doji(bar: Bar, percent: int) -> bool:
    span = bar.high - bar.low
    body = abs(bar.close - bar.open)
    return span > 0 and 100 * body <= percent * span


@indicator("十字线练习", overlay=True, lookback=0)
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars = ctx.bars.closed
    doji_flags = [False] * len(ctx.bars)
    for i in range(0, len(bars)):
        doji_flags[i] = doji(bars[i], ctx.inputs.percent)
    ctx.plot.marker(doji_flags, "十字", shape=Shape.DIAMOND,
                    position=Position.ABOVE_BAR)
