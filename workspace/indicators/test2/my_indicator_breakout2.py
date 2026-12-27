from hivelogic import Color, IndicatorContext, indicator
from hivelogic.ta import sma


@indicator("我的指标", lookback=20)
def calculate(ctx: IndicatorContext) -> None:
    average = sma(list(ctx.bars.close), 20)
    ctx.plot.line(average, "SMA", color=Color.BLUE)
ppt
# ceshi成都成都成都   

if(（
