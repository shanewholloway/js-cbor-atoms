import { decode_with, iter_decode_with, r_any_std, as_obj } from './decoder_core.js'
import { as_tag_common } from './tags.js'

// Any item or document. Common tags have a `decode_tag()` that converts them: to a Date,
// URL, BigInt, Set or typed array.
// Over the atoms of decoder_core.js and the decoders of tags.js, which this includes in
// full. For tags as they are, and a smaller bundle, use `r_any_std` of decoder_core.js.
export * from './decoder_core.js'
export * from './tags.js'

/**
 * Any one item, as `r_any_std`, and with a `decode_tag()` on common tags: dates, bignums,
 * URIs, sets and typed arrays; see `by_tag`. What `decode` uses. For other tags:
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
 * Decode `u8` as exactly one document, with maps as Map: `decode_with` with `r_any`. Takes
 * only the input, so it can be a callback: `list.map(decode)`.
 *
 *     decode(encode(new Date(0))).decode_tag()    // 1970-01-01T00:00:00.000Z
 *
 * @type {(u8: Uint8Array) => any}
 */
const decode = u8 => decode_with(r_any, u8)

/**
 * Iterate over the documents in `u8`, with the values of `decode`: `iter_decode_with` with
 * `r_any`.
 * @type {(u8: Uint8Array) => Generator<any, void, unknown>}
 */
const iter_decode = u8 => iter_decode_with(r_any, u8)

export {
  r_any, r_any_obj,
  decode, decode as default,
  iter_decode,
}
