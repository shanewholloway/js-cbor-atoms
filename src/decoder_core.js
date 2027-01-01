import {
  DV, _type_error, _utf8dec, _cbor_err, _skip, I, _asgn, as_bytes, as_obj, CBORMap, Tag, Simple,
} from './codec_common.js'

// Reading atoms: the reverse of those in encoder_core.js, for data whose shape you
// know. Each reads one thing and moves the cursor past it: `r_int` reads what `w_int`
// writes, and `rh_arr` the header that `wh_arr` writes. A bundle has only the readers you
// name; `r_any_std` is the one for parts of unknown shape, or `r_any` of decoder.js.
//
//     let c = cbor_cursor(Uint8Array.of(0x82, 1, 0x61, 0x61))
//     rh_arr(c, 2); r_int(c); r_text(c); r_end(c)    // 2, 1, 'a'
//
// `r_bytes` and `r_raw` do not copy: they return views (`subarray`) of the input. Do
// NOT change the input's bytes, or reuse its buffer, while those are in use. `slice()`
// one to keep it apart, or to not keep the whole input in memory.
//
// All of them throw SyntaxError for malformed or truncated input, and for
// indefinite lengths, which only the `r_any` readers, `r_next` and `scan` support, and for strings `r_ind_bytes` and `r_ind_text`. And TypeError for an item of another kind.
//
// After a SyntaxError, `c.i > c.u8.length` tells truncated input from malformed. The
// difference is how many more bytes are needed, at least: a header may turn out to need
// a body too. To try again with more input, start over from the first byte of the item.
// Otherwise, the position of the cursor after an error is unspecified.
//
// A SyntaxError also has where: `i0`, the start of the item that failed, and `i1`, the
// cursor after it, or `i0` again for an item that may not be a chunk of the string
// around it. `cbor_explain` adds why.

/**
 * @typedef {{u8: Uint8Array, i: number, i0?: number, i_tag?: number, err: (c: CBOR_Cursor) => any, dv?: DataView, dv_u8?: Uint8Array, cache?: CBOR_KeyCache | null}} CBOR_Cursor
 *   The input, and the index of the next item in it. Readers set `i0` to the start of the
 *   item they are reading, for errors, and call `err` for malformed or truncated input.
 *   `r_next` sets `i_tag` to where the content of a tag starts, to know a map that is there, until
 *   the tag is complete. After giving up on a tag, or an error, make a new cursor for other bytes.
 *   `dv` is a view of `dv_u8`, for floats; it is made again when that is no longer `u8`.
 *   `cache` has strings to use again for the keys of objects, or is null for none.
 *   Make one with `cbor_cursor`.
 */

/**
 * @typedef {string[]} CBOR_KeyCache
 *   Keys that were read, at most 256, for a reader to use again where the same bytes follow: `[]` to
 *   start with. Only those of 1 to 31 bytes, with a character for each, of a map that is read by
 *   `as_obj_or_map`; a new one takes the place of another.
 */

/**
 * @template T
 * @typedef {(c: CBOR_Cursor) => T} CBOR_Reader
 *   Reads exactly one item, and moves the cursor past it.
 */

/**
 * Cursor at index `i` of `u8`. `err` replaces what throws for malformed or truncated input:
 * it is given the cursor, with `i0` at the item and `i` where reading stopped. All readers
 * expect it to throw, but for `r_head` it may return, with 0 or another number up to 23.
 * `cache` is for the keys of objects: by default one that all share, `[]` for its own, null for none.
 * @type {(u8: Uint8Array, i?: number, err?: (c: CBOR_Cursor) => any, cache?: CBOR_KeyCache | null) => CBOR_Cursor}
 */
const cbor_cursor = (u8, i=0, err=_cbor_err, cache=_keys) => ({u8, i, err, dv: undefined, dv_u8: undefined, cache})

/** @type {CBOR_KeyCache} */
const _keys = []

/**
 * A DataView from the start of the input, made once for all that need one: check the end before.
 * @type {(c: CBOR_Cursor) => DataView}
 */
const _view = c => {
  let {u8} = c
  if (c.dv_u8 !== u8) { // first use, or a stream replaced `u8`
    c.dv_u8 = u8
    c.dv = new DV(u8.buffer, u8.byteOffset) // no length, so that it grows as `u8` may, in a resizable buffer
  }
  return /** @type {DataView} */ (c.dv)
}

/**
 * Checks that nothing follows.
 * @type {(c: CBOR_Cursor) => void}
 * @throws {RangeError} when bytes are left, as `decode`
 */
const r_end = c => { if (c.i !== c.u8.length) throw new RangeError() }

/**
 * Major type of the next item, 0..7, without moving: for choosing a reader.
 * Undefined input, at the end, gives 0.
 * @type {(c: CBOR_Cursor) => number}
 */
