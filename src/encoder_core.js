import { U8, AB, DV, _u8, _is_plain, flat_bytes, Tag, Simple } from './codec_common.js'
export { U8, AB, DV, flat_bytes, as_bytes, Tag, Simple } from './codec_common.js'


// Everything but specific tags: `tag(n)` writes any tag header, and `encode` a `Tag` that
// was read, but nothing here chooses one. encoder.js is a superset, with the same names, that
// adds `tag_*` helpers, and teaches `encode` about Dates, URLs, typed arrays, and tags for Sets
// and plain objects.

/**
 * @typedef {import('./codec_common.js').CBOR_Byte} CBOR_Byte
 * @typedef {import('./codec_common.js').CBOR_Atom} CBOR_Atom
 * @typedef {import('./codec_common.js').CBOR_Part} CBOR_Part
 */
/**
 * @typedef {{readonly tag: number | bigint, body: any, error?: any}} CBOR_Tag
 *   What `tag_any` needs of a `Tag`: the tag number, and its content. Its `error` is not used.
 */

// The following constants are valid single-point CBOR values, except the `h_*`
// headers. `h_arr1` .. `h_arr4` must be followed by that many items, and `h_map1` ..
// `h_map4` by that many key/value pairs; `h_arr0` and `h_map0` are complete, as the
// empty array and map. The others are the pieces of indefinite-length items: `ind_bytes`
// and `ind_text` assemble those of strings, and the rest is left to the caller, see
// "Indefinite-length items" in docs/atoms.md.
export const
  v0=0,v_zero=0,
  p1=1,p2=2,p3=3,p4=4,p5=5,p6=6,p7=7,p8=8,p9=9,p10=10,p11=11,p12=12,p13=13,p14=14,p15=15,p16=16,p17=17,p18=18,p19=19,p20=20,p21=21,p22=22,p23=23,
  n1=32,n2=33,n3=34,n4=35,n5=36,n6=37,n7=38,n8=39,n9=40,n10=41,n11=42,n12=43,n13=44,n14=45,n15=46,n16=47,n17=48,n18=49,n19=50,n20=51,n21=52,n22=53,n23=54,n24=55,
  v_false=0xf4,
  v_true=0xf5,
  v_null=0xf6,
  v_undefined=0xf7,
  v_bytes0=0x40, // empty byte string
  v_text0=0x60, // empty text string
  h_arr0=0x80, // empty array
  h_arr1=0x81,h_arr2=0x82,h_arr3=0x83,h_arr4=0x84, // headers for arrays (tuples) of 1..4 items
  h_map0=0xa0, // empty map
  h_map1=0xa1,h_map2=0xa2,h_map3=0xa3,h_map4=0xa4, // headers for maps of 1..4 pairs
  h_ind_bytes=0x5f, // header for indefinite byte string
  h_ind_text=0x7f, // header for indefinite text string
  h_ind_array=0x9f, // header for indefinite array
  h_ind_map=0xbf, // header for indefinite map
  h_brk=0xff; // break for indefinite collections


//////////////////////////////////////////////////////
// Integers, tags, and length-prefixed structures

// Numbers are written into these 8 bytes, which all calls share, and copied out at once. Apart, as
// bundlers keep a view made from the `buffer` of another, even when it is not used
const _ab8 = /* @__PURE__ */ new AB(8)
const _dv8 = /* @__PURE__ */ new DV(_ab8), _b8 = /* @__PURE__ */ new U8(_ab8)

// The first 4 or 8 of them, after the header `h`. The `set*` call is an argument, `_`, so that a
// `valueOf` of the caller runs before it writes, and nothing between that and the copy.
/** @type {(h: CBOR_Byte, _: void) => CBOR_Byte[]} */
const _num4 = (h, _) => [h, _b8[0], _b8[1], _b8[2], _b8[3]]
/** @type {(h: CBOR_Byte, _: void) => CBOR_Byte[]} */
const _num8 = (h, _) => [h, _b8[0], _b8[1], _b8[2], _b8[3], _b8[4], _b8[5], _b8[6], _b8[7]]

