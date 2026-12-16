"""
Support Resistance Channels.

Reference: docs/pine_scripts/indicators/SupportResistanceChannels.pine
Copyright (c) LonesomeTheBlue — Mozilla Public License 2.0
https://mozilla.org/MPL/2.0/

Channels are redrawn each calculate as ``drawings`` boxes with ``extend: both``.
Toggle ``probeVertical`` once to confirm TradeCanvas vertical-line ``extend``.
"""

from __future__ import annotations

from hivelogic.ta import ema, highest, lowest, pivothigh, pivotlow, sma

META = {
    "id": "sr_channels",
    "name": "Support Resistance Channels",
    "shortName": "SRchannel",
    "placement": "overlay",
    "lookback": 320,
    "inputs": {
        "pivotPeriod": {"default": 10, "kind": "int", "min": 4, "max": 30, "label": "Pivot Period"},
        "source": {
            "default": "High/Low",
            "kind": "enum",
            "label": "Source",
            "options": [
                {"value": "High/Low", "label": "High/Low"},
                {"value": "Close/Open", "label": "Close/Open"},
            ],
        },
        "channelWidthPct": {
            "default": 5,
            "kind": "int",
            "min": 1,
            "max": 8,
            "label": "Maximum Channel Width %",
        },
        "minStrength": {"default": 1, "kind": "int", "min": 1, "label": "Minimum Strength"},
        "maxChannels": {
            "default": 6,
            "kind": "int",
            "min": 1,
            "max": 10,
            "label": "Maximum Number of S/R",
        },
        "loopback": {
            "default": 290,
            "kind": "int",
            "min": 100,
            "max": 400,
            "label": "Loopback Period",
        },
        "resColor": {"default": "#ef535040", "kind": "color", "label": "Resistance Color"},
        "supColor": {"default": "#26a69a40", "kind": "color", "label": "Support Color"},
        "inchColor": {"default": "#787b8640", "kind": "color", "label": "In-Channel Color"},
        "showPivots": {"default": False, "kind": "bool", "label": "Show Pivot Points"},
        "showBroken": {"default": False, "kind": "bool", "label": "Show Broken S/R"},
        "ma1Enabled": {"default": False, "kind": "bool", "label": "MA 1"},
        "ma1Length": {"default": 50, "kind": "int", "min": 1, "label": "MA 1 Length"},
        "ma1Type": {
            "default": "SMA",
            "kind": "enum",
            "label": "MA 1 Type",
            "options": [{"value": "SMA", "label": "SMA"}, {"value": "EMA", "label": "EMA"}],
        },
        "ma2Enabled": {"default": False, "kind": "bool", "label": "MA 2"},
        "ma2Length": {"default": 200, "kind": "int", "min": 1, "label": "MA 2 Length"},
        "ma2Type": {
            "default": "SMA",
            "kind": "enum",
            "label": "MA 2 Type",
            "options": [{"value": "SMA", "label": "SMA"}, {"value": "EMA", "label": "EMA"}],
        },
        "probeVertical": {
            "default": False,
            "kind": "bool",
            "label": "Probe vertical line (extend both)",
        },
    },
    "plots": [
        {"key": "ma1", "title": "MA 1", "color": 0, "kind": "line", "width": 1},
        {"key": "ma2", "title": "MA 2", "color": 1, "kind": "line", "width": 1},
        {
            "key": "ph",
            "title": "Pivot H",
            "color": 1,
            "kind": "markers",
            "shape": "labelDown",
            "position": "aboveBar",
            "text": "H",
            "textColor": "#ef5350",
        },
        {
            "key": "pl",
            "title": "Pivot L",
            "color": 2,
            "kind": "markers",
            "shape": "labelUp",
            "position": "belowBar",
            "text": "L",
            "textColor": "#26a69a",
        },
        {
            "key": "resBroken",
            "title": "Res Broken",
            "color": 2,
            "kind": "markers",
            "shape": "triangleUp",
            "position": "belowBar",
        },
        {
            "key": "supBroken",
            "title": "Sup Broken",
            "color": 1,
            "kind": "markers",
            "shape": "triangleDown",
            "position": "aboveBar",
        },
    ],
    "style": {
        "colors": ["#2196f3", "#ef5350", "#26a69a"],
        "lineWidths": [1, 1, 1, 1, 1, 1],
        "opacity": 1,
    },
}


def _int(inputs: dict, key: str, fallback: int, *, lo: int | None = None, hi: int | None = None) -> int:
    try:
        value = int(inputs.get(key, fallback))
    except (TypeError, ValueError):
        value = fallback
    if lo is not None:
        value = max(lo, value)
    if hi is not None:
        value = min(hi, value)
    return value


