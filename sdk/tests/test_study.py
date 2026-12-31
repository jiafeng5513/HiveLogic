"""Exercise the actual workspace entry points and one-shot runner."""

import json
import shutil
import subprocess
import sys
from decimal import Decimal
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2] / "workspace"
HOUR = 3_600_000


@pytest.fixture
def request_data():
    closes = [98, 99, 97, 100, 102, 104, 98, 100] + [100] * 11 + [110]
    rows = []
    for i, c in enumerate(closes):
        o = {5: 100, 7: 110}.get(i, c)
        rows.append(
            {
                "time": i * HOUR,
                "open": o,
                "high": max(o, c) + 1,
                "low": min(o, c) - 1,
                "close": c,
                "volume": 100,
            }
        )
    return {
        "bars": rows,
        "exchange": "binance",
        "product": "spot",
        "symbol": "BTCUSDT",
        "timeframe": "1h",
        "period": 3,
        "asOfMs": 20 * HOUR,
    }


def invoke(data, root=ROOT):
    p = subprocess.run(
        [sys.executable, "-I", "-X", "utf8", "-B", "-m", "hivelogic.study", str(root)],
        input=json.dumps(data),
        encoding="utf-8",
        capture_output=True,
        check=False,
        timeout=15,
    )
    assert p.returncode == 0, p.stderr
    return json.loads(p.stdout)


