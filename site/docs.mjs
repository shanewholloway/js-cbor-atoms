// The pages of docs/*.md, for build.mjs. Their examples are for lib/docs.js to run, by the rules of test/doctest.js.
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { Marked } from 'marked'
import { blocks_of } from '../test/doctest.js'

const DOCS = resolve(import.meta.dirname, '../docs')

/** Pages whose examples don't run here, and what to say there. */
const STATIC = {
  'elements.md': 'The examples on this page are only to read. For ones to edit and run, see <a href="../components.html">Web Components</a>.',
}
/** What this site has in place of a file of the repository. */
const HERE = { '../examples/cbor_scan.html': '../scan.html' }

export const esc = s => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)
/** The text of some HTML. */
export const text_of = html => html.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n)).replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()

/** The anchor that GitHub gives a heading; `used` has those before it on the page. */
function anchor(text, used) {
  let id = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replaceAll(' ', '-'), n = used.get(id) ?? 0
  used.set(id, n + 1)
  return n ? `${id}-${n}` : id
}

/** The same link from a page of the site: to another page of it, or else to GitHub. */
function link(href, repo) {
  if (/^(#|[a-z]+:)/i.test(href)) return href
  let [path, id] = href.split('#'), hash = id ? `#${id}` : ''
  if (HERE[path]) return HERE[path] + hash
  let [, name] = /^\.\/(\w+)\.md$/.exec(path) ?? []
  if (name) return ('README' === name ? './' : `./${name}.html`) + hash
  if (path.startsWith('../')) return `${repo}/blob/main/${path.slice(3)}${hash}`
  throw new Error(`docs/ has a link that the site can't follow: ${href}`)
}

const code_block = (code, lang) => `<pre><code${/^(js|html)$/.test(lang) ? ` data-lang="${lang}"` : ''}>${esc(code)}</code></pre>\n`

/** An example: its code, and beside that the results from its comments, which lib/docs.js checks. */
function example({ code, shown, results }, n) {
  let lines = shown.trimEnd().split('\n')
  let items = results.map(({ at, text }, i) => `<li style="--at:${at};--to:${results[i + 1]?.at ?? 'auto'}"><span class="n">${at}</span><div><i></i>${esc(text)}</div></li>`)
  return `<div class="example" data-code="${esc(code)}">
<div class="bar"><span class="state"><i></i> <span>Not run yet</span></span><span class="no-editor"></span><button type="button" aria-label="Reset example ${n}" disabled>Reset</button><button type="button" aria-label="Run example ${n}" disabled>Run</button></div>
<div class="sides"><div class="source"><pre class="lines" aria-hidden="true">${lines.map((_, i) => i + 1).join('\n')}</pre>${code_block(lines.join('\n'), 'js')}</div><ol class="results" aria-label="Results of example ${n}">${items.join('')}</ol></div>
</div>\n`
}

/** One page, as what goes in `<main>`. */
function page_of(file, repo) {
  let md = readFileSync(resolve(DOCS, file), 'utf8'), blocks = blocks_of(md), used = new Map(), count = 0
  let marked = new Marked({ renderer: {
    heading({ tokens, depth }) {
      let html = this.parser.parseInline(tokens)
      return `<h${depth} id="${esc(anchor(text_of(html), used))}">${html}</h${depth}>\n`
    },
    link({ href, tokens }) { return `<a href="${esc(link(href, repo))}">${this.parser.parseInline(tokens)}</a>` },
    table(token) { return `<div class="table">${marked.Renderer.prototype.table.call(this, token)}</div>` },
    code({ text, lang = '' }) {
      if (!/^js\b/.test(lang)) return code_block(text, lang)
      let block = blocks.shift()
      if (`${text}\n` !== block?.code) throw new Error(`docs/${file}: marked and doctest.js differ about a block: ${text}`)
      if (block.is_static || STATIC[file]) return code_block(text, 'js')
      return example(block, ++count)
    },
  } })
  let html = marked.parse(md), [, title, rest] = /^<h1[^>]*>([^]*?)<\/h1>([^]*)$/.exec(html) ?? []
  if (!title) throw new Error(`docs/${file} does not start with its title`)
  if (blocks.length) throw new Error(`docs/${file}: marked found ${blocks.length} blocks less than doctest.js`)
  let [, first = ''] = /<p>([^]*?)<\/p>/.exec(rest) ?? []
  return { file, title: text_of(title), description: text_of(first), count, name: 'README.md' === file ? 'index' : file.slice(0, -3), html, rest }
}

/**
 * All pages of docs/, in the order in which its README.md links to them.
 * @param {string} repo   the URL of the repository
 * @returns {{path: string, title: string, description: string, body: string}[]}   `body` has `{{contents}}` for the links to its headings
 */
export function docs_pages(repo) {
  let pages = readdirSync(DOCS).filter(file => file.endsWith('.md')).map(file => page_of(file, repo))
  let { rest: overview } = pages.find(z => 'index' === z.name), guides = overview.slice(overview.indexOf('<h2 id="guides"'))
  const order = z => 'index' === z.name ? -1 : guides.indexOf(`href="./${z.name}.html"`) >>> 0 // without a link, last
  pages.sort((a, b) => order(a) - order(b))

  return pages.map(({ file, name, title, description, count, html, rest }) => {
    let links = pages.map(z => `<a href="./${'index' === z.name ? '' : `${z.name}.html`}"${z.name === name ? ' aria-current="page"' : ''}>${'index' === z.name ? 'Overview' : esc(z.title)}</a>`)
    let heading = html.slice(0, html.length - rest.length)
    return { path: `docs/${name}.html`, title, description, body: `<link rel="stylesheet" href="../lib/docs.css">
<nav class="guides" aria-label="Docs">${links.join('\n')}</nav>
${heading}
${/<h[23] /.test(rest) ? '{{contents}}' : ''}
${STATIC[file] ? `<p class="note">${STATIC[file]}</p>` : ''}
${count ? `<div class="checks"><p class="counts" id="counts">Not run yet</p><div class="cells" id="cells" aria-hidden="true"></div>
<p id="about">The examples on this page run in your browser once it has loaded, and their results are compared with those written here.</p><p class="announced" id="announced" role="status"></p></div>` : ''}
${rest}
<script type="module" src="../lib/docs.js"></script>` }
  })
}