def _color(inputs: dict, key: str, fallback: str) -> str:
    value = inputs.get(key, fallback)
    return value if isinstance(value, str) and value else fallback


def _with_alpha(hex_color: str, alpha: str = "40") -> str:
    c = hex_color.strip()
    if c.startswith("#") and len(c) == 7:
        return c + alpha
    if c.startswith("#") and len(c) == 9:
        return c
    return c


def calculate(bars, inputs):
    n = len(bars)
    empty = {
        "series": {
            "ma1": [None] * n,
            "ma2": [None] * n,
            "ph": [None] * n,
            "pl": [None] * n,
            "resBroken": [None] * n,
            "supBroken": [None] * n,
        },
        "drawings": [],
    }
    if n == 0:
        return empty

    prd = _int(inputs, "pivotPeriod", 10, lo=4, hi=30)
    ppsrc = str(inputs.get("source", "High/Low"))
    channel_w = _int(inputs, "channelWidthPct", 5, lo=1, hi=8)
    min_strength = _int(inputs, "minStrength", 1, lo=1)
    max_channels = _int(inputs, "maxChannels", 6, lo=1, hi=10)
    loopback = _int(inputs, "loopback", 290, lo=100, hi=400)
    res_col = _color(inputs, "resColor", "#ef535040")
    sup_col = _color(inputs, "supColor", "#26a69a40")
    inch_col = _color(inputs, "inchColor", "#787b8640")
    show_pp = bool(inputs.get("showPivots", False))
    show_broken = bool(inputs.get("showBroken", False))
    probe = bool(inputs.get("probeVertical", False))

    opens = [float(b["open"]) for b in bars]
    highs = [float(b["high"]) for b in bars]
    lows = [float(b["low"]) for b in bars]
    closes = [float(b["close"]) for b in bars]
    times = [int(b["time"]) for b in bars]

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
    if bool(inputs.get("ma1Enabled", False)):
        length = _int(inputs, "ma1Length", 50, lo=1)
        ma1 = (
            sma(closes, length)
            if str(inputs.get("ma1Type", "SMA")) == "SMA"
            else ema(closes, length)
        )
    if bool(inputs.get("ma2Enabled", False)):
        length = _int(inputs, "ma2Length", 200, lo=1)
        ma2 = (
            sma(closes, length)
            if str(inputs.get("ma2Type", "SMA")) == "SMA"
            else ema(closes, length)
        )

    # Pivots within loopback of the last bar (snapshot like Pine var arrays at the tip).
    pivot_vals: list[float] = []
    pivot_locs: list[int] = []
    last_i = n - 1
    for i in range(n):
        if ph[i] is None and pl[i] is None:
            continue
        if last_i - i > loopback:
            continue
        pivot_vals.append(float(ph[i] if ph[i] is not None else pl[i]))
        pivot_locs.append(i)

    # Newest first (Pine unshifts).
    pivot_vals.reverse()
    pivot_locs.reverse()

    hi300 = highest(highs, min(300, n))
    lo300 = lowest(lows, min(300, n))
    cwidth = 0.0
    if hi300[last_i] is not None and lo300[last_i] is not None:
        cwidth = (hi300[last_i] - lo300[last_i]) * channel_w / 100.0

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
    drawings: list[dict] = []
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
        drawings.append(
            {
                "kind": "box",
                "from": {"time": left_t, "value": hi},
                "to": {"time": right_t, "value": lo},
                "color": border,
                "fill": fill,
                "width": 1,
                "lineStyle": "solid",
                "extend": "both",
            }
        )
        shown += 1

    # Broken S/R markers
    res_broken = [None] * n
    sup_broken = [None] * n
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
                    res_broken[last_i] = 1.0
                if prev >= lo and close < lo:
                    sup_broken[last_i] = 1.0

    ph_plot = [None] * n
    pl_plot = [None] * n
    if show_pp:
        for i in range(n):
            if ph[i] is not None:
                ph_plot[i] = 1.0
            if pl[i] is not None:
                pl_plot[i] = 1.0

    if probe and n > 0:
        # Same time, two prices, extend both — confirms vertical stretch to pane edges.
        span = abs(highs[last_i] - lows[last_i]) or abs(close) * 0.001
        drawings.append(
            {
                "kind": "line",
                "from": {"time": left_t, "value": close - span},
                "to": {"time": left_t, "value": close + span},
                "color": "#fdd835",
                "width": 1,
                "lineStyle": "dashed",
                "extend": "both",
            }
        )

    return {
        "series": {
            "ma1": ma1,
            "ma2": ma2,
            "ph": ph_plot,
            "pl": pl_plot,
            "resBroken": res_broken,
            "supBroken": sup_broken,
        },
        "drawings": drawings,
    }
