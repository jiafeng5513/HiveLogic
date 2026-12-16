"""META schema validation tests."""

from __future__ import annotations

from hivelogic.meta import validate_meta, validate_series_shape


def test_valid_meta():
    meta = {
        "id": "x",
        "name": "X",
        "placement": "overlay",
        "inputs": {"length": {"default": 10, "kind": "int"}},
        "plots": [{"key": "a", "title": "A"}],
    }
    assert validate_meta(meta) is None


def test_bad_placement():
    diag = validate_meta({"id": "x", "placement": "side"})
    assert diag is not None
    assert "placement" in diag.message


def test_fill_unknown_plot():
    diag = validate_meta(
        {
            "id": "x",
            "plots": [{"key": "a"}],
            "fills": [{"between": ["a", "b"]}],
        }
    )
    assert diag is not None


def test_series_shape():
    meta = {"plots": [{"key": "sma"}]}
    diag = validate_series_shape({"sma": [1, 2]}, bar_count=3, meta=meta)
    assert diag is not None
    assert validate_series_shape({"sma": [1, 2, 3]}, bar_count=3, meta=meta) is None


def test_plot_kind_and_input_aliases():
    assert (
        validate_meta(
            {
                "id": "x",
                "inputs": {"n": {"default": 1, "kind": "number"}},
                "plots": [{"key": "a", "kind": "histogram", "paletteBy": "c"}],
            }
        )
        is None
    )
    assert validate_meta({"id": "x", "plots": [{"key": "a", "kind": "nope"}]}) is not None
