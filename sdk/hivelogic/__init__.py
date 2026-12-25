"""HiveLogic indicator runtime SDK."""

from hivelogic.bars import Bar, Bars
from hivelogic.series import Axis, BoolSeries, FloatSeries, IntSeries, Result, Series
from hivelogic.helpers import align_none
from hivelogic.inputs import Inputs, Int, Float, Bool, Text, Choice, ColorInput, Group
from hivelogic.authoring import (
    Color, IndicatorContext, Position, Shape, StrategyContext, indicator, strategy,
)
from hivelogic.backtest import Intent
from hivelogic.protocol import IndicatorProtocol, StrategyProtocol

__version__ = "0.3.0"

__all__ = [
    "Axis", "Bar", "Bars", "Series", "FloatSeries", "BoolSeries", "IntSeries", "Result",
    "__version__",
    "indicator", "strategy", "IndicatorContext", "StrategyContext", "Intent",
    "Color", "Position", "Shape", "Inputs", "Int", "Float", "Bool", "Text",
    "Choice", "ColorInput", "Group",
    "align_none",
    "IndicatorProtocol",
    "StrategyProtocol",
]
