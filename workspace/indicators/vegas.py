"""Vegas Tunnel — five EMAs and two filled bands."""

from hivelogic import IndicatorContext, Inputs, Int, indicator
from hivelogic.ta import ema


class Params(Inputs):
    ema_filter = Int(12, min=1, label="EMA Filter")
    ema_mid_1 = Int(144, min=1, label="EMA Mid 1")
    ema_mid_2 = Int(169, min=1, label="EMA Mid 2")
    ema_long_1 = Int(576, min=1, label="EMA Long 1")
    ema_long_2 = Int(676, min=1, label="EMA Long 2")


@indicator("Vegas", lookback=(
    Params.ema_filter, Params.ema_mid_1, Params.ema_mid_2, Params.ema_long_1, Params.ema_long_2,
))
def calculate(ctx: IndicatorContext[Params]) -> None:
    p = ctx.inputs
    close = list(ctx.bars.close)
    mid, long = "#4fc3f7", "#ab47bc"
    ctx.plot.line(ema(close, p.ema_filter), "Filter", key="ema_filter", color="#f0c14a", width=1.5)
    m1 = ctx.plot.line(ema(close, p.ema_mid_1), "Mid 1", key="ema_mid_1", color=mid)
    m2 = ctx.plot.line(ema(close, p.ema_mid_2), "Mid 2", key="ema_mid_2", color=mid)
    l1 = ctx.plot.line(ema(close, p.ema_long_1), "Long 1", key="ema_long_1", color=long)
    l2 = ctx.plot.line(ema(close, p.ema_long_2), "Long 2", key="ema_long_2", color=long)
    ctx.plot.fill(m1, m2, color=mid, opacity=0.18)
    ctx.plot.fill(l1, l2, color=long, opacity=0.18)
