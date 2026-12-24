"""Read-only, positionally indexed S0.1 series with explicit market and time identity."""

from __future__ import annotations

from collections.abc import Iterable, Iterator
from dataclasses import dataclass, fields, is_dataclass
from typing import (
    ClassVar,
    Generic,
    Self,
    TypeVar,
    dataclass_transform,
    get_type_hints,
    overload,
)

import numpy as np


@dataclass(frozen=True, slots=True)
class Axis:
    exchange: str
    product: str
    symbol: str
    timeframe: str
    times: tuple[int, ...]

    def __getitem__(self, key: slice) -> Axis:
        return Axis(
            self.exchange, self.product, self.symbol, self.timeframe, self.times[key]
        )


T = TypeVar("T", float, bool, int)


@dataclass(frozen=True, slots=True, init=False, eq=False)
class Series(Generic[T]):
    """None is distinct from both zero and False. Never infer a whole column's truth."""

    axis: Axis
    _values: np.ndarray
    _valid: np.ndarray
    _kind: ClassVar[type]

    def __init__(self, values: Iterable[T | None], *, axis: Axis):
        items = tuple(values)
        if len(items) != len(axis.times):
            raise ValueError("series length does not match time axis")
        allowed = (float, int) if self._kind is float else (self._kind,)
        if any(type(x) not in allowed for x in items if x is not None):
            raise TypeError(f"expected {self._kind.__name__} or None")
        valid = np.array([x is not None for x in items], dtype=bool)
        data = np.array([0 if x is None else x for x in items], dtype=self._kind)
        if not np.isfinite(data).all():
            raise ValueError("non-finite value; use None for missing observations")
        data.flags.writeable = valid.flags.writeable = False
        object.__setattr__(self, "axis", axis)
        object.__setattr__(self, "_values", data)
        object.__setattr__(self, "_valid", valid)

    def __len__(self) -> int:
        return len(self.axis.times)

    def __bool__(self) -> bool:
        raise TypeError("select a single value, e.g. signal[-1]")

    @overload
    def __getitem__(self, key: int) -> T | None: ...
    @overload
    def __getitem__(self, key: slice) -> Self: ...

    def __getitem__(self, key: int | slice) -> T | None | Self:
        if isinstance(key, slice):
            indices = range(*key.indices(len(self)))
            return type(self)((self[i] for i in indices), axis=self.axis[key])
        if type(key) is not int:
            raise TypeError("expected int or slice")
        return self._values[key].item() if self._valid[key] else None

    def __iter__(self) -> Iterator[T | None]:
        return (self[i] for i in range(len(self)))

    def shift(self, periods: int = 1) -> Self:
        """Positive periods lag; negative periods are for research labels only."""
        if type(periods) is not int:
            raise TypeError("periods must be an integer")
        n = len(self)
        return type(self)(
            (self[i - periods] if 0 <= i - periods < n else None for i in range(n)),
            axis=self.axis,
        )

    def to_numpy(self) -> np.ma.MaskedArray:
        return np.ma.array(self._values.copy(), mask=~self._valid)


class BoolSeries(Series[bool]):
    __slots__ = ()
    _kind = bool

    def __invert__(self) -> BoolSeries:
        return BoolSeries((None if x is None else not x for x in self), axis=self.axis)

    def __and__(self, other: BoolSeries) -> BoolSeries:
        if not isinstance(other, BoolSeries):
            return NotImplemented
        if self.axis != other.axis:
            raise ValueError("incompatible market or time axis")
        return BoolSeries(
            (None if x is None or y is None else x and y for x, y in zip(self, other)),
            axis=self.axis,
        )


class IntSeries(Series[int]):
    __slots__ = ()
    _kind = int


class FloatSeries(Series[float]):
    __slots__ = ()
    _kind = float

    def __gt__(self, other: FloatSeries) -> BoolSeries:
        if not isinstance(other, FloatSeries):
            return NotImplemented
        if self.axis != other.axis:
            raise ValueError("incompatible market or time axis")
        valid = self._valid & other._valid
        flags = self._values > other._values
        return BoolSeries(
            (bool(x) if ok else None for x, ok in zip(flags, valid)), axis=self.axis
        )


@dataclass_transform(kw_only_default=True, frozen_default=True)
class Result:
    """Typed multi-output algorithms declare one concrete series type per field."""

    def __init_subclass__(cls) -> None:
        super().__init_subclass__()
        dataclass(cls, frozen=True, kw_only=True)

    def __post_init__(self) -> None:
        if not is_dataclass(self):
            raise TypeError("declare a Result subclass with typed fields")
        hints = get_type_hints(type(self))
        axis = None
        for field in fields(self):
            value = getattr(self, field.name)
            expected = hints[field.name]
            if not isinstance(value, Series) or not isinstance(value, expected):
                raise TypeError(f"invalid series type for {field.name}")
            if axis is not None and value.axis != axis:
                raise ValueError(f"incompatible axis for {field.name}")
            axis = value.axis
