// Properties of the encoder's atoms, against independent byte-level oracles.
import * as fc from 'fast-check'
import * as assert from '../assert.js'
import { atom_bytes, hex } from '../assert.js'
import * as lean from '../../src/encoder_core.js'
import * as cbor from '../../src/encoder.js' // includes all of encoder_core.js
import { tag_bignum, tag_cbor } from '../../src/tags.js'
import {
  prop, header, be_bytes, half, u64, safe_int, any_bigint, text, utf16, date,
  js_value, U64_MAX,
} from './arbitraries.js'
const { encode, flat_bytes } = cbor
const { enc } = encode

const is_bytes = (atom, expected) => assert.bytes(atom, hex(expected))
const int_bytes = n => n < 0n ? header(1, -1n - n) : header(0, n)
const view = u8 => new DataView(u8.buffer, u8.byteOffset, u8.byteLength)

export const headers = {
  'mval: shortest header for every major type': prop(
    fc.nat({ max: 7 }), fc.maxSafeInteger().map(Math.abs),
    (m, n) => is_bytes(cbor.mval(m << 5, n), header(m, n))),
  'mbig: shortest header for every major type': prop(
    fc.nat({ max: 7 }), u64, (m, n) => is_bytes(cbor.mbig(m << 5, n), header(m, n))),
  'tag: of a BigInt or a number': prop(u64, n => {
    is_bytes(cbor.tag(n), header(6, n))
    if (n <= Number.MAX_SAFE_INTEGER) is_bytes(cbor.tag(Number(n)), header(6, n))
  }),
  'simple: a header, or RangeError when not well-formed': prop(
    fc.oneof(fc.integer({ min: 18, max: 36 }), fc.integer({ min: -10, max: 300 }), fc.double()), n => {
      const valid = Number.isInteger(n) && (n >= 0 && n < 24 || n >= 32 && n < 256)
      if (Object.is(n, -0)) return // -0 is neither documented nor interesting
      if (valid) is_bytes(cbor.simple(n), header(7, n))
      else assert.throws(() => cbor.simple(n), RangeError)
    }),
}

export const integers = {
  'int, bigint and tag_bignum agree on safe integers': prop(safe_int, n => {
    const want = int_bytes(BigInt(n))
    is_bytes(cbor.int(n), want)
    is_bytes(cbor.bigint(BigInt(n)), want)
    is_bytes(tag_bignum(BigInt(n)), want)
  }),
  'bigint: 64-bit arguments, else RangeError': prop(any_bigint, n => {
    if (n <= U64_MAX && n >= -1n - U64_MAX) is_bytes(cbor.bigint(n), int_bytes(n))
    else assert.throws(() => cbor.bigint(n), RangeError)
  }),
  'tag_bignum: an integer when it fits, else a minimal tag 2 or 3': prop(any_bigint, n => {
    const arg = n < 0n ? -1n - n : n
    if (arg <= U64_MAX) return is_bytes(tag_bignum(n), int_bytes(n))
    const mag = be_bytes(arg)
    is_bytes(tag_bignum(n), [n < 0n ? 0xc3 : 0xc2, ...header(2, mag.length), ...mag])
  }),
}

export const floats = {
  'float: f32 exactly when lossless, else f64': prop(fc.oneof(fc.double(), fc.float()), n => {
    const u8 = flat_bytes(cbor.float(n)), is_f32 = Object.is(Math.fround(n), n)
    assert.equal(u8[0], is_f32 ? 0xfa : 0xfb)
    assert.equal(u8.length, is_f32 ? 5 : 9)
    assert.equal(is_f32 ? view(u8).getFloat32(1) : view(u8).getFloat64(1), n)
  }),
  'number: an int for safe integers except -0, else a float': prop(
    fc.oneof(safe_int, fc.double(), fc.double({ noDefaultInfinity: true, noNaN: true }).map(Math.trunc)), n =>
      is_bytes(cbor.number(n), Number.isSafeInteger(n) && !Object.is(n, -0)
        ? int_bytes(BigInt(n)) : cbor.float(n))),
  'f16: every half-precision value is exact': prop(fc.nat({ max: 0xffff }), bits => {
    const n = half(bits)
    is_bytes(cbor.f16(n), Number.isNaN(n) ? [0xf9, 0x7e, 0] : [0xf9, ...be_bytes(BigInt(bits), 2)])
  }),
}

