// What the elements show, as data: every entry that `scan` reads, where it is, what contains it,
// and texts about it. Needs no browser.
import { _safe, I } from '../codec_common.js'
import { scan, cbor_explain, r_any_std } from '../decoder_core.js'
import { bytes_of_text, hex_of, hex2, offset, plural } from './bytes_text.js'

/** @import { CBOR_ScanEvent, CBOR_Error } from '../decoder_core.js' */
/** @import { CBOR_TagTable } from '../decode_diag.js' */

/**
 * @typedef {{
 *   kind: string,
 *   i0: number, i1: number, i_end?: number,
 *   at: number, depth: number, count: number,
 *   parent: ScanRow | null,
 *   role: string, step: string,
 *   key?: ScanRow,
 *   start?: ScanRow, end?: ScanRow,
 *   why?: string,
 *   v?: any, z?: any[], n?: number | bigint,
 * }} ScanRow
 *   An event of `scan`. `kind` is its `maj` without the '0', or 'error', which has `why`. `at` is its index in
 *   `rows`, `count` the items inside so far, and `parent` what contains it, where it has `role`; `step` is that
 *   as a part of a path. The end of a container is a row with its `start`, and that has this as `end`, and where in `i_end`.
 */

// Builds only keys and strings: nothing shows the value of a container
const _r_rows = /* @__PURE__ */ r_any_std.with({map: I, tag: I})

/**
 * The events of each item in `u8`, and last, any error. `scan` reads a single item, so another starts where it
 * ended: together they are a CBOR sequence (RFC 8742).
 * @param {Uint8Array} u8
 * @returns {Generator<CBOR_ScanEvent & {why?: string}, void, unknown>}
 */
function * _scan_all(u8) {
  for (let i = 0; i < u8.length;) {
    try {
      for (let e of scan(_r_rows, u8, i)) { // the end of a string in chunks shows them joined
        yield e
        i = e.i1
      }
    } catch (err) {
      let {i0, i1, why} = /** @type {CBOR_Error} */ (cbor_explain(err, u8))
      if (!why) throw err // not about the input
      yield {maj: 'error', i0, i1: Math.min(Math.max(i1, i0+1), u8.length), why} // at least a byte to show
      return
    }
  }
}

/** Reads `u8` in steps, as asked, so that large input does not have to be read at once. */
export class ScanRows {
  /** @param {Uint8Array} u8 */
  constructor(u8) {
    this.u8 = u8
    /** @type {ScanRow[]} */
    this.rows = []
    this.i1 = 0 // where reading stopped
    this.done = !u8.length
    this._events = _scan_all(u8)
    /** @type {ScanRow | null} the innermost open container */
    this._box = null
    this._nth = 0 // complete items at the top
    // Rows by the first byte of their own, in order. An end has one only when that is a break.
    /** @type {{i: number, row: ScanRow}[]} */
    this._owners = []
  }

  /**
   * Reads up to `max` more events.
   * @param {number} max
   */
  read(max) {
    while (!this.done && max-- > 0) {
      let {done, value: e} = this._events.next()
      if (done || !e) { this.done = true; break }
      let row = this._row_of(e)
      row.at = this.rows.push(row) - 1
      this.i1 = e.i1
      if (!row.start) this._owners.push({i: row.i0, row})
      else if (undefined === row.start.n) this._owners.push({i: row.i1-1, row})
      this.done = 'error' === row.kind || !this._box && e.i1 >= this.u8.length
    }
  }

  /**
   * The row that read the byte at `i`, if any did yet. Of CBOR that is cut off, the error may be at its end, with no byte.
   * @param {number} i
   * @returns {ScanRow | undefined}
   */
  at_byte(i) {
    let last = this.rows.at(-1)
    if (last?.why && i === last.i0) return last
    if (!(i >= 0 && i < this.i1)) return
    let lo = 0, hi = this._owners.length // the last owner that starts at or before `i`
    while (hi - lo > 1) {
      let mid = lo + hi >> 1
      if (this._owners[mid].i <= i) lo = mid
      else hi = mid
    }
    return this._owners[lo].row
  }

