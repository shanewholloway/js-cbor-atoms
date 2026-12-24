import { u8_concat } from './concat.js'

// Everything but specific tags: `tag(n)` writes any tag header, but nothing here
// chooses one. encoder.js is a superset, with the same names, that adds
// `tag_*` helpers and bignums, and teaches `encode` about Dates, URLs and
// typed arrays.

/**
 * @typedef {number} CBOR_Byte
 *   A single CBOR byte, 0..255 (e.g. `v_true`, `p7`, `n24`).
 * @typedef {CBOR_Byte | Uint8Array | readonly CBOR_Atom[]} CBOR_Atom
 *   Encoded CBOR, in order: a byte, a run of bytes, or nested atoms.
 *   Flatten depth-first to obtain the serialized bytes.
 * @typedef {CBOR_Byte | Uint8Array} CBOR_Part
 *   A flattened atom: a single byte or a run of bytes.
 */

// The following constants are valid single-point CBOR values, except the `h_*`
// headers. Those are the pieces of indefinite-length items; assembling them is
// left as an exercise for the caller, see "Indefinite-length items" in docs/atoms.md.
export const
  U8 = Uint8Array,
  AB = ArrayBuffer,
  v0=0,v_zero=0,
  p1=1,p2=2,p3=3,p4=4,p5=5,p6=6,p7=7,p8=8,p9=9,p10=10,p11=11,p12=12,p13=13,p14=14,p15=15,p16=16,p17=17,p18=18,p19=19,p20=20,p21=21,p22=22,p23=23,
  n1=32,n2=33,n3=34,n4=35,n5=36,n6=37,n7=38,n8=39,n9=40,n10=41,n11=42,n12=43,n13=44,n14=45,n15=46,n16=47,n17=48,n18=49,n19=50,n20=51,n21=52,n22=53,n23=54,n24=55,
  v_false=0xf4,
  v_true=0xf5,
  v_null=0xf6,
  v_undefined=0xf7,
  h_ind_bstr=0x5f, // header for indefinite byte string
  h_ind_tstr=0x7f, // header for indefinite text string
  h_ind_array=0x9f, // header for indefinite array
  h_ind_map=0xbf, // header for indefinite map
  h_brk=0xff; // break for indefinite collections


//////////////////////////////////////////////////////
// Integers, tags, and length-prefixed structures

/**
 * Major type header with argument `v`, using the shortest width.
 * @param {number} m major type, pre-shifted (0x00, 0x20, ... 0xe0)
 * @param {number} v argument, 0 .. 2**64-1 (safe integers are exact)
 * @returns {CBOR_Atom}
 */
function mval(m,v) {
  if (v <= 0xffff) {
    return (v < 24) ? m|v // 0-byte width (inline)
      : (v <= 0xff) ? [m|24, v] // 1-byte width 
      : [m|25, v>>8, v&0xff]; // 2-byte width 
  }

  let is_u32 = v <= 0xffffffff // fits within 4-bytes?
    , z=new U8(is_u32 ? 5 : 9) // 
    , dv=new DataView(z.buffer);

  if (is_u32) {
    z[0]=m|26; dv.setUint32(1,v);
  } else {
    z[0]=m|27; dv.setBigUint64(1,BigInt(v));
  }
  return z;
}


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
 * Never chosen by `encode`; for composing by hand.
 * @param {number} n integer, 0..23 or 32..255
 * @returns {CBOR_Atom}
 * @throws {RangeError} for any other value
 */
function simple(n) {
  if (n !== (n & 0xff) || (n >= 24 && n < 32)) throw new RangeError() // simple() expects 0..23 or 32..255
  return mval(0xe0, n)
}

/**
 * Tag header (major type 6) for tag number `n`. Follow it with exactly one
 * data item, the tag content: `[tag(1), int(t)]`.
 * For tag numbers beyond safe integers, see `bigtag` in encoder.js.
 * @type {(n: number) => CBOR_Atom}
 */
const tag = n => mval(0xc0, n)


//////////////////////////////////////////////////////
// Arrays

/**
 * Definite-length array header (major type 4) for `z.length` (or, for a Set,
 * `z.size`) items. Follow it with exactly that many encoded items.
 * @param {{length: number} | {size: number}} z the items (only the count is used)
 * @returns {CBOR_Atom}
 */
const h_arr = z => mval(0x80, /** @type {any} */ (z).length ?? /** @type {any} */ (z).size)

/**
 * Definite-length array (major type 4): the header plus each item of `z`
 * encoded by `fn`, which must return exactly one data item per call.
 *
 *     array([1, 2, 3], int)            // 83 01 02 03
 *     array(new Set(['a']), tstr)      // 81 61 61
 *
 * @template T
 * @param {readonly T[] | ReadonlySet<T>} z the items, in iteration order
 * @param {(v: T) => CBOR_Atom} fn item encoder
 * @returns {CBOR_Atom}
 */
