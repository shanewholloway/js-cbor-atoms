// Properties of the writers, against independent byte-level oracles.
import { w } from '../cbor.js'
import * as fc from 'fast-check'
import * as assert from '../assert.js'
import { hex } from '../assert.js'
import * as lean from '../../src/encoder_core.js'
import * as cbor from '../../src/encoder.js' // includes all of encoder_core.js
import { tag_bignum, tag_cbor } from '../../src/tags.js'
import {
  prop, header, be_bytes, half, u64, safe_int, any_bigint, text, utf16, date,
  js_value, U64_MAX,
} from './arbitraries.js'
const { encode } = cbor
const { enc } = encode

const is_bytes = (u8, expected) => assert.bytes(u8, hex(expected))
const int_bytes = n => n < 0n ? header(1, -1n - n) : header(0, n)
const view = u8 => new DataView(u8.buffer, u8.byteOffset, u8.byteLength)

export const headers = {
  'w_head: shortest header for every major type': prop(
    fc.nat({ max: 7 }), fc.maxSafeInteger().map(Math.abs),
    (m, n) => is_bytes(w(cbor.w_head, m, n), header(m, n))),
  'w_bighead: shortest header for every major type': prop(
    fc.nat({ max: 7 }), u64, (m, n) => is_bytes(w(cbor.w_bighead, m, n), header(m, n))),
  'w_tag: numbers up to 2**53 - 1': prop(u64, n => {
    if (n <= Number.MAX_SAFE_INTEGER) is_bytes(w(cbor.w_tag, Number(n)), header(6, n))
  }),
  'w_simple: a header, or RangeError when not well-formed': prop(
    fc.oneof(fc.integer({ min: 18, max: 36 }), fc.integer({ min: -10, max: 300 }), fc.double()), n => {
      const valid = Number.isInteger(n) && (n >= 0 && n < 24 || n >= 32 && n < 256)
      if (Object.is(n, -0)) return // -0 is neither documented nor interesting
      if (valid) is_bytes(w(cbor.w_simple, n), header(7, n))
      else assert.throws(() => w(cbor.w_simple, n), RangeError)
    }),
}

export const integers = {
  'w_int, w_bigint and tag_bignum agree on safe integers': prop(safe_int, n => {
    const want = int_bytes(BigInt(n))
    is_bytes(w(cbor.w_int, n), want)
    is_bytes(w(cbor.w_bigint, BigInt(n)), want)
    is_bytes(w(tag_bignum, BigInt(n)), want)
  }),
  'w_bigint: 64-bit arguments, else RangeError': prop(any_bigint, n => {
    if (n <= U64_MAX && n >= -1n - U64_MAX) is_bytes(w(cbor.w_bigint, n), int_bytes(n))
    else assert.throws(() => w(cbor.w_bigint, n), RangeError)
  }),
  'tag_bignum: an integer when it fits, else a minimal tag 2 or 3': prop(any_bigint, n => {
    const arg = n < 0n ? -1n - n : n
    if (arg <= U64_MAX) return is_bytes(w(tag_bignum, n), int_bytes(n))
    const mag = be_bytes(arg)
    is_bytes(w(tag_bignum, n), [n < 0n ? 0xc3 : 0xc2, ...header(2, mag.length), ...mag])
  }),
}

export const floats = {
  'w_float: f32 exactly when lossless, else f64': prop(fc.oneof(fc.double(), fc.float()), n => {
    const u8 = w(cbor.w_float, n), is_f32 = Object.is(Math.fround(n), n)
    assert.equal(u8[0], is_f32 ? 0xfa : 0xfb)
    assert.equal(u8.length, is_f32 ? 5 : 9)
    assert.equal(is_f32 ? view(u8).getFloat32(1) : view(u8).getFloat64(1), n)
  }),
  'w_number: an int for safe integers except -0, else a float': prop(
    fc.oneof(safe_int, fc.double(), fc.double({ noDefaultInfinity: true, noNaN: true }).map(Math.trunc)), n =>
      is_bytes(w(cbor.w_number, n), Number.isSafeInteger(n) && !Object.is(n, -0)
        ? int_bytes(BigInt(n)) : w(cbor.w_float, n))),
  'w_f16: every half-precision value is exact': prop(fc.nat({ max: 0xffff }), bits => {
    const n = half(bits)
    is_bytes(w(cbor.w_f16, n), Number.isNaN(n) ? [0xf9, 0x7e, 0] : [0xf9, ...be_bytes(BigInt(bits), 2)])
  }),
}

