"""Vegas Tunnel — five EMAs with tunnel fills (mid / long bands)."""

META = {
    "id": "vegas",
    "name": "Vegas",
    "shortName": "Vegas",
    "placement": "overlay",
    # H1: floor for warm-up; effective lookback = max(lookback, max(int inputs)).
    "lookback": 676,
    "inputs": {
        "ema_filter": {"default": 12, "kind": "int", "min": 1, "label": "EMA Filter"},
        "ema_mid_1": {"default": 144, "kind": "int", "min": 1, "label": "EMA Mid 1"},
        "ema_mid_2": {"default": 169, "kind": "int", "min": 1, "label": "EMA Mid 2"},
        "ema_long_1": {"default": 576, "kind": "int", "min": 1, "label": "EMA Long 1"},
        "ema_long_2": {"default": 676, "kind": "int", "min": 1, "label": "EMA Long 2"},
    },
    "plots": [
        {"key": "ema_filter", "title": "Filter", "color": 0},
        {"key": "ema_mid_1", "title": "Mid 1", "color": 1},
        {"key": "ema_mid_2", "title": "Mid 2", "color": 1},
        {"key": "ema_long_1", "title": "Long 1", "color": 2},
        {"key": "ema_long_2", "title": "Long 2", "color": 2},
    ],
    "fills": [
        {"between": ["ema_mid_1", "ema_mid_2"], "color": 1, "opacity": 0.18},
        {"between": ["ema_long_1", "ema_long_2"], "color": 2, "opacity": 0.18},
    ],
    "style": {
        "colors": ["#f0c14a", "#4fc3f7", "#ab47bc"],
        "lineWidths": [1.5, 1, 1, 1, 1],
        "opacity": 1,
    },
}


def _ema(closes: list[float], period: int) -> list[float | None]:
    """EMA with SMA seed over the first `period` bars (TradingView-style)."""
    n = len(closes)
    out: list[float | None] = [None] * n
    if n == 0 or period < 1:
        return out
    if n < period:
        return out

    seed = sum(closes[:period]) / period
    out[period - 1] = seed
    k = 2.0 / (period + 1)
    prev = seed
    for i in range(period, n):
        prev = closes[i] * k + prev * (1.0 - k)
        out[i] = prev
    return out


def _period(inputs: dict, key: str, fallback: int) -> int:
    try:
        value = int(inputs.get(key, fallback))
    except (TypeError, ValueError):
        value = fallback
    return value if value >= 1 else 1


def calculate(bars, inputs):
    closes = [float(bar["close"]) for bar in bars]
    periods = {
        "ema_filter": _period(inputs, "ema_filter", 12),
        "ema_mid_1": _period(inputs, "ema_mid_1", 144),
        "ema_mid_2": _period(inputs, "ema_mid_2", 169),
        "ema_long_1": _period(inputs, "ema_long_1", 576),
        "ema_long_2": _period(inputs, "ema_long_2", 676),
    }
    return {key: _ema(closes, period) for key, period in periods.items()}


def update(bars, inputs, prev, from_index):
    """Continue EMAs from from_index using previous values (tip / new-bar path)."""
    closes = [float(bar["close"]) for bar in bars]
    n = len(closes)
    start = max(0, int(from_index))
    periods = {
        "ema_filter": _period(inputs, "ema_filter", 12),
        "ema_mid_1": _period(inputs, "ema_mid_1", 144),
        "ema_mid_2": _period(inputs, "ema_mid_2", 169),
        "ema_long_1": _period(inputs, "ema_long_1", 576),
        "ema_long_2": _period(inputs, "ema_long_2", 676),
    }
    out: dict[str, list[float | None]] = {}
    for key, period in periods.items():
        prev_vals = list(prev.get(key) or [])
        series: list[float | None] = [
            prev_vals[i] if i < len(prev_vals) else None for i in range(n)
        ]
        k = 2.0 / (period + 1)
        # Need a seed: last known value before start, or full recompute if missing.
        seed_i = start - 1
        while seed_i >= 0 and series[seed_i] is None:
            seed_i -= 1
        if seed_i < 0 or series[seed_i] is None:
            out[key] = _ema(closes, period)
            continue
        prev_ema = float(series[seed_i])
        for i in range(seed_i + 1, n):
            if i < period - 1:
                series[i] = None
                continue
            if i == period - 1 and series[i] is None:
                series[i] = sum(closes[:period]) / period
                prev_ema = float(series[i])
                continue
            prev_ema = closes[i] * k + prev_ema * (1.0 - k)
            series[i] = prev_ema
        out[key] = series
    return out
