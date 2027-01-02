// Opens every page of the site in headless Chrome, as deployed: `mise run site:check`. Fails for errors in the
// console, what can't be loaded, requests to other hosts, links to nowhere, pages too wide for a phone, colors that are
// hard to read, and examples that don't run, or don't change when edited. In the pages of docs/, it runs every example.
//
//     mise run site:check            # builds it first, in a temporary folder
//     mise run site:check _site      # checks what is there; also takes --shots=folder, for pictures of each page
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { relative, resolve } from 'node:path'
import { chrome, sleep } from './chrome.mjs'
import { caddy } from './serve.mjs'
import { size_of } from './size.mjs'
import { js_literal } from './lib/js_literal.js'
import { blocks_of } from '../test/doctest.js'

const CDN = 'https://esm.sh/' // of CodeMirror
const VECTORS = 'https://raw.githubusercontent.com/cbor/test-vectors/master/appendix_a.json'
const HOMEPAGE = JSON.parse(fs.readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8')).homepage
const args = process.argv.slice(2), shots = args.find(s => s.startsWith('--shots='))?.slice(8), given = args.find(s => !s.startsWith('--'))

let problems = []
const problem = (where, what) => { problems.push(`${where}: ${what}`); console.log(`✗ ${where}: ${what}`) }

//////////////////////////////////////////////////////
// Without a browser

/** The parser of the home page takes text from anyone, so it may only ever make values. */
function check_js_literal() {
  let v = js_literal(`{a: [1, -2.5, 0x1F, 18446744073709551616n], 'b c': "\\u0041\\n", d: new Date(0), s: new Set([1]), u: Uint8Array.of(1, 2), n: null, /* c */ }`)
  assert.deepEqual(v, {a: [1, -2.5, 31, 2n ** 64n], 'b c': 'A\n', d: new Date(0), s: new Set([1]), u: Uint8Array.of(1, 2), n: null})
  let own = js_literal('{"__proto__": {x: 1}}')
  assert.equal(Object.getPrototypeOf(own), Object.prototype)
  for (let bad of ['alert(1)', '{a: alert(1)}', '`${1}`', '{}.constructor', '[].at', 'constructor', 'new Function("x")', 'new constructor(1)', '1 2', '[1,,2]', '{a', '', '() => 1'])
    assert.throws(() => js_literal(bad), SyntaxError, bad)
}

function check_files(dir) {
  let root = resolve(import.meta.dirname, '..')
  let tracked = new Set(execFileSync('git', ['ls-files', '-z'], {cwd: root, encoding: 'utf8'}).split('\0'))
  for (let file of fs.readdirSync(dir, {recursive: true, withFileTypes: true})) {
    let path = resolve(file.parentPath, file.name)
    if (file.isSymbolicLink()) return problem(path, 'is a link: build with --deploy')
    if ('appendix_a.json' === file.name) problem(path, 'must not be in the site: it is for its own repository to give out')
    let name = relative(dir, path)
    if (file.isFile() && 'examples/index.html' !== name && /^(src|examples|test|lib)[\\/]/.test(name) && !/^test.vectors.cose_\w+\.json$/.test(name)) {
      if (!tracked.has(name.replace(/^lib/, 'site/lib'))) problem(name, 'is not a file that git tracks')
      if (/^(examples(?![\\/]elements[\\/])|test)[\\/].*\.html$/.test(name)) problem(name, 'is a page that only loads in the repository')
    }
  }
}

//////////////////////////////////////////////////////
// Pages

const free_port = () => new Promise(ok => {
  let server = createServer().listen(0, '127.0.0.1', () => { let {port} = server.address(); server.close(() => ok(String(port))) })
})

/** A tab that reports what goes wrong in it. */
async function watched(browser, base, where) {
  let tab = await browser.tab(), state = {busy: new Set, last: Date.now(), urls: new Map, offline: false, expected: false}
  tab.on('Network.requestWillBeSent', ({requestId, request: {url}}) => {
    if (!url.endsWith('/lib/runner.js')) state.busy.add(requestId) // a worker: the tab is not told of its end
    state.urls.set(requestId, url)
    state.last = Date.now()
    if (/^https?:/.test(url) && !url.startsWith(base) && url !== VECTORS && !url.startsWith(CDN)) problem(where(), `asks another host for ${url}`)
  })
  const ended = ({requestId}) => { state.busy.delete(requestId); state.last = Date.now() }
  tab.on('Network.loadingFinished', ended)
  tab.on('Network.loadingFailed', ev => {
    ended(ev)
    if (!ev.canceled && !state.offline) problem(where(), `could not load ${state.urls.get(ev.requestId)}: ${ev.errorText}`)
  })
  tab.on('Network.responseReceived', ({response: {status, url}}) => { if (status >= 400) problem(where(), `${status} for ${url}`) })
  tab.on('Runtime.exceptionThrown', ({exceptionDetails: e}) => { if (!state.expected) problem(where(), e.exception?.description ?? e.text) })
  tab.on('Runtime.consoleAPICalled', ({type, args}) => {
    if (/^(error|warning|assert)$/.test(type) && !state.offline) problem(where(), `console: ${args.map(a => a.value ?? a.description).join(' ')}`)
  })
  tab.on('Log.entryAdded', ({entry: {level, text, url}}) => {
    if ('error' === level && !state.offline) problem(where(), `${text} ${url ?? ''}`)
  })
  for (let domain of ['Page', 'Network', 'Runtime', 'Log']) await tab.send(`${domain}.enable`)
  return {...tab, state,
    async open(url) {
      let loaded = new Promise(ok => tab.on('Page.loadEventFired', ok))
      await tab.send('Page.navigate', {url})
      await loaded
      for (let end = Date.now() + 15e3; state.busy.size || Date.now() - state.last < 300; await sleep(50))
        if (Date.now() > end) { problem(where(), `still loading ${state.urls.get([...state.busy][0])}`); state.busy.clear(); break }
    },
    async until(expression, seconds=60) {
      for (let end = Date.now() + seconds*1e3; !await tab.run(expression); await sleep(100))
        if (Date.now() > end) return problem(where(), `waited for ${expression}`)
    },
    async size(width, height) { await tab.send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: width < 600}) },
    async theme(value) { await tab.send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-color-scheme', value}]}); await sleep(200) },
    async shot(name) {
      if (!shots) return
      let {data} = await tab.send('Page.captureScreenshot', {captureBeyondViewport: false})
      fs.mkdirSync(shots, {recursive: true})
      fs.writeFileSync(resolve(shots, `${name}.png`), Buffer.from(data, 'base64'))
    },
  }
}

/** The width of the page on a phone `width` wide, which should be no more than that; and of the examples in it. */
async function check_width(tab, page, width, when) {
  await tab.size(width, 844)
  await sleep(200)
  let wide = await tab.run(`document.documentElement.scrollWidth`)
  if (wide > width) problem(page, `is ${wide} pixels wide on a phone of ${width}, ${when}`)
  for (let title of await tab.run(`[...document.querySelectorAll('iframe')].filter(el => el.contentDocument.documentElement.scrollWidth > el.clientWidth).map(el => el.title)`))
    problem(page, `has an example that is too wide for a phone of ${width}: ${title}`)
}