export const strings = {
  'text: byte length, then UTF-8': prop(text, s => {
    const u8 = new TextEncoder().encode(s)
    is_bytes(cbor.text(s), [...header(3, u8.length), ...u8])
  }),
  'text: TypeError exactly for lone surrogates': prop(utf16, s => {
    const lone = /\p{Surrogate}/u.test(s) // with /u, pairs are one code point
    if (lone) assert.throws(() => cbor.text(s), TypeError)
    else atom_bytes(cbor.text(s))
  }),
  'bytes: the same bytes from any view, not copied': prop(
    fc.uint8Array(), fc.nat({ max: 9 }), (u8, pad) => {
      const buf = new Uint8Array(pad + u8.length + 3).fill(0xee)
      buf.set(u8, pad)
      const sub = buf.subarray(pad, pad + u8.length), want = [...header(2, u8.length), ...u8]
      for (const v of [sub, view(sub), sub.slice().buffer]) is_bytes(cbor.bytes(v), want)
      assert.equal(cbor.bytes(sub)[1], sub)
      assert.equal(cbor.bytes(view(sub))[1].buffer, buf.buffer)
    }),
  'bytes: length header at any size': prop(fc.nat({ max: 70000 }), n =>
    is_bytes(cbor.bytes(new Uint8Array(n))[0], header(2, n))),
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

      const u8 = flat_bytes(cbor.tag_typed_array(v)), head = header(2, v.byteLength)
      assert.equal(u8[0], 0xd8)
      assert.equal(hex(u8.subarray(2, 2 + head.length)), hex(head))
      assert.expect(read_elements(u8[1], u8.slice(2 + head.length)), Array.from(v))
    }),
  'tag_dt_str: RFC 3339, to the millisecond': prop(date, d => {
    const [tag, s] = cbor.tag_dt_str(d), str = new TextDecoder().decode(s[1])
    assert.equal(tag, 0xc0)
    assert.ok(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(str), str)
    assert.equal(Date.parse(str), d.getTime())
  }),
  'tag_dt_str: RangeError exactly for Dates RFC 3339 cannot write': prop(fc.date(), d => {
    const year = d.getUTCFullYear() // NaN for an invalid Date
    if (year >= 0 && year <= 9999) atom_bytes(cbor.tag_dt_str(d))
    else assert.throws(() => cbor.tag_dt_str(d), RangeError)
  }),
  'tag_dt_epoch: a Date and its seconds are the same': prop(date, d =>
    is_bytes(cbor.tag_dt_epoch(d), atom_bytes(cbor.tag_dt_epoch(d.getTime() / 1000)))),
  'tag_cbor: byte string of exactly the item': prop(js_value, v => {
    const item = encode(v)
    is_bytes(tag_cbor(item), [0xd8, 24, ...header(2, item.length), ...item])
  }),
}

// Whether encoding `v` needs a tag: for a Date, at any depth
const needs_tag = v =>
  v === null || typeof v !== 'object' || v instanceof Uint8Array ? false
  : v instanceof Date ? true
  : (v instanceof Map ? [...v].flat() : v instanceof Set ? [...v] : Object.values(v)).some(needs_tag)

// encoder.js, but without tags for what does not need one
const encode_untagged = cbor.bind_encoder({ __proto__: cbor.by_typenames, obj_types: [...cbor.obj_types, [Object, cbor.untagged], [Set, cbor.array]] })

export const modules = {
  'encoder_core.js writes the same bytes, but no tags, or throws when one is needed': prop(js_value, v => {
    if (!needs_tag(v)) return is_bytes(lean.encode(v), encode_untagged(v))
    const err = assert.throws(() => lean.encode(v))
    assert.ok(err instanceof TypeError, `unexpected ${err}`)
  }),
  'encode of both: a BigInt as bigint, so RangeError beyond 64 bits': prop(any_bigint, n => {
    for (const enc of [encode, lean.encode])
      if (n <= U64_MAX && n >= -1n - U64_MAX) is_bytes(enc([n]), [0x81, ...int_bytes(n)])
      else assert.throws(() => enc([n]), RangeError)
  }),
}

// Arbitrary atoms: bytes, Uint8Arrays, and nested arrays of them
const atom = fc.letrec(tie => ({
  atom: fc.oneof({ depthSize: 'medium', withCrossShrink: true },
    fc.nat({ max: 255 }), fc.uint8Array({ maxLength: 8 }), fc.array(tie('atom'), { maxLength: 6 })),
})).atom

export const flattening = {
  'flat_bytes serializes any atoms in order': prop(fc.array(atom), atoms => {
    const want = hex(atom_bytes(atoms))
    assert.equal(hex(flat_bytes(...atoms)), want)
    assert.equal(hex(flat_bytes(atoms)), want)
  }),
  'flat_bytes never aliases its input': prop(fc.uint8Array({ minLength: 1 }), u8 =>
    assert.ok(flat_bytes(u8).buffer !== u8.buffer)),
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
      const m = new Map(entries), item = v => enc(v)
      is_bytes(cbor.array(items, item), encode(items))
      is_bytes(cbor.tag_set(new Set(items), item), encode(new Set(items)))
      is_bytes(cbor.array(new Set(items), item), encode([...new Set(items)]))
      is_bytes(cbor.map(m, item), encode(m))
      is_bytes(cbor.map(m, item, item), encode(m))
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
