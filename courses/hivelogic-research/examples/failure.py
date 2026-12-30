"""记录每个入选样本之后三个已收盘时段的首次事件。"""

from hivelogic import Bar, IndicatorContext, Inputs, Position, Shape, indicator


def selected(bar: Bar, prior: list[Bar]) -> bool:
    body = abs(bar.close - bar.open)
    lower = min(bar.open, bar.close) - bar.low
    upper = bar.high - max(bar.open, bar.close)
    volumes = [b.volume for b in prior]
    return (
        body > 0 and lower >= 2 * body and upper <= body
        and abs(bar.low - min(b.low for b in prior)) <= 1
        and min(volumes) > 0 and bar.volume > 0 and 2 * bar.volume >= sum(volumes)
    )


@indicator("三根失效观察", lookback=6)
def calculate(ctx: IndicatorContext[Inputs]) -> None:
    bars = ctx.bars.closed
    anchor = [False] * len(ctx.bars)
    touch = [False] * len(ctx.bars)
    breach = [False] * len(ctx.bars)
    below = [False] * len(ctx.bars)
    for i in range(3, len(bars)):
        anchor[i] = selected(bars[i], [bars[j] for j in range(i - 3, i)])
        # 在当前根收盘时回看各自仍有效的观察根，绝不回填过去。
        for j in range(max(3, i - 3), i):
            if not anchor[j]:
                continue
            level = bars[j].low
            prior = range(j + 1, i)
            if bars[i].low <= level and all(bars[k].low > level for k in prior):
                touch[i] = True
            if bars[i].low < level and all(bars[k].low >= level for k in prior):
                breach[i] = True
            if bars[i].close < level and all(bars[k].close >= level for k in prior):
                below[i] = True
    ctx.plot.marker(anchor, "观察根", shape=Shape.DOT)
    ctx.plot.marker(touch, "首次触及", shape=Shape.DIAMOND, position=Position.ABOVE_BAR)
    ctx.plot.marker(breach, "首次跌破", shape=Shape.CROSS, position=Position.BOTTOM)
    ctx.plot.marker(below, "首次收在下方", shape=Shape.SQUARE, position=Position.TOP)
