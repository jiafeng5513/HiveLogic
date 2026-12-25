"""Compare migration candidates to frozen, pre-15.1 results without refreshing them."""

import gzip
import json
import math
import subprocess
import sys
from pathlib import Path

import pytest

from .cases import INDICATORS, STRATEGIES, ROOT, candles, indicator, visual

EXPECTED = Path(__file__).parent / "expected"


def load(folder, case):
    with gzip.open(folder / f"{case}.json.gz", "rt", encoding="utf-8") as f:
        return json.load(f)


def compare(actual, expected, path):
    """Keep UTC milliseconds, nulls, booleans, statuses and decimal strings exact."""
    if type(expected) is float:
        assert type(actual) in (float, int) and math.isclose(
            actual, expected, rel_tol=1e-10, abs_tol=1e-8
        ), f"{path}: {actual} != {expected}"
        return
    assert type(actual) is type(expected), f"{path}: expected {type(expected).__name__}"
    if isinstance(expected, dict):
        assert actual.keys() == expected.keys(), path
        for key in expected:
            compare(actual[key], expected[key], f"{path}.{key}")
    elif isinstance(expected, list):
        assert len(actual) == len(expected), path
        for i, value in enumerate(expected):
            compare(actual[i], value, f"{path}[{i}]")
    else:
        assert actual == expected, path


@pytest.fixture(scope="module")
def candidate(tmp_path_factory):
    # Keep script loader and workspace.library bindings out of the pytest process.
    folder = tmp_path_factory.mktemp("baseline15") / "candidate"
    subprocess.run(
        [sys.executable, "-m", "tests.baseline15.capture", str(folder)],
        cwd=Path(__file__).resolve().parents[2], check=True,
    )
    return folder


@pytest.mark.parametrize("case", [
    "market", *(f"indicator-{name}" for name in INDICATORS),
    *(f"strategy-{name}" for name in STRATEGIES),
])
def test_frozen_output(candidate, case):
    compare(load(candidate, case), load(EXPECTED, case), case)


@pytest.mark.parametrize("name", ["demo", "vegas"])
@pytest.mark.parametrize("mode", ["append", "replace_tip"])
def test_incremental_matches_full(name, mode):
    bars = candles()
    previous = bars[:-1]
    if mode == "replace_tip":
        previous = [*previous, {**bars[-1], "close": bars[-1]["open"]}]
    prefix = indicator(name, previous).series
    result = indicator(name, bars, from_index=len(bars) - 1, prev_series=prefix)
    compare(result.series, load(EXPECTED, f"indicator-{name}")["series"], f"{name}.{mode}")


def test_breakout_confirmation(monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT))
    bars = candles()
    confirmed = load(EXPECTED, "indicator-breakout")["series"]["signal"]
    assert confirmed[-1] == bars[-1]["low"]
    pending = indicator("breakout", bars, before_close=True).series["signal"]
    assert pending == confirmed[:-1] + [None]
    # Same high, but the close falls back below resistance.
    bars[-1]["close"] = bars[-1]["low"]
    assert indicator("breakout", bars).series["signal"] == pending


def test_compare_resolved_colors():
    bars = candles()
    result = indicator("macd", bars)
    expected = visual(result, bars)
    result.palette.reverse()
    for key in {p["paletteBy"] for p in result.meta["plots"] if "paletteBy" in p}:
        result.series[key] = [
            None if i is None else len(result.palette) - 1 - i for i in result.series[key]
        ]
    assert visual(result, bars) == expected
    result.palette[:] = ["#123456"] * len(result.palette)
    assert visual(result, bars) != expected


def test_vegas_instances_and_dynamic_levels():
    from hivelogic.runtime import run_calculate, run_read_meta
    from .cases import MARKET, HOUR

    bars = candles()

    def render(name, **inputs):
        result = run_calculate(request_id="typed", script_path=str(ROOT / "indicators" / f"{name}.py"),
                               bars=bars, inputs=inputs, force_reload=False,
                               context={**MARKET, "asOfMs": bars[-1]["time"] + HOUR})
        assert not result.diagnostics
        return result

    first = render("vegas", ema_filter=5)
    second = render("vegas", ema_filter=42)
    assert first.series["ema_filter"] != second.series["ema_filter"]
    assert first.series["ema_long_2"] == second.series["ema_long_2"]
    assert first.series == render("vegas", ema_filter=5).series
    assert first.meta["style"]["colors"] == ["#f0c14a", "#4fc3f7", "#ab47bc"]
    path = str(ROOT / "indicators/vegas.py")
    assert run_read_meta(script_path=path, inputs={"ema_mid_2": 900})["lookback"] == 901
    adx = render("adx_di", threshold=37)
    assert adx.meta["levels"] == [37]
    assert adx.meta["levelLooks"][0]["price"] == 37
    assert render("wavetrend", osLevel2=-48).meta["levels"] == [0, 60, 53, -60, -48]
