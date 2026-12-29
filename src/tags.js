import { U8, _type_error } from './codec_common.js'
import { mval, mbig, int, float, bytes, text } from './encoder_core.js'
import { decode_with, r_any_std } from './decoder_core.js'

/** @import { CBOR_Atom } from './encoder_core.js' */

// Common tags, with the encoder and the decoder of each together. `tag_x(v)` gives the
// atom of a tag and its content. `rtag_x(content, n)` is the reverse, for content that was
// already read: only `rtag_bignum` and `rtag_typed_array` need `n`, the tag number. So the
// same decoder serves data of a known shape, and of any shape:
//
//     r_tag(c, 32); rtag_uri(r_text(c))
//     r_any_std.with({tag: by_tag([[0, rtag_dt_str], [32, rtag_uri]])})(c).decode_tag()
//
// The decoders throw for bad content: mostly RangeError for a value that is not valid, and
// TypeError for the wrong type. Those for dates and URIs take what converts to a valid string.
//
// Each is standalone, with no shared state, so bundlers drop the ones you don't import.
// This must not import encoder.js nor decoder.js, which both import this.

/**
 * @template [T=any]
 * @typedef {(content: any, n: number | bigint) => T} CBOR_TagDecoder
 *   Converts the content of a tag, already read, given the tag number `n` too.
 */
/**
 * @typedef {readonly (readonly [n: number | bigint, fn: CBOR_TagDecoder])[]} CBOR_TagTable
 *   Decoders by tag number, as pairs. Tag numbers above 2**53 - 1 must be a bigint, and
 *   others a number.
 */
/**
 * @typedef {[kind: 'tag', n: number | bigint, content: any] & {decode_tag?: () => any}} CBOR_Tag
 *   A tag, as `by_tag` leaves it. `decode_tag()` converts the content, each time it is called;
 *   it is there only for a tag that is in the tables.
 */

/** @type {() => never} */
const _range_error = () => { throw new RangeError }

/** @type {(v: unknown) => Uint8Array} */
const _need_bytes = v => v instanceof U8 ? v : _type_error()


//////////////////////////////////////////////////////
// Any tag

/**
 * Tag header (major type 6) for a BigInt tag number, 0n .. 2n**64n-1n.
 * Follow it with exactly one data item, the tag content.
 * @type {(n: bigint) => CBOR_Atom}
 * @throws {RangeError} beyond the 64-bit argument range
 */
const bigtag = n => mbig(0xc0, n)


//////////////////////////////////////////////////////
// Tags 0 and 1: dates

/**
 * Tag 0: standard date/time string (RFC 3339), e.g. `2013-03-21T20:04:00Z`.
 * A Date is written with `toISOString()` (millisecond precision, UTC); a
 * string is written as-is, unchecked.
 * @param {Date | string} v
 * @returns {CBOR_Atom}
 * @throws {RangeError} for an invalid Date, or one outside the years 0000..9999
 *   (UTC), which RFC 3339 cannot represent
 */
function tag_dt_str(v) {
  if (v instanceof Date) {
    v = v.toISOString()
    if (v.length > 24) throw new RangeError() // RFC 3339 has no expanded years, e.g. +010000
  }
  return [0xc0, text(v)]
}

const _rfc3339 = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,3})\d*)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/

/**
 * Date from the content of tag 0: an RFC 3339 date/time string, with an uppercase T and Z,
 * as RFC 8949 §3.4.1 requires. Not the other formats that `new Date` accepts.
 *
 * A Date has only milliseconds and no time zone: further digits are dropped, not rounded,
 * and so is the offset, once applied. It has no leap seconds either: a string with second
 * 60 throws, though it is valid in RFC 3339. To keep any of these, use the string itself.
 * @param {string} v
 * @returns {Date}
 * @throws {TypeError} when `v` is not a string
 * @throws {RangeError} for any other string, a day or time that does not exist, and a
 *   leap second
 */
function rtag_dt_str(v) {
  let [, s, ms='', zone] = _rfc3339.exec(v) ?? _range_error()
  // toISOString throws RangeError for an invalid Date; but engines take February 30 as March 2
  if (s !== new Date(s+'Z').toISOString().slice(0, 19)) _range_error()
  return new Date(`${s}.${ms.padEnd(3, '0')}${zone}`)
}

