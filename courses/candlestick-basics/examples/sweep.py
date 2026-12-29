"""参数实验。仅使用已收盘行情。"""

from hivelogic import Bar, Bars, IndicatorContext, Inputs, Int, Shape, indicator


class Params(Inputs):
    size = Int(12, min=4, max=300, label="窗口根数")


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


@indicator("参数实验练习", lookback=Params.size)
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars = ctx.bars.closed
    start = max(0, len(bars) - ctx.inputs.size)
    rows = []
    flags = [False] * len(ctx.bars)
    for ratio in (1, 2, 3, 5):
        hits = [i for i in range(start, len(bars)) if matches(bars[i], ratio)]
        valid = [i for i in hits if i + 3 < len(bars)]
        count = sum(broken(bars, i + 3) for i in valid)
        rows.append([str(ratio), str(len(hits)), str(len(hits) - len(valid)), rate(count, len(valid))])
        if ratio == 3:
            for i in hits:
                flags[i] = True
    ctx.plot.marker(flags, "三倍候选", shape=Shape.DIAMOND)
    ctx.draw.table(["倍数", "命中", "待定", "跌破 / 有效"], rows)
