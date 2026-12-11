// Markdown for a card's check and notes, the way agents write them: paragraphs and line breaks,
// **bold**, *italic*, `code`, fenced code blocks, bullet and numbered lists (one nesting level),
// GFM tables, links, small headings, quotes and bare URLs.
//
/* eslint-disable no-control-regex -- NUL marks the places of kept code spans and links */
// Escape first: the whole text is HTML-escaped before anything reads it, so the parser only ever
// sees escaped text and the output holds no `<` but the tags below. Those are a fixed set, with
// fixed classes; the only attribute carrying note text is a link's `href` (and its `title`),
// written only for an http(s) URL. No raw HTML, no images, no inline styles.

/** Every element the renderer writes. */
export const MD_ELEMENTS: readonly string[] = [
  'p',
  'br',
  'strong',
  'em',
  'code',
  'pre',
  'ul',
  'ol',
  'li',
  'h4',
  'h5',
  'blockquote',
  'hr',
  'div',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'a',
]

/** Every attribute the renderer writes, by element; `class` takes only `MD_CLASSES`. */
export const MD_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = {
  a: ['href', 'title'],
  ol: ['start'],
  p: ['class'],
  div: ['class'],
  th: ['class'],
  td: ['class'],
}

export const MD_CLASSES: readonly string[] = [
  'md-table',
  'md-center',
  'md-right',
  'md-plain',
  'md-hint',
]

/** A longer note or check is shown as plain text: the CLI puts no limit on a note. */
export const MD_MAX_CHARS = 20_000
/** A table past either cap is shown as plain text, so a few pipes cannot expand into megabytes. */
export const MD_MAX_COLUMNS = 30
export const MD_MAX_CELLS = 5_000