/**
 * The colors of data on all that may be behind them, as src/elements/ uses them: the contrast that WCAG AA asks of text.
 * Those of the page, or of the element that is `inside` its shadow root, which has them by names of its own.
 */
async function check_contrast(tab, page, theme, inside) {
  let low = await tab.run(`{
    let canvas = document.createElement('canvas').getContext('2d', {willReadFrequently: true}), probe = (${inside ?? 'document.body'}).appendChild(document.createElement('i'))
    const luminance = name => {
      probe.style.color = 'var(--${inside ? '_' : 'cbor-'}' + name + ')'
      canvas.fillStyle = getComputedStyle(probe).color
      canvas.fillRect(0, 0, 1, 1)
      let [r, g, b] = Array.from(canvas.getImageData(0, 0, 1, 1).data, v => (v /= 255) <= .04045 ? v/12.92 : ((v + .055)/1.055)**2.4)
      return .2126*r + .7152*g + .0722*b
    }
    let low = []
    for (let back of [${inside ? '' : `'bg', `}'panel', 'within', 'selected']) for (let front of ['fg', 'dim', 'number', 'text', 'bytes', 'container', 'simple', 'error']) {
      let [a, b] = [luminance(front), luminance(back)].sort((a, b) => b - a), contrast = (a + .05)/(b + .05)
      if (!(contrast >= 4.5)) low.push(front + ' on ' + back + ' ' + contrast.toFixed(2))
    }
    probe.remove()
    low
  }`)
  if (low.length) problem(page, `has too little contrast when ${theme}: ${low.join(', ')}`)
}

/** The same for what is drawn on the color of its kind: the headers of CBOR, in headings and in the live box. */
async function check_filled(tab, page, theme) {
  let low = await tab.run(`{
    let canvas = document.createElement('canvas').getContext('2d', {willReadFrequently: true})
    const luminance = color => {
      canvas.fillStyle = color
      canvas.fillRect(0, 0, 1, 1)
      let [r, g, b] = Array.from(canvas.getImageData(0, 0, 1, 1).data, v => (v /= 255) <= .04045 ? v/12.92 : ((v + .055)/1.055)**2.4)
      return .2126*r + .7152*g + .0722*b
    }
    let low = new Set
    for (let el of document.querySelectorAll('.cbor b')) {
      let {color, backgroundColor} = getComputedStyle(el), [a, b] = [luminance(color), luminance(backgroundColor)].sort((a, b) => b - a), contrast = (a + .05)/(b + .05)
      if (!(contrast >= 4.5)) low.add((el.className || 'heading') + ' ' + contrast.toFixed(2))
    }
    ;[...low]
  }`)
  if (low.length) problem(page, `has too little contrast on a filled cell when ${theme}: ${low.join(', ')}`)
}

/** What others show with a link to the page. The picture has the URL of the deployed site, so look for its file here. */
async function check_social(tab, page, dir) {
  let {title, description, image, width, height, of_page} = await tab.run(`{
    const og = name => document.querySelector('meta[property="og:' + name + '"]')?.content
    ;({title: og('title'), description: og('description'), image: og('image'), width: og('image:width'), height: og('image:height'),
      of_page: [document.title, document.querySelector('meta[name="description"]').content]})
  }`)
  if (title !== of_page[0] || description !== of_page[1]) problem(page, `has og: tags that differ from its title or description: ${title}; ${description}`)
  let file = image?.startsWith(HOMEPAGE) && resolve(dir, image.slice(HOMEPAGE.length))
  if (!file || !fs.existsSync(file)) return problem(page, `has an og:image that isn't there: ${image}`)
  let png = fs.readFileSync(file), size = `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}` // the first chunk of a PNG has it
  if (size !== `${width}x${height}`) problem(page, `says that its og:image is ${width}x${height}, but it is ${size}`)
}

async function check_page(browser, base, page, dir) {
  let about = page, tab = await watched(browser, base, () => about), url = base + page.replace(/(^|\/)index\.html$/, '$1'), name = page.replace(/\/index\.html$|\.html$/, '').replace('/', '-'), is_doc = page.startsWith('docs/')
  await tab.size(360, 844)
  await tab.theme('light')
  await tab.open(url)
  await check_width(tab, page, 360, 'as opened')
  if (is_doc) await check_docs(tab, page)
  await tab.size(1280, 1000)
  if (is_doc) await check_levels(tab, page)
  await check_skip_link(tab, page)
  await check_social(tab, page, dir)
  if ('scan/index.html' === page) await check_contrast(tab, page, 'light') // the same on each page
  if ('index.html' === page) await check_filled(tab, page, 'light')
  if ('tests/index.html' === page) await check_tests(tab)
  if ('index.html' === page) await check_home(tab)

  let heavy = [...tab.state.urls.values()].filter(url => (is_doc ? /vendor\/(rollup|terser)/ : /vendor\/(rollup|terser|es-module-lexer)/).test(url)) // the lexer is what runs the examples
  if (heavy.length) problem(page, `loads ${heavy.join(', ')} before anyone asks for it`)
  assert.equal(await tab.run(`(await cbor_atoms).encode({a: [1, true]}).toHex()`), 'a161618201f5')

  // two copies would work, but be twice the size
  if (await tab.run(`(globalThis.litElementVersions?.length ?? 0) > 1 || (globalThis.litHtmlVersions?.length ?? 0) > 1`)) problem(page, 'loads lit more than once')
  if ('scan/index.html' === page) await check_scan(tab)
  if ('setup/index.html' === page && !await tab.run(`[...document.querySelectorAll('code[data-lang]')].every(el => el.querySelector('span[class]'))`)) problem(page, 'has code without colors')
  if ('benchmarks/index.html' === page) await check_report(tab)
  if ('docs/decoding.html' === page) await check_docs_edit(tab, url)
  if (await tab.run(`!!document.querySelector('.contents')`)) await check_contents(tab, page)
  else if (/^(examples|components)\/index\.html$/.test(page)) problem(page, 'has no contents')
  if ('examples/index.html' === page) await check_examples(tab, resolve(dir, 'src'))
  if ('components/index.html' === page) await check_elements(tab, resolve(dir, 'examples/elements'))

  await tab.shot(`${name}-light`)
  await tab.theme('dark')
  await tab.until(`document.documentElement.classList.contains('wa-dark')`, 10) // it follows the system
  if ('scan/index.html' === page) await check_contrast(tab, page, 'dark')
  if ('index.html' === page) await check_filled(tab, page, 'dark')
  await tab.shot(`${name}-dark`)
  await check_width(tab, page, 390, 'after use')
  await tab.shot(`${name}-phone-dark`)
  await tab.theme('light')
  await tab.shot(`${name}-phone`)

  let found = {
    links: await tab.run(`[...document.querySelectorAll('a[href]')].map(a => a.href)`),
    ids: await tab.run(`[document, document.querySelector('.report')?.shadowRoot].flatMap(z => [...z?.querySelectorAll('[id]') ?? []]).map(el => el.id)`),
  }
  if ('tests/index.html' === page) {
    about = 'tests/index.html, without GitHub'
    await check_offline(tab)
  }
  await tab.close()
  return found
}

