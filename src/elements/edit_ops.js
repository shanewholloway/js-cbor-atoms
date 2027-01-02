// What `<cbor-edit>` does to the bytes: each change replaces those of one entry, and the counts in the headers around it, and nothing
// else, so that all else stays as it was written. Needs no browser.
import { as_bytes } from '../decoder_core.js'
import { encode_with, w_bighead, w_bigint, w_bool, w_bytes, w_f16, w_float, w_head, w_null, w_simple, w_text, w_undefined, wh_arr, wh_map } from '../encoder_core.js'
import { bytes_of_text, hex_of } from './bytes_text.js'
import { ScanRows, read_value, write_value } from './scan_rows.js'

/** @import { CBOR_Place } from './linker.js' */
/** @import { ScanRow } from './scan_rows.js' */
/** @import { CBOR_WCursor } from '../encoder_core.js' */

/**
 * @typedef {{i: number, n: number, u8: Uint8Array}} Piece   `u8` in place of the `n` bytes at `i`, as it is before any of a change
 * @typedef {{pieces: Piece[], at: CBOR_Place}} Change   in order, and what is selected after it. There are none if all stays the same
 */

const MAX_TEXT = 0x10000 // bytes to show as text in one line
const MAX_KEYS = 10000 // to look for the same one

/** Why this can't be done, as a message to show. @type {(why: string) => never} */
const _refuse = why => { throw new SyntaxError(why) }

/**
 * Makes a change, with the pieces to undo it, which hold only what it replaced.
 * @param {Uint8Array} u8
 * @param {Piece[]} pieces
 * @returns {{u8: Uint8Array, back: Piece[]}}
 */
export function splice(u8, pieces) {
  let parts = [], back = [], from = 0, shift = 0
  for (let {i, n, u8: z} of pieces) {
    parts.push(u8.subarray(from, i), z)
    from = i + n
    back.push({i: i + shift, n: z.length, u8: new Uint8Array(u8.subarray(i, from))}) // a copy, or it would keep all of `u8`
    shift += z.length - n
  }
  return {u8: as_bytes([...parts, u8.subarray(from)]), back}
}


//////////////////////////////////////////////////////
// Around a row

/**
 * Where an entry ends, with its content. That may not have been read yet; if it is undefined, the input has no end of it.
 * @param {ScanRows} model
 * @param {ScanRow} row
 */
function _end_of(model, row) {
  if (!row.z) return row.i1
  while (undefined === row.i_end && !model.done) model.read(1000)
  return row.i_end
}

/**
 * The row after an entry and its content, if it was read: the next beside it, or where what is around it ends.
 * @type {(model: ScanRows, row: ScanRow) => ScanRow | undefined}
 */
const _next = ({rows}, {z, at, end}) => z ? end && rows[end.at + 1] : rows[at + 1]

/** The same, and reads it. @type {(model: ScanRows, row: ScanRow) => ScanRow | undefined} */
function _after(model, row) {
  if ((row.end ?? row).at + 1 === model.rows.length) model.read(1)
  return _next(model, row)
}

/** What is added or deleted as one: an entry, or the key and the value of a pair. @type {(model: ScanRows, row: ScanRow) => [ScanRow, ScanRow]} */
function _unit_of(model, row) {
  if ('map' !== row.parent?.kind) return [row, row]
  if ('key' === row.role) return [row, /** @type {ScanRow} */ (_after(model, row))]
  let key = model.rows[row.at - 1]
  return [key.start ?? key, row]
}

/** For what needs to know where it ends. @type {(model: ScanRows, row: ScanRow | null) => void} */
function _need_end(model, row) {
  if (row && undefined === _end_of(model, row)) _refuse(`The end of this ${row.kind} was not found`)
}

/** @param {string | undefined} kind */
const _is_string = kind => 'text' === kind || 'bytes' === kind

/** Whether the row stands for bytes of its own: the end of what has a count does not. @param {ScanRow} row */
const _has_bytes = ({start}) => !start || undefined === start.n

/** Those bytes. @type {(row: ScanRow) => [from: number, to: number]} */
const _own = ({i0, i1, start}) => [start ? i1 - 1 : i0, i1]

/**
 * The header of an array or map with `d` more items or pairs. If it was written longer than needed, it stays that long.
 * @type {(u8: Uint8Array, box: ScanRow | null, d: number) => Piece[]}
 */
function _recount(u8, box, d) {
  if (undefined === box?.n) return [] // it ends at a break, or is a sequence
  let {i0, i1} = box, was = Number(box.n), n = was + d, old = u8.subarray(i0, i1)
  let head = (/** @type {number} */ n) => encode_with(c => w_head(c, old[0] >> 5, n))
  let z = head(n)
  if (old.length > head(was).length && old.length > z.length) {
    z = new Uint8Array(old)
    for (let i = z.length; --i; n /= 256) z[i] = n // the lowest 8 bits, as in w_head
  }
  return [{i: i0, n: old.length, u8: z}]
}

