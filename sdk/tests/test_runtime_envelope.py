"""Envelope return shape + META plot kind validation."""

from __future__ import annotations

from hivelogic.meta import validate_meta
from hivelogic.runtime import run_calculate, run_read_meta


def test_illegal_plot_kind():
    diag = validate_meta(
        {
            "id": "bad",
            "plots": [{"key": "a", "kind": "sparkles"}],
        },
        script_path="bad.py",
    )
    assert diag is not None
    assert "kind" in diag.message
    assert diag.file == "bad.py"


def test_illegal_marker_shape():
    diag = validate_meta(
        {
            "id": "bad",
            "plots": [{"key": "a", "kind": "markers", "shape": "star"}],
        }
    )
    assert diag is not None
    assert "shape" in diag.message


def test_input_aliases_and_choice_options():
    assert (
        validate_meta(
            {
                "id": "ok",
                "inputs": {
                    "n": {"default": 1.5, "kind": "number"},
                    "on": {"default": True, "kind": "boolean"},
                    "mode": {
                        "default": "a",
                        "kind": "choice",
                        "options": [{"value": "a", "label": "A"}, {"value": "b", "label": "B"}],
                    },
                    "tint": {"default": "#ffffff", "kind": "color"},
                },
                "plots": [{"key": "v"}],
            }
        )
        is None
    )
    diag = validate_meta(
        {
            "id": "bad",
            "inputs": {"mode": {"default": "a", "kind": "enum"}},
            "plots": [{"key": "v"}],
        }
    )
    assert diag is not None
    assert "options" in diag.message


def test_levels_scale_meta():
    assert (
        validate_meta(
            {
                "id": "osc",
                "plots": [{"key": "v", "kind": "histogram"}],
                "levels": [0, 60],
                "levelsFrom": ["ob"],
                "levelLooks": [{"price": 0, "lineStyle": "solid", "title": "Zero"}],
                "scale": {"zero": True},
                "inputs": {"ob": {"default": 60, "kind": "int"}},
            }
        )
        is None
    )


def _write_script(tmp_path, body: str) -> str:
    path = tmp_path / "ind.py"
    path.write_text(body, encoding="utf-8")
    return str(path)


def test_legacy_migration_before_import(tmp_path):
    for entry in (
        "def calculate(bars, inputs): pass",
        "META = {}",
        "META = {}\n@indicator('Mixed')\ndef calculate(ctx: IndicatorContext): pass",
    ):
        source = "raise RuntimeError('must not run')\n" + entry
        script = _write_script(tmp_path, source)
        info = run_read_meta(script_path=script)
        result = run_calculate(request_id="1", script_path=script, bars=[])
        assert "indicators/demo.py" in info["diagnostics"]["message"]
        assert result.diagnostics and "indicators/demo.py" in result.diagnostics.message
        assert (tmp_path / "ind.py").read_text() == source


def _calculate(tmp_path, statement):
    script = _write_script(tmp_path, """
from hivelogic import IndicatorContext, indicator
@indicator("Test")
def calculate(ctx: IndicatorContext) -> None:
    """ + statement)
    bars = [dict(time=i*3600000, open=1, high=1, low=1, close=1, volume=0) for i in range(4)]
    return run_calculate(request_id="2", script_path=script, bars=bars,
                         context=dict(exchange="okx", product="spot", symbol="BTC-USDT",
                                      timeframe="1h", asOfMs=14400000))


def test_envelope_palette(tmp_path):
    result = _calculate(tmp_path, 'ctx.plot.histogram(ctx.bars.close, "Hist", key="hist", '
                                  'color=["#26a69a", "#ef5350"] * 2)')
    assert result.diagnostics is None
    payload = result.to_dict()
    assert payload["series"]["hist"] == [1.0] * 4
    assert payload["series"][payload["meta"]["plots"][0]["paletteBy"]] == [0, 1, 0, 1]
    assert payload["palette"] == ["#26a69a", "#ef5350"]


def test_reject_return_dict(tmp_path):
    result = _calculate(tmp_path, 'return {"series": [1, 2, 3]}')
    assert result.diagnostics is not None
