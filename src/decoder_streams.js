import { U8, _type_error, _cbor_err, _skip } from './codec_common.js'
import { cbor_cursor, r_head } from './decoder_core.js'

/** @import { CBOR_AnyReader, CBOR_Cursor } from './decoder_core.js' */

// Streams of bytes, split anywhere: regrouped into complete atoms, or read as documents.
// Not part of decoder.js: import them from here.

/**
 * Regroups a stream of bytes, split anywhere, so that no atom is cut but a long string.
 * Yields pairs, whose bytes joined are those of the source:
 *
 * - `[true, u8]`: one or more complete atoms. A string is one with its body, if that is
 *   all there; else its header is the last atom, and its body follows
 * - `[false, u8]`: a part of the body of that string, of any size but empty. The next
 *   `true` is after its end
 *
 *     // 83 01 43 aa | bb cc 61 61, where | is between chunks
 *     // [true, 83 01 43], [false, aa], [false, bb cc], [true, 61 61]
 *
 * Holds back only a header that is cut, so at most 8 bytes, and needs no limit for them.
 * Atoms are not matched up: neither documents, counts nor breaks are checked. The bytes
 * are copies, so the source may reuse its chunks.
 *
 * @param {AsyncIterable<Uint8Array> | Iterable<Uint8Array>} source chunks of any size
 * @returns {AsyncGenerator<[is_cbor: boolean, u8: Uint8Array], void, unknown>}
 * @throws {SyntaxError} for a malformed header, after all atoms before it, and when the
 *   source ends inside an atom. `i0` and `i1` count from the start of the stream
 * @throws {TypeError} for a chunk that is not a Uint8Array
 */
async function * iter_atoms(source) {
  let held = new U8(0) // start of a header that was cut
  let base = 0 // where the bytes at hand start in the stream
  let left = 0 // bytes to come of a string body
  let /** @type {any} */ bad // the last atom that is cut or malformed, in the stream
  let z = held, end = 0 // the bytes at hand

  // in place of throwing: notes what is bad, and lets breaks and indefinite lengths pass
  let note = (/** @type {CBOR_Cursor} */ c) => {
    let i0 = /** @type {number} */ (c.i0), b = z[i0]
    if (c.i > end || (b & 31) < 31 || b < 64 || 0xdf === b) bad = {i0: base + i0, i: base + c.i}
    return 0
  }

  for await (let u8 of source) {
    if (!(u8 instanceof U8)) _type_error()
    // joined here, not by `as_bytes`, which would add an eighth to a bundle of this alone
    z = new U8(end = held.length + u8.length)
    z.set(held); z.set(u8, held.length)

    let start = Math.min(left, end), i = start // up to `i` is complete
    if (start) yield [false, z.slice(0, start)]
    if (!(left -= start)) bad = 0

    let c = cbor_cursor(z, i, note)
    while (i < end) {
      let [m, n] = r_head(c)
      if (bad) break
      if (1 === m >> 1) { // 2 or 3: a string
        i = c.i
        _skip(c, n)
        if (bad) { left = c.i - end; break } // cut in the body
      }
      i = c.i
    }

    if (i > start) yield [true, z.slice(start, i)]
    if (bad && !left && c.i <= end) _cbor_err(bad)
    if (left && i < end) {
      yield [false, z.slice(i)]
      i = end
    }
    held = z.slice(i)
    base += i
  }

  if (bad) _cbor_err(bad)
}

/**
 * The value of each document in a stream, split anywhere, built as its bytes arrive. Each is
 * yielded as soon as its last byte does, before asking `source` for more.
 *
 *     for await (let v of iter_docs(r_any, source)) ...
 *
 * The values and errors are those of `iter_decode_with` for all of the bytes at once. What
 * the functions of `r_any` throw is passed on as it is. The `i1` given to `open` is not a
 * position in the stream.
 *
 * There is no limit: a source that you don't trust decides how much is held, though only of
 * bytes that arrived, as a declared length allocates nothing. "Streams" in docs/decoding.md
 * has a way to add one.
 *
 * The source may reuse its chunks. Byte strings are views of a copy, so a small one may keep
 * more than its own bytes in memory: `slice()` it to keep it for long. Nesting does not use
 * the call stack.
 *
 * @param {CBOR_AnyReader} r_any what builds the values, such as `r_any_std`, or `r_any` of
 *   decoder.js; other readers can't stop inside a document
 * @param {AsyncIterable<Uint8Array> | Iterable<Uint8Array>} source chunks of any size
 * @returns {AsyncGenerator<any, void, unknown>}
 * @throws {SyntaxError} for malformed input, and a source that ends inside a document; after
 *   all documents before it. `i0` and `i1` count from the start of the stream
 * @throws {TypeError} for a chunk that is not a Uint8Array
 */
async function * iter_docs(r_any, source) {
  let buf = new U8(0), ended = false // `c.u8` is the part of `buf` that is filled
  let base = 0 // where `buf` starts in the stream
  let c = cbor_cursor(buf, 0, ({i0, i}) => {
    if (short(0)) throw c // cut: not an error yet
    _cbor_err({i0: base + /** @type {number} */ (i0), i: base + i})
  })
  let short = (/** @type {number} */ n) => !ended && c.i + n > c.u8.length

  let chunks = fill() // `next()` adds one to `buf`, and may move `c.i`
  let /** @type {[fn: (v: any) => any, ind: number][]} */ stack = [] // open items
  try {
    for (;;) {
      while (short(1)) await chunks.next()
      if (c.i === c.u8.length && !stack.length) return // ended
      // an indefinite length looks for the break, so at one byte after each item in it
      let b = c.u8[c.i], ind = +[0x5f, 0x7f, 0x9f, 0xbf].includes(b)
      // a tag looks at the first byte of its content, after a header of 1 to 9 bytes
      let more = b < 0xc0 || b > 0xdb ? ind : b < 0xd8 ? 1 : 1 + (1 << b - 0xd8)
      while (short(1 + more)) await chunks.next()

      let i = c.i, v
      try { v = r_any.step(c) }
      catch (err) {
        if (err !== c) throw err
        let n = c.i - i // try again only once all of these are there
        c.i = i
        while (short(n)) await chunks.next()
        continue
      }

      // gives it to the item it is in, which may complete that one too
      for (let top; 'function' !== typeof v && (top = stack.pop());) {
        while (short(ind = top[1])) await chunks.next()
        v = top[0](v)
      }
      if ('function' === typeof v) stack.push([v, ind])
      else yield v
    }
  }
  catch (err) { await chunks.throw(err) } // throws `err`, whatever stopping the source does
  finally { await chunks.return() } // stops the source

  async function * fill() {
    for await (let u8 of source) {
      if (!(u8 instanceof U8)) _type_error()
      let rest = c.u8.subarray(c.i)
      if (c.u8.length + u8.length > buf.length) { // keep `rest`, with room for as much again
        buf = new U8(2*rest.length + u8.length)
        buf.set(rest)
        base += c.i; c.i_tag = /** @type {number} */ (c.i_tag) - c.i; c.i = 0
      }
      let end = c.i + rest.length
      buf.set(u8, end)
      c.u8 = buf.subarray(0, end + u8.length)
      yield
    }
    ended = true
  }
}

export { iter_atoms, iter_docs }
