import { _u8, _safe, I } from './codec_common.js'
import { cbor_cursor, r_head, rdr_with, scan, cbor_explain } from './decoder_core.js'

/** @import { CBOR_Error } from './decoder_core.js' */

// CBOR as diagnostic notation (RFC 8949 §8, RFC 8610 appendix G), for people to read.
//
//     diag(encode([1, {a: 2.5}]))    // [1, {"a": 2.5}] /end of item 1, bytes 0..10/
//
// All of it is made by `iter_diag`, as tokens; the others only add colors. Nothing here
// recurses, and time and output stay in proportion to the input, whatever its nesting.

/**
 * @typedef {'number' | 'text' | 'bytes' | 'literal' | 'tag' | 'embed' | 'encoding' | 'punct' | 'space' | 'comment' | 'error'} CBOR_DiagKind
 *   What a token shows. `literal` is false, true, null, undefined and `simple(n)`; `tag` a
 *   tag number; `embed` the `<<` and `>>` around embedded CBOR; `encoding` an indicator,
 *   as `_` or `_1`; `space` also has every line break, and the indentation after it.
 * @typedef {[kind: CBOR_DiagKind, text: string, i0?: number]} CBOR_DiagToken
 *   `i0` is where the item starts that it belongs to: a comma belongs to its array or map, and all of embedded
 *   CBOR to the byte string. What is said about a whole item, or an error, has none.
 * @typedef {{[n: number | string]: string} | ReadonlyMap<number | bigint, string>} CBOR_TagTable
 *   Descriptions by tag number. In a Map, numbers above 2**53 - 1 are looked up as a bigint.
 * @typedef {{
 *   start?: number,
 *   tags?: CBOR_TagTable,
 *   width?: number,
 *   max_bytes?: number | null,
 * }} CBOR_DiagOptions
 *   - `start`: index in the input to start at, by default 0.
 *   - `tags`: descriptions to print before tag numbers, by default none; see `diag_tags`.
 *   - `width`: columns that an array, map or embedded CBOR must fit in to stay on one line,
 *     by default 80.
 *   - `max_bytes`: byte strings longer than this are shortened, by default 64. Infinity, or
 *     an explicit null or undefined, prints them in full.
 */


//////////////////////////////////////////////////////
// Text that is safe to print

/**
 * A comment, which has no escape for its own end: `/` becomes U+2215, that looks like it.
 * @type {(s: string) => string}
 */
const _comment = s => `/${_safe(s).replaceAll('/', '\u2215')}/`

/** @type {(n: number) => string} */
const _count = n => `${n} byte${1 === n ? '' : 's'}`

/**
 * A float, always with a fraction, to tell it from an integer: 1.0, -0.0, 1.0e+300.
 * @type {(v: number) => string}
 */
const _float = v => (Object.is(v, -0) ? '-0' : `${v}`).replace(/^-?\d+(?![\d.])/, '$&.0')


//////////////////////////////////////////////////////
// Layout

// What a token does in the layout, besides its text
const OPEN = 1, CLOSE = 2 // first and last token of a group: on one line if it fits
const BREAK = 3, BREAK_END = 4 // the space where a group is broken; the last is before CLOSE
const MAX_INDENT = 64 // else output is quadratic in the depth of nesting

/** @typedef {[kind: CBOR_DiagKind, text: string, i0: number, op?: number, end?: number]} DocToken */

/**
 * Chooses which groups are broken over lines.
 * @param {DocToken[]} doc
 * @param {number} width
 * @returns {Generator<CBOR_DiagToken, void, unknown>}
 */
