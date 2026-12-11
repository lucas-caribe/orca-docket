// Markdown in a card's check and notes (ui/markdown.ts): what agents write renders, and nothing
// in a note ever reaches the page as markup of its own.
import { assert, test } from 'orca/testing'
import {
  createMarkdownCache,
  externalUrl,
  markdownHtml,
  MD_ATTRIBUTES,
  MD_CLASSES,
  MD_ELEMENTS,
  MD_MAX_CHARS,
} from './markdown'

const VOID = new Set(['br', 'hr'])

/**
 * Fails unless `html` is only the renderer's own elements and attributes, properly nested, with
 * escaped text between them: no `<`, `>` or quote outside a tag, an http(s) href and title only.
 */
function audit(html: string): void {
  const open: string[] = []
  const text = html.replace(
    /<(\/?)([a-zA-Z0-9]+)((?:\s+[a-zA-Z-]+="[^"<>]*")*)\s*>/g,
    (_, close: string, tag: string, attrs: string) => {
      assert.ok(MD_ELEMENTS.includes(tag), `element <${tag}> is not allowed`)
      if (close) {
        assert.equal(attrs, '', `</${tag}> has attributes`)
        assert.equal(open.pop(), tag, `</${tag}> closes another element`)
        return ''
      }
      for (const [, name, value] of attrs.matchAll(/\s+([a-zA-Z-]+)="([^"]*)"/g)) {
        assert.ok(
          (MD_ATTRIBUTES[tag] ?? []).includes(name),
          `attribute ${name} on <${tag}> is not allowed`,
        )
        if (name === 'class') assert.ok(MD_CLASSES.includes(value), `class ${value} is not allowed`)
        if (name === 'href' || name === 'title') {
          assert.match(value, /^https?:\/\/[^\s]+$/i, `${name} ${value} is not an http(s) URL`)
          assert.ok(externalUrl(value.replace(/&amp;/g, '&')), `${value} does not parse as http(s)`)
        }
        if (name === 'start') assert.match(value, /^\d+$/)
      }
      if (!VOID.has(tag)) open.push(tag)
      return ''
    },
  )
  assert.deepEqual(open, [], 'every element is closed')
  assert.equal(/[<>"']/.test(text), false, `raw markup left in the text: ${text.slice(0, 120)}`)
  assert.equal(
    /&(?!amp;|lt;|gt;|quot;|#39;)/.test(text),
    false,
    'every & is an entity the renderer wrote',
  )
}

const md = (text: string): string => {
  const html = markdownHtml(text)
  audit(html)
  return html
}

const FINDINGS = `findings (legacy = L, rebuild = R)

| Q | Answer | Where |
|---|---|---|
| A trigger | Cron every 5 min: orders with shipped_at set, batch 50; POST invoices/send, resend=false | L settings/base.py:322; apps/orders/tasks.py:125-169 |
| B | Read happens once: *loaded* set True, never read again. Only re-read path: the **manual** command \`load_rates\` | L tasks.py:76-85, 109-111; admin.py:199-231 |
| C (a) | Invoice exists, lines gone: 200 with \`line_items []\`. L treats it as "fully sent" | R views.py:155-176 |

Recommendation: keep 14 days.`

test('a findings table renders as a header row and body rows, with the paragraphs around it', () => {
  const html = md(FINDINGS)
  assert.ok(
    html.startsWith(
      '<p>findings (legacy = L, rebuild = R)</p><div class="md-table"><table><thead><tr><th>Q</th><th>Answer</th><th>Where</th></tr></thead><tbody>',
    ),
  )
  assert.equal(html.match(/<tr>/g)?.length, 4)
  assert.ok(
    html.includes(
      '<td>B</td><td>Read happens once: <em>loaded</em> set True, never read again. Only re-read path: the <strong>manual</strong> command <code>load_rates</code></td>',
    ),
  )
  assert.ok(html.includes('treats it as &quot;fully sent&quot;'))
  assert.ok(html.endsWith('</table></div><p>Recommendation: keep 14 days.</p>'))
})

test('a table may align its columns, leave out its outer pipes, escape a pipe, or come without a delimiter row', () => {
  assert.equal(
    md('a | b | c\n:-- | :-: | --:\n1 | 2 \\| 3 | 4'),
    '<div class="md-table"><table><thead><tr><th>a</th><th class="md-center">b</th><th class="md-right">c</th></tr></thead><tbody><tr><td>1</td><td class="md-center">2 | 3</td><td class="md-right">4</td></tr></tbody></table></div>',
  )
  assert.equal(
    md('| a | b |\n| c | d |'),
    '<div class="md-table"><table><tbody><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></tbody></table></div>',
  )
  // Short rows are padded and long ones cut to the header's columns.
  assert.ok(
    md('| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |').includes(
      '<tr><td>1</td><td></td></tr><tr><td>1</td><td>2</td></tr>',
    ),
  )
  // A delimiter row with another count of columns is no table.
  assert.equal(md('| a | b |\n|---|\n'), '<p>| a | b |<br>|---|</p>')
})

test('lists: bullets and numbers, one level of nesting, continuation lines, and a numbered list that starts later', () => {
  assert.equal(
    md('- one\n- two\n  - two a\n    - deeper joins two\n- three\n  goes on'),
    '<ul><li>one</li><li>two<ul><li>two a</li><li>deeper joins two</li></ul></li><li>three<br>goes on</li></ul>',
  )
  assert.equal(
    md('3. third\n4. fourth\n\n5. fifth'),
    '<ol start="3"><li>third</li><li>fourth</li><li>fifth</li></ol>',
  )
  assert.equal(md('1) a\n2) b'), '<ol><li>a</li><li>b</li></ol>')
  assert.equal(
    md('Left:\n- a\n- b\n\nDone.'),
    '<p>Left:</p><ul><li>a</li><li>b</li></ul><p>Done.</p>',
  )
  assert.equal(md('- a\n1. b'), '<ul><li>a</li></ul><ol><li>b</li></ol>')
  assert.equal(md('* item with *em*'), '<ul><li>item with <em>em</em></li></ul>')
})

test('code: fenced blocks keep every character, inline spans keep theirs, and a fence left open runs to the end', () => {
  assert.equal(
    md('```sh\ndocker compose run --rm web <cmd> && echo "*ok*"\n\n  indented\n```\nafter'),
    '<pre><code>docker compose run --rm web &lt;cmd&gt; &amp;&amp; echo &quot;*ok*&quot;\n\n  indented</code></pre><p>after</p>',
  )
  assert.equal(md('~~~\na\n~~~~'), '<pre><code>a</code></pre>')
  assert.equal(
    md('```\nnever closed\n# not a heading\n| a | b |'),
    '<pre><code>never closed\n# not a heading\n| a | b |</code></pre>',
  )
  assert.equal(
    md('run `a **b** [c](https://x.io)` then ``a ` b``'),
    '<p>run <code>a **b** [c](https://x.io)</code> then <code>a ` b</code></p>',
  )
  assert.equal(md('```inline```, `unclosed'), '<p><code>inline</code>, `unclosed</p>')
})

test('emphasis pairs only what closes and always nests', () => {
  assert.equal(
    md('**bold**, *em* and ***both***'),
    '<p><strong>bold</strong>, <em>em</em> and ***both***</p>',
  )
  assert.equal(md('2 * 3 * 4 and a*b'), '<p>2 * 3 * 4 and a*b</p>')
  assert.equal(md('**a *b** c*'), '<p><strong>a *b</strong> c*</p>')
  assert.equal(md('*a **b** c*'), '<p><em>a <strong>b</strong> c</em></p>')
  assert.equal(md('**no\nclose**'), '<p>**no<br>close**</p>')
})

test('headings render small, quotes nest, a rule draws a line, and single line breaks are kept', () => {
  assert.equal(md('# Big\n### Small #\nbody'), '<h4>Big</h4><h5>Small</h5><p>body</p>')
  assert.equal(md('#hashtag and C#'), '<p>#hashtag and C#</p>')
  assert.equal(
    md('> quoted *x*\n> > inner\n\nafter'),
    '<blockquote><p>quoted <em>x</em></p><blockquote><p>inner</p></blockquote></blockquote><p>after</p>',
  )
  assert.equal(md('a\n\n---\n\nb\nc'), '<p>a</p><hr><p>b<br>c</p>')
})

test('links: http(s) only, by their text; bare URLs and <URL> link too, without the sentence punctuation', () => {
  assert.equal(
    md('[the PR](https://bitbucket.org/x/y/pull-requests/12?a=1&b=2)'),
    '<p><a href="https://bitbucket.org/x/y/pull-requests/12?a=1&amp;b=2" title="https://bitbucket.org/x/y/pull-requests/12?a=1&amp;b=2">the PR</a></p>',
  )
  assert.equal(
    md('see https://example.com/a_(b). And (https://example.com/c), done'),
    '<p>see <a href="https://example.com/a_(b)" title="https://example.com/a_(b)">https://example.com/a_(b)</a>. And (<a href="https://example.com/c" title="https://example.com/c">https://example.com/c</a>), done</p>',
  )
  assert.equal(
    md('<http://localhost:8002/v1>'),
    '<p><a href="http://localhost:8002/v1" title="http://localhost:8002/v1">http://localhost:8002/v1</a></p>',
  )
  assert.equal(
    md('[**bold** `code`](https://a.io)'),
    '<p><a href="https://a.io" title="https://a.io"><strong>bold</strong> <code>code</code></a></p>',
  )
  assert.equal(
    md('http:// alone, ftp://x.io and mailto:a@b.io'),
    '<p>http:// alone, ftp://x.io and mailto:a@b.io</p>',
  )
  assert.equal(
    md('https://a.io/?q=1&'),
    '<p><a href="https://a.io/?q=1" title="https://a.io/?q=1">https://a.io/?q=1</a>&amp;</p>',
  )
})

test('hostile notes: HTML, script and handler attributes come out as text', () => {
  const cases: [string, string][] = [
    ['<script>alert(1)</script>', '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>'],
    ['<img src=x onerror=alert(1)>', '<p>&lt;img src=x onerror=alert(1)&gt;</p>'],
    [
      '<a href="javascript:alert(1)">x</a>',
      '<p>&lt;a href=&quot;javascript:alert(1)&quot;&gt;x&lt;/a&gt;</p>',
    ],
    [
      '<div style="position:fixed">x</div>',
      '<p>&lt;div style=&quot;position:fixed&quot;&gt;x&lt;/div&gt;</p>',
    ],
    [
      '&lt;b&gt; &amp; &#x3C;script&#x3E;',
      '<p>&amp;lt;b&amp;gt; &amp;amp; &amp;#x3C;script&amp;#x3E;</p>',
    ],
    [
      '![img](https://x.io/a.png)',
      '<p>!<a href="https://x.io/a.png" title="https://x.io/a.png">img</a></p>',
    ],
    [
      '```\n</code></pre><script>x</script>\n```',
      '<pre><code>&lt;/code&gt;&lt;/pre&gt;&lt;script&gt;x&lt;/script&gt;</code></pre>',
    ],
    ['`<b onclick=x>`', '<p><code>&lt;b onclick=x&gt;</code></p>'],
    [
      '| <b> | x |\n|---|---|\n| <i onmouseover=1> | y |',
      '<div class="md-table"><table><thead><tr><th>&lt;b&gt;</th><th>x</th></tr></thead><tbody><tr><td>&lt;i onmouseover=1&gt;</td><td>y</td></tr></tbody></table></div>',
    ],
  ]
  for (const [input, want] of cases) assert.equal(md(input), want, input)
})

test('hostile links: javascript:, data: and vbscript: stay text, and a URL cannot break out of its attribute', () => {
  for (const href of [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html;base64,PHNjcmlwdD4=',
    'vbscript:x',
    ' javascript:alert(1)',
    '//evil.io/x',
    '/relative',
  ]) {
    const html = md(`[click](${href}) and <${href}>`)
    assert.equal(html.includes('<a'), false, href)
  }
  const html = md(
    '[x](https://a.io/"onmouseover="alert(1)) https://b.io/"><script>alert(1)</script> <https://c.io/" onclick="x>',
  )
  assert.equal(/<a [^>]*on[a-z]+=/i.test(html), false)
  assert.equal(html.includes('<script'), false)
  assert.equal(externalUrl('javascript:alert(1)'), null)
  assert.equal(externalUrl('data:text/html,x'), null)
  assert.equal(externalUrl('not a url'), null)
  assert.equal(externalUrl('https://a.io/x?y=1&z=2'), 'https://a.io/x?y=1&z=2')
  assert.equal(externalUrl('HTTP://A.IO'), 'http://a.io/')
})

test('a NUL in a note cannot reach the inline pass placeholders', () => {
  assert.equal(md('a \u00000\u0000 `x` b'), '<p>a �0� <code>x</code> b</p>')
})

/** The best of three runs, so a slow first run (the JIT) does not decide. */
const timed = (text: string): { ms: number; html: string } => {
  let ms = Infinity
  let html = ''
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now()
    html = md(text)
    ms = Math.min(ms, performance.now() - t0)
  }
  return { ms, html }
}
const isPlain = (html: string) =>
  html.startsWith('<p class="md-hint">') || html.includes('<p class="md-plain">')

test('a note or check over 20,000 characters shows as plain text, line breaks kept, with a quiet hint', () => {
  const text = `**not bold**\n| a | b |\n|---|---|\n<b>x</b>\n${'y'.repeat(MD_MAX_CHARS)}`
  const html = md(text)
  assert.ok(
    html.startsWith(
      '<p class="md-hint">Shown as plain text: longer than 20,000 characters</p><p class="md-plain">**not bold**\n| a | b |\n|---|---|\n&lt;b&gt;x&lt;/b&gt;\n',
    ),
  )
  assert.equal(md('*a*'.padEnd(MD_MAX_CHARS, ' ')).includes('md-plain'), false)
})

test('a table past 30 columns or 5,000 cells shows as plain text; one within both renders', () => {
  const cols = (n: number) => `|${' a |'.repeat(n)}\n|${'---|'.repeat(n)}\n|${' b |'.repeat(n)}`
  assert.ok(md(cols(30)).includes('<table>'))
  assert.equal(md(cols(31)), `<p class="md-plain">${cols(31)}</p>`)
  const rows = (r: number) => `| n | x |\n|---|---|\n${'|1|2|\n'.repeat(r)}`
  assert.equal(md(rows(2499)).match(/<tr>/g)?.length, 2500)
  assert.ok(md(rows(2500)).startsWith('<p class="md-plain">| n | x |'))
})

test("the security review's inputs render in under 50 ms or fall back to plain text", () => {
  const widePipes = (n: number) => `${'|a'.repeat(n)}\n${'|-'.repeat(n)}\n${'|\n'.repeat(n)}`
  const review = [
    widePipes(666),
    widePipes(5000),
    `http://x${').'.repeat(15_000)}`,
    `http://x/${'.'.repeat(120_000)}a`,
    `a|b\n|-${' '.repeat(120_000)}x`,
    `${'`'.repeat(120_000)}a\``,
  ]
  // The same shapes just under the cap, so they run through the parser itself.
  const room = MD_MAX_CHARS - 20
  const underCap = [
    `http://x${').'.repeat(room / 2)}`,
    `http://x/${'.'.repeat(room)}a`,
    `a|b\n|-${' '.repeat(room)}x`,
    `${'`'.repeat(room)}a\``,
    `${'- '.repeat(room / 2)}${' '.repeat(10)}x`,
    `|${' '.repeat(room)}x`,
    `# a${' '.repeat(room)}b`,
    `${'**a '.repeat(room / 4)}`,
    `${'[a'.repeat(room / 2)}`,
    `${'<https://'.repeat(room / 9)}`,
    `${'&gt; '.repeat(room / 5)}deep`,
  ]
  for (const text of [...review, ...underCap]) {
    const { ms, html } = timed(text)
    assert.ok(
      ms < 50 || isPlain(html),
      `${ms.toFixed(1)} ms for ${JSON.stringify(text.slice(0, 24))}`,
    )
  }
  for (const text of review) assert.ok(isPlain(timed(text).html), JSON.stringify(text.slice(0, 24)))
  for (const text of underCap) {
    const { ms, html } = timed(text)
    assert.equal(html.startsWith('<p class="md-hint">'), false)
    assert.ok(ms < 50, `${ms.toFixed(1)} ms under the cap for ${JSON.stringify(text.slice(0, 24))}`)
  }
  assert.ok(md(`see http://x/a${').'.repeat(50)}`).includes('<a href="http://x/a"'))
})

test('a 2,000-row table and very long lines stay fast', () => {
  const rows = (r: number) =>
    `| n | text |\n|---|---|\n${Array.from({ length: r }, (_, i) => `|${i}|w|`).join('\n')}`
  for (const text of [
    rows(2000),
    'x'.repeat(200_000),
    `https://x.io/${'a'.repeat(100_000)}`,
    `|${'-|'.repeat(20_000)}\n|${'a|'.repeat(20_000)}`,
  ]) {
    const { ms } = timed(text)
    assert.ok(ms < 50, `${ms.toFixed(1)} ms for ${JSON.stringify(text.slice(0, 24))}`)
  }
  assert.equal(md(rows(2000)).match(/<tr>/g)?.length, 2001)
})

test('any mix of Markdown and HTML pieces stays within the allowed elements and attributes', () => {
  const pieces = [
    '**',
    '*',
    '`',
    '```',
    '~~~',
    '\n',
    '\n\n',
    '| ',
    ' |',
    '|---|',
    ':-:',
    '- ',
    '1. ',
    '  - ',
    '# ',
    '> ',
    '&gt; ',
    '[',
    ']',
    '(',
    ')',
    'https://a.io/x',
    'javascript:alert(1)',
    'data:x',
    '<',
    '>',
    '"',
    "'",
    '&',
    '&amp;',
    '<script>',
    '<img src=x onerror=alert(1)>',
    ' onclick=',
    'word',
    ' ',
    '\\|',
    '\u0000',
    '<https://b.io>',
    '[l](https://c.io)',
    '---',
  ]
  let seed = 7
  const rand = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed % n
  }
  for (let run = 0; run < 1500; run++) {
    let text = ''
    for (let k = rand(60); k >= 0; k--) text += pieces[rand(pieces.length)]
    md(text)
  }
})

test('the cache renders a key once while its text holds, again when the text changes, and drops the oldest past its limit', () => {
  let renders = 0
  const cache = createMarkdownCache(2, (text) => {
    renders++
    return markdownHtml(text)
  })
  assert.equal(cache.html('b\nweb-1\n0', '*a*'), '<p><em>a</em></p>')
  assert.equal(cache.html('b\nweb-1\n0', '*a*'), '<p><em>a</em></p>')
  assert.equal(renders, 1)
  assert.equal(cache.html('b\nweb-1\n0', '*b*'), '<p><em>b</em></p>')
  assert.equal(renders, 2)
  cache.html('b\nweb-1\n1', 'x')
  cache.html('b\nweb-1\n0', '*b*')
  cache.html('b\nweb-1\n2', 'y')
  assert.equal(cache.size, 2)
  assert.equal(renders, 4)
  // Key 0 was used last, so key 1 went; key 0 is still a hit.
  cache.html('b\nweb-1\n0', '*b*')
  assert.equal(renders, 4)
  cache.html('b\nweb-1\n1', 'x')
  assert.equal(renders, 5)
})
