export type StrategyOptions = {
  name: string
  template: 'change' | 'breakout'
  parameters: boolean
  observations: boolean
  checks: boolean
  reasons: boolean
}

export function strategyFilename(input: string): string {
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
    JSON.stringify(name.trim()),
    '',
    'from hivelogic.backtest import Context, Intent',
    ''
  ]
  if (parameters) lines.push(
    'META = {',
    '    "warmup": "period",',
    '    "inputs": {',
    '        "period": {',
    '            "kind": "int", "default": 1, "min": 1, "max": 100,',
    '            "label": "回看根数",',
    '        },',
    '    },',
    '}',
    ''
  )
  lines.push('', 'def on_bar(ctx: Context) -> Intent | None:')
  if (parameters) lines.push('    period: int = ctx.inputs["period"]')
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
    '    rising = ctx.bar.close > ' + (breakout ? 'high' : 'prior'),
    '    falling = ctx.bar.close < ' + (breakout ? 'low' : 'prior')
  )
  if (observations) lines.push(breakout
    ? '    ctx.observe(收盘=ctx.bar.close, 前高=high, 前低=low)'
    : '    ctx.observe(收盘=ctx.bar.close, 参考收盘=prior)')
  if (checks) lines.push(breakout
    ? '    ctx.check(突破前高=rising, 跌破前低=falling)'
    : '    ctx.check(上涨=rising, 下跌=falling)')
  const reason = (text: string) => reasons ? 'reason="' + text + '"' : ''
  lines.push(
    '',
    '    if not ctx.position.active and rising:',
    '        return ctx.enter_long(' + reason(breakout ? '收盘突破前高' : '收盘高于参考价') + ')',
    '    if ctx.position.active and falling:',
    '        return ctx.exit_long(' + reason(breakout ? '收盘跌破前低' : '收盘低于参考价') + ')',
    '    return None',
    ''
  )
  return lines.join('\n')
}