const r_peek = c => c.u8[c.i] >> 5


//////////////////////////////////////////////////////
// Whole documents

/**
 * @typedef {CBOR_AnyResults & {cache?: CBOR_KeyCache | null}} CBOR_DecodeOptions
 *   What to build, as for `with` of a `CBOR_AnyReader`, and the `cache` of the cursor: null for none,
 *   or `[]` for one of its own. By default, all calls share one, so it keeps up to 256 short keys of
 *   the documents that were read.
 */

/**
 * Decode `u8` as exactly one document, with the reader `r_fn`. Byte strings are views of
 * `u8`, not copies, unless joined from chunks: do not change its bytes while the result is
 * in use.
 *
 *     decode_with(r_any_std, u8)                 // any item
 *     decode_with(c => r_array(c, r_int), u8)    // only an array of integers
 *     decode_with(r_any_std, u8, {bytes: as_blob})  // the same as r_any_std.with({bytes: as_blob})
 *
 * With `kw`, a reader is made for each call: to use it often, make it once, by `with`.
 *
 * @template T
 * @param {CBOR_Reader<T>} r_fn must read exactly one item
 * @param {Uint8Array} u8
 * @param {CBOR_DecodeOptions} [kw] what to build instead, and the `cache`, only for an `r_fn` that has `with`
 * @returns {T}
 * @throws {SyntaxError} for malformed, truncated or empty input, and indefinite lengths
 *   that `r_fn` does not support
 * @throws {RangeError} when bytes follow the document
 * @throws {TypeError} when `r_fn` does, for an item of another kind; or has no `with`, for `kw`
 */
function decode_with(r_fn, u8, kw) {
  if (kw) r_fn = /** @type {any} */ (r_fn).with(kw)
  let c = cbor_cursor(u8, 0, undefined, kw?.cache)
  let v = r_fn(c)
  r_end(c)
  return v
}

/**
 * Iterate over the documents in `u8`, yielding the value of each, as read by `r_fn`.
 * Empty input yields nothing. Lazy: errors are thrown only after every earlier document
 * was yielded. For the position of each document, use a cursor instead.
 * @template T
 * @param {CBOR_Reader<T>} r_fn must read exactly one item
 * @param {Uint8Array} u8
 * @param {CBOR_DecodeOptions} [kw] as for `decode_with`
 * @returns {Generator<T, void, unknown>}
 * @throws {SyntaxError} for malformed or truncated input, and indefinite lengths that
 *   `r_fn` does not support
 * @throws {TypeError} when `r_fn` does, for an item of another kind; or has no `with`, for `kw`
 */
function * iter_decode_with(r_fn, u8, kw) {
  if (kw) r_fn = /** @type {any} */ (r_fn).with(kw)
  for (let c=cbor_cursor(u8, 0, undefined, kw?.cache); c.i < u8.length;)
    yield r_fn(c)
}


//////////////////////////////////////////////////////
// Headers

/**
 * Any header, as its major type, 0..7, and argument. Arguments above 2**53 - 1 are
 * rounded; for a float, the argument is its bits. When the `err` of the cursor returns, its
 * result is the argument.
 * @type {(c: CBOR_Cursor) => [m: number, n: number]}
 */
const r_head = c => [r_peek(c), _head(c)]

/**
 * The argument of any header, as by `r_head`, without an array for it. `r_peek` before this gives
 * the major type.
 * @type {(c: CBOR_Cursor) => number}
 */
function _head(c) {
  let b = c.u8[c.i0 = c.i++], n = b & 31
  if (null == b || n > 27) n = c.err(c) // truncated; or reserved, indefinite or break
  if (n > 23) {
    let w = 1 << n-24
    for (n = 0; w--;) n = n*256 + c.u8[c.i++]
    if (n !== n || 0xf8 === b && n < 32) n = c.err(c) // truncated: undefined made it NaN; or invalid simple
  }
  return n
}

/**
 * Argument of a header that must have major type `m`, and argument `want` if given.
 * @type {(c: CBOR_Cursor, m: number, want?: number) => number}
 */
const _arg = (c, m, want) => {
  let k = r_peek(c), n = _head(c)
  return k !== m || n !== (want ?? n) ? _type_error() : n
}

/**
 * Array header: the count of items, which must be `n` if given. Read that many next.
 * @type {(c: CBOR_Cursor, n?: number) => number}
 */
const rh_arr = (c, n) => _arg(c, 4, n)

/**
 * Map header: the count of pairs, which must be `n` if given. Read that many keys
 * and values next, alternating.
 * @type {(c: CBOR_Cursor, n?: number) => number}
 */
const rh_map = (c, n) => _arg(c, 5, n)

