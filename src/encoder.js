import {
  U8, by_typenames as base_by_typenames, obj_types as core_obj_types, bind_encoder,
} from './encoder_core.js'
import { tag_dt_str, tag_set, tag_text_map, tag_uri, tag_typed_array } from './tags.js'

/** @import { CBOR_Encoder, CBOR_Kind, CBOR_ObjTypePairs, CBOR_TypeEncoder } from './encoder_core.js' */

// A superset of encoder_core.js with the same names, so switching between the two is
// only a change of import path. It adds the common `tag_*` encoders of tags.js, and
// its own `obj_types`, `by_typenames` and `encode` that use them for Dates, URLs, typed
// arrays, Sets, and plain objects. Local exports take precedence over `export *`.
export * from './encoder_core.js'
export {
  tag_dt_str, tag_dt_epoch,
  tag_uri,
  tag_set, tag_map, tag_text_map,
  tag_typed_array,
} from './tags.js' // only for what `decode` converts, by `as_tag_common`: import any other from there


//////////////////////////////////////////////////////
// All together

/**
 * Encoders by class: `obj_types` of encoder_core.js, and also:
 *
 * - Date: tag 0 date/time string (`tag_dt_str`)
 * - URL: tag 32 URI (`tag_uri`)
 * - typed arrays other than Uint8Array: RFC 8746 tag (`tag_typed_array`, no copy)
 * - Set: tag 258 around an array (`tag_set`)
 * - Object, for plain objects only: tag 275 around a map with text keys (`tag_text_map`)
 * @type {CBOR_ObjTypePairs}
 */
const obj_types = /* @__PURE__ */ core_obj_types.concat([ // not a spread, which bundlers keep
  [Date, tag_dt_str],
  [URL, tag_uri],
  [/* @__PURE__ */ Object.getPrototypeOf(U8), tag_typed_array], // TypedArray, the base of them all
  [Set, tag_set],
  [Object, tag_text_map], // plain objects
]);

/**
 * Encoders by `typeof` value: `by_typenames` of encoder_core.js with the `obj_types`
 * above. What `encode` uses, and the usual base for overrides (`__proto__: by_typenames`),
 * see `bind_encoder`. For BigInts of any size, add `bigint: tag_bignum`, of tags.js.
 * @type {Readonly<Record<CBOR_Kind, CBOR_TypeEncoder> & {obj_types: CBOR_ObjTypePairs}>}
 */
const by_typenames = /** @type {any} */ ({
  __proto__: base_by_typenames,
  obj_types,
});

/**
 * Encode any JavaScript value as CBOR bytes; a stand-in for `JSON.stringify`.
 * As `encode` in encoder_core.js, and also supports Dates, URLs, and all typed arrays
 * (see `obj_types`). Sets are written in tag 258 (see `tag_set`), and plain objects in 275
 * (see `tag_text_map`), so that `decode` gives them again. Everything else gives the same
 * bytes. Also exported as `encode_tagged`, for use alongside the other `encode`.
 *
 * `encode.enc` gives atoms, for composing into larger items, e.g.
 * `tag_self_describe(encode.enc(v))`.
 * @type {CBOR_Encoder}
 * @throws {TypeError} for a cyclic structure, a string with lone surrogates, or
 *   an unsupported class
 * @throws {RangeError} for a Date that is invalid or outside the years 0000..9999, a BigInt
 *   outside the 64-bit argument range, and a `Tag`
 *   or `Simple` with a number that `tag` or `simple` rejects
 */
const encode = /* @__PURE__ */ bind_encoder(by_typenames)


//////////////////////////////////////////////////////
// Exports

export {
  obj_types, by_typenames,
  encode, encode as encode_tagged, encode as default,
}