  /**
   * @param {CBOR_ScanEvent & {why?: string}} e
   * @returns {ScanRow}
   */
  _row_of({maj, ...e}) {
    let box = this._box, is_err = 'error' === maj
    if (box && e.i0 === box.i0 && !is_err) { // only its own end starts where a container does
      box.i_end = e.i1
      this._box = box.parent
      this._complete(box)
      return box.end = {...box, ...e, z: undefined, start: box}
    }
    let row = {...e, kind: e.z ? maj.slice(0, -1) : maj, at: 0, parent: box, depth: box ? box.depth+1 : 0, count: 0, ..._role_in(box, this._nth)}
    if (e.z) this._box = row
    else if (!is_err) this._complete(row)
    return row
  }

  /** @param {ScanRow} row */
  _complete(row) {
    let box = this._box
    if (!box) this._nth++
    else if (0 === box.count++ % 2) box.key = row // used only by maps
  }
}

/** @type {(box: ScanRow | null, nth: number) => {role: string, step: string}} */
function _role_in(box, nth) {
  if (!box) return nth ? {role: `item ${nth+1}`, step: `item ${nth+1}`} : {role: '', step: '$'}
  let {kind, count, key} = box
  if ('array' === kind) return {role: `[${count}]`, step: `[${count}]`}
  if (_is_string(box)) return {role: `chunk ${count}`, step: `.chunk(${count})`}
  if ('tag' === kind) return {role: 'content', step: '.content'}
  return count % 2 && key
    ? {role: 'value', step: `[${key.z ? `${key.kind} key` : _show(key, 40)}]`}
    : {role: 'key', step: `.key(${count/2})`}
}


//////////////////////////////////////////////////////
// Text

/** @param {ScanRow} row */
const _is_string = ({kind}) => 'text' === kind || 'bytes' === kind
/** @param {ScanRow} row */
const _items_in = row => 'map' === row.kind ? plural(row.count >> 1, 'pair') : plural(row.count, _is_string(row) ? 'chunk' : 'item')

/**
 * The value of an entry, as in diagnostic notation (RFC 8949 §8).
 * @param {ScanRow} row
 * @param {number} max bytes or characters
 */
function _show({kind, v}, max) {
  if ('text' === kind) return _safe(JSON.stringify(v.length > max ? v.slice(0, max) + '…' : v))
  if ('bytes' === kind) return `h'${hex_of(v, max)}'`
  if ('simple' === kind) return `simple(${v.simple})`
  return Object.is(v, -0) ? '-0' : String(v)
}

/** A message to show, as this is what someone typed. @type {(why: string) => never} */
const _bad_text = why => { throw new SyntaxError(why) }

/**
 * The same as text that `read_value` reads back as the same kind: a float keeps its `.0`.
 * @param {ScanRow} row   with a value, so not one with others inside
 */
export function write_value(row) {
  let s = _show(row, Infinity)
  return 'float' === row.kind && /^-?\d+$/.test(s) ? s + '.0' : s
}

/**
 * A value as `_show` writes it, or an empty array or map.
 * @param {string} text
 * @returns {{kind: string, v?: any}}
 * @throws {SyntaxError} with a message to show
 */
export function read_value(text) {
  if (/^-?\d+$/.test(text) && '-0' !== text) {
    let v = BigInt(text)
    if (v >= 2n**64n || v < -(2n**64n)) _bad_text('An integer has 64 bits at most')
    return {kind: v < 0n ? 'nint' : 'uint', v}
  }
  if (/^-?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$|^NaN$|^-?Infinity$/.test(text)) {
    let v = Number(text)
    if (/\d/.test(text) && !Number.isFinite(v) || !v && /^[^eE]*[1-9]/.test(text)) _bad_text('Too large or too small for a float')
    return {kind: 'float', v}
  }
  if (/^\[\s*\]$/.test(text)) return {kind: 'array'}
  if (/^\{\s*\}$/.test(text)) return {kind: 'map'}
  let at = ['false', 'true', 'null', 'undefined'].indexOf(text)
  if (at >= 0) return {kind: 'literal', v: [false, true, null, undefined][at]}
  let [, simple, hex] = /^(?:simple\((\d+)\)|h'([^']*)')$/.exec(text) ?? []
  if (simple) {
    let n = Number(simple)
    if (n > 255 || n > 23 && n < 32) _bad_text('A simple value is 0 to 23, or 32 to 255')
    return {kind: 'simple', v: {simple: n}}
  }
  if (undefined !== hex) return {kind: 'bytes', v: bytes_of_text(hex, 'hex')}
  if ('"' === text[0]) {
    let v
    try { v = JSON.parse(text) }
    catch { _bad_text('Not text in "quotes", with \\ before any " or \\ in it') }
    if (!v.isWellFormed()) _bad_text('Half of a surrogate pair is no character')
    return {kind: 'text', v}
  }
  return _bad_text('Not a value, such as 12, 2.0, "text", h\'01ff\', true, null, [] or {}')
}

