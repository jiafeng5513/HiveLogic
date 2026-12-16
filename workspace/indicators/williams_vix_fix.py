"""
CM Williams Vix Fix.

Reference: docs/pine_scripts/indicators/CM_Williams_Vix_Fix.pine
"""

from __future__ import annotations

from hivelogic.ta import highest, lowest, sma, stdev

META = {
    "id": "williams_vix_fix",
    "name": "Williams Vix Fix",
    "shortName": "WVF",
    "placement": "panel",
    "lookback": 80,
    "inputs": {
        "pd": {"default": 22, "kind": "int", "min": 1, "label": "LookBack Period Stdev High"},
        "bbl": {"default": 20, "kind": "int", "min": 1, "label": "Bollinger Band Length"},
        "mult": {
            "default": 2.0,
            "kind": "float",
            "min": 1.0,
            "max": 5.0,
            "step": 0.1,
            "label": "BB Stdev Up",
        },
        "lb": {"default": 50, "kind": "int", "min": 1, "label": "Look Back Period Percentile High"},
        "ph": {
            "default": 0.85,
            "kind": "float",
            "min": 0.01,
            "max": 1.0,
            "step": 0.01,
            "label": "Highest Percentile",
        },
        "pl": {
            "default": 1.01,
            "kind": "float",
            "min": 0.01,
            "step": 0.01,
            "label": "Lowest Percentile",
        },
        "hp": {"default": False, "kind": "bool", "label": "Show High Range"},
        "sd": {"default": False, "kind": "bool", "label": "Show Standard Deviation Line"},
    },
    "plots": [
        {
            "key": "wvf",
            "title": "Williams Vix Fix",
            "color": 0,
            "kind": "histogram",
            "paletteBy": "wvf_color",
            "width": 4,
        },
        {"key": "rangeHigh", "title": "Range High", "color": 2, "kind": "line", "width": 2},
        {"key": "rangeLow", "title": "Range Low", "color": 2, "kind": "line", "width": 2},
        {"key": "upperBand", "title": "Upper Band", "color": 3, "kind": "line", "width": 2},
    ],
    "scale": {"zero": True},
    "style": {
        "colors": ["#00e676", "#787b86", "#ff9800", "#00bcd4"],
        "lineWidths": [4, 2, 2, 2],
        "opacity": 1,
    },
}


def _int(inputs: dict, key: str, fallback: int) -> int:
    try:
        value = int(inputs.get(key, fallback))
    except (TypeError, ValueError):
        value = fallback
    return value if value >= 1 else 1


def _float(inputs: dict, key: str, fallback: float) -> float:
    try:
        return float(inputs.get(key, fallback))
    except (TypeError, ValueError):
        return fallback


def calculate(bars, inputs):
    pd = _int(inputs, "pd", 22)
    bbl = _int(inputs, "bbl", 20)
    mult = _float(inputs, "mult", 2.0)
    lb = _int(inputs, "lb", 50)
    ph = _float(inputs, "ph", 0.85)
    pl = _float(inputs, "pl", 1.01)
    show_hp = bool(inputs.get("hp", False))
    show_sd = bool(inputs.get("sd", False))

    closes = [float(b["close"]) for b in bars]
    lows = [float(b["low"]) for b in bars]
    n = len(bars)

    hh = highest(closes, pd)
    wvf: list[float | None] = []
    for i in range(n):
        if hh[i] is None or hh[i] == 0:
            wvf.append(None)
        else:
            wvf.append((hh[i] - lows[i]) / hh[i] * 100.0)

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

    wvf_color: list[float | None] = []
    for i in range(n):
        if wvf[i] is None:
            wvf_color.append(None)
            continue
        hot = False
        if upper_band[i] is not None and wvf[i] >= upper_band[i]:
            hot = True
        if range_high[i] is not None and wvf[i] >= range_high[i]:
            hot = True
        wvf_color.append(0.0 if hot else 1.0)

    if not show_hp:
        range_high = [None] * n
        range_low = [None] * n
    if not show_sd:
        upper_band = [None] * n

    return {
        "series": {
            "wvf": wvf,
            "wvf_color": wvf_color,
            "rangeHigh": range_high,
            "rangeLow": range_low,
            "upperBand": upper_band,
        },
        "palette": ["#00e676", "#787b86"],
    }
