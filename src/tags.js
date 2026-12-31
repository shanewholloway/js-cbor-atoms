import { U8, _type_error } from './codec_common.js'
import { mval, mbig, int, float, bytes, text, array, map, tag_text_map, untagged } from './encoder_core.js'
import { decode_with, iter_decode_with, r_any_std, as_obj } from './decoder_core.js'

/** @import { CBOR_Atom, CBOR_Entries } from './encoder_core.js' */

// Common tags, with the encoder and the decoder of each together. `tag_x(v)` gives the
// atom of a tag and its content. `rtag_x(content, n)` is the reverse, for content that was
// already read: only `rtag_bignum` and `rtag_typed_array` need `n`, the tag number. So the
// same decoder serves data of a known shape, and of any shape:
//
//     r_tag(c, 32); rtag_uri(r_text(c))
//     r_any_std.with({tag: by_tag([[0, rtag_dt_str], [32, rtag_uri]])})(c).tval
//
// The decoders throw for bad content: mostly RangeError for a value that is not valid, and
// TypeError for the wrong type. Those for tags 0 and 32 take what converts to a valid string.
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
 * @typedef {{readonly tag: number | bigint, readonly tval: any, body: any}} CBOR_Tag
 *   A tag, as `by_tag` gives it, and an instance of `Tag`: the tag number, what it stands for,
 *   converted when first read, and its content, as it was read.
 */

/** @type {() => never} */
const _range_error = () => { throw new RangeError }

/** @type {(v: unknown) => Uint8Array} */
const _need_bytes = v => v instanceof U8 ? v : _type_error()

/** @type {(v: unknown) => string} */
const _need_text = v => 'string' === typeof v ? v : _type_error()


//////////////////////////////////////////////////////
// Any tag

/**
 * Tag header (major type 6) for any tag number, 0 .. 2n**64n-1n, as a BigInt or a number.
 * For numbers only, `tag` of encoder_core.js is smaller.
 * Follow it with exactly one data item, the tag content.
 * @type {(n: number | bigint) => CBOR_Atom}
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
 * @throws {RangeError} for any other string, a day or time that does not exist, and a
 *   leap second; and for content that is not text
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
// Tags 100 and 1004: dates without a time (RFC 8943)

// `Temporal` is only used inside the functions, so the rest works without it; these throw
// ReferenceError, but for a string given to `tag_date_str`.

/**
 * @typedef {typeof globalThis extends {Temporal: {PlainDate: {prototype: infer T}}} ? T
 *   : {readonly year: number, readonly month: number, readonly day: number, toString(): string}} CBOR_PlainDate
 *   A `Temporal.PlainDate`; or the least of it, for a TypeScript `lib` without Temporal, so
 *   that the declarations of this module work there too.
 */

/**
 * A date in the ISO calendar, whatever calendar it has. Not a Date, whose day depends on the
 * time zone, nor the Temporal types that have a time.
 * @type {(v: unknown) => Temporal.PlainDate}
 */
const _iso_date = v => v instanceof Temporal.PlainDate ? v.withCalendar('iso8601') : _type_error()

/**
 * Tag 100: a date without a time, as the number of days since 1970-01-01, negative before it.
 * The compact form; see `tag_date_str` for the readable one. A calendar other than ISO is not
 * kept. Requires `Temporal`.
 *
 *     tag_date_epoch(Temporal.PlainDate.from('1980-12-08'))    // d8 64 19 0f 9a
 *
 * @param {CBOR_PlainDate} v
 * @returns {CBOR_Atom}
 * @throws {TypeError} for anything else, such as a Date
 */
const tag_date_epoch = v => [0xd8, 100, int(_iso_date(v).since('1970-01-01').days)]

/**
 * Date from the content of tag 100: days since 1970-01-01, as an integer. Requires `Temporal`.
 * @param {number} v
 * @returns {CBOR_PlainDate}
 * @throws {TypeError} when `v` is not a number
 * @throws {RangeError} when not an integer, or beyond the range of a PlainDate, some 1e8 days
 *   either way; so also for any bigint, as for `rtag_dt_epoch`
 */
function rtag_date_epoch(v) {
  if ('bigint' === typeof v) _range_error()
  if ('number' !== typeof v) _type_error()
  return Temporal.PlainDate.from('1970-01-01').add({days: v}) // throws RangeError itself
}

