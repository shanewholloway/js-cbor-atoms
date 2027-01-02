import { U8, AB, DV, _u8, _dv, _type_error, _is_plain, _item, Tag, Simple } from './codec_common.js'
export { U8, AB, DV, as_bytes, Tag, Simple } from './codec_common.js'

// Writing atoms: the reverse of those in decoder_core.js. Each writes one thing at the cursor, and
// moves it past that: `w_int` writes what `r_int` reads, and `wh_arr` the header that `rh_arr` reads.
// `encode_with` gives the bytes. A bundle has only the writers you name; `encode` is for any value.
//
//     encode_with(c => { wh_arr(c, 2); w_int(c, 1); w_text(c, 'a') })    // 82 01 61 61
//
// Everything but specific tags: `w_tag` writes any tag header, and `encode` a `Tag` that was read,
// but nothing here chooses one. encoder.js is a superset, with the same names, that adds `tag_*`
// helpers, and teaches `encode` about Dates, URLs, typed arrays, large BigInts, and the tag for Sets.

/**
 * @typedef {{u8: Uint8Array, i: number, adv: (n: number) => number, buf: (u8: Uint8Array, owned?: boolean) => void}} CBOR_WCursor
 *   Where to write next: at index `i` of `u8`. `adv` may replace both, so read them again after each
 *   writer. `encode_with` supplies one; or make your own, a `WCursor`, or a `WRopeCursor`
 *   of encoder_streams.js for chunks. `buf` writes bytes, which it may keep when they are `owned`.
 */
/**
 * @template [T=any]
 * @typedef {(c: CBOR_WCursor, v: T) => void} CBOR_Writer
 *   Writes `v` as exactly one item, and moves the cursor past it.
 */
/**
 * @typedef {{readonly tag: number | bigint, body: any, error?: any}} CBOR_Tag
 *   What `tag_any` needs of a `Tag`: the tag number, and its content. Its `error` is not used.
 */

// For `w_byte`: the pieces of items of indefinite length. `w_ind_bytes` and `w_ind_text` write
// strings with them, and the rest is left to the caller, see "Indefinite-length items" in docs/atoms.md
export const
  h_ind_bytes=0x5f, // header for indefinite byte string
  h_ind_text=0x7f, // header for indefinite text string
  h_ind_array=0x9f, // header for indefinite array
  h_ind_map=0xbf, // header for indefinite map
  h_brk=0xff; // break for indefinite collections


//////////////////////////////////////////////////////
// The cursor

// The buffer of the last cursor that is finished, for the next one that is made: so never of two at once
let /** @type {Uint8Array[]} */ _spare = []
const _none = /* @__PURE__ */ new U8()

/**
 * A cursor with one buffer, which it replaces by a larger one when it is full. Without `u8`, it makes its
 * own; else it writes to that from index `i`, for as long as there is room. Writing a float adds a `dv` to it.
 * @template [R=Uint8Array] what `fin` gives
 */
class WCursor {
  /** @param {Uint8Array} [u8] @param {number} [i] */
  constructor(u8, i=0) {
    this._reuse = !u8
    this.u8 = u8 ?? this._take()
    this.i = i
  }

  /**
   * Moves past `n` bytes, making room for them, and returns the index they start at. Take `c.u8` only
   * after this, which may replace it.
   * @param {number} n
   * @returns {number}
   */
  adv(n) {
    let {i} = this
    if ((this.i = n += i) > this.u8.length) {
      let u8 = new U8(2*n)
      u8.set(this.u8)
      this.u8 = u8
    }
    return i
  }

  /**
   * Writes all of `u8`, as it is. `owned` says that nobody else uses it any more: a `WRopeCursor` may
   * then keep it, where this always copies.
   * @param {Uint8Array} u8
   * @param {boolean} [owned]
   */
  buf(u8, owned) {
    let i = this.adv(u8.length)
    this.u8.set(u8, i)
  }

  // The spare buffer, or a new one: no larger than 64, as V8 is several times slower to make those
  _take() { return _spare.pop() ?? new U8(64) }

  /**
   * A copy of what was written.
   * @returns {R}
   */
  fin() {
    let {u8, i, _reuse} = this, z = new U8(u8.subarray(0, i)) // `slice` of a Node Buffer doesn't copy
    this.i = 0; this.u8 = _none // free the memory and ensure this cursor can't write to it any more
    // reuse buffers of up to 1 MB, but not in place of a larger one
    if (_reuse && u8.length <= 2**20 && !(_spare[0]?.length >= u8.length)) {
      _spare[0] = u8.fill(0, 0, i+99) // `w_text` may leave up to 65 bytes after the cursor
    }
    return /** @type {any} */ (z)
  }
}