async function check_home(tab) {
  assert.equal(await tab.run(`document.querySelector('#live-status').textContent`), '')
  await tab.run(`{
    document.querySelector('.cm-content').focus()
    document.execCommand('selectAll')
    document.execCommand('insertText', false, '[1, new Set([2n])]')
    await new Promise(ok => setTimeout(ok, 100))
  }`)
  let shown = await tab.run(`[...document.querySelectorAll('#encoded > cbor-hex, #encoded > cbor-diag')].map(el => el.shadowRoot.querySelector('.panel').textContent.replace(/\\s+/g, ' '))`)
  assert.ok(/8201d901028102/.test(shown[0].replace(/0000|0004|\D*$/g, '')) && shown[1].startsWith('[1, /tag: set/ 258 ([2])]'), shown.join(' | '))
  assert.equal(await tab.run(`document.querySelector('.cm-content')?.textContent`), '[1, new Set([2n])]')
  await tab.run(`document.querySelector('#samples button').click()`)
  assert.ok(await tab.run(`{
    let [hex, diag] = document.querySelectorAll('#encoded > cbor-hex, #encoded > cbor-diag')
    hex.shadowRoot.querySelectorAll('b')[1].click()
    await new Promise(ok => setTimeout(ok, 100))
    !!diag.shadowRoot.querySelector('.selected')
  }`), 'the bytes and the notation are linked')
  // the tools for the page of the examples
  assert.equal(await tab.run(`{ let {minify} = await import('terser'); (await minify('let abc = 1; export { abc }', {module: true})).code }`), 'let e=1;export{e as abc};')
  assert.equal(await tab.run(`{
    let {rollup} = await import('@rollup/browser')
    let bundle = await rollup({input: 'a', plugins: [{resolveId: id => id, load: () => 'let unused = 1; export let b = 2'}]})
    ;(await bundle.generate({})).output[0].code
  }`), 'let b = 2;\n\nexport { b };\n')
  tab.state.urls.clear()
}

