"""
ADX and DI.

Reference: docs/pine_scripts/indicators/ADXandDI.pine
Copyright (c) BeikabuOyaji — Mozilla Public License 2.0
https://mozilla.org/MPL/2.0/

Uses ``rma(..., seed="zero")`` for the Wilder sum-form smoothers in that script.
ADX itself is ``sma(DX, length)`` here (not SMA-seeded ``ta.adx``).
"""

from __future__ import annotations

from hivelogic import IndicatorContext, Inputs, Int, indicator
from hivelogic.ta import rma, sma


class Params(Inputs):
    length = Int(14, min=1, label="Length")
    threshold = Int(20, min=0, label="Threshold")


@indicator("ADX and DI", short_name="ADX", overlay=False, lookback=(39, Params.length))
def calculate(ctx: IndicatorContext[Params]) -> None:
    length = ctx.inputs.length
    n = len(ctx.bars)
    highs = [bar.high for bar in ctx.bars]
    lows = [bar.low for bar in ctx.bars]
    closes = [bar.close for bar in ctx.bars]

    true_range: list[float | None] = [None] * n
    dm_plus: list[float | None] = [None] * n
    dm_minus: list[float | None] = [None] * n

    if n:
        true_range[0] = highs[0] - lows[0]
        dm_plus[0] = dm_minus[0] = 0.0

    for i in range(1, n):
        up = highs[i] - highs[i - 1]
        down = lows[i - 1] - lows[i]
        true_range[i] = max(
            highs[i] - lows[i],
            abs(highs[i] - closes[i - 1]),
            abs(lows[i] - closes[i - 1]),
        )
        dm_plus[i] = max(up, 0.0) if up > down else 0.0
        dm_minus[i] = max(down, 0.0) if down > up else 0.0

    sm_tr = rma(true_range, length, seed="zero")
    sm_plus = rma(dm_plus, length, seed="zero")
    sm_minus = rma(dm_minus, length, seed="zero")

    di_plus: list[float | None] = []
    di_minus: list[float | None] = []
    dx: list[float | None] = []
    for i in range(n):
        tr = sm_tr[i]
        p = sm_plus[i]
        m = sm_minus[i]
        if tr is None or tr == 0 or p is None or m is None:
            di_plus.append(None)
            di_minus.append(None)
            dx.append(None)
            continue
        dip = p / tr * 100.0
        dim = m / tr * 100.0
        di_plus.append(dip)
        di_minus.append(dim)
        denom = dip + dim
        if denom == 0:
            dx.append(None)
        else:
            dx.append(abs(dip - dim) / denom * 100.0)

    adx = sma(dx, length)
    ctx.plot.line(di_plus, "DI+", key="diPlus", color="#4caf50", width=1.5)
    ctx.plot.line(di_minus, "DI-", key="diMinus", color="#ef5350", width=1.5)
    ctx.plot.line(adx, "ADX", key="adx", color="#1a237e", width=2)
    ctx.plot.level(ctx.inputs.threshold, "Threshold")