const ESC: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
const escape = (s: string): string => s.replace(/[&<>"']/g, (ch) => ESC[ch])

/** Quotes nest this deep; a deeper `>` is text. */
const QUOTE_DEPTH = 3

// Every pattern reads escaped text: a quote's `>` is `&gt;`. None has two runs that can split
// the same characters, so none backtracks more than linearly.
const FENCE = /^\s*(`{3,}|~{3,})/
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/
// RULE and DELIM read the trimmed line.
const RULE = /^([-*_])(?:[ \t]*\1){2,}$/
const QUOTE = /^ {0,3}&gt; ?(.*)$/
const ITEM = /^( *)([-*+]|\d{1,9}[.)])[ \t]+(\S.*)$/
const DELIM = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?$/

/** The fence a line opens: a backtick fence's info string has no backtick (```a``` is a code span). */
function fenceOf(line: string): string | null {
  const m = FENCE.exec(line)
  if (!m) return null
  return m[1][0] === '`' && line.includes('`', m[0].length) ? null : m[1]
}
const isRule = (line: string): boolean => RULE.test(line.trim())
const isDelim = (line: string): boolean => line.includes('|') && DELIM.test(line.trim())
const isPipeRow = (line: string): boolean => {
  const t = line.trim()
  return t.length >= 2 && t[0] === '|' && t[t.length - 1] === '|'
}

/** The http(s) URL a rendered link opens, or null for anything else. */
export function externalUrl(href: string | null | undefined): string | null {
  if (!href) return null
  try {
    const url = new URL(href)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/** The HTML for one note or check. */
export function markdownHtml(text: string): string {
  const raw = String(text ?? '').replace(/\r\n?/g, '\n')
  if (raw.length > MD_MAX_CHARS)
    return `<p class="md-hint">Shown as plain text: longer than ${MD_MAX_CHARS.toLocaleString('en-US')} characters</p>${plain(escape(raw))}`
  return blocks(escape(raw.replace(/\u0000/g, '�')).split('\n'), 0)
}

/** Escaped text as it is, line breaks and spaces kept. */
const plain = (escaped: string): string => `<p class="md-plain">${escaped}</p>`

/**
 * Rendered HTML per key (board, card and note index), kept while the text under the key is the
 * same. Notes are append-only, so a redraw of the detail renders nothing again.
 */
export function createMarkdownCache(limit = 500, render: (text: string) => string = markdownHtml) {
  const map = new Map<string, { text: string; html: string }>()
  return {
    html(key: string, text: string): string {
      const hit = map.get(key)
      map.delete(key)
      if (hit && hit.text === text) {
        map.set(key, hit)
        return hit.html
      }
      const html = render(text)
      map.set(key, { text, html })
      if (map.size > limit) map.delete(map.keys().next().value as string)
      return html
    },
    get size(): number {
      return map.size
    },
  }
}

export const markdownCache = createMarkdownCache()

const isTableStart = (lines: readonly string[], i: number): boolean =>
  i + 1 < lines.length &&
  ((lines[i].includes('|') &&
    isDelim(lines[i + 1]) &&
    cells(lines[i]).length === cells(lines[i + 1]).length) ||
    (isPipeRow(lines[i]) && isPipeRow(lines[i + 1]) && !isDelim(lines[i + 1])))

/** A line that ends a paragraph or a list item's lazy continuation. */
const startsBlock = (lines: readonly string[], i: number): boolean =>
  fenceOf(lines[i]) !== null ||
  HEADING.test(lines[i]) ||
  isRule(lines[i]) ||
  QUOTE.test(lines[i]) ||
  isTableStart(lines, i)

function blocks(lines: readonly string[], depth: number): string {
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i++
      continue
    }
    const mark = fenceOf(line)
    if (mark) {
      // Runs to a closing fence of the same character, at least as long, or to the end.
      const body: string[] = []
      i++
      while (i < lines.length) {
        const t = lines[i].trim()
        if (t.length >= mark.length && t === mark[0].repeat(t.length)) break
        body.push(lines[i++])
      }
      i++
      out.push(`<pre><code>${body.join('\n')}</code></pre>`)
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      const tag = heading[1].length <= 2 ? 'h4' : 'h5'
      const title = (heading[2] ?? '')
        .trimEnd()
        .replace(/(?:^|[ \t])#+$/, '')
        .trimEnd()
      out.push(`<${tag}>${inline(title)}</${tag}>`)
      i++
      continue
    }
    if (isRule(line)) {
      out.push('<hr>')
      i++
      continue
    }
    if (QUOTE.test(line) && depth < QUOTE_DEPTH) {
      const inner: string[] = []
      let m: RegExpExecArray | null
      while (i < lines.length && (m = QUOTE.exec(lines[i]))) {
        inner.push(m[1])
        i++
      }
      out.push(`<blockquote>${blocks(inner, depth + 1)}</blockquote>`)
      continue
    }
    if (isTableStart(lines, i)) {
      i = table(lines, i, out)
      continue
    }
    if (ITEM.test(line) && ITEM.exec(line)![1].length <= 3) {
      i = list(lines, i, out)
      continue
    }
    const para: string[] = [line.trim()]
    i++
    while (i < lines.length && lines[i].trim() && !startsBlock(lines, i) && !ITEM.test(lines[i]))
      para.push(lines[i++].trim())
    out.push(`<p>${inline(para.join('\n'))}</p>`)
  }
  return out.join('')
}

/** A row's cells: split on `|` (`\|` is a pipe in a cell), the outer pipes dropped. */
function cells(line: string): string[] {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  const out: string[] = []
  let cur = ''
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') {
      cur += '|'
      i++
    } else if (s[i] === '|') {
      out.push(cur.trim())
      cur = ''
    } else cur += s[i]
  }
  out.push(cur.trim())
  return out
}

/**
 * A GFM table (header, delimiter row, body), or rows between pipes with no delimiter row. Past
 * MD_MAX_COLUMNS or MD_MAX_CELLS (every row is padded to the header's width) it stays plain text.
 */
function table(lines: readonly string[], i: number, out: string[]): number {
  const start = i
  const delimited = isDelim(lines[i + 1])
  let end = delimited ? i + 2 : i
  while (
    end < lines.length &&
    lines[end].trim() &&
    (delimited ? lines[end].includes('|') : isPipeRow(lines[end]))
  )
    end++
  const n = cells(lines[i]).length
  const rowCount = end - start - (delimited ? 1 : 0)
  if (n > MD_MAX_COLUMNS || n * rowCount > MD_MAX_CELLS) {
    out.push(plain(lines.slice(start, end).join('\n')))
    return end
  }
  let head: string[] | null = null
  let align: string[] = []
  if (delimited) {
    head = cells(lines[i])
    align = cells(lines[i + 1]).map((d) =>
      d.endsWith(':') ? (d.startsWith(':') ? ' class="md-center"' : ' class="md-right"') : '',
    )
    i += 2
  }
  const rows: string[][] = []
  while (i < end) rows.push(cells(lines[i++]))
  const row = (r: string[], tag: 'th' | 'td') => {
    let html = '<tr>'
    for (let c = 0; c < n; c++) html += `<${tag}${align[c] ?? ''}>${inline(r[c] ?? '')}</${tag}>`
    return `${html}</tr>`
  }
  const thead = head ? `<thead>${row(head, 'th')}</thead>` : ''
  const tbody = rows.length ? `<tbody>${rows.map((r) => row(r, 'td')).join('')}</tbody>` : ''
  out.push(`<div class="md-table"><table>${thead}${tbody}</table></div>`)
  return end
}

type Item = { text: string[]; sub: { ordered: boolean; start: number; items: string[][] } | null }

const ordered = (marker: string): boolean => marker[0] >= '0' && marker[0] <= '9'
const olOpen = (isOrdered: boolean, start: number): string =>
  isOrdered ? (start === 1 ? '<ol>' : `<ol start="${start}">`) : '<ul>'

/** A list from line i: items at its own indent, one level of items under them; deeper ones join that level. */
function list(lines: readonly string[], i: number, out: string[]): number {
  const first = ITEM.exec(lines[i])!
  const base = first[1].length
  const isOrdered = ordered(first[2])
  const items: Item[] = []
  const indent = (line: string) => line.length - line.trimStart().length
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      // A blank line goes on only to another item of this list or a line indented under one.
      let j = i + 1
      while (j < lines.length && !lines[j].trim()) j++
      const next = j < lines.length ? ITEM.exec(lines[j]) : null
      const goesOn =
        j < lines.length &&
        ((next && (next[1].length >= base + 2 || ordered(next[2]) === isOrdered)) ||
          (!next && indent(lines[j]) >= base + 2))
      if (!goesOn) break
      i = j
      continue
    }
    if (
      isRule(line) ||
      fenceOf(line) !== null ||
      HEADING.test(line) ||
      QUOTE.test(line) ||
      isTableStart(lines, i)
    )
      break
    const m = ITEM.exec(line)
    const last = items[items.length - 1]
    if (m && m[1].length < base + 2) {
      if (ordered(m[2]) !== isOrdered) break
      items.push({ text: [m[3]], sub: null })
    } else if (m && last) {
      last.sub ??= { ordered: ordered(m[2]), start: parseInt(m[2], 10) || 1, items: [] }
      last.sub.items.push([m[3]])
    } else if (last) {
      // A continuation line belongs to the latest item, or to its latest sub-item.
      const target =
        last.sub && indent(line) >= base + 2 ? last.sub.items[last.sub.items.length - 1] : last.text
      target.push(line.trim())
    } else break
    i++
  }
  let html = olOpen(isOrdered, parseInt(first[2], 10) || 1)
  for (const it of items) {
    html += `<li>${inline(it.text.join('\n'))}`
    if (it.sub)
      html += `${olOpen(it.sub.ordered, it.sub.start)}${it.sub.items.map((s) => `<li>${inline(s.join('\n'))}</li>`).join('')}${it.sub.ordered ? '</ol>' : '</ul>'}`
    html += '</li>'
  }
  out.push(`${html}${isOrdered ? '</ol>' : '</ul>'}`)
  return i
}

// Inline formatting works on escaped text. Code spans and links go into `kept` first, so nothing
// later reads inside them; `\0n\0` marks their place (the input's own NULs are replaced).
const LINK = /\[([^[\]\n]+)\]\((https?:\/\/[^\s()\u0000]+)\)/gi
const AUTOLINK = /&lt;(https?:\/\/(?:[^\s&\u0000]|&amp;)+?)&gt;/gi
// A bare URL stops at whitespace and at any entity but `&amp;` (a quote or angle bracket).
const BARE_URL = /https?:\/\/(?:[^\s&\u0000]|&amp;)+/gi
const KEPT = /\u0000(\d+)\u0000/g

const anchor = (url: string, body: string): string => `<a href="${url}" title="${url}">${body}</a>`

/** A bare URL without the punctuation that ends its sentence, and without an unmatched `)`. */
function trimUrl(url: string): string {
  let open = 0
  let close = 0
  for (const ch of url) {
    if (ch === '(') open++
    else if (ch === ')') close++
  }
  let end = url.length
  while (end > 0) {
    const ch = url[end - 1]
    if (ch === ';' && url.startsWith('&amp;', end - 5)) end -= 5
    else if ('.,;:!?*_~]'.includes(ch)) end--
    else if (ch === ')' && open < close) {
      close--
      end--
    } else break
  }
  return url.slice(0, end)
}

function inline(text: string): string {
  const kept: string[] = []
  const keep = (html: string) => `\u0000${kept.push(html) - 1}\u0000`
  const expand = (s: string) => s.replace(KEPT, (_, n: string) => kept[Number(n)])
  let s = codeSpans(text, keep)
  s = s.replace(LINK, (_, body: string, url: string) => keep(anchor(url, expand(emphasis(body)))))
  s = s.replace(AUTOLINK, (_, url: string) => keep(anchor(url, url)))
  s = s.replace(BARE_URL, (raw: string) => {
    const url = trimUrl(raw)
    return /^https?:\/\/[^/]/i.test(url) ? keep(anchor(url, url)) + raw.slice(url.length) : raw
  })
  return expand(s.split('\n').map(emphasis).join('<br>'))
}

/** Code spans: a run of backticks to the next run of the same length; unmatched runs stay text. */
function codeSpans(s: string, keep: (html: string) => string): string {
  const runs = [...s.matchAll(/`+/g)].map((m) => ({ at: m.index!, n: m[0].length }))
  if (runs.length < 2) return s
  // The next run of each length, found by walking each length's own list once.
  const byLength = new Map<number, number[]>()
  runs.forEach((r, k) => {
    const list = byLength.get(r.n)
    if (list) list.push(k)
    else byLength.set(r.n, [k])
  })
  const cursor = new Map<number, number>()
  let out = ''
  let from = 0
  let k = 0
  while (k < runs.length) {
    const r = runs[k]
    const list = byLength.get(r.n)!
    let c = cursor.get(r.n) ?? 0
    while (c < list.length && list[c] <= k) c++
    cursor.set(r.n, c)
    if (c >= list.length) {
      k++
      continue
    }
    const end = runs[list[c]]
    let body = s.slice(r.at + r.n, end.at).replace(/\n/g, ' ')
    if (body.length > 2 && body.startsWith(' ') && body.endsWith(' ') && body.trim())
      body = body.slice(1, -1)
    out += s.slice(from, r.at) + keep(`<code>${body}</code>`)
    from = end.at + end.n
    k = list[c] + 1
  }
  return out + s.slice(from)
}

