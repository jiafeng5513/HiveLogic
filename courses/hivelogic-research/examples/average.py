"""对照观察根之前的端点方向与简单均线斜率。"""

from hivelogic import IndicatorContext, Inputs, Int, Shape, indicator
from hivelogic.ta import sma


class Params(Inputs):
    gap = Int(3, min=1, max=60, label="端点间隔")
    length = Int(2, min=2, max=60, label="均线长度")


# 两项参数最大为 60，另需前一根。
@indicator("端点与均线练习", lookback=61)
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars = ctx.bars.closed
    gap = ctx.inputs.gap
    length = ctx.inputs.length
    line = sma(list(bars.close), length)
    opposite = [False] * len(ctx.bars)
    for i in range(max(gap, length) + 1, len(bars)):
        recent, prior = line[i - 1], line[i - 2]
        if recent is None or prior is None:
            continue
        change = bars[i - 1].close - bars[i - 1 - gap].close
        opposite[i] = change * (recent - prior) < 0
    # 未收盘位置留空，不把当前均线值用于此前方向判断。
    line.extend([None] * (len(ctx.bars) - len(bars)))
    ctx.plot.line(line, "收盘均线")
    ctx.plot.marker(opposite, "此前方向相反", shape=Shape.DIAMOND)