/**
 * The bytes that `w_fn` writes for `v`, as a new Uint8Array; the reverse of `decode_with`.
 *
 *     encode_with(w_int, 500)                                // 19 01 f4
 *     encode_with((c, v) => w_array(c, v, w_int), [1, 2])    // 82 01 02
 *
 * `w_fn` must write before it returns, so it can't be async, and only to the cursor it is given. It may
 * use `encode_with` and `encode` itself, for the bytes of something else: each call has a cursor of its
 * own. To go on after an error, catch it around an `encode_with` for just that part, and write what that
 * gives by `w_raw`.
 * @template [T=undefined]
 * @param {(c: CBOR_WCursor, v: T) => void} w_fn
 * @param {T} [v]
 * @returns {Uint8Array}
 * @throws {TypeError} when `w_fn` writes nothing
 */
function encode_with(w_fn, v) {
  let c = new WCursor
  _item(c, w_fn, v)
  return c.fin()
}

/**
 * One byte as it is, such as `h_brk`.
 * @type {CBOR_Writer<number>}
 */
const w_byte = (c, b) => {
  let i = c.adv(1)
  c.u8[i] = b
}

/**
 * Bytes as they are, with no header: items that are encoded already, unchecked. `w_bytes` writes a
 * byte string.
 * @type {CBOR_Writer<Uint8Array | ArrayBuffer | DataView>}
 * @throws {TypeError} when `v` is not a Uint8Array, ArrayBuffer or DataView
 */
const w_raw = (c, v) => c.buf(_u8(v))


//////////////////////////////////////////////////////
// Integers, tags, and simple values

/** @type {() => never} */
const _range_error = () => { throw new RangeError }

/**
 * Header of major type `m`, 0..7, with argument `n`, in the shortest form.
 * @type {(c: CBOR_WCursor, m: number, n: number) => void}
 * @throws {RangeError} for NaN, and 2**64 or more. Otherwise unchecked, for speed: `n` must be an
 *   integer, and not negative
 */
const w_head = (c, m, n) => {
  let k = n <= 23 ? n : n <= 0xff ? 24 : n <= 0xffff ? 25 : n <= 0xffffffff ? 26 : n < 2**64 ? 27 : _range_error()
  let w = k > 23 ? 1 << k-24 : 0, i = c.adv(w+1), {u8} = c
  u8[i] = m<<5 | k
  for (; w; n /= 256) u8[i + w--] = n // which takes the lowest 8 bits of the integer part
}

/**
 * As `w_head`, for an argument that is a BigInt, 0 .. 2n**64n-1n.
 * @type {(c: CBOR_WCursor, m: number, n: bigint) => void}
 * @throws {RangeError} beyond that
 */
const w_bighead = (c, m, n) => {
  let hi = Number(n >> 32n), lo = Number(n & 0xffffffffn)
  w_head(c, m, hi < 0 ? NaN : hi ? hi * 2**32 : lo) // refuses NaN, and 2**64 or more
  if (hi) for (let i = c.i; lo; lo >>>= 8) c.u8[--i] = lo // its lowest bytes are 0 so far
}

/**
 * Integer (major type 0 or 1). Domain: safe integers; unchecked for speed.
 * Use `w_bigint` for BigInt values.
 * @type {CBOR_Writer<number>}
 */
const w_int = (c, v) => v >= 0 ? w_head(c, 0, +v) : w_head(c, 1, -1-v)

/**
 * Integer (major type 0 or 1) from a BigInt in the 64-bit argument range, -2n**64n .. 2n**64n-1n.
 * For larger values, see `tag_bignum` in tags.js.
 * @type {CBOR_Writer<bigint>}
 * @throws {RangeError} outside the 64-bit argument range
 */
const w_bigint = (c, v) => v < 0n ? w_bighead(c, 1, -1n-v) : w_bighead(c, 0, v)

/**
 * Tag header (major type 6) for tag number `n`. Write exactly one item next, the tag content:
 * `w_tag(c, 1); w_int(c, t)`. For numbers above 2**53 - 1, use `w_bighead(c, 6, n)`.
 * @type {(c: CBOR_WCursor, n: number) => void}
 * @throws {RangeError} for a negative or fractional number
 * @throws {TypeError} for a BigInt
 */
const w_tag = (c, n) => w_head(c, 6, n >= 0 && 0 === n % 1 ? n : NaN) // which it refuses

