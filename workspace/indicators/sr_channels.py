"""
Support Resistance Channels.

Reference: docs/pine_scripts/indicators/SupportResistanceChannels.pine
Copyright (c) LonesomeTheBlue — Mozilla Public License 2.0
https://mozilla.org/MPL/2.0/

Channels are redrawn each calculate as ``drawings`` boxes with ``extend: both``.
Toggle ``probeVertical`` once to confirm TradeCanvas vertical-line ``extend``.
"""

from __future__ import annotations

from hivelogic import Bool, Choice, ColorInput, IndicatorContext, Inputs, Int, Position, Shape, indicator
from hivelogic.ta import ema, highest, lowest, pivothigh, pivotlow, sma


class Params(Inputs):
    pivotPeriod = Int(10, min=4, max=30, label="Pivot Period")
    source = Choice("High/Low", options=["High/Low", "Close/Open"], label="Source")
    channelWidthPct = Int(5, min=1, max=8, label="Maximum Channel Width %")
    minStrength = Int(1, min=1, label="Minimum Strength")
    maxChannels = Int(6, min=1, max=10, label="Maximum Number of S/R")
    loopback = Int(290, min=100, max=400, label="Loopback Period")
    resColor = ColorInput("#ef535040", label="Resistance Color")
    supColor = ColorInput("#26a69a40", label="Support Color")
    inchColor = ColorInput("#787b8640", label="In-Channel Color")
    showPivots = Bool(False, label="Show Pivot Points")
    showBroken = Bool(False, label="Show Broken S/R")
    ma1Enabled = Bool(False, label="MA 1")
    ma1Length = Int(50, min=1, label="MA 1 Length")
    ma1Type = Choice("SMA", options=["SMA", "EMA"], label="MA 1 Type")
    ma2Enabled = Bool(False, label="MA 2")
    ma2Length = Int(200, min=1, label="MA 2 Length")
    ma2Type = Choice("SMA", options=["SMA", "EMA"], label="MA 2 Type")
    probeVertical = Bool(False, label="Probe vertical line (extend both)")


def _with_alpha(hex_color: str, alpha: str = "40") -> str:
    c = hex_color.strip()
    if c.startswith("#") and len(c) == 7:
        return c + alpha
    if c.startswith("#") and len(c) == 9:
        return c
    return c


