import { _dv, _type_error, _utf8dec, _cbor_err, _skip, I, as_bytes } from './codec_common.js'

// Reading atoms: the reverse of the atoms in encoder_core.js, for data whose shape you
// know. Each reads one thing and moves the cursor past it: `r_int` reads what `int`
// writes, and `rh_arr` the header that `h_arr` writes. A bundle has only the readers you
// name; `r_any_std` is the one for parts of unknown shape, or `r_any` of decoder.js.
//
//     let c = cbor_cursor(flat_bytes(h_arr2, int(1), text('a')))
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
 * @typedef {{u8: Uint8Array, i: number, i0?: number, err: (c: CBOR_Cursor) => any}} CBOR_Cursor
 *   The input, and the index of the next item in it. Readers set `i0` to the start of the
 *   item they are reading, for errors, and call `err` for malformed or truncated input.
 *   Make one with `cbor_cursor`.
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
 * @type {(u8: Uint8Array, i?: number, err?: (c: CBOR_Cursor) => any) => CBOR_Cursor}
 */
const cbor_cursor = (u8, i=0, err=_cbor_err) => ({u8, i, err})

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
 * @param {CBOR_AnyResults} [kw] what to build instead, only for an `r_fn` that has `with`
 * @returns {T}
 * @throws {SyntaxError} for malformed, truncated or empty input, and indefinite lengths
 *   that `r_fn` does not support
 * @throws {RangeError} when bytes follow the document
 * @throws {TypeError} when `r_fn` does, for an item of another kind; or has no `with`, for `kw`
 */
