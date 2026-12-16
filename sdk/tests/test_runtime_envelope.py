"""Envelope return shape + META plot kind validation."""

from __future__ import annotations

from hivelogic.meta import validate_meta
from hivelogic.runtime import run_calculate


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


def test_legacy_return_unchanged(tmp_path):
    script = _write_script(
        tmp_path,
        """
META = {"id": "legacy", "plots": [{"key": "sma"}]}

def calculate(bars, inputs):
    return {"sma": [float(i) for i in range(len(bars))]}
""",
    )
    bars = [{"time": i, "open": 1, "high": 1, "low": 1, "close": 1, "volume": 0} for i in range(3)]
    result = run_calculate(request_id="1", script_path=script, bars=bars, force_reload=True)
    assert result.diagnostics is None
    assert result.series["sma"] == [0.0, 1.0, 2.0]
    assert result.palette is None
    assert result.drawings is None


def test_envelope_unpacks_palette(tmp_path):
    script = _write_script(
        tmp_path,
        """
META = {
    "id": "env",
    "plots": [{"key": "hist", "kind": "histogram", "paletteBy": "hist_color"}],
}

def calculate(bars, inputs):
    n = len(bars)
    return {
        "series": {
            "hist": [1.0] * n,
            "hist_color": [0] * n,
        },
        "palette": ["#26a69a", "#ef5350"],
        "drawings": [],
    }
""",
    )
    bars = [{"time": i, "open": 1, "high": 1, "low": 1, "close": 1, "volume": 0} for i in range(4)]
    result = run_calculate(request_id="2", script_path=script, bars=bars, force_reload=True)
    assert result.diagnostics is None
    assert result.series["hist"] == [1.0, 1.0, 1.0, 1.0]
    assert result.series["hist_color"] == [0, 0, 0, 0]
    assert result.palette == ["#26a69a", "#ef5350"]
    assert result.drawings == []
    payload = result.to_dict()
    assert payload["palette"] == ["#26a69a", "#ef5350"]
    assert payload["drawings"] == []


def test_envelope_rejects_non_dict_series(tmp_path):
    script = _write_script(
        tmp_path,
        """
META = {"id": "bad", "plots": [{"key": "a"}]}

def calculate(bars, inputs):
    return {"series": [1, 2, 3], "palette": []}
""",
    )
    bars = [{"time": 0, "open": 1, "high": 1, "low": 1, "close": 1, "volume": 0}]
    result = run_calculate(request_id="3", script_path=script, bars=bars, force_reload=True)
    assert result.diagnostics is not None
    assert "series" in result.diagnostics.message