/**
 * Boolean: true when `v` is truthy.
 * @type {CBOR_Writer<unknown>}
 */
const w_bool = (c, v) => w_byte(c, v ? 0xf5 : 0xf4)

/** @type {(c: CBOR_WCursor) => void} */
const w_null = c => w_byte(c, 0xf6)

/**
 * Undefined, whatever is given besides the cursor: what `encode` writes for values with no CBOR form,
 * functions and symbols, as well as undefined itself.
 * @type {(c: CBOR_WCursor, v?: unknown) => void}
 */
const w_undefined = c => w_byte(c, 0xf7)

/**
 * Simple value (major type 7) by number: a single byte for 0..23, two bytes
 * for 32..255. 20..23 are false, true, null and undefined. 24..31 are not well-formed (RFC 8949 §3.3).
 * `encode` writes a `Simple` by it.
 * @type {CBOR_Writer<number>}
 * @throws {RangeError} for any other value
 */
const w_simple = (c, n) => w_head(c, 7, n !== (n & 0xff) || n >= 24 && n < 32 ? NaN : n) // which it refuses


//////////////////////////////////////////////////////
// Floating point numbers

/**
 * A view of the buffer, kept on the buffer itself: so it is made once for each, also for the spare one, and
 * goes with it when `adv` replaces it. Only for floats: integers are no faster by it.
 * @type {(c: CBOR_WCursor) => DataView}
 */
const _view = c => {
  let u8 = /** @type {any} */ (c.u8)
  return u8.dv ??= _dv(u8)
}

/**
 * Double-precision float (0xfb + 8 bytes).
 * @type {CBOR_Writer<number>}
 */
const w_f64 = (c, v) => {
  let i = c.adv(9)
  c.u8[i] = 0xfb
  _view(c).setFloat64(i+1, v)
}

/**
 * Single-precision float (0xfa + 4 bytes); rounds to nearest.
 * @type {CBOR_Writer<number>}
 */
const w_f32 = (c, v) => {
  let i = c.adv(5)
  c.u8[i] = 0xfa
  _view(c).setFloat32(i+1, v)
}

/**
 * Half-precision float (0xf9 + 2 bytes); rounds to nearest.
 * Requires `DataView.prototype.setFloat16` (ES2025).
 *
 * Policy: f16 is NEVER chosen automatically -- not by `w_float()`, nor by any
 * other writer in this library. It is emitted only when the caller asks for it
 * by calling `w_f16()` directly. This is a deliberate design decision, not a
 * missing optimization; do not "fix" `w_float()` to try f16 first.
 * @type {CBOR_Writer<number>}
 */
const w_f16 = (c, v) => {
  let i = c.adv(3)
  c.u8[i] = 0xf9
  _view(c).setFloat16(i+1, v)
}

/**
 * Float as f32 when exactly representable, otherwise f64.
 * By design this never selects f16, even when f16 would be exact and shorter;
 * f16 is explicit-only (see `w_f16`).
 * @type {CBOR_Writer<number>}
 */
const w_float = (c, v) =>
  (v === v && v !== Math.fround(v))
    ? w_f64(c, v)  // needs 8-byte double
    : w_f32(c, v); // needs 4-byte float; f16 is explicit only

/**
 * Any JavaScript number, in its most natural CBOR form: a safe integer as
 * `w_int` (major type 0 or 1); anything else -- fractions, unsafe integers, NaN, ±Infinity, and -0, to
 * keep its sign -- by `w_float`, which picks f32 when exact, else f64, and never f16.
 * @type {CBOR_Writer<number>}
 */
const w_number = (c, v) => Number.isSafeInteger(v) && !Object.is(v, -0) ? w_int(c, v) : w_float(c, v)


//////////////////////////////////////////////////////
// Bytes and Strings support

/**
 * Byte string (major type 2). Other typed arrays are rejected: RFC 8746 gives them their own
 * tags, so encoding their raw bytes here would lose meaning.
 * @type {CBOR_Writer<Uint8Array | ArrayBuffer | DataView>}
 * @throws {TypeError} when `v` is not a Uint8Array, ArrayBuffer or DataView
 */
const w_bytes = (c, v) => {
  v = _u8(v)
  w_head(c, 2, v.byteLength)
  c.buf(v)
}

const _utf8enc = /* @__PURE__ */ new TextEncoder()
/**
 * Text string (major type 3), UTF-8 encoded. Other values are converted to
 * a string first.
 * @type {CBOR_Writer<string>}
 * @throws {TypeError} for lone surrogates, which UTF-8 cannot represent
 */
