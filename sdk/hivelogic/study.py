"""One-shot study runner for chart samples and local history snapshots."""

import json
import sys
from contextlib import redirect_stdout
from importlib import import_module
from pathlib import Path
from tempfile import TemporaryDirectory

from .backtest import check_prefixes, run
from .bars import Bars
from .history import read_snapshot
from .performance import performance
from .protocol import StrategyProtocol
from .runtime import load_script, run_calculate
from .workspace import bind_library, version


def study(root: Path, request: dict) -> dict:
    period = request["period"]
    market = {k: request[k] for k in ("exchange", "product", "symbol", "timeframe")}
    if type(period) is not int or not 1 <= period <= 100:
        raise ValueError("预热周期应为 1–100")
    data = None
    snapshot = request.get("snapshot")
    if snapshot:
        data = read_snapshot(Path(snapshot["path"]), snapshot["id"])
        market["symbol"] = market["symbol"].upper()
        expected = {**market, "period": period, **request["history"]}
        if any(data[k] != v for k, v in expected.items()):
            raise ValueError("快照与回测请求不匹配")
        rows = data["bars"]
        limit = 1000 + period
    else:
        if request.get("history"):
            raise ValueError("缺少本地行情快照")
        rows = request["bars"]
        limit = 300
    if not period < len(rows) <= limit:
        raise ValueError(f"已收盘样本应多于预热根数且不超过 {limit} 根")
    bars = Bars(rows, as_of_ms=request["asOfMs"], **market)
    if data is not None:
        interval = 3600000 if bars.timeframe == "1h" else 900000
        if (
            bars[0].time != data["first"]
            or bars[period].time != data["start"]
            or bars[-1].time + interval != data["end"]
        ):
            raise ValueError("快照覆盖范围或预热不足")
    entries = tuple(
        root / folder / "breakout.py"
        for folder in ("indicators", "research", "strategies")
    )
    revision = version(root, entries)
    bind_library(root)
    patterns = import_module("library.patterns")
    check_prefixes(bars, patterns.breakout_details, period)
    args = {"period": period}
    indicator = run_calculate(
        request_id="study",
        script_path=str(entries[0]),
        bars=rows,
        inputs=args,
        context={**market, "asOfMs": request["asOfMs"]},
    )
    if indicator.diagnostics:
        raise ValueError(indicator.diagnostics.to_dict())
    events = load_script(str(entries[1])).events(bars, period)
    strategy = load_script(str(entries[2]))
    if not isinstance(strategy, StrategyProtocol):
        raise TypeError("strategy must define on_bar(ctx)")
    replay = run(bars, strategy, inputs=args, warmup=period)
    chart_times = [
        bars[i].time
        for i, mark in enumerate(indicator.series["signal"])
        if mark is not None
    ]
    buys = [s.time for s in replay.steps if s.intent and s.intent.side == "buy"]
    if chart_times != [e["time"] for e in events] or chart_times != buys:
        raise ValueError("指标、研究和策略的突破时刻不一致，请检查工作区规则和参数")
    fills = {f.signal_time: f for f in replay.fills}
    steps = {s.time: s for s in replay.steps}
    outcomes = {"up": 0, "flat": 0, "down": 0, "incomplete": 0}
    for event in events:
        ret = event["forward"]
        bucket = (
            "incomplete"
            if ret is None
            else "up"
            if ret > 0
            else "down"
            if ret < 0
            else "flat"
        )
        outcomes[bucket] += 1
        step = steps[event["time"]]
        fill = fills.get(step.time)
        event.update(
            available=step.available_time,
            status=step.status,
            fillTime=fill.time if fill else None,
        )
    if version(root, entries) != revision:
        raise RuntimeError("工作区代码已改变，请重新运行")
    return {
        **({"snapshotId": snapshot["id"]} if snapshot else {}),
        "revision": revision,
        "outcomes": outcomes,
        "events": events,
        "equity": str(replay.final_equity),
        "performance": performance(replay, bars),
        "fills": [
            {
                "time": f.time,
                "signalTime": f.signal_time,
                "side": f.intent.side,
                "reason": f.intent.reason,
                "price": str(f.price),
                "fee": str(f.fee),
                "quantity": str(f.quantity),
                "cash": str(f.cash_after),
            }
            for f in replay.fills
        ],
    }


def main() -> None:
    request = json.load(sys.stdin)
    with TemporaryDirectory() as directory, redirect_stdout(sys.stderr):
        # Never consume same-second stale workspace bytecode.
        sys.pycache_prefix = directory
        result = study(Path(sys.argv[1]).resolve(), request)
    print(json.dumps(result, allow_nan=False))


if __name__ == "__main__":
    main()
