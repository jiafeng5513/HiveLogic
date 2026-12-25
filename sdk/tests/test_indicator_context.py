"""15.2: live bars, time alignment, static preflight and typed execution."""
from dataclasses import replace

import pytest

from hivelogic import Bars, BoolSeries, Color, FloatSeries, Position, Shape
from hivelogic.authoring import IndicatorBars, Market
from hivelogic.indicator_runtime import ChartOutput
from hivelogic.runtime import run_calculate, run_read_meta
from hivelogic.server import MetaRequest, meta

HOUR = 3_600_000
MARKET = Market("okx", "spot", "BTC-USDT", "1h", "UTC")
ROWS = [dict(time=i * HOUR, open=c, close=c, high=c+1, low=c-1, volume=12)
        for i, c in enumerate([10, 12, 11, 100])]


def live(rows=ROWS, cutoff=4 * HOUR - 1):
    return IndicatorBars(rows, market=MARKET, as_of_ms=cutoff)


@pytest.mark.parametrize("period,ms", [("1h", HOUR), ("15m", 900_000)])
def test_confirmation_boundary_and_strict_history(period, ms):
    market = replace(MARKET, timeframe=period)
    rows = [dict(row, time=i * ms) for i, row in enumerate(ROWS)]
    tip = IndicatorBars(rows, market=market, as_of_ms=4 * ms - 1)
    assert tip.close[-1] == 100 and tip.closed.close[-1] == 11
    assert list(tip.confirmed) == [True, True, True, False]
    final = IndicatorBars(rows, market=market, as_of_ms=4 * ms)
    assert list(final.confirmed) == [True] * 4
    assert final.closed.axis == final.axis
    with pytest.raises(ValueError, match="unclosed"):
        Bars(rows, symbol=market.symbol, exchange=market.exchange, product=market.product,
             timeframe=period, as_of_ms=4 * ms - 1)
    with pytest.raises(ValueError, match="future"):
        IndicatorBars(rows, market=market, as_of_ms=3 * ms - 1)


def test_empty_history_and_first_open():
    assert len(live([], 0).closed) == len(live(ROWS[:1], 0).closed) == 0
    assert list(live(ROWS[:1], 0).confirmed) == [False]


def test_mask_does_not_recompute_history():
    bars = live()
    def above_mean(sample):
        average = sum(sample.close) / len(sample)
        return BoolSeries((v > average for v in sample.close), axis=sample.axis)
    assert list(above_mean(bars.closed)) == [False, True, False]
    assert list(above_mean(bars) & bars.confirmed) == [False] * 4
    assert list(above_mean(bars) & ~bars.confirmed) == [False, False, False, True]
    flags = BoolSeries([None, False, True, None], axis=bars.axis)
    assert list(flags & bars.confirmed) == [None, False, True, None]
    assert list(~flags) == [None, True, False, None]
    with pytest.raises(ValueError, match="axis"):
        _ = flags & bars.confirmed[:-1]


def test_align_by_time_and_reject_wrong_axis():
    bars = live()
    chart = ChartOutput(bars)
    chart.marker(BoolSeries([True, True], axis=bars.axis[1:3]), "ok",
                 position=Position.ABOVE_BAR, shape=Shape.TRIANGLE_DOWN)
    assert chart.series["signal"] == [None, 13, 12, None]
    assert chart.align(bars.closed.close) == [10, 12, 11, None]
    with pytest.raises(ValueError, match="长度"):
        chart.align(list(bars.closed.close))
    for changes in (dict(exchange="other"), dict(symbol="ETH"), dict(product="swap"),
                    dict(timeframe="15m"), dict(times=(0, 0, HOUR, 2*HOUR)),
                    dict(times=(0, HOUR, 2*HOUR, 5*HOUR))):
        with pytest.raises(ValueError):
            chart.align(FloatSeries(bars.close, axis=replace(bars.axis, **changes)))


def test_plot_refs_and_dynamic_colors():
    bars = live()
    chart = ChartOutput(bars)
    upper = chart.line(bars.high, "upper", color=Color.RED)
    lower = chart.line(bars.low, "lower")
    chart.fill(upper, lower, color=Color.YELLOW, opacity=0.2)
    chart.histogram(bars.volume, "volume", color=[None, Color.GREEN, Color.RED, Color.GREEN])
    assert chart.series[chart.plots[-1]["paletteBy"]] == [None, 0, 1, 0]
    assert chart.fills[0]["between"] == ["plot_0", "plot_1"]
    with pytest.raises(ValueError, match="重复"):
        chart.line(bars.close, "upper")
    other = ChartOutput(bars).line(bars.high, "upper")
    with pytest.raises(ValueError, match="本次运行"):
        chart.fill(other, lower, color=Color.YELLOW)