function w_text(c, v) {
  v = ''+v // .toString()
  let n = v.length, i0, k = 0, b
  if (n < 64) { // short, so likely ASCII: faster than by TextEncoder
    let i = i0 = c.adv(n+2), {u8} = c // room for all of it, at once
    if (n < 24) u8[i++] = 0x60 | n
    else { u8[i++] = 0x78; u8[i++] = n }
    c.i = i + n
    while (k < n && (b = v.charCodeAt(k)) < 128) u8[i + k++] = b
    if (k === n) return
    c.i = i0 // is not: write it again
  }
  if (!v.isWellFormed()) _type_error() // expects well-formed UTF-16
  let u8 = _utf8enc.encode(v)
  w_head(c, 3, u8.length)
  c.buf(u8, true)
}

/** @type {<T>(c: CBOR_WCursor, h: number, chunks: Iterable<T>, fn: CBOR_Writer<T>) => void} */
const _ind = (c, h, chunks, fn) => {
  w_byte(c, h)
  for (let v of chunks) fn(c, v)
  w_byte(c, h_brk)
}

/**
 * Byte string of indefinite length, with each of `chunks` written by `w_bytes`: not split nor merged.
 * Never chosen by `encode`. For chunks that are not all there yet, see docs/atoms.md.
 *
 *     encode_with(w_ind_bytes, [U8.of(1, 2), U8.of(3)])    // 5f 42 01 02 41 03 ff
 *
 * @type {CBOR_Writer<Iterable<Uint8Array | ArrayBuffer | DataView>>}
 * @throws {TypeError} for a chunk that `w_bytes` rejects
 */
const w_ind_bytes = (c, chunks) => _ind(c, h_ind_bytes, chunks, w_bytes)

/**
 * Text string of indefinite length, with each of `chunks` written by `w_text`; otherwise
 * as `w_ind_bytes`. A string is iterable, by character: give `[s]` for one chunk.
 *
 *     encode_with(w_ind_text, ['strea', 'ming'])           // 7f 65 .. 64 .. ff
 *
 * @type {CBOR_Writer<Iterable<string>>}
 * @throws {TypeError} for a chunk with lone surrogates, so also when a surrogate pair is split
 *   between two: each chunk must be valid UTF-8 on its own
 */
const w_ind_text = (c, chunks) => _ind(c, h_ind_text, chunks, w_text)


//////////////////////////////////////////////////////
// Arrays and Maps

/**
 * Definite-length array header (major type 4) for `n` items. Write exactly that many next.
 * @type {(c: CBOR_WCursor, n: number) => void}
 */
const wh_arr = (c, n) => w_head(c, 4, n)

/**
 * Definite-length map header (major type 5) for `n` key/value pairs. Write exactly that many keys
 * and values next, alternating.
 * @type {(c: CBOR_WCursor, n: number) => void}
 */
const wh_map = (c, n) => w_head(c, 5, n)

/**
 * Definite-length array (major type 4): the header, then each item of `z` written by `fn`, which
 * must write exactly one data item per call.
 *
 *     w_array(c, [1, 2, 3], w_int)            // 83 01 02 03
 *     w_array(c, new Set(['a']), w_text)      // 81 61 61
 *
 * @template T
 * @param {CBOR_WCursor} c
 * @param {Iterable<T>} z the items, in iteration order
 * @param {CBOR_Writer<T>} fn item writer
 * @throws {TypeError} when `z` is not iterable, and when `fn` writes nothing
 */
const w_array = (c, z, fn) => {
  let list = Array.isArray(z) ? z : [...z], n = list.length
  wh_arr(c, n)
  for (let i = 0; i < n; i++) _item(c, fn, list[i]) // always `n`, even if `fn` changes `z`; faster than for-of
}

/**
 * One definite-length array (major type 4) of the items of every part of `list`, in order,
 * as `w_array` for one.
 *
 *     w_array_list(c, [[1, 2], new Set([3])], w_int)    // 83 01 02 03
 *
 * @template T
 * @param {CBOR_WCursor} c
 * @param {Iterable<Iterable<T>>} list
 * @param {CBOR_Writer<T>} fn item writer
 */
const w_array_list = (c, list, fn) => w_array(c, [...list].flatMap(z => [...z]), fn)

/**
 * @template K, V
 * @typedef {Iterable<readonly [K, V]> | {readonly [k: string]: V}} CBOR_Entries
 *   The entries of a map: a Map or other iterable of pairs, or an object.
 */