/**
 * Major type header with argument `v`, using the shortest width.
 * @param {number} m major type, pre-shifted (0x00, 0x20, ... 0xe0)
 * @param {number} v argument, 0 .. 2**64-1 (safe integers are exact)
 * @returns {CBOR_Atom}
 */
const mval = (m,v) =>
  (v < 24) ? m|v // 0-byte width (inline)
  : (v <= 0xff) ? [m|24, v] // 1-byte width
  : (v <= 0xffff) ? [m|25, v>>8, v&0xff] // 2-byte width
  : (v <= 0xffffffff) ? _num4(m|26, _dv8.setUint32(0, v)) // 4-byte width
  : _num8(m|27, _dv8.setBigUint64(0, BigInt(v))) // 8-byte width


/**
 * Integer (major type 0 or 1). Domain: safe integers; unchecked for speed.
 * Use `bigint` for BigInt values.
 * @type {(v: number) => CBOR_Atom}
 */
const int = v => (v >= 0) ? mval(0,v) // unsigned (or zero) integer
                          : mval(32,-1-v) // negative integer

/**
 * Boolean simple value: `v_true` (0xf5) when `v` is truthy, else `v_false` (0xf4).
 * @type {(v: unknown) => CBOR_Byte}
 */
const bool = v => v ? v_true : v_false

/**
 * Undefined simple value (0xf7), whatever `v` is; the encoding for values
 * with no CBOR form (functions, symbols) as well as undefined itself.
 * @type {(v?: unknown) => CBOR_Byte}
 */
const undef = v => v_undefined

/**
 * Simple value (major type 7) by number: a single byte for 0..23, two bytes
 * for 32..255. 20..23 are false, true, null and undefined, the same bytes as
 * `v_false` .. `v_undefined`. 24..31 are not well-formed (RFC 8949 §3.3).
 * `encode` writes a `Simple` by it.
 * @param {number} n integer, 0..23 or 32..255
 * @returns {CBOR_Atom}
 * @throws {RangeError} for any other value
 */
function simple(n) {
  if (n !== (n & 0xff) || (n >= 24 && n < 32)) throw new RangeError() // simple() expects 0..23 or 32..255
  return mval(0xe0, n)
}

/**
 * Tag header (major type 6) for tag number `n`, 0 .. 2n**64n-1n, as a number or a BigInt.
 * Follow it with exactly one data item, the tag content: `[tag(1), int(t)]`.
 * @type {(n: number | bigint) => CBOR_Atom}
 * @throws {RangeError} for any other number, also a negative or fractional one
 */
const tag = n => mbig(0xc0, n < 0 || Number(n) % 1 ? Infinity : n) // which mbig() refuses

/**
 * Any `Tag`, written again: its number, and its `body`, encoded by `fn`. Bad content is kept, and
 * the `error` not written. What `encode` uses.
 *
 *     encode(decode(u8, {tag: z => z}))    // with all the tags of `u8`
 *
 * The content is written by `untagged`, without a tag of its own. So encoders of your own for a Map,
 * array, Uint8Array or plain object are not used for `body` itself, only for what is inside it. And
 * when `body` was converted from tag 259 or 275, directly inside this one, that tag is lost.
 *
 * @param {CBOR_Tag} v
 * @param {(v: any) => CBOR_Atom} fn encoder of the content, as for `untagged`
 * @returns {CBOR_Atom}
 */
const tag_any = (v, fn) => [tag(v.tag), untagged(v.body, fn)]


//////////////////////////////////////////////////////
// Arrays

/**
 * Definite-length array header (major type 4) for `z` items, or `z.length` (for
 * a Set, `z.size`). Follow it with exactly that many encoded items.
 * @param {number | {length: number} | {size: number}} z the count, or the items to count
 * @returns {CBOR_Atom}
 */
const h_arr = z => mval(0x80, 'number' === typeof z ? z : 
  /** @type {any} */ (z).length ?? /** @type {any} */ (z).size)

/**
 * Array of items that are encoded already: one atom for each.
 * @type {(atoms: readonly CBOR_Atom[]) => CBOR_Atom}
 */
