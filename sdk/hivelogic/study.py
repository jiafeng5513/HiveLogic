"""One-shot study runner for chart samples and local history snapshots."""

import json
import math
import sys
from contextlib import redirect_stdout
from importlib import import_module
from pathlib import Path
from tempfile import TemporaryDirectory

from . import __version__
from .backtest import Sizing, check_prefixes, intent_id, run
from .bars import Bars
from .declarations import MigrationRequired, input_specs, parse_declaration
from .strategy_runtime import StrategyLines
from .history import read_snapshot
from .performance import performance
from .runtime import load_script, run_calculate
from .workspace import bind_library, version


def study(root: Path, request: dict, *, progress=None, pages: tuple[Path, int] | None = None) -> dict:
    # Only the original S1 regression request runs all three breakout adapters.
    sample = "strategy" not in request and "period" in request
    if sample:
        entries = tuple(
            root / folder / "breakout.py"
            for folder in ("indicators", "research", "strategies")
        )
        overrides = {"period": request["period"]}
    else:
        name = request.get("strategy")
        if (
            not isinstance(name, str)
            or Path(name).suffix != ".py"
            or any(part in ("", ".", "..") for part in name.split("/"))
            or ":" in name
            or "\\" in name
        ):
            raise ValueError("请选择 strategies 目录中的 Python 文件")
        path = root / "strategies" / name
        if not path.resolve().is_relative_to(root / "strategies"):
            raise ValueError("策略路径超出 strategies 目录")
        entries = (path,)
        overrides = request.get("inputs", {})
    revision = version(root, entries)
    path = entries[-1]
    source = path.read_text(encoding="utf-8-sig")
    desc = parse_declaration(path, source)
    if desc.kind != "strategy":
        raise ValueError("策略目录需要 @strategy 入口")
    if not isinstance(overrides, dict):
        raise TypeError("策略参数必须是字典")
    try:
        params, warmup = desc.resolve(overrides)
    except ValueError as exc:
        raise ValueError(f"策略参数无效: {exc}") from exc
    if warmup > 100:
        raise ValueError("策略预热不能超过 100 根")
    args = params.as_dict()
    if request.get("describe"):
        return {"fields": input_specs(desc), "name": desc.name,
                "warmup": desc.history, "revision": revision}
    bind_library(root)
    strategy = load_script(str(path), source=source)
    if not sample and request.get("warmup", warmup) != warmup:
        raise ValueError("预热设置已变化，请重新加载策略")
    market = {k: request[k] for k in ("exchange", "product", "symbol", "timeframe")}
    data = None
    snapshot = request.get("snapshot")
    if snapshot:
        data = read_snapshot(Path(snapshot["path"]), snapshot["id"])
        market["symbol"] = market["symbol"].upper()
        expected = {**market, **request["history"], "period": warmup}
        if any(data[k] != v for k, v in expected.items()):
            raise ValueError("快照与回测请求不匹配")
        rows = data["bars"]
        limit = 1000 + warmup
    else:
        if request.get("history"):
            raise ValueError("缺少本地行情快照")
        rows = request["bars"]
        limit = 300
    if not warmup < len(rows) <= limit:
        raise ValueError(f"已收盘样本应多于预热根数且不超过 {limit} 根")
    bars = Bars(rows, as_of_ms=request["asOfMs"], **market)
    if data is not None:
        interval = 3600000 if bars.timeframe == "1h" else 900000
        if (
            bars[0].time != data["first"]
            or bars[warmup].time != data["start"]
            or bars[-1].time + interval != data["end"]
        ):
            raise ValueError("快照覆盖范围或预热不足")
    sizing = request.get("sizing", {})
    if (not isinstance(sizing, dict) or sizing.keys() - {"amount", "percent"}
            or any(v is None for v in sizing.values())):
        raise ValueError("默认仓位设置无效")
    costs = {
        "initial_cash": request.get("initialCash", 1001),
        "fee_rate": request.get("feeRate", 0.001),
        "slippage": request.get("slippage", 0),
    }
    if any(type(v) not in (float, int) or not math.isfinite(v) for v in costs.values()):
        raise ValueError("初始资金、费率和滑点必须是有限数值")
    lines = StrategyLines(request.get("collectPlots", True))
    replay = run(
        bars, strategy, inputs=args, warmup=warmup, progress=progress,
        lines=lines, timezone=request.get("timezone", "UTC"),
        default_amount=sizing.get("amount"), default_percent=sizing.get("percent"),
        **costs,
    )
    extra = {}
    if sample:
        events, outcomes = _sample_events(entries, bars, rows, market, request, args, replay)
        extra = {"events": events, "outcomes": outcomes}
    if version(root, entries) != revision:
        raise RuntimeError("工作区代码已改变，请重新运行")
    openings = {bar.time: str(bar.open) for bar in bars}
    report = {
        **({"snapshotId": snapshot["id"]} if snapshot else {}),
        "strategy": entries[-1].relative_to(root / "strategies").as_posix(),
        "runtime": {
            "strategyPath": str(entries[-1]),
            "python": sys.version.split()[0],
            "interpreter": sys.executable,
            "sdk": __version__,
            "platform": sys.platform,
            "firstBar": bars[0].time,
        },
        "inputs": args,
        "warmup": warmup,
        "revision": revision,
        **extra,
        **({"lines": lines.export([s.time for s in replay.steps])} if lines.layers else {}),
        "defaultSize": _sizing(replay.default_size),
        "equity": str(replay.final_equity),
        "performance": performance(replay, bars),
        "checkNames": list(dict.fromkeys(k for s in replay.steps for k in s.checks)),
        "observationNames": list(dict.fromkeys(k for s in replay.steps for k in s.observations)),
        "decisions": list(_decisions(replay, openings)),
        "fills": [
            {
                "time": f.time,
                "signalTime": f.signal_time,
                "intentId": intent_id(f.signal_time, f.intent),
                "sizing": _sizing(f.sizing),
                "side": f.intent.side,
                "reason": f.intent.reason,
                "openPrice": openings[f.time],
                "price": str(f.price),
                "fee": str(f.fee),
                "quantity": str(f.quantity),
                "cash": str(f.cash_after),
            }
            for f in replay.fills
        ],
    }
    if pages:
        write_pages(report, *pages, bars=bars)
    return report