/** Goes to the content, and leaves what is there as it was. */
async function check_skip_link(tab, page) {
  const state = `document.querySelector('cbor-scan')?.cbor?.toHex()`
  let before = await tab.run(state)
  await tab.run(`document.querySelector('.to-content').click()`)
  await sleep(100)
  for (let type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', {type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9})
  if (!await tab.run(`document.querySelector('main').contains(document.activeElement)`)) problem(page, 'Tab is not in the content after the link that skips to it')
  if (await tab.run(state) !== before) problem(page, 'the link that skips to the content changes it')
  await tab.run(`document.activeElement.blur(); scrollTo(0, 0)`)
}

/** The report of benchmarks/: its bar, its runtimes, and a row that is clicked. */
async function check_report(tab) {
  const wrong = text => problem('benchmarks/index.html', text)
  const root = `let root = document.querySelector('.report').shadowRoot, bar = root.querySelector('.bar')`
  for (let i = await tab.run(`{ ${root}; bar.querySelectorAll('a').length }`); i--;) {
    await tab.run(`{ ${root}; bar.querySelectorAll('a')[${i}].click() }`)
    await sleep(60)
    let {id, top, at, current, at_end} = await tab.run(`{
      ${root}
      let id = location.hash.slice(1), {top, bottom} = bar.getBoundingClientRect()
      ;({id, at: top, top: root.getElementById(id).getBoundingClientRect().top - bottom, current: [...bar.querySelectorAll('[aria-current]')].map(a => a.hash),
        at_end: scrollY + innerHeight > document.documentElement.scrollHeight - 2})
    }`)
    // the last parts may be too short to get to the top, and the bar leaves with the end of the report
    if (!at_end && (Math.abs(at) > 1 || top < 0 || top > 40 || current.join() !== `#${id}`)) wrong(`#${id} is ${Math.round(top)} px below the bar, which is at ${Math.round(at)} and shows ${current}`)
  }

  let {rows, hidden, unnamed, before, picked, after, others, links} = await tab.run(`{
    ${root}
    let graph = root.querySelector('.graph'), label = row => row.querySelector('.time span')?.textContent
    let all = [...graph.tBodies[0].rows], box = bar.querySelector('input')
    box?.click()
    let hidden = all.filter(row => row.hidden).length, unnamed = all.some((row, i) => !row.hidden && row.classList.contains('again') && all.slice(0, i).findLast(z => !z.hidden)?.dataset.name !== row.dataset.name)
    box?.click()
    let before = all.map(label)
    all[3].querySelector('button').click()
    let picked = all.map(label)
    all[3].querySelector('button').click()
    ;({rows: all.length, hidden, unnamed, before, picked, after: all.map(label), others: all.filter(row => !row.matches('.ours')).length, links: graph.querySelectorAll('th a[href^="https://"]').length})
  }`)
  if (await tab.run(`{ ${root}; bar.querySelectorAll('input').length > 1 }`) && (!hidden || hidden >= rows || unnamed)) wrong(`hides ${hidden} of ${rows} rows for a runtime${unnamed ? ', and a name with them' : ''}`)
  if ('1.0x' !== picked[3] || picked.some(text => text && !text.endsWith('x'))) wrong(`a row that is clicked gives ${picked.join()}`)
  if (before.join() !== after.join() || before.some(text => text?.endsWith('x'))) wrong(`a second click gives ${after.join()}, not ${before.join()}`)
  if (links !== others) wrong(`has ${links} links for ${others} rows of other libraries`)
  await tab.run(`document.activeElement.blur(); history.replaceState(null, '', location.pathname); scrollTo(0, 0)`)
}

async function check_scan(tab) {
  await tab.run(`location.hash = '%zz'`)
  await tab.until(`document.querySelector('cbor-scan').error`, 5)
  await tab.run(`location.hash = '8201f5'`)
  await tab.until(`'8201f5' === document.querySelector('cbor-scan').cbor?.toHex()`, 5)
}

/** Code for the examples to run, and what the last result of it starts with. */
const RUNS = Object.entries({
  'imports by every way': ["/* a */ import { encode } from 'cbor-atoms' // it's\nexport const n = (await import(/* b */ 'cbor-atoms')).encode === encode", 'true'],
  'what only looks like an import': ["// import('nowhere')\nconst s = `\nimport 'nothing'\n`\nexport const z = s + \"import('none')\"", "\nimport 'nothing'\nimport('none')"],
  'import of a name': ["const name = 'encoder_core'\nexport const z = typeof (await import(`cbor-atoms/${name}.js`)).w_int", 'function'],
  'import of a bad name': ["const name = 'nowhere'\nawait import(name)", "TypeError: Cannot find 'nowhere'"],
  'much documentation': [`export class A {\n${'  /** doc */\n  f\n'.repeat(40)}  constructor() { }\n}`, 'class A'],
  'a syntax error': ["import 'cbor-atoms'\nlet a = 1\nlet a = 2", 'SyntaxError'],
  // these would keep the page busy, unless they are stopped
  'an endless loop': ['for (;;);', 'Stopped'],
  'endless messages': ["for (;;) postMessage({ log: 'x' })", 'ReferenceError'],
  'endless lines': ["for (;;) { console.log('x'); console.table(['x']); console.assert(false) }", 'Stopped'],
  'endless errors': ["for (;;) reportError(new Error('x'))", 'Stopped'],
})

async function check_examples(tab, src) {
  const late = (promise, seconds, what) => Promise.race([promise, sleep(seconds*1e3).then(() => { throw new Error(`${what}: the page did not answer in ${seconds} seconds`) })])
  const click = name => tab.run(`for (let el of document.querySelectorAll('site-snippet'))
    [...el.shadowRoot.querySelectorAll('button')].find(z => '${name}' === z.textContent.trim())?.click()`)
  const snippets = show => tab.run(`[...document.querySelectorAll('site-snippet')].map(el => (${show})(el))`)

  const editors = `[...document.querySelectorAll('site-snippet')].map(el => el.shadowRoot)`
  await tab.until(`${editors}.every(z => z.querySelector('.cm-line span[class]'))`, 15)
  let typed = await tab.run(`{
    let el = document.querySelector('site-snippet'), before = el.code
    el.shadowRoot.querySelector('.cm-content').focus()
    document.execCommand('insertText', false, '// typed ')
    await new Promise(ok => setTimeout(ok, 100))
    let after = el.code
    ;[...el.shadowRoot.querySelectorAll('button')].find(z => 'Reset' === z.textContent.trim()).click()
    await new Promise(ok => setTimeout(ok, 100))
    ;[after !== before && after.includes('// typed '), el.code === before, el.shadowRoot.querySelector('.cm-content').innerText.includes('typed')]
  }`)
  if ('true,true,false' !== typed.join()) problem('examples/index.html', `the editor gives ${typed} when typed in, and reset`)

  await click('Run')
  await tab.until(`[...document.querySelectorAll('site-snippet')].every(el => el.results && !el.running)`, 20)
  for (let {name, results, shown} of await snippets(`el => ({name: el.src, results: el.results.map(({error, name}) => ({error, name})), shown: el.shadowRoot.querySelectorAll('.result').length})`)) {
    let bad = results.find(z => z.error)
    if (bad) problem(name, `fails when run: ${bad.error}`)
    else if (!results.length || shown !== results.filter(z => z.name).length) problem(name, `shows ${shown} of ${results.length} results`)
  }
  let point = await tab.run(`document.querySelector('site-snippet[src$="/write_point.js"]').shadowRoot.querySelector('cbor-hex')?.cbor?.toHex()`)
  if ('a2617803617923' !== point) problem('write_point.js', `gives ${point}`)

  await click('Bundled size')
  await tab.until(`[...document.querySelectorAll('site-snippet')].every(el => el.size)`, 40)
  for (let {name, code, size, shown} of await snippets(`el => ({name: el.src, code: el.code, size: el.size.size, shown: el.shadowRoot.querySelector('.size').textContent})`)) {
    let expected = await size_of(code, src) // the same tools, without a browser
    if (size !== expected || !shown.includes(`${size.toLocaleString('en')} bytes`)) problem(name, `is ${size} bytes in the page, and ${expected} here: ${shown}`)
  }

  let asks = await tab.run(`{
    let root = document.querySelector('site-snippet').shadowRoot, button = () => [...root.querySelectorAll('.size button')].some(z => 'Bundled size' === z.textContent.trim()), before = button()
    root.querySelector('.cm-content').focus()
    document.execCommand('insertText', false, ' ')
    await new Promise(ok => setTimeout(ok, 100))
    ;[before, button(), !!document.querySelectorAll('site-snippet')[1].size]
  }`)
  if ('false,true,true' !== asks.join()) problem('examples/index.html', `an edit should take away the size of that example only: ${asks}`)

  let dynamic = `const { encode } = await import('cbor-atoms')\nexport const u8 = encode(1)`
  let size = await tab.run(`(await (await import('../lib/shake.js')).shake(${JSON.stringify(dynamic)})).size`)
  if (size < 3000 || size !== await size_of(dynamic, src)) problem('shake.js', `counts only ${size} bytes for a dynamic import`)

  for (let [name, [code, expected]] of RUNS) {
    let {last, line, ms} = await late(tab.run(`{
      let {run} = await import('../lib/run.js'), last, started = performance.now()
      await run(${JSON.stringify(code)}, {timeout: 1500, on_result: z => last = z})
      await new Promise(ok => setTimeout(ok)) // once the page is free again
      ;({last: last?.error ?? last?.text, line: last?.line, ms: performance.now() - started})
    }`), 15, name)
    if (!last?.startsWith(expected)) problem('run.js', `${name} gives ${last}`)
    if ('a syntax error' === name && 3 !== line) problem('run.js', `${name} is in line ${line}`)
    if (ms > 3000) problem('run.js', `${name} takes ${Math.round(ms)} ms`)
  }
  tab.state.urls.clear()
}

/** The links to the headings: all of them, and the last one leads there. In a narrow window, the list opens, and closes by a choice and by Escape. */
async function check_contents(tab, page) {
  const is_list = width => 1800 === width && 'components/index.html' !== page // else a bar
  const wrong = text => problem(page, `the contents ${text}`), list = `document.querySelector('.contents details')`
  let {links, headings} = await tab.run(`({links: [...${list}.querySelectorAll('a')].map(a => a.hash.slice(1)), headings: [...document.querySelectorAll('main :is(h2, h3)')].map(h => h.id)})`)
  if (!links.length || links.join() !== headings.join()) wrong(`have ${links}, but there are ${headings}`)
  for (let width of [1800, 1280, 375]) {
    await tab.size(width, 900)
    await tab.run(`document.activeElement.blur(); scrollTo(0, 0)`)
    await sleep(500)
    if (await tab.run(`${list}.open`) !== is_list(width)) wrong(`are ${is_list(width) ? 'closed' : 'open'} at ${width}`)
    if (!is_list(width)) {
      await tab.run(`${list}.querySelector('summary').click()`)
      for (let type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', {type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27})
      if (!await tab.run(`!${list}.open && document.activeElement === ${list}.querySelector('summary')`)) wrong(`stay open after Escape, at ${width}`)
      await tab.run(`${list}.querySelector('summary').click()`)
    }
    await tab.run(`[...${list}.querySelectorAll('a')].at(-1).click()`)
    await sleep(600)
    let {top, under, at, open} = await tab.run(`{
      let top = document.getElementById('${headings.at(-1)}').getBoundingClientRect().top, bar = document.querySelector('.contents').getBoundingClientRect()
      ;({top, under: bar.bottom, at: ${list}.querySelector('[aria-current]')?.hash.slice(1), open: ${list}.open})
    }`)
    let is_end = await tab.run(`scrollY + innerHeight > document.documentElement.scrollHeight - 2`) // no more to scroll, if the last section is short
    if (top < under - 1 || top > 300 && !is_end || at !== headings.at(-1) || open !== is_list(width)) wrong(`lead to ${at} at ${width}: its heading is at ${top}, below a bar that ends at ${under}, and the list is ${open ? 'open' : 'closed'}`)
  }
  // it stays at a heading when something above that gets another height, but not once the reader has done something, also in an example
  let moved = await tab.run(`{
    let top = () => document.getElementById('${headings.at(-1)}').getBoundingClientRect().top, wait = ms => new Promise(ok => setTimeout(ok, ms))
    let root = document.documentElement, space = Object.assign(document.createElement('div'), {style: 'height: 400px'}), moved = []
    root.style.overflowAnchor = 'none' // or the browser does some of this
    for (let is_reader of [false, true]) {
      ${list}.querySelector('li:last-child > a[href="#${headings.at(-1)}"]').click()
      await wait(700)
      if (is_reader) (document.querySelector('iframe')?.contentWindow ?? window).dispatchEvent(new Event('wheel'))
      let before = top()
      document.querySelector('main').prepend(space)
      await wait(700)
      moved.push(Math.round(top() - before))
      space.remove()
    }
    root.style.overflowAnchor = ''
    moved
  }`)
  if (Math.abs(moved[0]) > 1 || moved[1] < 300) wrong(`should stay at a heading, but not pull a reader back: moved by ${moved}, not 0 and some 400`)
  await tab.size(1280, 1000)
  await tab.run(`document.activeElement.blur(); scrollTo(0, 0); history.replaceState(null, '', location.pathname)`)
}

/** The pages of examples/elements/, each in an iframe: they work, and an edit changes only what it should. */
async function check_elements(tab, files) {
  const wrong = text => problem('components/index.html', text)
  const box = name => `[...document.querySelectorAll('.try')].find(el => '${name}.html' === el.querySelector('a').textContent)`
  const inside = name => `${box(name)}.querySelector('iframe').contentDocument`
  const write = (name, code) => tab.run(`{
    ${box(name)}.querySelector('.cm-content').focus()
    document.execCommand('selectAll')
    document.execCommand('insertText', false, ${JSON.stringify(code)})
  }`)
  const expect = async (what, expression, seconds=5) => {
    for (let end = Date.now() + seconds*1e3; !await tab.run(expression); await sleep(50)) if (Date.now() > end) return wrong(what)
  }

  let names = fs.readdirSync(files).map(name => name.slice(0, -5)).sort()
  let shown = await tab.run(`[...document.querySelectorAll('.try a')].map(a => a.textContent.slice(0, -5)).sort()`)
  if (names.join() !== shown.join()) wrong(`shows ${shown}, but there are ${names}`)
  for (let name of names) { // each loads only once it is near the window
    await tab.run(`${box(name)}?.scrollIntoView()`)
    await expect(`has an example that does not start: ${name}`, `{
      let doc = ${box(name)}?.querySelector('iframe')?.contentDocument
      !!doc?.querySelector('cbor-hex, cbor-hex-core, cbor-diag, my-diag')?.cbor && !doc.querySelector(':not(:defined)')
    }`, 15)
  }
  await sleep(300) // for the heights

  await tab.run(`navigator.clipboard.writeText = async text => { globalThis.copied = text }`)
  let cdn = `https://cdn.jsdelivr.net/npm/cbor-atoms@${JSON.parse(fs.readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8')).version}/src/`
  for (let name of names) {
    let {copied, error, high, higher} = await tab.run(`{
      let el = ${box(name)}, frame = el.querySelector('iframe')
      el.querySelector('wa-copy-button').shadowRoot.querySelector('button').click()
      await new Promise(ok => setTimeout(ok, 50))
      ;({copied, error: el.querySelector('.error').textContent, high: frame.clientHeight, higher: frame.contentDocument.documentElement.offsetHeight})
    }`)
    if (copied !== fs.readFileSync(resolve(files, `${name}.html`), 'utf8').trimEnd().replaceAll('../../src/', cdn) || !copied.includes(cdn)) wrong(`copies this for ${name}: ${copied}`)
    if (error) wrong(`${name} says ${error}`)
    if (high < higher) wrong(`${name} is ${higher} pixels high, in a frame of ${high}`)
  }

  // what the text about them says
  const click = (name, selector, root='') => tab.run(`${inside(name)}${root}.querySelectorAll('${selector}')[0].click()`)
  const click_byte = (name, n) => tab.run(`${inside(name)}.querySelector('cbor-hex').shadowRoot.querySelectorAll('b')[${n}].click()`)
  await click('values', 'button')
  await expect('values does not add a reading', `2 === ${inside('values')}.querySelector('my-diag').value.readings.length`)
  let saved = await tab.run(`{
    let win = ${inside('type')}.defaultView, saved
    win.URL.createObjectURL = blob => { saved = blob; return '' }
    win.HTMLAnchorElement.prototype.click = () => {}
    win.showSaveFilePicker = undefined // no dialog
    win.document.querySelector('cbor-hex').shadowRoot.querySelector('.save').click()
    await new Promise(ok => setTimeout(ok, 50))
    new Uint8Array(await saved?.arrayBuffer()).toHex()
  }`)
  if ('82a1616101f5' !== saved) wrong(`type saves ${saved}`)
  const has = (name, tag) => `!!${inside(name)}.defaultView.customElements.get('${tag}')`
  if (!await tab.run(`['scan', 'link', 'table-core'].every(name => ${inside('type')}.defaultView.customElements.get('cbor-' + name))`)) wrong('type does not define all elements')
  for (let name of names) if (!['type', 'explain'].includes(name) && await tab.run(has(name, 'cbor-link'))) wrong(`${name} defines more than it uses`)
  await expect('show does not have the bytes in a sentence', `{
    let [p, blocks] = [${inside('show')}.querySelector('p'), [...${inside('show')}.querySelectorAll('[data-cbor]:not([inline])')]]
    p.querySelectorAll('[inline]').length > 1 && [...p.querySelectorAll('[inline]')].every(el => 'inline' === p.ownerDocument.defaultView.getComputedStyle(el).display) && blocks.length
  }`)
  const marked = `['hex', 'diag', 'table'].map(tag => [...${inside('sentence')}.querySelector('cbor-' + tag).shadowRoot.querySelectorAll('.hover')].map(el => (el.querySelector('.value') ?? el).textContent).join('')).join('|')`
  for (let [from, n] of [['hex', 7], ['diag', 3], ['table', 2]]) {
    await tab.run(`{
      let el = ${inside('sentence')}.querySelector('cbor-${from}').shadowRoot, {PointerEvent} = el.ownerDocument.defaultView
      el.querySelectorAll('${{hex: 'b', diag: 'pre > span', table: 'tbody tr'}[from]}')[${n}].dispatchEvent(new PointerEvent('pointerover', {bubbles: true}))
    }`)
    await expect(`sentence does not show what is under the pointer in the ${from}: ${await tab.run(marked)}`, `'63416461|"Ada"|"Ada"' === ${marked}`)
    await tab.run(`${inside('sentence')}.querySelector('cbor-table').hover = null`)
    await expect('sentence still marks something', `'||' === ${marked}`)
  }
  await tab.run(`${inside('sentence')}.querySelector('cbor-hex').shadowRoot.querySelectorAll('b')[7].click()`)
  await expect('sentence does not select', `'"Ada"' === ${inside('sentence')}.querySelector('cbor-table').selection?.text && ${inside('sentence')}.querySelector('cbor-diag').shadowRoot.querySelector('.selected')?.textContent === '"Ada"'`)
  const columns = `[...${inside('inspector')}.querySelector('cbor-table')?.shadowRoot?.querySelectorAll('th') ?? []].filter(th => th.offsetWidth).map(th => th.textContent).join()`
  await expect('inspector does not show the columns', `'Offset,Role,Value' === ${columns}`)
  await write('inspector', copied_with(files, 'inspector', cdn, 'hide="length bytes"', 'hide="length"'))
  await expect('inspector does not show the bytes again', `'Offset,Bytes,Role,Value' === ${columns}`)
  const parts = `[...${inside('explain')}.querySelectorAll('cbor-link')]`
  await expect('explain does not show the parts', `/^a10126,a70175.*420b71,584054/.test(${parts}.map(el => el.cbor?.toHex()).join())`)
  await tab.run(`[...${parts}[1].querySelector('cbor-diag').shadowRoot.querySelectorAll('span')].find(el => '"erikw"' === el.textContent).click()`)
  await expect('explain does not show where the payload is', `'$.content[2]' === ${inside('explain')}.querySelector('cbor-hex').selection?.path && '$[2]' === ${parts}[1].selection.path`)
  await click_byte('explain', 4)
  await expect('explain does not show the entry with a byte', `'$.key(0)' === ${parts}[0].selection?.path && null === ${parts}[1].selection`)
  const edit = `${inside('edit')}.querySelector('cbor-edit')`
  await tab.run(`{
    let el = ${edit}, {KeyboardEvent} = el.ownerDocument.defaultView
    el.selection = {i0: el.cbor.length - 1} // the last reading
    await el.updateComplete
    el.shadowRoot.querySelector('[aria-selected=true]').dispatchEvent(new KeyboardEvent('keydown', {key: 'Delete', bubbles: true}))
  }`)
  await expect('edit does not delete a reading', `/^a3.*81f94d60$/.test(${inside('edit')}.querySelector('cbor-diag').cbor.toHex())`)
  await tab.run(`${edit}.undo()`)
  await expect('edit does not undo that', `/^a3.*82f94d60f94d80$/.test(${inside('edit')}.querySelector('cbor-diag').cbor.toHex())`)
  await click_byte('events', 2)
  await expect('events does not say what is selected', `'$.key(0) is "name"' === ${inside('events')}.getElementById('entry').textContent`)
  await click_byte('own', 7)
  await expect('own does not show the path', `'$["name"]' === ${inside('own')}.querySelector('my-path').textContent`)

  await click('cards', '.card button')
  await expect('cards does not clear the input of its own card only', `'undefined,a1616102' === [...${inside('cards')}.querySelectorAll('cbor-diag')].map(el => el.cbor?.toHex() ?? 'undefined').join()`)

  await write('type', copied_with(files, 'type', cdn, '82a1616101f5', '8201f5'))
  await expect('does not show an edit', `'8201f5' === ${inside('type')}.querySelector('cbor-diag')?.cbor?.toHex()`)
  let early = await tab.run(`{
    let frame = ${box('type')}.querySelector('iframe'), before = frame.srcdoc
    frame.closest('.try').querySelector('.cm-content').focus()
    for (let i = 0; i < 8; i++) {
      document.execCommand('insertText', false, ' ')
      await new Promise(ok => setTimeout(ok, 100))
    }
    frame.srcdoc !== before
  }`)
  if (early) wrong('runs an example while someone types')
  tab.state.expected = true
  await write('type', `<!DOCTYPE html><p>Still here<script type="module">let a = 1; let a = 2</script>`)
  await expect('does not show the error of an edit', `/SyntaxError.*'a'/.test(${box('type')}.querySelector('.error:not([hidden])')?.textContent)`)
  // taller than any window, by its own rules
  await write('type', `<!DOCTYPE html><style>body { height: 100vh }</style>`)
  await sleep(2000)
  let high = await tab.run(`${box('type')}.querySelector('iframe').clientHeight`)
  if (high > 1000) wrong(`lets an example be ${high} pixels high`)
  await expect('shows an error for an example as high as its window', `${box('type')}.querySelector('.error').hidden`, 0)
  for (let [code, expected] of [
    [`<script>Promise.reject('refused')</script>`, 'Uncaught refused'],
    [`<script>first()</script><script>second()</script>`, 'Uncaught ReferenceError: first is not defined'],
    [`<script type="module">import { nowhere } from '${cdn}elements/linker.js'</script>`, `'${cdn}elements/linker.js'`],
  ]) {
    await write('type', code)
    await expect(`does not say "${expected}"`, `${box('type')}.querySelector('.error:not([hidden])')?.textContent.includes(${JSON.stringify(expected)})`)
  }
  // an error while the next page is on its way
  await write('type', `<p>Old<script>addEventListener('pagehide', () => late())</script>`)
  await expect('does not show a page without a doctype', `/Old/.test(${inside('type')}.body?.textContent)`)
  await tab.run(`${box('type')}.querySelector('.bar button').click()`)
  await expect('does not reset', `'82a1616101f5' === ${inside('type')}.querySelector('cbor-diag')?.cbor?.toHex() && ${box('type')}.querySelector('.error').hidden`)
  await expect('does not make an example lower again', `${box('type')}.querySelector('iframe').clientHeight < 400`)
  tab.state.expected = false

  for (let theme of ['dark', 'light']) {
    await tab.run(`set_theme('${theme}')`)
    await sleep(100)
    let other = await tab.run(`[...document.querySelectorAll('iframe')].filter(el => '${theme}' !== getComputedStyle(el.contentDocument.documentElement).colorScheme).map(el => el.title)`)
    if (other.length) wrong(`is ${theme}, but not ${other.join(', ')}`)
    await check_contrast(tab, 'colors.html', theme, `${inside('colors')}.querySelector('cbor-hex').shadowRoot`)
  }
  await tab.run(`document.activeElement.blur(); scrollTo(0, 0)`)
}
const copied_with = (files, name, cdn, from, to) => fs.readFileSync(resolve(files, `${name}.html`), 'utf8').replaceAll('../../src/', cdn).replace(from, to)

/** All examples of a page of docs/ have run by themselves, and as many passed as doctest.js finds in the file. */
async function check_docs(tab, page) {
  let file = page.replace('docs/', '').replace(/^index\.html$/, 'README.html').replace('.html', '.md')
  let blocks = blocks_of(fs.readFileSync(resolve(import.meta.dirname, '../docs', file), 'utf8')), run = blocks.filter(z => !z.is_static)
  if (await tab.run(`!document.querySelector('.example')`)) {
    if (run.length && 'elements.md' !== file) problem(page, 'runs none of its examples') // static, by docs.mjs
    return
  }
  await tab.until(`globalThis.docs_results`)
  let {pass, fail, examples, results} = await tab.run(`docs_results`), expected = run.reduce((n, z) => n + z.results.length, 0)
  console.log(`  ${page}: ${examples} examples run, ${blocks.length - run.length} static, ${results} results compared`)
  if (fail) problem(page, `has ${fail} failures: ${await tab.run(`[...document.querySelectorAll('.results .error')].map(el => el.textContent).join('; ')`)}`)
  if (examples !== run.length || results !== expected || pass !== examples + results)
    problem(page, `runs ${examples} examples with ${results} results, and ${pass} passed, but docs/${file} has ${run.length} with ${expected}`)
  let names = await tab.run(`[...document.querySelectorAll('.example :is(button, ol)')].map(el => el.ariaLabel)`)
  if (names.some(name => !/ \d+$/.test(name)) || new Set(names).size !== names.length) problem(page, `has controls without a name of their own: ${names}`)
  if (await tab.run(`document.getElementById('announced').textContent`) !== `${pass} passed, ${fail} failed`) problem(page, 'does not announce the total')
  let marks = await tab.run(`document.querySelectorAll('.example i.pass').length`)
  if (marks !== pass) problem(page, `marks ${marks} of ${pass}`)
  await tab.until(`[...document.querySelectorAll('code[data-lang]')].every(el => el.querySelector('span[class]'))`, 15)
}

/** Beside the code, a result is level with its line, or else shows its number. */
async function check_levels(tab, page) {
  const rows = `[...document.querySelectorAll('.example')].flatMap(box => {
    let text = box.querySelector('.lines').querySelector('code')?.firstChild ?? box.querySelector('.lines').firstChild, range = document.createRange()
    return [...box.querySelectorAll('.results li')].map(li => {
      let n = li.querySelector('.n'), at = ('\\n' + text.data).indexOf('\\n' + n.textContent)
      range.setStart(text, at), range.setEnd(text, at + n.textContent.length)
      return {is_level: Math.abs(range.getBoundingClientRect().top - li.getBoundingClientRect().top) < 8, has_number: n.offsetWidth > 1}
    })
  })`
  await sleep(200) // the size of the window has just changed
  if (!await tab.run(`${rows}.every(z => z.is_level !== z.has_number)`)) problem(page, 'has results that are not level with their lines but have no number, or the reverse')
  if ('docs/diagnostics.html' === page && !await tab.run(`${rows}.some(z => z.has_number)`)) problem(page, 'has no result that is pushed below its line, to try this with')
}

/** An example of a page of docs/, run, edited and reset; that one after it uses the edit; and that a wrong result is a failure. */
async function check_docs_edit(tab, url) {
  const wrong = text => problem('docs/decoding.html', text), box = n => `document.querySelectorAll('.example')[${n}]`
  const click = (n, name) => tab.run(`[...${box(n)}.querySelectorAll('button')].find(el => '${name}' === el.textContent).click()`)
  const edit = (n, from, to) => tab.run(`{
    let el = ${box(n)}.querySelector('.cm-content'), code = [...el.querySelectorAll('.cm-line')].map(z => z.textContent).join('\\n')
    el.focus()
    document.execCommand('selectAll')
    document.execCommand('insertText', false, code.replace(${JSON.stringify(from)}, ${JSON.stringify(to)}))
  }`)
  const expect = async (what, n, state, results, marks) => {
    let want = [state, results, marks].join(), got
    for (let end = Date.now() + 5e3; Date.now() < end; await sleep(50)) {
      got = await tab.run(`{ let el = ${box(n)}; [el.querySelector('.state').textContent.trim(), [...el.querySelectorAll('li')].map(z => z.textContent).join('|'), el.querySelectorAll('i:not([hidden])').length].join() }`)
      if (want === got) return
    }
    wrong(`${what}: ${got}, not ${want}`)
  }
  // the line, and then its result
  await click(0, 'Run')
  await tab.until(`!!${box(0)}.querySelector('.cm-content')`, 5)
  await expect('Run keeps the marks', 0, 'Runs', '3[1, 2]', 2)
  await edit(0, '1, 2', '1, 5')
  await expect('an edit shows only results', 0, 'Edited', '3[1, 5]', 0)
  await edit(0, 'decode(Uint8', 'decode((Uint8')
  await expect('a syntax error has its line', 0, 'Edited, and fails', '3SyntaxError: missing ) after argument list', 0)
  await click(0, 'Reset')
  await expect('Reset brings it back', 0, 'Runs', '3[1, 2]', 2)
  for (let n of [2, 3]) {
    await click(n, 'Run')
    await tab.until(`!!${box(n)}.querySelector('.cm-content')`, 5)
  }
  await edit(2, '0xc1, 0x61, 0x61', '0xc1, 0')
  await edit(3, 'let u8', 'v\nlet u8')
  await expect('an example uses what was edited before it', 3, 'Edited', '11970-01-01T00:00:00.000Z|2c1 61 61|3throws TypeError|4TypeError Tag {tag: 1, body: "a"}null', 0)

  const states = `[...document.querySelectorAll('.example')].map(el => el.querySelector('.state').textContent.trim())`
  let before = await tab.run(`docs_results.pass`), identifier
  /** Opens the page with other code in some examples, by their index, and gives its counts. */
  const open_with = async codes => {
    if (identifier) await tab.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
    ;({ identifier } = await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `document.addEventListener('readystatechange', () => {
      let all = document.querySelectorAll('.example')
      for (let [n, code] of Object.entries(${JSON.stringify(codes)})) all[n].dataset.code = code
    }, { once: true })` }))
    await tab.open(url)
    await tab.until(`globalThis.docs_results`)
    return tab.run(`docs_results`)
  }

  let { pass, fail } = await open_with({ 0: (await tab.run(`${box(0)}.dataset.code`)).replace('[1, 2]', '[1, 3]') })
  if (1 !== fail || pass !== before - 1) wrong(`a wrong result gives ${pass} passed, ${fail} failed`)
  await expect('a wrong result', 0, 'Fails', '3[1, 3]gives [1, 2], not [1, 3]', 2)
  await tab.shot('docs-decoding-wrong')

  // an error that comes late counts for the example that made it, also for the last of them
  let end = await tab.run(`document.querySelectorAll('.example').length`) - 1, late = `Promise.reject(new Error('late'))\n1 + 1 // 2\n`
  let { fail: fails } = await open_with({ 1: late, [end]: late }), failing = await tab.run(`${states}.flatMap((text, i) => 'Runs' === text ? [] : i)`)
  if (2 !== fails || failing.join() !== `1,${end}`) wrong(`late errors in examples 1 and ${end} give ${fails} failures, in ${failing}`)
  await expect('a late error', end, 'Fails', '1Error: late|22', 2)
  await click(end, 'Run')
  await tab.until(`!!${box(end)}.querySelector('.cm-content')`, 5)
  await edit(end, '1 + 1', '1 + 2')
  await expect('a late error of an edit', end, 'Edited, and fails', '1Promise {}Error: late|23', 0)

  // those after one without an end
  let stopped = await open_with({ 2: 'for (;;);\n' }), after = (await tab.run(states)).slice(3)
  if (!stopped.skip || !stopped.fail || stopped.pass + stopped.fail >= before || after.some(text => 'Did not run, as example 3 was stopped' !== text))
    wrong(`an example without an end gives ${JSON.stringify(stopped)}, and after it ${after}`)
  await tab.shot('docs-decoding-stopped')

  // without the CDN: refused, and never answered
  await tab.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
  tab.state.offline = true
  await tab.send('Network.setCacheDisabled', { cacheDisabled: true })
  for (let [how, begin, stop] of [
    ['refuses', ['Network.setBlockedURLs', { urls: [`${CDN}*`] }], ['Network.setBlockedURLs', { urls: [] }]],
    ['never answers', ['Fetch.enable', { patterns: [{ urlPattern: `${CDN}*` }] }], ['Fetch.disable']],
  ]) {
    await tab.send(...begin)
    await tab.run(`delete globalThis.docs_results; location.reload()`)
    await sleep(500)
    await tab.until(`globalThis.docs_results?.pass === ${before}`, 20)
    await click(0, 'Run')
    await tab.until(`/^Editing isn't available/.test(${box(0)}.querySelector('.no-editor').textContent) && /Editing isn't available/.test(document.getElementById('about').textContent)`, 10)
    await expect(`Run, when the CDN ${how}`, 0, 'Runs', '3[1, 2]', 2)
    await click(0, 'Reset')
    await expect(`Reset, when the CDN ${how}`, 0, 'Runs', '3[1, 2]', 2)
    await tab.shot(`docs-decoding-cdn-${how.replace(' ', '-')}`)
    await tab.send(...stop)
  }
  await tab.send('Network.setCacheDisabled', { cacheDisabled: false })
  tab.state.busy.clear()
  await tab.open(url)
  tab.state.offline = false
}

