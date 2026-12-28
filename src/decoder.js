import { U8 } from './codec_common.js'
import { cbor_cursor, r_any, r_end } from './decoder_core.js'

/** @import { CBOR_Reader } from './decoder_core.js' */

// Whole documents, over the atoms of decoder_core.js, which this includes in full.
export * from './decoder_core.js'

/**
 * Decode `u8` as exactly one document, with the reader `r_fn`. Byte strings are views of
 * `u8`, not copies, unless joined from chunks: do not change its bytes while the result is in use.
 *
 *     decode_with(r_any_obj, u8)                 // maps as objects
 *     decode_with(c => r_array(c, r_int), u8)    // only an array of integers
 *
 * @template T
 * @param {CBOR_Reader<T>} r_fn must read exactly one item
 * @param {Uint8Array} u8
 * @returns {T}
 * @throws {SyntaxError} for malformed, truncated or empty input, and indefinite lengths
 *   that `r_fn` does not support
 * @throws {RangeError} when bytes follow the document
 * @throws {TypeError} when `r_fn` does, for an item of another kind
 */
function decode_with(r_fn, u8) {
  let c = cbor_cursor(u8)
  let v = r_fn(c)
  r_end(c)
  return v
}

/**
 * Decode `u8` as exactly one document, with maps as Map: `decode_with` with `r_any`.
 * Takes only the input, so it can be a callback: `list.map(decode)`.
 * @type {(u8: Uint8Array) => any}
 */
const decode = u8 => decode_with(r_any, u8)


/**
 * Iterate over the documents in `u8`, yielding the value of each, as read by `r_fn`.
 * Empty input yields nothing. Lazy: errors are thrown only after every earlier document
 * was yielded. For the position of each document, use a cursor instead.
 * @template T
 * @param {CBOR_Reader<T>} r_fn must read exactly one item
 * @param {Uint8Array} u8
 * @returns {Generator<T, void, unknown>}
 * @throws {SyntaxError} for malformed or truncated input, and indefinite lengths that
 *   `r_fn` does not support
 * @throws {TypeError} when `r_fn` does, for an item of another kind
 */
function * iter_decode_with(r_fn, u8) {
  for (let c=cbor_cursor(u8); c.i < u8.length;)
    yield r_fn(c)
}

/**
 * Iterate over the documents in `u8`, with maps as Map: `iter_decode_with` with `r_any`.
 * @type {(u8: Uint8Array) => Generator<any, void, unknown>}
 */
const iter_decode = u8 => iter_decode_with(r_any, u8)

/**
 * Whether `v`, a decoded value, is a tag 24 with embedded CBOR: `['tag', 24, Uint8Array]`,
 * as `r_any` and `scan` build it. The reverse of `tag_cbor` in encoder.js. Does not check
 * that the bytes are CBOR.
 *
 *     if (is_tag_cbor(v)) v = decode(v[2])
 *
 * @param {any} v
 * @returns {v is ['tag', 24, Uint8Array]}
 */
const is_tag_cbor = v =>
  Array.isArray(v) && 3 === v.length && 'tag' === v[0] && 24 === v[1] && v[2] instanceof U8

export {
  decode, decode as default, decode_with,
  iter_decode, iter_decode_with,
  is_tag_cbor,
}