/**
 * Tag 1: epoch-based date/time, in seconds. A Date is converted from its
 * millisecond time value. Whole seconds are written as an integer, fractional
 * seconds with `float()` (f32 when exact, else f64).
 * @param {Date | number} v Date, or seconds since 1970-01-01T00:00Z
 * @returns {CBOR_Atom}
 * @throws {RangeError} for an invalid Date or a non-finite number
 */
function tag_dt_epoch(v) {
  if (v instanceof Date) v = v.getTime() / 1000
  if (!Number.isFinite(v)) throw new RangeError() // tag_dt_epoch() expects a finite time
  return [0xc1, Number.isSafeInteger(v) ? int(v) : float(v)]
}

/**
 * Date from the content of tag 1: seconds since 1970-01-01T00:00Z, as an integer or float.
 * Rounded to the nearest millisecond, which is all that a Date has. The count has no leap
 * seconds, so none can be told apart.
 * @param {number} v
 * @returns {Date}
 * @throws {TypeError} when `v` is not a number
 * @throws {RangeError} when not finite, or beyond the range of a Date, 8.64e12 seconds
 *   either way; so also for any bigint: readers give one only for larger integers, or for
 *   a bignum, which tag 1 does not allow
 */
function rtag_dt_epoch(v) {
  if ('bigint' === typeof v) _range_error()
  if ('number' !== typeof v) _type_error()
  // the fraction on its own, as v * 1000 may be rounded; and a Date would truncate it
  let s = Math.trunc(v), d = new Date(s*1000 + Math.round((v-s)*1000))
  return isNaN(+d) ? _range_error() : d
}


//////////////////////////////////////////////////////
// Tags 2 and 3: bignums

/**
 * BigInt of any size. Tag 2 or 3 is written only when it is needed: a value that fits a
 * 64-bit argument, -2n**64n .. 2n**64n-1n, is a PLAIN INTEGER, major type 0 or 1, without
 * a tag. This is the preferred serialization of RFC 8949 §3.4.3; so when reading, expect
 * either form.
 *
 *     tag_bignum(5n)         // 05
 *     tag_bignum(2n**64n)    // c2 49 01 00 00 00 00 00 00 00 00
 *
 * The content of the tag is the big-endian bytes, without leading zeros, of the value for
 * tag 2, and of -1n - value for tag 3. The tagged form requires `Uint8Array.fromHex`.
 * @param {bigint} v
 * @returns {CBOR_Atom}
 */
function tag_bignum(v) {
  let tag = 0xc2 // tag 2: unsigned bignum
  if (v < 0n) {
    v = -1n-v
    if (v <= 0xffffffffffffffffn)
      return mbig(32, v)
    tag = 0xc3
  } else if (v <= 0xffffffffffffffffn) {
    return mbig(0,v)
  }

  // big-endian magnitude bytes, no leading zeros
  let h = v.toString(16)
  let z = U8.fromHex(h.length & 1 ? '0'+h : h)
  return [tag, mval(0x40, z.length), z]
}

/**
 * BigInt from the content of tag 2 or 3: big-endian bytes. Leading zeros are valid, and so
 * are empty bytes, as 0. Always a BigInt, also when small. Integers that `tag_bignum`
 * writes without a tag do not come here: `r_any` gives those as number or BigInt.
 * Requires `Uint8Array.prototype.toHex`.
 * @param {Uint8Array} v
 * @param {number | bigint} n the tag number: 2, or 3 for negative
 * @returns {bigint}
 * @throws {TypeError} when `v` is not a Uint8Array
 * @throws {RangeError} for another tag number
 */
function rtag_bignum(v, n) {
  let z = BigInt('0x0' + v.toHex())
  return 2 === n ? z : 3 === n ? -1n-z : _range_error()
}


//////////////////////////////////////////////////////
// Tag 24: embedded CBOR

/**
 * Tag 24: encoded CBOR data item, wrapped in a byte string. Takes the bytes of
 * one serialized item, unchecked, e.g. `tag_cbor(encode(v))`; serialize atoms
 * with `flat_bytes` first. The bytes are not copied, as with `bytes`.
 * @param {Uint8Array | ArrayBuffer} v the serialized item to embed
 * @returns {CBOR_Atom}
 * @throws {TypeError} for anything else, such as other atoms
 */
const tag_cbor = v => [0xd8, 24, bytes(v)]

