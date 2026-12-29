"""用此前 N 根已收盘行情画前高和前低，按价格单位检查距离。"""

from hivelogic import Color, IndicatorContext, Inputs, Int, Shape, indicator


class Params(Inputs):
    period = Int(3, min=1, max=100, label="回看根数")
    distance = Int(1, min=0, max=10000, label="距前低最多几个价格单位")


@indicator("前期高低点练习", lookback=Params.period)
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars = ctx.bars.closed
    n = ctx.inputs.period
    lows: list[float | None] = [None] * len(ctx.bars)
    highs: list[float | None] = [None] * len(ctx.bars)
    near = [False] * len(ctx.bars)
    for i in range(n, len(bars)):
        floor = min(bars[j].low for j in range(i - n, i))
        ceiling = max(bars[j].high for j in range(i - n, i))
        lows[i] = floor
        highs[i] = ceiling
        near[i] = abs(bars[i].low - floor) <= ctx.inputs.distance
    ctx.plot.line(lows, "前低", color=Color.BLUE)
    ctx.plot.line(highs, "前高", color=Color.YELLOW)
    ctx.plot.marker(near, "靠近前低", shape=Shape.DOT)
