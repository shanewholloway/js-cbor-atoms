const U8 = Uint8Array, AB = ArrayBuffer, DV = DataView;

/** @type {() => never} */
const _type_error = () => { throw new TypeError }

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
 * flat already: use `u8_flat` for nested atoms.
 * @param {readonly (CBOR_Part | ArrayBuffer | DataView)[]} parts
 * @returns {Uint8Array}
 * @throws {TypeError} for any other part, including null and undefined
 */
function u8_concat(parts) {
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
 * Flatten a (nested) atom depth-first into parts; usable as a `.flatMap`
 * callback. Bytes stay numbers, Uint8Arrays pass through by reference (no
 * byte data is copied), and zero-width Uint8Arrays are dropped.
 *
 *     let parts = atoms.flatMap(flat)   // CBOR_Part[]
 *     let parts = flat([atom])          // CBOR_Part[]
 *
 * Called directly on a non-array atom it returns that part itself (or `[]`
 * when zero-width), so wrap a lone atom in an array to always get an array.
 *
 * null and undefined are not atoms and throw, wherever they are nested: they
 * usually mean an item encoder forgot its `return`, and dropping them would
 * leave a header counting items that are not there. Use `v_null` or
 * `v_undefined` to encode those values.
 *
 * @param {CBOR_Atom} v
 * @returns {CBOR_Part | CBOR_Part[]}
 * @throws {TypeError} for null or undefined
 */
const flat = v =>
  Array.isArray(v) ? v.flatMap(flat)
    : null == v ? _type_error() // flat() expects an atom; did an encoder forget to return?
    : 0 === /** @type {any} */ (v).byteLength ? []
    : /** @type {CBOR_Part} */ (v);

/**
 * Serialize atoms -- single bytes, Uint8Arrays, or nested arrays of atoms --
 * into one new Uint8Array, in argument order. Single bytes are written in
 * place, so no per-byte arrays are allocated; Uint8Array parts are copied in.
 * The result never aliases an input.
 *
 *     u8_flat(v_true)                          // Uint8Array [0xf5]
 *     u8_flat(mval(0x80, 2), int(1), int(2))   // Uint8Array [0x82, 1, 2]
 *     u8_flat([mval(0x80, 2), int(1), int(2)]) // same bytes
 *
 * @param {...CBOR_Atom} parts
 * @returns {Uint8Array}
 * @throws {TypeError} for null or undefined, as `flat`, and for parts that
 *   `u8_concat` rejects
 */
const u8_flat = (...parts) =>
  u8_concat(/** @type {CBOR_Part[]} */ (parts.flatMap(flat)));


export {
  U8, AB, DV, _u8, _dv,
  flat, u8_flat, u8_concat,
}
