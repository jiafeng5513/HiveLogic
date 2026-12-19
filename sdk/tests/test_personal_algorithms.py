"""S0.1: typed algorithms without a chart, data service or trading engine."""

import subprocess
import sys
from dataclasses import FrozenInstanceError
from pathlib import Path

import pytest

from hivelogic import Bars, BoolSeries, FloatSeries
from hivelogic.ta import highest

WORKSPACE = Path(__file__).resolve().parents[2] / "workspace"
HOUR = 3_600_000
HIGH = [99, 100, 98, 101, 103, 105, 104]
CLOSE = [98, 99, 97, 100, 102, 104, 99]


@pytest.fixture
def patterns(monkeypatch):
    monkeypatch.syspath_prepend(str(WORKSPACE))
    from library import patterns

    return patterns


def records():
    return [
        {
            "time": i * HOUR,
            "open": c,
            "high": h,
            "low": c - 1,
            "close": c,
            "volume": 100,
        }
        for i, (h, c) in enumerate(zip(HIGH, CLOSE))
    ]


def sample(rows=None, *, product="spot", symbol="BTCUSDT", as_of=7 * HOUR):
    return Bars(
        records() if rows is None else rows,
        exchange="binance",
        product=product,
        symbol=symbol,
        timeframe="1h",
        as_of_ms=as_of,
    )


def test_breakout_and_all_prefixes(patterns):
    bars = sample()
    full = patterns.breakout_details(bars)
    assert list(full.resistance) == [None, None, None, 100, 101, 103, 105]
    assert list(full.signal) == [None, None, None, False, True, True, False]
    assert list(bars.high > full.resistance) == [
        None,
        None,
        None,
        True,
        True,
        True,
        False,
    ]
    assert list(patterns.valid_breakout(bars)) == list(full.signal)
    for n in range(len(bars) + 1):
        part = patterns.breakout_details(bars[:n])
        assert part.signal.axis == bars[:n].axis
        assert list(part.signal) == list(full.signal[:n])
        assert list(part.resistance) == list(full.resistance[:n])
    for period in (1, 2, 3, 7, 10):
        expected = [
            None if i < period else c > max(HIGH[i - period : i])
            for i, c in enumerate(CLOSE)
        ]
        assert list(patterns.valid_breakout(bars, period)) == expected
    for invalid in (0, -1, True, 1.5):
        with pytest.raises(ValueError):
            patterns.valid_breakout(bars, invalid)


def test_axis_and_indexing():
    rows = records()
    bars = sample(rows)
    rows[0]["close"] = 999
    assert bars.symbol == "BTCUSDT" and bars[-3:].timeframe == "1h"
    assert bars[0].close == bars.close[0] == 98
    assert bars[-1].close == bars.close[-1] == 99
    assert list(bars[-3:].close) == list(bars.close[-3:])
    assert list(bars.time[:0]) == []
    assert list(bars.close.shift(10)) == [None] * 7
    assert list(bars.close.shift(-1)) == CLOSE[1:] + [None]
    assert list(bars.close.shift(1)) == [None] + CLOSE[:-1]
    with pytest.raises(IndexError):
        _ = bars.close[-8]
    with pytest.raises(FrozenInstanceError):
        bars[0].close = 0
    with pytest.raises(TypeError):
        bool(bars.close)
    for other in (sample(symbol="ETHUSDT").close, bars.close[::-1]):
        with pytest.raises(ValueError, match="axis"):
            _ = bars.high > other
    assert highest(HIGH, 3) == list(highest(bars.high, 3))
    shifted = bars.close.shift(1)
    exported = shifted.to_numpy()
    assert exported.mask.tolist() == [True] + [False] * 6
    exported[1] = 1000
    assert shifted[1] == bars.close[0] == 98


def test_result_validation(patterns):
    bars = sample()
    cls = patterns.Breakout
    signal = patterns.valid_breakout(bars)
    assert isinstance(signal, BoolSeries)
    assert isinstance(bars.high, FloatSeries)
    with pytest.raises(TypeError):
        cls(resistance=bars.high)
    with pytest.raises(TypeError):
        cls(resistance=bars.high, singal=signal)
    with pytest.raises(TypeError, match="signal"):
        cls(resistance=bars.high, signal=bars.close)
    with pytest.raises(ValueError, match="axis"):
        cls(resistance=bars.high, signal=signal[:-1])
    with pytest.raises(TypeError):
        BoolSeries([1] * 7, axis=bars.axis)


@pytest.mark.parametrize(
    "change",
    [
        {"time": 0},
        {"time": 3 * HOUR},
        {"time": 1},
        {"close": float("nan")},
        {"high": float("inf")},
        {"volume": -1},
        {"low": 0},
        {"open": True},
        {"close": 150},
        {"low": 100},
        {"high": 1},
    ],
)
def test_bad_row(change):
    rows = records()
    rows[1].update(change)
    with pytest.raises(ValueError, match="row 1"):
        sample(rows)


def test_closed_spot_only():
    with pytest.raises(ValueError, match="unclosed"):
        sample(as_of=7 * HOUR - 1)
    with pytest.raises(ValueError, match="spot"):
        sample(product="usdm")
    rows = records()
    del rows[2]["open"]
    with pytest.raises(ValueError, match="open"):
        sample(rows)
    bars = Bars(
        records()[:1],
        exchange="okx",
        product="spot",
        symbol="BTC-USDT",
        timeframe="15m",
        as_of_ms=900_000,
    )
    assert len(bars) == 1


def test_same_import_in_two_workspace_processes(tmp_path):
    # Each worker starts in its own root with an independently edited module.
    source = (WORKSPACE / "library/patterns.py").read_text()
    for name, column, expected in (
        ("close", "close", "False"),
        ("wick", "high", "True"),
    ):
        root = tmp_path / name
        package = root / "library"
        package.mkdir(parents=True)
        (package / "__init__.py").touch()
        (package / "patterns.py").write_text(
            source.replace("bars.close >", f"bars.{column} >")
        )
        code = f"""
from hivelogic import Bars
from library.patterns import valid_breakout
bars = Bars({records()!r}, exchange='binance', product='spot', symbol='BTCUSDT',
            timeframe='1h', as_of_ms={7 * HOUR})
print(valid_breakout(bars)[3])
"""
        result = subprocess.run(
            [sys.executable, "-B", "-c", code],
            cwd=root,
            check=True,
            text=True,
            capture_output=True,
            timeout=15,
        )
        assert result.stdout.strip() == expected