const array = (z, fn) => [h_arr(z), Array.from(z,v=>fn(v))]


//////////////////////////////////////////////////////
// Maps

/**
 * Definite-length map header (major type 5) for `z.length` (or, for a Map,
 * `z.size`) key/value pairs. Follow it with exactly that many keys and
 * values, alternating.
 * @param {{length: number} | {size: number}} z the entries (only the count is used)
 * @returns {CBOR_Atom}
 */
const h_map = z => mval(0xa0, /** @type {any} */ (z).length ?? /** @type {any} */ (z).size)

/**
 * Definite-length map (major type 5): the header plus, for each `[key, value]`
 * entry of `z`, `fn(key)` then `fn(value)`. `fn` must return exactly one data
 * item per call. Entries are written in iteration order; no sorting (by
 * design, see "Map key order" in docs/atoms.md) or duplicate-key check. Use `map2`
 * when keys and values need different encoders.
 *
 *     map(new Map([[1, 2]]), int)                   // a1 01 02
 *     map(Object.entries({a: 'b'}), tstr)           // a1 61 61 61 62
 *
 * @template K, V
 * @param {readonly (readonly [K, V])[] | ReadonlyMap<K, V>} z the entries,
 *   e.g. a Map or `Object.entries(o)`
 * @param {(v: K | V) => CBOR_Atom} fn key and value encoder
 * @returns {CBOR_Atom}
 */
const map = (z, fn) => [h_map(z), Array.from(z).flatMap(([k,v]) => [fn(k),fn(v)])]

/**
 * Definite-length map (major type 5), like `map` but with separate encoders:
 * for each `[key, value]` entry of `z`, `kfn(key)` then `vfn(value)`. Each
 * must return exactly one data item per call.
 *
 *     map2(new Map([[1, 'a']]), int, tstr)          // a1 01 61 61
 *     map2(Object.entries({a: 1}), tstr, int)       // a1 61 61 01
 *
 * @template K, V
 * @param {readonly (readonly [K, V])[] | ReadonlyMap<K, V>} z the entries,
 *   e.g. a Map or `Object.entries(o)`
 * @param {(k: K) => CBOR_Atom} kfn key encoder
 * @param {(v: V) => CBOR_Atom} vfn value encoder
 * @returns {CBOR_Atom}
 */
const map2 = (z, kfn, vfn) => [h_map(z), Array.from(z).flatMap(([k,v]) => [kfn(k),vfn(v)])]

/**
 * Map of an object's own enumerable string keys, with `fn` for the values.
 * @type {(o: object, fn: (v: any) => CBOR_Atom) => CBOR_Atom}
 */
const obj_entries = (o, fn) => map2(Object.entries(o), tstr, fn)


//////////////////////////////////////////////////////
// Bytes and Strings support

/**
 * Byte string (major type 2). No bytes are copied: the atom references the
 * bytes of `v` (an ArrayBuffer or DataView is wrapped in a Uint8Array view of
 * the same memory), so changes to `v` before serialization show up in the
 * output. Pass a copy, e.g. `v.slice()`, if you need a snapshot. Other typed
 * arrays are rejected: RFC 8746 gives them their own tags, so encoding their
 * raw bytes here would lose meaning.
 * @param {Uint8Array | ArrayBuffer | DataView} v
 * @returns {CBOR_Atom}
 * @throws {TypeError} when `v` is not a Uint8Array, ArrayBuffer or DataView
 */
function bstr(v) {
  let z = (v instanceof U8) ? v
    : (v instanceof AB) ? new U8(v)
    : (v instanceof DataView) ? new U8(v.buffer, v.byteOffset, v.byteLength)
    : null
  if (null===z) throw new TypeError() // bstr() expects a Uint8Array, ArrayBuffer or DataView
  return [mval(0x40, z.byteLength), z]
}


const _utf8enc = /* @__PURE__ */ new TextEncoder()
/**
 * Text string (major type 3), UTF-8 encoded. Other values are converted to
 * a string first.
 * @param {string} v
 * @returns {CBOR_Atom}
 * @throws {TypeError} for lone surrogates, which UTF-8 cannot represent
 */
function tstr(v) {
  v = ''+v // .toString()
  if (!v.isWellFormed()) throw new TypeError() // tstr() expects well-formed UTF-16
  let z = _utf8enc.encode(v)
  return [mval(0x60, z.byteLength), z]
}

//////////////////////////////////////////////////////
// BigInt support