/**
 * `*em*` and `**strong**` on one line, paired with a stack so tags always nest: a closing run
 * takes the nearest open run of its length and drops the ones opened after it.
 */
function emphasis(line: string): string {
  if (!line.includes('*')) return line
  type Open = { at: number; n: number; below: [number, number] }
  const stack: Open[] = []
  const top: [number, number] = [-1, -1]
  const tags = new Map<number, { n: number; tag: string }>()
  const space = (ch: string | undefined) => ch === undefined || /\s/.test(ch)
  for (const m of line.matchAll(/\*+/g)) {
    const at = m.index!
    const n = m[0].length
    if (n > 2) continue
    const slot = n - 1
    const canClose = !space(line[at - 1])
    const canOpen = !space(line[at + n])
    if (canClose && top[slot] >= 0) {
      const k = top[slot]
      const open = stack[k]
      const tag = n === 2 ? 'strong' : 'em'
      tags.set(open.at, { n, tag: `<${tag}>` })
      tags.set(at, { n, tag: `</${tag}>` })
      ;[top[0], top[1]] = open.below
      stack.length = k
      continue
    }
    if (canOpen) {
      stack.push({ at, n, below: [top[0], top[1]] })
      top[slot] = stack.length - 1
    }
  }
  if (!tags.size) return line
  let out = ''
  let from = 0
  for (const at of [...tags.keys()].sort((a, b) => a - b)) {
    const t = tags.get(at)!
    out += line.slice(from, at) + t.tag
    from = at + t.n
  }
  return out + line.slice(from)
}
