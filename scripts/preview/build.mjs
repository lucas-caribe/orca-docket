// Writes the preview pages and a manifest (`name width height file-url` per line) into a folder.
// Usage: node --experimental-strip-types --no-warnings --import ./register.mjs build.mjs <out-dir> [name-filter]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { renderPages } from './pages.ts'

const [out, filter = ''] = process.argv.slice(2)
const css = pathToFileURL(fileURLToPath(new URL('../../ui/app.css', import.meta.url))).href
const pages = renderPages(css).filter((p) => p.name.includes(filter))
mkdirSync(out, { recursive: true })
for (const p of pages) writeFileSync(join(out, `${p.name}.html`), p.html)
writeFileSync(
  join(out, 'pages.txt'),
  pages
    .map(
      (p) =>
        `${p.name} ${p.width} ${p.height} ${pathToFileURL(resolve(out, `${p.name}.html`)).href}\n`,
    )
    .join(''),
)
console.log(`${pages.length} pages in ${out}`)