/**
 * Integer (major type 0 or 1) from a BigInt in the 64-bit argument range.
 * For larger values, see `bignum` in encoder.js.
 * @param {bigint} v -2n**64n .. 2n**64n-1n
 * @returns {CBOR_Atom}
 * @throws {RangeError} outside the 64-bit argument range
 */
const bigint = v => (v >= 0n) ? mbig(0, v) : mbig(32, -1n-v)

/**
 * Major type header with BigInt argument `v`, using the shortest width.
 * @param {number} m major type, pre-shifted (0x00, 0x20, ... 0xe0)
 * @param {bigint} v argument, 0n .. 2n**64n-1n
 * @returns {CBOR_Atom}
 * @throws {RangeError} beyond the 64-bit argument range
 */
function mbig(m, v) {
  if (v <= 0xffffffffn) return mval(m, Number(v))   // reuse the fast path
  if (v > 0xffffffffffffffffn) throw new RangeError() // exceeds 64-bit CBOR argument

  let z = new U8(9); z[0] = m|27
  new DataView(z.buffer).setBigUint64(1, v)
  return z
}


//////////////////////////////////////////////////////
// Floating point numbers

// The following constants are valid multi-point CBOR values
export const 
  /** @type {(v?: unknown) => Uint8Array} */
  neg_zero = v=>U8.of(0xfa,0x80,0,0,0),
  /** @type {(v?: unknown) => Uint8Array} */
  inf = v=>U8.of(0xfa,0x7f,0x80,0,0),
  pos_inf = inf,
  /** @type {(v?: unknown) => Uint8Array} */
  neg_inf = v=>U8.of(0xfa,0xff,0x80,0,0),
  /** @type {(v?: unknown) => Uint8Array} */
  nan = v=>U8.of(0xfa,0x7f,0xc0,0,0);

/**
 * Double-precision float (0xfb + 8 bytes).
 * @param {number} v
 * @returns {Uint8Array}
 */
function f64(v) {
  let z=new U8(9); z[0]=0xfb;
  new DataView(z.buffer).setFloat64(1, v);
  return z;
}
/**
 * Single-precision float (0xfa + 4 bytes); rounds to nearest.
 * @param {number} v
 * @returns {Uint8Array}
 */
function f32(v) {
  let z=U8.of(0xfa,0,0,0,0);
  new DataView(z.buffer).setFloat32(1, v);
  return z;
}
/**
 * Half-precision float (0xf9 + 2 bytes); rounds to nearest.
 * Requires `DataView.prototype.setFloat16` (ES2025).
 *
 * Policy: f16 is NEVER chosen automatically -- not by `float()`, nor by any
 * other atom in this library. It is emitted only when the caller asks for it
 * by calling `f16()` directly. This is a deliberate design decision, not a
 * missing optimization; do not "fix" `float()` to try f16 first.
 * @param {number} v
 * @returns {Uint8Array}
 */
function f16(v) {
  let z=U8.of(0xf9,0,0);
  new DataView(z.buffer).setFloat16(1, v);
  return z;
}
/**
 * Float as f32 when exactly representable, otherwise f64.
 * By design this never selects f16, even when f16 would be exact and shorter;
 * f16 is explicit-only (see `f16`).
 * @param {number} v
 * @returns {Uint8Array}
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
// Flattening and serialization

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
function flat(v) {
  if (Array.isArray(v)) return v.flatMap(flat)
  if (null == v) throw new TypeError() // flat() expects an atom; did an encoder forget to return?
  return 0 === /** @type {any} */ (v).byteLength ? [] : /** @type {CBOR_Part} */ (v)
}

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
 * @throws {TypeError} for null or undefined, as `flat`
 */
function u8_flat(...parts) {
  if ('number' === typeof parts[0] && 1==parts.length)
    return U8.of(parts[0])

  return u8_concat(/** @type {CBOR_Part[]} */ (parts.flatMap(flat)))
}


//////////////////////////////////////////////////////
// All together

/**
 * Encode an object by class; the `object` handler of `by_typenames`, for encoders
 * made by `bind_encoder`.
 *
 * Plain objects are maps of their own enumerable string keys (as
 * `Object.entries`), in that order: integer-like keys first, ascending, then
 * insertion order. Anything else uses the encoder of its nearest class in
 * `_enc.obj_type_map` (from `obj_types`), following the prototype chain, so a
 * subclass is encoded as its base class unless it has its own entry. Object itself is not
 * considered: a class without an entry is unsupported, and yields undefined,
 * which throws TypeError when flattened (see `flat`).
 *
 * An object that is already being encoded, on the current path, is a cycle.
 * Shared (non-cyclic) references encode normally, once per occurrence.
 * @param {object} o
 * @param {CBOR_Enc} _enc encoder for nested values, as passed to handlers
 * @returns {CBOR_Atom}
 * @throws {TypeError} on a cycle
 */
