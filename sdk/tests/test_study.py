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
        [sys.executable, "-I", "-B", "-m", "hivelogic.study", str(root)],
        input=json.dumps(data),
        text=True,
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


def test_reload_and_reject_divergence(tmp_path, request_data):
    for name in ("library", "indicators", "strategies", "research"):
        shutil.copytree(
            ROOT / name, tmp_path / name, ignore=shutil.ignore_patterns("__pycache__")
        )
    file = tmp_path / "library/patterns.py"
    original = file.read_text()
    before = invoke(request_data, tmp_path)
    file.write_text(original.replace("bars.close >", "bars.high >"))
    after = invoke(request_data, tmp_path)
    assert before["revision"] != after["revision"]
    assert after["events"][0]["time"] == 3 * HOUR
    file.write_text(original)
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
