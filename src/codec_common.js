const U8 = Uint8Array, AB = ArrayBuffer, DV = DataView;

/** @type {() => never} */
const _type_error = () => { throw new TypeError }

const _utf8dec = /* @__PURE__ */ new TextDecoder('utf-8', {ignoreBOM: true})

/**
 * View the bytes of `v` as a Uint8Array, without copying; a Uint8Array is
 * returned as is.
 * @param {unknown} v a Uint8Array, ArrayBuffer or DataView
 * @returns {Uint8Array}
 * @throws {TypeError} for anything else, including other typed arrays
 */
const _u8 = v =>
  (v instanceof U8) ? v
  : (v instanceof AB) ? new U8(v)
  : (v instanceof DV) ? new U8(v.buffer, v.byteOffset, v.byteLength)
  : _type_error();

/**
 * DataView of exactly the bytes of `z`: reading past its end throws RangeError.
 * @type {(z: Uint8Array) => DataView}
 */
const _dv = z => new DV(z.buffer, z.byteOffset, z.byteLength)


/**
 * Whether `v` is a plain object, also with a null prototype, as `obj` of encoder_core.js tells
 * them. From the prototype, as `v.constructor` may be a key of the data.
 * @type {(v: any) => boolean}
 */
const _is_plain = v => null != v && Object === (Object.getPrototypeOf(v)?.constructor ?? Object)


/**
 * @typedef {number} CBOR_Byte
 *   A single CBOR byte, 0..255 (e.g. `v_true`, `p7`, `n24`).
 * @typedef {CBOR_Byte | Uint8Array | readonly CBOR_Atom[]} CBOR_Atom
 *   Encoded CBOR, in order: a byte, a run of bytes, or nested atoms.
 *   Flatten depth-first to obtain the serialized bytes.
 * @typedef {CBOR_Byte | Uint8Array} CBOR_Part
 *   A flattened atom: a single byte or a run of bytes.
 */

/**
 * Concatenate bytes and Uint8Arrays, in order, into one new Uint8Array.
 * ArrayBuffers and DataViews are accepted too, as their bytes. Parts must be
 * flat already: use `flat_bytes` for nested atoms. The result is plain bytes, with no
 * header: `bytes` in encoder_core.js encodes a CBOR byte string.
 * @param {readonly (CBOR_Part | ArrayBuffer | DataView)[]} parts
 * @returns {Uint8Array}
 * @throws {TypeError} for any other part, including null and undefined
 */
function as_bytes(parts) {
  let len=0, i=0, p
  let views = parts.map(p =>
    'number' === typeof p ? (len+=1, p)
    : (p=_u8(p), len+=p.byteLength, p) )

  let z = new U8(len)
  for (p of views) {
    if ('number' === typeof p) {
      z[i++] = p
    } else {
      z.set(p, i)
      i += p.byteLength
    }
  }
  return z
}

/**
 * Serialize atoms -- single bytes, Uint8Arrays, or nested arrays of atoms --
 * into one new Uint8Array, in argument order. Single bytes are written in
 * place, so no per-byte arrays are allocated; Uint8Array parts are copied in.
 * The result never aliases an input, and is plain bytes, with no header added: `bytes`
 * in encoder_core.js encodes a CBOR byte string, as an atom.
 *
 *     flat_bytes(v_true)                          // Uint8Array [0xf5]
 *     flat_bytes(mval(0x80, 2), int(1), int(2))   // Uint8Array [0x82, 1, 2]
 *     flat_bytes([mval(0x80, 2), int(1), int(2)]) // same bytes
 *
 * @param {...CBOR_Atom} parts
 * @returns {Uint8Array}
 * @throws {TypeError} for null or undefined, wherever they are nested, and any other
 *   part that `as_bytes` rejects. They usually mean an item encoder forgot its
 *   `return`; use `v_null` or `v_undefined` to encode those values
 */
const flat_bytes = (...parts) =>
  // cast: the type of a recursive atom, flattened to any depth, is circular
  as_bytes(/** @type {any} */ (parts).flat(Infinity));

/** @import { CBOR_Cursor } from './decoder_core.js' */

/**
 * The `err` of a cursor, by default. Throws the `CBOR_Error` for malformed or truncated
 * input, in the item at `c.i0`. So what reads the first byte of an item must set that:
 * `r_head`, or else the reader itself.
 * @type {(c: Pick<CBOR_Cursor, 'i' | 'i0'>) => never}
 */
const _cbor_err = c => {
  let e = /** @type {any} */ (SyntaxError('cbor'))
  e.i0 = c.i0; e.i1 = c.i
  throw e
}

/**
 * Moves past `n` bytes, and returns the index they start at.
 * @type {(c: CBOR_Cursor, n: number, i?: number) => number}
 */
const _skip = (c, n, i=c.i) => (c.i = i+n) > c.u8.length ? c.err(c) : i // past the end: truncated

// single-argument identity function
/** @type {<T>(x: T) => T} */
const I = x=>x

export {
  U8, AB, DV, _u8, _dv, _type_error, _utf8dec, _is_plain,
  _cbor_err, _skip,
  I, flat_bytes, as_bytes,
}
