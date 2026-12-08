"""Demo SMA — P1 sample for the Python indicator runtime."""

META = {
    "id": "demo_sma",
    "name": "Demo SMA",
    "placement": "overlay",
    "inputs": {
        "length": {"default": 20, "kind": "int", "min": 1},
    },
    "plots": [
        {"key": "sma", "title": "SMA"},
    ],
}


def calculate(bars, inputs):
    """Return series aligned with bars; warm-up uses None."""
    length = int(inputs.get("length", 20))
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
