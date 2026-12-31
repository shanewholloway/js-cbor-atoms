const U8 = Uint8Array, AB = ArrayBuffer, DV = DataView;

// single-argument identity function
/** @type {<T>(x: T) => T} */
const I = x=>x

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

// Shared by all calls of `as_bytes`, made by the first, and zeroed in a microtask after each run of calls
let /** @type {Uint8Array | undefined} */ _z64k, _dirty = false

/**
 * Writes `parts` from index `i` of `z`, nested arrays too, and returns the index after them.
 * That may be past the end of `z`: what doesn't fit is counted, but not written.
 * @type {(z: Uint8Array, parts: readonly any[], i: number) => number}
 */
function _put(z, parts, i) {
  for (let p of parts)
    if ('number' === typeof p) {
      if (i < z.length) z[i] = p
      i++
    } else if (Array.isArray(p)) i = _put(z, p, i)
    else {
      let i0 = i
      if ((i += (p = _u8(p)).byteLength) <= z.length) z.set(p, i0)
    }
  return i
}

/**
 * Concatenate atoms -- bytes, Uint8Arrays, or nested arrays of them -- in order, into one
 * new Uint8Array, as `flat_bytes` does for its arguments. ArrayBuffers and DataViews are
 * accepted too, as their bytes. The result is plain bytes, with no header: `bytes` in
 * encoder_core.js encodes a CBOR byte string.
 *
 * Up to 64 kB are first written to a shared buffer, which a microtask zeroes, so that it
 * does not keep them.
 * @param {readonly (CBOR_Atom | ArrayBuffer | DataView)[]} parts
 * @returns {Uint8Array}
 * @throws {TypeError} for any other part, including null and undefined
 */
function as_bytes(parts) {
  let shared = _z64k ??= new U8(65536)
  if (!_dirty) {
    _dirty = true // before writing, which may throw
    queueMicrotask(() => { shared.fill(0); _dirty = false })
  }
  let len = _put(shared, parts, 0)
  if (len <= shared.length) return shared.slice(0, len)
  let z = new U8(len) // did not fit: write again, now that the length is known
  _put(z, parts, 0)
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
const flat_bytes = (...parts) => as_bytes(parts)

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


//////////////////////////////////////////////////////
// What readers give for maps, tags and simple values, here as both encoders and decoders know them

/** @import { CBOR_TagError } from './decoder_core.js' */

/**
 * Object from a Map, or from the pairs of one, by `Object.fromEntries`. Keys become property
 * names, so 1 and '1' collide, and integer-like keys move to the front. Maps inside it stay maps.
 * @type {(z: Iterable<[any, any]>) => {[k: string]: any}}
 */
const as_obj = /* @__PURE__ */ Object.fromEntries

/**
 * The Map that every reader gives for a map: with an `as_obj()`, and `dups` when a key was
 * repeated. `as_map` makes one too.
 * @template K, V
 * @extends {Map<K, V>}
 */
class CBORMap extends Map {
  /** @param {[K, V][]} [pairs] */
  constructor(pairs) {
    super(pairs)
    if (/** @type {any} */ (pairs)?.length > this.size)
      /**
       * All pairs as they were read, in order, only there when a key is repeated: the map has
       * the last value of each. Not updated when the map is changed. `map` writes them again.
       *
       * Keys are repeated when a Map takes them for the same, as 1 and 1.0. Those that are
       * objects, such as arrays, byte strings and tags, never are.
       * @type {[K, V][] | undefined}
       */
      this.dups = pairs
  }

  /**
   * An object with the entries of this map, as the function `as_obj`: maps inside it stay maps.
   * @returns {{[k: string]: V}}
   */
  as_obj() { return as_obj(this) }
}

/**
 * A tag that was not converted, as every reader makes for one: its number, `tag`, and its content,
 * `body`. `v instanceof Tag` tells it from other values. `r_any_std` gives all tags so;
 * `r_any` and `decode` only those without a decoder, those directly around another tag, and those
 * whose content is bad, which then have an `error`. `tag_decode()` converts one by hand.
 *
 * `encode` writes one again, by `tag_any`, from its `tag` and `body`.
 */
class Tag {
  /**
   * @param {number | bigint} tag a bigint when above 2**53 - 1
   * @param {any} body
   */
  constructor(tag,body) {
    this.tag = tag
    this.body = body
    if (0) {// only declares it: it is not there without an error
      /**
       * What the decoder of the tag threw for its content, only there when it did.
       * @type {any}
       */
      this.error = 0
    }
  }

  /** @type {((body: any, tag: number | bigint) => any) | undefined} */
  #f; // the decoder of this tag, from by_tag

  /**
   * Converts the content by hand, with the decoder that `by_tag` had for this tag: for a tag directly
   * around another, whose `body` is then what that one gave. Only this tag, on each call, and nothing is
   * kept. Bad content throws again. Without a decoder, also after `new Tag` or from `r_any_std`, gives
   * this Tag itself: use its `body`.
   *
   *     decode(Uint8Array.of(0xd9, 1, 3, 0xd9, 1, 3, 0xa0)).tag_decode()    // Map, from 259 around 259
   *
   * @returns {any}
   * @throws whatever the decoder throws
   */
  tag_decode() {
    let tag_decode = this.#f
    return tag_decode ? tag_decode(this.body, this.tag) : this
  }

  /**
   * What the function that `by_tag` of tags.js makes gives for this tag, with its tables as one Map;
   * use that. Notes the decoder for `tag_decode()`, then converts, unless `nested`.
   * @param {ReadonlyMap<number | bigint, (body: any, tag: number | bigint) => any>} lut
   * @param {CBOR_TagError | null} [tag_error]
   * @param {boolean} [nested]
   * @returns {any}
   */
  by_tag(lut, tag_error, nested) {
    let {tag, body}=this, tag_decode = this.#f = lut.get(tag)
    // nested: else a decoder that takes its own result could be called for each of many tags, on all of it
    if (!nested && tag_decode)
      try {
        return tag_decode(body, tag)
      } catch (err) {
        if (tag_error)
          return tag_error(err, this)
        this.error = err
      }
    return this
  }
}

/**
 * A simple value without a meaning of its own, as every reader makes for one: its number, `simple`,
 * 0..19 or 32..255. The others are false, true, null and undefined. `v instanceof Simple` tells it
 * from other values.
 *
 * `encode` writes one again, by the atom `simple`.
 */
class Simple {
  /** @param {number} simple not checked here, but by `encode` */
  constructor(simple) { this.simple = simple }
}


export {
  U8, AB, DV, _u8, _dv, _type_error, _utf8dec, _is_plain,
  _cbor_err, _skip,
  I, flat_bytes, as_bytes,
  as_obj, CBORMap, Tag, Simple,
}
