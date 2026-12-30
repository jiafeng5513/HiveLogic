"""Run the same standalone files learners extract, including a live last bar."""
import json
from decimal import Decimal
from pathlib import Path
from shutil import copyfile

import pytest

from hivelogic.runtime import run_calculate
from hivelogic.study import study

BOOK = Path(__file__).resolve().parents[2] / "courses" / "candlestick-basics"


@pytest.fixture(autouse=True, params=["candlestick-basics", "hivelogic-research"])
def edition(request, monkeypatch):
    """Read the actual attachments, data and embedded strategy from each edition."""
    monkeypatch.setattr(request.module, "BOOK", BOOK.parent / request.param)


def sample(name):
    return json.loads((BOOK / "data" / f"{name}.json").read_text(encoding="utf8"))


@pytest.fixture
def calculate(tmp_path):
    scripts = tmp_path / "indicators"
    scripts.mkdir()

    def run(name, rows, *, daily=False, live=False, table=False, edits=(), expected_error=None, **inputs):
        path = scripts / f"{name}.py"
        copyfile(BOOK / "examples" / path.name, path)
        if edits:
            source = path.read_text(encoding="utf8")
            for old, new in edits:
                assert source.count(old) == 1
                source = source.replace(old, new)
            path.write_text(source, encoding="utf8")
        duration = 86_400_000 if daily else 3_600_000
        result = run_calculate(
            request_id="course", script_path=str(path), bars=rows, inputs=inputs,
            context=dict(exchange="okx", product="spot", symbol="BTC-USDT",
                         timeframe="1d" if daily else "1h",
                         asOfMs=rows[-1]["time"] + duration - int(live)))
        if expected_error is not None:
            assert result.diagnostics and expected_error in result.diagnostics.message
            return
        assert not result.diagnostics, result.diagnostics
        if table:
            cells = result.drawings[0]["cells"]
            return [[c["text"] for c in cells if c["row"] == row]
                    for row in sorted({c["row"] for c in cells})][1:]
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


def test_event_denominator_and_completion(calculate):
    rows = sample("train")
    flags = calculate("events", rows)
    assert marked(flags["候选"]) == [0, 2, 4, 6, 8, 10]
    assert marked(flags["候选三根内跌破"]) == [3, 7, 11]
    assert calculate("events", rows, table=True) == [
        ["命中", "3/5 (60.0%)", "1"], ["未命中", "4/4 (100.0%)", "2"]]
    # A breach after two bars stays pending until the third closes.
    assert calculate("events", rows[:4], live=True, table=True)[0] == ["命中", "无样本", "2"]
    rows[2]["low"] = 100
    assert calculate("events", rows[:4], table=True)[0] == ["命中", "0/1 (0.0%)", "1"]


def test_parameter_table_and_audit(calculate):
    rows = sample("train")
    assert calculate("sweep", rows, table=True) == [
        ["1", "8", "1", "5/7 (71.4%)"], ["2", "6", "1", "3/5 (60.0%)"],
        ["3", "3", "0", "1/3 (33.3%)"], ["5", "0", "0", "无样本"]]
    audit = calculate("audit", rows, table=True)
    assert [r[0] for r in audit[:-1]] == ["11", "9", "7", "5", "3", "1"]
    assert [r[2] for r in audit[:-1]] == ["跌破", "未破", "跌破", "未破", "跌破", "待定"]
    assert audit[-1] == ["全窗", "待定 1", "3/5 (60.0%)"]
    assert calculate("audit", rows, ratio=4, table=True)[-1][-1] == "0/1 (0.0%)"


def test_separate_holdout(calculate):
    a, b = sample("train"), sample("holdout")
    assert b[0]["time"] == a[-1]["time"] + 3600000
    assert calculate("split", a + b, table=True) == [
        ["A", "3", "1/3 (33.3%)"], ["B", "3", "2/3 (66.7%)"]]
    assert calculate("split", a + b, ratio=2, table=True)[0] == ["A", "5", "3/5 (60.0%)"]
    assert calculate("split", a + b, live=True, table=True)[0][0] == "历史不足"
    assert calculate("events", a + b, table=True) == calculate("events", b, table=True)


@pytest.fixture
def replay_lesson(tmp_path):
    root = tmp_path.resolve()
    (root / "strategies").mkdir()
    chapter = (BOOK / "chapters/signals.md").read_text(encoding="utf8")
    source = chapter.split("```python\n")[1].split("```")[0]
    (root / "strategies/shadow_hold.py").write_text(source, encoding="utf8")

    def replay(rows, **settings):
        request = dict(strategy="shadow_hold.py", bars=rows, asOfMs=rows[-1]["time"] + 3600000,
                       initialCash=1000, feeRate=0.001, slippage=0, exchange="okx",
                       product="spot", symbol="BTC-USDT", timeframe="1h")
        return study(root, {**request, **settings})

    return replay