/** As iter_diag does. @type {(tags: any, n: number | bigint) => string | undefined} */
const _about = (tags, n) => 'function' === typeof tags?.get ? tags.get(n) : tags?.[`${n}`]

/**
 * What a row is, in one line.
 * @param {ScanRow} row
 * @param {number} max bytes or characters of a value
 * @param {CBOR_TagTable | null} [tags] descriptions by tag number
 */
export function describe(row, max, tags) {
  let {kind, z, n, start} = row
  if (row.why) return row.why
  if (start) return `end of ${start.parent ? '' : `${start.role || 'item 1'}: `}${kind}${'tag' === kind ? '' : `, ${_items_in(start)}`}${_is_string(row) ? `: ${_show(row, max)}` : ''}`
  if (!z) return _show(row, max)
  if ('tag' !== kind) return `${kind}(${n ?? '_'})`
  let about = _about(tags, /** @type {number | bigint} */ (n))
  return `tag(${n})${about ? ` ${about}` : ''}`
}

/**
 * Where a row is, from the top: `$["a"][0]`.
 * @param {ScanRow} row
 */
export function path_of(row) {
  let steps = []
  for (let /** @type {ScanRow | null} */ r = row; r; r = r.parent) steps.push(r.step)
  if (steps.length > 40) steps.splice(20, steps.length - 40, ' … ')
  return steps.reverse().join('')
}

/**
 * All there is to say about a row, as pairs of a name and a text.
 * @param {ScanRow} row
 * @param {Uint8Array} u8
 * @param {CBOR_TagTable | null} [tags]
 * @returns {[name: string, text: string][]}
 */
export function details_of(row, u8, tags) {
  let {i0, i1, i_end, kind, z, start, v} = row, b = u8[i0]
  /** @type {(from: number, to: number) => string} */
  let span = (from, to) => `${from} up to ${to} (0x${offset(from)} up to 0x${offset(to)}), ${plural(to - from, 'byte')}`
  /** @type {[string, string][]} */
  let list = [['Path', path_of(row)], [z ? 'Header' : 'Bytes', span(i0, i1)]]
  if (z && i_end) list.push(['With content', span(i0, i_end)])
  if (undefined !== b) list.push(['First byte', `0x${hex2(b)}: major type ${b >> 5}, additional information ${b & 31}`])
  if ('float' === kind) list.push(['Width', `${16 << b - 0xf9} bits`])
  if ('text' === kind && !z && v.length < 1e6) list.push(['Characters', `${[...v].length}`]) // slow for more
  list.push([row.why ? 'Error' : z || start ? 'Entry' : 'Value', describe(row, 1e4, tags)])
  return list
}

/**
 * The result so far, in one line.
 * @param {ScanRows} model
 * @returns {{text: string, is_err?: boolean}}
 */
export function status_of({u8, rows, done, i1, _nth}) {
  let last = rows.at(-1), size = plural(u8.length, 'byte')
  if (!last) return {text: ''}
  if (last.why) return {text: `${size}. Stopped at ${last.i0} (0x${offset(last.i0)}): ${last.why}`, is_err: true}
  if (!done) return {text: `Read ${i1} of ${size} so far`}
  return {text: `${size}, well-formed${_nth > 1 ? `: a sequence of ${_nth} items, which decode() rejects` : ''}`}
}