const counts = tab => tab.run(`({pass: test_results.pass, fail: test_results.fail, skip: test_results.skip, names: test_results.failures.map(f => f.name)})`)

async function run_tests(tab, id) {
  await tab.run(`document.getElementById('${id}').click()`)
  await tab.until(`globalThis.test_results?.done`)
}

async function check_tests(tab) {
  if (await tab.run(`!!globalThis.test_results`)) problem('tests/index.html', 'runs before anyone asks for it')
  let passed = []
  for (let [id, where] of [['in-worker', 'a worker'], ['in-page', 'the page']]) {
    await run_tests(tab, id)
    let {pass, fail, skip, names} = await counts(tab)
    passed.push(pass)
    console.log(`  tests in ${where}: ${pass} passed, ${fail} failed, ${skip} skipped`)
    if (fail || pass < 2000) problem('tests/index.html', `in ${where}, ${pass} passed, ${fail} failed: ${names.slice(0, 5).join('; ')}`)
  }
  if (passed[0] !== passed[1]) problem('tests/index.html', `passes ${passed.join(' tests in a worker, and ')} in the page`)

  await tab.run(`document.getElementById('in-worker').click()`)
  await tab.until(`document.querySelector('.cells i.pass')`, 20)
  await tab.run(`document.getElementById('stop').click()`)
  await tab.until(`test_results.stopped && !document.getElementById('in-worker').disabled`, 5)
  tab.state.urls.clear() // the lexer is for the runner
}

