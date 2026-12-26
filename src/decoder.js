import { _cbor_err } from './decoder_core.js'
import { rval_map } from './decoder_coll.js'

/** @import { CBOR_Entry, CBOR_ReadEntry } from './decoder_core.js' */
/** @import { CBOR_Document } from './decoder_coll.js' */

// A superset of decoder_core.js, which reads headers and entries: this adds the
// handlers and builders that assemble entries into JavaScript values.
export * from './decoder_core.js'

export * from './decoder_coll.js'

/**
 * Decode `u8` as exactly one document, with maps as Map: `decode` with `rval_map`.
 * @param {Uint8Array} u8
 * @returns {any}
 */
export default u8 => decode(rval_map, u8)

/**
 * Decode `u8` as exactly one document. Byte strings are views of `u8`, not copies: do
 * not change its bytes while the result is in use.
 * @param {CBOR_ReadEntry} rval such as `rval_map` or `rval_obj`
 * @param {Uint8Array} u8
 * @returns {any}
 * @throws {SyntaxError} for malformed, truncated or empty input
 * @throws {RangeError} when bytes follow the document
 * @throws {Error} for strings that are indefinite-length, or longer than 2**53 - 1
 */
export function decode(rval, u8) {
  let e = decode_one(rval,u8)
  if (0 === e.w) _cbor_err() // truncated
  if (e.w !== u8.length) throw new RangeError() // extra bytes at end
  return e.v
}

/**
 * Iterate over the documents in `u8` from `i`, yielding each as `decode_one`
 * returns it. Empty input yields nothing. Lazy: errors are thrown only after
 * every earlier document was yielded.
 * @param {CBOR_ReadEntry} rval such as `rval_map` or `rval_obj`
 * @param {Uint8Array} u8
 * @param {number} [i] start index
 * @returns {Generator<CBOR_Document, void, unknown>}
 * @throws {SyntaxError} for malformed or truncated input
 * @throws {Error} for strings that are indefinite-length, or longer than 2**53 - 1
 */
export function * iter_decode(rval, u8, i=0) {
  while (i < u8.length) {
    let e = decode_one(rval,u8,i)
    if (0 === e.w) _cbor_err() // truncated
    yield /** @type {CBOR_Document} */ (e)
    i += e.w
  }
}


/**
 * Decode the document at `i0`, whatever follows it. The next one starts at `i0 + w`.
 *
 * Truncated or empty input does not throw, but gives the `und` entry of `rval`:
 * `w` is 0, and `v` is how many more bytes are needed, at least.
 * @param {CBOR_ReadEntry} rval such as `rval_map` or `rval_obj`
 * @param {Uint8Array} u8
 * @param {number} [i0] start index
 * @returns {CBOR_Document | CBOR_Entry}
 * @throws {SyntaxError} for malformed input
 * @throws {Error} for strings that are indefinite-length, or longer than 2**53 - 1
 */
export function decode_one(rval, u8, i0=0) {
  let /** @type {CBOR_Entry[]} */ stack = []

  for(let i=i0;;) {
    let e = rval(u8,i)
    if (0 === e.w) return e // underflow
    i += e.w

    let doc = _run_stack(stack, e)
    if (doc) {
      doc.w = i - i0 // calculate total width
      return doc
    }
  }
}


/**
 * Apply one entry to the stack of open items: entries with their next builder
 * as `v`. A completed value may also complete the items around it.
 * @param {CBOR_Entry[]} stack
 * @param {CBOR_Entry} e
 * @returns {CBOR_Document | undefined} the document when complete, with `w` left
 *   for the caller to set
 */
function _run_stack(stack, e) {
  let {op,v} = e, is_brk = 'brk'===op
  while ('function' !== typeof v) {
    let tip = stack.pop()
    if (is_brk && !tip?.indef) _cbor_err() // nothing here to break
    if (!tip) return {op:'doc',w:0,v}

    v = tip.v(v, is_brk)
    if (is_brk && 'function' === typeof v) _cbor_err() // a break must complete its item
    is_brk = false // only for the innermost builder
    e = tip
  }
  e.v = v
  stack.push(e)
}

