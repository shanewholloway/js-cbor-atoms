import { as_obj_or_map, decode_with, iter_decode_with, r_any_std } from './decoder_core.js'
import { by_tag_common } from './tags.js'

/** @import { CBOR_DecodeOptions } from './decoder_core.js' */

// Any item or document, with the common tags as what they stand for: a Date, BigInt, URL, Set,
// Map, object or typed array. Any other stays a `Tag`. A map without a tag is an object when all of
// its keys are text, else a Map.
// Over the atoms of decoder_core.js and those decoders of tags.js, which this includes. For every
// tag as a `Tag`, every map as a Map, and a smaller bundle, use `r_any_std` of decoder_core.js.
export * from './decoder_core.js'
export {
  rtag_dt_str, rtag_dt_epoch,
  rtag_bignum,
  rtag_uri,
  rtag_set, rtag_map, rtag_text_map,
  rtag_typed_array,
  lut_basic, lut_typed_array,
  by_tag, by_tag_common,
} from './tags.js' // only what `by_tag_common` has: import any other from there

/**
 * @template [T=any]
 * @typedef {import('./tags.js').CBOR_TagDecoder<T>} CBOR_TagDecoder
 */
/** @typedef {import('./tags.js').CBOR_TagTable} CBOR_TagTable */

/**
 * Any one item, as `r_any_std`, but the common tags converted: dates, bignums, URIs, sets, maps,
 * maps with text keys and typed arrays; see `by_tag`. One whose content is bad stays a `Tag`, with
 * an `error`, and so does one directly around another tag, without. What `decode` uses. For other tags:
 *
 *     r_any.with({tag: by_tag(lut_basic, [[24, rtag_cbor]])})
 *
 * And a map without a tag is an object when all of its keys are text, and none is repeated or
 * is `__proto__`; else a `CBORMap`: see `as_obj_or_map`. So the type depends on the data. To always have a Map:
 *
 *     r_any.with({map: as_map})
 *
 * For the same values in a smaller bundle, but slower, use `as_obj_or_map_lean`, and not this or `decode`:
 *
 *     const r_lean = r_any_std.with({tag: by_tag_common, map: as_obj_or_map_lean})
 *     decode_with(r_lean, u8)
 *
 * The map that is itself the content of a tag which is not converted, the `body` of a `Tag`, is always
 * a `CBORMap`.
 */
const r_any = /* @__PURE__ */ r_any_std.with({tag: by_tag_common, map: as_obj_or_map})

/**
 * Decode `u8` as exactly one document, with the values that `r_any` builds: `decode_with` with
 * that. `kw` chooses what to build instead, as `r_any.with(kw)`. It can be a callback,
 * `list.map(decode)`, as an index for `kw` changes nothing.
 *
 *     decode(encode(new Date(0)))                   // 1970-01-01T00:00:00.000Z
 *     decode(u8, {map: as_map})                     // every map as a Map, also with only text keys
 *     decode(u8, {tag: z => z})                     // every tag as a `Tag`, to encode them again
 *     decode(u8, {tag_error(err) { throw err }})    // refuses bad content of a tag
 *     decode(u8, {cache: null})                     // keeps no keys; or [], for a cache of its own
 *
 * Short keys of objects are kept in a cache that all calls share, by default, to use them again: see
 * `CBOR_DecodeOptions`.
 *
 * "Decoded values" in docs/encoding.md has what `encode` writes for the result.
 *
 * Bad content of a tag does not throw, by default: there may be a `Tag` where a Date should be.
 *
 * @type {(u8: Uint8Array, kw?: CBOR_DecodeOptions | number) => any}
 */
const decode = (u8,kw) => decode_with(r_any, u8, /** @type {CBOR_DecodeOptions} */ (kw))

/**
 * Iterate over the documents in `u8`, with the values of `decode`: `iter_decode_with` with
 * `r_any`, and `kw` as for `decode`.
 * @type {(u8: Uint8Array, kw?: CBOR_DecodeOptions) => Generator<any, void, unknown>}
 */
const iter_decode = (u8,kw) => iter_decode_with(r_any, u8, kw)

export {
  r_any,
  decode, decode as default,
  iter_decode,
}
