import { _dv } from './codec_common.js'

// Reads CBOR one entry at a time, one per header, without building values.
// decoder.js is a superset that assembles them into documents.
//
// Byte strings are not copied: they are views (`subarray`) of the input. Do NOT
// change the input's bytes, or reuse its buffer, while decoded values are in use.
// `slice()` a value to keep it apart, or to not keep the whole input in memory.

/**
 * @typedef {'pos' | 'neg' | 'buf' | 'str' | 'arr' | 'map' | 'tag'
 *   | 'smp' | 'lit' | 'f16' | 'f32' | 'f64' | 'brk' | 'und'} CBOR_Op
 *   The kind of a decoded entry. `lit` is a literal: false, true, null or
 *   undefined; `smp` is any other simple value; `und` is underflow: the input
 *   ends before the entry does.
 * @typedef {{op: CBOR_Op, w: number, v: any, indef?: true}} CBOR_Entry
 *   One decoded entry, `w` bytes wide: the next one starts `w` bytes later.
 *   `v` by `op`:
 *   - `pos`, `neg`: the integer, as a number, or as a bigint when its encoded
 *     argument is above 2**53 - 1
 *   - `buf`: byte string, as a Uint8Array view of the input; `str`: text string
 *   - `arr`, `map`: count of items or pairs, `undefined` when indefinite-length
 *   - `tag`: the tag number
 *   - `smp`: `['simple', n]`, or just `n` without the `smp` operation
 *   - `lit`, `f16`, `f32`, `f64`: the JavaScript value
 *   - `brk`: `undefined`; only `op` tells a break from the literal
 *   - `und`: how many more bytes are needed, at least: a header may turn out to
 *     need a body too. `w` is 0, so check for `und` before advancing by `w`
 *
 *   Counts and tag numbers above 2**53 - 1 are bigints too.
 *
 *   `indef` is not set here, but by operations that replace `v` with a builder
 *   that accepts a break: see `CBOR_Builder` in decoder_coll.js.
 * @typedef {(u8: Uint8Array, i?: number) => CBOR_Entry} CBOR_ReadEntry
 *   Reads the entry at index `i`, by default 0.
 * @typedef {(e: CBOR_Entry, u8: Uint8Array, i: number) => CBOR_Entry | null | undefined} CBOR_ReadOp
 *   One step of reading an entry: returns `e`, usually modified, or another
 *   entry in its place; nothing also keeps `e`. The entry starts at index `i`,
 *   its argument or float at `i + 1`, and the body of a string at `i + e.w`.
 * @typedef {{[K in 'u32' | 'u64' | Exclude<CBOR_Op, 'und'>]?: CBOR_ReadOp} & {__proto__?: object | null}} CBOR_RvalOps
 *   Operations for `bind_rval`, all optional. `u32` and `u64` read the 4- or
 *   8-byte argument of major types 0 to 6 into `e.v`; then the operation for
 *   `e.op` is applied. When the reader of a number is missing, `e.w` is still
 *   the width of the header, but `e.v` is a placeholder symbol: `neg`, `buf`
 *   and `str` throw on it, as does arithmetic.
 */

/**
 * Throws the error for malformed input.
 * @type {() => never}
 */
const _cbor_err = () => { throw new SyntaxError('cbor') }

// Placeholder value for a number whose reader is missing. A symbol, so that
// arithmetic on it throws, where undefined would give NaN.
const _sym_val = Symbol('cbor-val')

/**
 * The `und` entry when `u8` ends before index `i + w`, else false.
 * @type {(u8: Uint8Array, i: number, w: number) => CBOR_Entry | false}
 */
const und = (u8,i,w) => (
  i += w-u8.length,
  i>0 && {op:'und',w:0,v:i})

/**
 * Create an `rval` from operations by op. Without `buf` and `str` it reads only
 * headers: `v` is then the length of a string, `undefined` when
 * indefinite-length, and `w` leaves out the body, which need not be there.
 * Without `neg`, `v` is the argument: the integer is -1 - `v`.
 *
 *     // only headers
 *     bind_rval({neg, u32, u64, f16, f32, f64})
 *     // text strings as UTF-8 bytes
 *     bind_rval({neg, u32, u64, f16, f32, f64, buf, str: buf})
 *
 * @type {(operations: CBOR_RvalOps) => CBOR_ReadEntry}
 */
const bind_rval = operations =>
  function rval(u8,i=0) {
    let b = u8[i], m=(b&0xe0)>>5, n=b&0x1f
    let w = n<24||n>27 ? 1 : [2,3,5,9][n-24]

    let underflow = und(u8,i,w)
    if (underflow) return underflow

    const std_op=m!==7
    let /** @type {Exclude<CBOR_Op, 'und'>} */ op = /** @type {const} */ (
      ['pos','neg','buf','str','arr','map','tag','smp'])[m]
    let /** @type {any} */ v
    let /** @type {'u32' | 'u64' | undefined} */ fop
    v = (
      // simple values
      n<24 ? (std_op || n<20 ? n
        : (op='lit', [false, true, null, undefined][n-20])) // literals
      // additional info 31: indefinite-length, or break
      : n===31 ? (
        m<2||m===6 ? _cbor_err() // only valid for buf, str, arr, map, and break from specials
        : void (std_op || (op='brk')) )
      // 1-byte payload
      : n===24 ? (v=u8[1+i],
        std_op || v>31 ? v
        : _cbor_err()) // simple values 0..31 are invalid in two bytes
      // 2-byte payload
      : n===25 ? (std_op ? u8[1+i]<<8 | u8[2+i]
        : (op='f16', _sym_val))
      // 4-byte payload
      : n===26 ? (std_op?fop='u32':op='f32', _sym_val)
      // 8-byte payload
      : n===27 ? (std_op?fop='u64':op='f64', _sym_val)
      : _cbor_err() ) // codes 28, 29, and 30 are reserved

    let /** @type {CBOR_Entry} */ e = {op,w,v}
    if (fop) e = operations[fop]?.(e,u8,i) ?? e
    e = operations[op]?.(e,u8,i) ?? e
    return e
  };