/**
 * Definite-length map (major type 5): the header, then, for each `[key, value]`
 * entry of `z`, the key by `kfn` and the value by `vfn`. Each must write exactly one data
 * item per call. Without `vfn`, `kfn` writes both keys and values. Entries are
 * written in iteration order; no sorting (by design, see "Map key order" in
 * docs/atoms.md) or duplicate-key check.
 *
 *     w_map(c, new Map([[1, 2]]), w_int)                   // a1 01 02
 *     w_map(c, new Map([[1, 'a']]), w_int, w_text)         // a1 01 61 61
 *     w_map(c, {a: 1}, w_text, w_int)                      // a1 61 61 01
 *
 * @template K, V
 * @param {CBOR_WCursor} c
 * @param {CBOR_Entries<K, V>} z the entries: a Map, pairs, or an object, for its own
 *   enumerable string keys
 * @param {CBOR_Writer<K>} kfn key writer, and value writer without `vfn`
 * @param {CBOR_Writer<V>} [vfn] value writer, by default `kfn`
 * @throws {TypeError} when `z` is not an object, has an entry that is not iterable, as a pair is, or
 *   is a Map whose size changes meanwhile, and when
 *   `kfn` or `vfn` writes nothing
 */
const w_map = (c, z, kfn, vfn=/** @type {any} */ (kfn)) => {
  if (!(Symbol.iterator in z)) { // throws TypeError for null, and anything but an object
    let /** @type {any[]} */ keys = Object.keys(z)
    wh_map(c, keys.length)
    for (let k of keys) { // without pairs, for speed
      let v = z[k] // before `kfn`, which may change or refuse something
      _item(c, kfn, k)
      _item(c, vfn, v)
    }
  } else {
    let /** @type {any} */ list = z instanceof Map ? z : [.../** @type {any} */ (z)] // a Map as it is, for speed
    let n = list.size ?? list.length
    wh_map(c, n)
    for (let [k, v] of list) { // throws TypeError for what is no pair
      if (!n--) _type_error() // added to the Map meanwhile
      _item(c, kfn, k)
      _item(c, vfn, v)
    }
    if (n) _type_error() // removed from it
  }
}

/**
 * One definite-length map (major type 5) of the entries of every part of `list`, in order, as
 * `w_map` for one.
 *
 *     w_map_list(c, [{a: 1}, new Map([['b', 2]])], w_text, w_int)    // a2 61 61 01 61 62 02
 *
 * Does not merge: a key that is in two parts is written twice, which is not valid CBOR. When
 * that may happen, merge them first: `w_map(c, {...a, ...b}, w_text, fn)`.
 *
 * @template K, V
 * @param {CBOR_WCursor} c
 * @param {Iterable<CBOR_Entries<K, V>>} list
 * @param {CBOR_Writer<K>} kfn key writer, and value writer without `vfn`
 * @param {CBOR_Writer<V>} [vfn] value writer, by default `kfn`
 * @throws {TypeError} for a part that is not an object
 */
const w_map_list = (c, list, kfn, vfn) =>
  w_map(c, [...list].flatMap((/** @type {any} */ z) => Symbol.iterator in z ? [...z] : Object.entries(z)), kfn, vfn)


//////////////////////////////////////////////////////
// All together

/**
 * `v` without a tag of its own, for the content of a tag that says what it is: a Map by `w_map`,
 * a Uint8Array by `w_bytes`, an array by `w_array`, and a plain object as a map with text keys.
 * Anything else is given to `fn`, and so is what is inside these.
 *
 *     w_tag(c, 1001); w_untagged(c, {a: {}}, encode.enc)    // d9 03e9 a1 61 61 a0
 *
 * So encoders of your own for those four, in `obj_types` or for `object`, are not used for `v`
 * itself, but are for what is inside it. Nor is an entry of 0, so it does not refuse `v`. An
 * instance of a subclass of Map, Array or Uint8Array is written as its base class, even if the
 * subclass has its own entry: to use that, call `fn(c, v)` instead.
 *
 * Use it only inside a tag, or as an entry for those four. As the `object` handler
 * of `wtr_with` it calls itself without end for any other class, such as a Set: a
 * RangeError, or a hang in engines with tail calls. As an entry for one, `[Set, w_untagged]`, it
 * throws TypeError.
 * @param {CBOR_WCursor} c
 * @param {any} v
 * @param {CBOR_Writer} fn writes what is inside `v`, or any other `v`
 */
const w_untagged = (c, v, fn) =>
  v instanceof Map ? w_map(c, v, fn)
  : v instanceof U8 ? w_bytes(c, v)
  : Array.isArray(v) ? w_array(c, v, fn)
  : _is_plain(v) ? w_map(c, v, w_text, fn)
  : _item(c, fn, v)