function * _layout(doc, width) {
  // A group must fit with all up to the next possible break, as the comma after it.
  // One that is never closed, by an error inside, has no `end`, and is always broken.
  let /** @type {DocToken[]} */ open = [], /** @type {DocToken[]} */ closed = []
  let pos = 0
  let measure = () => { for (let t of closed) t[4] = pos; closed = [] }
  for (let t of doc) {
    let op = t[3]
    if (OPEN === op) open.push(t)
    else if (CLOSE === op) closed.push(/** @type {DocToken} */ (open.pop()))
    else if (op) measure() // BREAK or BREAK_END
    pos += t[1].length
  }
  measure()

  let /** @type {boolean[]} */ broken = []
  let depth = 0, col = 0
  pos = 0
  for (let [kind, text, i0, op, end=Infinity] of doc) {
    let len = text.length
    if (OPEN === op) {
      let is_broken = col + end - pos > width
      broken.push(is_broken)
      if (is_broken) depth++
    } else if (CLOSE === op) {
      if (broken.pop()) depth--
    }
    pos += len
    if (op && op > CLOSE && broken.at(-1)) {
      text = '\n' + ' '.repeat(Math.min(MAX_INDENT, 2*(BREAK === op ? depth : depth-1)))
      col = text.length - 1
    } else col += len
    if (text) yield [kind, text, i0]
  }
}


//////////////////////////////////////////////////////
// Items

// Kinds of items by their `maj` from `scan`: major types, or as here
/** @type {{[maj: string]: number}} */
const _kinds = {uint: 0, nint: 1, bytes: 2, text: 3, array: 4, map: 5, tag: 6, simple: 7, literal: 8, float: 9}
const LITERAL = 8, FLOAT = 9

// Keeps the chunks of a string, as joining them would copy one that is only shown
const _r_chunks = /* @__PURE__ */ rdr_with({tag: I, text: I, bytes: I})

/**
 * As `scan`, but empties each container as it goes, to not keep the whole item in memory: its
 * value has at most the last of what is inside.
 * @param {Uint8Array} u8
 * @param {number} i where the item starts
 */
function * _scan(u8, i) {
  let /** @type {{i0: number, z?: any[]}[]} */ open = []
  for (let e of scan(_r_chunks, u8, i)) {
    let top = open.at(-1)
    if (top?.z) top.z.length = 0 // has what completed before `e`
    if (e.z) open.push(e)
    else if (top?.i0 === e.i0) open.pop() // `e` is its end
    yield e
  }
}

/**
 * Whether `u8` is one or more complete items.
 * @type {(u8: Uint8Array) => boolean}
 */
function _is_cbor(u8) {
  let i = 0
  try {
    while (i < u8.length)
      for (let e of _scan(u8, i)) i = e.i1
  } catch (err) {
    if (undefined === /** @type {any} */ (err).i0) throw err
    return false
  }
  return i > 0
}

/**
 * Indicator of how the header at `i` was encoded: `_` for an indefinite length, `_0` to
 * `_3` when its argument is wider than needed, else empty.
 * @type {(u8: Uint8Array, i: number) => string}
 */
function _encoding(u8, i) {
  let w = (u8[i] & 31) - 24
  return w < 0 ? '' : w > 3 ? '_'
    : r_head(cbor_cursor(u8, i))[1] < (w ? 2 ** (4 << w) : 24) ? `_${w}` : ''
}

/**
 * Prints one item, however deeply nested, as tokens for `_layout`.
 * @param {Uint8Array} u8
 * @param {number} i where the item starts
 * @param {CBOR_DiagOptions} opts
 * @returns {[doc: DocToken[], i1: number, err?: CBOR_Error]} `i1` is where the item ends;
 *   with `err`, `doc` has what was read before it
 */
