"""Demo SMA — P1 sample for the Python indicator runtime."""

META = {
    "id": "demo_sma",
    "name": "Demo SMA",
    "shortName": "SMA",
    "placement": "overlay",
    "lookback": 20,
    "inputs": {
        "length": {"default": 20, "kind": "int", "min": 1, "label": "Length"},
    },
    "plots": [
        {"key": "sma", "title": "SMA", "color": 0},
    ],
}


def calculate(bars, inputs):
    """Return series aligned with bars; warm-up uses None."""
    try:
        length = int(inputs.get("length", 20))
    except (TypeError, ValueError):
        length = 20
    if length < 1:
        length = 1

    closes = [float(bar["close"]) for bar in bars]
    n = len(closes)
    sma: list[float | None] = [None] * n
    if n == 0:
        return {"sma": sma}

    running = 0.0
    for i, close in enumerate(closes):
        running += close
        if i >= length:
            running -= closes[i - length]
        if i >= length - 1:
            sma[i] = running / length
    return {"sma": sma}


def update(bars, inputs, prev, from_index):
    """Recompute from from_index (SMA needs a short lookback window)."""
    try:
        length = int(inputs.get("length", 20))
    except (TypeError, ValueError):
        length = 20
    if length < 1:
        length = 1

    closes = [float(bar["close"]) for bar in bars]
    n = len(closes)
    prev_sma = list(prev.get("sma") or [])
    out = [prev_sma[i] if i < len(prev_sma) else None for i in range(n)]
    start = max(0, int(from_index) - length + 1)
    for i in range(start, n):
        if i < length - 1:
            out[i] = None
            continue
        window = closes[i - length + 1 : i + 1]
        out[i] = sum(window) / length
    return {"sma": out}