const _array = atoms => [h_arr(atoms), atoms]

/**
 * Definite-length array (major type 4): the header plus each item of `z`
 * encoded by `fn`, which must return exactly one data item per call.
 *
 *     array([1, 2, 3], int)            // 83 01 02 03
 *     array(new Set(['a']), text)      // 81 61 61
 *
 * @template T
 * @param {readonly T[] | ReadonlySet<T>} z the items, in iteration order
 * @param {(v: T) => CBOR_Atom} fn item encoder
 * @returns {CBOR_Atom}
 */
const array = (z, fn) => _array([...z].map(v => fn(v))) // only `v`, as `fn` may take more

/**
 * One definite-length array (major type 4) of the items of every part of `list`, in order,
 * as `array` for one.
 *
 *     array_list([[1, 2], new Set([3])], int)    // 83 01 02 03
 *
 * @template T
 * @param {Iterable<Iterable<T>>} list
 * @param {(v: T) => CBOR_Atom} fn item encoder
 * @returns {CBOR_Atom}
 */
const array_list = (list, fn) => array([...list].flatMap(z => [...z]), fn)


//////////////////////////////////////////////////////
// Maps

/**
 * Definite-length map header (major type 5) for `z` key/value pairs, or
 * `z.length` (for a Map, `z.size`). Follow it with exactly that many keys and
 * values, alternating.
 * @param {number | {length: number} | {size: number}} z the count, or the entries to count
 * @returns {CBOR_Atom}
 */
const h_map = z => mval(0xa0, 'number' === typeof z ? z : 
  /** @type {any} */ (z).length ?? /** @type {any} */ (z).size)

/**
 * @template K, V
 * @typedef {Iterable<readonly [K, V]> | {readonly [k: string]: V}} CBOR_Entries
 *   The entries of a map: a Map or other iterable of pairs, or an object.
 */

/**
 * One map of the entries of every part of `list`: its header, then each key and value.
 * `in` throws TypeError for null, and anything but an object.
 * @type {(list: Iterable<any>, kfn: (k: any) => CBOR_Atom, vfn: (v: any) => CBOR_Atom) => CBOR_Atom}
 */
const _map = (list, kfn, vfn) => {
  let k, v, n = 0, /** @type {CBOR_Atom[]} */ res = [0] // replaced by the header, once counted
  for (let z of list)
    if (Symbol.iterator in z) for ([k, v] of z) n++, res.push(kfn(k), vfn(v))
    else for (k of Object.keys(z)) n++, res.push(kfn(k), vfn(z[k]))
  res[0] = h_map(n)
  return res
}

/**
 * Definite-length map (major type 5): the header plus, for each `[key, value]`
 * entry of `z`, `kfn(key)` then `vfn(value)`. Each must return exactly one data
 * item per call. Without `vfn`, `kfn` encodes both keys and values. Entries are
 * written in iteration order; no sorting (by design, see "Map key order" in
 * docs/atoms.md) or duplicate-key check.
 *
 *     map(new Map([[1, 2]]), int)                   // a1 01 02
 *     map(new Map([[1, 'a']]), int, text)           // a1 01 61 61
 *     map({a: 1}, text, int)                        // a1 61 61 01
 *
 * @template K, V
 * @param {CBOR_Entries<K, V>} z the entries: a Map, pairs, or an object, for its own
 *   enumerable string keys
 * @param {(k: K) => CBOR_Atom} kfn key encoder, and value encoder without `vfn`
 * @param {(v: V) => CBOR_Atom} [vfn] value encoder, by default `kfn`
 * @returns {CBOR_Atom}
 * @throws {TypeError} when `z` is not an object
 */
const map = (z, kfn, vfn=/** @type {any} */ (kfn)) =>
  _map([z], kfn, vfn)

