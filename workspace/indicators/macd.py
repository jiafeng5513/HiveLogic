"""
MACD with four-colour histogram (current timeframe only).

Reference: docs/pine_scripts/indicators/CM_MacD_Ult_MTF.pine
MTF / ``security()`` is intentionally omitted (see implementation plan 09 §8).
"""

from __future__ import annotations

from hivelogic import Bool, IndicatorContext, Inputs, Int, indicator
from hivelogic.ta import cross, ema, sma


class Params(Inputs):
    fastLength = Int(12, min=1, label="Fast Length")
    slowLength = Int(26, min=1, label="Slow Length")
    signalLength = Int(9, min=1, label="Signal Length")
    showMacd = Bool(True, label="Show MACD & Signal")
    showDots = Bool(True, label="Show Cross Dots")
    showHist = Bool(True, label="Show Histogram")
    macdColorChange = Bool(True, label="MACD Color on Signal Cross")
    histColorChange = Bool(True, label="Histogram 4 Colors")


@indicator("MACD", short_name="MACD", overlay=False,
           lookback=(59, Params.fastLength, Params.slowLength, Params.signalLength))
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars, p = ctx.bars, ctx.inputs
    fast = p.fastLength
    slow = p.slowLength
    signal_len = p.signalLength
    show_macd = p.showMacd
    show_dots = p.showDots
    show_hist = p.showHist
    macd_color_change = p.macdColorChange
    hist_color_change = p.histColorChange

    closes = [b.close for b in bars]
    n = len(bars)

    macd = [
        None if f is None or s is None else f - s
        for f, s in zip(ema(closes, fast), ema(closes, slow))
    ]
    signal = sma(macd, signal_len)
    hist = [None if m is None or s is None else m - s for m, s in zip(macd, signal)]

    hist_color: list[str | None] = []
    prev_h = None
    for h in hist:
        if h is None:
            hist_color.append(None)
            prev_h = h
            continue
        if not hist_color_change:
            hist_color.append("#787b86")
        elif h > 0:
            hist_color.append("#00bcd4" if prev_h is None or h > prev_h else "#2196f3")
        else:
            hist_color.append("#ef5350" if prev_h is None or h < prev_h else "#8b0000")
        prev_h = h

    macd_color: list[str | None] = []
    for m, s in zip(macd, signal):
        if m is None or s is None:
            macd_color.append(None)
            continue
        if not macd_color_change:
            macd_color.append("#ef5350")
        else:
            macd_color.append("#00e676" if m >= s else "#ef5350")

    crosses = cross(macd, signal)
    cross_dot: list[float | None] = []
    for i in range(n):
        if show_dots and crosses[i] and signal[i] is not None:
            cross_dot.append(signal[i])
        else:
            cross_dot.append(None)

    out_macd = macd if show_macd else [None] * n
    out_signal = signal if show_macd else [None] * n
    out_hist = hist if show_hist else [None] * n

    ctx.plot.line(out_macd, "MACD", key="macd", color=macd_color, fallback="#00e676", width=2)
    ctx.plot.line(out_signal, "Signal", key="signal", color="#fdd835", width=1.5)
    ctx.plot.histogram(out_hist, "Histogram", key="hist", color=hist_color, fallback="#00bcd4", width=4)
    ctx.plot.dots(cross_dot, "Cross", key="crossDot", color=macd_color, fallback="#00e676", width=4)
    ctx.plot.level(0, "Zero")