/**
 * Tag header: the tag number, which must be `n` if given. Read its content next.
 * @type {(c: CBOR_Cursor, n?: number) => number}
 */
const r_tag = (c, n) => _arg(c, 6, n)


//////////////////////////////////////////////////////
// Single items

/**
 * Integer, as a number.
 * @type {CBOR_Reader<number>}
 * @throws {TypeError} also beyond the safe integers
 */
const r_int = c => {
  let m = r_peek(c), n = _head(c)
  if (m) n = -1-n
  return m > 1 || !Number.isSafeInteger(n) ? _type_error() : n
}

/**
 * The bytes of a string that must have major type `m`, as a view of the input.
 * @type {(c: CBOR_Cursor, m: number) => Uint8Array}
 */
const _str = (c, m) => c.u8.subarray(_skip(c, _arg(c, m)), c.i)

/**
 * Byte string, as a Uint8Array view of the input: do not change either.
 * @type {CBOR_Reader<Uint8Array>}
 */
const r_bytes = c => _str(c, 2)

/**
 * The `n` bytes at `i` as text. By the built-in TextDecoder on purpose, never by a loop over the bytes,
 * although one is faster for short text: see the house rules in AGENTS.md. Only a single ASCII
 * character is made without it.
 * @type {(u8: Uint8Array, i: number, n: number) => string}
 */
const _utf8 = (u8, i, n) =>
  1 === n && u8[i] < 128 ? String.fromCharCode(u8[i]) : _utf8dec.decode(u8.subarray(i, i+n))

/**
 * Text string. Invalid UTF-8 is replaced with U+FFFD.
 * @type {CBOR_Reader<string>}
 */
const r_text = c => {
  let n = _arg(c, 3)
  return _utf8(c.u8, _skip(c, n), n)
}

/**
 * Whether another part follows in an item of indefinite length, of major type `m`; if
 * not, moves past the break. The next part of a string must be a chunk: a string of the
 * same major type and definite length, which only its header can tell.
 * @type {(c: CBOR_Cursor, m: number) => boolean}
 */
const _more = (c, m) => {
  let b = c.u8[c.i], more = 0xff !== b
  // at the end of the input, b is undefined and passes, for the next read to find truncated
  if (more && m < 4 && (b < m<<5 || b >= (m<<5 | 31))) {
    c.i0 = c.i // where the cursor stays: `cbor_explain` knows a bad chunk by that
    c.err(c)
  }
  if (!more) c.i++
  return more
}

/**
 * @template T
 * @param {CBOR_Cursor} c
 * @param {number} m major type
 * @param {CBOR_Reader<T>} fn reads one chunk
 * @returns {Generator<T, void, unknown>}
 */
function * _chunks(c, m, fn) {
  if (c.u8[c.i] !== (m<<5 | 31)) yield fn(c) // definite: the only chunk
  else for (c.i++; _more(c, m);) yield fn(c)
}

/**
 * The chunks of a byte string of indefinite length, each a view of the input, as from
 * `r_bytes`; or a string of definite length, as its only chunk.
 *
 *     new Blob([...r_ind_bytes(c)])
 *     as_bytes([...r_ind_bytes(c)])
 *
 * A generator, not a `CBOR_Reader`: the cursor moves only as chunks are taken, so take
 * them all before reading on. Errors too are only thrown on the way.
 * @type {(c: CBOR_Cursor) => Generator<Uint8Array, void, unknown>}
 */
const r_ind_bytes = c => _chunks(c, 2, r_bytes)

/**
 * The chunks of a text string, as `r_ind_bytes`. Each must be valid UTF-8 on its own: a
 * character split between two is replaced with U+FFFD, as other invalid UTF-8.
 *
 *     [...r_ind_text(c)].join('')
 *
 * @type {(c: CBOR_Cursor) => Generator<string, void, unknown>}
 */
const r_ind_text = c => _chunks(c, 3, r_text)

/** @type {CBOR_Reader<boolean>} */
const r_bool = c => {
  c.i0 = c.i
  let b = c.u8[_skip(c, 1)]
  return 0xf5 === b || (0xf4 !== b ? _type_error() : false)
}

/**
 * Float of any width.
 * @type {CBOR_Reader<number>}
 */
const r_float = c => {
  c.i0 = c.i
  let b = c.u8[_skip(c, 1)], w = b - 0xf9 // 0, 1, 2: f16, f32, f64
  if (!(w >= 0 && w < 3)) _type_error()
  let dv = _view(c), i = _skip(c, 2 << w)
  return w > 1 ? dv.getFloat64(i) : w ? dv.getFloat32(i) : dv.getFloat16(i)
}


//////////////////////////////////////////////////////
// Containers

