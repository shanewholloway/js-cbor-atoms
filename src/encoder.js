import {
  U8, by_typenames as base_by_typenames, obj_types as core_obj_types, wtr_with, encode_with,
} from './encoder_core.js'
import { tag_bignum, tag_dt_str, tag_set, tag_uri, tag_typed_array } from './tags.js'

/** @import { CBOR_Encoder, CBOR_Kind, CBOR_ObjTypePairs, CBOR_TypeEncoder } from './encoder_core.js' */

// A superset of encoder_core.js with the same names, so switching between the two is
// only a change of import path. It adds the common `tag_*` encoders of tags.js, and
// its own `obj_types`, `by_typenames` and `encode` that use them for Dates, URLs, typed
// arrays, Sets and BigInts beyond 64 bits. Local exports take precedence over `export *`.
export * from './encoder_core.js'
export {
  tag_dt_str, tag_dt_epoch,
  tag_bignum,
  tag_uri,
  tag_set, tag_map, tag_text_map,
  tag_typed_array,
} from './tags.js' // only for what `decode` converts, by `by_tag_common`: import any other from there


//////////////////////////////////////////////////////
// All together

/**
 * Encoders by class: `obj_types` of encoder_core.js, and also:
 *
 * - Date: tag 0 date/time string (`tag_dt_str`)
 * - URL: tag 32 URI (`tag_uri`)
 * - typed arrays other than Uint8Array: RFC 8746 tag (`tag_typed_array`)
 * - Set: tag 258 around an array (`tag_set`)
 *
 * A plain object and a Map are both written as a map without a tag, which `decode` gives as an object when
 * all of its keys are text, else as a Map. So a Map with only text keys, or empty, comes back as an object:
 * to keep it a Map, use `encode.with([[Map, tag_map]])`, for tag 259. And `[Object, tag_text_map]` writes plain
 * objects in tag 275, for decoders that look for it.
 * @type {CBOR_ObjTypePairs}
 */
const obj_types = /* @__PURE__ */ core_obj_types.concat([ // not a spread, which bundlers keep
  [Date, tag_dt_str],
  [URL, tag_uri],
  [/* @__PURE__ */ Object.getPrototypeOf(U8), tag_typed_array], // TypedArray, the base of them all
  [Set, tag_set],
]);

/**
 * Encoders by `typeof` value: `by_typenames` of encoder_core.js with the `obj_types`
 * above, and BigInts of any size: those beyond 64 bits in tag 2 or 3 (`tag_bignum`). What `encode`
 * uses, and the usual base for overrides (`__proto__: by_typenames`), see `wtr_with`. To have larger
 * BigInts throw RangeError instead, add `bigint: w_bigint`.
 * @type {Readonly<Record<CBOR_Kind, CBOR_TypeEncoder> & {obj_types: CBOR_ObjTypePairs}>}
 */
const by_typenames = /** @type {any} */ ({
  __proto__: base_by_typenames,
  bigint: tag_bignum,
  obj_types,
});

/**
 * Encode any JavaScript value as CBOR bytes; a stand-in for `JSON.stringify`.
 * As `encode` in encoder_core.js, and also supports Dates, URLs, all typed arrays
 * (see `obj_types`), and BigInts beyond 64 bits (see `tag_bignum`). Sets are written in tag 258
 * (see `tag_set`), so that `decode` gives them again.
 * Everything else gives the same bytes. `encode.with` adds encoders for other classes, or replaces these.
 *
 * `encode.enc` is the same as a writer, for a value inside a larger item, e.g.
 * `tag_self_describe(c, v, encode.enc)`.
 * @type {CBOR_Encoder}
 * @throws {TypeError} for a cyclic structure, a string with lone surrogates, or
 *   an unsupported class
 * @throws {RangeError} for a Date that is invalid or outside the years 0000..9999, and a `Tag`
 *   or `Simple` with a number that `w_tag` or `w_simple` rejects
 */
const encode = /* @__PURE__ */ wtr_with(encode_with, by_typenames)


//////////////////////////////////////////////////////
// Exports

export {
  obj_types, by_typenames,
  encode, encode as default,
}
