"""
UT Bot Alerts overlay.

Reference: docs/pine_scripts/indicators/UTBotAlerts.pine

Heikin Ashi switch only replaces the close used in calculations; chart candles
stay as the original OHLC series.
"""

from __future__ import annotations

from hivelogic.ta import atr, crossover

META = {
    "id": "ut_bot",
    "name": "UT Bot",
    "shortName": "UT",
    "placement": "overlay",
    "lookback": 40,
    "inputs": {
        "keyValue": {
            "default": 1.0,
            "kind": "float",
            "min": 0.1,
            "step": 0.1,
            "label": "Key Value",
        },
        "atrPeriod": {"default": 10, "kind": "int", "min": 1, "label": "ATR Period"},
        "heikinAshi": {
            "default": False,
            "kind": "bool",
            "label": "Signals from Heikin Ashi Candles",
        },
    },
    "plots": [
        {
            "key": "buy",
            "title": "Buy",
            "color": 0,
            "kind": "markers",
            "shape": "labelUp",
            "position": "belowBar",
            "text": "Buy",
            "textColor": "#ffffff",
        },
        {
            "key": "sell",
            "title": "Sell",
            "color": 1,
            "kind": "markers",
            "shape": "labelDown",
            "position": "aboveBar",
            "text": "Sell",
            "textColor": "#ffffff",
        },
        {
            "key": "barPaint",
            "title": "Bar Color",
            "color": 0,
            "kind": "barColor",
            "paletteBy": "bar_color",
        },
    ],
    "style": {
        "colors": ["#26a69a", "#ef5350"],
        "lineWidths": [1, 1, 1],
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


def _heikin_ashi_close(bars) -> list[float]:
    """HA close from the same OHLC bars (does not alter chart candles)."""
    n = len(bars)
    if n == 0:
        return []
    ha_close: list[float] = []
    ha_open: list[float] = []
    for i, bar in enumerate(bars):
        o = float(bar["open"])
        h = float(bar["high"])
        l = float(bar["low"])
        c = float(bar["close"])
        hc = (o + h + l + c) / 4.0
        if i == 0:
            ho = (o + c) / 2.0
        else:
            ho = (ha_open[i - 1] + ha_close[i - 1]) / 2.0
        ha_open.append(ho)
        ha_close.append(hc)
    return ha_close


def calculate(bars, inputs):
    key = _float(inputs, "keyValue", 1.0)
    period = _int(inputs, "atrPeriod", 10)
    use_ha = bool(inputs.get("heikinAshi", False))

    highs = [float(b["high"]) for b in bars]
    lows = [float(b["low"]) for b in bars]
    closes = [float(b["close"]) for b in bars]
    n = len(bars)

    src = _heikin_ashi_close(bars) if use_ha else closes
    x_atr = atr(highs, lows, closes, period)

    stop: list[float | None] = [None] * n
    buy: list[float | None] = [None] * n
    sell: list[float | None] = [None] * n
    bar_paint: list[float | None] = [None] * n
    bar_color: list[float | None] = [None] * n

    for i in range(n):
        loss = None if x_atr[i] is None else key * x_atr[i]
        if loss is None:
            continue
        prev = stop[i - 1] if i > 0 and stop[i - 1] is not None else 0.0
        s = src[i]
        s1 = src[i - 1] if i > 0 else s
        if s > prev and s1 > prev:
            stop[i] = max(prev, s - loss)
        elif s < prev and s1 < prev:
            stop[i] = min(prev, s + loss)
        elif s > prev:
            stop[i] = s - loss
        else:
            stop[i] = s + loss

    # ema(src, 1) ≡ src; buy/sell via crossover(src, stop) / crossover(stop, src)
    above = crossover(src, stop)
    below = crossover(stop, src)

    for i in range(n):
        if stop[i] is None:
            continue
        if src[i] > stop[i] and above[i]:
            buy[i] = 1.0  # marker value; position is belowBar
        if src[i] < stop[i] and below[i]:
            sell[i] = 1.0
        if src[i] > stop[i]:
            bar_paint[i] = 1.0
            bar_color[i] = 0.0  # green
        elif src[i] < stop[i]:
            bar_paint[i] = 1.0
            bar_color[i] = 1.0  # red
        # equal → leave None so barColor does not paint

    return {
        "series": {
            "buy": buy,
            "sell": sell,
            "barPaint": bar_paint,
            "bar_color": bar_color,
        },
        "palette": ["#26a69a", "#ef5350"],
    }
