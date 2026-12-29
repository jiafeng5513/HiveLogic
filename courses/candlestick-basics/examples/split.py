"""样本外复查。仅使用已收盘行情。"""

from hivelogic import Bar, Bars, IndicatorContext, Inputs, Int, Shape, indicator


class Params(Inputs):
    size = Int(24, min=8, max=600, label="总根数（奇数舍去最早一根）")
    ratio = Int(3, min=1, max=10, label="冻结倍数")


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


@indicator("样本外复查练习", lookback=Params.size)
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars = ctx.bars.closed
    n = ctx.inputs.size // 2
    start = len(bars) - 2 * n
    flags = [False] * len(ctx.bars)
    rows = []
    if start < 0:
        rows.append(["历史不足", f"需 {2*n} 根", "—"])
    else:
        for label, first in (("A", start), ("B", start + n)):
            total = count = 0
            for i in range(first, first + n):
                flags[i] = matches(bars[i], ctx.inputs.ratio)
                if i >= first + 3 and flags[i - 3]:
                    total += 1
                    count += int(broken(bars, i))
            rows.append([label, str(total), rate(count, total)])
    ctx.plot.marker(flags, "段内候选", shape=Shape.DOT)
    ctx.draw.table(["分段", "有效命中", "跌破 / 有效"], rows)