/**
 * Array, with `fn` reading each item.
 *
 *     r_array(c, r_int)                     // [1, 2, 3]
 *     r_array(c, c => r_array(c, r_int))    // [[1], [2, 3]]
 *
 * @template T
 * @param {CBOR_Cursor} c
 * @param {CBOR_Reader<T>} fn must read exactly one item
 * @returns {T[]}
 */
function r_array(c, fn) {
  let z = [], n = rh_arr(c)
  while (n--) z.push(fn(c))
  return z
}

/**
 * Map, as `r_map`, but as an array of `[key, value]` pairs: keeps duplicate keys, and
 * can be given to `w_map` to write it back.
 *
 *     r_pairs(c, r_text, r_int)             // [['a', 1]]
 *
 * @template K, V
 * @param {CBOR_Cursor} c
 * @param {CBOR_Reader<K>} kfn must read exactly one item
 * @param {(c: CBOR_Cursor, k: K) => V} [vfn] must read exactly one item; by default `kfn`
 * @returns {[K, V][]}
 */
function r_pairs(c, kfn, vfn=/** @type {any} */ (kfn)) {
  let /** @type {[K, V][]} */ z = [], n = rh_map(c), k
  while (n--) z.push([k = kfn(c), vfn(c, k)])
  return z
}

/**
 * Map, with `kfn` reading each key, and `vfn` each value. Without `vfn`, `kfn` reads
 * both. `vfn` is also given the key, to choose by. The last of any duplicate keys wins, and
 * `dups` then has all pairs; see `CBORMap`.
 *
 *     r_map(c, r_int)                       // Map {1 => 2}
 *     r_map(c, r_text, r_int)               // Map {'a' => 1}
 *     r_map(c, r_int, (c, k) => 1===k ? r_int(c) : r_skip(c))
 *
 * @template K, V
 * @param {CBOR_Cursor} c
 * @param {CBOR_Reader<K>} kfn must read exactly one item
 * @param {(c: CBOR_Cursor, k: K) => V} [vfn] must read exactly one item; by default `kfn`
 * @returns {CBORMap<K, V>}
 */
const r_map = (c, kfn, vfn=/** @type {any} */ (kfn)) => new CBORMap(r_pairs(c, kfn, vfn))


//////////////////////////////////////////////////////
// Any item

/**
 * Moves past one item of any kind, with all it contains, however deeply nested.
 * @param {CBOR_Cursor} c
 * @returns {void}
 */
function r_skip(c) {
  for (let left = 1; left--;) {
    let m = r_peek(c), n = _head(c)
    if (2 === m || 3 === m) _skip(c, n)
    left += 4 === m ? n : 5 === m ? 2*n : 6 === m ? 1 : 0
  }
}

/**
 * The bytes of one item of any kind, as a Uint8Array view of the input: for `decode`,
 * or for writing back unchanged. Do not change either.
 * @type {CBOR_Reader<Uint8Array>}
 */
const r_raw = c => {
  let i = c.i
  r_skip(c)
  return c.u8.subarray(i, c.i)
}

/**
 * @typedef {(err: any, tag: Tag) => any} CBOR_TagError
 *   What to give in place of a tag whose content is bad: called with what its decoder threw, and
 *   the `Tag`. As for `tag`, that must not be a function. Or it throws, to refuse the document.
 */
/**
 * @typedef {{
 *   tag?: (z: Tag, tag_error?: CBOR_TagError | null, nested?: boolean) => any,
 *   tag_error?: CBOR_TagError | null,
 *   map?: ((z: [any, any][]) => any) | null,
 *   text?: ((z: string[]) => any) | null,
 *   bytes?: ((z: Uint8Array[]) => any) | null,
 *   open?: (z: any[], i1: number, m: number, arg: number | bigint | undefined) => void,
 * }} CBOR_AnyResults
 *   What a `CBOR_AnyReader`, `r_next` and `scan` build from a `Tag`, with its content, from the pairs
 *   of a map, and from the chunks of a string. The result is used whatever it is, null and undefined included, but must
 *   not be a function, which is not checked: it would be taken for an item that is still open.
 *   Other items are always read as the same values: an array as an array, and an unassigned simple
 *   value as a `Simple`.
 *
 *   `map` is given the `[key, value]` pairs of a map, in order, also those with a repeated key. When it
 *   is null or missing, a map is a `CBORMap`, as by `as_map`. So is one that is itself the content of a
 *   tag, whatever `map` is: `tag` is given that, with the order of its keys and its `dups`.
 *
 *   `text` and `bytes` are given the chunks of a string of indefinite length. When one is
 *   null or missing, such a string is a SyntaxError. They are not used for strings of
 *   definite length, which are always a string or Uint8Array.
 *
 *   `tag_error` is only passed on, as the second argument of `tag`: that of `by_tag` calls it for
 *   bad content, but one of your own has to do so itself. `nested`, the third argument, is whether
 *   the content is directly a tag, whatever that was converted to: `by_tag` then leaves the `Tag`.
 *
 *   `open` builds nothing: it is called after the header of each of these, and of each array and
 *   map, which ends at `i1`, with the array that the content will be added to, still empty; for a
 *   map, that is of `[key, value]` pairs. `m` is the major type: 2 for bytes, 3 for text, 4 for an
 *   array, 5 for a map, 6 for a tag. `arg` is the argument of the header: the tag number, or the
 *   count of items or pairs; undefined for an indefinite length.
 */