/**
 * Tag 1004: a date without a time, as an RFC 3339 full-date string, e.g. `1980-12-08`. A
 * PlainDate requires `Temporal`, and a calendar other than ISO is not kept; a string is
 * written as-is, unchecked.
 * @param {CBOR_PlainDate | string} v
 * @returns {CBOR_Atom}
 * @throws {TypeError} for anything else, such as a Date
 * @throws {RangeError} for a PlainDate outside the years 0000..9999, which RFC 3339 cannot
 *   represent
 */
function tag_date_str(v) {
  if ('string' !== typeof v) {
    v = _iso_date(v).toString()
    if (v.length > 10) throw new RangeError() // RFC 3339 has no expanded years, e.g. +010000
  }
  return [0xd9, 3, 0xec, text(v)]
}

/**
 * Date from the content of tag 1004: exactly the RFC 3339 full-date form, not the others that
 * `Temporal.PlainDate.from` accepts, such as `19801208`, or with a time. Requires `Temporal`.
 * @param {string} v
 * @returns {CBOR_PlainDate}
 * @throws {TypeError} when `v` is not a string
 * @throws {RangeError} for any other string, and a day that does not exist
 */
const rtag_date_str = v => /^\d{4}-\d\d-\d\d$/.test(_need_text(v))
  ? Temporal.PlainDate.from(v) // throws RangeError for February 30
  : _range_error()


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
 * the item are `['tag', n, content]`, not a `Tag`. To have those there too, use a decoder of
 * your own:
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
// Tag 63: embedded CBOR sequence (RFC 8742)

/**
 * Tag 63: encoded CBOR sequence, wrapped in a byte string. As `tag_cbor`, but for any number
 * of serialized items, one after the other, also none. Takes their bytes, unchecked and not
 * copied, e.g. `tag_cbor_seq(as_bytes(list.map(v => encode(v))))`.
 * @param {Uint8Array | ArrayBuffer} v the serialized items to embed
 * @returns {CBOR_Atom}
 * @throws {TypeError} for anything else, such as other atoms
 */
const tag_cbor_seq = v => [0xd8, 63, bytes(v)]

/**
 * The items embedded in the content of tag 63, decoded, as an array. As `rtag_cbor`: with the
 * values of `r_any_std`, and not in `lut_basic`. With a decoder of your own:
 *
 *     const r_mine = r_any_std.with({tag: by_tag(lut_basic, [
 *       [63, u8 => [...iter_decode_with(r_mine, u8)]]])})
 *
 * @param {Uint8Array} v
 * @returns {any[]}
 * @throws {TypeError} when `v` is not a Uint8Array
 * @throws {SyntaxError} for malformed or truncated input, as a `CBOR_Error`, with positions
 *   in `v`, not in the input around it
 */
const rtag_cbor_seq = v => [...iter_decode_with(r_any_std, _need_bytes(v))]


//////////////////////////////////////////////////////
// Tag 258: sets

/**
 * Tag 258: mathematical finite set, as an array of its items, each encoded by `fn`, as for
 * `array`. In iteration order, not sorted. Any other iterable is written the same, unchecked,
 * though duplicates are not valid.
 *
 *     tag_set(new Set([1, 2]), int)    // d9 01 02 82 01 02
 *
 * `encode` writes a Set as an array, without the tag. To have it, add to `obj_types`:
 * `[Set, tag_set]`.
 * @template T
 * @param {ReadonlySet<T>} v
 * @param {(v: T) => CBOR_Atom} fn item encoder
 * @returns {CBOR_Atom}
 */
const tag_set = (v, fn) => [0xd9, 1, 2, array(v, fn)]

/**
 * Set from the content of tag 258, an array. Items that JavaScript can't tell apart, such as
 * duplicates, or 1 and 1.0, are merged silently, as duplicate keys of a map are; but objects,
 * such as arrays and byte strings, are compared by identity, so never merged.
 *
 * Other content that readers give as an array, such as a tag of `r_any_std`, or a
 * simple value, is not valid either, but is taken for one.
 * @template T
 * @param {readonly T[]} v
 * @returns {Set<T>}
 * @throws {TypeError} when `v` is not an array
 */
const rtag_set = v => Array.isArray(v) ? new Set(v) : _type_error()


//////////////////////////////////////////////////////
// Tag 259: maps with keys of any type

