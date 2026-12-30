"""以此前 N 根为分母。零量可能代表缺测，整个窗口跳过。"""

from hivelogic import IndicatorContext, Inputs, Int, Shape, indicator


class Params(Inputs):
    period = Int(3, min=1, max=100, label="基准根数")
    percent = Int(150, min=1, max=1000, label="至少为此前均量的百分比")


@indicator("相对成交量练习", lookback=Params.period)
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars = ctx.bars.closed
    n = ctx.inputs.period
    high = [False] * len(ctx.bars)
    for i in range(n, len(bars)):
        prior = [bars[j].volume for j in range(i - n, i)]
        current = bars[i].volume
        if current <= 0 or min(prior) <= 0:
            continue
        high[i] = current * n * 100 >= ctx.inputs.percent * sum(prior)
    ctx.plot.marker(high, "达到量能门槛", shape=Shape.SQUARE)
