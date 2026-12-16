"""
MACD with four-colour histogram (current timeframe only).

Reference: docs/pine_scripts/indicators/CM_MacD_Ult_MTF.pine
MTF / ``security()`` is intentionally omitted (see implementation plan 09 §8).
"""

from __future__ import annotations

from hivelogic.ta import cross, ema, sma

META = {
    "id": "macd",
    "name": "MACD",
    "shortName": "MACD",
    "placement": "panel",
    "lookback": 60,
    "inputs": {
        "fastLength": {"default": 12, "kind": "int", "min": 1, "label": "Fast Length"},
        "slowLength": {"default": 26, "kind": "int", "min": 1, "label": "Slow Length"},
        "signalLength": {"default": 9, "kind": "int", "min": 1, "label": "Signal Length"},
        "showMacd": {"default": True, "kind": "bool", "label": "Show MACD & Signal"},
        "showDots": {"default": True, "kind": "bool", "label": "Show Cross Dots"},
        "showHist": {"default": True, "kind": "bool", "label": "Show Histogram"},
        "macdColorChange": {
            "default": True,
            "kind": "bool",
            "label": "MACD Color on Signal Cross",
        },
        "histColorChange": {"default": True, "kind": "bool", "label": "Histogram 4 Colors"},
    },
    "plots": [
        {
            "key": "macd",
            "title": "MACD",
            "color": 0,
            "kind": "line",
            "width": 2,
            "paletteBy": "macd_color",
        },
        {"key": "signal", "title": "Signal", "color": 5, "kind": "line", "width": 1.5},
        {
            "key": "hist",
            "title": "Histogram",
            "color": 1,
            "kind": "histogram",
            "paletteBy": "hist_color",
            "width": 4,
        },
        {
            "key": "crossDot",
            "title": "Cross",
            "color": 0,
            "kind": "dots",
            "paletteBy": "macd_color",
            "width": 4,
        },
    ],
    "levels": [0],
    "levelLooks": [{"price": 0, "title": "Zero", "lineStyle": "solid"}],
    "scale": {"zero": True},
    "style": {
        # 0 lime, 1 aqua, 2 blue, 3 red, 4 maroon, 5 yellow (signal), 6 gray
        "colors": [
            "#00e676",
            "#00bcd4",
            "#2196f3",
            "#ef5350",
            "#8b0000",
            "#fdd835",
            "#787b86",
        ],
        "lineWidths": [2, 1.5, 4, 4],
        "opacity": 1,
    },
}


def _int(inputs: dict, key: str, fallback: int) -> int:
    try:
        value = int(inputs.get(key, fallback))
    except (TypeError, ValueError):
        value = fallback
    return value if value >= 1 else 1


def calculate(bars, inputs):
    fast = _int(inputs, "fastLength", 12)
    slow = _int(inputs, "slowLength", 26)
    signal_len = _int(inputs, "signalLength", 9)
    show_macd = bool(inputs.get("showMacd", True))
    show_dots = bool(inputs.get("showDots", True))
    show_hist = bool(inputs.get("showHist", True))
    macd_color_change = bool(inputs.get("macdColorChange", True))
    hist_color_change = bool(inputs.get("histColorChange", True))

    closes = [float(b["close"]) for b in bars]
    n = len(bars)

    macd = [
        None if f is None or s is None else f - s
        for f, s in zip(ema(closes, fast), ema(closes, slow))
    ]
    signal = sma(macd, signal_len)
    hist = [None if m is None or s is None else m - s for m, s in zip(macd, signal)]

    # palette: 1 aqua, 2 blue, 3 red, 4 maroon, 6 gray
    hist_color: list[float | None] = []
    prev_h = None
    for h in hist:
        if h is None:
            hist_color.append(None)
            prev_h = h
            continue
        if not hist_color_change:
            hist_color.append(6.0)
        elif h > 0:
            hist_color.append(1.0 if prev_h is None or h > prev_h else 2.0)
        else:
            hist_color.append(3.0 if prev_h is None or h < prev_h else 4.0)
        prev_h = h

    # palette: 0 lime / 3 red
    macd_color: list[float | None] = []
    for m, s in zip(macd, signal):
        if m is None or s is None:
            macd_color.append(None)
            continue
        if not macd_color_change:
            macd_color.append(3.0)
        else:
            macd_color.append(0.0 if m >= s else 3.0)

    crosses = cross(macd, signal)
    cross_dot: list[float | None] = []
    for i in range(n):
        if show_dots and crosses[i] and signal[i] is not None:
            cross_dot.append(signal[i])
        else:
            cross_dot.append(None)

    # Signal line uses style color index 5 (yellow) via plot.color — remap plot color
    out_macd = macd if show_macd else [None] * n
    out_signal = signal if show_macd else [None] * n
    out_hist = hist if show_hist else [None] * n

    return {
        "series": {
            "macd": out_macd,
            "signal": out_signal,
            "hist": out_hist,
            "hist_color": hist_color,
            "macd_color": macd_color,
            "crossDot": cross_dot,
        },
        "palette": [
            "#00e676",
            "#00bcd4",
            "#2196f3",
            "#ef5350",
            "#8b0000",
            "#fdd835",
            "#787b86",
        ],
    }
