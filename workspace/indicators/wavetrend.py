"""
WaveTrend oscillator (LazyBear).

Reference: docs/pine_scripts/indicators/WaveTrend.pine
@author LazyBear — keep attribution when redistributing.
"""

from __future__ import annotations

from hivelogic import IndicatorContext, Inputs, Int, indicator
from hivelogic.ta import ema, sma


class Params(Inputs):
    channelLength = Int(10, min=1, label="Channel Length")
    averageLength = Int(21, min=1, label="Average Length")
    obLevel1 = Int(60, label="Over Bought Level 1")
    obLevel2 = Int(53, label="Over Bought Level 2")
    osLevel1 = Int(-60, label="Over Sold Level 1")
    osLevel2 = Int(-53, label="Over Sold Level 2")


@indicator("WaveTrend", short_name="WT", overlay=False, lookback=(44, Params.channelLength, Params.averageLength))
def calculate(ctx: IndicatorContext[Params]) -> None:
    p = ctx.inputs
    n1, n2 = p.channelLength, p.averageLength
    ap = [(bar.high + bar.low + bar.close) / 3.0 for bar in ctx.bars]
    esa = ema(ap, n1)
    abs_dev: list[float | None] = []
    for i, price in enumerate(ap):
        seed = esa[i]
        abs_dev.append(None if seed is None else abs(price - seed))
    d = ema(abs_dev, n1)

    ci: list[float | None] = []
    for i, price in enumerate(ap):
        esa_i = esa[i]
        d_i = d[i]
        if esa_i is None or d_i is None or d_i == 0:
            ci.append(None)
        else:
            ci.append((price - esa_i) / (0.015 * d_i))

    wt1 = ema(ci, n2)
    wt2 = sma(wt1, 4)
    hist: list[float | None] = []
    for a, b in zip(wt1, wt2):
        if a is None or b is None:
            hist.append(None)
        else:
            hist.append(a - b)

    ctx.plot.line(wt1, "WT1", key="wt1", color="#4caf50", width=1.5)
    ctx.plot.dots(wt2, "WT2", key="wt2", color="#ef5350", width=2)
    ctx.plot.area(hist, "WT1-WT2", key="hist", color="#2196f3", opacity=0.2)
    ctx.plot.level(0, "Zero")
    for level in (p.obLevel1, p.obLevel2, p.osLevel1, p.osLevel2):
        ctx.plot.level(level)
