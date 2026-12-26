import { _dv, _type_error } from './codec_common.js'
import { _cbor_err, _utf8dec } from './decoder_core.js'

// Reading atoms: the reverse of the atoms in encoder_core.js, for data whose shape you
// know. Each reads one thing and moves the cursor past it: `r_int` reads what `int`
// writes, and `rh_arr` the header that `h_arr` writes. Nothing here handles any CBOR
// that comes, as `decode` does, so a bundle has only the readers you name.
//
//     let c = cbor_cursor(u8_flat(h_arr2, int(1), tstr('a')))
//     rh_arr(c, 2); r_int(c); r_tstr(c); r_end(c)    // 2, 1, 'a'
//
// `r_bstr` and `r_raw` do not copy: they return views (`subarray`) of the input. Do
// NOT change the input's bytes, or reuse its buffer, while those are in use. `slice()`
// one to keep it apart, or to not keep the whole input in memory.
//
// All of them throw SyntaxError for malformed or truncated input, and for
// indefinite lengths, which are not supported; and TypeError for an item of another
// kind. Once one throws, the position of the cursor is unspecified.

/**
 * @typedef {{u8: Uint8Array, i: number}} CBOR_Cursor
 *   The input, and the index of the next item in it.
 */
/**
 * @template T
 * @typedef {(c: CBOR_Cursor) => T} CBOR_Reader
 *   Reads exactly one item, and moves the cursor past it.
 */

/** @type {(u8: Uint8Array, i?: number) => CBOR_Cursor} */
const cbor_cursor = (u8, i=0) => ({u8, i})

/**
 * Checks that nothing follows.
 * @type {(c: CBOR_Cursor) => void}
 * @throws {RangeError} when bytes are left, as `decode`
 */
const r_end = c => { if (c.i !== c.u8.length) throw new RangeError() }

/**
 * Major type of the next item, 0..7, without moving: for choosing a reader.
 * Undefined input, at the end, gives 0.
 * @type {(c: CBOR_Cursor) => number}
 */
const r_peek = c => c.u8[c.i] >> 5


//////////////////////////////////////////////////////
// Headers

/**
 * Any header, as its major type, 0..7, and argument. Arguments above 2**53 - 1 are
 * rounded; for a float, the argument is its bits.
 * @param {CBOR_Cursor} c
 * @returns {[m: number, n: number]}
 */
function r_head(c) {
  let b = c.u8[c.i++], n = b & 31
  if (undefined === b || n > 27) _cbor_err() // truncated; or reserved, indefinite or break
  if (n > 23) {
    let w = 1 << n-24
    for (n = 0; w--;) n = n*256 + c.u8[c.i++]
    if (n !== n || 0xf8 === b && n < 32) _cbor_err() // truncated: undefined made it NaN; or invalid simple
  }
  return [b >> 5, n]
}

/**
 * Argument of a header that must have major type `m`, and argument `want` if given.
 * @type {(c: CBOR_Cursor, m: number, want?: number) => number}
 */
const _arg = (c, m, want) => {
  let [k, n] = r_head(c)
  return k !== m || n !== (want ?? n) ? _type_error() : n
}

/**
 * Array header: the count of items, which must be `n` if given. Read that many next.
 * @type {(c: CBOR_Cursor, n?: number) => number}
 */
const rh_arr = (c, n) => _arg(c, 4, n)

/**
 * Map header: the count of pairs, which must be `n` if given. Read that many keys
 * and values next, alternating.
 * @type {(c: CBOR_Cursor, n?: number) => number}
 */
const rh_map = (c, n) => _arg(c, 5, n)

/**
 * Tag header: the tag number, which must be `n` if given. Read its content next.
 * @type {(c: CBOR_Cursor, n?: number) => number}
 */
const r_tag = (c, n) => _arg(c, 6, n)


//////////////////////////////////////////////////////
// Single items

/**
 * Integer, as a number.
 * @type {CBOR_Reader<number>}
 * @throws {TypeError} also beyond the safe integers
 */
const r_int = c => {
  let [m, n] = r_head(c)
  if (m) n = -1-n
  return m > 1 || !Number.isSafeInteger(n) ? _type_error() : n
}

/**
 * Moves past `n` bytes, and returns the index they start at.
 * @type {(c: CBOR_Cursor, n: number) => number}
 */
const _skip = (c, n) => {
  let i = c.i
  if ((c.i += n) > c.u8.length) _cbor_err() // truncated
  return i
}