def _sizing(size: Sizing | None):
    if size is None:
        return None
    return {
        "source": size.source,
        "kind": size.kind,
        "value": str(size.value) if size.value is not None else None,
    }


def _decisions(replay, openings):
    # A step's own fill belongs to the preceding decision.
    executions = {intent_id(f.signal_time, f.intent): f for f in replay.fills}
    rejected = {s.rejection.signal_time: s.rejection for s in replay.steps if s.rejection}
    for step in replay.steps:
        identifier = intent_id(step.time, step.intent) if step.intent else None
        fill = executions.get(identifier) if identifier else None
        rejection = rejected.get(step.time)
        yield {
            "time": step.time,
            "available": step.available_time,
            "intentId": identifier,
            "cash": str(step.account.cash),
            "equity": str(step.account.equity),
            "quantity": str(step.position.quantity),
            "checks": dict(step.checks),
            "observations": {
                k: str(v) if v is not None else None for k, v in step.observations.items()
            },
            "side": step.intent.side if step.intent else None,
            "reason": step.intent.reason if step.intent else None,
            "sizing": _sizing(step.sizing),
            "status": "filled" if fill else rejection.reason if rejection else step.status,
            "rejectTime": rejection.time if rejection else None,
            "requiredCash": str(rejection.required) if rejection else None,
            "fillTime": fill.time if fill else None,
            "fillPrice": str(fill.price) if fill else None,
            "execution": {
                "open": openings[fill.time],
                "quantity": str(fill.quantity),
                "fee": str(fill.fee),
                "cash": str(fill.cash_after),
            } if fill else None,
        }


def _sample_events(entries, bars, rows, market, request, args, replay):
    period = args["period"]
    patterns = import_module("library.patterns")
    check_prefixes(bars, patterns.breakout_details, period)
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
    rejected = {s.rejection.signal_time: s.rejection for s in replay.steps if s.rejection}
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
            status=rejected[step.time].reason if step.time in rejected else step.status,
            fillTime=fill.time if fill else None,
        )
    return events, outcomes


def write_pages(report: dict, directory: Path, size: int, *, bars: Bars | None = None) -> None:
    """Spill details to private, session-only pages after full-ledger statistics."""
    trades = report["performance"].pop("trades")
    fills = report.pop("fills")
    report["tradeCount"] = len(trades)
    report["fillCount"] = len(fills)
    report["markers"] = [
        {key: fill[key] for key in ("time", "price", "side", "signalTime")} for fill in fills
    ]
    decisions = report.pop("decisions")
    report["decisionCount"] = len(decisions)
    # Compare closes across pages without changing the decision ledger or strategy inputs.
    closes = {bar.time: bar.close for bar in bars} if bars is not None else None
    states = {True: "1", False: "0", None: "-"}
    report["decisionIndex"] = [
        {
            "time": row["time"],
            **({"close": closes[row["time"]]} if closes is not None else {}),
            "states": "".join(states[row["checks"].get(k)] for k in report["checkNames"]),
        }
        for row in decisions
    ]
    for kind, rows in (("trades", trades), ("fills", fills), ("decisions", decisions)):
        for start in range(0, len(rows), size):
            path = directory / f"{kind}-{start // size}.json"
            path.write_text(json.dumps(rows[start:start + size], allow_nan=False), encoding="utf-8")


def main() -> None:
    request = json.load(sys.stdin)
    output = sys.stdout
    paged = len(sys.argv) == 4

    def notify(done: int, total: int) -> None:
        print(f"progress {done} {total}", file=output, flush=True)

    with TemporaryDirectory() as directory, redirect_stdout(sys.stderr):
        # Never consume same-second stale workspace bytecode.
        sys.pycache_prefix = directory
        result = study(
            Path(sys.argv[1]).resolve(), request, progress=notify if paged else None,
            pages=(Path(sys.argv[2]), int(sys.argv[3])) if paged else None,
        )
    print(json.dumps(result, allow_nan=False))


if __name__ == "__main__":
    try:
        main()
    except MigrationRequired as exc:
        raise SystemExit(str(exc)) from None