function _item(u8, i, opts) {
  let {tags} = opts, max = 'max_bytes' in opts ? opts.max_bytes ?? Infinity : 64
  let /** @type {DocToken[]} */ doc = []
  /** @type {(kind: CBOR_DiagKind, text: string, op?: number) => void} */
  let put = (kind, text, op) => { if (text || op) doc.push([kind, text, outer.length ? outer[0][4] : at, op]) }
  let at = i // the item that is printed

  // Open containers: `n` counts the items so far, and `pad` is inside the brackets. A string
  // in chunks has `chunks`, as its end is of the same kind as these, and starts at `i0` too
  let /** @type {{m: number, n: number, pad: string, tag?: any, i0: number, chunks?: boolean}[]} */ stack = []
  let next_item = () => { // what comes between items
    let top = stack.at(-1)
    if (!top || 6 === top.m) return
    let n = top.n++
    at = top.i0
    if (5 === top.m && n & 1) return put('punct', ': ')
    if (n) put('punct', ',')
    put('space', n ? ' ' : top.pad, BREAK)
  }
  let close = (/** @type {CBOR_DiagKind} */ kind, /** @type {string} */ text) => {
    let {n, pad, i0} = /** @type {any} */ (stack.pop())
    at = i0
    if (n) put('space', 'embed' === kind ? pad : '', BREAK_END) // [_ 1] and << 1 >>
    else put('space', pad) // [_ ]
    put(kind, text, CLOSE)
  }

  // Embedded CBOR is scanned on its own, in place of the byte string; `outer` has what to
  // return to after it
  let /** @type {[u8: Uint8Array, i: number, it: ReturnType<typeof _scan>, enc: string, i0: number][]} */ outer = []
  let it = _scan(u8, i)
  for (;;) {
    let r
    try { r = it.next() }
    catch (err) { // never inside embedded CBOR, which was checked
      if (undefined === /** @type {any} */ (err).i0) throw err
      next_item()
      return [doc, i, /** @type {CBOR_Error} */ (cbor_explain(err, u8))]
    }

    if (r.done) {
      if (!outer.length) return [doc, i]
      if (i < u8.length) it = _scan(u8, i) // the next item in the same bytes
      else {
        let enc
        close('embed', '>>')
        ;[u8, i, it, enc] = /** @type {any} */ (outer.pop())
        put('encoding', enc)
      }
      continue
    }

    // ten times the kind at the start of a container, where `maj` has '0' appended
    let {maj, i0, v, z, n: tag} = r.value, m = z ? 10*_kinds[maj.slice(0, -1)] : _kinds[maj]
    i = r.value.i1
    if (4 === m) close('punct', ']')
    else if (5 === m) close('punct', '}')
    else if (6 === m) { at = i0; stack.pop(); put('punct', ')') }
    else if (m < 4 && stack.at(-1)?.chunks && i0 === stack.at(-1)?.i0) close('punct', ')')
    else {
      let in_tag = stack.at(-1)?.tag
      let enc = FLOAT === m ? '' : _encoding(u8, i0)
      next_item()
      at = i0

      if (60 === m) {
        let about = _describe(tags, /** @type {number | bigint} */ (tag))
        // before the number, which else reads as a value
        put('comment', _comment(about ? `tag: ${about}` : 'tag'))
        put('space', ' ')
        put('tag', `${tag}`)
        put('encoding', enc)
        put('space', ' ')
        put('punct', '(')
        stack.push({m: 6, n: 0, pad: '', tag, i0})
        continue
      }
      if (20 === m || 30 === m) {
        if (0xff === u8[i]) { // no chunks: (_ ) would not tell bytes from text
          put(20 === m ? 'bytes' : 'text', 20 === m ? "''" : '""')
          put('encoding', enc)
          it.next() // its end, with nothing more to print
          i++
          continue
        }
        put('punct', '(', OPEN)
        put('encoding', enc)
        stack.push({m: m/10, n: 0, pad: ' ', i0, chunks: true})
        continue
      }
      if (m > 9) {
        put('punct', 40 === m ? '[' : '{', OPEN)
        put('encoding', enc)
        stack.push({m: m/10, n: 0, pad: enc && ' ', i0})
        continue
      }
      if (2 === m && 24 === in_tag && _is_cbor(v)) {
        put('embed', '<<', OPEN)
        put('space', ' ')
        put('comment', _comment(`embedded CBOR, ${_count(v.length)}`))
        stack.push({m: 2, n: 0, pad: ' ', i0})
        outer.push([u8, i, it, enc, i0])
        u8 = v; i = 0
        it = _scan(u8, i)
        continue
      }

      if (2 === m) {
        let cut = v.length > max
        put('bytes', cut ? `h'${v.subarray(0, Math.max(0, max)).toHex()}...'` : `h'${v.toHex()}'`)
        put('encoding', enc)
        if (cut) {
          put('space', ' ')
          put('comment', _comment(_count(v.length)))
        }
        continue
      }
      if (FLOAT === m) {
        // `float` of encoder_core.js writes f32 when exact, else f64, and never f16
        let w = u8[i0] & 3
        enc = 1 === w ? '_1' : 3 === w && (v !== v || v === Math.fround(v)) ? '_3' : ''
        put('number', _float(v))
      }
      else if (3 === m) put('text', _safe(JSON.stringify(v)))
      else if (7 === m) put('literal', `simple(${v.simple})`)
      else put(LITERAL === m ? 'literal' : 'number', `${v}`)
      put('encoding', enc)
    }
  }
}

