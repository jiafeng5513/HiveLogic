"""Unit tests for hivelogic.ta building blocks."""

from __future__ import annotations

from hivelogic.ta import change, ema, highest, lowest, rma, sma, stdev, true_range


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


def test_rma_seed():
    data = [1.0, 2.0, 3.0, 4.0]
    out = rma(data, 3)
    assert out[2] == 2.0
    # (2 * 2 + 4) / 3
    assert abs(out[3] - (2.0 * 2 + 4.0) / 3) < 1e-12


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
