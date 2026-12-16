"""
ADX and DI.

Reference: docs/pine_scripts/indicators/ADXandDI.pine
Copyright (c) BeikabuOyaji — Mozilla Public License 2.0
https://mozilla.org/MPL/2.0/

Uses ``rma(..., seed="zero")`` for the Wilder sum-form smoothers in that script.
ADX itself is ``sma(DX, length)`` here (not SMA-seeded ``ta.adx``).
"""

from __future__ import annotations

from hivelogic.ta import rma, sma

META = {
    "id": "adx_di",
    "name": "ADX and DI",
    "shortName": "ADX",
    "placement": "panel",
    "lookback": 40,
    "inputs": {
        "length": {"default": 14, "kind": "int", "min": 1, "label": "Length"},
        "threshold": {"default": 20, "kind": "int", "min": 0, "label": "Threshold"},
    },
    "plots": [
        {"key": "diPlus", "title": "DI+", "color": 0, "kind": "line", "width": 1.5},
        {"key": "diMinus", "title": "DI-", "color": 1, "kind": "line", "width": 1.5},
        {"key": "adx", "title": "ADX", "color": 2, "kind": "line", "width": 2},
    ],
    "levelsFrom": ["threshold"],
    "levelLooks": [{"price": 20, "title": "Threshold", "lineStyle": "solid"}],
    "style": {
        "colors": ["#4caf50", "#ef5350", "#1a237e"],
        "lineWidths": [1.5, 1.5, 2],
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
    length = _int(inputs, "length", 14)
    n = len(bars)
    if n == 0:
        return {"diPlus": [], "diMinus": [], "adx": []}

    highs = [float(b["high"]) for b in bars]
    lows = [float(b["low"]) for b in bars]
    closes = [float(b["close"]) for b in bars]

    true_range: list[float | None] = [None] * n
    dm_plus: list[float | None] = [None] * n
    dm_minus: list[float | None] = [None] * n

    true_range[0] = highs[0] - lows[0]
    dm_plus[0] = 0.0
    dm_minus[0] = 0.0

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
    return {"diPlus": di_plus, "diMinus": di_minus, "adx": adx}