/** @type {(tags: any, n: number | bigint) => string | undefined} */
const _describe = (tags, n) => 'function' === typeof tags?.get ? tags.get(n) : tags?.[`${n}`]


//////////////////////////////////////////////////////
// Diagnostic notation

/**
 * Diagnostic notation of all items in `u8`, from `opts.start` to its end, as tokens to
 * render in your own way: their texts, joined, are the notation. After each item is a
 * comment with its number, from 1, and the bytes it takes, up to but not including the
 * last index. Empty input yields nothing.
 *
 *     for (let [kind, text] of iter_diag(u8)) ...
 *
 * Malformed or truncated input does not throw: the last token is then an `error`, with
 * where and why, after all that was read before it.
 * @param {Uint8Array | ArrayBuffer} u8
 * @param {CBOR_DiagOptions} [opts]
 * @returns {Generator<CBOR_DiagToken, void, unknown>}
 * @throws {TypeError} for input of another type
 * @throws {RangeError} when `opts.start` is not an index in the input, or its end
 */
function * iter_diag(u8, opts={}) {
  let {start: i = 0, width = 80} = opts
  let z = _u8(u8)
  if (!Number.isInteger(i) || i < 0 || i > z.length) throw new RangeError()

  for (let n = 1; i < z.length; n++) {
    let [doc, i1, err] = _item(z, i, opts)
    yield * _layout(doc, width)
    if (err) {
      yield ['error', _comment(`error at byte ${err.i0}: ${err.why}`)]
      return // nothing says where the next item would start
    }

    let more = i1 < z.length
    if (more) yield ['punct', ',']
    yield ['space', ' ']
    yield ['comment', _comment(`end of item ${n}, bytes ${i}..${i1}`)]
    if (more) yield ['space', '\n']
    i = i1
  }
}

/**
 * Diagnostic notation of all items in `u8`, as plain text; see `iter_diag`.
 *
 *     diag(Uint8Array.of(0x82, 1, 0xf5))    // [1, true] /end of item 1, bytes 0..3/
 *     diag(u8, {tags: diag_tags})           // /tag: epoch time/ 1 (1363896240) ...
 *
 * @param {Uint8Array | ArrayBuffer} u8
 * @param {CBOR_DiagOptions} [opts]
 * @returns {string}
 */
function diag(u8, opts) {
  let s = ''
  for (let t of iter_diag(u8, opts)) s += t[1]
  return s
}


//////////////////////////////////////////////////////
// Colors

// Only of the basic 16, so that the theme of the terminal applies, and without those that
// are hard to read on black or white: yellow, blue, white and gray. 1 is bold, 2 faint.
/** @type {{[kind: string]: string}} */
const _ansi = {
  number: '36', text: '32', bytes: '35', literal: '36', tag: '1', embed: '1;35',
  encoding: '2', comment: '2', error: '1;31',
}

// Of medium lightness, for contrast with both a light and a dark background
/** @type {{[kind: string]: string}} */
const _css = {
  number: 'color:#0b7fab', text: 'color:#2e8540', bytes: 'color:#b84fc4', literal: 'color:#0b7fab',
  tag: 'font-weight:bold', embed: 'color:#b84fc4;font-weight:bold',
  encoding: 'color:#808080', comment: 'color:#808080', error: 'color:#e0403c;font-weight:bold',
}

/**
 * As `diag`, with ANSI colors for a terminal. Always colored: checks neither for a
 * terminal nor NO_COLOR, unlike `diag_log`.
 * @param {Uint8Array | ArrayBuffer} u8
 * @param {CBOR_DiagOptions} [opts]
 * @returns {string}
 */
function diag_ansi(u8, opts) {
  let s = ''
  for (let [kind, text] of iter_diag(u8, opts)) {
    let sgr = _ansi[kind]
    s += sgr ? `\x1b[${sgr}m${text}\x1b[0m` : text
  }
  return s
}

const MAX_RUNS = 10000 // at 2 arguments each: Safari allows 65536 in a call, others about twice that