def test_preflight_skips_both_script_and_library(tmp_path):
    for folder in ("library", "indicators"):
        (tmp_path / folder).mkdir()
    bomb = 'raise RuntimeError("must not execute")'
    (tmp_path / "library/__init__.py").write_text(bomb)
    script = tmp_path / "indicators/sample.py"
    script.write_text(bomb + '''
class Params(Inputs):
    count = Int(3, min=1)
@indicator("Example", lookback=Params.count)
def calculate(ctx: IndicatorContext[Params]): pass
''')
    info = meta(MetaRequest(scriptPath=str(script), inputs={"count": 10}))
    assert info["diagnostics"] is None and info["lookback"] == 11
    assert info["inputs"] == {"count": 10}
    assert "plots" not in info["meta"]
    error = run_read_meta(script_path=str(script), inputs={"typo": 1})["diagnostics"]
    assert "typo" in error["message"]


def test_typed_callback_not_retried_on_typeerror(tmp_path):
    script = tmp_path / "oops.py"
    script.write_text('''from hivelogic import indicator, IndicatorContext, Inputs
@indicator("Example")
def calculate(ctx: IndicatorContext[Inputs]):
    raise TypeError("author error")
''')
    result = run_calculate(script_path=str(script), request_id="err", bars=ROWS,
                           context={**vars(MARKET), "asOfMs": 4*HOUR})
    assert result.diagnostics.message == "TypeError: author error"
    assert result.diagnostics.line == 4


def test_same_length_edit_replaces_cached_callback(tmp_path):
    script = tmp_path / "reload.py"
    source = '''from hivelogic import indicator, IndicatorContext, Inputs
@indicator("Example")
def calculate(ctx: IndicatorContext[Inputs]):
    ctx.plot.line(ctx.bars.high, "line")
'''
    for field in ("high", "open"):
        script.write_text(source.replace(".high", "." + field))
        result = run_calculate(script_path=str(script), request_id="reload", bars=ROWS,
                               context={**vars(MARKET), "asOfMs": 4*HOUR}, force_reload=False)
        assert result.diagnostics is None
        assert result.series["plot_0"] == [r[field] for r in ROWS]


@pytest.mark.parametrize("decorator, keyword", [("@indicator", "def"), ("@indicator('ok')", "async def")])
def test_invalid_entry_does_not_fall_back_to_import(tmp_path, decorator, keyword):
    script = tmp_path / "invalid.py"
    script.write_text(f'raise RuntimeError("executed")\n{decorator}\n{keyword} calculate(ctx): pass')
    assert "同步入口" in run_read_meta(script_path=str(script))["diagnostics"]["message"]


def test_partial_shape_points_to_user_script(tmp_path):
    script = tmp_path / "editing.py"
    script.write_text('''from hivelogic import Shape
shape = Shape.
''')
    diag = run_read_meta(script_path=str(script))["diagnostics"]
    assert diag["file"] == str(script)
    assert diag["line"] == 2


@pytest.mark.parametrize("period,ms", [("1m", 60000), ("5m", 300000), ("4h", 4*HOUR), ("1d", 24*HOUR)])
def test_chart_intervals_do_not_expand_backtest_scope(period, ms):
    market = replace(MARKET, timeframe=period, product="usdm")
    rows = [dict(row, time=i * ms) for i, row in enumerate(ROWS)]
    assert list(IndicatorBars(rows, market=market, as_of_ms=4*ms-1).confirmed) == [True]*3 + [False]
    with pytest.raises(ValueError, match="spot"):
        Bars(rows, symbol=market.symbol, exchange=market.exchange, product="spot",
             timeframe=period, as_of_ms=4*ms)


def test_typed_plot_keys_and_styles():
    chart = ChartOutput(live())
    chart.dots(chart.bars.high, "dots", key="high", width=2)
    with pytest.raises(ValueError, match="重复"):
        chart.line(chart.bars.low, "low", key="high")
    with pytest.raises(ValueError, match="线宽"):
        chart.line(chart.bars.low, "bad", width=-1)
    with pytest.raises(ValueError, match="透明度"):
        chart.area(chart.bars.low, "bad", opacity=1.1)
    with pytest.raises(ValueError, match="有限"):
        chart.level(float("nan"))


def test_marker_zero_dynamic_fill_and_bar_mask():
    chart = ChartOutput(live())
    upper = chart.line(chart.bars.high, "upper", key="hi")
    lower = chart.line(chart.bars.low, "lower", key="lo")
    colors = [None, Color.GREEN, Color.RED, None]
    chart.fill(upper, lower, color=colors, fallback=Color.BLUE)
    chart.marker([False, True, True, False], "zero", at=0.0, key="zero", position=Position.VALUE)
    chart.bar_color(colors, "paint", key="paint")
    assert chart.series["zero"] == [None, 0.0, 0.0, None]
    assert chart.series["paint"] == [None, 1.0, 1.0, None]
    assert chart.fills[0]["between"] == ["hi", "lo"]
    assert chart.series[chart.fills[0]["paletteBy"]] == [None, 0, 1, None]
    assert chart.series[chart.plots[-1]["paletteBy"]] == [None, 0, 1, None]


def test_table_rejects_inconsistent_rows():
    from hivelogic.indicator_runtime import Drawings

    items = []
    draw = Drawings(items)
    with pytest.raises(ValueError, match="列数"):
        draw.table(["name", "range"], [["Asia"]])
    assert items == []
    draw.table(["name", "range"], [["Asia", "10-12"]])
    assert items[0]["cells"][-1]["text"] == "10-12"
