"""
Squeeze Momentum Indicator [LazyBear].

Reference: docs/pine_scripts/indicators/SqueezeMomentumIndicator.pine
@author LazyBear — keep attribution when redistributing.

Note: the checked-in Pine uses `multKC` for BB width; this sample follows the
common LazyBear formula (`mult` for BB, `multKC` for KC).
"""

from __future__ import annotations

from hivelogic.ta import highest, linreg, lowest, sma, stdev, true_range

META = {
    "id": "squeeze_momentum",
    "name": "Squeeze Momentum",
    "shortName": "SQZ",
    "placement": "panel",
    "lookback": 40,
    "inputs": {
        "bbLength": {"default": 20, "kind": "int", "min": 1, "label": "BB Length"},
        "bbMult": {"default": 2.0, "kind": "float", "min": 0.1, "step": 0.1, "label": "BB MultFactor"},
        "kcLength": {"default": 20, "kind": "int", "min": 1, "label": "KC Length"},
        "kcMult": {"default": 1.5, "kind": "float", "min": 0.1, "step": 0.1, "label": "KC MultFactor"},
        "useTrueRange": {"default": True, "kind": "bool", "label": "Use TrueRange (KC)"},
    },
    "plots": [
        {
            "key": "val",
            "title": "Momentum",
            "color": 0,
            "kind": "histogram",
            "paletteBy": "val_color",
            "width": 4,
        },
        {
            "key": "zero",
            "title": "Squeeze",
            "color": 4,
            "kind": "markers",
            "shape": "cross",
            "position": "value",
            "paletteBy": "sqz_color",
            "width": 2,
        },
    ],
    "levels": [0],
    "scale": {"zero": True},
    "style": {
        # 0 lime, 1 green, 2 red, 3 maroon, 4 blue, 5 black, 6 gray
        "colors": ["#00e676", "#00897b", "#ef5350", "#8b0000", "#2196f3", "#000000", "#787b86"],
        "lineWidths": [4, 2],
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
    length = _int(inputs, "bbLength", 20)
    mult = _float(inputs, "bbMult", 2.0)
    length_kc = _int(inputs, "kcLength", 20)
    mult_kc = _float(inputs, "kcMult", 1.5)
    use_tr = bool(inputs.get("useTrueRange", True))

    closes = [float(b["close"]) for b in bars]
    highs = [float(b["high"]) for b in bars]
    lows = [float(b["low"]) for b in bars]
    n = len(bars)

    basis = sma(closes, length)
    dev = [None if s is None else mult * s for s in stdev(closes, length)]
    upper_bb = [
        None if b is None or d is None else b + d for b, d in zip(basis, dev)
    ]
    lower_bb = [
        None if b is None or d is None else b - d for b, d in zip(basis, dev)
    ]

    ma = sma(closes, length_kc)
    if use_tr:
        rng = true_range(highs, lows, closes)
    else:
        rng = [h - l for h, l in zip(highs, lows)]
    rangema = sma(rng, length_kc)
    upper_kc = [
        None if m is None or r is None else m + r * mult_kc for m, r in zip(ma, rangema)
    ]
    lower_kc = [
        None if m is None or r is None else m - r * mult_kc for m, r in zip(ma, rangema)
    ]

    hi = highest(highs, length_kc)
    lo = lowest(lows, length_kc)
    mid_sma = sma(closes, length_kc)
    # source - avg(avg(highest, lowest), sma(close))
    src: list[float | None] = []
    for i in range(n):
        if hi[i] is None or lo[i] is None or mid_sma[i] is None:
            src.append(None)
            continue
        mid_hl = (hi[i] + lo[i]) / 2.0
        mid = (mid_hl + mid_sma[i]) / 2.0
        src.append(closes[i] - mid)

    val = linreg(src, length_kc, 0)

    val_color: list[float | None] = []
    sqz_color: list[float | None] = []
    zero: list[float | None] = []
    prev = None
    for i in range(n):
        v = val[i]
        if v is None or upper_bb[i] is None or lower_bb[i] is None or upper_kc[i] is None or lower_kc[i] is None:
            val_color.append(None)
            sqz_color.append(None)
            zero.append(None)
            prev = v
            continue

        sqz_on = lower_bb[i] > lower_kc[i] and upper_bb[i] < upper_kc[i]
        sqz_off = lower_bb[i] < lower_kc[i] and upper_bb[i] > upper_kc[i]
        no_sqz = (not sqz_on) and (not sqz_off)

        if v > 0:
            # lime if rising else green
            color = 0 if prev is None or v > prev else 1
        else:
            # red if falling else maroon
            color = 2 if prev is None or v < prev else 3
        val_color.append(float(color))

        # blue / black / gray
        if no_sqz:
            sqz_color.append(4.0)
        elif sqz_on:
            sqz_color.append(5.0)
        else:
            sqz_color.append(6.0)
        zero.append(0.0)
        prev = v

    return {
        "series": {
            "val": val,
            "val_color": val_color,
            "zero": zero,
            "sqz_color": sqz_color,
        },
        "palette": ["#00e676", "#00897b", "#ef5350", "#8b0000", "#2196f3", "#000000", "#787b86"],
    }
