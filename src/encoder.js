import {
  U8, by_typenames as base_by_typenames, obj_types as base_obj_types, bind_encoder,
} from './encoder_core.js'
import { Tag, tag_any, tag_bignum, tag_dt_str, tag_uri, tag_typed_array } from './tags.js'

/** @import { CBOR_Encoder, CBOR_Kind, CBOR_ObjTypePairs, CBOR_TypeEncoder } from './encoder_core.js' */

// A superset of encoder_core.js with the same names, so switching between the two is
// only a change of import path. It adds `bigtag` and the `tag_*` encoders of tags.js, and
// its own `obj_types`, `by_typenames` and `encode` that use them for Dates, URLs, typed
// arrays, large BigInts, and a `Tag` of `decode`. Local exports take precedence over `export *`.
export * from './encoder_core.js' // with `tag_text_map`
export {
  bigtag, tag_bignum,
  tag_dt_str, tag_dt_epoch,
  tag_date_str, tag_date_epoch,
  tag_cbor, tag_cbor_seq,
  tag_set, tag_map,
  tag_uri, tag_uuid,
  tag_base64url, tag_base64, tag_base16,
  tag_base64url_text, tag_base64_text,
  tag_self_describe,
  tag_typed_array,
  tag_any,
} from './tags.js' // only the encoders: import the decoders from there


//////////////////////////////////////////////////////
// All together

/**
 * Encoders by class: `obj_types` of encoder_core.js, and also:
 *
 * - Date: tag 0 date/time string (`tag_dt_str`)
 * - URL: tag 32 URI (`tag_uri`)
 * - typed arrays other than Uint8Array: RFC 8746 tag (`tag_typed_array`, no copy)
 * - Tag, as `decode` gives for what it did not convert: the same tag again (`tag_any`)
 * @type {CBOR_ObjTypePairs}
 */
const obj_types = /* @__PURE__ */ base_obj_types.concat([ // not a spread, which bundlers keep
  [Date, tag_dt_str],
  [URL, tag_uri],
  [/* @__PURE__ */ Object.getPrototypeOf(U8), tag_typed_array], // TypedArray, the base of them all
  [Tag, tag_any],
]);

/**
 * Encoders by `typeof` value: `by_typenames` of encoder_core.js with the `obj_types`
 * above, and `tag_bignum` for BigInts of any size. What `encode` uses, and the
 * usual base for overrides (`__proto__: by_typenames`), see `bind_encoder`.
 * @type {Readonly<Record<CBOR_Kind, CBOR_TypeEncoder> & {obj_types: CBOR_ObjTypePairs}>}
 */
const by_typenames = /** @type {any} */ ({
  __proto__: base_by_typenames,
  obj_types,
  bigint: tag_bignum,
});

/**
 * Encode any JavaScript value as CBOR bytes; a stand-in for `JSON.stringify`.
 * As `encode` in encoder_core.js, and also supports Dates, URLs, all typed arrays
 * (see `obj_types`), BigInts of any size (see `tag_bignum`), and each `Tag` that `decode` of
 * decoder.js gives (see `tag_any`). Everything else gives
 * the same bytes. Also exported as `encode_tagged`, for use alongside the other
 * `encode`.
 *
 * `encode.enc` gives atoms, for composing into larger items, e.g.
 * `tag_self_describe(encode.enc(v))`.
 * @type {CBOR_Encoder}
 * @throws {TypeError} for a cyclic structure, a string with lone surrogates, or
 *   an unsupported class
 * @throws {RangeError} for a Date that is invalid or outside the years 0000..9999
 */
const encode = /* @__PURE__ */ bind_encoder(by_typenames)


//////////////////////////////////////////////////////
// Exports

export {
  obj_types, by_typenames,
  encode, encode as encode_tagged, encode as default,
}
