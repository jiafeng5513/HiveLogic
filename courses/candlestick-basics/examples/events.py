"""检验一个问题。仅使用已收盘行情。"""

from hivelogic import Bar, Bars, IndicatorContext, Inputs, Int, Position, Shape, indicator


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


@indicator("检验一个问题练习", lookback=Params.size)
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars = ctx.bars.closed
    start = max(0, len(bars) - ctx.inputs.size)
    flags = [False] * len(ctx.bars)
    results = [False] * len(ctx.bars)
    totals = [0, 0]
    losses = [0, 0]
    for i in range(start, len(bars)):
        flags[i] = matches(bars[i], ctx.inputs.ratio)
        if i < start + 3:
            continue
        group = int(flags[i - 3])
        totals[group] += 1
        fell = broken(bars, i)
        losses[group] += int(fell)
        results[i] = bool(group and fell)
    ctx.plot.marker(flags, "候选", shape=Shape.DOT)
    ctx.plot.marker(results, "候选三根内跌破", shape=Shape.SQUARE, position=Position.ABOVE_BAR)
    ctx.draw.table(["分组", "跌破 / 有效", "待定"], [
        ["命中", rate(losses[1], totals[1]), str(sum(flags) - totals[1])],
        ["未命中", rate(losses[0], totals[0]), str(len(bars) - start - sum(flags) - totals[0])],
    ])
