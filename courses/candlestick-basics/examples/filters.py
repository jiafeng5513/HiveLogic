"""固定三个历史位置，逐项开关长下影、前低和量能条件。"""

from hivelogic import Bool, IndicatorContext, Inputs, Shape, indicator


class Params(Inputs):
    shape = Bool(True, label="要求长下影")
    level = Bool(True, label="要求靠近前低")
    volume = Bool(True, label="要求放量")


@indicator("条件组合练习", lookback=3)
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars = ctx.bars.closed
    keep = [False] * len(ctx.bars)
    for i in range(3, len(bars)):
        bar = bars[i]
        prior = [bars[j] for j in range(i - 3, i)]
        body = abs(bar.close - bar.open)
        lower = min(bar.open, bar.close) - bar.low
        upper = bar.high - max(bar.open, bar.close)
        shape = body > 0 and lower >= 2 * body and upper <= body
        near = abs(bar.low - min(b.low for b in prior)) <= 1
        volumes = [b.volume for b in prior]
        high = min(volumes) > 0 and bar.volume > 0 and 2 * bar.volume >= sum(volumes)
        keep[i] = (
            (not ctx.inputs.shape or shape)
            and (not ctx.inputs.level or near)
            and (not ctx.inputs.volume or high)
        )
    ctx.plot.marker(keep, "保留样本", shape=Shape.DOT)