/**
 * One definite-length map (major type 5) of the entries of every part of `list`, in order, as
 * `map` for one.
 *
 *     map_list([{a: 1}, new Map([['b', 2]])], text, int)    // a2 61 61 01 61 62 02
 *
 * Does not merge: a key that is in two parts is written twice, which is not valid CBOR. When
 * that may happen, merge them first: `map({...a, ...b}, text, fn)`.
 *
 * @template K, V
 * @param {Iterable<CBOR_Entries<K, V>>} list
 * @param {(k: K) => CBOR_Atom} kfn key encoder, and value encoder without `vfn`
 * @param {(v: V) => CBOR_Atom} [vfn] value encoder, by default `kfn`
 * @returns {CBOR_Atom}
 * @throws {TypeError} for a part that is not an object
 */
const map_list = (list, kfn, vfn=/** @type {any} */ (kfn)) => _map(list, kfn, vfn)


//////////////////////////////////////////////////////
// Bytes and Strings support

/**
 * Byte string (major type 2). No bytes are copied: the atom references the
 * bytes of `z` (an ArrayBuffer or DataView is wrapped in a Uint8Array view of
 * the same memory), so changes to `z` before serialization show up in the
 * output. Pass a copy, e.g. `z.slice()`, if you need a snapshot. Other typed
 * arrays are rejected: RFC 8746 gives them their own tags, so encoding their
 * raw bytes here would lose meaning.
 *
 * Gives an atom, header included. For a plain Uint8Array, without a header, see
 * `flat_bytes`, which serializes atoms, and `as_bytes`, which joins parts.
 * @param {Uint8Array | ArrayBuffer | DataView} z
 * @returns {CBOR_Atom}
 * @throws {TypeError} when `z` is not a Uint8Array, ArrayBuffer or DataView
 */
const bytes = z => (z = _u8(z), [mval(0x40, z.byteLength), z])


const _utf8enc = /* @__PURE__ */ new TextEncoder()
/**
 * Text string (major type 3), UTF-8 encoded. Other values are converted to
 * a string first. Gives an atom; `as_text` in decoder_core.js gives a string, from chunks.
 * @param {string} v
 * @returns {CBOR_Atom}
 * @throws {TypeError} for lone surrogates, which UTF-8 cannot represent
 */
function text(v) {
  v = ''+v // .toString()
  if (!v) return 0x60
  if (1 === v.length && v < '\x80') return [0x61, v.charCodeAt(0)] // ASCII, faster than by TextEncoder
  if (!v.isWellFormed()) throw new TypeError() // text() expects well-formed UTF-16
  let z = _utf8enc.encode(v)
  return [mval(0x60, z.byteLength), z]
}

// Strings of indefinite length, as the atoms to write in order: header, chunks, break
/** @type {(chunks: Iterable<any>, hdr: CBOR_Byte, enc: (v: any) => CBOR_Atom) => Generator<CBOR_Atom, void, unknown>} */
function * _iter(chunks, hdr, enc) {
  yield hdr
  for (let c of chunks) yield enc(c)
  yield h_brk
}

/** @type {(chunks: AsyncIterable<any>, hdr: CBOR_Byte, enc: (v: any) => CBOR_Atom) => AsyncGenerator<CBOR_Atom, void, unknown>} */
async function * _aiter(chunks, hdr, enc) {
  yield hdr
  for await (let c of chunks) yield enc(c)
  yield h_brk
}

/** @type {(chunks: any, hdr: CBOR_Byte, enc: (v: any) => CBOR_Atom) => any} */
const _indef = (chunks, hdr, enc) =>
  (chunks[Symbol.asyncIterator] ? _aiter : _iter)(chunks, hdr, enc)

/**
 * @template T
 * @typedef {{
 *   (chunks: AsyncIterable<T>): AsyncGenerator<CBOR_Atom, void, unknown>,
 *   (chunks: Iterable<T>): Generator<CBOR_Atom, void, unknown>,
 * }} CBOR_IndEncoder
 *   Yields the atoms of a string of indefinite length, as its chunks are taken: async when
 *   `chunks` is an async iterable, else sync.
 */