/**
 * The one item embedded in the content of tag 24, decoded, with the values that `r_any_std`
 * builds; its byte strings are views of `v`.
 *
 * Not in `lut_basic`, as formats such as COSE need the exact original bytes. Tags inside
 * the item are `['tag', n, content]`, without a `decode_tag()`. To have it there too, use
 * a decoder of your own:
 *
 *     const r_mine = r_any_std.with({tag: by_tag(lut_basic, [
 *       [24, u8 => decode_with(r_mine, u8)]])})
 *
 * @param {Uint8Array} v
 * @returns {any}
 * @throws {TypeError} when `v` is not a Uint8Array
 * @throws {SyntaxError} for malformed, truncated or empty input, as a `CBOR_Error`, with
 *   positions in `v`, not in the input around it
 * @throws {RangeError} when bytes follow the item
 */
function rtag_cbor(v) {
  return decode_with(r_any_std, _need_bytes(v))
}


//////////////////////////////////////////////////////
// Tag 55799: self-described CBOR

/**
 * Tag 55799: self-described CBOR. Prefixes `d9 d9 f7`, which marks the bytes
 * as CBOR without changing the meaning of the wrapped item.
 * @param {CBOR_Atom} v
 * @returns {CBOR_Atom}
 */
const tag_self_describe = v => [0xd9, 0xd9, 0xf7, v]

/**
 * The content of tag 55799, as it is: the tag only marks it as CBOR. Any item, already
 * decoded, not bytes as for `rtag_cbor`.
 * @template T
 * @param {T} v
 * @returns {T}
 */
const rtag_self_describe = v => v


//////////////////////////////////////////////////////
// Tag 32: URI

/**
 * Tag 32: URI (RFC 3986), as a text string. Accepts a URL or a string; the
 * string is written as-is, unchecked.
 * @param {URL | string} v
 * @returns {CBOR_Atom}
 */
const tag_uri = v => [0xd8, 32, text(''+v)]

/**
 * URL from the content of tag 32, as `new URL` parses it: normalized, so its `href` may
 * differ from `v`, e.g. by a trailing slash.
 * @param {string} v
 * @returns {URL}
 * @throws {TypeError} when `v` is not a string, or not an absolute URL
 */
const rtag_uri = v => new URL(v)


//////////////////////////////////////////////////////
// Tags 64..87: typed arrays (RFC 8746)

/**
 * RFC 8746 typed array (tags 64..87, except 76 and the f128 tags 83, 87):
 * a byte string holding the elements in host byte order, tagged with their
 * element type and endianness. No bytes are copied, as with `bytes`.
 * Float16Array is supported where the runtime provides it.
 * @param {ArrayBufferView} v any TypedArray (not DataView)
 * @returns {CBOR_Atom}
 * @throws {TypeError} when `v` is not a TypedArray
 */
function tag_typed_array(v) {
  // Tag bits (RFC 8746 §2.1): 0b010_f_s_e_ll -- float, signed, little-endian, length
  let t = /** @type {Record<string, number>} */ ({
      Uint8Array: 64, Uint16Array: 65, Uint32Array: 66, BigUint64Array: 67,
      Uint8ClampedArray: 68,
      Int8Array: 72, Int16Array: 73, Int32Array: 74, BigInt64Array: 75,
      Float16Array: 80, Float32Array: 81, Float64Array: 82,
    })[/** @type {any} */ (v)?.[Symbol.toStringTag]]
  if (!t) throw new TypeError() // tag_typed_array() expects a TypedArray

  let z = /** @type {Uint8Array} */ (v)
  if (z.BYTES_PER_ELEMENT > 1 && 1 === new U8(Uint16Array.of(1).buffer)[0])
    t |= 4 // little-endian host
  return [0xd8, t, mval(0x40, z.byteLength), new U8(z.buffer, z.byteOffset, z.byteLength)]
}

/**
 * Typed array from the content of tags 64..87, of the type that the tag number says:
 * Uint8ClampedArray for 68, and Float16Array, where the runtime provides it, for 80 and 84.
 * Always a copy, with a buffer of its own, so `u8buf` may start anywhere in its buffer. The
 * bytes are swapped when their order is not that of the host.
 * @param {Uint8Array} u8buf
 * @param {number | bigint} n the tag number
 * @returns {Uint8Array | Uint8ClampedArray | Uint16Array | Uint32Array | BigUint64Array
 *   | Int8Array | Int16Array | Int32Array | BigInt64Array
 *   | Float16Array | Float32Array | Float64Array}
 * @throws {TypeError} when `u8buf` is not a Uint8Array
 * @throws {RangeError} when the length of `u8buf` is not a multiple of the element size, and
 *   for tag numbers without a type: 76 is reserved, 83 and 87 are 128-bit floats
 */
