"""Plan 15.0: repeatable, offline observations of the shipped workspace scripts."""

from pathlib import Path

from hivelogic.runtime import run_calculate
from hivelogic.study import study

ROOT = Path(__file__).resolve().parents[3] / "workspace"
HOUR = 3_600_000
START = 1_740_787_200_000  # 2025-03-01 UTC, crosses New York's DST switch
MARKET = dict(exchange="okx", product="spot", symbol="BTC-USDT", timeframe="1h",
              timezone="Asia/Shanghai")
INDICATORS = (
    "demo", "vegas", "breakout", "adx_di", "wavetrend", "macd",
    "squeeze_momentum", "williams_vix_fix", "supertrend", "ut_bot",
    "sr_channels", "ict_killzones",
)
STRATEGIES = ("breakout", "volume_breakout")


def candles():
    """Integer cents. Alternate trend and range phases with periodic volume spikes."""
    rows = []
    price = 4_600_000
    for i in range(768):
        drift = (6400, -5100, 0, 2600, -3900, 0)[i // 32 % 6]
        change = drift + (i * 7919 % 15101 - 7550)
        opening, price = price, price + change
        if i == 767:  # unambiguous final breakout and a pending strategy intent
            price = max(round(row["high"] * 100) for row in rows[-20:]) + 10000
        rows.append(dict(
            time=START + i * HOUR, open=opening / 100, close=price / 100,
            high=(max(opening, price) + 900 + i * 97 % 2200) / 100,
            low=(min(opening, price) - 1100 - i * 103 % 2400) / 100,
            volume=900 if i % 9 == 2 or i == 767 else 100 + i * 31 % 80,
        ))
    return rows


OVERRIDES = {
    "williams_vix_fix": dict(hp=True, sd=True),
    "sr_channels": dict(showPivots=True, showBroken=True, ma1Enabled=True,
                        ma2Enabled=True, probeVertical=True),
}


def indicator(name, bars, *, before_close=False, **incremental):
    end = bars[-1]["time"] + HOUR
    result = run_calculate(
        request_id="baseline", script_path=str(ROOT / "indicators" / f"{name}.py"),
        bars=bars, inputs=OVERRIDES.get(name), context={**MARKET, "asOfMs": end - int(before_close)},
        **incremental,
    )
    if result.diagnostics:
        raise AssertionError(f"{name}: {result.diagnostics}")
    return result


def visual(result, bars):
    """Resolve color references before comparison. Preserve draw order and nulls."""
    meta = result.meta
    inputs = {key: spec["default"] for key, spec in meta["inputs"].items()}
    inputs.update(OVERRIDES.get(meta["id"], {}))
    style = dict(meta.get("style", {}))
    colors = style.pop("colors", [])
    series = result.series.copy()
    auxiliary = set()

    def layer(spec):
        item = dict(spec)
        if "color" in item and colors:
            item["color"] = colors[item["color"]]
        for key in ("paletteBy", "colorBy"):
            if key in item:
                source = item.pop(key)
                auxiliary.add(source)
                values = series[source]
                if key == "paletteBy":
                    for index in values:
                        if index is not None and not (float(index).is_integer() and 0 <= index < len(result.palette)):
                            raise AssertionError(f"{source}: invalid palette index {index}")
                    values = [None if i is None else result.palette[int(i)] for i in values]
                item["pointColors"] = values
        return item

    plots = [layer(p) for p in meta.get("plots", [])]
    # The original moving averages used implicit line plots and chart defaults.
    # Only collapse explicit properties when they match those exact defaults.
    if meta["id"] in ("vegas", "demo_sma"):
        for i, plot in enumerate(plots):
            if plot.get("kind") == "line":
                del plot["kind"]
            if "width" in plot and plot["width"] == style["lineWidths"][i]:
                del plot["width"]
            if meta["id"] == "demo_sma" and plot.get("color") == "#f0c14a":
                plot["color"] = 0
    fills = [layer(f) for f in meta.get("fills", [])]
    for key, values in series.items():
        if len(values) != len(bars):
            raise AssertionError(f"{key}: {len(values)} values for {len(bars)} bars")
    return dict(
        inputs=inputs, scale=meta.get("scale"), placement=meta.get("placement", "overlay"),
        time=[b["time"] for b in bars],
        series={k: v for k, v in series.items() if k not in auxiliary},
        plots=plots, fills=fills, style=style, drawings=result.drawings or [],
        levels=meta.get("levels", []) + [inputs[k] for k in meta.get("levelsFrom", [])],
        levelLooks=meta.get("levelLooks", []),
    )


def strategy(name, bars):
    request = dict(
        **MARKET, strategy=f"{name}.py", bars=bars[-300:],
        asOfMs=bars[-1]["time"] + HOUR, initialCash=1001, feeRate=0.001,
        slippage=0.0005,
    )
    report = study(ROOT, request)
    # Chart-only output is tested separately. Compare the same economic inputs
    # under their original 15.0 names without changing the frozen files.
    if name == "volume_breakout":
        report["inputs"] = {k.removeprefix("breakout."): v for k, v in report["inputs"].items()}
    # Machine paths, interpreter and source hashes are expected to change.
    return {k: v for k, v in report.items() if k not in ("runtime", "revision", "lines")}
