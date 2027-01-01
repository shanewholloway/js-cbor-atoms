const U8 = Uint8Array, AB = ArrayBuffer, DV = DataView;

// single-argument identity function
/** @type {<T>(x: T) => T} */
const I = x=>x

const _asgn = Object.assign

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
 * Whether `v` is a plain object, also with a null prototype, as `w_obj` of encoder_core.js tells
 * them. From the prototype, as `v.constructor` may be a key of the data.
 * @type {(v: any) => boolean}
 */
const _is_plain = v => null != v && Object === (Object.getPrototypeOf(v)?.constructor ?? Object)


/**
 * Joins runs of bytes, in order, into one new Uint8Array: plain bytes, with no header, such as the
 * chunks of a byte string, or encoded items for `tag_cbor_seq`.
 * @param {Iterable<Uint8Array | ArrayBuffer | DataView>} parts
 * @returns {Uint8Array}
 * @throws {TypeError} for any other part
 */
function as_bytes(parts) {
  let list = Array.from(parts, _u8), i = 0
  let z = new U8(list.reduce((n, u8) => n + u8.length, 0))
  for (let u8 of list) { z.set(u8, i); i += u8.length }
  return z
}

/**
 * Writes one item by `fn`, which must write something: else it would leave the array, map or tag
 * around it without an item, and so malformed.
 * @type {(c: any, fn: (c: any, v: any, enc?: any) => void, v: any, enc?: any) => void}
 */
const _item = (c, fn, v, enc) => {
  let {i, u8} = c
  fn(c, v, enc)
  if (i === c.i && u8 === c.u8) _type_error() // a new buffer may be at the same index
}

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
 * A `__proto__` key becomes a property of its own, and sets no prototype; but code that copies the object
 * by assignment, such as `Object.assign`, then would.
 * @type {(z: Iterable<[any, any]>) => {[k: string]: any}}
 */
const as_obj = Object.fromEntries

/**
 * The Map that readers give for a map: with an `as_obj()`, and `dups` when a key was
 * repeated. `as_map` makes one too. `r_any` and `decode` give an object in its place for a map with
 * only text keys, none of them repeated or `__proto__`, unless it is itself the content of a tag.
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
       * the last value of each. Not updated when the map is changed. `w_map` writes them again.
       *
       * Keys are repeated when a Map takes them for the same, as 1 and 1.0. Those that are
       * objects, such as arrays, byte strings and tags, never are.
       * @type {[K, V][] | undefined}
       */
      this.dups = pairs
  }

  /**
   * An object with the entries of this map, as the function `as_obj`: maps inside it stay maps, and a
   * `__proto__` key becomes a property.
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
 * `encode` writes one again, by `w_simple`.
 */
class Simple {
  /** @param {number} simple not checked here, but by `encode` */
  constructor(simple) { this.simple = simple }
}


/**
 * Escapes what could control a terminal or reorder the display: control characters (C0,
 * DEL and C1), line separators, and bidirectional formatting.
 * @type {(s: string) => string}
 */
const _safe = s => s.replace(/[\0-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g,
  c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))

export {
  U8, AB, DV, _u8, _dv, _type_error, _utf8dec, _safe, _is_plain,
  _cbor_err, _skip, _item,
  I, _asgn, as_bytes,
  as_obj, CBORMap, Tag, Simple,
}