function rtag_typed_array(u8buf, n) {
  _need_bytes(u8buf) // else a tag around a large integer would allocate that many bytes
  // Tag bits as in tag_typed_array. Without the little-endian bit, 68 and 76 are 64 and 72
  let t = Number(n) - 64, T = 4 === t ? Uint8ClampedArray
    : t >= 0 && t < 24 && 12 !== t && [
        Uint8Array, Uint16Array, Uint32Array, BigUint64Array,,,,,
        Int8Array, Int16Array, Int32Array, BigInt64Array,,,,,
        globalThis.Float16Array, Float32Array, Float64Array,
      ][t & ~4]
  if (!T || u8buf.length % T.BYTES_PER_ELEMENT) _range_error()

  let z = new U8(u8buf), w = T.BYTES_PER_ELEMENT // copied; not by slice(), which is a view for a Buffer
  if (w > 1 && !(t & 4) === (1 === new U8(Uint16Array.of(1).buffer)[0]))
    // as bytes: reversing floats could change the bits of a NaN
    for (let i = 0; i < z.length; i += w)
      for (let a = i, b = i+w; a < --b; a++) [z[a], z[b]] = [z[b], z[a]]
  return new T(z.buffer)
}


//////////////////////////////////////////////////////
// All together

/**
 * Decoders of the small tags, for `by_tag`: dates, bignums and URIs. Not `rtag_cbor`, for
 * tag 24: add it as `[[24, rtag_cbor]]`.
 * @type {CBOR_TagTable}
 */
const lut_basic = [
  [0, rtag_dt_str],
  [1, rtag_dt_epoch],
  [2, rtag_bignum], [3, rtag_bignum],
  [32, rtag_uri],
]

/**
 * `rtag_typed_array` by tag number, for `by_tag`. Those it can only throw for are left out,
 * so those tags stay as they are: 76, 83 and 87.
 * @type {CBOR_TagTable}
 */
const lut_typed_array = /* @__PURE__ */ [
  64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75,
  77, 78, 79, 80, 81, 82, 84, 85, 86
].map(n => [n, rtag_typed_array])

/**
 * Makes a function for `tag` of a `CBOR_AnyReader`, or of the `res` of `r_next` and `scan`,
 * that adds `decode_tag()` to the tags in the tables given, the last of which wins for a tag
 * that is in several. The tag itself stays `['tag', n, content]`.
 *
 *     const r_mine = r_any_std.with({tag: by_tag(lut_basic, [[100, days => new Date(days * 864e5)]])})
 *     r_mine(c).decode_tag()    // at c1 00: 1970-01-01T00:00:00.000Z
 *
 * So bad content of a tag does not stop reading the rest: only `decode_tag()` throws for it.
 * A decoder is called with the content and the tag number. Tags inside the content are not
 * converted, but have a `decode_tag()` of their own.
 *
 * To convert while reading, from the inside out, and throw at once for bad content:
 *
 *     r_any_std.with({tag: z => as_tag_common(z).decode_tag?.() ?? z})
 *
 * @param {...CBOR_TagTable} tables
 * @returns {(z: any) => CBOR_Tag}
 */
function by_tag(...tables) {
  let lut = new Map(tables.flat(1))
  return z => {
    let [, n, v] = z, fn = lut.get(n)
    if (fn) z.decode_tag = fn.bind(z, v, n)
    return z
  }
}

/** `by_tag` for all of `lut_basic` and `lut_typed_array`: what `r_any` and `decode` use. */
const as_tag_common = /* @__PURE__ */ by_tag(lut_basic, lut_typed_array)

export {
  bigtag,

  lut_basic, lut_typed_array,
  by_tag, as_tag_common,

  tag_dt_str, rtag_dt_str,
  tag_dt_epoch, rtag_dt_epoch,
  tag_bignum, rtag_bignum,
  tag_cbor, rtag_cbor,
  tag_self_describe, rtag_self_describe,
  tag_uri, rtag_uri,
  tag_typed_array, rtag_typed_array,
}
