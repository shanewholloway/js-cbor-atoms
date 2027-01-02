// The worker that run.js starts, for one module, or for the examples of a page of docs/. It sends each result as text or
// bytes, as a worker can't send every object, and in limited amounts, as the code may give results without end.

const MAX_ITEMS = 100 // of an iterator, and lines of the console
const MAX_SENT = 400 // messages
const MAX_TEXT = 20_000 // characters

const clip = text => text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text
const is_bytes = v => v instanceof Uint8Array || v instanceof ArrayBuffer

//////////////////////////////////////////////////////
// Values as text, much like the console of a browser

const is_name = /^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u

function show(value, max = 500) {
  let left = max // items, in all of it

  // `[open, items, close]` on one line, when they fit
  function box(open, items, close, pad) {
    if (!items.length) return open + close
    let line = items.join(', ')
    if (open.length + line.length + pad.length < 72 && !line.includes('\n')) return open + line + close
    return `${open}\n${items.map(z => `${pad}  ${z},\n`).join('')}${pad}${close}`
  }
  function take(iterable, fn) {
    let z = []
    for (let v of iterable) {
      if (--left < 0) { z.push('…'); break }
      z.push(fn(v))
    }
    return z
  }

  function any(v, pad, depth) {
    if ('string' === typeof v) return JSON.stringify(clip(v))
    if ('bigint' === typeof v) return `${v}n`
    if ('function' === typeof v) return `${/^class\b/.test(v) ? 'class' : 'function'} ${v.name}`
    if (Object.is(v, -0)) return '-0'
    if (null === v || 'object' !== typeof v) return String(v)
    if (v instanceof Date) return isNaN(v) ? 'Invalid Date' : v.toISOString()
    if (v instanceof URL) return `URL ${v.href}`
    if (v instanceof Error) return v.message ? `${v.name}: ${v.message}` : v.name

    let kind = v.constructor?.name ?? 'Object'
    if (depth > 8) return `${kind} …`
    let sub = z => any(z, `${pad}  `, depth + 1)
    if (Array.isArray(v)) return box('[', take(v, sub), ']', pad)
    if (ArrayBuffer.isView(v) && !(v instanceof DataView)) return box(`${kind} [`, take(v, sub), ']', pad)
    if (v instanceof Set) return box(`${kind} {`, take(v, sub), '}', pad)
    if (v instanceof Map) return box(`${kind} {`, take(v, ([k, z]) => `${sub(k)} => ${sub(z)}`), '}', pad)
    return box('Object' === kind ? '{' : `${kind} {`,
      take(Object.keys(v), k => `${is_name.test(k) ? k : JSON.stringify(k)}: ${sub(v[k])}`), '}', pad)
  }
  return clip(any(value, '', 0))
}

const is_iterator = v => 'function' === typeof v?.next && (v[Symbol.asyncIterator] || v[Symbol.iterator])

async function result(name, value) {
  value = await value
  if (is_bytes(value)) return { name, bytes: new Uint8Array(value).slice() }
  if ('string' === typeof value) return { name, text: clip(value) }
  if (is_iterator(value)) {
    let items = []
    for await (let v of value) {
      if (items.push(v) >= MAX_ITEMS) return { name, text: show(items), note: `the first ${MAX_ITEMS} items` }
    }
    value = items
  }
  return { name, text: show(value) }
}

//////////////////////////////////////////////////////
// Running

// What the code could use to keep the page busy, faster than that can stop it: each message, line of the console and
// uncaught error is work for the page. So it gets none of these, and what is sent for it has a limit.
const post = globalThis.postMessage.bind(globalThis)
delete globalThis.postMessage
delete globalThis.Worker // has all of them again

let sent = 0, example // the one that runs, if it is one of docs/, as `{i, url}`
function send(z) {
  if (++sent > MAX_SENT) return
  if (example) z.i = example.i
  post(MAX_SENT === sent ? { i: example?.i, error: 'Too much to show: the rest is left out' } : z, z.bytes ? [z.bytes.buffer] : [])
}