/**
 * @typedef {Required<Pick<CBOR_AnyResults, 'tag'>> & CBOR_AnyResults} CBOR_AllResults
 *   The `res` of `r_next`: as `CBOR_AnyResults`, but `tag` is required.
 */


/**
 * Map from pairs, as readers give for a map: with an `as_obj()`, and `dups` when a key is
 * repeated; see `CBORMap`.
 * @type {(z: [any, any][]) => CBORMap<any, any>}
 */
const as_map = z => new CBORMap(z)

/**
 * Object or Map from pairs, for `map` of a `res`: an object when all of its keys are text, also for none;
 * else, or when a key is repeated or is `__proto__`, a `CBORMap`, as `as_map`. As a property, `__proto__`
 * could set the prototype in code that copies the object by assignment.
 *
 * For a small bundle: `as_obj_or_map` gives the same, faster. This gives the results of `decode`, but
 * uses no `cache`:
 *
 *     r_any_std.with({tag: by_tag_common, map: as_obj_or_map_lean})
 *
 * As with `JSON.parse`, integer-like keys move to the front.
 * @type {(z: [any, any][]) => {[k: string]: any} | CBORMap<any, any>}
 */
const as_obj_or_map_lean = z => {
  if (z.every(([k]) => 'string' === typeof k && '__proto__' !== k)) {
    let o = as_obj(z) // not by assignment, which depends on Object.prototype: it may be frozen, or have setters
    if (Object.keys(o).length === z.length) return o // else a key is repeated
  }
  return as_map(z)
}

/**
 * What `r_any` and `decode` give for a map, for `map` of a `res`: the same as `as_obj_or_map_lean`. But a
 * reader with this builds the object directly, without the list of pairs, and uses keys again from the
 * `cache` of the cursor. Data with many small objects is read about 1.2 to 2 times as fast, for more code.
 *
 *     r_any_std.with({map: as_obj_or_map})
 *
 * @type {(z: [any, any][]) => {[k: string]: any} | CBORMap<any, any>}
 */
const as_obj_or_map = /* @__PURE__ */ _asgn(
  (/** @type {[any, any][]} */ z) => as_obj_or_map_lean(z), // a function of its own, as it gets properties
  {_key, _put}) // for `rdr_with`; here, so that only a bundle with this has them

/**
 * Text that is a key, the same as by `r_text`, from the `cache` of the cursor when it is there.
 * @type {CBOR_Reader<string>}
 */
function _key(c) {
  let n = _arg(c, 3), i = _skip(c, n), {u8, cache} = c
  if (!cache || !n || n > 31) return _utf8(u8, i, n)

  let slot = (n << 5 ^ u8[i] ^ u8[i+n-1] << 2) & 255, s = cache[slot], k = 0
  if (s?.length === n) {
    while (k < n && s.charCodeAt(k) === u8[i+k]) k++
    if (k === n) return s
  }
  s = _utf8(u8, i, n)
  if (s.length === n) cache[slot] = s // each byte is ASCII, or invalid and now U+FFFD, which equals no byte
  return s
}

/**
 * Takes the next key or value of a map, for the object that `as_obj_or_map` gives for its pairs. Assigns
 * it while that does the same; from the first key for which it may not, collects pairs.
 * @type {(f: CBOR_Frame, v: any) => void}
 */
function _put(f, v) {
  if (f.at_key = !f.at_key) { // v is the value of f.k
    let {k, z} = f
    if (f.pairs) f.pairs.push([k, v])
    else if ('string' === typeof k && !(k in z) && '__proto__' !== k // may not be in z, when Object.prototype has none
        && !(k >= '0' && k < ':')) // starts with a digit: if like an integer, it would lose its place in the pairs
      z[k] = v
    else (f.pairs = Object.entries(z)).push([k, v]) // once for each map, so this stays linear
    if (!--f.n && f.pairs) f.z = as_obj_or_map_lean(f.pairs)
  }
  else f.k = v
}

/**
 * String from the chunks of a text string, for `text` of a `res`.
 *
 *     as_text([...r_ind_text(c)])
 *
 * @type {(z: string[]) => string}
 */
const as_text = z => z.join('')

