import { _dv, _type_error, _cbor_err, _utf8dec, I } from './codec_common.js'

// Reading atoms: the reverse of the atoms in encoder_core.js, for data whose shape you
// know. Each reads one thing and moves the cursor past it: `r_int` reads what `int`
// writes, and `rh_arr` the header that `h_arr` writes. A bundle has only the readers you
// name; `r_any` is the one for parts of unknown shape.
//
//     let c = cbor_cursor(u8_flat(h_arr2, int(1), tstr('a')))
//     rh_arr(c, 2); r_int(c); r_tstr(c); r_end(c)    // 2, 1, 'a'
//
// `r_bstr` and `r_raw` do not copy: they return views (`subarray`) of the input. Do
// NOT change the input's bytes, or reuse its buffer, while those are in use. `slice()`
// one to keep it apart, or to not keep the whole input in memory.
//
// All of them throw SyntaxError for malformed or truncated input, and for
// indefinite lengths, which only `r_any` and others from `bind_any`, `any1` and `scan`
// support; and TypeError for an item of another kind.
//
// After a SyntaxError, `c.i > c.u8.length` tells truncated input from malformed. The
// difference is how many more bytes are needed, at least: a header may turn out to need
// a body too. To try again with more input, start over from the first byte of the item.
// Otherwise, the position of the cursor after an error is unspecified.

/**
 * @typedef {{u8: Uint8Array, i: number}} CBOR_Cursor
 *   The input, and the index of the next item in it.
 */
/**
 * @template T
 * @typedef {(c: CBOR_Cursor) => T} CBOR_Reader
 *   Reads exactly one item, and moves the cursor past it.
 */

/** @type {(u8: Uint8Array, i?: number) => CBOR_Cursor} */
const cbor_cursor = (u8, i=0) => ({u8, i})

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
// Headers

/**
 * Any header, as its major type, 0..7, and argument. Arguments above 2**53 - 1 are
 * rounded; for a float, the argument is its bits.
 * @param {CBOR_Cursor} c
 * @returns {[m: number, n: number]}
 */
function r_head(c) {
  let b = c.u8[c.i++], n = b & 31
  if (undefined === b || n > 27) _cbor_err() // truncated; or reserved, indefinite or break
  if (n > 23) {
    let w = 1 << n-24
    for (n = 0; w--;) n = n*256 + c.u8[c.i++]
    if (n !== n || 0xf8 === b && n < 32) _cbor_err() // truncated: undefined made it NaN; or invalid simple
  }
  return [b >> 5, n]
}

/**
 * Argument of a header that must have major type `m`, and argument `want` if given.
 * @type {(c: CBOR_Cursor, m: number, want?: number) => number}
 */
const _arg = (c, m, want) => {
  let [k, n] = r_head(c)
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
  let [m, n] = r_head(c)
  if (m) n = -1-n
  return m > 1 || !Number.isSafeInteger(n) ? _type_error() : n
}

/**
 * Moves past `n` bytes, and returns the index they start at.
 * @type {(c: CBOR_Cursor, n: number) => number}
 */
const _skip = (c, n) => {
  let i = c.i
  if ((c.i += n) > c.u8.length) _cbor_err() // truncated
  return i
}

/**
 * Byte string, as a Uint8Array view of the input: do not change either.
 * @type {CBOR_Reader<Uint8Array>}
 */
const r_bstr = c => c.u8.subarray(_skip(c, _arg(c, 2)), c.i)

/**
 * Text string. Invalid UTF-8 is replaced with U+FFFD.
 * @type {CBOR_Reader<string>}
 */
const r_tstr = c => _utf8dec.decode(c.u8.subarray(_skip(c, _arg(c, 3)), c.i))

/** @type {CBOR_Reader<boolean>} */
const r_bool = c => {
  let b = c.u8[_skip(c, 1)]
  return 0xf5 === b || (0xf4 !== b ? _type_error() : false)
}

/**
 * Float of any width.
 * @type {CBOR_Reader<number>}
 */
