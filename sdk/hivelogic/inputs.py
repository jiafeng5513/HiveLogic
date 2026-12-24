"""Typed declarations and immutable, per-run input values."""
from __future__ import annotations

import math
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Generic, Never, Self, TypeVar, cast, overload

T = TypeVar("T")
P = TypeVar("P", bound="Inputs")


@dataclass(frozen=True)
class _Descriptor(Generic[T]):
    _name: str = field(init=False, repr=False, compare=False)

    @overload
    def __get__(self, instance: None, owner: type[Inputs]) -> Self: ...
    @overload
    def __get__(self, instance: Inputs, owner: type[Inputs]) -> T: ...
    def __get__(self, instance: Inputs | None, owner: type[Inputs]) -> T | Self:
        if instance is None:
            return self
        return cast(T, instance._values[self._name])

    def __set_name__(self, owner: type[Inputs], name: str) -> None:
        object.__setattr__(self, "_name", name)

    def __set__(self, instance: Inputs, value: Never) -> None:
        raise AttributeError("参数只读，请为新运行创建参数实例")


@dataclass(frozen=True)
class Field(_Descriptor[T]):
    default: T
    label: str = ""
    min: int | float | None = None
    max: int | float | None = None
    options: tuple[str, ...] = ()

    def validate(self, value: object, path: str) -> object:
        if not isinstance(self.label, str):
            raise ValueError(f"{path}: label 必须为文本")
        if isinstance(self, (Int, Float)):
            integer = isinstance(self, Int)
            for key, number in (("min", self.min), ("max", self.max), ("值", value)):
                if number is None and key != "值":
                    continue
                if type(number) is not int and (integer or type(number) is not float):
                    raise ValueError(f"{path}: {key} 必须为{'整数' if integer else '数值'}")
                if not integer:
                    try:
                        finite = math.isfinite(number)
                    except OverflowError:
                        finite = False
                    if not finite:
                        raise ValueError(f"{path}: {key} 必须为有限数")
            assert isinstance(value, (int, float))
            if self.min is not None and self.max is not None and self.min > self.max:
                raise ValueError(f"{path}: min 大于 max")
            if self.min is not None and value < self.min:
                raise ValueError(f"{path}: 小于最小值 {self.min}")
            if self.max is not None and value > self.max:
                raise ValueError(f"{path}: 大于最大值 {self.max}")
            return value if integer else float(value)
        if isinstance(self, Bool):
            if type(value) is not bool:
                raise ValueError(f"{path}: 必须为布尔值")
            return value
        if not isinstance(value, str):
            raise ValueError(f"{path}: 必须为文本")
        if isinstance(self, Choice):
            if not self.options or not all(isinstance(s, str) for s in self.options):
                raise ValueError(f"{path}: 需要非空文本选项列表")
            if len(set(self.options)) != len(self.options) or value not in self.options:
                raise ValueError(f"{path}: 选项重复或值不在 {self.options} 中")
        if isinstance(self, ColorInput) and not re.fullmatch(r"#[a-fA-F0-9]{6}(?:[a-fA-F0-9]{2})?", value):
            raise ValueError(f"{path}: 颜色格式为 #RRGGBB 或 #RRGGBBAA")
        return str(value)


class Int(Field[int]):
    def __init__(self, default: int, *, min: int | None = None, max: int | None = None, label: str = ""):
        super().__init__(default, label, min, max)


class Float(Field[float]):
    def __init__(self, default: float, *, min: float | None = None, max: float | None = None, label: str = ""):
        super().__init__(default, label, min, max)


class Bool(Field[bool]):
    def __init__(self, default: bool, *, label: str = ""):
        super().__init__(default, label)


class Text(Field[str]):
    def __init__(self, default: str, *, label: str = ""):
        super().__init__(default, label)


class ColorInput(Text):
    """Hex RGB or RGBA color."""


class Choice(Field[str]):
    def __init__(self, default: str, *, options: Sequence[str], label: str = ""):
        if not isinstance(options, (list, tuple)):
            raise ValueError("options 必须是列表或元组")
        super().__init__(default, label, options=tuple(options))


@dataclass(frozen=True)
class Group(_Descriptor[P]):
    schema: type[P]
    label: str = ""


class Inputs:
    """Construct a fresh instance from overrides keyed by path, e.g. boll.period."""

    def __init__(self, overrides: Mapping[str, object] | None = None, *, script: str = ""):
        pending = dict(overrides) if overrides is not None else {}
        prefix = (script or type(self).__name__) + ": "

        def bind(instance: Inputs, group: str = "") -> None:
            values: dict[str, object] = {}
            for name, field in vars(type(instance)).items():
                key = group + name
                if isinstance(field, Group):
                    if group:
                        raise ValueError(f"{prefix}{key}: 仅支持一级参数组")
                    if not isinstance(field.label, str) or not isinstance(field.schema, type) or not issubclass(field.schema, Inputs):
                        raise ValueError(f"{prefix}{key}: 参数组需要 Inputs 类型和文本标签")
                    child = object.__new__(field.schema)
                    bind(child, key + ".")
                    values[name] = child
                elif isinstance(field, Field):
                    default = field.validate(field.default, prefix + key)
                    values[name] = field.validate(pending.pop(key), prefix + key) if key in pending else default
            instance._values = MappingProxyType(values)

        bind(self)
        if pending:
            raise ValueError(f"{prefix}{next(iter(pending))}: 未知参数")

    _values: Mapping[str, object]

    def as_dict(self) -> dict[str, object]:
        """Fresh panel/report values in declaration order, keyed by field path."""
        result: dict[str, object] = {}
        for name, value in self._values.items():
            if isinstance(value, Inputs):
                result.update({f"{name}.{k}": v for k, v in value._values.items()})
            else:
                result[name] = value
        return result