async function check_offline(tab) {
  tab.state.offline = true
  await tab.send('Network.setBlockedURLs', {urls: ['*raw.githubusercontent.com*']})
  await tab.run(`location.reload()`) // it keeps the vectors that it has
  await sleep(1000)
  await tab.until(`document.getElementById('in-worker')?.disabled === false`, 10)
  await run_tests(tab, 'in-worker')
  let {pass, fail, skip, names} = await counts(tab)
  console.log(`  without GitHub: ${pass} passed, ${fail} failed, ${skip} skipped`)
  if (fail || pass < 1500 || !skip) problem('tests/index.html, without GitHub', `${pass} passed, ${fail} failed, ${skip} skipped: ${names.slice(0, 5).join('; ')}`)
  if (!await tab.run(`!document.getElementById('problem').hidden`)) problem('tests/index.html, without GitHub', 'says nothing about it')
}

function check_links(dir, base, found) {
  for (let [page, {links}] of Object.entries(found)) for (let link of new Set(links)) {
    if (!link.startsWith(base)) continue // others' sites: not asked, as they may be down
    let [path, id] = link.slice(base.length).split('#')
    path = path.replace(/(^|\/)$/, '$1index.html')
    if (!fs.existsSync(resolve(dir, path))) problem(page, `links to ${path}, which isn't there`)
    else if (id && 'scan/index.html' !== path && !found[path]?.ids.includes(decodeURIComponent(id))) problem(page, `links to ${path}#${id}, which isn't there`)
  }
}

