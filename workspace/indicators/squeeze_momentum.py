"""
Squeeze Momentum Indicator [LazyBear].

Reference: docs/pine_scripts/indicators/SqueezeMomentumIndicator.pine
@author LazyBear — keep attribution when redistributing.

Note: the checked-in Pine uses `multKC` for BB width; this sample follows the
common LazyBear formula (`mult` for BB, `multKC` for KC).
"""

from __future__ import annotations

from hivelogic import Bool, Float, IndicatorContext, Inputs, Int, Position, Shape, indicator
from hivelogic.ta import highest, linreg, lowest, sma, stdev, true_range


class Params(Inputs):
    bbLength = Int(20, min=1, label="BB Length")
    bbMult = Float(2.0, min=0.1, label="BB MultFactor")
    kcLength = Int(20, min=1, label="KC Length")
    kcMult = Float(1.5, min=0.1, label="KC MultFactor")
    useTrueRange = Bool(True, label="Use TrueRange (KC)")


@indicator("Squeeze Momentum", short_name="SQZ", overlay=False,
           lookback=(39, Params.bbLength, Params.kcLength))
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars, p = ctx.bars, ctx.inputs
    length = p.bbLength
    mult = p.bbMult
    length_kc = p.kcLength
    mult_kc = p.kcMult
    use_tr = p.useTrueRange

    closes = [b.close for b in bars]
    highs = [b.high for b in bars]
    lows = [b.low for b in bars]
    n = len(bars)

    basis = sma(closes, length)
    dev = [None if s is None else mult * s for s in stdev(closes, length)]
    upper_bb = [
        None if b is None or d is None else b + d for b, d in zip(basis, dev)
    ]
    lower_bb = [
        None if b is None or d is None else b - d for b, d in zip(basis, dev)
    ]

    ma = sma(closes, length_kc)
    if use_tr:
        rng = true_range(highs, lows, closes)
    else:
        rng = [h - l for h, l in zip(highs, lows)]
    rangema = sma(rng, length_kc)
    upper_kc = [
        None if m is None or r is None else m + r * mult_kc for m, r in zip(ma, rangema)
    ]
    lower_kc = [
        None if m is None or r is None else m - r * mult_kc for m, r in zip(ma, rangema)
    ]

    hi = highest(highs, length_kc)
    lo = lowest(lows, length_kc)
    mid_sma = sma(closes, length_kc)
    # source - avg(avg(highest, lowest), sma(close))
    src: list[float | None] = []
    for i, (high, low, avg) in enumerate(zip(hi, lo, mid_sma)):
        if high is None or low is None or avg is None:
            src.append(None)
            continue
        mid_hl = (high + low) / 2.0
        mid = (mid_hl + avg) / 2.0
        src.append(closes[i] - mid)

    val = linreg(src, length_kc, 0)

    val_color: list[str | None] = []
    sqz_color: list[str | None] = []
    zero: list[float | None] = []
    prev = None
    for v, bb_top, bb_bottom, kc_top, kc_bottom in zip(val, upper_bb, lower_bb, upper_kc, lower_kc):
        if v is None or bb_top is None or bb_bottom is None or kc_top is None or kc_bottom is None:
            val_color.append(None)
            sqz_color.append(None)
            zero.append(None)
            prev = v
            continue

        sqz_on = bb_bottom > kc_bottom and bb_top < kc_top
        sqz_off = bb_bottom < kc_bottom and bb_top > kc_top
        no_sqz = (not sqz_on) and (not sqz_off)

        if v > 0:
            # lime if rising else green
            color = "#00e676" if prev is None or v > prev else "#00897b"
        else:
            # red if falling else maroon
            color = "#ef5350" if prev is None or v < prev else "#8b0000"
        val_color.append(color)

        # blue / black / gray
        if no_sqz:
            sqz_color.append("#2196f3")
        elif sqz_on:
            sqz_color.append("#000000")
        else:
            sqz_color.append("#787b86")
        zero.append(0.0)
        prev = v

    ctx.plot.histogram(val, "Momentum", key="val", color=val_color, fallback="#00e676", width=4)
    ctx.plot.marker([v is not None for v in zero], "Squeeze", key="zero", shape=Shape.CROSS,
                    position=Position.VALUE, at=0.0, color=sqz_color, fallback="#2196f3", width=2)
    ctx.plot.level(0)