def test_course_strategy_report(replay_lesson, calculate):
    rows = sample("train")
    assert rows[:5] == sample("replay")
    report = replay_lesson(rows)
    signals = calculate("signals", rows)["原始候选（未检查仓位）"]
    assert [s["checks"]["外形命中"] for s in report["decisions"]] == [v is not None for v in signals]
    assert [f["time"] for f in report["fills"]] == [rows[i]["time"] for i in (1, 4, 5, 8, 9)]
    assert [Decimal(f["price"]) for f in report["fills"]] == [104, 103, 102, 102, 105]
    assert [Decimal(t["pnl"]) for t in report["performance"]["trades"]] == [
        Decimal("-1.207"), Decimal("-0.204")]
    assert report["decisions"][-1]["status"] == "no_next_open"
    assert Decimal(report["equity"]) == Decimal("996.484")
    assert Decimal(report["performance"]["unrealized"]) == Decimal("-2.105")


def test_course_trade_boundaries(replay_lesson):
    rows = sample("replay")
    partial = replay_lesson(rows[:4])
    assert len(partial["fills"]) == 1
    assert partial["decisions"][-1]["status"] == "no_next_open"
    assert not replay_lesson(rows, initialCash=100)["fills"]
    buy, sell = replay_lesson(rows, slippage=0.001)["fills"]
    assert Decimal(buy["price"]) == Decimal("104.104")
    assert Decimal(sell["price"]) == Decimal("102.897")


def test_first_edits(calculate):
    relaxed = calculate("shadow_range", sample("boundary"),
                        edits=[("3 * lower > 2", "3 * lower >= 2")])
    assert marked(relaxed["超过全长三分之二"]) == [1, 2]
    minimum = calculate("doji", sample("doji"), edits=[("span > 0", "span >= 2")])
    assert marked(minimum["十字"]) == [0, 2]


def test_toolbox_homework(calculate):
    chapter = (BOOK / "chapters/toolbox.md").read_text(encoding="utf8")
    field = next(line for line in chapter.split("`") if line.startswith("limit = Int("))
    extra = chapter.split("```python\n")[-1].split("```")[0]
    edits = [
        ("Bool, IndicatorContext", "Bool, Int, IndicatorContext"),
        ("class Params(Inputs):", f"class Params(Inputs):\n    {field}"),
        ("doji(bars[i], 10)", "doji(bars[i], ctx.inputs.limit)"),
        ("position=Position.TOP)", "position=Position.TOP)\n" + extra),
    ]
    for limit, show, expected in [(10, True, [4]), (9, True, []), (10, False, [])]:
        layers = calculate("toolbox", sample("overlap"), edits=edits, limit=limit, show_single=show)
        assert marked(layers["吞没且十字"]) == expected
        assert marked(layers["吞没"]) == [2, 4]


def test_screening_homework(calculate):
    chapter = (BOOK / "chapters/filters.md").read_text(encoding="utf8")
    replacement = chapter.split("```python\n")[-1].split("```")[0]
    edits = [("        near = abs(bar.low - min(b.low for b in prior)) <= 1\n", replacement)]
    assert marked(calculate("filters", sample("screen"), edits=edits)["保留样本"]) == [3]
    assert marked(calculate("filters", sample("screen"), edits=edits, level=False)["保留样本"]) == [3, 4, 7]
    result = calculate("failure", sample("breach"), edits=[("max(3, i - 3)", "max(3, i - 2)")])
    assert {k: marked(v) for k, v in result.items()} == {
        "观察根": [3, 7], "首次触及": [8], "首次跌破": [9], "首次收在下方": []
    }


def test_research_homework(calculate):
    rows = sample("train")
    sweep = calculate("sweep", rows, table=True, edits=[("(1, 2, 3, 5)", "(1, 2, 3, 4, 5)")])
    assert sweep[-2] == ["4", "1", "0", "0/1 (0.0%)"]
    audit = calculate("audit", rows, table=True, edits=[("bars[j].low", "bars[j].close")])
    assert audit[-1] == ["全窗", "待定 1", "0/5 (0.0%)"]