/**
 * Byte string of indefinite length, with each of `chunks` written by `bytes`: not copied,
 * nor split or merged. Never chosen by `encode`. A generator of atoms, not an atom: spread
 * it to compose, or write each as it comes.
 *
 *     flat_bytes(...ind_bytes([U8.of(1, 2), U8.of(3)]))    // 5f 42 01 02 41 03 ff
 *     for await (let atom of ind_bytes(stream)) write(flat_bytes(atom))
 *
 * It throws TypeError, when it gets there, for a chunk that `bytes` rejects.
 * @type {CBOR_IndEncoder<Uint8Array | ArrayBuffer | DataView>}
 */
const ind_bytes = chunks => _indef(chunks, h_ind_bytes, bytes)

/**
 * Text string of indefinite length, with each of `chunks` written by `text`; otherwise
 * as `ind_bytes`. A string is iterable, by character: give `[s]` for one chunk.
 *
 *     flat_bytes(...ind_text(['strea', 'ming']))          // 7f 65 .. 64 .. ff
 *
 * It throws TypeError, when it gets there, for a chunk with lone surrogates, so also when
 * a surrogate pair is split between two: each chunk must be valid UTF-8 on its own.
 * @type {CBOR_IndEncoder<string>}
 */
const ind_text = chunks => _indef(chunks, h_ind_text, text)

//////////////////////////////////////////////////////
// BigInt support

/**
 * Integer (major type 0 or 1) from a BigInt in the 64-bit argument range.
 * For larger values, see `tag_bignum` in tags.js.
 * @param {bigint} v -2n**64n .. 2n**64n-1n
 * @returns {CBOR_Atom}
 * @throws {RangeError} outside the 64-bit argument range
 */
const bigint = v => (v >= 0n) ? mbig(0, v) : mbig(32, -1n-v)

/**
 * Major type header with argument `v`, a BigInt or a number, using the shortest width.
 * @param {number} m major type, pre-shifted (0x00, 0x20, ... 0xe0)
 * @param {number | bigint} v argument, 0 .. 2n**64n-1n; a number as for `mval`
 * @returns {CBOR_Atom}
 * @throws {RangeError} beyond the 64-bit argument range
 */
function mbig(m, v) {
  if (v > 0xffffffffffffffffn) throw new RangeError() // exceeds 64-bit CBOR argument
  // `mval` needs a number up to 32 bits, and takes either above that
  return mval(m, v <= 0xffffffffn ? Number(v) : /** @type {number} */ (v))
}


//////////////////////////////////////////////////////
// Floating point numbers

// The following constants are valid multi-point CBOR values. Functions, for a new array each time
export const 
  /** @type {(v?: unknown) => CBOR_Byte[]} */
  neg_zero = v=>[0xfa,0x80,0,0,0],
  /** @type {(v?: unknown) => CBOR_Byte[]} */
  inf = v=>[0xfa,0x7f,0x80,0,0],
  pos_inf = inf,
  /** @type {(v?: unknown) => CBOR_Byte[]} */
  neg_inf = v=>[0xfa,0xff,0x80,0,0],
  /** @type {(v?: unknown) => CBOR_Byte[]} */
  nan = v=>[0xfa,0x7f,0xc0,0,0];

/**
 * Double-precision float (0xfb + 8 bytes).
 * @type {(v: number) => CBOR_Byte[]}
 */
const f64 = v => _num8(0xfb, _dv8.setFloat64(0, v))

/**
 * Single-precision float (0xfa + 4 bytes); rounds to nearest.
 * @type {(v: number) => CBOR_Byte[]}
 */
const f32 = v => _num4(0xfa, _dv8.setFloat32(0, v))

/**
 * Half-precision float (0xf9 + 2 bytes); rounds to nearest.
 * Requires `DataView.prototype.setFloat16` (ES2025).
 *
 * Policy: f16 is NEVER chosen automatically -- not by `float()`, nor by any
 * other atom in this library. It is emitted only when the caller asks for it
 * by calling `f16()` directly. This is a deliberate design decision, not a
 * missing optimization; do not "fix" `float()` to try f16 first.
 * @type {(v: number) => CBOR_Byte[]}
 */
const f16 = v => (_dv8.setFloat16(0, v), [0xf9, _b8[0], _b8[1]])

