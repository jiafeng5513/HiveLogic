"""
UT Bot Alerts overlay.

Reference: docs/pine_scripts/indicators/UTBotAlerts.pine

Heikin Ashi switch only replaces the close used in calculations; chart candles
stay as the original OHLC series.
"""

from __future__ import annotations

from hivelogic import Bool, Float, IndicatorContext, Inputs, Int, Position, Shape, indicator
from hivelogic.ta import atr, crossover


class Params(Inputs):
    keyValue = Float(1.0, min=0.1, label="Key Value")
    atrPeriod = Int(10, min=1, label="ATR Period")
    heikinAshi = Bool(False, label="Signals from Heikin Ashi Candles")


def _heikin_ashi_close(bars) -> list[float]:
    """HA close from the same OHLC bars (does not alter chart candles)."""
    n = len(bars)
    if n == 0:
        return []
    ha_close: list[float] = []
    ha_open: list[float] = []
    for i, bar in enumerate(bars):
        o = bar.open
        h = bar.high
        l = bar.low
        c = bar.close
        hc = (o + h + l + c) / 4.0
        if i == 0:
            ho = (o + c) / 2.0
        else:
            ho = (ha_open[i - 1] + ha_close[i - 1]) / 2.0
        ha_open.append(ho)
        ha_close.append(hc)
    return ha_close


@indicator("UT Bot", short_name="UT",
           lookback=(39, Params.atrPeriod))
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars, p = ctx.bars, ctx.inputs
    key = p.keyValue
    period = p.atrPeriod
    use_ha = p.heikinAshi

    highs = [b.high for b in bars]
    lows = [b.low for b in bars]
    closes = [b.close for b in bars]
    n = len(bars)

    src = _heikin_ashi_close(bars) if use_ha else closes
    x_atr = atr(highs, lows, closes, period)

    stop: list[float | None] = [None] * n
    buy = [False] * n
    sell = [False] * n
    bar_color: list[str | None] = [None] * n

    for i in range(n):
        volatility = x_atr[i]
        loss = None if volatility is None else key * volatility
        if loss is None:
            continue
        prev = (stop[i - 1] or 0.0) if i else 0.0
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

    for i, limit in enumerate(stop):
        if limit is None:
            continue
        if src[i] > limit and above[i]:
            buy[i] = True  # marker value; position is belowBar
        if src[i] < limit and below[i]:
            sell[i] = True
        if src[i] > limit:
            bar_color[i] = "#26a69a"  # green
        elif src[i] < limit:
            bar_color[i] = "#ef5350"  # red
        # equal → leave None so barColor does not paint

    ctx.plot.marker(buy, "Buy", key="buy", shape=Shape.LABEL_UP,
                    at=1.0, color="#26a69a", text_color="#ffffff")
    ctx.plot.marker(sell, "Sell", key="sell", shape=Shape.LABEL_DOWN,
                    position=Position.ABOVE_BAR, at=1.0, color="#ef5350", text_color="#ffffff")
    ctx.plot.bar_color(bar_color, "Bar Color", key="barPaint", fallback="#26a69a")
