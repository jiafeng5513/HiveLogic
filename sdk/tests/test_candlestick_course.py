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


@pytest.mark.parametrize("name,inputs,hits", [
    ("engulf", {}, [1]),
    ("engulf", {"strict": False}, [1, 2]),
    ("midpoint", {}, [1]),
    ("midpoint", {"gap": False}, [1, 3]),
    ("doji", {"percent": 0}, [2, 4]),
    ("doji", {}, [0, 2, 4]),
    ("doji", {"percent": 20}, [0, 1, 2, 4]),
    ("stars", {}, [2, 5]),
    ("stars", {"percent": 10}, [2, 5]),
    ("stars", {"percent": 9}, []),
])
def test_pattern_exercises(calculate, name, inputs, hits):
    rows = sample(name)
    layer, = calculate(name, rows, **inputs).values()
    assert [i for i, value in enumerate(layer) if value is not None] == hits


@pytest.mark.parametrize("name", [
    "engulf", "midpoint", "doji", "stars", "toolbox",
    "levels", "average", "volume", "filters", "failure",
])
def test_no_early_or_retroactive_marks(calculate, name):
    case = "breach" if name in ("levels", "average", "volume", "filters", "failure") else name
    rows = sample("overlap" if case == "toolbox" else case)
    complete = calculate(name, rows)
    for end in range(1, len(rows) + 1):
        assert calculate(name, rows[:end]) == {k: v[:end] for k, v in complete.items()}
        assert calculate(name, rows[:end], live=True) == {
            k: v[:end - 1] + [None] for k, v in complete.items()
        }


def test_reveal_starts_with_question(calculate):
    assert sample("stars")[:2] == sample("pair")
    for close in (104, 105, 107):
        rows = sample("stars")[:3]
        rows[-1]["close"] = close
        assert (calculate("stars", rows)["星形组合"][-1] is not None) == (close > 105)


@pytest.mark.parametrize("case", ["engulf", "midpoint", "doji", "stars", "overlap"])
def test_toolbox_matches_standalone(calculate, case):
    rows = sample(case)
    reference = {}
    for name in ("engulf", "midpoint", "doji", "stars"):
        reference.update(calculate(name, rows))
    assert calculate("toolbox", rows) == reference
    if case == "overlap":
        assert {key: [i for i, x in enumerate(values) if x is not None]
                for key, values in reference.items()} == {
            "吞没": [2, 4], "穿过中点": [], "十字": [4], "星形组合": [2]
        }
    reference["十字"] = [None] * len(rows)
    assert calculate("toolbox", rows, show_single=False) == reference


def marked(values):
    return [i for i, value in enumerate(values) if value is not None]


def test_prior_levels_and_distance(calculate):
    rows = sample("screen")
    lines = calculate("levels", rows)
    assert lines["前低"] == [None] * 3 + [100, 101, 101, 101, 101]
    assert lines["前高"] == [None] * 3 + [111, 110, 115, 115, 115]
    assert marked(lines["靠近前低"]) == [3, 5, 6, 7]
    assert marked(calculate("levels", rows, distance=0)["靠近前低"]) == [6]
    shorter = calculate("levels", rows, period=2)
    assert (shorter["前低"][-1], shorter["前高"][-1]) == (101, 113)


def test_endpoint_vs_sma(calculate):
    rows = sample("screen")
    lines = calculate("average", rows)
    assert lines["收盘均线"] == [None, 107.5, 106.5, 105.5, 110, 113, 111, 108]
    assert marked(lines["此前方向相反"]) == [7]
    assert not marked(calculate("average", rows, length=3)["此前方向相反"])
    assert 7 in marked(calculate("average", rows, gap=1, length=3)["此前方向相反"])


@pytest.mark.parametrize("percent,hits", [(150, [3, 4, 6, 7]), (155, [3, 4, 6]), (180, [3, 4])])
def test_relative_volume(calculate, percent, hits):
    assert marked(calculate("volume", sample("screen"), percent=percent)["达到量能门槛"]) == hits


def test_zero_volume_in_current_and_baseline(calculate):
    rows = sample("screen")
    rows[5]["volume"] = 0
    assert marked(calculate("volume", rows)["达到量能门槛"]) == [3, 4]
    assert marked(calculate("filters", rows)["保留样本"]) == [3]
    assert marked(calculate("filters", rows, volume=False)["保留样本"]) == [3, 5, 7]
    assert marked(calculate("failure", rows)["观察根"]) == [3]
    for row in rows:
        row["volume"] = 0
    assert not marked(calculate("volume", rows)["达到量能门槛"])


@pytest.mark.parametrize("disabled,hits", [
    ((), [3, 7]), (("shape",), [3, 6, 7]), (("level",), [3, 4, 7]),
    (("volume",), [3, 5, 7]), (("volume", "level"), [3, 4, 5, 7]),
    (("shape", "level", "volume"), [3, 4, 5, 6, 7]),
])
def test_filter_switches(calculate, disabled, hits):
    layers = calculate("filters", sample("screen"), **dict.fromkeys(disabled, False))
    assert marked(layers["保留样本"]) == hits


def test_three_distinct_events_and_expiry(calculate):
    rows = sample("breach")
    assert rows[:8] == sample("screen")
    events = calculate("failure", rows)
    assert events["观察根"] == calculate("filters", rows)["保留样本"]
    assert {name: marked(values) for name, values in events.items()} == {
        "观察根": [3, 7], "首次触及": [6, 8], "首次跌破": [9], "首次收在下方": [10]
    }
    rows[8].update(low=98, close=99)
    events = calculate("failure", rows)
    assert marked(events["首次触及"]) == [6, 8]
    assert marked(events["首次跌破"]) == marked(events["首次收在下方"]) == [8]
