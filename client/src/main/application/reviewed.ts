// Frozen inputs for the reviewed local exercise. Never import the user's live workspace.
export const demo = `"""Demo SMA — sample for the Python indicator runtime."""

from hivelogic import IndicatorContext, Inputs, Int, indicator
from hivelogic.ta import sma


class Params(Inputs):
    length = Int(20, min=1, label="Length")


@indicator("Demo SMA", id="demo_sma", short_name="SMA", lookback=Params.length)
def calculate(ctx: IndicatorContext[Params]) -> None:
    average = sma(list(ctx.bars.close), ctx.inputs.length)
    ctx.plot.line(average, "SMA", key="sma", color="#f0c14a")
`
export const breakout = `from hivelogic import Inputs, Int, Intent, StrategyContext, strategy

class Params(Inputs):
    period = Int(3, min=1, max=50)

@strategy("Breakout", warmup=Params.period)
def on_bar(ctx: StrategyContext[Params]) -> Intent | None:
    bars = ctx.bars
    if ctx.position.active and bars[-1].close < bars[-2].low:
        return ctx.trade.exit_long(reason="below prior low")
    if bars[-1].close > max(bars[-i].high for i in range(2,ctx.inputs.period+2)):
        return ctx.trade.enter_long(reason="breakout")
    return None
`