const r_float = c => {
  let b = c.u8[_skip(c, 1)], w = b - 0xf9 // 0, 1, 2: f16, f32, f64
  if (!(w >= 0 && w < 3)) _type_error()
  let dv = _dv(c.u8), i = _skip(c, 2 << w)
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
 * Map, with `kfn` reading each key, and `vfn` each value. Without `vfn`, `kfn` reads
 * both. `vfn` is also given the key, to choose by. The last of any duplicate keys wins.
 *
 *     r_map(c, r_int)                       // Map {1 => 2}
 *     r_map(c, r_tstr, r_int)               // Map {'a' => 1}
 *     r_map(c, r_int, (c, k) => 1===k ? r_int(c) : r_skip(c))
 *
 * @template K, V
 * @param {CBOR_Cursor} c
 * @param {CBOR_Reader<K>} kfn must read exactly one item
 * @param {(c: CBOR_Cursor, k: K) => V} [vfn] must read exactly one item; by default `kfn`
 * @returns {Map<K, V>}
 */
function r_map(c, kfn, vfn=/** @type {any} */ (kfn)) {
  let z = new Map, n = rh_map(c), k
  while (n--) z.set(k = kfn(c), vfn(c, k))
  return z
}

/**
 * Map, as `r_map`, but as an array of `[key, value]` pairs: keeps duplicate keys, and
 * can be given to `map` to write it back.
 *
 *     r_pairs(c, r_tstr, r_int)             // [['a', 1]]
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


//////////////////////////////////////////////////////
// Any item

/**
 * Moves past one item of any kind, with all it contains, however deeply nested.
 * @param {CBOR_Cursor} c
 * @returns {void}
 */
function r_skip(c) {
  for (let left = 1; left--;) {
    let [m, n] = r_head(c)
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
 * @typedef {{
 *   simple?: (z: ['simple', number]) => any,
 *   tag?: (z: ['tag', number | bigint, any]) => any,
 *   arr?: (z: any[]) => any,
 *   map?: (z: [any, any][]) => any,
 *   open?: (z: any[], i1: number, m: number) => void,
 * }} CBOR_AnyResults
 *   What a reader from `bind_any` builds, each from what was read: an unassigned simple
 *   value, a tag with its content, the items of an array, and the pairs of a map,
 *   duplicate keys included. By default what is given. The result is used whatever it
 *   is, null and undefined included, but must not be a function, which is not checked:
 *   it would be taken for an item that is still open.
 *
 *   `open` builds nothing: it is called after the header of each tag, array or map, which
 *   ends at `i1`, with the array that the content will be added to, and that `tag`, `arr`
 *   or `map` is then given: empty, or `['tag', n]`. `m` is the major type: 4 for an array,
 *   5 for a map, 6 for a tag.
 */
/**
 * @typedef {Required<Omit<CBOR_AnyResults, 'open'>> & Pick<CBOR_AnyResults, 'open'>} CBOR_AllResults
 *   As `CBOR_AnyResults`, with only `open` optional.
 */

/**
 * Builds what is given, for every kind: the defaults of `bind_any`, and a good starting
 * point for the `res` of `any1`.
 * @type {CBOR_AllResults}
 */
const res_basic = {simple:I, tag:I, arr:I, map:I}

/**
 * Reads one header, with the body of a string: a single item, or the start of a tag,
 * array or map. The step that `bind_any` and `scan` repeat, for loops of your own.
 *
 *     const res = {...res_basic, map: z => new Map(z)}
 *     let fn = any1(c, res)    // at 81 05: a closure, as the array is open
 *     fn(any1(c, res))         // [5]
 *
 * @param {CBOR_Cursor} c
 * @param {CBOR_AllResults} res what to build, with no defaults: `res_basic` is a good
 *   starting point, as is or spread into your own
 * @returns {any} the value when complete; else a closure to call with the next value
 *   inside it, which returns the same
 */
function any1(c, res) {
  let i = c.i, b = c.u8[i], m = b >> 5, info = b & 31
  if (2 === m) return r_bstr(c)
  if (3 === m) return r_tstr(c)
  if (7 === m && info > 24 && info < 28) return r_float(c)

  let /** @type {any} */ n // argument; undefined for an indefinite length
  if (31 === info && (4 === m || 5 === m)) c.i++
  else {
    n = r_head(c)[1]
    if (n > Number.MAX_SAFE_INTEGER) n = _dv(c.u8).getBigUint64(i+1) // was rounded
  }

  if (m < 2) return !m ? n : 'bigint' === typeof n ? -1n-n : -1-n
  if (7 === m) return n > 19 && n < 24
    ? [false, true, null, undefined][n-20]
    : res.simple(['simple',n])

  let /** @type {any} */ z = 6 === m ? ['tag', n] : [], /** @type {any} */ k
  res.open?.(z,c.i,m)
  if (6 === m) return /** @param {any} v */ v => (z.push(v), res.tag(z))

  // whether another item or pair follows; moves past the break when there is none
  let more = () => undefined === n ? 0xff !== c.u8[c.i] || void c.i++ : n-- > 0

  if (4 === m) {
    // CBOR Array
    let next = () => more() ? item : res.arr(z)
    let item = /** @param {any} v */ v => (z.push(v), next())
    return next()
  } else {
    // CBOR Map
    let next = () => more() ? key : res.map(z)
    let key = /** @param {any} v */ v => (k = v, value)
    let value = /** @param {any} v */ v => (z.push([k, v]), next())
    return next()
  }
}

/**
 * Create a reader of any one item, with all it contains, choosing what it builds.
 *
 *     const r_date = bind_any({
 *       map: z => new Map(z), // else maps are arrays of pairs
 *       tag: z => 1 === z[1] ? new Date(z[2] * 1000) : z,
 *     })
 *     r_map(c, r_tstr, r_date)
 *
 * Integers are read as a bigint when the encoded argument is above 2**53 - 1. Arrays and
 * maps may have indefinite length, but not strings.
 *
 * Nesting is not limited, and does not use the call stack: the reader is a loop with its
 * own stack of open items. Code that then walks the result by recursion may still
 * overflow it, as `JSON.stringify` does.
 * @param {CBOR_AnyResults} [as_res] what to build, where not the default
 * @returns {CBOR_Reader<any>}
 */
function bind_any(as_res) {
  let res = {...res_basic, ...as_res}

  return function _any(c) {
    let /** @type {((v: any) => any)[]} */ stack = []
    for (;;) {
      let v = any1(c, res)
      while ('function' !== typeof v) { // complete: give it to the item around it
        let fn = stack.pop()
        if (!fn) return v
        v = fn(v)
      }
      stack.push(v) // open: waits for the next value
    }
  }
}

/**
 * Any one item, with maps as arrays of `[key, value]` pairs, as `r_pairs`: keeps
 * duplicate keys. Otherwise as `r_any`.
 */
const r_any_basic = /* @__PURE__ */ bind_any()

/**
 * Any one item, with maps as objects, by `Object.fromEntries`. Keys become property
 * names, so 1 and '1' collide, and integer-like keys move to the front. Otherwise as
 * `r_any`.
 */
const r_any_obj = /* @__PURE__ */ bind_any({map: z => Object.fromEntries(z)})

/**
 * Any one item, with maps as Map, tags as `['tag', n, value]`, and unassigned simple
 * values as `['simple', n]`. Also exported as `r_any`. The last of any duplicate keys
 * wins; array, map and byte string keys are compared by identity, so are never
 * duplicates.
 *
 *     r_map(c, r_tstr, r_any)
 */
const r_any_map = /* @__PURE__ */ bind_any({map: z => new Map(z)})


//////////////////////////////////////////////////////
// Scanning

/**
 * @typedef {{maj: string, i0: number, i1: number, v?: any, z?: any[]}} CBOR_ScanEvent
 *   One step of a scan. For an item that is complete: its kind, its value `v` as
 *   built, by default as `r_any_basic` does, and its bytes, from `i0` up to `i1`. For the
 *   start of a tag, array or map: its kind with '0' appended, the bytes of its header, and
 *   `z`, the array that its content will be added to, and its `v` built from: empty, or
 *   `['tag', n]`. For a map, that is of `[key, value]` pairs, whatever `map` builds.
 */
/**
 * @typedef {Omit<CBOR_AnyResults, 'open'> & {by_major?: string[]}} CBOR_ScanResults
 *   What a scan builds, as for `bind_any`, but without `open`, which `scan` replaces with
 *   its own. `by_major` names the kinds of items: by major type, 0..7, then 8 for false,
 *   true, null and undefined, and 9 for floats; so 7 is only for unassigned simple values.
 *   By default `['pos','neg','buf','str','arr','map','tag','simple','lit','flt']`.
 */

/**
 * Iterate over the parts of the one item at `i`, in order: each tag, array and map as it
 * starts, and every item as it completes, so after those inside it. Lazy: errors are
 * thrown, as by `r_any`, only after the events before them. Ignores what follows the item;
 * the last event has its end, as `i1`.
 *
 *     for (let e of scan({}, u8_flat(h_arr2, int(1), tstr('a')))) ...
 *     // {maj: 'arr0', i0: 0, i1: 1, z: []}
 *     // {maj: 'pos', i0: 1, i1: 2, v: 1}
 *     // {maj: 'str', i0: 2, i1: 4, v: 'a'}
 *     // {maj: 'arr', i0: 0, i1: 4, v: [1, 'a']}
 *
 * @param {CBOR_ScanResults} as_res what to build, where not the default, and the names of
 *   the kinds; `{}` for all the defaults
 * @param {Uint8Array} u8
 * @param {number} [i] where the item starts
 * @returns {Generator<CBOR_ScanEvent, any, unknown>} returns the value of the item, the
 *   same as the last `v`
 */
function * scan(as_res, u8, i=0) {
  let /** @type {{i1: number, z: any[]} | null | undefined} */ _opener
  let /** @type {CBOR_AllResults} */ res = {...res_basic, ...as_res, open(z,i1) { _opener = {i1,z} }}
  let by_major = as_res?.by_major ?? ['pos','neg','buf','str','arr','map','tag','simple','lit','flt']

  let c = cbor_cursor(u8, i) // self-contained cursor for independent iteration
  let /** @type {[fn: (v: any) => any, maj: string, i0: number][]} */ stack = []
  for (;;) {
    let i0 = c.i, b = u8[i0]
    let maj = by_major[b < 0xf4 || 0xf8 === b ? b >> 5 : b < 0xf8 ? 8 : 9]
    let v = any1(c, res)
    if (_opener) {
      yield {maj: maj+'0', i0, ..._opener}
      _opener = null // reset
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

export {
  cbor_cursor, r_end, r_peek,
  r_head, rh_arr, rh_map, r_tag,
  r_int, r_bstr, r_tstr, r_bool, r_float,
  r_array, r_map, r_pairs,
  r_skip, r_raw,
  any1, res_basic, bind_any,
  r_any_basic, r_any_obj,
  r_any_map, r_any_map as r_any,
  scan,
}
