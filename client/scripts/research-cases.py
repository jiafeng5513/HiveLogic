"""Create expected desktop series from the SDK using the course's own inputs."""
import json
import re
import sys
from pathlib import Path

from hivelogic.runtime import run_calculate

book = Path(sys.argv[1])
cases = []


def case(name, sample, *changes):
    rows = []
    for part in sample.split("+"):
        rows.extend(json.loads((book / "data" / f"{part}.json").read_text(encoding="utf8")))
    script = book / "examples" / f"{name}.py"
    source = script.read_text(encoding="utf8")
    title = re.search(r'@indicator\("([^"]+)"', source)[1]
    labels = dict(re.findall(r'(\w+) = (?:Int|Bool)\(.*?label="([^"]+)"', source))
    if name == "harami" and changes:
        rows[-1].update(open=106, high=108, low=101, close=103)
    params = {}
    steps = []
    daily = sample in ("fall", "rise", "outcome")
    for change in ({}, *changes):
        params.update(change)
        result = run_calculate(
            request_id="workbench", script_path=str(script), bars=rows, inputs=dict(params),
            context=dict(exchange="binance", product="spot", symbol="BTCUSDT",
                         timeframe="1d" if daily else "1h",
                         asOfMs=rows[-1]["time"] + (86400000 if daily else 3600000)))
        if result.diagnostics:
            raise ValueError(result.diagnostics)
        steps.append(dict(change=change, series=result.series, drawings=result.drawings or []))
    cases.append(dict(labels=labels, title=title, name=name, rows=rows, sample=sample, steps=steps, daily=daily))


case("direction", "trace")
case("long_shadow", "train", *[dict(ratio=n) for n in (1, 2, 3, 5, 2)])
case("shadow_range", "boundary")
for key in ("down", "up", "after"):
    case("shadow_context", key, dict(period=1), dict(period=7))
case("shadow_context", "flat", dict(period=1), dict(period=7))
case("engulf", "engulf", dict(strict=False), dict(strict=True))
case("midpoint", "midpoint", dict(gap=False), dict(gap=True))
case("harami", "harami-a", dict(opposite=True), dict(opposite=False))
case("harami", "harami-b")
case("doji", "doji", *[dict(percent=n) for n in (0, 20, 10)])
case("stars", "stars", *[dict(percent=n) for n in (10, 9, 30)])
case("toolbox", "overlap", dict(show_single=False), dict(show_single=True))
case("toolbox_plus", "harami-a", dict(show_harami=False), dict(show_harami=True))
case("levels", "levels-stop")
case("levels", "screen", dict(distance=0), dict(distance=1), dict(period=2), dict(period=3))
case("average", "screen", dict(length=3), dict(gap=1), dict(gap=3), dict(length=2))
case("volume", "screen", *[dict(percent=n) for n in (155, 180, 150)])
case("filters", "screen", dict(volume=False), dict(level=False), dict(shape=False),
     dict(shape=True), dict(level=True), dict(volume=True))
case("filters", "screen", *[{k: v} for k in ("shape", "level", "volume") for v in (False, True)])
case("failure", "breach")
for key in ("neck-start", "neck-wick", "neck-close", "neck-a", "neck-b", "neck-c", "neck-hold"):
    case("neckline", key)
case("neckline", "neck-inverse", dict(inverse=True), dict(inverse=False))
case("events", "observation")
case("events", "replay")
case("events", "train")
case("sweep", "train")
case("split", "train+holdout", dict(ratio=2), dict(ratio=3))
case("signals", "train")
case("audit", "train")
case("audit", "unseen", dict(ratio=3), dict(ratio=2))
case("events", "outcome")
for key in ("fall", "rise"):
    case("long_shadow", key, dict(ratio=3), dict(ratio=5), dict(ratio=2))
    case("shadow_context", key, dict(period=1), dict(period=7))
    case("events", key)
assert {c["name"] for c in cases} == {p.stem for p in (book / "examples").glob("*.py")}
# Independent hand checks for the new C12–14 exercises. No drawing is passed to the SDK.
def series(name, sample):
    return next(c["steps"][0]["series"] for c in cases if (c["name"], c["sample"]) == (name, sample))


def hits(values):
    return [i for i, price in enumerate(values) if price is not None]


def anchors(name):
    answer = json.loads((book / "answers" / f"{name}.json").read_text(encoding="utf8"))
    return [d["points"] for d in answer["drawings"]]


fixed = series("failure", "breach")
assert hits(fixed["plot_2"]) == [9] and hits(fixed["plot_3"]) == [10]
left, right = anchors("neck-start")[0]
assert (left["price"], right["price"]) == (100, 102)
assert (left["time"], right["time"]) == (1704081600000, 1704096000000)
neck = series("neckline", "neck-close")
assert neck["plot_0"] == [None] * 17 + [104, 104.5] and hits(neck["plot_3"]) == [18]
assert hits(series("events", "replay")["plot_1"]) == [3]
assert [p["time"] for p in anchors("replay")[1]] == [1704074400000, 1704078000000]
events = series("events", "train")
assert hits(events["signal"]) == [0, 2, 4, 6, 8, 10]
assert hits(events["plot_1"]) == [3, 7, 11]
assert [(d[0]["time"], d[1]["time"]) for d in anchors("train")] == [
    (1704067200000 + i * 3600000, 1704067200000 + (i + 3) * 3600000) for i in range(0, 10, 2)
]
Path(sys.argv[2]).write_text(json.dumps(cases), encoding="utf8")