/**
 * Float as f32 when exactly representable, otherwise f64.
 * By design this never selects f16, even when f16 would be exact and shorter;
 * f16 is explicit-only (see `f16`).
 * @type {(v: number) => CBOR_Byte[]}
 */
const float = v =>
  (v === v && v !== Math.fround(v))
    ? f64(v)  // needs 8-byte double
    : f32(v); // needs 4-byte float; f16 is explicit only

/**
 * Any JavaScript number, in its most natural CBOR form: a safe integer as
 * `int` (major type 0 or 1); -0 as `neg_zero()`, keeping its sign; anything
 * else -- fractions, unsafe integers, NaN, ±Infinity -- via `float()`, which
 * picks f32 when exact, else f64, and never f16.
 * @type {(v: number) => CBOR_Atom}
 */
const number = v => Number.isSafeInteger(v)
  ? (Object.is(v,-0) ? neg_zero() : int(v))
  : float(v);



//////////////////////////////////////////////////////
// All together

/**
 * `v` without a tag of its own, for the content of a tag that says what it is: a Map as `map`,
 * a Uint8Array as `bytes`, an array as `array`, and a plain object as a map with text keys.
 * Anything else is given to `fn`, and so is what is inside these.
 *
 *     [tag(1001), untagged({a: {}}, encode.enc)]    // d9 03e9 a1 61 61 a0, or d9 0113 a0 in it by encoder.js
 *
 * So encoders of your own for those four, in `obj_types` or for `object`, are not used for `v`
 * itself, but are for what is inside it. Nor is an entry of 0, so it does not refuse `v`. An
 * instance of a subclass of Map, Array or Uint8Array is written as its base class, even if the
 * subclass has its own entry: to use that, call `fn(v)` instead.
 *
 * As an entry for Object, `[Object, untagged]`, it writes plain objects without the tag that
 * encoder.js has for them, at every level. Use it only inside a tag, or as an entry for those four. As the `object` handler
 * of `bind_encoder` it calls itself without end for any other class, such as a Set: a
 * RangeError, or a hang in engines with tail calls. As an entry for one, `[Set, untagged]`, it
 * throws TypeError.
 * @param {any} v
 * @param {(v: any) => CBOR_Atom} fn encoder of what is inside `v`, or of any other `v`
 * @returns {CBOR_Atom}
 */
const untagged = (v, fn) =>
  v instanceof Map ? map(v, fn)
  : v instanceof U8 ? bytes(v)
  : Array.isArray(v) ? array(v, fn)
  : _is_plain(v) ? map(v, text, fn)
  : fn(v)

/** @type {CBOR_ObjEncoder} */
const _text_map = (o, fn) => map(o, text, fn)

/**
 * Encode an object by class; the `object` handler of `by_typenames`, for encoders
 * made by `bind_encoder`.
 *
 * Plain objects are maps of their own enumerable string keys (as
 * `Object.entries`), in that order: integer-like keys first, ascending, then
 * insertion order. An entry for Object in `_enc.obj_type_map` (from `obj_types`)
 * replaces that encoder, also for objects with a null prototype.
 *
 * Anything else uses the encoder of its nearest class there, following the prototype
 * chain, so a subclass is encoded as its base class unless it has its own entry. The
 * entry for Object is only for plain objects: a class without an entry is unsupported,
 * and yields undefined, which throws TypeError when flattened (see `flat_bytes`).
 *
 * An object that is already being encoded, on the current path, is a cycle.
 * Shared (non-cyclic) references encode normally, once per occurrence.
 * @param {object} o
 * @param {CBOR_Enc} _enc encoder for nested values, as passed to handlers
 * @returns {CBOR_Atom}
 * @throws {TypeError} on a cycle
 */
