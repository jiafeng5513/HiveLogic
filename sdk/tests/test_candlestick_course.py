"""Run the same standalone files learners extract, including a live last bar."""
import json
from pathlib import Path
from shutil import copyfile

import pytest

from hivelogic.runtime import run_calculate

BOOK = Path(__file__).resolve().parents[2] / "courses" / "candlestick-basics"


def sample(name):
    return json.loads((BOOK / "data" / f"{name}.json").read_text(encoding="utf8"))


@pytest.fixture
def calculate(tmp_path):
    scripts = tmp_path / "indicators"
    scripts.mkdir()

    def run(name, rows, *, daily=False, live=False, **inputs):
        path = scripts / f"{name}.py"
        copyfile(BOOK / "examples" / path.name, path)
        duration = 86_400_000 if daily else 3_600_000
        result = run_calculate(
            request_id="course", script_path=str(path), bars=rows, inputs=inputs,
            context=dict(exchange="okx", product="spot", symbol="BTC-USDT",
                         timeframe="1d" if daily else "1h",
                         asOfMs=rows[-1]["time"] + duration - int(live)))
        assert not result.diagnostics, result.diagnostics
        return {p["title"]: result.series[p["key"]] for p in result.meta["plots"]}

    return run


@pytest.mark.parametrize("name,expected", [("fall", [True, True, True, False]),
                                           ("rise", [True, True, False, False])])
def test_ratio(calculate, name, expected):
    rows = sample(name)
    for ratio, hit in zip([1, 2, 3, 5], expected):
        points = calculate("long_shadow", rows, daily=True, ratio=ratio)
        assert points["长下影"][-1] == (rows[-1]["low"] if hit else None)


@pytest.mark.parametrize("name", ["long_shadow", "shadow_range", "shadow_context"])
def test_wait_for_close(calculate, name):
    rows = sample("down")
    live = calculate(name, rows, live=True)
    closed = calculate(name, rows)
    assert any(v[-1] == 88 for v in closed.values())
    for key, values in live.items():
        assert values == closed[key][:-1] + [None]


def test_two_definitions(calculate):
    rows = sample("boundary")
    assert calculate("long_shadow", rows)["长下影"] == [96, 96, 95, None]
    assert calculate("shadow_range", rows)["超过全长三分之二"] == [None, None, 95, None]


@pytest.mark.parametrize("case,label", [("down", "下行"), ("up", "上行"), ("flat", "持平"),
                                         ("fall", "下行"), ("rise", "上行")])
def test_context(calculate, case, label):
    rows = sample(case)
    layers = calculate("shadow_context", rows, daily=case in ("fall", "rise"))
    assert len(layers) == 3
    assert {k: v[-1] for k, v in layers.items() if v[-1] is not None} == {
        label + "后长下影": rows[-1]["low"]
    }


def test_history_boundary_and_future(calculate):
    rows = sample("flat")
    short = calculate("shadow_context", rows[1:])
    assert all(v[-1] is None for v in short.values())
    assert calculate("shadow_context", rows, period=1)["上行后长下影"][-1] == 90
    before = calculate("shadow_context", sample("down"))
    after = calculate("shadow_context", sample("after"))
    assert before == {k: v[:-3] for k, v in after.items()}
