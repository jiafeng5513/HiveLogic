"""
WaveTrend oscillator (LazyBear).

Reference: docs/pine_scripts/indicators/WaveTrend.pine
@author LazyBear — keep attribution when redistributing.
"""

from __future__ import annotations

from hivelogic.ta import ema, sma

META = {
    "id": "wavetrend",
    "name": "WaveTrend",
    "shortName": "WT",
    "placement": "panel",
    "lookback": 45,
    "inputs": {
        "channelLength": {"default": 10, "kind": "int", "min": 1, "label": "Channel Length"},
        "averageLength": {"default": 21, "kind": "int", "min": 1, "label": "Average Length"},
        "obLevel1": {"default": 60, "kind": "int", "label": "Over Bought Level 1"},
        "obLevel2": {"default": 53, "kind": "int", "label": "Over Bought Level 2"},
        "osLevel1": {"default": -60, "kind": "int", "label": "Over Sold Level 1"},
        "osLevel2": {"default": -53, "kind": "int", "label": "Over Sold Level 2"},
    },
    "plots": [
        {"key": "wt1", "title": "WT1", "color": 0, "kind": "line", "width": 1.5},
        {"key": "wt2", "title": "WT2", "color": 1, "kind": "dots", "width": 2},
        {"key": "hist", "title": "WT1-WT2", "color": 2, "kind": "area", "opacity": 0.2},
    ],
    "levels": [0],
    "levelLooks": [{"price": 0, "title": "Zero", "lineStyle": "solid"}],
    "levelsFrom": ["obLevel1", "obLevel2", "osLevel1", "osLevel2"],
    "scale": {"zero": True},
    "style": {
        "colors": ["#4caf50", "#ef5350", "#2196f3"],
        "lineWidths": [1.5, 2, 1],
        "opacity": 1,
    },
}


def _period(inputs: dict, key: str, fallback: int) -> int:
    try:
        value = int(inputs.get(key, fallback))
    except (TypeError, ValueError):
        value = fallback
    return value if value >= 1 else 1


def calculate(bars, inputs):
    n1 = _period(inputs, "channelLength", 10)
    n2 = _period(inputs, "averageLength", 21)

    ap: list[float] = []
    for bar in bars:
        high = float(bar["high"])
        low = float(bar["low"])
        close = float(bar["close"])
        ap.append((high + low + close) / 3.0)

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

    return {"wt1": wt1, "wt2": wt2, "hist": hist}
