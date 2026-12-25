"""
Supertrend overlay.

Reference: docs/pine_scripts/indicators/SuperTrend.pine
"""

from __future__ import annotations

from hivelogic import Bool, Choice, Float, IndicatorContext, Inputs, Int, Position, Shape, indicator
from hivelogic.ta import atr, hl2, hlc3, ohlc4, sma, true_range


class Params(Inputs):
    atrPeriod = Int(10, min=1, label="ATR Period")
    source = Choice("hl2", options=["hl2", "close", "hlc3", "ohlc4"], label="Source")
    multiplier = Float(3.0, min=0.1, label="ATR Multiplier")
    changeATR = Bool(True, label="Change ATR Calculation Method")
    showSignals = Bool(True, label="Show Buy/Sell Signals")
    highlighting = Bool(True, label="Highlighter On/Off")


def _source(bars, name: str) -> list[float | None]:
    opens = [b.open for b in bars]
    highs = [b.high for b in bars]
    lows = [b.low for b in bars]
    closes = [b.close for b in bars]
    key = str(name or "hl2").lower()
    if key == "close":
        return list(closes)
    if key == "hlc3":
        return hlc3(highs, lows, closes)
    if key == "ohlc4":
        return ohlc4(opens, highs, lows, closes)
    return hl2(highs, lows)


@indicator("Supertrend", short_name="ST",
           lookback=(39, Params.atrPeriod))
def calculate(ctx: IndicatorContext[Params]) -> None:
    bars, p = ctx.bars, ctx.inputs
    period = p.atrPeriod
    mult = p.multiplier
    change_atr = p.changeATR
    show_signals = p.showSignals
    highlighting = p.highlighting

    highs = [b.high for b in bars]
    lows = [b.low for b in bars]
    closes = [b.close for b in bars]
    opens = [b.open for b in bars]
    n = len(bars)
    src = _source(bars, p.source)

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
    long_fill: list[str | None] = [None] * n
    short_fill: list[str | None] = [None] * n
    up_line: list[float | None] = [None] * n
    dn_line: list[float | None] = [None] * n

    for i in range(n):
        a = atr_series[i]
        if a is None:
            if i > 0:
                trend[i] = trend[i - 1]
            continue

        price = src[i]
        if price is None:
            if i > 0:
                trend[i] = trend[i - 1]
            continue
        basic_up = price - mult * a
        basic_dn = price + mult * a

        if i == 0:
            up[i] = basic_up
            dn[i] = basic_dn
            trend[i] = 1
        else:
            prev_up = up[i - 1]
            if prev_up is None:
                prev_up = basic_up
            prev_dn = dn[i - 1]
            if prev_dn is None:
                prev_dn = basic_dn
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
                long_fill[i] = "#26a69a"
                short_fill[i] = "#ffffff00"
            else:
                long_fill[i] = "#ffffff00"
                short_fill[i] = "#ef5350"
        else:
            long_fill[i] = "#ffffff00"
            short_fill[i] = "#ffffff00"

    upper = ctx.plot.line(up_line, "Up Trend", key="up", color="#26a69a", width=2)
    lower = ctx.plot.line(dn_line, "Down Trend", key="dn", color="#ef5350", width=2)
    center = ctx.plot.line(mid, "", key="mid", color="#787b86", width=0, opacity=0)
    ctx.plot.marker([v is not None for v in buy], "Buy", key="buy", shape=Shape.LABEL_UP,
                    at=buy, position=Position.VALUE, color="#26a69a", text_color="#ffffff")
    ctx.plot.marker([v is not None for v in sell], "Sell", key="sell", shape=Shape.LABEL_DOWN,
                    at=sell, position=Position.VALUE, color="#ef5350", text_color="#ffffff")
    ctx.plot.fill(center, upper, color=long_fill, fallback="#26a69a", opacity=0.15)
    ctx.plot.fill(center, lower, color=short_fill, fallback="#ef5350", opacity=0.15)
