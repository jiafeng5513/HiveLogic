"""S1 rule probes. Expected values are hand fixtures, not TradingView exports."""

import pytest

from .test_study import HOUR, invoke

START = 1704067200000  # 2024-01-01 UTC


def replay(name, prices, *, start=START, flat=False):
    bars = [
        dict(time=start + i * HOUR, open=p, close=p, volume=100,
             high=p if flat else 200, low=p if flat else 100)
        for i, p in enumerate(prices)
    ]
    return invoke(dict(
        exchange="binance", product="spot", symbol="BTCUSDT", timeframe="1h",
        strategy=f"s1_{name}.py", bars=bars, asOfMs=start + len(bars) * HOUR,
    ))


def test_stochastic_confirmations():
    prices = [150] * 18 + [190, 110]
    report = replay("stochastic", prices)
    up, down = report["decisions"]
    assert up == replay("stochastic", prices[:-1])["decisions"][0]
    assert up["checks"] == dict(上穿=True, 下穿=False, 多头信号=True, 空头信号=False)
    assert down["checks"] == dict(上穿=False, 下穿=True, 多头信号=False, 空头信号=True)
    for row, expected in [(up, 60), (down, 50)]:
        assert float(row["observations"]["K"]) == expected
        assert float(row["observations"]["D"]) == pytest.approx(160 / 3)
    assert not report["fills"]


@pytest.mark.parametrize("base,last,cross,signal", [
    (175, 195, "上穿", "多头信号"),  # K = 80
    (125, 105, "下穿", "空头信号"),  # K = 20
])
def test_stochastic_strict_thresholds(base, last, cross, signal):
    row, = replay("stochastic", [base] * 18 + [last])["decisions"]
    assert row["checks"][cross] is True
    assert row["checks"][signal] is False


def test_stochastic_no_range():
    row, = replay("stochastic", [150] * 19, flat=True)["decisions"]
    assert all(value is None for value in row["checks"].values())


def test_vegas_buy1():
    prices = [150] * 3 + [160, 160, 120, 120]
    report = replay("vegas", prices)
    rows = report["decisions"]
    assert [r["side"] for r in rows] == [None, None, "buy", None, "sell", None]
    assert rows[2]["checks"] == dict(日期内=True, 快线上穿=True, 均线差为正=True, 中线下穿=False)
    assert rows[4]["checks"]["中线下穿"] is True
    assert [(f["side"], f["signalTime"], f["time"]) for f in report["fills"]] == [
        (side, START + i * HOUR, START + (i + 1) * HOUR)
        for side, i in [("buy", 3), ("sell", 5)]
    ]
    for line, n in zip(report["lines"], [36, 144, 576], strict=True):
        assert line["name"] == f"EMA{n}"
        assert line["values"][2] == pytest.approx(150 + 20 / (n + 1))
    last = replay("vegas", prices[:4])["decisions"][-1]
    assert last["checks"] == rows[2]["checks"]
    assert last["side"] == "buy" and last["status"] == "no_next_open"


def test_vegas_end_exclusive():
    report = replay("vegas", [150, 160, 160], start=1919721600000 - HOUR)
    row = report["decisions"][0]
    assert row["checks"]["快线上穿"] and not row["checks"]["日期内"]
    assert not report["fills"]