/**
 * Blob from the chunks of a byte string, for `bytes` of a `res`; `as_bytes` makes a
 * Uint8Array. Copies the bytes.
 *
 *     r_any_std.with({bytes: as_blob})
 *     as_blob([...r_ind_bytes(c)])
 *
 * @type {(z: Uint8Array[]) => Blob}
 */
const as_blob = z => new Blob(/** @type {any} */ (z))

/**
 * Reads one header, with the body of a string: a single item, or the start of a tag,
 * array, map or string of indefinite length. The step that a `CBOR_AnyReader` and `scan` repeat,
 * for loops of your own.
 *
 *     let fn = r_any_std.step(c)    // at 81 05: a closure, as the array is open
 *     fn(r_any_std.step(c))         // [5]
 *
 * `step` of a `CBOR_AnyReader` is this, with its `res`.
 *
 * What is inside may be read by any other reader too. If the input may end after the header of a tag,
 * with more to come, wait for the next byte first: `tag` is told whether that starts another tag.
 *
 * @param {CBOR_Cursor} c
 * @param {CBOR_AllResults} res what to build, with no defaults
 * @returns {any} the value when complete; else a closure to call with the next value
 *   inside it, or chunk of a string, which returns the same
 * @throws {SyntaxError} for malformed or truncated input, as a `CBOR_Error`
 */
function r_next(c, res) {
  const i = c.i, b = c.u8[i], m = b >> 5
  if (2 === m && 0x5f !== b) return r_bytes(c)
  if (3 === m && 0x7f !== b) return r_text(c)
  if (b > 0xf8 && b < 0xfc) return r_float(c) // f9, fa, fb

  let /** @type {any} */ n // argument; undefined for an indefinite length
  // indefinite array or map, or string that `res` can build
  if (0x9f === b || 0xbf === b || 0x5f === b && res.bytes || 0x7f === b && res.text) c.i++
  else {
    n = _head(c) // throws for any other indefinite length
    if (n > Number.MAX_SAFE_INTEGER) {
      n = _view(c).getBigUint64(c.i-8) // was rounded
      if (m < 2) return m ? ~n : n // bigint and negative bigint
    }
  }

  if (m < 2) return m ? -1-n : n
  if (7 === m) return n > 19 && n < 24
    ? [false, true, null][n-20] // 23, undefined, is past the end
    : new Simple(n)

  const arg=n
  let /** @type {any} */ z = m<6 ? []
    : (n=1,[]) // tag is a 1-item container; reset n=1
  let nested = 6 === c.u8[c.i] >> 5 // whether another tag follows, which for a tag is its content
  const in_tag = i === c.i_tag // whether this item is the content of a tag
  if (m>5) c.i_tag = c.i // kept until the tag is complete, so that truncated content can be read again
  res.open?.(z,c.i,m,arg)

  let /** @type {(e: any) => any} */ f = // takes the next item, or key
    // CBOR Map
    5 === m ? k => /** @param {any} v */ v => (z.push([k, v]), next())
    // CBOR Array, the content of a tag, or the chunks of a string
    : (v) => (z.push(v), next()) // terser cannot parse this without the parentheses

  // whether another item or pair follows: if definite, consume one from the count;
  // else look for the break, and move past it when found
  let next = () =>
    (null == arg ? _more(c, m) : n-- > 0)
      ? f // if more, read next
    : m>5 ? (c.i_tag = -1, res.tag(new Tag(arg,z[0]), res.tag_error, nested)) // also reset after content that is no map
    : m>4 ? (!in_tag && res.map || as_map)(z)
    : m>3 ? z
    : m>2 ? res.text?.(z) // text and bytes were checked at the header
    : res.bytes?.(z)
  return next()
}


/**
 * @typedef {CBOR_Reader<any> & {
 *   with: (kw?: CBOR_AnyResults | null) => CBOR_AnyReader,
 *   step: (c: CBOR_Cursor) => any,
 * }} CBOR_AnyReader
 *   Reads any one item, with all it contains, building what the `res` it was made with says.
 *   `r_any_std`, `r_any` of decoder.js, or made by `rdr_with`.
 *
 *   `with(kw)` makes another, with the functions of `kw`, and those of this one for the
 *   rest. Make it once, not for each item:
 *
 *       const r_mine = r_any_std.with({tag: z => 1 === z.tag ? new Date(z.body * 1000) : z})
 *       r_map(c, r_text, r_mine)
 *
 *   Without `kw`, or for null, it is this one.
 *
 *   `step(c)` is `r_next` with its `res`, for loops of your own.
 */

