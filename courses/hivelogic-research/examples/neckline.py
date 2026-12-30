"""给定两个锚点和右肩确认时刻，只处理连续的小时线。"""
from hivelogic import Bool, IndicatorContext, Inputs, Int, Position, Shape, indicator


class Params(Inputs):
    first = Int(1704081600, min=0, label="第一锚点 UTC 秒")
    gap = Int(4, min=1, max=60, label="两锚点相距小时")
    wait = Int(3, min=1, max=60, label="第二锚点至右肩确认根的小时数")
    inverse = Bool(False, label="头肩底向上检查")


@indicator("已知颈线练习", overlay=True, lookback=121)
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars = ctx.bars.closed
    n = len(ctx.bars)
    touch, beyond, broken, recovered = [[False] * n for _ in range(4)]
    line: list[float | None] = [None] * n
    start = ctx.inputs.first * 1000
    gap = ctx.inputs.gap
    up = ctx.inputs.inverse
    origin = None
    crossed = False
    for i, bar in enumerate(bars):
        if bars.timeframe != "1h":
            break
        if bar.time == start:
            origin = i
        if origin is None:
            continue
        t = i - origin
        if bar.time != start + t * 3600000:
            break
        if t <= gap + ctx.inputs.wait:
            continue
        a, b = bars[origin], bars[origin + gap]
        p = a.high if up else a.low
        q = b.high if up else b.low
        level = p + (q - p) * t / gap
        line[i] = level
        touch[i] = bar.low <= level <= bar.high
        beyond[i] = bar.high > level if up else bar.low < level
        outside = bar.close > level if up else bar.close < level
        back = bar.close < level if up else bar.close > level
        if not crossed and outside:
            broken[i] = True
            crossed = True
        elif crossed and back:
            recovered[i] = True
            break  # 本题仅跟踪第一次收破及随后的第一次收复
    ctx.plot.line(line, "已知颈线")
    ctx.plot.marker(touch, "触及", shape=Shape.DOT, position=Position.BOTTOM)
    ctx.plot.marker(beyond, "盘中越界", shape=Shape.DIAMOND, position=Position.TOP)
    ctx.plot.marker(broken, "首次收破", shape=Shape.SQUARE, position=Position.BELOW_BAR)
    ctx.plot.marker(recovered, "首次收复", shape=Shape.CROSS, position=Position.ABOVE_BAR)
