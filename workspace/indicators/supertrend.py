"""
Supertrend overlay.

Reference: docs/pine_scripts/indicators/SuperTrend.pine
"""

from __future__ import annotations

from hivelogic.ta import atr, hl2, hlc3, ohlc4, sma, true_range

META = {
    "id": "supertrend",
    "name": "Supertrend",
    "shortName": "ST",
    "placement": "overlay",
    "lookback": 40,
    "inputs": {
        "atrPeriod": {"default": 10, "kind": "int", "min": 1, "label": "ATR Period"},
        "source": {
            "default": "hl2",
            "kind": "enum",
            "label": "Source",
            "options": [
                {"value": "hl2", "label": "HL2"},
                {"value": "close", "label": "Close"},
                {"value": "hlc3", "label": "HLC3"},
                {"value": "ohlc4", "label": "OHLC4"},
            ],
        },
        "multiplier": {
            "default": 3.0,
            "kind": "float",
            "min": 0.1,
            "step": 0.1,
            "label": "ATR Multiplier",
        },
        "changeATR": {
            "default": True,
            "kind": "bool",
            "label": "Change ATR Calculation Method",
        },
        "showSignals": {"default": True, "kind": "bool", "label": "Show Buy/Sell Signals"},
        "highlighting": {"default": True, "kind": "bool", "label": "Highlighter On/Off"},
    },
    "plots": [
        {"key": "up", "title": "Up Trend", "color": 0, "kind": "line", "width": 2},
        {"key": "dn", "title": "Down Trend", "color": 1, "kind": "line", "width": 2},
        {"key": "mid", "title": "", "color": 2, "kind": "line", "width": 0, "opacity": 0},
        {
            "key": "buy",
            "title": "Buy",
            "color": 0,
            "kind": "markers",
            "shape": "labelUp",
            "position": "value",
            "text": "Buy",
            "textColor": "#ffffff",
        },
        {
            "key": "sell",
            "title": "Sell",
            "color": 1,
            "kind": "markers",
            "shape": "labelDown",
            "position": "value",
            "text": "Sell",
            "textColor": "#ffffff",
        },
    ],
    "fills": [
        {"between": ["mid", "up"], "color": 0, "opacity": 0.15, "paletteBy": "long_fill"},
        {"between": ["mid", "dn"], "color": 1, "opacity": 0.15, "paletteBy": "short_fill"},
    ],
    "style": {
        "colors": ["#26a69a", "#ef5350", "#787b86"],
        "lineWidths": [2, 2, 0, 1, 1],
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


def _source(bars, name: str) -> list[float | None]:
    opens = [float(b["open"]) for b in bars]
    highs = [float(b["high"]) for b in bars]
    lows = [float(b["low"]) for b in bars]
    closes = [float(b["close"]) for b in bars]
    key = str(name or "hl2").lower()
    if key == "close":
        return list(closes)
    if key == "hlc3":
        return hlc3(highs, lows, closes)
    if key == "ohlc4":
        return ohlc4(opens, highs, lows, closes)
    return hl2(highs, lows)


def calculate(bars, inputs):
    period = _int(inputs, "atrPeriod", 10)
    mult = _float(inputs, "multiplier", 3.0)
    change_atr = bool(inputs.get("changeATR", True))
    show_signals = bool(inputs.get("showSignals", True))
    highlighting = bool(inputs.get("highlighting", True))

    highs = [float(b["high"]) for b in bars]
    lows = [float(b["low"]) for b in bars]
    closes = [float(b["close"]) for b in bars]
    opens = [float(b["open"]) for b in bars]
    n = len(bars)
    src = _source(bars, str(inputs.get("source", "hl2")))

    if change_atr:
        atr_series = atr(highs, lows, closes, period)
    else:
        atr_series = sma(true_range(highs, lows, closes), period)

    mid = ohlc4(opens, highs, lows, closes)

    up: list[float | None] = [None] * n
    dn: list[float | None] = [None] * n
    trend: list[int] = [1] * n
    buy: list[float | None] = [None] * n
    sell: list[float | None] = [None] * n
    long_fill: list[float | None] = [None] * n
    short_fill: list[float | None] = [None] * n
    up_line: list[float | None] = [None] * n
    dn_line: list[float | None] = [None] * n

    # palette: 0 green, 1 red, 2 transparent
    for i in range(n):
        a = atr_series[i]
        if a is None:
            if i > 0:
                trend[i] = trend[i - 1]
            continue

        if src[i] is None:
            if i > 0:
                trend[i] = trend[i - 1]
            continue
        basic_up = float(src[i]) - mult * a
        basic_dn = float(src[i]) + mult * a

        if i == 0:
            up[i] = basic_up
            dn[i] = basic_dn
            trend[i] = 1
        else:
            prev_up = up[i - 1] if up[i - 1] is not None else basic_up
            prev_dn = dn[i - 1] if dn[i - 1] is not None else basic_dn
            # up := close[1] > up1 ? max(up, up1) : up
            if closes[i - 1] > prev_up:
                up[i] = max(basic_up, prev_up)
            else:
                up[i] = basic_up
            if closes[i - 1] < prev_dn:
                dn[i] = min(basic_dn, prev_dn)
            else:
                dn[i] = basic_dn

            prev_trend = trend[i - 1]
            # trend := trend == -1 and close > dn1 ? 1 : trend == 1 and close < up1 ? -1 : trend
            if prev_trend == -1 and closes[i] > prev_dn:
                trend[i] = 1
            elif prev_trend == 1 and closes[i] < prev_up:
                trend[i] = -1
            else:
                trend[i] = prev_trend

        if trend[i] == 1:
            up_line[i] = up[i]
            dn_line[i] = None
        else:
            up_line[i] = None
            dn_line[i] = dn[i]

        if i > 0 and trend[i] == 1 and trend[i - 1] == -1:
            buy[i] = up[i] if show_signals else None
        if i > 0 and trend[i] == -1 and trend[i - 1] == 1:
            sell[i] = dn[i] if show_signals else None

        if highlighting:
            if trend[i] == 1:
                long_fill[i] = 0.0
                short_fill[i] = 2.0
            else:
                long_fill[i] = 2.0
                short_fill[i] = 1.0
        else:
            long_fill[i] = 2.0
            short_fill[i] = 2.0

    return {
        "series": {
            "up": up_line,
            "dn": dn_line,
            "mid": mid,
            "buy": buy,
            "sell": sell,
            "long_fill": long_fill,
            "short_fill": short_fill,
        },
        "palette": ["#26a69a", "#ef5350", "#ffffff00"],
    }