/**
 * @typedef {{up: CBOR_Frame | null, fn: ((v: any) => any) | null, n: number, z: any, at_key: boolean | null, k: any, pairs: [any, any][] | null}} CBOR_Frame
 *   An open item, in the one `up`. Either `fn` takes what is inside, as `r_next` gives it; or `z` is an
 *   array or object that is built directly, with `n` items or pairs to come. For an object, `at_key` is
 *   whether a key is next, else `k` is the last, and null for others; and `pairs` has them all when `z` can't.
 */
/** @type {(up: CBOR_Frame | null, fn: ((v: any) => any) | null, n: number, z: any, at_key: boolean | null) => CBOR_Frame} */
const _frame = (up, fn, n, z, at_key) => ({up, fn, n, z, at_key, k: undefined, pairs: null})

/**
 * Makes a reader of any one item, that builds what `res` says. `r_any_std.with` is the same,
 * for a `res` with only what differs.
 *
 * Integers are read as a bigint when the encoded argument is above 2**53 - 1. Arrays and
 * maps may have indefinite length, and strings if there is a `text` or `bytes` for them.
 *
 * Nesting is not limited, and does not use the call stack: the reader is a loop with its own
 * stack of open items. Code that then walks the result by recursion may still overflow it,
 * as `JSON.stringify` does.
 * @param {CBOR_AllResults} res complete, as for `r_next`
 * @returns {CBOR_AnyReader}
 */
function rdr_with(res) {
  one.with = (/** @type {CBOR_AnyResults | null | undefined} */ kw) =>
    null==kw ? one : rdr_with({...res, ...kw})
  one.step = (/** @type {CBOR_Cursor} */ c) => r_next(c, res)
  return one

  /** @param {CBOR_Cursor} c */
  function one(c) {
    let /** @type {CBOR_Frame | null} */ f = null // innermost open item
    let {open} = res, {_key, _put} = /** @type {any} */ (res.map ?? I) // only as_obj_or_map has these
    for (;;) {
      let b = c.u8[c.i], m = b >> 5, v
      // definite arrays and maps directly, but for a map that is the content of a tag; else by r_next
      if (!open && (4 === m && 0x9f !== b || 5 === m && 0xbf !== b && _put && c.i !== c.i_tag)) {
        let n = _head(c)
        v = m<5 ? [] : {}
        if (n) { f = _frame(f, null, n, v, m>4 || null); continue }
      }
      else {
        v = f?.at_key && 3 === m && 0x7f !== b ? _key(c) : r_next(c, res)
        if ('function' === typeof v) { f = _frame(f, v, 0, null, null); continue }
      }

      for (; f; f = f.up) { // complete: give it to the item around it
        if (f.fn) {
          v = f.fn(v)
          if ('function' === typeof v) { f.fn = v; break }
        }
        else {
          if (null == f.at_key) { f.z.push(v); f.n-- }
          else _put(f, v)
          if (f.n) break
          v = f.z
        }
      }
      if (!f) return v
    }
  }
}

/**
 * Any one item, with maps as a `CBORMap`, a Map with an `as_obj()`, tags as a `Tag`, not converted,
 * and unassigned simple values as a `Simple`. The chunks of a string of indefinite length
 * are joined. The last of any duplicate keys wins, and the `dups` of the map then has all pairs.
 *
 *     r_map(c, r_text, r_any_std)
 *     r_any_std.with({map: as_obj_or_map})    // maps as `r_any` gives them, but tags as a `Tag`
 *     r_any_std.with({bytes: as_blob})
 *     r_any_std.with({text: null, bytes: null})    // refuses strings of indefinite length
 *     r_any_std.with({text: z => z, bytes: z => z})    // keeps their chunks, as an array
 */
const r_any_std = /* @__PURE__ */ rdr_with({tag: I, text: as_text, bytes: as_bytes})


//////////////////////////////////////////////////////
// Scanning

/**
 * @typedef {{maj: string, i0: number, i1: number, v?: any, z?: any[], n?: number | bigint}} CBOR_ScanEvent
 *   One step of a scan. For an item that is complete: its kind, `maj`, one of 'uint',
 *   'nint', 'bytes', 'text', 'array', 'map', 'tag', 'simple', 'literal' and 'float'; its
 *   value `v` as the reader builds it; and its bytes, from `i0` up to `i1`. For the
 *   start of a tag, array, map or string of indefinite length: its kind with '0' appended,
 *   the bytes of its header; `z`, the array that its content will be added to, and its `v` built
 *   from, still empty; and `n`, the tag number, or the count of items or pairs, undefined for an
 *   indefinite length. For a map, `z` is of `[key, value]` pairs; for a string, of its chunks, each
 *   also an event of its own.
 */
// The kinds of items: by major type, 0..7, then 8 for false, true, null and undefined, and 9
// for floats; so 7 is only for unassigned simple values
const _by_major = ['uint','nint','bytes','text','array','map','tag','simple','literal','float']

