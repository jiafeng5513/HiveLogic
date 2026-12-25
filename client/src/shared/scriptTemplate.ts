export type StrategyOptions = {
  name: string
  template: 'change' | 'breakout'
  parameters: boolean
  observations: boolean
  checks: boolean
  reasons: boolean
}

export function scriptFilename(input: string): string {
  const name = input.trim().replace(/\.py$/i, '')
  if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) || name.length > 64 ||
      /^(?:__init__|con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name))
    throw new Error('文件名请用字母、中文、数字或下划线，不能以数字开头或使用保留文件名，最多 64 个字符。')
  return name + '.py'
}

export function strategySource(options: StrategyOptions): string {
  const { name, template, parameters, observations, checks, reasons } = options
  const breakout = template === 'breakout'
  const lines = [
    'from hivelogic import ' + (parameters ? 'Inputs, Int, ' : '') + 'Intent, StrategyContext, strategy',
    ''
  ]
  if (parameters) lines.push(
    '', 'class Params(Inputs):',
    '    period = Int(1, min=1, max=100, label="回看根数")', ''
  )
  lines.push('',
    '@strategy(' + JSON.stringify(name.trim()) + (parameters ? ', warmup=Params.period)' : ')'),
    'def on_bar(ctx: StrategyContext' + (parameters ? '[Params]' : '') + ') -> Intent | None:'
  )
  if (parameters) lines.push('    period = ctx.inputs.period')
  const period = parameters ? 'period' : '1'
  lines.push('    if len(ctx.bars) <= ' + period + ':', '        return None', '')
  if (breakout) {
    if (parameters) lines.push(
      '    prior = range(-period - 1, -1)',
      '    high = max(ctx.bars[i].high for i in prior)',
      '    low = min(ctx.bars[i].low for i in prior)'
    )
    else lines.push('    high = ctx.bars[-2].high', '    low = ctx.bars[-2].low')
  } else {
    lines.push(parameters ? '    prior = ctx.bars[-period - 1].close' : '    prior = ctx.bars[-2].close')
  }
  lines.push(
    '    rising = ctx.bars[-1].close > ' + (breakout ? 'high' : 'prior'),
    '    falling = ctx.bars[-1].close < ' + (breakout ? 'low' : 'prior')
  )
  if (observations) lines.push(breakout
    ? '    ctx.record.observe(收盘=ctx.bars[-1].close, 前高=high, 前低=low)'
    : '    ctx.record.observe(收盘=ctx.bars[-1].close, 参考收盘=prior)')
  if (checks) lines.push(breakout
    ? '    ctx.record.check(突破前高=rising, 跌破前低=falling)'
    : '    ctx.record.check(上涨=rising, 下跌=falling)')
  const reason = (text: string) => reasons ? 'reason="' + text + '"' : ''
  lines.push(
    '',
    '    if not ctx.position.active and rising:',
    '        return ctx.trade.enter_long(' + reason(breakout ? '收盘突破前高' : '收盘高于参考价') + ')',
    '    if ctx.position.active and falling:',
    '        return ctx.trade.exit_long(' + reason(breakout ? '收盘跌破前低' : '收盘低于参考价') + ')',
    '    return None',
    ''
  )
  return lines.join('\n')
}

export function indicatorSource({ name, template, parameters }: Pick<StrategyOptions, 'name' | 'template' | 'parameters'>): string {
  const breakout = template === 'breakout'
  const length = breakout ? '3' : '20'
  const period = parameters ? 'ctx.inputs.period' : length
  const imports = ['Color', 'IndicatorContext']
  if (parameters) imports.push('Inputs', 'Int')
  if (breakout) imports.push('Position', 'Shape')
  const lines = ['from hivelogic import ' + imports.join(', ') + ', indicator']
  if (!breakout) lines.push('from hivelogic.ta import sma')
  if (parameters) lines.push('', '', 'class Params(Inputs):',
    '    period = Int(' + length + ', min=1, max=1000, label="回看根数")')
  lines.push('', '',
    '@indicator(' + JSON.stringify(name.trim()) + ', lookback=' + (parameters ? 'Params.period' : length) + ')',
    'def calculate(ctx: IndicatorContext' + (parameters ? '[Params]' : '') + ') -> None:')
  if (breakout) lines.push(
    '    bars = ctx.bars.closed',
    '    period = ' + period,
    '    signal = [False] * len(ctx.bars)',
    '    for i in range(period, len(bars)):',
    '        high = max(bars[j].high for j in range(i - period, i))',
    '        signal[i] = bars[i].close > high',
    '    ctx.plot.marker(signal, "突破", shape=Shape.LABEL_UP,',
    '                    position=Position.BELOW_BAR, color=Color.YELLOW)'
  )
  else lines.push(
    '    average = sma(list(ctx.bars.close), ' + period + ')',
    '    ctx.plot.line(average, "SMA", color=Color.BLUE)'
  )
  return lines.join('\n') + '\n'
}