/**
 * Any `Tag`, written again: its number, and its `body`, encoded by `fn`. Bad content is kept, and
 * the `error` not written. What `encode` uses.
 *
 *     encode(decode(u8, {tag: z => z}))    // with all the tags of `u8`
 *
 * The content is written by `w_untagged`, without a tag of its own. So encoders of your own for a Map,
 * array, Uint8Array or plain object are not used for `body` itself, only for what is inside it. And
 * when `body` was converted from tag 259 or 275, directly inside this one, that tag is lost.
 *
 * @param {CBOR_WCursor} c
 * @param {CBOR_Tag} v
 * @param {CBOR_Writer} fn writes the content, as for `w_untagged`
 * @throws {RangeError} for a tag number that `w_tag` or `w_bighead` rejects
 */
const tag_any = (c, {tag, body}, fn) => {
  'bigint' === typeof tag ? w_bighead(c, 6, tag) : w_tag(c, tag)
  w_untagged(c, body, fn)
}

/** @type {CBOR_ObjEncoder} */
const _text_map = (c, o, fn) => w_map(c, o, w_text, fn)

/**
 * Encode an object by class; the `object` handler of `by_typenames`, for encoders
 * made by `wtr_with`.
 *
 * Plain objects are maps of their own enumerable string keys (as
 * `Object.entries`), in that order: integer-like keys first, ascending, then
 * insertion order. An entry for Object in `fn.obj_type_map` (from `obj_types`)
 * replaces that encoder, also for objects with a null prototype.
 *
 * Anything else uses the encoder of its nearest class there, following the prototype
 * chain, so a subclass is encoded as its base class unless it has its own entry. The
 * entry for Object is only for plain objects: a class without an entry is unsupported.
 *
 * An object that is already being encoded, on the current path, is a cycle.
 * Shared (non-cyclic) references encode normally, once per occurrence.
 * @param {CBOR_WCursor} c
 * @param {object} o
 * @param {CBOR_Enc} fn encoder for nested values, as passed to handlers
 * @throws {TypeError} on a cycle, and for an unsupported class
 */
function w_obj(c, o, fn) {
  const {active, obj_type_map} = fn,
    OBJ=Object, _protoOf=OBJ.getPrototypeOf // for minification

  // from the prototype, as `o.constructor` may be a key of the data
  let use, p = _protoOf(o), K = p?.constructor ?? OBJ
  if (K === OBJ) {
    use = obj_type_map.get(OBJ) ?? _text_map
  } else {
    // nearest class with an entry; 0 stops there, as unsupported
    while (p && (K = p.constructor) !== OBJ && null == (use = obj_type_map.get(K)))
      p = _protoOf(p)
  }

  if (!use || active.includes(o)) _type_error() // unsupported, or a cycle
  let n = active.length
  try {
    active.push(o)
    use(c, o, fn)
  } finally {
    while (active.length > n) active.pop() // more than one if the stack was too full to do so before
  }
}

/**
 * @typedef {(c: CBOR_WCursor, o: any, fn: CBOR_Enc) => void} CBOR_ObjEncoder
 *   Encoder for the instances of one class, with `fn` encoding nested values.
 * @typedef {ReadonlyMap<Function, CBOR_ObjEncoder | 0>} CBOR_ObjTypeMap
 *   Encoders by class, as `w_obj` uses them; 0 makes a class unsupported.
 * @typedef {readonly (readonly [Function, CBOR_ObjEncoder | 0])[]} CBOR_ObjTypePairs
 *   The entries of a `CBOR_ObjTypeMap`; later pairs replace earlier ones.
 *   Used as `obj_types` of a `CBOR_Proto`.
 * @typedef {CBOR_Writer & {active: object[], obj_type_map: CBOR_ObjTypeMap}} CBOR_Enc
 *   Encoder for any value, made by `wtr_with`, and given to handlers for nested values: `active`
 *   has the objects on the current path, outermost first, and `obj_type_map` is made from the
 *   `obj_types` given to `wtr_with`, and the pairs given to `with`.
 * @typedef {(c: CBOR_WCursor, v: any, fn: CBOR_Enc) => void} CBOR_TypeEncoder
 *   Encoder for one `typeof` kind, with `fn` encoding nested values.
 * @typedef {'boolean' | 'number' | 'bigint' | 'string' | 'object' | 'function' | 'symbol' | 'undefined'} CBOR_Kind
 *   The possible results of `typeof`.
 * @typedef {{readonly [K in CBOR_Kind]?: CBOR_TypeEncoder} & {readonly obj_types?: CBOR_ObjTypePairs, __proto__?: object | null}} CBOR_Proto
 *   Encoders by kind, and by class for `w_obj`, as `wtr_with` accepts; often
 *   written with `__proto__: by_typenames` to inherit the defaults.
 */
