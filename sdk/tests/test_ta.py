"""Unit tests for hivelogic.ta building blocks."""

from __future__ import annotations

from hivelogic.ta import (
    atr,
    change,
    cross,
    crossover,
    crossunder,
    ema,
    highest,
    hl2,
    hlc3,
    lowest,
    linreg,
    ohlc4,
    pivothigh,
    pivotlow,
    rma,
    sma,
    stdev,
    true_range,
)


def test_sma_warmup():
    data = [1.0, 2.0, 3.0, 4.0, 5.0]
    out = sma(data, 3)
    assert out[:2] == [None, None]
    assert out[2] == 2.0
    assert out[3] == 3.0
    assert out[4] == 4.0


def test_ema_sma_seed_matches_vegas_style():
    closes = [float(i) for i in range(1, 11)]
    period = 3
    out = ema(closes, period)
    assert out[0] is None and out[1] is None
    seed = (1 + 2 + 3) / 3
    assert out[2] == seed
    k = 2.0 / (period + 1)
    expected = seed
    for i in range(3, 10):
        expected = closes[i] * k + expected * (1.0 - k)
        assert abs(out[i] - expected) < 1e-12


def test_rma_seed_sma_default():
    data = [1.0, 2.0, 3.0, 4.0]
    out = rma(data, 3)
    assert out[2] == 2.0
    # (2 * 2 + 4) / 3
    assert abs(out[3] - (2.0 * 2 + 4.0) / 3) < 1e-12
    assert rma(data, 3, seed="sma") == out


def test_rma_seed_zero_pinned():
    """ADX-style sum-form Wilder: prev - prev/period + x, starting at 0."""
    data = [1.0, 2.0, 3.0, 4.0]
    period = 3
    out = rma(data, period, seed="zero")
    prev = 0.0
    expected: list[float] = []
    for x in data:
        prev = prev - prev / period + x
        expected.append(prev)
    assert out == expected
    # First bar is the raw value; diverges from SMA-seeded rma.
    assert out[0] == 1.0
    assert out[2] != rma(data, period, seed="sma")[2]


def test_stdev_highest_lowest_change():
    data = [1.0, 2.0, 3.0, 4.0]
    assert highest(data, 2)[1] == 2.0
    assert lowest(data, 2)[1] == 1.0
    assert change(data, 1)[1] == 1.0
    assert stdev(data, 2)[1] is not None


def test_true_range():
    high = [10.0, 12.0, 11.0]
    low = [8.0, 9.0, 9.5]
    close = [9.0, 10.0, 10.5]
    tr = true_range(high, low, close)
    assert tr[0] == 2.0
    # max(12-9, |12-9|, |9-9|) = 3
    assert tr[1] == 3.0


def test_atr_is_rma_of_true_range():
    high = [10.0, 12.0, 11.0, 13.0, 12.5]
    low = [8.0, 9.0, 9.5, 10.0, 10.5]
    close = [9.0, 10.0, 10.5, 12.0, 11.0]
    period = 3
    assert atr(high, low, close, period) == rma(true_range(high, low, close), period)


def test_linreg_offset_zero_pinned():
    # y = 1,2,3,4,5 — perfect line slope 1; at offset 0 equals last y when window full.
    data = [1.0, 2.0, 3.0, 4.0, 5.0]
    out = linreg(data, 3, offset=0)
    assert out[0] is None and out[1] is None
    assert abs(out[2] - 3.0) < 1e-12
    assert abs(out[3] - 4.0) < 1e-12
    assert abs(out[4] - 5.0) < 1e-12
    # offset=1 evaluates one bar left of the window end.
    out1 = linreg(data, 3, offset=1)
    assert abs(out1[2] - 2.0) < 1e-12


def test_cross_helpers():
    a = [1.0, 1.0, 3.0, 2.0, 0.0]
    b = [2.0, 2.0, 2.0, 2.0, 2.0]
    assert crossover(a, b) == [None, False, True, False, False]
    assert crossunder(a, b) == [None, False, False, False, True]
    assert cross(a, b) == [None, False, True, False, True]


def test_pivothigh_pivotlow_on_pivot_bar():
    # Confirm at index 4 that index 2 (value 5) is a pivot high with left=2,right=2.
    highs = [1.0, 2.0, 5.0, 3.0, 2.0, 4.0]
    ph = pivothigh(highs, 2, 2)
    assert ph[2] == 5.0
    assert ph[4] is None  # not written on confirmation bar
    lows = [5.0, 4.0, 1.0, 3.0, 4.0]
    pl = pivotlow(lows, 2, 2)
    assert pl[2] == 1.0
    assert all(v is None for i, v in enumerate(pl) if i != 2)


def test_hl_sources():
    o = [1.0, 2.0]
    h = [4.0, 6.0]
    l = [0.0, 2.0]
    c = [2.0, 4.0]
    assert hl2(h, l) == [2.0, 4.0]
    assert hlc3(h, l, c) == [(4 + 0 + 2) / 3, (6 + 2 + 4) / 3]
    assert ohlc4(o, h, l, c) == [(1 + 4 + 0 + 2) / 4, (2 + 6 + 2 + 4) / 4]
