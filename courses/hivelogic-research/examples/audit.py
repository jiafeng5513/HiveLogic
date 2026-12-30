"""第一次独立研究。仅使用已收盘行情。"""

from hivelogic import Bar, Bars, IndicatorContext, Inputs, Int, Shape, indicator


class Params(Inputs):
    size = Int(12, min=4, max=300, label="窗口根数")
    ratio = Int(2, min=1, max=10, label="下影线倍数")


def matches(bar: Bar, ratio: int) -> bool:
    body = abs(bar.close - bar.open)
    lower = min(bar.open, bar.close) - bar.low
    upper = bar.high - max(bar.open, bar.close)
    return body > 0 and lower >= ratio * body and upper <= body


def broken(bars: Bars, end: int) -> bool:
    # 在第三根收盘才结算，结果记在 end，不能画回观察根。
    return min(bars[j].low for j in range(end - 2, end + 1)) < bars[end - 3].low


def rate(count: int, total: int) -> str:
    return f"{count}/{total} ({count / total:.1%})" if total else "无样本"


@indicator("第一次独立研究练习", lookback=Params.size)
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars = ctx.bars.closed
    start = max(0, len(bars) - ctx.inputs.size)
    rows = []
    flags = [False] * len(ctx.bars)
    total = count = 0
    for i in range(start, len(bars)):
        if not matches(bars[i], ctx.inputs.ratio):
            continue
        flags[i] = True
        status = "待定"
        if i + 3 < len(bars):
            fell = broken(bars, i + 3)
            total += 1
            count += int(fell)
            status = "跌破" if fell else "未破"
        rows.append([str(len(bars) - 1 - i), str(bars[i].low), status])
    pending = len(rows) - total
    summary = ["全窗", f"待定 {pending}", rate(count, total)]
    ctx.plot.marker(flags, "观察根", shape=Shape.DOT)
    ctx.draw.table(["距末根", "低点", "三根结果"], rows[-6:] + [summary])
