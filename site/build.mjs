// Builds the site in _site/: `mise run site`, or `mise run site --deploy` for GitHub Pages.
//
// src/, examples/, test/ and site/lib/ keep their places in it. Locally they are links, so that an edit
// shows after a refresh; --deploy makes copies. Pages are site/*.html and docs/*.md, each filled into layout/page.html.
// `site/scan.html` becomes `scan/index.html`, so that its URL is `scan/`.
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import { hostname, userInfo } from 'node:os'
import { dirname, relative, resolve } from 'node:path'
import encode from '../src/encoder.js'
import { docs_pages, esc, text_of } from './docs.mjs'
import { vendor } from './vendor.mjs'
import { sizes_of } from './size.mjs'

const SITE = import.meta.dirname, ROOT = resolve(SITE, '..')
export const OUT = resolve(ROOT, '_site')
const REPO = 'https://github.com/shanewholloway/js-cbor-atoms'

const read = (...path) => fs.readFileSync(resolve(...path), 'utf8')
/** A copy of a RESULTS.html, which is put into layout/benchmarks.html. The other pages are as they are in site/. */
const RESULTS = 'benchmarks.html'
const pages = () => [...fs.readdirSync(SITE).filter(name => name.endsWith('.html') && RESULTS !== name), RESULTS]
const source_of = page => RESULTS === page ? `layout/${page}` : page

//////////////////////////////////////////////////////
// Files

/**
 * For a copy: the files that git tracks in the folder `from`, so that nothing private or unfinished gets in, and the
 * vectors of COSE. Those of Appendix A aren't redistributed here: the page of the tests gets them from their own
 * repository. The pages there need node_modules/, or what is left out; tests.html and scan.html replace them. But those in
 * examples/elements/ are for components.html, and need only src/.
 */
function files_of(from) {
  let files = execFileSync('git', ['ls-files', '-z', '--', from], {cwd: ROOT, encoding: 'utf8'}).split('\0').filter(Boolean)
  if (!files.length) throw new Error(`git tracks nothing in ${from}/`)
  if ('test' === from) files.push('test/vectors/cose_examples.json', 'test/vectors/cose_encrypt0_examples.json')
  return files.filter(file => 'site/lib' === from || file.startsWith('examples/elements/') || !file.endsWith('.html'))
}

function place(out, deploy) {
  fs.mkdirSync(out, {recursive: true})
  for (let [name, from] of Object.entries({src: 'src', examples: 'examples', test: 'test', lib: 'site/lib'})) {
    let to = resolve(out, name)
    fs.rmSync(to, {recursive: true, force: true}) // removes a link, not what it points to
    if (!deploy && 'examples' === name) { // a page is in that folder too, and must not get into the sources
      fs.mkdirSync(to)
      for (let file of fs.readdirSync(resolve(ROOT, from))) fs.symlinkSync(relative(to, resolve(ROOT, from, file)), resolve(to, file))
    } else if (!deploy) fs.symlinkSync(relative(out, resolve(ROOT, from)), to)
    else for (let file of files_of(from)) {
      let copy = resolve(to, relative(from, file))
      fs.mkdirSync(dirname(copy), {recursive: true})
      fs.copyFileSync(resolve(ROOT, file), copy)
    }
  }
}

//////////////////////////////////////////////////////
// Parts of pages

/** A text as CBOR, in hex, its header apart. Only a decoration, so not for screen readers. */
function as_cbor(text) {
  let bytes = encode(text).toHex().match(/../g), n = Buffer.byteLength(text), at = bytes.length - n
  return `<span class="cbor" aria-hidden="true" title="${esc(`text(${n}) ${JSON.stringify(text)}`)}"><b>${bytes.slice(0, at).join(' ')}</b> ${bytes.slice(at).join(' ')}</span>`
}

/** Gives each h1 and h2 the CBOR of its text, and an id to link to; each h3 only the id, and only where there are links to them. */
const with_headers = html => html.replace(html.includes(CONTENTS) ? /<h([123])([^>]*)>([^]*?)<\/h\1>/g : /<h([12])([^>]*)>([^]*?)<\/h\1>/g, (_, n, attrs, inner) => {
  let text = text_of(inner)
  let id = / id=/.test(attrs) ? '' : ` id="${text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}"`
  return `<h${n}${attrs}${id}>${'3' === n ? '' : as_cbor(text)}${inner}</h${n}>`
})

const CONTENTS = '{{contents}}'
/** In place of that, links to each h2, and below it to each h3 that follows, once they have their ids. With a style and a script of its own,
 * which are in `root`. */