export const strings = {
  'w_text: byte length, then UTF-8': prop(text, s => {
    const u8 = new TextEncoder().encode(s)
    is_bytes(w(cbor.w_text, s), [...header(3, u8.length), ...u8])
  }),
  'w_text: TypeError exactly for lone surrogates': prop(utf16, s => {
    const lone = /\p{Surrogate}/u.test(s) // with /u, pairs are one code point
    if (lone) assert.throws(() => w(cbor.w_text, s), TypeError)
    else w(cbor.w_text, s)
  }),
  'w_bytes: the same bytes from any view': prop(
    fc.uint8Array(), fc.nat({ max: 9 }), (u8, pad) => {
      const buf = new Uint8Array(pad + u8.length + 3).fill(0xee)
      buf.set(u8, pad)
      const sub = buf.subarray(pad, pad + u8.length), want = [...header(2, u8.length), ...u8]
      for (const v of [sub, view(sub), sub.slice().buffer]) is_bytes(w(cbor.w_bytes, v), want)
    }),
  'w_bytes: length header at any size': prop(fc.nat({ max: 70000 }), n =>
    is_bytes(w(cbor.w_bytes, new Uint8Array(n)), [...header(2, n), ...new Uint8Array(n)])),
}

// Read the elements using only the tag bits: 0b010_f_s_e_ll (RFC 8746 §2.1)
function read_elements(tag, u8) {
  const f = tag >> 4 & 1, s = tag >> 3 & 1, e = !!(tag >> 2 & 1), ll = tag & 3
  const bits = 8 << f + ll, size = bits / 8
  const type = f ? 'Float' : (bits === 64 ? 'Big' : '') + (s ? 'Int' : 'Uint')
  return Array.from({ length: u8.length / size }, (_, i) =>
    view(u8)[`get${type}${bits}`](i * size, e))
}

const TYPED = [
  Uint8Array, Uint16Array, Uint32Array, BigUint64Array, Uint8ClampedArray,
  Int8Array, Int16Array, Int32Array, BigInt64Array, Float32Array, Float64Array,
  ...(globalThis.Float16Array ? [Float16Array] : []),
]

export const tags = {
  'tag_typed_array: elements are readable from the tag alone': prop(
    fc.constantFrom(...TYPED), fc.uint8Array({ maxLength: 64 }), fc.nat({ max: 3 }),
    (T, raw, skip) => {
      const size = T.BYTES_PER_ELEMENT, count = Math.floor(raw.length / size)
      const buf = new Uint8Array((skip + count) * size)
      buf.set(raw.subarray(0, count * size), skip * size)
      const v = new T(buf.buffer, skip * size, count)

      const u8 = w(cbor.tag_typed_array, v), head = header(2, v.byteLength)
      assert.equal(u8[0], 0xd8)
      assert.equal(hex(u8.subarray(2, 2 + head.length)), hex(head))
      assert.expect(read_elements(u8[1], u8.slice(2 + head.length)), Array.from(v))
    }),
  'tag_dt_str: RFC 3339, to the millisecond': prop(date, d => {
    const u8 = w(cbor.tag_dt_str, d), str = new TextDecoder().decode(u8.subarray(3))
    assert.bytes(u8.subarray(0, 3), 'c07818')
    assert.ok(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(str), str)
    assert.equal(Date.parse(str), d.getTime())
  }),
  'tag_dt_str: RangeError exactly for Dates RFC 3339 cannot write': prop(fc.date(), d => {
    const year = d.getUTCFullYear() // NaN for an invalid Date
    if (year >= 0 && year <= 9999) w(cbor.tag_dt_str, d)
    else assert.throws(() => w(cbor.tag_dt_str, d), RangeError)
  }),
  'tag_dt_epoch: a Date and its seconds are the same': prop(date, d =>
    is_bytes(w(cbor.tag_dt_epoch, d), w(cbor.tag_dt_epoch, d.getTime() / 1000))),
  'tag_cbor: byte string of exactly the item': prop(js_value, v => {
    const item = encode(v)
    is_bytes(w(tag_cbor, item), [0xd8, 24, ...header(2, item.length), ...item])
  }),
}

// Whether encoding `v` needs a tag: for a Date, at any depth
const needs_tag = v =>
  v === null || typeof v !== 'object' || v instanceof Uint8Array ? false
  : v instanceof Date ? true
  : (v instanceof Map ? [...v].flat() : v instanceof Set ? [...v] : Object.values(v)).some(needs_tag)