/** @type {(pieces: Piece[]) => number} */
const _growth = pieces => pieces.reduce((sum, {n, u8}) => sum + u8.length - n, 0)


//////////////////////////////////////////////////////
// Text of a field

/** Whether it is text that is not UTF-8: as text it would be written otherwise, with a U+FFFD. @type {(model: ScanRows, row: ScanRow) => boolean} */
function _is_bad_text({u8}, {kind, i0, i1, v}) {
  if ('text' !== kind || !v.includes('\ufffd')) return false
  let info = u8[i0] & 31
  try { new TextDecoder('utf-8', {fatal: true}).decode(u8.subarray(i0 + 1 + (info < 24 ? 0 : 1 << info-24), i1)) }
  catch { return true }
  return false
}

/**
 * What the field of a row begins with: text that `change` reads, and that stands for the bytes as they are. Undefined if that is too
 * long to show.
 * @param {ScanRows} model
 * @param {ScanRow} row
 * @returns {string | undefined}
 * @throws {SyntaxError} with a message to show, where there is nothing to change
 */
export function text_of(model, row) {
  let {kind, i0, n, z, start, why} = row
  if (!_has_bytes(row)) _refuse(`The end of this ${kind} is not written: its header says where it is`)
  if ('tag' === kind) return `tag(${n})`
  let end = _end_of(model, row), is_raw = start || why || undefined === end
  let [from, to] = is_raw ? _own(row) : [i0, /** @type {number} */ (end)]
  if (to - from > MAX_TEXT) return
  if (!is_raw && !z && !_is_bad_text(model, row)) return write_value(row)
  if (!is_raw && !row.count && !_is_string(kind)) return 'map' === kind ? '{}' : '[]'
  return `${is_raw || !z ? 'raw' : 'hex'}: ${hex_of(model.u8.subarray(from, to), Infinity, ' ')}`
}

/** In the shortest form that is exact. @type {(c: CBOR_WCursor, z: {kind: string, v?: any}) => void} */
function _w_value(c, {kind, v}) {
  if ('array' === kind) wh_arr(c, 0)
  else if ('map' === kind) wh_map(c, 0)
  else if ('text' === kind) w_text(c, v)
  else if ('bytes' === kind) w_bytes(c, v)
  else if ('simple' === kind) w_simple(c, v.simple)
  else if ('float' === kind) Object.is(Math.f16round(v), v) ? w_f16(c, v) : w_float(c, v)
  else if ('literal' === kind) undefined === v ? w_undefined(c) : null === v ? w_null(c) : w_bool(c, v)
  else w_bigint(c, v)
}

/** @param {string} hex */
function _one_item(hex) {
  let u8 = bytes_of_text(hex, 'hex'), model = new ScanRows(u8)
  model.read(Infinity)
  let [first] = model.rows, why = model.rows.at(-1)?.why
  if (!first) _refuse('There is no item after hex:')
  if (why) _refuse(`Not well-formed, which only raw: takes: ${why}`)
  if (_end_of(model, first) !== u8.length) _refuse('More than one item, which only raw: takes')
  return u8
}


//////////////////////////////////////////////////////
// Changes

/**
 * Other text for a row. A value takes the place of the entry with all in it. `tag(1)` only changes the number of a tag, and puts anything
 * else in one; and no text takes away a tag, but not its content.
 * `hex:` is any one well-formed item, and `raw:` any bytes, for those that the row shows. The text of `text_of` changes nothing.
 * @param {ScanRows} model
 * @param {ScanRow} row
 * @param {string} text
 * @returns {Change}
 * @throws {SyntaxError} with a message to show
 */
export function change(model, row, text) {
  let {i0, kind, parent} = row, [from, to] = _own(row), at = {i0, end: !!row.start}, u8
  if (text === (text_of(model, row) ?? '')) return {pieces: [], at} // also when it is not in the shortest form
  text = text.trim()
  let [, name, hex] = /^(hex|raw):([^]*)$/i.exec(text) ?? [], [, number] = /^tag\((\d+)\)$/.exec(text) ?? []
  if ('raw' === name?.toLowerCase()) u8 = bytes_of_text(hex, 'hex')
  else if (row.why || row.start) return _refuse(`Only raw: can change ${row.why ? 'what is malformed' : 'a break'}`)
  else if (!text && 'tag' === kind) u8 = new Uint8Array(0)
  else if (number) {
    let n = BigInt(number)
    if (n >= 2n**64n) _refuse('A tag number has 64 bits at most')
    if (_is_string(parent?.kind)) _refuse('A chunk can\'t be in a tag: only the whole string can')
    u8 = encode_with(c => w_bighead(c, 6, n))
    if ('tag' !== kind) to = from // before it
  } else {
    u8 = name ? _one_item(hex) : encode_with(_w_value, read_value(text))
    let box = parent?.kind, major = 'text' === box ? 3 : 2
    if (_is_string(box) && (u8[0] >> 5 !== major || 31 === (u8[0] & 31)))
      _refuse(`A chunk of ${box} can only be ${3 === major ? 'text, as "abc"' : 'bytes, as h\'01ff\''}`)
    _need_end(model, row)
    to = /** @type {number} */ (_end_of(model, row))
  }
  let is_same = _is_equal(u8, model.u8.subarray(from, to))
  return {pieces: is_same ? [] : [{i: from, n: to - from, u8}], at}
}