function obj(o, _enc) {
  let {active, obj_type_map} = _enc
  // from the prototype, as `o.constructor` may be a key of the data
  let use, p = Object.getPrototypeOf(o), K = p?.constructor
  if (K == null || K === Object) {
    use = obj_entries
  } else {
    // nearest class with an entry; 0 stops there, as unsupported
    while (p && (K = p.constructor) !== Object && null == (use = obj_type_map?.get(K)))
      p = Object.getPrototypeOf(p)
  }

  // cast: `flat` rejects undefined
  if (!use) return /** @type {any} */ (undefined)

  if (active.has(o)) throw new TypeError() // cycle detected
  try {
    active.add(o)
    return use(o, _enc)
  } finally {
    active.delete(o)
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
 * @typedef {((v: any) => CBOR_Atom) & {active: Set<object>, obj_type_map: CBOR_ObjTypeMap}} CBOR_Enc
 *   Encoder for nested values, made by each call of an encoder: `active`
 *   has the objects on the current path, and `obj_type_map` is made from the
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
 * Encoders by class, for objects that are not plain; see `obj`. Extend with a
 * copy: `[...obj_types, [URL, tag_uri]]`.
 * @type {CBOR_ObjTypePairs}
 */
const obj_types = [
  [Array, array],
  [Set, array],
  [Map, map],
  [U8, bstr],
  [AB, bstr],
  [DataView, bstr],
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
  string: tstr,
  object: obj,
  obj_types,
  function: undef,
  symbol: undef,
  undefined: undef,
});


/**
 * Make an `encode` that uses the encoders of `proto`. Its `encode.enc` is the same
 * without the final serialization: `encode(v)` is `u8_flat(encode.enc(v))`.
 *
 * `proto` is the only source of encoders, so that bundles have just the ones
 * it names. Any other kind yields undefined, which throws TypeError when
 * flattened (see `flat`); null is always supported. Boxed primitives are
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
 *       obj_types: [...obj_types, [URL, o => [tag(32), tstr(o.href)]]],
 *     })
 *
 * `obj_types` is read once, here; later changes to it have no effect. Each call
 * of `encode` or `encode.enc` makes its own `CBOR_Enc`, with an `active` Set for
 * cycle detection, so calls are independent and reentrant, and nothing is left
 * over when one throws.
 * @param {CBOR_Proto} proto encoders by `typeof` kind, and by class
 * @returns {CBOR_Encoder}
 */
function bind_encoder(proto) {
  let obj_type_map = new Map(proto.obj_types)
  let encode = /** @type {CBOR_Encoder} */ (v => u8_flat(enc(v)))
  encode.enc = enc
  return encode

  /**
   * @param {unknown} v
   * @returns {CBOR_Atom}
   */
  function enc(v) {
    /** @type {Set<object>} */
    _enc.active = new Set()
    _enc.obj_type_map = obj_type_map
    return _enc(v)

    /**
     * @param {any} v
     * @returns {CBOR_Atom}
     */
    function _enc(v) {
      if (null === v) return v_null
      if (v instanceof Number || v instanceof String || v instanceof Boolean || v instanceof BigInt)
        v = v.valueOf()
      // cast: a kind missing from `proto` yields undefined, which `flat` rejects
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
 * - objects: see `obj` (arrays, Sets, Maps, plain objects, bytes)
 *
 * Instances of any other class throw, unless added to `obj_types` (see `bind_encoder`).
 * So do values that need a tag -- Dates, URLs, typed arrays other than
 * Uint8Array, larger BigInts -- but the `encode` in encoder.js supports them.
 *
 * Like JSON.stringify, a cyclic structure throws TypeError; shared
 * (non-cyclic) references are encoded once per occurrence. Unlike it there
 * is no replacer, no `toJSON` / `toCBOR` hook (methods are just function
 * properties, encoded as undefined), and map entries keep iteration order
 * (no deterministic sorting).
 * @type {CBOR_Encoder}
 * @throws {TypeError} for a cyclic structure, a string with lone surrogates, or
 *   an unsupported class
 * @throws {RangeError} for a BigInt outside the 64-bit argument range
 */
const encode = /* @__PURE__ */ bind_encoder(by_typenames)


//////////////////////////////////////////////////////
// Exports

export {
  mval, mbig,
  int, bool, simple,
  tag,
  h_arr, array,
  h_map, map, map2, obj_entries,
  bstr, tstr,
  bigint,
  float, f64, f32, f16,
  number,
  obj,

  flat, u8_flat,

  by_typenames, obj_types,
  bind_encoder,
  encode, encode as default,
}