@pytest.mark.parametrize("edition", ["hivelogic-research"], indirect=True)
class TestResearchCourse:
    def test_direction(self, calculate):
        layers = calculate("direction", sample("trace"))
        assert [marked(layers[k]) for k in ("收高", "收低", "开收相等")] == [[0], [1], [2]]

    @pytest.mark.parametrize("name,case", [
        ("direction", "trace"), ("harami", "harami-a"),
        ("toolbox_plus", "harami-a"), ("neckline", "neck-close"),
    ])
    def test_live_tip(self, name, case, calculate):
        rows = sample(case)
        complete = calculate(name, rows)
        live = calculate(name, rows, live=True)
        assert live == {k: v[:-1] + [None] for k, v in complete.items()}

    @pytest.mark.parametrize("ohlc,ordinary,cross,inside", [
        ((103, 114, 102, 106), True, False, False),
        ((106, 108, 101, 103), True, False, True),
        ((102, 108, 101, 107), True, False, True),
        ((102, 108, 101, 108), False, False, True),
        ((105, 108, 102, 105), False, True, True),
        ((105, 105, 105, 105), False, True, True),
        ((99, 108, 99, 106), False, False, True),
        ((100, 108, 99, 103), False, False, True),
    ])
    def test_harami(self, calculate, ohlc, ordinary, cross, inside):
        rows = sample("harami-a")
        rows[-1].update(zip(("open", "high", "low", "close"), ohlc))
        for opposite in (False, True):
            plots = calculate("harami", rows, opposite=opposite)
            match = ordinary and (not opposite or ohlc[-1] > ohlc[0])
            expected = {"普通包孕": match, "十字孕线": cross, "全幅内包": inside,
                        "看涨候选": match or cross, "看跌候选": False}
            assert {k: v[-1] is not None for k, v in plots.items()} == expected
            assert all(v[0] is None for v in plots.values())

    def test_short_context(self, calculate):
        rows = sample("harami-b")
        assert calculate("harami", rows)["看跌候选"][-1] is not None
        short = calculate("harami", rows[-2:])
        assert short["普通包孕"][-1] is not None
        assert short["看跌候选"][-1] is None

    @pytest.mark.parametrize("case", ["harami-a", "harami-b", "overlap", "doji", "stars", "engulf", "midpoint"])
    def test_extension(self, calculate, case):
        rows = sample(case)
        original = calculate("toolbox", rows)
        new = calculate("toolbox_plus", rows)
        standalone = calculate("harami", rows)
        assert marked(new.pop("包孕外形")) == sorted(
            marked(standalone["普通包孕"]) + marked(standalone["十字孕线"]))
        assert new == original
        off = calculate("toolbox_plus", rows, show_harami=False)
        assert not marked(off.pop("包孕外形"))
        assert off == original

    def test_neckline(self, calculate):
        start = sample("neck-start")
        assert all(not marked(v) for v in calculate("neckline", start).values())
        base = sample("neck-close")
        outputs = calculate("neckline", base)
        assert outputs["已知颈线"] == [None] * len(start) + [104, 104.5]
        assert marked(outputs["首次收破"]) == [len(base) - 1]
        for branch in ("neck-a", "neck-b", "neck-c"):
            rows = sample(branch)
            layers = calculate("neckline", rows)
            assert {k: v[:-2] for k, v in layers.items()} == outputs
            assert (layers["触及"][-2] is not None) == (branch != "neck-b")
            assert marked(layers["首次收复"]) == ([len(base)] if branch == "neck-c" else [])
        assert not marked(calculate("neckline", sample("neck-hold"))["首次收破"])
        mirror = calculate("neckline", sample("neck-inverse"), inverse=True)
        assert mirror["已知颈线"][-2:] == [106, 105.5]
        assert marked(mirror["首次收破"]) == [len(base) - 1]
        assert not marked(calculate("neckline", base[10:])["已知颈线"])
        calculate("neckline", base[:-2] + base[-1:], expected_error="expected 1704110400000, got 1704114000000")

    def test_holdout_and_fees(self, calculate, replay_lesson):
        assert calculate("audit", sample("unseen"), table=True, ratio=3)[-1] == ["全窗", "待定 1", "2/4 (50.0%)"]
        report = replay_lesson(sample("train"), feeRate=0)
        assert len(report["fills"]) == 5
        assert Decimal(report["equity"]) == Decimal("997")
        slipped = replay_lesson(sample("train"), slippage=0.001)
        assert Decimal(slipped["equity"]) == Decimal("995.967894")
        assert sum(Decimal(f["fee"]) for f in slipped["fills"]) == Decimal("0.516106")

    def test_hourly_gaps(self, capsys):
        chapter = (BOOK / "chapters/provenance.md").read_text(encoding="utf8")
        blocks = [part.split("```")[0] for part in chapter.split("```python\n")[1:]]
        assert len(blocks) == 2
        scope = {}
        exec("\n".join(blocks), scope)
        assert capsys.readouterr().out.strip() == "[(6, 7200000), (8, 0)]"
        assert scope["bad_steps"]([3_600_000, 7_200_000]) == []