/**
 * Tag 259: a map that is a Map, with keys of any type, and not an object. Takes what `map` does:
 * without `vfn`, `kfn` encodes both keys and values.
 *
 *     tag_map(new Map([[1, 'a']]), int, text)    // d9 01 03 a1 01 61 61
 *
 * For other decoders, which may take a map for an object. Those of this library give a Map for any
 * map without a tag, so `encode` writes a Map without this one. To have it, add to `obj_types`:
 * `[Map, tag_map]`.
 * @template K, V
 * @param {CBOR_Entries<K, V>} v the entries, as for `map`
 * @param {(k: K) => CBOR_Atom} kfn key encoder, and value encoder without `vfn`
 * @param {(v: V) => CBOR_Atom} [vfn] value encoder, by default `kfn`
 * @returns {CBOR_Atom}
 * @throws {TypeError} when `v` is not an object
 */
const tag_map = (v, kfn, vfn) => [0xd9, 1, 3, map(v, kfn, vfn)]

/**
 * The content of tag 259, a Map, as readers give: the same one, not a copy, so with its `dups`
 * when a key was repeated. So the `tval` of the `Tag` is its `body`, and `encode` writes changes
 * to it.
 * @template {ReadonlyMap<any, any>} M
 * @param {M} v
 * @returns {M}
 * @throws {TypeError} when `v` is not a Map
 */
const rtag_map = v => v instanceof Map ? v : _type_error()


//////////////////////////////////////////////////////
// Tag 275: maps with only text keys

// The encoder, `tag_text_map`, is in encoder_core.js, for its `encode`

/**
 * Object from the content of tag 275, a Map, as readers give. As `as_obj`, so integer-like keys
 * move to the front, and the last of any duplicate keys wins. Only this map: those inside are
 * left as they are.
 * @param {ReadonlyMap<string, any>} v
 * @returns {{[k: string]: any}}
 * @throws {TypeError} when a key is not a string, and when `v` is not a Map
 */