let lines = 0
function log(first, ...args) {
  if (++lines > MAX_ITEMS) return
  if ('string' === typeof first && args.length) // `%c` takes a style, which is not shown
    first = first.replace(/%[cs]/g, z => { let v = args.shift(); return '%s' === z ? String(v) : '' })
  send({ log: clip([first, ...args].map(v => 'string' === typeof v ? v : show(v)).join(' ').replace(/\x1b\[[\d;]*m/g, '')), // without colors
    more: lines === MAX_ITEMS, line: example && line_in(new Error, example.url) })
}
for (let kind of Object.keys(console)) if ('function' === typeof console[kind]) console[kind] = () => {}
for (let kind of ['log', 'info', 'debug', 'warn', 'error', 'trace', 'dir', 'table', 'group']) console[kind] = log
console.assert = (ok, ...args) => { if (!ok) log('Assertion failed', ...args) }

/** The URL that `id` stands for, as no import map applies here: `imports` has that of the page, with full URLs. */
function url_of(id, base, imports) {
  if (/^\.{0,2}\//.test(id)) return new URL(id, base).href
  let [name, url] = imports.filter(([name]) => name.endsWith('/') ? id.startsWith(name) : id === name)
    .sort(([a], [b]) => b.length - a.length)[0] ?? [] // the longest name goes first
  if (name) return url + id.slice(name.length)
  if (URL.canParse(id)) return id
  throw new TypeError(`Cannot find '${id}'`)
}

/** The line of the module at `url` that an error came from, if the engine tells. */
const line_in = (err, url) => +(String(err.stack).split(`${url}:`)[1]?.match(/^\d+/)?.[0] ?? 0) || undefined

function failed(err, url) {
  let is_error = err instanceof Error
  let line = is_error ? err.fileName === url && 'SyntaxError' === err.name ? err.lineNumber : line_in(err, url) : undefined
  let text = is_error && 'cbor' === err.message && 'i0' in err ? `cbor, at byte ${err.i0}` : err?.message
  send({
    error: clip(!is_error ? `Thrown: ${show(err)}` : text ? `${err.name}: ${text}` : String(err.name)),
    is_syntax: is_error && 'SyntaxError' === err.name, line,
    stack: is_error && !text ? clip(String(err.stack)) : undefined, // for errors of the library
  })
}

const FLUSH = {}, later = globalThis.setTimeout
let flushed
/**
 * Waits until the rejections that nothing handles have been told of, so that they count for the code that made them: the browser
 * tells of these in a task of its own, in order, so one of ours comes after them. What a timer or a request does later still escapes.
 */
async function late_errors() {
  await new Promise(ok => later(ok)) // once the code has nothing left to do at once
  await new Promise(ok => { flushed = ok; Promise.reject(FLUSH) })
}

/** Runs the blocks of test/doctest.js, each with its `url`. */
async function run_all(blocks) {
  let { run_blocks } = await import('../test/doctest.js')
  await run_blocks(blocks, ({ url }) => import(url), {
    start(block) {
      example = { i: blocks.indexOf(block), url: block.url }
      sent = lines = 0 // the limits are for each
      send({ start: true })
    },
    result(_, { at }, { ok, got }) { send({ line: at, ok, got: clip(got) }) },
    async end(_, { failed: is_bad, err, needs }) {
      if (needs) send({ error: `This needs example ${blocks.indexOf(needs) + 1}, which failed` })
      else if (is_bad) failed(err, example.url)
      await late_errors()
      post({ i: example.i, end: true }) // whatever was sent before
    },
  })
}

onmessage = async ({ data: { url, names, blocks, base, imports } }) => {
  addEventListener('unhandledrejection', ev => {
    ev.preventDefault()
    FLUSH === ev.reason ? flushed() : failed(ev.reason, example?.url ?? url)
  })
  addEventListener('error', ev => { ev.preventDefault(); failed(ev.error, example?.url ?? url) })
  // what run.js puts in place of `import` where that is called; async, so that it rejects, as that does
  globalThis.__import = async (id, options) => import(url_of(`${id}`, base, imports), options)
  try {
    if (blocks) {
      await run_all(blocks)
      return post({ done: true })
    }
    let module = await import(url)
    // a namespace is sorted by name; `names` has the order of the source
    let order = name => (names.indexOf(name) + 1) || Infinity
    for (let name of Object.keys(module).sort((a, b) => order(a) - order(b) || 0))
      send(await result(name, module[name]))
  } catch (err) { failed(err, url) }
  await late_errors()
  post({ done: true })
}