function obj(o, _enc) {
  const {active, obj_type_map} = _enc,
    OBJ=Object, _protoOf=OBJ.getPrototypeOf // for minification

  // from the prototype, as `o.constructor` may be a key of the data
  let use, p = _protoOf(o), K = p?.constructor ?? OBJ
  if (K === OBJ) {
    use = obj_type_map?.get(OBJ) ?? _text_map
  } else {
    // nearest class with an entry; 0 stops there, as unsupported
    while (p && (K = p.constructor) !== OBJ && null == (use = obj_type_map?.get(K)))
      p = _protoOf(p)
  }

  // cast: `flat_bytes` rejects undefined
  if (!use) return /** @type {any} */ (undefined)

  if (active.includes(o)) throw new TypeError() // cycle detected
  try {
    active.push(o)
    return use(o, _enc)
  } finally {
    active.pop()
  }
}

/**
 * @typedef {(o: any, fn: CBOR_Enc) => CBOR_Atom} CBOR_ObjEncoder
 *   Encoder for the instances of one class, with `fn` encoding nested values.
 * @typedef {ReadonlyMap<Function, CBOR_ObjEncoder | 0>} CBOR_ObjTypeMap
 *   Encoders by class, as `obj` uses them; 0 makes a class unsupported.
 * @typedef {readonly (readonly [Function, CBOR_ObjEncoder | 0])[]} CBOR_ObjTypePairs
 *   The entries of a `CBOR_ObjTypeMap`; later pairs replace earlier ones.
 *   Used as `obj_types` of a `CBOR_Proto`.
 * @typedef {((v: any) => CBOR_Atom) & {active: object[], obj_type_map: CBOR_ObjTypeMap}} CBOR_Enc
 *   Encoder for nested values, made by each call of an encoder: `active`
 *   has the objects on the current path, outermost first, and `obj_type_map` is made from the
 *   `obj_types` given to `bind_encoder`.
 * @typedef {(v: any, fn: CBOR_Enc) => CBOR_Atom} CBOR_TypeEncoder
 *   Encoder for one `typeof` kind, with `fn` encoding nested values.
 * @typedef {'boolean' | 'number' | 'bigint' | 'string' | 'object' | 'function' | 'symbol' | 'undefined'} CBOR_Kind
 *   The possible results of `typeof`.
 * @typedef {{readonly [K in CBOR_Kind]?: CBOR_TypeEncoder} & {readonly obj_types?: CBOR_ObjTypePairs, __proto__?: object | null}} CBOR_Proto
 *   Encoders by kind, and by class for `obj`, as `bind_encoder` accepts; often
 *   written with `__proto__: by_typenames` to inherit the defaults.
 * @typedef {((v: unknown) => Uint8Array) & {enc: (v: unknown) => CBOR_Atom}} CBOR_Encoder
 *   Encodes a value as bytes, as made by `bind_encoder`. Its `enc` encodes a value
 *   as atoms, for composing into larger items, e.g. `[tag(n), encode.enc(v)]`.
 */

/**
 * Encoders by class, for `obj`. Extend with a copy: `[...obj_types, [URL, tag_uri]]`.
 * Plain objects need no entry: `obj` writes a map with text keys, unless there is one for Object.
 * @type {CBOR_ObjTypePairs}
 */
const obj_types = /* @__PURE__ */ [
  [Simple, v => simple(v.simple)],
  [Array, array],
  [Map, map],
  [Tag, tag_any],
  [U8, bytes],
  [AB, bytes],
  [DataView, bytes],
  [Set, array],
];

/**
 * Encoders by `typeof` value, each a `CBOR_TypeEncoder`, with a null
 * prototype. What `encode` uses, and the usual base for overrides
 * (`__proto__: by_typenames`). `obj_types` has the classes for `obj`. Kinds with no CBOR
 * form -- function, symbol -- encode as `v_undefined`, the same as undefined.
 * @type {Readonly<Record<CBOR_Kind, CBOR_TypeEncoder> & {obj_types: CBOR_ObjTypePairs}>}
 */
const by_typenames = /** @type {any} */ ({ // cast: TS reads `__proto__: null` as a property
  __proto__: null,
  boolean: bool,
  number,
  bigint,
  string: text,
  object: obj,
  obj_types,
  function: undef,
  symbol: undef,
  undefined: undef,
});


