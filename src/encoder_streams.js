import { U8, _item, _type_error } from './codec_common.js'
import { WCursor, by_typenames, wtr_with } from './encoder.js'

/** @import { CBOR_WCursor, CBOR_Writer } from './encoder_core.js' */

// Writing for streams: chunks as they fill up, in place of one Uint8Array.
// Not part of encoder.js: import them from here.

/**
 * A cursor that gives a list of chunks. When one is full, it is copied out, and the buffer is used again: where
 * a `WCursor` copies all to a larger buffer, over and over.
 *
 *     encode_rope_with(encode.enc, v)    // [Uint8Array, ...]
 *
 * Each chunk has a buffer of its own, so it can be transferred. They end anywhere but inside of a header or
 * number; a string of `size` or longer is a chunk of its own. An atom that throws leaves a part of its item
 * in the chunks: use none of those that were not taken yet.
 * @extends {WCursor<Uint8Array[]>}
 */
class WRopeCursor extends WCursor {
  /** @param {number} [size] of a chunk, at most, but for long strings; and at least 128 */
  constructor(size=65536) {
    super()
    this.size = Math.max(size, 128) // `w_text` goes back up to 65 bytes, to write again: never past a cut
    /** @type {Uint8Array[]} */
    this.list = []
  }

  /**
   * As of `WCursor`: moves past `n` bytes that are all in one chunk, and returns the index they start at.
   * @param {number} n
   * @returns {number}
   */
  adv(n) {
    if (this.i + n > this.size) this._cut()
    return super.adv(n)
  }

  /**
   * Writes all of `u8`. When it is long, it is a chunk of its own: as it is, if `owned`, else a copy.
   * @param {Uint8Array} u8
   * @param {boolean} [owned] whether nobody else uses it any more
   */
  buf(u8, owned) {
    if (u8.length < this.size) super.buf(u8)
    else {
      this._cut()
      this.list.push(owned ? u8 : new U8(u8))
    }
  }

  _cut() {
    if (this.i) {
      this.list.push(/** @type {any} */ (super.fin()))
      this.u8 = this._take()
    }
    this.u8 = this.u8.subarray() // the same bytes, but `_item` tells by it that something was written
  }

  /** The chunks that are full, which it then forgets. Go on writing after it. */
  take() {
    let {list} = this
    this.list = []
    return list
  }

  /** All chunks that are left, with the last. */
  fin() {
    let /** @type {any} */ z = super.fin()
    if (z.length) this.list.push(z)
    return this.take()
  }
}

/**
 * Encodes each item of `source` by `w_fn`, one after the other, as chunks of bytes: a CBOR sequence.
 *
 *     ReadableStream.from(aiter_encode_items(encode.enc, source))
 *
 * A chunk is given once it is full, and the last at the end. So items are held back until then: for a
 * source that is slow, give a cursor with a smaller `size`, or use `encode_with` for each item.
 *
 * @template T
 * @param {CBOR_Writer<T>} w_fn
 * @param {AsyncIterable<T> | Iterable<T>} source
 * @param {WRopeCursor} [c]
 * @returns {AsyncGenerator<Uint8Array, void, unknown>}
 * @throws what `w_fn` or `source` does. The items that were held back are lost then
 * @throws {TypeError} when `w_fn` writes nothing
 */
async function * aiter_encode_items(w_fn, source, c=new WRopeCursor) {
  for await (let v of source) {
    _item(c, w_fn, v)
    yield * c.take()
  }
  yield * c.fin()
}

/**
 * As `encode_with`, but gives the chunks. Apart from it, so that a bundle has this cursor only when it is used.
 *
 *     encode_rope_with(w_text, 'a')    // [61 61]
 *
 * @template [T=undefined]
 * @param {CBOR_Writer<T>} w_fn
 * @param {T} [v]
 * @param {WRopeCursor} [c]
 * @returns {Uint8Array[]}
 * @throws {TypeError} when `w_fn` writes nothing, or something is left in `c`
 */
function encode_rope_with(w_fn, v, c=new WRopeCursor) {
  if (c.i || c.list.length) _type_error() // must be empty
  _item(c, w_fn, /** @type {any} */ (v))
  return c.fin()
}

/**
 * The bytes that `encode` of encoder.js gives, as chunks: for large values, for a `Blob` or a stream.
 * With encoders of your own, make one by `encode_rope.with`, or `wtr_with(encode_rope_with, proto)`.
 */
const encode_rope = /* @__PURE__ */ wtr_with(encode_rope_with, by_typenames)

export {
  WRopeCursor,
  aiter_encode_items,
  encode_rope_with,

  encode_rope,
  encode_rope as default,
}
