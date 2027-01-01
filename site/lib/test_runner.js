// Runs test/all.js for tests.html: in the page, or as the code of a worker. What happens goes to `post`, as messages
// that a worker can send: `{tests}`, then `{i, outcome, err}` for each test that ran, and `{done}`, or `{failed}`.
//
// No import map applies in a worker, and that of a page can't get the vectors. So the modules of the tests that
// import by name, or something that does, are loaded from copies with full URLs.
import { init, parse } from '../vendor/es-module-lexer.js'

const SITE = new URL('..', import.meta.url).href
const VECTORS = `${SITE}test/vectors/appendix_a.json`

const blob_url = (text, type) => URL.createObjectURL(new Blob([text], {type}))

const url_of = (id, base) => 'cbor-atoms' === id ? `${SITE}src/index.js`
  : id.startsWith('cbor-atoms/') ? `${SITE}src/${id.slice(11)}` : new URL(id, base).href

/** Gives where to import a module from: its own URL, or that of a copy, with the same lines. No cycles among those. */
function loader(vectors) {
  let urls = new Map([[VECTORS, blob_url(vectors, 'application/json')]]), copies = new Map

  function ready(url) {
    // the library itself needs no copies, and is loaded only once
    if (!urls.has(url)) urls.set(url, url.startsWith(`${SITE}src/`) || !url.endsWith('.js') ? url : copy_of(url))
    return urls.get(url)
  }

  async function copy_of(url) {
    let response = await fetch(url)
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
    let code = await response.text(), text = '', at = 0, needed = false
    const replace = (from, to, by) => { text += code.slice(at, from) + by; at = to }
    for (let {n: id, t: type, s: start, e: end, ss: statement, d: paren} of parse(code)[0]) {
      if (2 === type) {
        needed = true // what it imports may need a copy
        replace(statement, paren, `__import_from(${JSON.stringify(url)})`)
      } else if (-1 === paren) {
        let to = await ready(url_of(id, url))
        needed ||= to !== new URL(id, url).href
        replace(start, end, to) // a copy has no relative imports
      }
    }
    if (!needed) return url
    let copy = blob_url(text + code.slice(at), 'text/javascript')
    copies.set(copy, url)
    return copy
  }

  globalThis.__import_from = base => async id => import(await ready(url_of(id, base)))
  return {
    load: async path => import(await ready(SITE + path)),
    /** With the places where the code is, rather than its copies. */
    plain(text) {
      for (let [copy, url] of copies) text = text.replaceAll(copy, url)
      return text
    },
  }
}

/** What can be sent of an error, or of anything else that was thrown. */
const sendable = (err, plain) => null == err ? {name: 'Error', message: 'threw nothing'} : {
  name: String(err.name ?? 'Error'), message: String(err.message ?? err), stack: err.stack && plain(String(err.stack)),
  cause: null == err.cause ? undefined : sendable(err.cause, plain),
}

/**
 * @param {object} options
 * @param {string} options.vectors   the text of appendix_a.json, or empty without it
 * @param {string} options.chosen   runs only tests with this in their name, in lower case
 * @param {(message: object) => void} post
 * @param {AbortSignal} [signal]   stops it after the test that is running
 */
export async function run_tests({vectors, chosen}, post, signal) {
  let plain = z => z
  try {
    await init()
    let from = loader(vectors || '[]')
    plain = from.plain
    let {walk} = await from.load('test/harness.js')
    let tests = [...walk(await from.load('test/all.js'))].map(([path, fn], i) => ({
      i, fn, name: path.join(' › '),
      info: {path, slow: !!fn.slow, skip: fn.skip || !vectors && 'RFC 8949 Appendix A' === path[0] && 'needs the examples from GitHub'},
    }))
    post({tests: tests.map(({info}) => info)})

    tests = tests.filter(({name}) => name.toLowerCase().includes(chosen))
    let drawn = performance.now()
    for (let slow of [false, true]) for (let {i, fn, info: {skip}} of tests.filter(z => slow === z.info.slow)) {
      let outcome = skip ? 'skip' : 'pass', err
      if (!skip) try { await fn() } catch (e) { outcome = 'fail'; err = sendable(e, plain) }
      post({i, outcome, err})
      if (performance.now() - drawn > 40) { // let the page show how far it is, and notice a click
        await new Promise(ok => setTimeout(ok))
        drawn = performance.now()
      }
      if (signal?.aborted) return
    }
    post({done: true})
  } catch (err) { post({failed: sendable(err, plain)}) }
}

if (globalThis.WorkerGlobalScope && globalThis instanceof WorkerGlobalScope)
  onmessage = ({data}) => run_tests(data, z => postMessage(z))