// encoder.js, but without tags for what does not need one
const encode_untagged = cbor.bind_encoder({ __proto__: cbor.by_typenames, obj_types: [...cbor.obj_types, [Object, cbor.w_untagged], [Set, cbor.w_array]] }, cbor.encode_with)

export const modules = {
  'encoder_core.js writes the same bytes, but no tags, or throws when one is needed': prop(js_value, v => {
    if (!needs_tag(v)) return is_bytes(lean.encode(v), encode_untagged(v))
    const err = assert.throws(() => lean.encode(v))
    assert.ok(err instanceof TypeError, `unexpected ${err}`)
  }),
  'encode of both: a BigInt as bigint; beyond 64 bits as tag_bignum, but RangeError from encoder_core.js': prop(any_bigint, n => {
    is_bytes(encode([n]), [0x81, ...w(tag_bignum, n)])
    if (n <= U64_MAX && n >= -1n - U64_MAX) is_bytes(lean.encode([n]), [0x81, ...int_bytes(n)])
    else assert.throws(() => lean.encode([n]), RangeError)
  }),
}

/** Items to write, as pairs of a writer and a value, with the bytes expected from the oracles. */
const written = fc.oneof(
  safe_int.map(n => [cbor.w_int, n, int_bytes(BigInt(n))]),
  text.map(s => [cbor.w_text, s, [...header(3, new TextEncoder().encode(s).length), ...new TextEncoder().encode(s)]]),
  fc.uint8Array({ maxLength: 40 }).map(u8 => [cbor.w_bytes, u8, [...header(2, u8.length), ...u8]]),
  fc.nat({ max: 255 }).map(b => [cbor.w_byte, b, [b]]))

export const cursors = {
  'items are written in order, whatever the size of the buffer': prop(fc.array(written), fc.nat({ max: 40 }), (items, size) => {
    const c = new cbor.WCursor(new Uint8Array(size)), want = items.flatMap(([, , bytes]) => bytes)
    for (const [w_fn, v] of items) w_fn(c, v)
    is_bytes(c.u8.subarray(0, c.i), want)
    is_bytes(cbor.encode_with(c => { cbor.w_null(c); for (const [w_fn, v] of items) w_fn(c, v) }), [0xf6, ...want])
  }),
  'as_bytes joins any runs of bytes': prop(fc.array(fc.uint8Array()), z => is_bytes(cbor.as_bytes(z), z.flatMap(u8 => [...u8]))),
}

// Chains of nested containers, each holding the next
const KINDS = {
  array: c => { const z = [0]; return [z, () => z.push(c())] },
  set: c => { const z = new Set([0]); return [z, () => z.add(c())] },
  map_value: c => { const z = new Map(); return [z, () => z.set('k', c())] },
  map_key: c => { const z = new Map(); return [z, () => z.set(c(), 1)] },
  object: c => { const z = {}; return [z, () => { z.k = c() }] },
}
function chain(kinds, end) {
  const nodes = kinds.map((k, i) => KINDS[k](() => i + 1 < kinds.length ? nodes[i + 1][0] : end(nodes)))
  for (const [, link] of nodes) link()
  return nodes[0][0]
}
const kinds = fc.array(fc.constantFrom(...Object.keys(KINDS)), { minLength: 1, maxLength: 12 })

export const containers = {
  'array and map agree with encode': prop(
    fc.array(js_value, { maxLength: 40 }), fc.array(fc.tuple(js_value, js_value)), (items, entries) => {
      const m = new Map(entries), item = (c, v) => enc(c, v)
      is_bytes(w(cbor.w_array, items, item), encode(items))
      is_bytes(w(cbor.tag_set, new Set(items), item), encode(new Set(items)))
      is_bytes(w(cbor.w_array, new Set(items), item), encode([...new Set(items)]))
      is_bytes(w(cbor.w_map, m, item), encode(m))
      is_bytes(w(cbor.w_map, m, item, item), encode(m))
    }),
  'a cycle back to any ancestor throws TypeError': prop(kinds, fc.nat(), (kinds, i) => {
    assert.throws(() => encode(chain(kinds, nodes => nodes[i % nodes.length][0])), TypeError)
  }),
  'the same chain without a cycle encodes': prop(kinds, kinds => {
    encode(chain(kinds, () => 'end'))
  }),
  'shared references are written once per occurrence': prop(js_value, v => {
    const item = encode(v)
    is_bytes(encode([v, v]), [0x82, ...item, ...item])
  }),
}
