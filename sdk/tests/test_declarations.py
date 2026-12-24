"""Plan 15.1: same input semantics at preflight and at runtime."""

import pytest

from hivelogic import Bool, Choice, Color, ColorInput, Float, Group, Inputs, Int, Text
from hivelogic.declarations import describe


class Boll(Inputs):
    period = Int(20, min=1, max=200)
    std = Float(2, min=0)


class Params(Inputs):
    boll = Group(Boll, label="布林带")
    period = Int(3)
    enabled = Bool(True)
    title = Text("前高")
    mode = Choice("EMA", options=["EMA", "SMA"])
    color = ColorInput(Color.YELLOW)


def test_typed_instances_are_independent():
    draft = {"boll.period": 42, "color": "#2196f340", "mode": "SMA"}
    first = Params(draft)
    draft["boll.period"] = 10
    second = Params(draft)
    first.as_dict()["boll.period"] = 0
    assert (first.boll.period, second.boll.period, Params().boll.period) == (42, 10, 20)
    assert first.color == "#2196f340" and first.mode == "SMA"
    assert type(first.boll.std) is float
    assert first.period == 3 and Params.period.default == 3
    assert list(first.as_dict()) == ["boll.period", "boll.std", "period", "enabled", "title", "mode", "color"]
    with pytest.raises(AttributeError):
        first.boll.period = 12
    with pytest.raises(AttributeError):
        first.boll = Boll()


@pytest.mark.parametrize("key, value", [
    ("boll.period", False), ("boll.period", 201), ("boll.period", 0), ("period", 3.0),
    ("boll.std", float("inf")), ("boll.std", float("nan")), ("boll.std", True),
    ("enabled", 1), ("title", 1), ("mode", "WMA"), ("color", "#abc"),
    ("boll.peroid", 10), ("foo", 1), ("period", None),
])
def test_override_error_names_script_and_path(key, value):
    with pytest.raises(ValueError) as err:
        Params({key: value}, script="test.py")
    assert f"test.py: {key}" in str(err.value)


def read(tmp_path, source):
    path = tmp_path / "sample.py"
    path.write_text(source, encoding="utf-8")
    return describe(path)


SOURCE = '''
from __future__ import annotations
from hivelogic import Inputs, Int, Group, ColorInput, Color, StrategyContext, strategy

class Boll(Inputs):
    period = Int(20, min=1, label="周期")

class Params(Inputs):
    boll = Group(Boll, label="布林带")
    period = Int(3, min=1)
    color = ColorInput(Color.YELLOW)

@strategy("突破", warmup=Params.period)
def on_bar(ctx: StrategyContext[Params]):
    raise AssertionError("entry ran")
'''


def test_preflight_never_imports_or_calls_module(tmp_path):
    desc = read(tmp_path, SOURCE + "\nimport nonexistent_module\nraise RuntimeError()")
    assert (desc.name, desc.kind, desc.overlay) == ("突破", "strategy", None)
    assert list(desc.fields) == ["boll", "period", "color"]
    assert desc.fields["boll"].label == "布林带"
    assert desc.history == "period"
    inputs, n = desc.resolve({"period": 8, "boll.period": 17})
    assert inputs.as_dict() == {"period": 8, "boll.period": 17, "color": "#e5ac43"}
    assert n == 8 and desc.resolve()[1] == 3
    grouped = read(tmp_path, SOURCE.replace("warmup=Params.period", "warmup=Boll.period"))
    assert grouped.resolve({"boll.period": 11})[1] == 11


@pytest.mark.parametrize("field", [
    'Int(True)', 'Int(3, min=4)', 'Int(3, min=4, max=1)', 'Float(1e999)',
    'Float(1, max=1e999)', 'Bool(0)', 'Text(1)', 'ColorInput("red")',
    'Choice("A", options=["B"])', 'Choice("A", options=["A", "A"])',
    'Choice("A", options="ABC")', 'Int(1, foo=2)', 'Int(1, **opts)',
    'Int(read_file())', 'Int(1 + 1)', 'Int(Params.period)', 'Unknown(2)',
])
def test_bad_declarations_have_locations(tmp_path, field):
    with pytest.raises(ValueError, match=r"sample.py:\d+:\d+: .*period"):
        read(tmp_path, SOURCE.replace("Int(3, min=1)", field))


@pytest.mark.parametrize("before, after", [
    ("Params.period", "Params.missing"), ("Params.period", "Params.color"),
    ("Params.period", "-1"), ("Params.period", "True"), ("Params.period", "get_value()"),
    ("Params.period", "Boll.period"), ("StrategyContext[Params]", "IndicatorContext[Params]"),
    ("StrategyContext[Params]", "StrategyContext[Other]"), ("Group(Boll", "Group(Other"),
    ("period = Int(3", "boll = Int(3"), ("period = Int(3", "__init__ = Int(3"),
    ("period = Int(3", "as_dict = Int(3"),
])
def test_reject_ambiguous_or_invalid_entry(tmp_path, before, after):
    with pytest.raises(ValueError, match=r"sample.py:\d+"):
        read(tmp_path, SOURCE.replace(before, after).replace("    color =", "    other = Group(Boll)\n    color ="))


def test_no_nested_groups(tmp_path):
    with pytest.raises(ValueError, match="boll.inner"):
        read(tmp_path, SOURCE.replace("period = Int(20", "inner = Group(Inputs)\n    period = Int(20"))


@pytest.mark.parametrize("context", ["IndicatorContext", "IndicatorContext[Inputs]"])
def test_no_params(tmp_path, context):
    desc = read(tmp_path, f'@indicator("趋势", overlay=False, lookback=30)\ndef calculate(ctx: {context}): pass')
    assert desc.overlay is False and desc.fields == {}
    inputs, count = desc.resolve()
    assert count == 30 and inputs.as_dict() == {}
    with pytest.raises(ValueError, match="未知参数"):
        desc.resolve({"period": 1})


def test_independent_groups_and_matching_runtime(tmp_path):
    source = SOURCE.replace("    color =", "    other = Group(Boll)\n    color =")
    desc = read(tmp_path, source)
    values = {"boll.period": 12, "other.period": 30}
    assert desc.resolve(values)[0].as_dict() == {
        "boll.period": 12, "period": 3, "other.period": 30, "color": "#e5ac43"}
    namespace = {}
    exec(compile(source, "trusted_fixture.py", "exec"), namespace)
    assert namespace["Params"](values).as_dict() == desc.resolve(values)[0].as_dict()
