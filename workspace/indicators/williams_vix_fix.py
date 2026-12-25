"""
CM Williams Vix Fix.

Reference: docs/pine_scripts/indicators/CM_Williams_Vix_Fix.pine
"""

from __future__ import annotations

from hivelogic import Bool, Float, IndicatorContext, Inputs, Int, indicator
from hivelogic.ta import highest, lowest, sma, stdev


class Params(Inputs):
    pd = Int(22, min=1, label="LookBack Period Stdev High")
    bbl = Int(20, min=1, label="Bollinger Band Length")
    mult = Float(2.0, min=1.0, max=5.0, label="BB Stdev Up")
    lb = Int(50, min=1, label="Look Back Period Percentile High")
    ph = Float(0.85, min=0.01, max=1.0, label="Highest Percentile")
    pl = Float(1.01, min=0.01, label="Lowest Percentile")
    hp = Bool(False, label="Show High Range")
    sd = Bool(False, label="Show Standard Deviation Line")


@indicator("Williams Vix Fix", short_name="WVF", overlay=False,
           lookback=(79, Params.pd, Params.bbl, Params.lb))
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars, p = ctx.bars, ctx.inputs
    pd = p.pd
    bbl = p.bbl
    mult = p.mult
    lb = p.lb
    ph = p.ph
    pl = p.pl
    show_hp = p.hp
    show_sd = p.sd

    closes = [b.close for b in bars]
    lows = [b.low for b in bars]
    n = len(bars)

    hh = highest(closes, pd)
    wvf: list[float | None] = []
    for i, peak in enumerate(hh):
        if peak is None or peak == 0:
            wvf.append(None)
        else:
            wvf.append((peak - lows[i]) / peak * 100.0)

    s_dev = [None if s is None else mult * s for s in stdev(wvf, bbl)]
    mid = sma(wvf, bbl)
    upper_band = [
        None if m is None or s is None else m + s for m, s in zip(mid, s_dev)
    ]

    range_high_raw = highest(wvf, lb)
    range_low_raw = lowest(wvf, lb)
    range_high = [
        None if v is None else v * ph for v in range_high_raw
    ]
    range_low = [
        None if v is None else v * pl for v in range_low_raw
    ]

    wvf_color: list[str | None] = []
    for value, ceiling, high in zip(wvf, upper_band, range_high):
        if value is None:
            wvf_color.append(None)
            continue
        hot = (ceiling is not None and value >= ceiling) or (high is not None and value >= high)
        wvf_color.append("#00e676" if hot else "#787b86")

    if not show_hp:
        range_high = [None] * n
        range_low = [None] * n
    if not show_sd:
        upper_band = [None] * n

    ctx.plot.histogram(wvf, "Williams Vix Fix", key="wvf", color=wvf_color, fallback="#00e676", width=4)
    ctx.plot.line(range_high, "Range High", key="rangeHigh", color="#ff9800", width=2)
    ctx.plot.line(range_low, "Range Low", key="rangeLow", color="#ff9800", width=2)
    ctx.plot.line(upper_band, "Upper Band", key="upperBand", color="#00bcd4", width=2)
