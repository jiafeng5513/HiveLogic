"""逐根读开收，未收盘位置保持空白。"""
from hivelogic import IndicatorContext, Inputs, Position, Shape, indicator


@indicator("开收方向练习", overlay=True, lookback=1)
def calculate(ctx: IndicatorContext[Inputs]) -> None:
    up = [False] * len(ctx.bars)
    down = [False] * len(ctx.bars)
    flat = [False] * len(ctx.bars)
    for i, bar in enumerate(ctx.bars.closed):
        change = bar.close - bar.open
        up[i] = change > 0
        down[i] = change < 0
        flat[i] = change == 0
    ctx.plot.marker(up, "收高", shape=Shape.TRIANGLE_UP, position=Position.BELOW_BAR)
    ctx.plot.marker(down, "收低", shape=Shape.TRIANGLE_DOWN, position=Position.ABOVE_BAR)
    ctx.plot.marker(flat, "开收相等", shape=Shape.DIAMOND, position=Position.TOP)