/**
 * As `diag`, as arguments for `console.log` that color it in the console of a browser. After
 * 10000 changes of color, the rest is plain.
 *
 *     console.log(...diag_console(u8))
 *
 * @param {Uint8Array | ArrayBuffer} u8
 * @param {CBOR_DiagOptions} [opts]
 * @returns {string[]} the format, and then a style and a text for each `%c%s` in it. No
 *   text is in the format itself, where a `%` would be read as a directive
 */
function diag_console(u8, opts) {
  let /** @type {string[]} */ args = [], css, runs = 0
  for (let [kind, text] of iter_diag(u8, opts)) {
    let use = runs < MAX_RUNS ? _css[kind] ?? '' : ''
    if (runs && ('space' === kind || use === css)) args[args.length-1] += text
    else {
      args.push(css = use, text)
      runs++
    }
  }
  return ['%c%s'.repeat(runs), ...args]
}

/**
 * Logs `diag` to the console, with colors where they work: by `diag_console` in browsers,
 * and else by `diag_ansi`, if the output is a terminal and NO_COLOR is not set.
 * @param {Uint8Array | ArrayBuffer} u8
 * @param {CBOR_DiagOptions} [opts]
 * @returns {void}
 */
function diag_log(u8, opts) {
  let p = /** @type {any} */ (globalThis).process
  if (!p?.stdout) console.log(...diag_console(u8, opts))
  else console.log((p.stdout.isTTY && !p.env?.NO_COLOR ? diag_ansi : diag)(u8, opts))
}


//////////////////////////////////////////////////////
// Tags

/**
 * Short descriptions of common tags, from the IANA registry, for `opts.tags`. To add your
 * own: `{...diag_tags, 1234: 'my tag'}`.
 * @type {{[n: number]: string}}
 */
const diag_tags = {
  0: 'date and time string',
  1: 'epoch time',
  2: 'unsigned bignum',
  3: 'negative bignum',
  4: 'decimal fraction',
  5: 'bigfloat',
  16: 'COSE_Encrypt0',
  17: 'COSE_Mac0',
  18: 'COSE_Sign1',
  19: 'COSE_Countersignature',
  21: 'expected as base64url',
  22: 'expected as base64',
  23: 'expected as base16',
  24: 'encoded CBOR',
  25: 'string reference',
  28: 'shareable value',
  29: 'reference to shared value',
  30: 'rational number',
  32: 'URI',
  33: 'base64url',
  34: 'base64',
  35: 'regular expression',
  36: 'MIME message',
  37: 'UUID',
  38: 'language-tagged string',
  40: 'row-major array',
  41: 'homogeneous array',
  42: 'IPLD CID',
  52: 'IPv4',
  54: 'IPv6',
  61: 'CBOR Web Token',
  63: 'encoded CBOR sequence',
  64: 'uint8 array',
  65: 'uint16 BE array',
  66: 'uint32 BE array',
  67: 'uint64 BE array',
  68: 'uint8 clamped array',
  69: 'uint16 LE array',
  70: 'uint32 LE array',
  71: 'uint64 LE array',
  72: 'int8 array',
  73: 'int16 BE array',
  74: 'int32 BE array',
  75: 'int64 BE array',
  77: 'int16 LE array',
  78: 'int32 LE array',
  79: 'int64 LE array',
  80: 'float16 BE array',
  81: 'float32 BE array',
  82: 'float64 BE array',
  83: 'float128 BE array',
  84: 'float16 LE array',
  85: 'float32 LE array',
  86: 'float64 LE array',
  87: 'float128 LE array',
  96: 'COSE_Encrypt',
  97: 'COSE_Mac',
  98: 'COSE_Sign',
  100: 'days since 1970-01-01',
  110: 'relative OID',
  111: 'OID',
  112: 'private enterprise OID',
  256: 'string reference namespace',
  258: 'set',
  259: 'map with keys of any type',
  275: 'map with text keys',
  1001: 'extended time',
  1002: 'duration',
  1003: 'time period',
  1004: 'date string',
  1040: 'column-major array',
  55799: 'self-described CBOR',
}

export {
  diag, diag_ansi, diag_console, diag_log,
  iter_diag, diag_tags,
}