/**
 * Byte string, as a Uint8Array view of the input: do not change either.
 * @type {CBOR_Reader<Uint8Array>}
 */
const r_bstr = c => c.u8.subarray(_skip(c, _arg(c, 2)), c.i)

/**
 * Text string. Invalid UTF-8 is replaced with U+FFFD.
 * @type {CBOR_Reader<string>}
 */
const r_tstr = c => _utf8dec.decode(c.u8.subarray(_skip(c, _arg(c, 3)), c.i))

/** @type {CBOR_Reader<boolean>} */
const r_bool = c => {
  let b = c.u8[_skip(c, 1)]
  return 0xf5 === b || (0xf4 !== b ? _type_error() : false)
}

/**
 * Float of any width.
 * @type {CBOR_Reader<number>}
 */
const r_float = c => {
  let b = c.u8[_skip(c, 1)], w = b - 0xf9 // 0, 1, 2: f16, f32, f64
  if (!(w >= 0 && w < 3)) _type_error()
  let dv = _dv(c.u8), i = _skip(c, 2 << w)
  return w > 1 ? dv.getFloat64(i) : w ? dv.getFloat32(i) : dv.getFloat16(i)
}


//////////////////////////////////////////////////////
// Containers

/**
 * Array, with `fn` reading each item.
 *
 *     r_array(c, r_int)                     // [1, 2, 3]
 *     r_array(c, c => r_array(c, r_int))    // [[1], [2, 3]]
 *
 * @template T
 * @param {CBOR_Cursor} c
 * @param {CBOR_Reader<T>} fn must read exactly one item
 * @returns {T[]}
 */
function r_array(c, fn) {
  let z = [], n = rh_arr(c)
  while (n--) z.push(fn(c))
  return z
}

/**
 * Map, with `kfn` reading each key, and `vfn` each value. Without `vfn`, `kfn` reads
 * both. `vfn` is also given the key, to choose by. The last of any duplicate keys wins.
 *
 *     r_map(c, r_int)                       // Map {1 => 2}
 *     r_map(c, r_tstr, r_int)               // Map {'a' => 1}
 *     r_map(c, r_int, (c, k) => 1===k ? r_int(c) : r_skip(c))
 *
 * @template K, V
 * @param {CBOR_Cursor} c
 * @param {CBOR_Reader<K>} kfn must read exactly one item
 * @param {(c: CBOR_Cursor, k: K) => V} [vfn] must read exactly one item; by default `kfn`
 * @returns {Map<K, V>}
 */
function r_map(c, kfn, vfn=/** @type {any} */ (kfn)) {
  let z = new Map, n = rh_map(c), k
  while (n--) z.set(k = kfn(c), vfn(c, k))
  return z
}

/**
 * Map, as `r_map`, but as an array of `[key, value]` pairs: keeps duplicate keys, and
 * can be given to `map` to write it back.
 *
 *     r_pairs(c, r_tstr, r_int)             // [['a', 1]]
 *
 * @template K, V
 * @param {CBOR_Cursor} c
 * @param {CBOR_Reader<K>} kfn must read exactly one item
 * @param {(c: CBOR_Cursor, k: K) => V} [vfn] must read exactly one item; by default `kfn`
 * @returns {[K, V][]}
 */
function r_pairs(c, kfn, vfn=/** @type {any} */ (kfn)) {
  let /** @type {[K, V][]} */ z = [], n = rh_map(c), k
  while (n--) z.push([k = kfn(c), vfn(c, k)])
  return z
}


//////////////////////////////////////////////////////
// Any item

/**
 * Moves past one item of any kind, with all it contains, however deeply nested.
 * @param {CBOR_Cursor} c
 * @returns {void}
 */
function r_skip(c) {
  for (let left = 1; left--;) {
    let [m, n] = r_head(c)
    if (2 === m || 3 === m) _skip(c, n)
    left += 4 === m ? n : 5 === m ? 2*n : 6 === m ? 1 : 0
  }
}

/**
 * The bytes of one item of any kind, as a Uint8Array view of the input: for `decode`,
 * or for writing back unchanged. Do not change either.
 * @type {CBOR_Reader<Uint8Array>}
 */
const r_raw = c => {
  let i = c.i
  r_skip(c)
  return c.u8.subarray(i, c.i)
}


export {
  cbor_cursor, r_end, r_peek,
  r_head, rh_arr, rh_map, r_tag,
  r_int, r_bstr, r_tstr, r_bool, r_float,
  r_array, r_map, r_pairs,
  r_skip, r_raw,
}
