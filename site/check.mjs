// Opens every page of the site in headless Chrome, as deployed: `mise run site:check`. Fails for errors in the
// console, what can't be loaded, requests to other hosts, links to nowhere, pages too wide for a phone, colors that are
// hard to read, and examples that don't run.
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

const CDN = 'https://esm.sh/' // of CodeMirror
const VECTORS = 'https://raw.githubusercontent.com/cbor/test-vectors/master/appendix_a.json'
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
    if (file.isFile() && /^(src|examples|test|lib)[\\/]/.test(name) && !/^test.vectors.cose_\w+\.json$/.test(name)) {
      if (!tracked.has(name.replace(/^lib/, 'site/lib'))) problem(name, 'is not a file that git tracks')
      if (/^(examples|test)[\\/].*\.html$/.test(name)) problem(name, 'is a page that only loads in the repository')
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
  let tab = await browser.tab(), state = {busy: new Set, last: Date.now(), urls: new Map, offline: false}
  tab.on('Network.requestWillBeSent', ({requestId, request: {url}}) => {
    state.busy.add(requestId)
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
  tab.on('Runtime.exceptionThrown', ({exceptionDetails: e}) => problem(where(), e.exception?.description ?? e.text))
  tab.on('Runtime.consoleAPICalled', ({type, args}) => {
    if (/^(error|warning|assert)$/.test(type)) problem(where(), `console: ${args.map(a => a.value ?? a.description).join(' ')}`)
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

/** The width of the page on a phone `width` wide, which should be no more than that. */
async function check_width(tab, page, width, when) {
  await tab.size(width, 844)
  await sleep(200)
  let wide = await tab.run(`document.documentElement.scrollWidth`)
  if (wide > width) problem(page, `is ${wide} pixels wide on a phone of ${width}, ${when}`)
}

/** The colors of data on all that may be behind them, as src/elements/ uses them: the contrast that WCAG AA asks of text. */
async function check_contrast(tab, page, theme) {
  let low = await tab.run(`{
    let canvas = document.createElement('canvas').getContext('2d', {willReadFrequently: true}), probe = document.body.appendChild(document.createElement('i'))
    const luminance = name => {
      probe.style.color = 'var(--cbor-' + name + ')'
      canvas.fillStyle = getComputedStyle(probe).color
      canvas.fillRect(0, 0, 1, 1)
      let [r, g, b] = Array.from(canvas.getImageData(0, 0, 1, 1).data, v => (v /= 255) <= .04045 ? v/12.92 : ((v + .055)/1.055)**2.4)
      return .2126*r + .7152*g + .0722*b
    }
    let low = []
    for (let back of ['bg', 'panel', 'within', 'selected']) for (let front of ['fg', 'dim', 'number', 'text', 'bytes', 'container', 'simple', 'error']) {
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

async function check_page(browser, base, page, dir) {
  let about = page, tab = await watched(browser, base, () => about), url = base + (/^index\.html/.test(page) ? '' : page), name = page.slice(0, -5)
  await tab.size(360, 844)
  await tab.theme('light')
  await tab.open(url)
  await check_width(tab, page, 360, 'as opened')
  await tab.size(1280, 1000)
  await check_skip_link(tab, page)
  if ('scan.html' === page) await check_contrast(tab, page, 'light') // the same on each page
  if ('index.html' === page) await check_filled(tab, page, 'light')
  if ('tests.html' === page) await check_tests(tab)
  if ('index.html' === page) await check_home(tab)

  let heavy = [...tab.state.urls.values()].filter(url => /vendor\/(rollup|terser|es-module-lexer)/.test(url))
  if (heavy.length) problem(page, `loads ${heavy.join(', ')} before anyone asks for it`)
  assert.equal(await tab.run(`(await cbor_atoms).encode({a: [1, true]}).toHex()`), 'a161618201f5')

  // two copies would work, but be twice the size
  if (await tab.run(`(globalThis.litElementVersions?.length ?? 0) > 1 || (globalThis.litHtmlVersions?.length ?? 0) > 1`)) problem(page, 'loads lit more than once')
  if ('scan.html' === page) await check_scan(tab)
  if ('setup.html' === page && !await tab.run(`[...document.querySelectorAll('code[data-lang]')].every(el => el.querySelector('span[class]'))`)) problem(page, 'has code without colors')
  if ('benchmarks.html' === page) await check_report(tab)
  if ('examples.html' === page) await check_examples(tab, resolve(dir, 'src'))

  await tab.shot(`${name}-light`)
  await tab.theme('dark')
  await tab.until(`document.documentElement.classList.contains('wa-dark')`, 10) // it follows the system
  if ('scan.html' === page) await check_contrast(tab, page, 'dark')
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
  if ('tests.html' === page) {
    about = 'tests.html, without GitHub'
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
  const wrong = text => problem('benchmarks.html', text)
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
  if ('true,true,false' !== typed.join()) problem('examples.html', `the editor gives ${typed} when typed in, and reset`)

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
  if ('false,true,true' !== asks.join()) problem('examples.html', `an edit should take away the size of that example only: ${asks}`)

  let dynamic = `const { encode } = await import('cbor-atoms')\nexport const u8 = encode(1)`
  let size = await tab.run(`(await (await import('./lib/shake.js')).shake(${JSON.stringify(dynamic)})).size`)
  if (size < 3000 || size !== await size_of(dynamic, src)) problem('shake.js', `counts only ${size} bytes for a dynamic import`)

  for (let [name, [code, expected]] of RUNS) {
    let {last, line, ms} = await late(tab.run(`{
      let {run} = await import('./lib/run.js'), last, started = performance.now()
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

const counts = tab => tab.run(`({pass: test_results.pass, fail: test_results.fail, skip: test_results.skip, names: test_results.failures.map(f => f.name)})`)

async function run_tests(tab, id) {
  await tab.run(`document.getElementById('${id}').click()`)
  await tab.until(`globalThis.test_results?.done`)
}

async function check_tests(tab) {
  if (await tab.run(`!!globalThis.test_results`)) problem('tests.html', 'runs before anyone asks for it')
  let passed = []
  for (let [id, where] of [['in-worker', 'a worker'], ['in-page', 'the page']]) {
    await run_tests(tab, id)
    let {pass, fail, skip, names} = await counts(tab)
    passed.push(pass)
    console.log(`  tests in ${where}: ${pass} passed, ${fail} failed, ${skip} skipped`)
    if (fail || pass < 2000) problem('tests.html', `in ${where}, ${pass} passed, ${fail} failed: ${names.slice(0, 5).join('; ')}`)
  }
  if (passed[0] !== passed[1]) problem('tests.html', `passes ${passed.join(' tests in a worker, and ')} in the page`)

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
  if (fail || pass < 1500 || !skip) problem('tests.html, without GitHub', `${pass} passed, ${fail} failed, ${skip} skipped: ${names.slice(0, 5).join('; ')}`)
  if (!await tab.run(`!document.getElementById('problem').hidden`)) problem('tests.html, without GitHub', 'says nothing about it')
}

function check_links(dir, base, found) {
  for (let [page, {links}] of Object.entries(found)) for (let link of new Set(links)) {
    if (!link.startsWith(base)) continue // others' sites: not asked, as they may be down
    let [path, id] = link.slice(base.length).split('#')
    path ||= 'index.html'
    if (!fs.existsSync(resolve(dir, path))) problem(page, `links to ${path}, which isn't there`)
    else if (id && 'scan.html' !== path && !found[path]?.ids.includes(decodeURIComponent(id))) problem(page, `links to ${path}#${id}, which isn't there`)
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
  for (let page of fs.readdirSync(dir).filter(name => name.endsWith('.html'))) { // one by one, as a tab behind another isn't drawn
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