//////////////////////////////////////////////////////

check_js_literal()
let dir = given ? resolve(given) : fs.mkdtempSync(resolve(tmpdir(), 'cbor-atoms-site-')), server, browser
try {
  if (!given) await (await import('./build.mjs')).build({deploy: true, out: dir})
  check_files(dir)
  let port = await free_port(), base = `http://localhost:${port}/js-cbor-atoms/`
  server = caddy(dir, port)
  browser = await chrome()
  for (let i = 0; !await fetch(base).then(r => r.ok, () => false); i++) {
    if (i > 50) throw new Error('caddy did not start')
    await sleep(100)
  }
  let found = {}
  for (let page of new Set(['*.html', '*/index.html', 'docs/*.html'].flatMap(glob => fs.globSync(glob, {cwd: dir}).sort()))) { // one by one, as a tab behind another isn't drawn
    try { found[page] = await check_page(browser, base, page, dir) }
    catch (err) { problem(page, err.message) }
  }
  check_links(dir, base, found)
  console.log(problems.length ? `\n${problems.length} problems` : `${Object.keys(found).length} pages are fine`)
} finally {
  await browser?.close()
  server?.kill()
  if (!given) fs.rmSync(dir, {recursive: true, force: true})
}
process.exitCode = problems.length ? 1 : 0
