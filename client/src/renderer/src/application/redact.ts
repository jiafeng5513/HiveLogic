// Mask whole sensitive lines before clipping. Never pass through an exception or traceback wholesale.
export function redact(text: string) {
  return text.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi, '[redacted]')
    .split(/\r?\n/).map(line =>
      /api[_-]?key|secret|password|passwd|authorization|bearer\s|cookie|access[_-]?token|\btoken\b|sk-[\w-]{8,}|gh[pousr]_|xox[baprs]-|密钥|密码/i.test(line)
        ? '[redacted]'
        : line.replace(/(?:[A-Za-z]:[\\/]|\/(?:Users|home|private|var|tmp|opt|Volumes|etc|usr|Applications|Library)\/)[^\n"']*/g, '[path]'))
    .join('\n')
}

export function excerpt(raw: string) {
  const safe = redact(raw)
  return { text: safe.slice(0, 16384), truncated: safe.length > 16384, redacted: safe !== raw }
}