/**
 * @template [R=Uint8Array]
 * @typedef {((v: unknown) => R) & {
 *   enc: CBOR_Enc,
 *   with: (more_types?: CBOR_ObjTypePairs | null) => CBOR_Encoder<R>,
 * }} CBOR_Encoder
 *   Encodes a value as bytes, as made by `wtr_with`; or as what else its `encode_with` gives. Its `enc` writes a value at a cursor, as
 *   part of a larger item, e.g. `w_tag(c, n); encode.enc(c, v)`.
 *
 *   `with(more_types)` makes another, with encoders for the classes of `more_types`, and those of
 *   this one for the rest. Make it once, not for each value:
 *
 *       const encode_mine = encode.with([[URL, (c, o) => { w_tag(c, 32); w_text(c, o.href) }]])
 *       encode_mine([new URL('http://a.example/')])
 *
 *   A pair replaces the encoder of its class, and 0 makes the class unsupported. Without
 *   `more_types`, or for null, it is this one. Classes are only looked up by `w_obj`: when the `object`
 *   handler is another that does not fall back to it, such as `w_array`, they have no effect.
 */

/** For a boxed primitive. @type {CBOR_ObjEncoder} */
const _unbox = (c, v, fn) => fn(c, v.valueOf())

/**
 * Encoders by class, for `w_obj`. Extend by `encode.with([[URL, tag_uri]])`, or for `wtr_with` with
 * a copy: `[...obj_types, [URL, tag_uri]]`.
 * Plain objects need no entry: `w_obj` writes a map with text keys, unless there is one for Object.
 * Boxed primitives, such as `new Number(1)`, do: a list of your own without theirs doesn't support them.
 * @type {CBOR_ObjTypePairs}
 */
const obj_types = [
  [Simple, (c, v) => w_simple(c, v.simple)],
  [Array, w_array],
  [Map, w_map],
  [Tag, tag_any],
  [U8, w_bytes],
  [AB, w_bytes],
  [DataView, w_bytes],
  [Set, w_array],
  [Number, _unbox],
  [String, _unbox],
  [Boolean, _unbox],
  [BigInt, _unbox],
];

/**
 * Encoders by `typeof` value, each a `CBOR_TypeEncoder`, with a null
 * prototype. What `encode` uses, and the usual base for overrides
 * (`__proto__: by_typenames`). `obj_types` has the classes for `w_obj`. Kinds with no CBOR
 * form -- function, symbol -- are written as undefined.
 * @type {Readonly<Record<CBOR_Kind, CBOR_TypeEncoder> & {obj_types: CBOR_ObjTypePairs}>}
 */
const by_typenames = /** @type {any} */ ({ // cast: TS reads `__proto__: null` as a property
  __proto__: null,
  boolean: w_bool,
  number: w_number,
  bigint: w_bigint,
  string: w_text,
  object: w_obj,
  obj_types,
  function: w_undefined,
  symbol: w_undefined,
  undefined: w_undefined,
});


/**
 * Make an `encode` that uses the encoders of `proto`. Its `encode.enc` is the same as a writer, at
 * a cursor: `encode(v)` is `encode_with(encode.enc, v)`, by the `encode_with` that is given. That may also be
 * `encode_rope_with` of encoder_streams.js, for chunks. It has no default, which every bundle would keep.
 *
 * `proto` is the only source of encoders, so that bundles have just the ones
 * it names. Any other kind throws TypeError, once it is written; null is always supported. Boxed primitives
 * are objects, which `w_obj` unwraps by their entries in `obj_types`: without these it throws TypeError, and an
 * `object` handler in its place is given them as they are.
 *
 *     let encode = wtr_with(encode_with, {number: w_int, object: w_array})
 *     encode([1, 2])   // 82 01 02
 *
 * Inherit from `by_typenames`, directly or through other overrides, to keep the
 * defaults for everything else:
 *
 *     let encode = wtr_with(encode_with, {__proto__: by_typenames, function() { throw new TypeError() }})
 *
 * Handlers written as methods can use `super`, e.g. `super.object(c, o, fn)`, to fall back.
 *
 * To only add classes, use `with` of an encoder that there is, see `CBOR_Encoder`.
 *
 * An encoder must write exactly one item. Writing nothing throws TypeError; more than one, or only a
 * header, is not noticed.
 *
 * `proto` and `obj_types` are read once, here, also for `with`; later changes to them have no effect. Calls may
 * be nested, and nothing is left over when one throws. An object that is being encoded is a cycle in a nested
 * call too.
 * @template R
 * @param {(w_fn: CBOR_Writer, v: unknown) => R} encode_with
 * @param {CBOR_Proto} proto encoders by `typeof` kind, and by class
 * @param {CBOR_ObjTypePairs} [obj_types] encoders by class, in place of those of `proto`
 * @returns {CBOR_Encoder<R>}
 */