@indicator("Support Resistance Channels", short_name="SRchannel",
           lookback=(319, Params.pivotPeriod, Params.loopback, Params.ma1Length, Params.ma2Length))
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars, p = ctx.bars, ctx.inputs
    n = len(bars)
    if not n:
        return

    prd = p.pivotPeriod
    ppsrc = p.source
    channel_w = p.channelWidthPct
    min_strength = p.minStrength
    max_channels = p.maxChannels
    loopback = p.loopback
    res_col = p.resColor
    sup_col = p.supColor
    inch_col = p.inchColor
    show_pp = p.showPivots
    show_broken = p.showBroken
    probe = p.probeVertical

    opens = [b.open for b in bars]
    highs = [b.high for b in bars]
    lows = [b.low for b in bars]
    closes = [b.close for b in bars]
    times = [b.time for b in bars]

    if ppsrc == "Close/Open":
        src1 = [max(c, o) for c, o in zip(closes, opens)]
        src2 = [min(c, o) for c, o in zip(closes, opens)]
    else:
        src1 = highs
        src2 = lows

    ph = pivothigh(src1, prd, prd)
    pl = pivotlow(src2, prd, prd)

    # Optional MAs
    ma1 = [None] * n
    ma2 = [None] * n
    if p.ma1Enabled:
        length = p.ma1Length
        ma1 = (
            sma(closes, length)
            if p.ma1Type == "SMA"
            else ema(closes, length)
        )
    if p.ma2Enabled:
        length = p.ma2Length
        ma2 = (
            sma(closes, length)
            if p.ma2Type == "SMA"
            else ema(closes, length)
        )

    # Pivots within loopback of the last bar (snapshot like Pine var arrays at the tip).
    pivot_vals: list[float] = []
    pivot_locs: list[int] = []
    last_i = n - 1
    for i in range(n):
        pivot = ph[i] if ph[i] is not None else pl[i]
        if pivot is None:
            continue
        if last_i - i > loopback:
            continue
        pivot_vals.append(pivot)
        pivot_locs.append(i)

    # Newest first (Pine unshifts).
    pivot_vals.reverse()
    pivot_locs.reverse()

    hi300 = highest(highs, min(300, n))
    lo300 = lowest(lows, min(300, n))
    cwidth = 0.0
    top, bottom = hi300[last_i], lo300[last_i]
    if top is not None and bottom is not None:
        cwidth = (top - bottom) * channel_w / 100.0

    def get_sr_vals(ind: int) -> tuple[float, float, float]:
        lo = pivot_vals[ind]
        hi = lo
        numpp = 0.0
        for cpp in pivot_vals:
            wdth = hi - cpp if cpp <= hi else cpp - lo
            if wdth <= cwidth:
                if cpp <= hi:
                    lo = min(lo, cpp)
                else:
                    hi = max(hi, cpp)
                numpp += 20.0
        return hi, lo, numpp

    channels: list[tuple[float, float, float]] = []  # (hi, lo, strength)
    if pivot_vals:
        supres: list[list[float]] = []
        for x in range(len(pivot_vals)):
            hi, lo, strength = get_sr_vals(x)
            # Touch strength over loopback window ending at last bar.
            start = max(0, last_i - loopback)
            touches = 0.0
            for y in range(start, last_i + 1):
                if (highs[y] <= hi and highs[y] >= lo) or (lows[y] <= hi and lows[y] >= lo):
                    touches += 1.0
            strength += touches
            supres.append([strength, hi, lo])

        used = [False] * len(supres)
        for _ in range(min(10, len(supres))):
            stv = -1.0
            stl = -1
            for y, row in enumerate(supres):
                if used[y]:
                    continue
                if row[0] > stv and row[0] >= min_strength * 20:
                    stv = row[0]
                    stl = y
            if stl < 0:
                break
            hh, ll, st = supres[stl][1], supres[stl][2], supres[stl][0]
            channels.append((hh, ll, st))
            for y, row in enumerate(supres):
                if row[1] <= hh and row[1] >= ll or row[2] <= hh and row[2] >= ll:
                    used[y] = True
            if len(channels) >= 10:
                break

        channels.sort(key=lambda c: c[2], reverse=True)

    close = closes[last_i]
    # Both corners must use real bar times — the bridge maps by exact time and
    # drops shapes whose time is not on a bar (no nearest-bar guess).
    right_t = times[last_i]
    left_t = times[last_i - 1] if last_i > 0 else right_t

    shown = 0
    for hi, lo, _strength in channels:
        if shown >= max_channels:
            break
        if hi == 0 and lo == 0:
            continue
        if hi > close and lo > close:
            col = res_col
        elif hi < close and lo < close:
            col = sup_col
        else:
            col = inch_col
        border = col[:7] if col.startswith("#") and len(col) >= 7 else col
        fill = _with_alpha(border) if len(col) == 7 else col
        ctx.draw.box(left_t, hi, right_t, lo, color=border, fill=fill, style="solid", extend="both")
        shown += 1

    # Broken S/R markers
    res_broken = [False] * n
    sup_broken = [False] * n
    if show_broken and n > 1:
        not_in = True
        for hi, lo, _ in channels[:max_channels]:
            if close <= hi and close >= lo:
                not_in = False
                break
        if not_in:
            prev = closes[last_i - 1]
            for hi, lo, _ in channels[:max_channels]:
                if prev <= hi and close > hi:
                    res_broken[last_i] = True
                if prev >= lo and close < lo:
                    sup_broken[last_i] = True

    if probe and n > 0:
        # Same time, two prices, extend both — confirms vertical stretch to pane edges.
        span = abs(highs[last_i] - lows[last_i]) or abs(close) * 0.001
        ctx.draw.line(left_t, close - span, left_t, close + span,
                      color="#fdd835", style="dashed", extend="both")

    ctx.plot.line(ma1, "MA 1", key="ma1", width=1, color="#2196f3")
    ctx.plot.line(ma2, "MA 2", key="ma2", width=1, color="#ef5350")
    ctx.plot.marker([show_pp and x is not None for x in ph], "Pivot H", key="ph", shape=Shape.LABEL_DOWN,
                    position=Position.ABOVE_BAR, at=1.0, color="#ef5350", text="H", text_color="#ef5350")
    ctx.plot.marker([show_pp and x is not None for x in pl], "Pivot L", key="pl", shape=Shape.LABEL_UP,
                    at=1.0, color="#26a69a", text="L", text_color="#26a69a")
    ctx.plot.marker(res_broken, "Res Broken", key="resBroken",
                    shape=Shape.TRIANGLE_UP, at=1.0, color="#26a69a")
    ctx.plot.marker(sup_broken, "Sup Broken", key="supBroken",
                    shape=Shape.TRIANGLE_DOWN, position=Position.ABOVE_BAR, at=1.0, color="#ef5350")