function rtag_text_map(v) {
  if (!(v instanceof Map)) _type_error()
  v.forEach((_, k) => _need_text(k))
  return as_obj(v)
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
// Tag 37: UUID

/**
 * Tag 37: UUID (RFC 9562), as its 16 bytes. Takes the usual text of 36 characters, in either
 * case, e.g. from `randomUUID()`. Requires `Uint8Array.fromHex`.
 * @param {string} v
 * @returns {CBOR_Atom}
 * @throws {TypeError} when `v` is not a string
 * @throws {RangeError} for any other string, also with braces or `urn:uuid:`
 */
const tag_uuid = v => /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(_need_text(v))
  ? [0xd8, 37, bytes(U8.fromHex(v.replaceAll('-', '')))]
  : _range_error()

/**
 * UUID from the content of tag 37, as lowercase text. Any 16 bytes: the version and variant
 * are not checked. Not in `lut_basic`: add it as `[[37, rtag_uuid]]`. Requires
 * `Uint8Array.prototype.toHex`.
 * @param {Uint8Array} v
 * @returns {string}
 * @throws {TypeError} when `v` is not a Uint8Array
 * @throws {RangeError} when not 16 bytes long
 */
const rtag_uuid = v => 16 === _need_bytes(v).length
  ? v.toHex().replace(/(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-')
  : _range_error()


//////////////////////////////////////////////////////
// Tags 21, 22 and 23: bytes, expected as text later (RFC 8949 §3.4.5.2)

/**
 * Tag 21: bytes that a converter to JSON should write as base64url, without padding. They are
 * written as bytes, not copied, as with `bytes`.
 *
 *     tag_base64url(Uint8Array.of(1, 2))    // d5 42 01 02
 *
 * The tag may also be around another item, for all the byte strings in it: write that as
 * `[tag(21), array(list, bytes)]`. For text that is base64url already, see `tag_base64url_text`.
 * @param {Uint8Array | ArrayBuffer | DataView} v
 * @returns {CBOR_Atom}
 * @throws {TypeError} for anything else, also for a string
 */
const tag_base64url = v => [0xd5, bytes(v)]

/**
 * Tag 22: as `tag_base64url`, but expected as base64, with padding. For text that is base64
 * already, see `tag_base64_text`.
 * @param {Uint8Array | ArrayBuffer | DataView} v
 * @returns {CBOR_Atom}
 * @throws {TypeError} for anything else, also for a string
 */
const tag_base64 = v => [0xd6, bytes(v)]

/**
 * Tag 23: as `tag_base64url`, but expected as base16, which is uppercase hex. There is no tag
 * for text that is hex already.
 * @param {Uint8Array | ArrayBuffer | DataView} v
 * @returns {CBOR_Atom}
 * @throws {TypeError} for anything else, also for a string
 */
const tag_base16 = v => [0xd7, bytes(v)]

const _b64url = /** @type {const} */ ({alphabet: 'base64url', omitPadding: true})

/**
 * Text that tag 21 expects for its content: base64url, without padding. Only for a byte
 * string: around another item the tag is for the byte strings in it, but this does not look
 * for those. Not in `lut_basic`, but in `lut_byte_encodings`. Requires
 * `Uint8Array.prototype.toBase64`.
 * @param {Uint8Array} v
 * @returns {string}
 * @throws {TypeError} when `v` is not a Uint8Array, such as an array or map of them
 */
const rtag_base64url = v => _need_bytes(v).toBase64(_b64url)

/**
 * Text that tag 22 expects for its content: base64, with padding. Otherwise as `rtag_base64url`.
 * @param {Uint8Array} v
 * @returns {string}
 * @throws {TypeError} when `v` is not a Uint8Array, such as an array or map of them
 */
const rtag_base64 = v => _need_bytes(v).toBase64()

/**
 * Text that tag 23 expects for its content: hex, in uppercase. Otherwise as `rtag_base64url`,
 * but requires `Uint8Array.prototype.toHex`.
 * @param {Uint8Array} v
 * @returns {string}
 * @throws {TypeError} when `v` is not a Uint8Array, such as an array or map of them
 */
const rtag_base16 = v => _need_bytes(v).toHex().toUpperCase()


//////////////////////////////////////////////////////
// Tags 33 and 34: text that is base64url or base64 (RFC 8949 §3.4.5.3)

/**
 * Tag 33: text that is base64url already, without padding. Written as-is, unchecked. To write
 * bytes, `tag_base64url` is smaller.
 * @param {string} v
 * @returns {CBOR_Atom}
 */
const tag_base64url_text = v => [0xd8, 33, text(v)]

/**
 * Bytes from the content of tag 33: base64url, as `Uint8Array.fromBase64` reads it, which this
 * requires. That accepts some text that RFC 8949 calls invalid: with spaces or line breaks, with
 * padding, or with padding bits that are not 0. So different texts may give the same bytes. Not
 * in `lut_basic`, but in `lut_byte_encodings`.
 * @param {string} v
 * @returns {Uint8Array}
 * @throws {TypeError} when `v` is not a string
 * @throws {SyntaxError} for characters outside the alphabet, a last block of 1 character, and
 *   padding of the wrong length
 */
const rtag_base64url_text = v => U8.fromBase64(v, _b64url)

/**
 * Tag 34: text that is base64 already, with padding. Written as-is, unchecked. To write bytes,
 * `tag_base64` is smaller.
 * @param {string} v
 * @returns {CBOR_Atom}
 */
const tag_base64_text = v => [0xd8, 34, text(v)]

/**
 * Bytes from the content of tag 34: base64, otherwise as `rtag_base64url_text`. Here it is
 * missing padding that is accepted, though not valid.
 * @param {string} v
 * @returns {Uint8Array}
 * @throws {TypeError} when `v` is not a string
 * @throws {SyntaxError} as `rtag_base64url_text`
 */
const rtag_base64_text = v => U8.fromBase64(v)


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
 * Decoders of the small tags, for `by_tag`: dates with a time, bignums, URIs, sets, maps, and
 * maps with text keys. Not `rtag_cbor`, for tag 24, `rtag_uuid`, for 37, nor `rtag_cbor_seq`,
 * for 63: add them as `[[24, rtag_cbor]]`. Nor `lut_date`, which needs `Temporal`, nor
 * `lut_byte_encodings`.
 * @type {CBOR_TagTable}
 */
const lut_basic = [
  [0, rtag_dt_str],
  [1, rtag_dt_epoch],
  [2, rtag_bignum], [3, rtag_bignum],
  [32, rtag_uri],
  [258, rtag_set],
  [259, rtag_map],
  [275, rtag_text_map],
]

/**
 * Decoders of dates without a time, for `by_tag`. Apart from `lut_basic`, and not in
 * `as_tag_common`, as they require `Temporal`, which not every supported browser has.
 * @type {CBOR_TagTable}
 */
const lut_date = [
  [100, rtag_date_epoch],
  [1004, rtag_date_str],
]

/**
 * Decoders of base64url, base64 and base16, for `by_tag`: 21, 22 and 23 give text, and 33 and
 * 34 bytes. Apart from `lut_basic`, and not in `as_tag_common`, so `decode` leaves these tags
 * as they are.
 * @type {CBOR_TagTable}
 */
const lut_byte_encodings = [
  [21, rtag_base64url],
  [22, rtag_base64],
  [23, rtag_base16],
  [33, rtag_base64url_text],
  [34, rtag_base64_text],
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
 * The class of the tags that `by_tag` gives, to tell them from other values: `v instanceof Tag`.
 * Only for that: `new Tag` has none of the properties. To make one, use
 * `by_tag()(['tag', n, content])`.
 */
const Tag = /** @type {Function & {readonly prototype: CBOR_Tag}} */ (/** @type {any} */ (class Tag {}))

/**
 * Any `Tag`, written again as it was read: its number, and its `body`, encoded by `fn`. Not its
 * `tval`, so bad content is kept, and nothing is converted. What `encode` of encoder.js uses.
 *
 *     encode(decode(u8))    // with the tags of `u8`, whether or not `decode` knows them
 *
 * The content is written by `untagged`, as it had no tag of its own when it was read: else `body`
 * would be a `Tag`. So encoders of your own for a Map, plain object, array or Uint8Array are not
 * used for `body` itself, only for what is inside it.
 *
 * @param {CBOR_Tag} v
 * @param {(v: any) => CBOR_Atom} fn encoder of the content, as for `untagged`
 * @returns {CBOR_Atom}
 */
const tag_any = (v, fn) => [bigtag(v.tag), untagged(v.body, fn)]

/**
 * Makes a function for `tag` of a `CBOR_AnyReader`, or of the `res` of `r_next` and `scan`,
 * that gives each tag as a `Tag`, with its number as `tag`, its content as `body`, and as `tval`
 * the content converted by the decoder in the tables given, the last of which wins for a tag
 * that is in several. For a tag in none, `tval` is `['tag', n, content]`.
 *
 *     const r_mine = r_any_std.with({tag: by_tag(lut_basic, [[24, rtag_cbor]])})
 *     r_mine(c).tval    // at d8 18 41 05: 5
 *
 * The content is converted when `tval` is first read, and the result kept. So bad content of a
 * tag does not stop reading the rest: only `tval` throws for it, each time. But what reads all
 * properties reads that too: `{...v}`, `JSON.stringify` and `structuredClone`.
 *
 * A decoder is called with the content and the tag number. Tags inside the content are not
 * converted, but have a `tval` of their own.
 *
 * To convert while reading, from the inside out, and throw at once for bad content:
 *
 *     r_any_std.with({tag: z => as_tag_common(z).tval})
 *
 * @param {...CBOR_TagTable} tables
 * @returns {(z: any) => CBOR_Tag}
 */
const by_tag = (...tables) => {
  let lut = new Map(tables.flat(1))
  return z => {
    let [, tag, body] = z, /** @type {CBOR_TagDecoder | 0 | undefined} */ decode_tag = lut.get(tag)
    return {
      __proto__: Tag.prototype,
      tag,
      get tval() {
        if (decode_tag) {
          z = decode_tag(body, tag)
          decode_tag = 0
        }
        return z
      },
      body } }
}

/** `by_tag` for all of `lut_basic` and `lut_typed_array`: what `r_any` and `decode` use. */
const as_tag_common = /* @__PURE__ */ by_tag(lut_basic, lut_typed_array)

export {
  bigtag,

  lut_basic, lut_date,
  lut_byte_encodings,
  lut_typed_array,

  Tag, tag_any, by_tag, as_tag_common,

  tag_dt_str, rtag_dt_str,
  tag_dt_epoch, rtag_dt_epoch,
  tag_date_epoch, rtag_date_epoch,
  tag_date_str, rtag_date_str,
  tag_bignum, rtag_bignum,
  tag_cbor, rtag_cbor,
  tag_cbor_seq, rtag_cbor_seq,
  tag_set, rtag_set,
  tag_map, rtag_map,
  tag_text_map, rtag_text_map,
  tag_self_describe, rtag_self_describe,
  tag_uri, rtag_uri,
  tag_uuid, rtag_uuid,
  tag_base64url, rtag_base64url,
  tag_base64, rtag_base64,
  tag_base16, rtag_base16,
  tag_base64url_text, rtag_base64url_text,
  tag_base64_text, rtag_base64_text,
  tag_typed_array, rtag_typed_array,
}