def test_event_to_fill(request_data):
    report = invoke(request_data)
    assert report["outcomes"] == {"up": 0, "flat": 0, "down": 2, "incomplete": 1}
    first, repeat, last = report["events"]
    assert [e["time"] // HOUR + 1 for e in report["events"]] == [5, 6, 20]
    assert first["threshold"] == 101 and first["close"] == 102
    assert first["forward"] == pytest.approx(100 / 102 - 1)
    assert first["available"] == first["fillTime"] == 5 * HOUR
    assert repeat["status"] == "already_long" and repeat["fillTime"] is None
    assert last["status"] == "no_next_open" and last["forward"] is None
    assert [f["time"] for f in report["fills"]] == [5 * HOUR, 7 * HOUR]
    assert Decimal(report["equity"]) == Decimal("1098.9")
    assert invoke({**request_data, "period": 10})["events"][0]["time"] == 19 * HOUR


def test_breakout_four_outcomes(request_data, tmp_path):
    # Same 80 hourly candles as the desktop probe, crossing a 50-row page.
    closes = [100] * 80
    closes[3:9] = [110] * 5 + [111]
    closes[49:55] = [110] * 6
    closes[60] = closes[79] = 110
    rows = [dict(time=i * HOUR, open=c, high=c + 1, low=c - 1, close=c, volume=10)
            for i, c in enumerate(closes)]
    data = {**request_data, "bars": rows, "asOfMs": len(rows) * HOUR}
    sample = invoke(data)
    assert sample["outcomes"] == dict(up=1, flat=1, down=1, incomplete=1)
    expected = [3, 49, 60, 79]
    assert [e["time"] for e in sample["events"]] == [i * HOUR for i in expected]
    assert [e["forward"] for e in sample["events"][:3]] == pytest.approx(
        [111 / 110 - 1, 0, 100 / 110 - 1])
    assert sample["events"][-1]["forward"] is None
    report = invoke({**data, "strategy": "breakout.py", "inputs": {"period": 3}})
    assert report["decisions"] == sample["decisions"]
    paged = subprocess.run(
        [sys.executable, "-I", "-X", "utf8", "-B", "-m", "hivelogic.study",
         str(ROOT), str(tmp_path), "50"],
        input=json.dumps(data), encoding="utf-8", capture_output=True, check=True, timeout=15,
    )
    index = json.loads(paged.stdout.splitlines()[-1])["decisionIndex"]
    assert [r["close"] for r in index] == closes[3:]
    column = report["checkNames"].index("价格突破")
    assert [r["time"] for r in index if r["states"][column] == "1"] == [
        i * HOUR for i in expected]
    # Removing the future changes the label, never the confirmation.
    prefix = invoke({**data, "bars": rows[:4], "asOfMs": 4 * HOUR})
    assert prefix["events"][0]["time"] == 3 * HOUR
    assert prefix["events"][0]["forward"] is None


def test_reload_and_reject_divergence(tmp_path, request_data):
    for name in ("library", "indicators", "strategies", "research"):
        shutil.copytree(
            ROOT / name, tmp_path / name, ignore=shutil.ignore_patterns("__pycache__")
        )
    file = tmp_path / "library/patterns.py"
    # The revision includes raw bytes. Preserve the checkout line endings on Windows.
    original = file.read_bytes()
    before = invoke(request_data, tmp_path)
    file.write_bytes(original.replace(b"bars.close >", b"bars.high >"))
    after = invoke(request_data, tmp_path)
    assert before["revision"] != after["revision"]
    assert after["events"][0]["time"] == 3 * HOUR
    file.write_bytes(original)
    assert invoke(request_data, tmp_path) == before
    (tmp_path / "research/breakout.py").write_text("def events(*args): return []")
    with pytest.raises(AssertionError, match="不一致"):
        invoke(request_data, tmp_path)


@pytest.mark.parametrize(
    "field,value,match",
    [
        ("product", "usdm", "spot"),
        ("asOfMs", 19 * HOUR, "unclosed"),
        ("period", 20, "预热"),
    ],
)
def test_reject_unsupported_inputs(request_data, field, value, match):
    with pytest.raises(AssertionError, match=match):
        invoke({**request_data, field: value})


def test_live_indicator_rebinds_same_process(tmp_path, request_data):
    for name in ("library", "indicators"):
        shutil.copytree(
            ROOT / name, tmp_path / name, ignore=shutil.ignore_patterns("__pycache__")
        )
    script = """
import sys,json
from pathlib import Path
from hivelogic.server import calculate,CalculateRequest,MetaRequest,meta
root=Path(sys.argv[1])
path=str(root / "indicators/breakout.py")
data=json.load(sys.stdin)
rows=data.pop("bars")
data["asOfMs"] -= 3600000
assert not meta(MetaRequest(scriptPath=path)).get("diagnostics")
def hits():
    out=calculate(CalculateRequest(requestId="test",scriptPath=path,
                  bars=rows,context=data,forceReload=False))
    assert not out["diagnostics"],out
    return [i+1 for i,x in enumerate(out["series"]["signal"]) if x is not None]
assert hits()==[5,6]
file=root/"library/patterns.py"
file.write_text(file.read_text().replace("bars.close >", "bars.high  >"))
assert hits()==[4,5,6,8], hits()
"""
    proc = subprocess.run(
        [sys.executable, "-I", "-B", "-c", script, str(tmp_path)],
        input=json.dumps(request_data),
        text=True,
        capture_output=True,
        check=False,
        timeout=15,
    )
    assert proc.returncode == 0, proc.stderr


def test_indirect_dependency_and_workspace_isolation(tmp_path, request_data):
    # Exercise one long-running worker without changing pytest's module bindings.
    for name in ("a", "b"):
        root = tmp_path / name
        for folder in ("library", "indicators", "strategies", "research"):
            shutil.copytree(ROOT / folder, root / folder, ignore=shutil.ignore_patterns("__pycache__"))
        lib = root / "library"
        (lib / "patterns.py").rename(lib / "rules.py")
        (lib / "patterns.py").write_text("from .rules import breakout_details, valid_breakout, prior_high\n")
    a = tmp_path / "a"
    rules = a / "library/rules.py"
    original = rules.read_bytes()
    before = invoke(request_data, a)
    rules.write_bytes(original.replace(b"bars.close >", b"bars.high  >"))
    after = invoke(request_data, a)
    assert before["revision"] != after["revision"]
    assert before["events"][0]["time"] == 4 * HOUR
    assert after["events"][0]["time"] == 3 * HOUR
    rules.write_bytes(original)
    assert invoke(request_data, a) == before

    script = r"""
import json, os, sys
from pathlib import Path
from hivelogic.server import calculate, CalculateRequest, meta, MetaRequest
a, b = Path(sys.argv[1]) / 'a', Path(sys.argv[1]) / 'b'
data = json.load(sys.stdin)
rows = data.pop('bars')
def run(root, period=3):
    return calculate(CalculateRequest(requestId='live', scriptPath=str(root/'indicators/breakout.py'),
        bars=rows, inputs={'period':period}, context=data, forceReload=False))
def hits(root, period=3):
    out = run(root, period)
    assert not out['diagnostics'], out
    return [i+1 for i,x in enumerate(out['series']['signal']) if x is not None]
def info():
    return meta(MetaRequest(scriptPath=str(a/'indicators/breakout.py')))
rules = a/'library/rules.py'
original = rules.read_bytes()
stamp = rules.stat().st_mtime_ns
assert hits(a) == [5,6,20]
assert hits(a, 10) == [20]
assert hits(a) == [5,6,20]
assert hits(b) == [5,6,20]
(b/'library').rename(b/'missing')
assert run(b)['diagnostics'], 'deleted library leaked cached functions'
assert hits(a) == [5,6,20]
assert run(b)['diagnostics'], 'another workspace leaked library'
rev = info()['revision']
rules.write_bytes(original.replace(b'bars.close >', b'bars.high  >'))
os.utime(rules, ns=(stamp,stamp))
assert info()['revision'] != rev
assert hits(a) == [4,5,6,8,20]
rules.unlink()
assert 'rules' in run(a)['diagnostics']['message']
rules.write_bytes(b'def broken(:\n')
err = run(a)['diagnostics']
assert Path(err['file']) == rules and err['line'] == 1, err
rules.write_bytes(b'raise RuntimeError("dependency failed")\n')
err = run(a)['diagnostics']
assert Path(err['file']) == rules and err['line'] == 1, err
rules.write_bytes(original)
assert hits(a) == [5,6,20]
init = a/'library/__init__.py'
saved = init.read_bytes()
init.write_bytes(b'raise RuntimeError("init failed")\n')
err = run(a)['diagnostics']
assert Path(err['file']) == init and err['line'] == 1, err
init.unlink()
assert run(a)['diagnostics']
init.write_bytes(saved)
assert hits(a) == [5,6,20]
assert info()['revision'] == rev
"""
    proc = subprocess.run(
        [sys.executable, "-I", "-B", "-X", "utf8", "-c", script, str(tmp_path)],
        input=json.dumps(request_data), encoding="utf-8", capture_output=True, timeout=20,
    )
    assert proc.returncode == 0, proc.stderr


def test_changed_library_during_replay_is_rejected(tmp_path, request_data):
    for folder in ("library", "strategies"):
        shutil.copytree(ROOT / folder, tmp_path / folder, ignore=shutil.ignore_patterns("__pycache__"))
    # Edit deterministically on the first bar instead of racing the subprocess.
    script = tmp_path / "strategies/breakout.py"
    source = script.read_bytes()
    script.write_bytes(source.replace(b"    setup = breakout_details", b"""    from pathlib import Path
    dependency = Path(__file__).parents[1] / "library/patterns.py"
    if not dependency.read_bytes().endswith(b"# changed"):
        with dependency.open("ab") as f:
            f.write(b"# changed")
    setup = breakout_details"""))
    request = {**request_data, "strategy": "breakout.py"}
    with pytest.raises(AssertionError, match="工作区代码已改变"):
        invoke(request, tmp_path)
    retry = invoke(request, tmp_path)
    assert retry["revision"] == invoke({"strategy": "breakout.py", "describe": True}, tmp_path)["revision"]
    assert Decimal(retry["equity"]) == Decimal("1098.9")


def test_performance_round_trip(request_data):
    p = invoke(request_data)["performance"]
    assert (p["wins"], p["losses"], p["flat"]) == (1, 0, 0)
    assert Decimal(p["winRate"]) == 1 and p["profitFactor"] is None
    assert Decimal(p["fees"]) == Decimal("2.1")
    assert Decimal(p["net"]) == Decimal(p["realized"]) == Decimal("97.9")
    assert float(p["benchmark"]) == pytest.approx(99 / 1001)
    assert float(p["returnRate"]) == pytest.approx(97.9 / 1001)
    assert float(p["maxDrawdown"]) == pytest.approx(60 / 1040)
    assert Decimal(p["drawdownAmount"]) == 60
    assert (p["peakTime"], p["troughTime"]) == (6 * HOUR, 7 * HOUR)
    assert len(p["curve"]) == 17 and p["curve"][-1]["time"] == 20 * HOUR
    (trade,) = p["trades"]
    assert trade["bars"] == 2 and trade["pnl"] == p["net"]
    assert trade["fees"] == p["fees"]


@pytest.mark.parametrize("size", [4, 5, 6, 7])
def test_no_closed_trades(request_data, size):
    request_data["bars"] = request_data["bars"][:size]
    p = invoke(request_data)["performance"]
    assert p["trades"] == [] and p["winRate"] is None
    assert p["avgBars"] is None and p["payoff"] is None
    assert Decimal(p["realized"]) == 0
    expected = {6: 39, 7: -21}.get(size, 0)
    assert Decimal(p["net"]) == Decimal(p["unrealized"]) == expected
    assert p["openTime"] == (5 * HOUR if size >= 6 else None)
    if size < 7:
        assert p["peakTime"] is None and Decimal(p["maxDrawdown"]) == 0


def test_mixed_trades_and_slippage(request_data):
    from hivelogic import Bars
    from hivelogic.backtest import run
    from hivelogic.performance import performance

    class Alternate:
        def on_bar(self, ctx):
            if ctx.position.active:
                return ctx.exit_long(reason="sell")
            return ctx.enter_long(reason="buy")

    rows = request_data["bars"][:7]
    for row, price in zip(rows, [100, 100, 120, 120, 110, 110, 110], strict=True):
        row.update(open=price, high=price, low=price, close=price)
    bars = Bars(
        rows,
        as_of_ms=7 * HOUR,
        symbol="BTCUSDT",
        exchange="binance",
        timeframe="1h",
        product="spot",
    )
    replay = run(bars, Alternate(), initial_cash=1000, fee_rate=0)
    p = performance(replay, bars)
    assert (p["wins"], p["losses"], p["flat"]) == (1, 1, 1)
    assert float(p["winRate"]) == pytest.approx(1 / 3)
    assert Decimal(p["profitFactor"]) == Decimal(p["payoff"]) == 2
    assert Decimal(p["avgLoss"]) == -100 and Decimal(p["avgWin"]) == 200
    replay = run(bars[:3], Alternate(), initial_cash=1010, fee_rate=0, slippage=0.01)
    p = performance(replay, bars[:3])
    assert Decimal(p["slipCost"]) == 22
    assert Decimal(p["net"]) == 178
    assert float(p["maxDrawdown"]) == pytest.approx(10 / 1010)


def test_volume_strategy_without_indicator_or_research(tmp_path, request_data):
    for folder in ("strategies", "library"):
        shutil.copytree(ROOT / folder, tmp_path / folder)
    name = "volume_breakout.py"
    schema = invoke({"strategy": name, "describe": True}, tmp_path)
    assert schema["warmup"] == "breakout.window"
    assert schema["fields"]["breakout.ratio"]["default"] == 1.5
    request_data.pop("period")
    request_data["strategy"] = name
    request_data["bars"][5]["volume"] = 200
    report = invoke(request_data, tmp_path)
    assert report["revision"] == schema["revision"]
    assert report["inputs"] == {"breakout.window": 3, "breakout.ratio": 1.5}
    assert report["warmup"] == 3
    assert report["checkNames"] == ["价格突破", "放量确认", "跌破前低"]
    skipped, rejected, confirmed, held = report["decisions"][:4]
    assert skipped["checks"] == {"价格突破": False}
    assert rejected["checks"] == {"价格突破": True, "放量确认": False}
    assert rejected["side"] is None and rejected["reason"] is None
    assert confirmed["checks"] == {"价格突破": True, "放量确认": True}
    assert float(confirmed["observations"]["成交量倍数"]) == 2
    assert held["checks"] == {"跌破前低": True}
    # Only the second of three breakouts clears the volume threshold.
    assert [f["signalTime"] for f in report["fills"]] == [5 * HOUR, 6 * HOUR]
    assert report["fills"][0]["time"] == 6 * HOUR
    quiet = invoke({**request_data, "inputs": {"breakout.ratio": 3, "breakout.window": 4}}, tmp_path)
    assert not quiet["fills"]
    assert quiet["warmup"] == 4 and len(quiet["performance"]["curve"]) == 16
    for bar in request_data["bars"][:4]:
        bar["volume"] = 0
    missing = invoke(request_data, tmp_path)["decisions"][1]
    assert missing["checks"]["放量确认"] is None
    assert missing["observations"]["成交量倍数"] is None
    assert missing["side"] is None


def test_plain_script_no_other_workspace_files(tmp_path, request_data):
    directory = tmp_path / "strategies"
    directory.mkdir()
    path = directory / "breakout.py"
    request_data.update(strategy=path.name)
    plain_source = 'from hivelogic import StrategyContext, strategy\n@strategy("Plain")\ndef on_bar(ctx: StrategyContext): pass'
    path.write_text(plain_source)
    plain = invoke(request_data, tmp_path)
    assert plain["inputs"] == {} and plain["warmup"] == 0
    assert not plain["fills"] and len(plain["performance"]["curve"]) == 20
    path.write_text("def on_bar(): pass")
    with pytest.raises(AssertionError, match="on_bar"):
        invoke(request_data, tmp_path)
    path.write_text("META = {'warmup': 2}\ndef on_bar(ctx): pass")
    with pytest.raises(AssertionError, match="strategies/breakout.py") as error:
        invoke({**request_data, "describe": True}, tmp_path)
    assert "Traceback" not in str(error.value)
    with pytest.raises(AssertionError, match="strategies/breakout.py"):
        invoke(request_data, tmp_path)
    path.write_text(plain_source.replace('"Plain"', '"Plain", warmup=2'))
    fixed = invoke(request_data, tmp_path)
    assert fixed["revision"] != plain["revision"] and fixed["warmup"] == 2


@pytest.mark.parametrize("name", ["../library/patterns.py", "/tmp/other.py", "x.txt"])
def test_reject_non_strategy_paths(name, request_data):
    with pytest.raises(AssertionError, match="strategies"):
        invoke({**request_data, "strategy": name})


@pytest.mark.parametrize("inputs", [{"breakout.ratio": -1}, {"breakout.window": True}, {"period": 2}])
def test_reject_bad_parameters(inputs, request_data):
    with pytest.raises(AssertionError, match="参数"):
        invoke({**request_data, "strategy": "volume_breakout.py", "inputs": inputs})


def test_public_module_error_and_repair(tmp_path, request_data):
    for folder in ("library", "strategies"):
        shutil.copytree(ROOT / folder, tmp_path / folder)
    path = tmp_path / "library/patterns.py"
    original = path.read_text()
    path.write_text("raise ValueError('broken algorithm')")
    data = {**request_data, "strategy": "breakout.py"}
    with pytest.raises(AssertionError, match="patterns.py"):
        invoke(data, tmp_path)
    path.write_text(original)
    assert Decimal(invoke(data, tmp_path)["equity"]) == Decimal("1098.9")


def test_decisions_link_to_next_open_and_preserve_results(tmp_path, request_data):
    for folder in ("strategies", "library"):
        shutil.copytree(ROOT / folder, tmp_path / folder)
    request_data.update(strategy="breakout.py")
    report = invoke(request_data, tmp_path)
    rows = report["decisions"]
    assert len(rows) == 17
    idle, buy, repeat, sell = rows[:4]
    assert idle["checks"] == {"价格突破": False, "跌破前低": None}
    assert idle["status"] == "idle" and idle["reason"] is None
    assert float(buy["observations"]["前高"]) == 101
    assert buy["status"] == "filled" and buy["time"] == 4 * HOUR
    assert buy["available"] == buy["fillTime"] == 5 * HOUR
    assert float(buy["fillPrice"]) == 100 and float(buy["cash"]) == 1001
    assert float(repeat["quantity"]) == 10 and float(repeat["equity"]) == 1040
    assert repeat["status"] == "already_long" and repeat["fillTime"] is None
    assert sell["side"] == "sell" and sell["fillTime"] == 7 * HOUR
    assert rows[-1]["status"] == "no_next_open" and rows[-1]["fillTime"] is None

    path = tmp_path / "strategies/breakout.py"
    path.write_text("".join(line for line in path.read_text().splitlines(True)
                            if not line.strip().startswith(("ctx.record.check(", "ctx.record.observe("))))
    plain = invoke(request_data, tmp_path)
    assert plain["fills"] == report["fills"]
    assert plain["performance"] == report["performance"]
    assert plain["decisions"] == [dict(r, checks={}, observations={}) for r in rows]


def test_sizing_source_and_gap_report(tmp_path, request_data):
    directory = tmp_path / "strategies"
    directory.mkdir()
    path = directory / "entry.py"
    path.write_text('from hivelogic import StrategyContext, strategy\n@strategy("Plain")\ndef on_bar(ctx: StrategyContext):\n    if len(ctx.bars) == 1:\n'
                    '        return ctx.trade.enter_long(quantity=10, reason="test")\n')
    request_data.update(strategy=path.name, sizing={"percent": 0.3})
    request_data["bars"][1].update(open=101, high=102)
    rejected = invoke(request_data, tmp_path)
    assert rejected["defaultSize"] == {"source": "default", "kind": "percent", "value": "0.3"}
    first = rejected["decisions"][0]
    assert first["status"] == "insufficient_cash"
    assert first["sizing"] == {"source": "strategy", "kind": "quantity", "value": "10"}
    assert first["rejectTime"] == HOUR and first["fillTime"] is None
    assert Decimal(first["requiredCash"]) == Decimal("1011.01")
    assert not rejected["fills"] and Decimal(rejected["performance"]["fees"]) == 0
    assert Decimal(rejected["equity"]) == 1001
    request_data["bars"][1].update(open=100)
    accepted = invoke(request_data, tmp_path)
    assert accepted["fills"][0]["sizing"] == first["sizing"]
    assert accepted["decisions"][0]["rejectTime"] is None
    assert Decimal(accepted["fills"][0]["cash"]) == 0


def test_configured_cash_costs_and_slippage(request_data):
    report = invoke({**request_data, "strategy": "breakout.py", "initialCash": 1011.01,
                     "feeRate": 0.001, "slippage": 0.01})
    buy, sell = report["fills"]
    assert Decimal(buy["price"]) == 101 and Decimal(buy["quantity"]) == 10
    assert Decimal(buy["fee"]) == Decimal("1.01")
    assert Decimal(sell["price"]) == Decimal("108.9")
    stats = report["performance"]
    assert Decimal(stats["initial"]) == Decimal("1011.01")
    assert Decimal(stats["slipCost"]) == 21
    assert Decimal(report["equity"]) == Decimal("1087.911")
    assert Decimal(stats["net"]) == Decimal("76.901")


@pytest.mark.parametrize("setting", [
    {"initialCash": 0}, {"feeRate": True}, {"feeRate": -0.1}, {"slippage": 1},
])
def test_invalid_account_config(request_data, setting):
    with pytest.raises(AssertionError, match="ValueError"):
        invoke({**request_data, **setting})


def test_audit_links_and_check_index(request_data, tmp_path):
    from hivelogic import __version__
    from hivelogic.study import write_pages

    request_data.update(strategy="volume_breakout.py")
    request_data["bars"][4]["volume"] = 132
    request_data["bars"][5]["volume"] = 200
    report = invoke(request_data)
    skipped = report["decisions"][1]
    assert skipped["observations"]["成交量倍数"] == "1.32"
    assert skipped["observations"]["放量阈值"] == "1.5"
    assert skipped["side"] is None and skipped["execution"] is None
    changed = invoke({**request_data, "inputs": {"breakout.ratio": 1.3}})
    assert changed["decisions"][1]["side"] == "buy"
    assert report["inputs"]["breakout.ratio"] == 1.5
    assert report["runtime"]["sdk"] == __version__
    assert report["runtime"]["firstBar"] == 0
    assert report["runtime"]["strategyPath"] == str(ROOT / "strategies/volume_breakout.py")
    buy, sell = report["fills"]
    trade, = report["performance"]["trades"]
    for side, decision, fill in [("entry", report["decisions"][2], buy),
                                 ("exit", report["decisions"][3], sell)]:
        assert decision["intentId"] == fill["intentId"] == trade[side + "IntentId"]
        assert decision["reason"] == fill["reason"] == trade[side + "Reason"]
        assert decision["time"] == fill["signalTime"] == trade[side + "SignalTime"]
        assert decision["available"] == fill["time"] == trade[side + "Time"]
        assert decision["fillPrice"] == fill["price"] == trade[side]
        assert decision["execution"] == {
            "open": fill["openPrice"], "quantity": fill["quantity"],
            "fee": fill["fee"], "cash": fill["cash"],
        }
    assert buy["intentId"] != sell["intentId"]
    assert report["decisions"][0]["intentId"] is None
    write_pages(report, tmp_path, 2)
    assert [r["states"] for r in report["decisionIndex"][:4]] == ["0--", "10-", "11-", "--1"]
    assert report["decisionIndex"][2]["time"] == buy["signalTime"]


@pytest.mark.parametrize("name,key", [
    ("breakout.py", "period"), ("volume_breakout.py", "breakout.window")
])
def test_strategy_lines_follow_actual_prefix_and_do_not_change_ledger(request_data, name, key):
    data = {**request_data, "strategy": name, "inputs": {key: 5}}
    report = invoke(data)
    lines = report.pop("lines")
    assert report == invoke({**data, "collectPlots": False})
    assert len(lines) == 1 and lines[0]["name"] == "前高"
    assert report["warmup"] == 5
    assert lines[0]["values"] == [
        max(row["high"] for row in data["bars"][i-5:i]) for i in range(5, len(data["bars"]))
    ]
    assert [d["time"] for d in report["decisions"]] == [b["time"] for b in data["bars"][5:]]


def test_grouped_static_strategy_and_line_gaps(tmp_path, request_data):
    folder = tmp_path / "strategies"
    folder.mkdir()
    path = folder / "demo.py"
    source = '''
from hivelogic import Inputs, Int, Group, StrategyContext, strategy
class Window(Inputs):
    period = Int(3)
class Params(Inputs):
    a = Group(Window, label="A")
    b = Group(Window, label="B")
@strategy("test")
def on_bar(ctx: StrategyContext[Params]):
    if len(ctx.bars) % 2:
        ctx.plot.line(ctx.inputs.a.period, "a")
    ctx.plot.line(ctx.inputs.b.period, "b")
'''
    path.write_text('raise AssertionError("imported")\n' + source)
    info = invoke({"strategy": "demo.py", "describe": True}, tmp_path)
    assert list(info["fields"]) == ["a.period", "b.period"]
    assert info["fields"]["b.period"]["groupLabel"] == "B"
    path.write_text(source)
    data = {**request_data, "strategy": "demo.py", "inputs": {"b.period": 8}}
    report = invoke(data, tmp_path)
    assert report["lines"][0]["values"] == [3, None] * 10
    assert report["lines"][1]["values"] == [8] * 20
    path.write_text(source + '    ctx.plot.line(99, "b")\n')
    with pytest.raises(AssertionError, match="重复"):
        invoke(data, tmp_path)


def test_nested_strategies_have_independent_identity(tmp_path, request_data):
    shutil.copytree(ROOT / "library", tmp_path / "library")
    revisions = set()
    for folder in ("趋势/长线", "震荡"):
        name = f"{folder}/breakout.py"
        path = tmp_path / "strategies" / name
        path.parent.mkdir(parents=True)
        shutil.copyfile(ROOT / "strategies/breakout.py", path)
        schema = invoke({"strategy": name, "describe": True}, tmp_path)
        report = invoke({**request_data, "strategy": name}, tmp_path)
        assert report["strategy"] == name
        assert report["revision"] == schema["revision"]
        revisions.add(report["revision"])
    assert len(revisions) == 2
    with pytest.raises(AssertionError, match="strategies"):
        invoke({"strategy": "震荡/../震荡/breakout.py", "describe": True}, tmp_path)
