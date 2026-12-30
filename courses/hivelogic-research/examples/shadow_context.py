"""按观察根之前的两次收盘分类。标记描述过去，不预测后续方向。"""

from hivelogic import Color, IndicatorContext, Inputs, Int, Shape, indicator


class Params(Inputs):
    period = Int(7, min=1, max=30, label="此前两次收盘相隔的根数")


# 最大间隔 30 根，另需前一根，共需 31 根历史。每个位置仍按实际参数检查。
@indicator("长下影练习 · 趋势版", overlay=True, lookback=31)
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars = ctx.bars.closed
    n = ctx.inputs.period
    down = [False] * len(ctx.bars)
    up = [False] * len(ctx.bars)
    flat = [False] * len(ctx.bars)

    for i in range(n + 1, len(bars)):
        bar = bars[i]
        body = abs(bar.close - bar.open)
        lower = min(bar.open, bar.close) - bar.low
        upper = bar.high - max(bar.open, bar.close)
        if not (body > 0 and lower >= 2 * body and upper <= body):
            continue

        recent = bars[i - 1].close
        earlier = bars[i - 1 - n].close
        down[i] = recent < earlier
        up[i] = recent > earlier
        flat[i] = recent == earlier

    ctx.plot.marker(down, "下行后长下影", shape=Shape.DOT, color=Color.BLUE)
    ctx.plot.marker(up, "上行后长下影", shape=Shape.SQUARE, color=Color.YELLOW)
    ctx.plot.marker(flat, "持平后长下影", shape=Shape.DIAMOND, color=Color.GREEN)
