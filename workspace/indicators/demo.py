"""Demo SMA — sample for the Python indicator runtime."""

from hivelogic import IndicatorContext, Inputs, Int, indicator
from hivelogic.ta import sma


class Params(Inputs):
    length = Int(20, min=1, label="Length")


@indicator("Demo SMA", id="demo_sma", short_name="SMA", lookback=Params.length)
def calculate(ctx: IndicatorContext[Params]) -> None:
    average = sma(list(ctx.bars.close), ctx.inputs.length)
    ctx.plot.line(average, "SMA", key="sma", color="#f0c14a")
