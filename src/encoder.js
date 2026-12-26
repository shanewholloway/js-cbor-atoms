import {
  U8, mval, mbig, int, float, bstr, tstr, flat, u8_flat,
  by_typenames as base_by_typenames, obj_types as base_obj_types, bind_encoder,
} from './encoder_core.js'

/** @import { CBOR_Atom, CBOR_Encoder, CBOR_Kind, CBOR_ObjTypePairs, CBOR_TypeEncoder } from './encoder_core.js' */

// A superset of encoder_core.js with the same names, so switching between the two is
// only a change of import path. It adds `tag_*` helpers, `bigtag` and `bignum`,
// and its own `obj_types`, `by_typenames` and `encode` that use them for Dates, URLs,
// typed arrays and large BigInts. Local exports take precedence over `export *`.
export * from './encoder_core.js'


//////////////////////////////////////////////////////
// Large tag numbers and integers

/**
 * Tag header (major type 6) for a BigInt tag number, 0n .. 2n**64n-1n.
 * Follow it with exactly one data item, the tag content.
 * @type {(n: bigint) => CBOR_Atom}
 * @throws {RangeError} beyond the 64-bit argument range
 */
const bigtag = n => mbig(0xc0, n)

// Arbitrary-size integers (RFC 8949 §3.4.3). Preferred serialization: values
// that fit a 64-bit argument use major type 0/1; larger magnitudes use
// tag 2 (unsigned) or tag 3 (negative, encodes -1-n) around a big-endian
// byte string without leading zeros.
/**
 * Arbitrary-size integer, preferred serialization: major type 0 or 1 when it
 * fits a 64-bit argument, else tag 2 or 3 around a big-endian byte string.
 * The tagged form requires `Uint8Array.fromHex`.
 * @param {bigint} v
 * @returns {CBOR_Atom}
 */
function bignum(v) {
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


//////////////////////////////////////////////////////
// Common tags
//
// Each helper is standalone (no shared module-level state), so bundlers drop
// the ones you don't import. Use `tag(n)` / `bigtag(n)` directly for others.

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
  return [0xc0, tstr(v)]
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
 * Tag 24: encoded CBOR data item, wrapped in a byte string. The atom is
 * flattened to size the byte string, but its bytes are not copied.
 * @param {CBOR_Atom} v the item to embed
 * @returns {CBOR_Atom}
 * @throws {TypeError} for null or undefined, as `flat`
 */
function tag_cbor(v) {
  let parts = /** @type {any[]} */ ([v].flatMap(flat)), len=0, p
  for (p of parts) len += p.byteLength ?? 1
  return [0xd8, 24, mval(0x40, len), parts]
}

/**
 * Tag 32: URI (RFC 3986), as a text string. Accepts a URL or a string; the
 * string is written as-is, unchecked.
 * @param {URL | string} v
 * @returns {CBOR_Atom}
 */
const tag_uri = v => [0xd8, 32, tstr(''+v)]

/**
 * Tag 55799: self-described CBOR. Prefixes `d9 d9 f7`, which marks the bytes
 * as CBOR without changing the meaning of the wrapped item.
 * @param {CBOR_Atom} v
 * @returns {CBOR_Atom}
 */
const tag_self_describe = v => [0xd9, 0xd9, 0xf7, v]


/**
 * RFC 8746 typed array (tags 64..87, except 76 and the f128 tags 83, 87):
 * a byte string holding the elements in host byte order, tagged with their
 * element type and endianness. No bytes are copied, as with `bstr`.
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


//////////////////////////////////////////////////////
// All together

/**
 * Encoders by class: `obj_types` of encoder_core.js, and also:
 *
 * - Date: tag 0 date/time string (`tag_dt_str`)
 * - URL: tag 32 URI (`tag_uri`)
 * - typed arrays other than Uint8Array: RFC 8746 tag (`tag_typed_array`, no copy)
 * @type {CBOR_ObjTypePairs}
 */
const obj_types = /* @__PURE__ */ base_obj_types.concat([ // not a spread, which bundlers keep
  [Date, tag_dt_str],
  [URL, tag_uri],
  [/* @__PURE__ */ Object.getPrototypeOf(U8), tag_typed_array], // TypedArray, the base of them all
]);

/**
 * Encoders by `typeof` value: `by_typenames` of encoder_core.js with the `obj_types`
 * above, and `bignum` for BigInts of any size. What `encode` uses, and the
 * usual base for overrides (`__proto__: by_typenames`), see `bind_encoder`.
 * @type {Readonly<Record<CBOR_Kind, CBOR_TypeEncoder> & {obj_types: CBOR_ObjTypePairs}>}
 */
const by_typenames = /** @type {any} */ ({
  __proto__: base_by_typenames,
  obj_types,
  bigint: bignum,
});

/**
 * Encode any JavaScript value as CBOR bytes; a stand-in for `JSON.stringify`.
 * As `encode` in encoder_core.js, and also supports Dates, URLs, all typed arrays
 * (see `obj_types`), and BigInts of any size (see `bignum`). Everything else gives
 * the same bytes. Also exported as `encode_tagged`, for use alongside the other
 * `encode`.
 *
 * `encode.enc` gives atoms, for composing into larger items, e.g.
 * `tag_cbor(encode.enc(v))`.
 * @type {CBOR_Encoder}
 * @throws {TypeError} for a cyclic structure, a string with lone surrogates, or
 *   an unsupported class
 * @throws {RangeError} for a Date that is invalid or outside the years 0000..9999
 */
const encode = /* @__PURE__ */ bind_encoder(by_typenames)


//////////////////////////////////////////////////////
// Exports

export {
  bigtag, bignum,

  tag_dt_str, tag_dt_epoch,
  tag_cbor, tag_uri,
  tag_self_describe,
  tag_typed_array,

  obj_types, by_typenames,
  encode, encode as encode_tagged, encode as default,
}
