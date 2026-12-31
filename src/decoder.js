import { decode_with, iter_decode_with, r_any_std, as_obj } from './decoder_core.js'
import { as_tag_common } from './tags.js'

/** @import { CBOR_AnyResults } from './decoder_core.js' */

// Any item or document. Tags are a `Tag`, with a `tval` that converts the common ones: to
// a Date, URL, BigInt, Set, object or typed array.
// Over the atoms of decoder_core.js and the decoders of tags.js, which this includes in
// full. For tags as they are, and a smaller bundle, use `r_any_std` of decoder_core.js.
export * from './decoder_core.js'
export * from './tags.js'

/**
 * Any one item, as `r_any_std`, but each tag as a `Tag`, with a `tval` that converts the
 * common ones: dates, bignums, URIs, sets, maps with text keys and typed arrays; see
 * `by_tag`. What `decode` uses. For other tags:
 *
 *     r_any.with({tag: by_tag(lut_basic, [[24, rtag_cbor]])})
 */
const r_any = /* @__PURE__ */ r_any_std.with({tag: as_tag_common})

/**
 * Any one item, as `r_any`, with maps as objects, by `Object.fromEntries`. Keys become
 * property names, so 1 and '1' collide, and integer-like keys move to the front.
 */
const r_any_obj = /* @__PURE__ */ r_any_std.with({map: as_obj, tag: as_tag_common})

/**
 * Decode `u8` as exactly one document, with maps as Map: `decode_with` with `r_any`. `kw`
 * chooses what to build instead, as `r_any.with(kw)`. It can be a callback, `list.map(decode)`,
 * as an index for `kw` changes nothing.
 *
 *     decode(encode(new Date(0))).tval            // 1970-01-01T00:00:00.000Z
 *     decode(u8, {map: as_obj})                   // maps as objects, at every level
 *
 * @type {(u8: Uint8Array, kw?: CBOR_AnyResults | number) => any}
 */
const decode = (u8,kw) => decode_with(r_any, u8, /** @type {CBOR_AnyResults} */ (kw))

/**
 * Iterate over the documents in `u8`, with the values of `decode`: `iter_decode_with` with
 * `r_any`, and `kw` as for `decode`.
 * @type {(u8: Uint8Array, kw?: CBOR_AnyResults) => Generator<any, void, unknown>}
 */
const iter_decode = (u8,kw) => iter_decode_with(r_any, u8, kw)

export {
  r_any, r_any_obj,
  decode, decode as default,
  iter_decode,
}