const with_contents = (html, root = './') => html.replace(CONTENTS, () => {
  let list = '', is_inner = false
  for (let [, n, id, inner] of html.matchAll(/<h([23])[^>]*? id="([^"]*)"[^>]*>([^]*?)<\/h\1>/g)) {
    if (is_inner !== ('3' === n)) list += (is_inner = !is_inner) ? '<ul>' : '</ul>'
    list += `<li><a href="#${id}">${inner.replace(/<span class="cbor"[^]*?<\/span>|<[^>]*>/g, '')}</a>\n`
  }
  return `<link rel="stylesheet" href="${root}lib/contents.css">
<nav class="contents" aria-label="On this page"><details><summary>On this page<span></span></summary><ul>
${list}${is_inner ? '</ul>' : ''}</ul></details></nav>
<script type="module" src="${root}lib/contents.js"></script>`
})

const NAV = [['index', 'Home'], ['examples', 'Examples'], ['components', 'Components'], ['scan', 'Scan'], ['tests', 'Tests'], ['benchmarks', 'Benchmarks'], ['setup', 'Setup'], ['docs/', 'Docs']]
const nav = page => NAV.map(([name, title]) =>
  `<a href="./${'index' === name ? '' : name.endsWith('/') ? name : `${name}/`}"${name === page ? ' aria-current="page"' : ''}>${title}</a>`).join('\n')

/** What a bundler keeps of some programs. */
const PROGRAMS = [
  ['One known shape', '<code>{x: 1, y: 2}</code>, by four atoms', `import { encode_with, wh_map, w_int, w_text } from 'cbor-atoms/encoder_core.js'
    const w_point = (c, {x, y}) => { wh_map(c, 2); w_text(c, 'x'); w_int(c, x); w_text(c, 'y'); w_int(c, y) }
    export const point = v => encode_with(w_point, v)`],
  ['Any plain value', '<code>encode</code> of encoder_core.js', `export { encode } from 'cbor-atoms/encoder_core.js'`],
  ['Dates, sets and typed arrays too', '<code>encode</code>', `export { encode } from 'cbor-atoms'`],
  ['Both ways', '<code>encode</code> and <code>decode</code>', `export { encode, decode } from 'cbor-atoms'`],
]
async function sizes() {
  let rows = []
  for (let [title, what, code] of PROGRAMS) rows.push({title, what, ...await sizes_of(code, resolve(ROOT, 'src'))})
  let max = Math.max(...rows.map(({minified}) => minified)), count = n => `<b>${n.toLocaleString('en')}b</b>`
  return `<table class="sizes">${rows.map(({title, what, minified, brotli}) => `<tr><th scope="row">${title}<small>${what}</small></th>
<td><i style="--x:${(minified / max).toFixed(4)}"></i></td><td><div class="bytes">${count(minified)} <span>minified</span> ${count(brotli)} <span>brotli</span></div></td></tr>`).join('\n')}</table>`
}

/** Of the example in components.html that has the least code. */
async function core_size() {
  let {minified, brotli} = await sizes_of(`export { HexCore } from 'cbor-atoms/elements/hex_core.js'
    export { DiagCore } from 'cbor-atoms/elements/diag_core.js'`, resolve(ROOT, 'src'))
  return `${(minified / 1000).toFixed(1)} kB minified, and ${(brotli / 1000).toFixed(1)} kB after brotli`
}

//////////////////////////////////////////////////////
// Benchmarks

/**
 * The report in benchmarks.html, which is a RESULTS.html of benchmarks/, as it is. It goes in a shadow root, so that its
 * styles and ours stay apart; its script finds it there.
 */
