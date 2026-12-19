"""Breakout confirmations on closed candles only."""

from time import time_ns

from library.patterns import valid_breakout

from hivelogic import Bars

META = {
    "id": "breakout",
    "name": "收盘突破",
    "placement": "overlay",
    "lookback": 4,
    "inputs": {
        "period": {
            "kind": "int",
            "default": 3,
            "min": 1,
            "max": 100,
            "label": "突破周期",
        }
    },
    "plots": [
        {
            "key": "signal",
            "title": "突破",
            "kind": "markers",
            "shape": "labelUp",
            "position": "belowBar",
            "text": "突破",
            "color": 0,
        }
    ],
    "style": {"colors": ["#e5ac43"]},
}


def calculate(bars, inputs, context):
    market = {k: context[k] for k in ("exchange", "product", "symbol", "timeframe")}
    cutoff = context.get("asOfMs", time_ns() // 1_000_000)
    interval = {"15m": 900_000, "1h": 3_600_000}.get(market["timeframe"])
    if not interval or market["product"] != "spot":
        raise ValueError("收盘突破仅支持现货 15m / 1h")
    closed = bars[:-1] if bars and bars[-1]["time"] + interval > cutoff else bars
    history = Bars(closed, as_of_ms=cutoff, **market)
    flags = valid_breakout(history, inputs["period"])
    marks = [history[i].low if flag else None for i, flag in enumerate(flags)]
    return {"signal": marks + [None] * (len(bars) - len(history))}