function wtr_with(encode_with, proto, obj_types=proto.obj_types) {
  const {boolean, number, bigint, string, object, function: func, symbol, undefined: undef} = /** @type {any} */ (proto)
  const encode = /** @type {CBOR_Encoder<R>} */ (v => encode_with(enc, v))
  encode.enc = enc
  encode.with = more_types =>
    null == more_types ? encode
    : wtr_with(encode_with, {boolean, number, bigint, string, object, function: func, symbol, undefined: undef},
      [...enc.obj_type_map, ...more_types])

  enc.active = /** @type {object[]} */ ([])
  enc.obj_type_map = /** @type {CBOR_ObjTypeMap} */ (new Map(obj_types))
  return encode

  /**
   * @param {CBOR_WCursor} c
   * @param {any} v
   */
  function enc(c, v) {
    let {i, u8} = c
    switch (typeof v) { // a kind missing from `proto` throws TypeError
      case 'string': string(c, v, enc); break
      case 'number': number(c, v, enc); break
      case 'object': null === v ? w_null(c) : object(c, v, enc); break
      case 'boolean': boolean(c, v, enc); break
      case 'bigint': bigint(c, v, enc); break
      case 'function': func(c, v, enc); break
      case 'symbol': symbol(c, v, enc); break
      default: undef(c, v, enc)
    }
    if (i === c.i && u8 === c.u8) _type_error() // wrote nothing
  }
}

/**
 * Encode any JavaScript value as CBOR bytes; a stand-in for `JSON.stringify`.
 * Uses the encoders of `by_typenames`. `encode.with` adds classes; see `wtr_with` to change the others.
 *
 * `encode.enc` is the same as a writer, for a value inside a larger item, e.g.
 * `w_tag(c, n); encode.enc(c, v)`.
 *
 * - null: `f6`; true / false: `f5` / `f4`
 * - undefined, functions, symbols: `f7` (undefined), wherever they appear --
 *   so arrays keep their positions and objects keep their keys
 * - number: see `w_number` (int, else f32 or f64; -0, NaN, ±Infinity kept)
 * - bigint: `w_bigint` (int; RangeError beyond 64 bits)
 * - string: text string (UTF-8)
 * - Boolean, Number, String, BigInt objects: as their primitive value
 * - objects: see `w_obj` (arrays, Sets, Maps, bytes, plain objects, and each `Tag`
 *   and `Simple` that readers give)
 *
 * Instances of any other class throw, unless added by `encode.with`.
 * So do values that need another tag, but the `encode` in encoder.js supports Dates, URLs,
 * typed arrays other than Uint8Array, and larger BigInts.
 *
 * Like JSON.stringify, a cyclic structure throws TypeError; shared
 * (non-cyclic) references are encoded once per occurrence. Unlike it there
 * is no replacer, no `toJSON` / `toCBOR` hook (methods are just function
 * properties, encoded as undefined), and map entries keep iteration order
 * (no deterministic sorting).
 * @type {CBOR_Encoder}
 * @throws {TypeError} for a cyclic structure, a string with lone surrogates, or
 *   an unsupported class
 * @throws {RangeError} for a BigInt outside the 64-bit argument range, and a `Tag` or `Simple`
 *   with a number that `w_tag` or `w_simple` rejects
 */
const encode = /* @__PURE__ */ wtr_with(encode_with, by_typenames)


//////////////////////////////////////////////////////
// Exports

export {
  WCursor, encode_with,

  w_byte, w_raw,
  w_head, w_bighead,
  w_int, w_bigint,
  w_tag, tag_any,
  w_bool, w_null, w_undefined, w_simple,
  w_float, w_f64, w_f32, w_f16,
  w_number,
  w_bytes, w_text, w_ind_bytes, w_ind_text,
  wh_arr, w_array, w_array_list,
  wh_map, w_map, w_map_list,
  w_untagged,
  w_obj,

  by_typenames, obj_types,
  wtr_with,
  encode, encode as default,
}