function decode_with(r_fn, u8, kw) {
  if (kw) r_fn = /** @type {any} */ (r_fn).with(kw)
  let c = cbor_cursor(u8)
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
 * @param {CBOR_AnyResults} [kw] as for `decode_with`
 * @returns {Generator<T, void, unknown>}
 * @throws {SyntaxError} for malformed or truncated input, and indefinite lengths that
 *   `r_fn` does not support
 * @throws {TypeError} when `r_fn` does, for an item of another kind; or has no `with`, for `kw`
 */
function * iter_decode_with(r_fn, u8, kw) {
  if (kw) r_fn = /** @type {any} */ (r_fn).with(kw)
  for (let c=cbor_cursor(u8); c.i < u8.length;)
    yield r_fn(c)
}


//////////////////////////////////////////////////////
// Headers

/**
 * Any header, as its major type, 0..7, and argument. Arguments above 2**53 - 1 are
 * rounded; for a float, the argument is its bits. When the `err` of the cursor returns, its
 * result is the argument.
 * @param {CBOR_Cursor} c
 * @returns {[m: number, n: number]}
 */
function r_head(c) {
  let b = c.u8[c.i0 = c.i++], n = b & 31
  if (null == b || n > 27) n = c.err(c) // truncated; or reserved, indefinite or break
  if (n > 23) {
    let w = 1 << n-24
    for (n = 0; w--;) n = n*256 + c.u8[c.i++]
    if (n !== n || 0xf8 === b && n < 32) n = c.err(c) // truncated: undefined made it NaN; or invalid simple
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
 * Text string. Invalid UTF-8 is replaced with U+FFFD.
 * @type {CBOR_Reader<string>}
 */
const r_text = c => _utf8dec.decode(_str(c, 3))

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
 * Map, as `r_map`, but as an array of `[key, value]` pairs: keeps duplicate keys, and
 * can be given to `map` to write it back.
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
 * @typedef {(err: any, tag: Tag) => any} CBOR_TagError
 *   What to give in place of a tag whose content is bad: called with what its decoder threw, and
 *   the `Tag`. As for `tag`, that must not be a function. Or it throws, to refuse the document.
 */
/**
 * @typedef {{
 *   tag?: (z: Tag, tag_error?: CBOR_TagError | null, nested?: boolean) => any,
 *   tag_error?: CBOR_TagError | null,
 *   text?: ((z: string[]) => any) | null,
 *   bytes?: ((z: Uint8Array[]) => any) | null,
 *   open?: (z: any[], i1: number, m: number, arg: number | bigint | undefined) => void,
 * }} CBOR_AnyResults
 *   What a `CBOR_AnyReader`, `r_next` and `scan` build from a `Tag`, with its content, and from the
 *   chunks of a string. The result is used whatever it is, null and undefined included, but must
 *   not be a function, which is not checked: it would be taken for an item that is still open.
 *   Other items are always read as the same values: an array as an array, a map as a `CBORMap`,
 *   and an unassigned simple value as `['simple', n]`.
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
 * Object from a Map, or from the pairs of one, by `Object.fromEntries`. Keys become property
 * names, so 1 and '1' collide, and integer-like keys move to the front. Maps inside it stay maps.
 * @type {(z: Iterable<[any, any]>) => {[k: string]: any}}
 */
const as_obj = z => Object.fromEntries(z)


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
 * Map from pairs, as readers give for a map: with an `as_obj()`, and `dups` when a key is
 * repeated; see `CBORMap`.
 * @type {(z: [any, any][]) => CBORMap<any, any>}
 */
const as_map = z => new CBORMap(z)

/**
 * String from the chunks of a text string, for `text` of a `res`. Not the encoder `text`,
 * which gives an atom.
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
 * A tag that was not converted, as every reader makes for one: its number, `tag`, and its content,
 * `body`. `v instanceof Tag` tells it from other values. `r_any_std` and `r_any_basic` give all tags
 * so; `r_any` and `decode` only those without a decoder, those directly around another tag, and those
 * whose content is bad, which then have an `error`. `tag_decode()` converts one by hand.
 *
 * `encode` of encoder.js writes one again, by `tag_any`, from its `tag` and `body`.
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
  const b = c.u8[c.i], m = b >> 5
  if (2 === m && 0x5f !== b) return _str(c, 2) // r_bytes(c)
  if (3 === m && 0x7f !== b) return _utf8dec.decode(_str(c, 3)) // r_text(c)
  if (b > 0xf8 && b < 0xfc) return r_float(c) // f9, fa, fb

  let /** @type {any} */ n // argument; undefined for an indefinite length
  // indefinite array or map, or string that `res` can build
  if (0x9f === b || 0xbf === b || 0x5f === b && res.bytes || 0x7f === b && res.text) c.i++
  else {
    n = r_head(c)[1] // throws for any other indefinite length
    if (n > Number.MAX_SAFE_INTEGER) {
      n = _dv(c.u8).getBigUint64(c.i-8) // was rounded
      if (m < 2) return m ? ~n : n // bigint and negative bigint
    }
  }

  if (m < 2) return m ? -1-n : n
  if (7 === m) return n > 19 && n < 24
    ? [false, true, null][n-20] // 23, undefined, is past the end
    : ['simple', n]

  const arg=n
  let /** @type {any} */ z = m<6 ? []
    : (n=1,[]) // tag is a 1-item container; reset n=1
  let nested = 6 === c.u8[c.i] >> 5 // whether another tag follows, which for a tag is its content
  res.open?.(z,c.i,m,arg)

  let /** @type {(e: any) => any} */ f = // takes the next item, or key
    // CBOR Map
    5 === m ? k => /** @param {any} v */ v => (z.push([k, v]), next())
    // CBOR Array, the content of a tag, or the chunks of a string
    : v => (z.push(v), next())

  // whether another item or pair follows: if definite, consume one from the count;
  // else look for the break, and move past it when found
  let next = () =>
    (null == arg ? _more(c, m) : n-- > 0)
      ? f // if more, read next
    : m>5 ? res.tag(new Tag(arg,z[0]), res.tag_error, nested)
    : m>4 ? new CBORMap(z)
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
 *   `r_any_std`, `r_any_basic`, `r_any` of decoder.js, or made by `rdr_with`.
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
    let /** @type {((v: any) => any)[]} */ stack = []
    for (;;) {
      let v = r_next(c, res)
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
 * Any one item, as `r_any_std`, but strings of indefinite length as an array of their chunks.
 * Good for `scan`, to see what is there.
 */
const r_any_basic = /* @__PURE__ */ rdr_with({tag: I, text: I, bytes: I})

/**
 * Any one item, with maps as a `CBORMap`, a Map with an `as_obj()`, tags as a `Tag`, not converted,
 * and unassigned simple values as `['simple', n]`. The chunks of a string of indefinite length
 * are joined. The last of any duplicate keys wins, and the `dups` of the map then has all pairs.
 *
 *     r_map(c, r_text, r_any_std)
 *     r_any_std.with({bytes: as_blob})
 *     r_any_std.with({text: null, bytes: null})    // refuses strings of indefinite length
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
 *     for (let e of scan(r_any_basic, flat_bytes(h_arr2, int(1), text('a')))) ...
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

  CBORMap, Tag,

  as_map, as_obj, as_text, as_bytes, as_blob,
  rdr_with, r_any_basic, r_any_std,

  scan,
  cbor_explain,
}