function benchmarks() {
  if (!fs.existsSync(resolve(SITE, RESULTS))) return `<p class="note">No results are checked in yet. Until then, <code>mise run bench</code> makes them on your machine.</p>`
  let doc = read(SITE, RESULTS)

  // in all of the file, as that is public too
  let leak = /\/(home|Users|root)\/[^\s<&"]*|[A-Z]:\\Users[^\s<&"]*|file:\/\/[^\s<&"]*/.exec(doc)?.[0] ?? own_name(doc)
  if (leak) throw new Error(`site/${RESULTS} has ${JSON.stringify(leak)}, which should not be public`)

  let [, style, body, script] = /<style>([^]*?)<\/style>\s*<main>([^]*)<\/main>[^]*(<script>[^]*<\/script>)/.exec(doc) ?? []
  if (!style?.includes(':root { color-scheme: light dark;') || !style.includes('\nbody {'))
    throw new Error(`site/${RESULTS} is not a RESULTS.html that fits: see benchmarks() in site/build.mjs`)
  // the page has its own switch for light and dark, its own title, and its own width
  style = style.replace(':root { color-scheme: light dark;', ':host {').replace('\nbody {', '\n.body {')
  return `<div class="report"><template shadowrootmode="open"><style>${style}
h1 { display: none } h2, h3 { font-family: var(--wa-font-family-code); font-stretch: 85% } .body { font: inherit; background: none; max-width: none; padding: 0 }</style><div class="body">${body}</div></template></div>
${script}`
}

/** The name of this machine or its user, if `doc` has it as a word; but not one that many have, as in CI. */
const own_name = doc => [hostname(), hostname().split('.')[0], userInfo().username]
  .find(name => name.length > 2 && !/^(root|runner|user|node|localhost)$/.test(name) && new RegExp(`(?<![\\w-])${RegExp.escape(name)}(?![\\w-])`, 'i').test(doc))

/** One section of benchmarks/README.md, as HTML. */
function readme(title) {
  let text = read(ROOT, 'benchmarks/README.md').split(/^(?=## )/m).find(s => s.startsWith(`## ${title}\n`))
  if (!text) throw new Error(`benchmarks/README.md has no section "${title}"`)
  return Bun.markdown.html(text.slice(text.indexOf('\n')))
    .replace(/href="\.\/([^"]*)"/g, `href="${REPO}/blob/main/benchmarks/$1"`)
}

//////////////////////////////////////////////////////
// Pages

const PARTS = {
  version: () => JSON.parse(read(ROOT, 'package.json')).version,
  homepage: () => JSON.parse(read(ROOT, 'package.json')).homepage, // for what must be a whole URL
  repo: () => REPO,
  sizes, benchmarks,
  'core-size': core_size,
  contents: () => CONTENTS, // last, from the headings
  'reading-benchmarks': () => readme('Reading the results'),
  'unfair-benchmarks': () => readme('What is not fair'),
}
async function fill(html, parts) {
  let done = {}
  for (let [, name] of html.matchAll(/\{\{([\w-]+)\}\}/g)) {
    if (!parts[name]) throw new Error(`nothing to fill in for {{${name}}}`)
    done[name] ??= await parts[name]()
  }
  return html.replace(/\{\{([\w-]+)\}\}/g, (_, name) => done[name])
}

async function write_pages(out) {
  let layout = read(SITE, 'layout/page.html')
  const below = html => html.replaceAll('"./', '"../') // for a page in a folder
  for (let file of pages()) {
    let page = file.slice(0, -5), html = read(SITE, source_of(file))
    const take = (re, other) => {
      let found = re.exec(html)
      if (!found) return other
      html = html.replace(found[0], '')
      return found[1]
    }
    let title = take(/<title>([^<]*)<\/title>\s*/, `${NAV.find(([name]) => name === page)?.[1] ?? page} · cbor-atoms`)
    let description = take(/<meta name="description" content="([^"]*)">\s*/, 'CBOR for JavaScript, in small pieces: a bundler keeps only the ones you use.')
    let is_home = 'index' === page, place = is_home ? out : resolve(out, page), at = is_home ? html => html : below
    let body = with_contents(with_headers(await fill(html, PARTS)), is_home ? './' : '../')
    fs.mkdirSync(place, {recursive: true})
    fs.writeFileSync(resolve(place, 'index.html'), await fill(at(layout), {...PARTS,
      title: () => title, description: () => description, page: () => page, nav: () => at(nav(page)), body: () => body}))
  }

  fs.rmSync(resolve(out, 'docs'), {recursive: true, force: true}) // a page that is gone, too
  fs.mkdirSync(resolve(out, 'docs'))
  for (let {path, title, description, body} of docs_pages(REPO)) fs.writeFileSync(resolve(out, path), await fill(below(layout), {...PARTS,
    title: () => `${esc(title)} · cbor-atoms`, description: () => esc(description), page: () => 'docs', nav: () => below(nav('docs/')),
    body: () => with_contents(with_headers(body), '../')}))
}

/** The tags of Web Awesome in the pages, and in the modules of lib/, so that vendor/ has just those. */
const used_components = () => [...new Set([...pages().map(source_of), 'layout/page.html', ...fs.globSync('lib/**/*.{js,html}', {cwd: SITE})]
  .flatMap(file => [...read(SITE, file).matchAll(/<wa-([a-z-]+)/g)].map(found => found[1])))].sort()

/** Builds in `out`; with `deploy`, that has nothing but copies, and what was there before is removed. */
export async function build({deploy=false, out=OUT} = {}) {
  if (deploy) fs.rmSync(out, {recursive: true, force: true})
  place(out, deploy)
  await vendor(resolve(out, 'vendor'), used_components())
  await write_pages(out)
}

/** Builds again after each change in site/, docs/ or src/. An error is shown, and the pages stay as they were. */
export function watch() {
  let timer, last = Promise.resolve()
  const again = () => {
    clearTimeout(timer)
    timer = setTimeout(() => last = last.then(() => build()).then(() => console.log('built'), err => console.error(err.message)), 100)
  }
  for (let dir of [SITE, resolve(ROOT, 'docs'), resolve(ROOT, 'src')])
    fs.watch(dir, {recursive: true}, (_, name) => { if (!/node_modules/.test(name ?? '')) again() })
}

if (import.meta.main) {
  let deploy = process.argv.includes('--deploy'), t = performance.now()
  await build({deploy})
  console.log(`wrote _site/, ${deploy ? 'for deployment' : 'with links to the sources'}, in ${Math.round(performance.now() - t)} ms`)
}