/**
 * Make an `encode` that uses the encoders of `proto`. Its `encode.enc` is the same
 * without the final serialization: `encode(v)` is `flat_bytes(encode.enc(v))`.
 *
 * `proto` is the only source of encoders, so that bundles have just the ones
 * it names. Any other kind yields undefined, which throws TypeError when
 * flattened (see `flat_bytes`); null is always supported. Boxed primitives are
 * unwrapped first.
 *
 *     let encode = bind_encoder({number: int, object: array})
 *     encode([1, 2])   // 82 01 02
 *
 * Inherit from `by_typenames`, directly or through other overrides, to keep the
 * defaults for everything else. Add classes with `obj_types`; handlers can
 * use `super`, e.g. `super.object(o, fn)`, to fall back:
 *
 *     let encode = bind_encoder({
 *       __proto__: by_typenames,
 *       obj_types: [...obj_types, [URL, o => [tag(32), text(o.href)]]],
 *     })
 *
 * `obj_types` is read once, here; later changes to it have no effect. Each call
 * of `encode` or `encode.enc` makes its own `CBOR_Enc`, with an `active` array for
 * cycle detection, so calls are independent and reentrant, and nothing is left
 * over when one throws.
 * @param {CBOR_Proto} proto encoders by `typeof` kind, and by class
 * @returns {CBOR_Encoder}
 */
function bind_encoder(proto) {
  let obj_type_map = new Map(proto.obj_types)
  let encode = /** @type {CBOR_Encoder} */ (v => flat_bytes(enc(v)))
  encode.enc = enc
  return encode

  /**
   * @param {unknown} v
   * @returns {CBOR_Atom}
   */
  function enc(v) {
    /** @type {object[]} */
    _enc.active = []
    _enc.obj_type_map = obj_type_map
    return _enc(v)

    /**
     * @param {any} v
     * @returns {CBOR_Atom}
     */
    function _enc(v) {
      if ('object' === typeof v) { // first, as most values are not
        if (null === v) return v_null
        if (v instanceof Number || v instanceof String || v instanceof Boolean || v instanceof BigInt)
          v = v.valueOf()
      }
      // cast: a kind missing from `proto` yields undefined, which `flat_bytes` rejects
      return /** @type {CBOR_Atom} */ (proto[typeof v]?.(v, _enc))
    }
  }
}

/**
 * Encode any JavaScript value as CBOR bytes; a stand-in for `JSON.stringify`.
 * Uses the encoders of `by_typenames`; see `bind_encoder` to change them.
 *
 * `encode.enc` is the same without the final serialization, giving atoms for
 * composing into larger items, e.g. `[tag(n), encode.enc(v)]`.
 *
 * - null: `f6`; true / false: `f5` / `f4`
 * - undefined, functions, symbols: `f7` (undefined), wherever they appear --
 *   so arrays keep their positions and objects keep their keys
 * - number: see `number` (int, else f32 or f64; -0, NaN, ±Infinity kept)
 * - bigint: `bigint` (int; RangeError beyond 64 bits)
 * - string: text string (UTF-8)
 * - Boolean, Number, String, BigInt objects: as their primitive value
 * - objects: see `obj` (arrays, Sets, Maps, bytes, plain objects, and each `Tag`
 *   and `Simple` that readers give)
 *
 * Instances of any other class throw, unless added to `obj_types` (see `bind_encoder`).
 * So do values that need another tag, but the `encode` in encoder.js supports Dates, URLs and
 * typed arrays other than Uint8Array; and `tag_bignum` of tags.js, larger BigInts.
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
 *   with a number that `tag` or `simple` rejects
 */
const encode = /* @__PURE__ */ bind_encoder(by_typenames)


//////////////////////////////////////////////////////
// Exports

export {
  mval, mbig,
  int, bool, simple,
  tag, tag_any,
  h_arr, array, array_list,
  h_map, map, map_list,
  untagged,
  bytes, text, ind_bytes, ind_text,
  bigint,
  float, f64, f32, f16,
  number,
  obj,

  by_typenames, obj_types,
  bind_encoder,
  encode, encode as default,
}