/**
 * Converts the argument `e.v` to the negative integer.
 * @type {(e: CBOR_Entry, u8: Uint8Array, i: any) => CBOR_Entry}
 */
const neg = (e,u8,i) => (
  i = e.v,
  e.v = typeof i === 'bigint' ? -1n-i : -1-i,
  e)

/** @type {CBOR_ReadOp} */
const u32 = (e,u8,i) => (e.v = _dv(u8).getUint32(1+i), e)

/**
 * Reads a number up to 2**53 - 1, a bigint above.
 * @type {(e: CBOR_Entry, u8: Uint8Array, i: any) => CBOR_Entry}
 */
const u64 = (e,u8,i) => {
  i = _dv(u8).getBigUint64(1+i)
  e.v = i > 0x1fffffffffffff ? i : Number(i)
  return e
}

/** @type {CBOR_ReadOp} */
const f16 = (e,u8,i) => (e.v = _dv(u8).getFloat16(1+i), e)
/** @type {CBOR_ReadOp} */
const f32 = (e,u8,i) => (e.v = _dv(u8).getFloat32(1+i), e)
/** @type {CBOR_ReadOp} */
const f64 = (e,u8,i) => (e.v = _dv(u8).getFloat64(1+i), e)

/**
 * Reads the body of the string with header `e`, without copying it. Bind `xform` to
 * make an operation for `bind_rval`.
 * @param {{decode: (u8: Uint8Array) => any} | null} xform converts the bytes, as
 *   TextDecoder does, from a view of the input; without it the body is skipped,
 *   leaving `e.v` undefined
 * @param {CBOR_Entry} e the header, with the length as `v`; modified
 * @param {Uint8Array} u8
 * @param {number} i index the entry starts at
 * @returns {CBOR_Entry} `e`, or an `und` entry
 * @throws {Error} for strings that are indefinite-length, or longer than 2**53 - 1
 */
function _rd(xform, e, u8, i) {
  let {w,v} = e
  // indefinite-length (undefined) and longer strings are not supported in this library
  if (!Number.isSafeInteger(v)) throw new Error()

  e.w += v
  let underflow = und(u8,i,e.w)
  if (underflow) return underflow

  e.v = xform?.decode(u8.subarray(i+w, i+e.w))
  return e
}

/**
 * Reads a byte string, as a Uint8Array view of the input: do not change either.
 * @type {CBOR_ReadOp}
 */
const buf = /* @__PURE__ */ _rd.bind(null, {decode: z=>z})

const _utf8dec = /* @__PURE__ */ new TextDecoder('utf-8', {ignoreBOM: true})

/**
 * Reads a text string. Invalid UTF-8 is replaced with U+FFFD.
 * @type {CBOR_ReadOp}
 */
const str = /* @__PURE__ */ _rd.bind(null, _utf8dec)

/**
 * Converts `e.v` to `['simple', v]`, for unassigned simple values.
 * @type {CBOR_ReadOp}
 */
const smp = e => (e.v = ['simple', e.v], e)

/**
 * The operations of `rval_core`. Inherit from them to add or replace some:
 * `bind_rval({__proto__: core_ops, ...})`; unlike a spread, that tree-shakes.
 */
const core_ops = { neg, u32, u64, f16, f32, f64, buf, str, smp };

/**
 * Read the entry at `i`: one header, with the body for strings. The next one
 * starts at `i + w`. Nesting is not checked: use `decode` or `iter_decode` for
 * that.
 *
 *     rval_core(Uint8Array.of(0x81, 1))     // {op: 'arr', w: 1, v: 1}
 *     rval_core(Uint8Array.of(0x81, 1), 1)  // {op: 'pos', w: 1, v: 1}
 *     rval_core(Uint8Array.of(0x19, 3))     // {op: 'und', w: 0, v: 1}
 *
 * Truncated input does not throw, but gives an `und` entry. Its `w` is 0, so a
 * loop that advances by `w` must check for it.
 *
 * Throws SyntaxError for reserved additional info, an indefinite-length integer
 * or tag, or a two-byte simple value below 32; and plain Error for strings that
 * are indefinite-length, or longer than 2**53 - 1.
 */
const rval_core = /* @__PURE__ */ bind_rval(core_ops)

export {
  _cbor_err, und,

  u32,u64,
  f16,f32,f64,
  neg,buf,str,_rd,_utf8dec,
  smp,

  bind_rval,
  core_ops,
  rval_core,
}
