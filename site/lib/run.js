// Runs a module in a worker, so that code without an end can be stopped. What it exports is its result. Or the examples of a
// page of docs/, whose results are those of their statements.
import { module_of } from '../test/doctest.js'
import { resolve, short, source_of } from './shake.js'

const MAX_MESSAGES = 1000 // more than runner.js sends for one module

/** The import map of the page, with full URLs, as it does not apply in a worker. */
const IMPORTS = Object.keys(JSON.parse(document.querySelector('script[type=importmap]').textContent).imports)
  .map(name => [name, import.meta.resolve(name)])

/**
 * The code for a worker: each import has its full URL, and each call of `import` is one of `__import`, in runner.js,
 * which finds that when it is called. And the names of what it exports, in order. Lines stay where they are.
 * Modules that the code imports are not changed, so those must import by relative names, as the library does.
 */
async function for_worker(code, base) {
  let { init, parse } = await import('es-module-lexer/minimal') // on the first run
  await init()
  let imports, exports
  try { [imports, exports] = parse(code) }
  catch { return { code, names: [] } } // running it tells what is wrong, and where

  let urls = new Set(), ready = '', at = 0
  const replace = (from, to, text) => { ready += code.slice(at, from) + text; at = to }
  for (let { n: name, t: type, s: start, e: end, ss: statement, d: paren } of imports) {
    if (2 === type) replace(statement, paren, '__import')
    else if (-1 === paren) { // not by a call, nor `import.meta`
      let url = resolve(name, base)
      urls.add(url)
      replace(start - 1, end + 1, JSON.stringify(url)) // with its quotes
    }
  }
  // a browser does not say which import it was that failed
  await Promise.all([...urls].map(source_of))
  return { code: ready + code.slice(at), names: exports.map(z => z.n) }
}

const blob_url = code => URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))

/** The line of a syntax error, which Chrome tells only for a script of the page. Runs none of `code`. */
function syntax_line(code) {
  let url = blob_url(`throw 0;${code}`), line
  let script = Object.assign(document.createElement('script'), { type: 'module', src: url })
  let on_error = ev => {
    if (ev.filename !== url) return
    ev.preventDefault() // not for the console
    if (/SyntaxError/.test(ev.message)) line = ev.lineno
    end() // Safari has no other event then
  }
  let { promise, resolve: end } = Promise.withResolvers()
  script.onload = script.onerror = end
  addEventListener('error', on_error)
  document.head.append(script)
  return promise.then(() => {
    removeEventListener('error', on_error)
    script.remove()
    URL.revokeObjectURL(url)
    return line
  })
}

/** The line of the library that threw, as its errors have no message: the reason is there, often in a comment. */
async function library_line(stack) {
  for (let [, url, n] of stack.matchAll(/(https?:[^\s()]+?):(\d+):\d+/g)) {
    if (short(url) === url) return // of the code itself
    let line = (await source_of(url)).split('\n')[n - 1]?.trim()
    if (line && !/^(export )?const \w+ = .*\bthrow\b/.test(line)) return `${short(url)}: ${line}`
  }
}

/**
 * @typedef {{name: string, bytes: Uint8Array}} Bytes   an export
 * @typedef {{name: string, text: string, note?: string}} Text   any other export
 * @typedef {{log: string, more: boolean}} Log   a line for the console; `more` for the last that is sent
 * @typedef {{error: string, line?: number, why?: string}} Failure   `why` is the line of the library that threw
 *
 * @param {string} code   an ES module
 * @param {object} options
 * @param {string} [options.url]   where it is, for its relative imports
 * @param {number} [options.timeout]   in milliseconds
 * @param {AbortSignal} [options.signal]   stops it
 * @param {(z: Bytes | Text | Log | Failure) => void} options.on_result   called for each, as it comes
 * @returns {Promise<void>}   when it has ended, or was stopped; never rejects
 */
export async function run(code, { url = document.baseURI, timeout = 5000, signal, on_result }) {
  let ready
  try { ready = await for_worker(code, url) }
  catch (err) { return on_result({ error: err.message }) }
  if (signal?.aborted) return

  let module_url = blob_url(ready.code)
  await start({ url: module_url, names: ready.names, base: url }, { timeout, signal, on_result, code_of: () => ready.code })
  URL.revokeObjectURL(module_url)
}

/**
 * Runs the blocks of test/doctest.js, in order, in one worker, as they may share objects.
 * @param {import('../../test/doctest.js').Block[]} blocks   each with the lines of its own, from 1
 * @param {object} options
 * @param {number} [options.timeout]   in milliseconds, for each of them
 * @param {AbortSignal} [options.signal]   stops it
 * @param {(z: {i: number} & ({start: true} | {end: true} | {line: number, ok: boolean, got: string} | Log | Failure)) => void} options.on_result
 *   `i` is the index of the block
 * @returns {Promise<void>}   as that of `run`
 */
export async function run_examples(blocks, { timeout = 5000, signal, on_result }) {
  let codes = [], urls = new Map()
  for (let block of blocks) {
    let code
    try { ({ code } = await for_worker(module_of(block, z => urls.get(z)), document.baseURI)) }
    catch (err) { code = `throw new TypeError(${JSON.stringify(err.message)})` } // once it is its turn
    codes.push(code)
    urls.set(block, block.url = blob_url(code))
  }
  if (!signal?.aborted) await start({ blocks, base: document.baseURI }, { timeout, signal, on_result, code_of: i => codes[i] })
  for (let url of urls.values()) URL.revokeObjectURL(url)
}

/** Starts the worker with `task`, and waits for its end. `code_of` gives the code, for where a syntax error is. */
async function start(task, { timeout, signal, on_result, code_of }) {
  let worker = new Worker(new URL('./runner.js', import.meta.url), { type: 'module' })
  let { promise, resolve: ended } = Promise.withResolvers(), is_over = false
  const end = error => {
    if (is_over) return
    is_over = true
    worker.terminate() // at once, before its next message
    if (error) on_result({ i, error })
    ended()
  }
  let timer, i, count = 0, last // so that they stay in order
  const start_timer = () => {
    clearTimeout(timer)
    timer = setTimeout(() => end(`Stopped, as it did not end in ${timeout / 1000} seconds`), timeout)
  }
  start_timer()
  const on_abort = () => end()
  signal?.addEventListener('abort', on_abort)

  worker.onmessage = ({ data }) => {
    if (data.start) {
      start_timer()
      count = 0
      i = data.i
    }
    if (++count > MAX_MESSAGES) return end('Stopped, as it sent too much')
    last = Promise.resolve(last).then(async () => {
      if (data.done) return end()
      if (data.is_syntax) data.line ??= await syntax_line(code_of(data.i))
      if (data.stack) data.why = await library_line(data.stack).catch(() => {})
      if (data.error) data.error = short(data.error)
      if (!is_over) on_result(data)
    })
  }
  worker.onerror = ev => end(ev.message || 'The worker failed')
  worker.postMessage({ ...task, imports: IMPORTS })

  await promise
  clearTimeout(timer)
  signal?.removeEventListener('abort', on_abort)
}
