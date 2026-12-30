/** Minimal Markdown → HTML for local preview (no external deps). */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function inlineFormat(text: string, links: boolean): string {
  let s = escapeHtml(text)
  const codes: string[] = []
  s = s.replace(/`([^`]+)`/g, (_match, code: string) => {
    codes.push(code)
    return `\u0000${codes.length - 1}\u0000`
  })
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>')
  s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>')
  s = s.replace(/_([^_]+)_/g, '<em>$1</em>')
  if (links) s = s.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noreferrer">$1</a>'
  )
  return s.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => `<code>${codes[Number(index)]}</code>`)
}

export function renderMarkdown(src: string, options: { links?: boolean } = {}): string {
  const format = (value: string) => inlineFormat(value, options.links !== false)
  const lines = src.replace(/\r\n/g, '\n').split('\n')
  const out: string[] = []
  let i = 0
  let inCode = false
  let codeLang = ''
  let codeBuf: string[] = []
  let listType: 'ul' | 'ol' | null = null

  const closeList = (): void => {
    if (listType) {
      out.push(`</${listType}>`)
      listType = null
    }
  }

  while (i < lines.length) {
    const line = lines[i]

    const fence = line.match(/^```(\w*)\s*$/)
    if (fence) {
      if (inCode) {
        out.push(
          `<pre><code class="lang-${codeLang}">${escapeHtml(codeBuf.join('\n'))}</code></pre>`
        )
        codeBuf = []
        inCode = false
        codeLang = ''
      } else {
        closeList()
        inCode = true
        codeLang = fence[1] || ''
      }
      i += 1
      continue
    }

    if (inCode) {
      codeBuf.push(line)
      i += 1
      continue
    }

    if (/^\s*$/.test(line)) {
      closeList()
      i += 1
      continue
    }

    if (/^---+\s*$/.test(line) || /^\*\*\*+\s*$/.test(line)) {
      closeList()
      out.push('<hr />')
      i += 1
      continue
    }

    if (options.links === false && /^\|.*\|$/.test(line) && /^\|(?:\s*:?-{3,}:?\s*\|)+$/.test(lines[i + 1] ?? '')) {
      closeList()
      const row = (value: string, tag: string) => '<tr>' + value.slice(1, -1).split('|')
        .map(cell => '<' + tag + '>' + format(cell.trim()) + '</' + tag + '>').join('') + '</tr>'
      out.push('<div class="table-wrap"><table><thead>', row(line, 'th'), '</thead><tbody>')
      i += 2
      while (i < lines.length && /^\|.*\|$/.test(lines[i])) out.push(row(lines[i++], 'td'))
      out.push('</tbody></table></div>')
      continue
    }
    const heading = line.match(/^(#{1,6})\s+(.+)$/)
    if (heading) {
      closeList()
      const level = heading[1].length
      out.push(`<h${level}>${format(heading[2].trim())}</h${level}>`)
      i += 1
      continue
    }

    const ul = line.match(/^[-*+]\s+(.+)$/)
    if (ul) {
      if (listType !== 'ul') {
        closeList()
        listType = 'ul'
        out.push('<ul>')
      }
      out.push(`<li>${format(ul[1])}</li>`)
      i += 1
      continue
    }

    const ol = line.match(/^\d+\.\s+(.+)$/)
    if (ol) {
      if (listType !== 'ol') {
        closeList()
        listType = 'ol'
        out.push('<ol>')
      }
      out.push(`<li>${format(ol[1])}</li>`)
      i += 1
      continue
    }

    const bq = line.match(/^>\s?(.*)$/)
    if (bq) {
      closeList()
      out.push(`<blockquote><p>${format(bq[1])}</p></blockquote>`)
      i += 1
      continue
    }

    closeList()
    out.push(`<p>${format(line)}</p>`)
    i += 1
  }

  if (inCode) {
    out.push(`<pre><code class="lang-${codeLang}">${escapeHtml(codeBuf.join('\n'))}</code></pre>`)
  }
  closeList()
  return out.join('\n')
}