/**
 * Iterate over the parts of the one item at `i`, in order: each tag, array, map and string
 * of indefinite length as it starts, and every item or chunk as it completes, so after
 * those inside it. Lazy: errors are thrown, as by `r_any_std`, only after the events before
 * them. Ignores what follows the item; the last event has its end, as `i1`.
 *
 *     for (let e of scan(r_any_std, Uint8Array.of(0x82, 1, 0x61, 0x61))) ...
 *     // {maj: 'array0', i0: 0, i1: 1, z: [], n: 2}
 *     // {maj: 'uint', i0: 1, i1: 2, v: 1}
 *     // {maj: 'text', i0: 2, i1: 4, v: 'a'}
 *     // {maj: 'array', i0: 0, i1: 4, v: [1, 'a']}
 *
 * @param {CBOR_AnyReader} r_scan the reader that builds the values, but for its `open`, which
 *   `scan` replaces. Required, so that a bundle has only the one you choose
 * @param {Uint8Array} u8
 * @param {number} [i] where the item starts
 * @returns {Generator<CBOR_ScanEvent, any, unknown>} returns the value of the item, the
 *   same as the last `v`
 */
function * scan(r_scan, u8, i=0) {
  let /** @type {{i1: number, z: any[], n?: number | bigint} | null | undefined} */ _opener
  let {step} = r_scan.with({open(z,i1,_m,n) { _opener = {i1,z,n} }})

  let c = cbor_cursor(u8, i) // self-contained cursor for independent iteration
  let /** @type {[fn: (v: any) => any, maj: string, i0: number][]} */ stack = []
  for (;;) {
    let i0 = c.i, b = u8[i0]
    let v, maj = _by_major[b < 0xf4 || 0xf8 === b ? b >> 5 : b < 0xf8 ? 8 : 9]
    try { v = step(c) }
    finally { // even if it threw: a string starts before its first chunk is found bad
      if (_opener) {
        yield {maj: maj+'0', i0, ..._opener}
        _opener = null // reset
      }
    }

    while ('function' !== typeof v) { // complete: give it to the item around it
      yield {maj, i0, i1: c.i, v}
      let top = stack.pop(), fn
      if (!top) return v
      ;[fn, maj, i0] = top
      v = fn(v)
    }
    stack.push([v, maj, i0]) // open: waits for the next value
  }
}


//////////////////////////////////////////////////////
// Errors

/**
 * @typedef {SyntaxError & {i0: number, i1: number, why?: string}} CBOR_Error
 *   Malformed or truncated input, as thrown by every reader. `i0` is where the item that
 *   failed starts, and `i1` where reading it stopped: past the end of truncated input, by
 *   the bytes needed at least; or at `i0`, for an item that may not be a chunk of the
 *   string around it. `cbor_explain` adds `why`.
 */

/**
 * Adds `why` to a SyntaxError from any reader: what is wrong with the item at `err.i0`,
 * as text for people. Separate, so that only a bundle that uses it has the texts. Any
 * other error is returned unchanged, also the TypeError for an item of another kind.
 *
 *     try { decode(u8) }
 *     catch (err) { throw cbor_explain(err, u8) }
 *     // SyntaxError: cbor {i0: 1, i1: 3, why: 'truncated: at least 1 more byte needed'}
 *
 * @template E
 * @param {E} err
 * @param {Uint8Array} u8 the input that was read, which the error does not keep
 * @returns {E} `err` itself, to throw again
 */
function cbor_explain(err, u8) {
  let e = /** @type {any} */ (err), i0 = e?.i0
  if (null == i0) return err

  let b = u8[i0], info = b & 31, missing = e.i1 - u8.length
  e.why =
    missing > 0 ? `truncated: at least ${missing} more byte${missing > 1 ? 's' : ''} needed`
    : e.i1 === i0 ? 'chunk that is not a definite-length string of the same kind'
    : 0xff === b ? 'break where an item should start'
    : 0xf8 === b ? 'simple value below 32 in two bytes'
    : 31 === info ? b > 0x5e && b < 0xc0
      ? 'indefinite length, where only a definite one is supported'
      : 'indefinite length on a kind that has none'
    : `reserved additional information ${info}`
  return err
}

export {
  cbor_cursor, r_end, r_peek,
  decode_with,
  iter_decode_with,

  r_head, rh_arr, rh_map,
  r_tag,
  r_int, r_bool, r_float,
  r_bytes, r_text, r_ind_bytes, r_ind_text,
  r_array, r_map, r_pairs,
  r_skip, r_raw,
  r_next,

  CBORMap, Tag, Simple,

  as_map, as_obj, as_obj_or_map, as_obj_or_map_lean, as_text, as_bytes, as_blob,
  rdr_with, r_any_std,

  scan,
  cbor_explain,
}