/**
 * Adds `null`, a pair `"": null`, or an empty chunk, right below the row: that is the beginning of an array, map or string in chunks, and
 * after any other. After the end of a container is after all of that. A tag holds only one item, so it is after the whole tag.
 * @param {ScanRows} model
 * @param {ScanRow} [row]   none only where there is no CBOR
 * @param {boolean} [is_after]   after all of an array, map or string in chunks, as from its end
 * @returns {Change}
 * @throws {SyntaxError} with a message to show
 */
export function add(model, row, is_after) {
  let /** @type {ScanRow | null} */ box = null, i = 0
  if (row?.why) _refuse('Nothing can be added after an error')
  if (row?.z && 'tag' !== row.kind && !is_after) {
    _need_end(model, box = row)
    i = row.i1
  } else if (row) {
    row = row.start ?? row
    while ('tag' === row.parent?.kind) row = row.parent
    _need_end(model, box = row.parent)
    _need_end(model, row)
    i = /** @type {number} */ (_end_of(model, _unit_of(model, row)[1]))
  }
  let kind = box?.kind, pieces = _recount(model.u8, box, 1), u8 = encode_with(c => {
    if ('bytes' === kind) return w_bytes(c, new Uint8Array(0))
    if ('text' === kind || 'map' === kind) w_text(c, '')
    if ('text' !== kind) w_null(c)
  })
  return {pieces: [...pieces, {i, n: 0, u8}], at: {i0: i + _growth(pieces)}}
}

/**
 * Deletes an entry with all in it, or the pair that it is in.
 * @param {ScanRows} model
 * @param {ScanRow} row
 * @returns {Change}
 * @throws {SyntaxError} with a message to show
 */
export function remove(model, row) {
  let {parent} = row
  if (row.why) _refuse('Only raw: can change what is malformed')
  if (row.start) _refuse(`This is only the end of the ${row.kind}: delete it where it starts`)
  if ('tag' === parent?.kind) _refuse('A tag can\'t be without content: delete the tag')
  _need_end(model, parent)
  _need_end(model, row)
  let [first, last] = _unit_of(model, row), i = first.i0, n = /** @type {number} */ (_end_of(model, last)) - i
  let pieces = _recount(model.u8, parent, -1), shift = _growth(pieces), next = _after(model, last), i0 = i + shift // where the next one comes
  if (!next || next.start) { // it was the last one
    let before = model.rows[first.at - 1]
    i0 = !before ? 0 : before === parent ? before.i0 : _unit_of(model, before.start ?? before)[0].i0 + shift
  }
  return {pieces: [...pieces, {i, n, u8: new Uint8Array(0)}], at: {i0}}
}

/** In a loop, as there may be many that are long and only differ at the end. @type {(a: Uint8Array, b: Uint8Array) => boolean} */
function _is_equal(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/**
 * Another key of the same map that is the same value, however that is written. Arrays, maps, tags, and text with a U+FFFD, which may not be
 * UTF-8, are only compared by their bytes. To be fast, it looks only at the first keys, and reads no more.
 * @param {ScanRows} model
 * @param {ScanRow} row
 * @returns {ScanRow | undefined}
 */
export function twin_of(model, row) {
  let {parent} = row
  if ('map' !== parent?.kind || 'key' !== row.role || row.why) return
  let bytes = (/** @type {ScanRow} */ {i0, i1, i_end = i1}) => model.u8.subarray(i0, i_end)
  let is_same = (/** @type {ScanRow} */ a, /** @type {ScanRow} */ b) => {
    if (a.kind !== b.kind || a.z && !a.end || b.z && !b.end) return false
    let {v} = a.end ?? a, {v: w} = b.end ?? b
    if (a.z && !_is_string(a.kind)) return _is_equal(bytes(a), bytes(b))
    if ('bytes' === a.kind) return _is_equal(v, w)
    if ('simple' === a.kind) return v.simple === w.simple
    return Object.is(v, w) && ('text' !== a.kind || !v.includes('\ufffd') || _is_equal(bytes(a), bytes(b)))
  }
  let /** @type {ScanRow | undefined} */ key = model.rows[parent.at + 1]
  for (let n = MAX_KEYS; n-- && key && !key.start && !key.why;) {
    if (key !== row && is_same(key, row)) return key
    let value = _next(model, key)
    key = value && _next(model, value)
  }
}
