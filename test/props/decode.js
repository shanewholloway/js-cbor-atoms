// Properties of the decoder over generated well-formed CBOR, in every valid
// serialization, and over malformed input.
import * as fc from 'fast-check'
import * as assert from '../assert.js'
import { expect, hex } from '../assert.js'
import decode, {
  decode_one, iter_decode, rval_map, rval_core, bind_rval, neg, u32, u64, f16, f32, f64,
} from '../../src/decoder.js'
import { prop, wire, malformed as malformed_cbor, well_formed as check } from './arbitraries.js'

const U8 = bytes => Uint8Array.from(bytes)
const all = u8 => [...iter_decode(rval_map, u8)]
const read_header = bind_rval({ neg, u32, u64, f16, f32, f64 }) // no string bodies
const junk = fc.uint8Array({ minLength: 1, maxLength: 12 })

export const well_formed = {
  'decode returns the value of any valid serialization': prop(wire, ({ bytes, value }) =>
    expect(decode(U8(bytes)), value)),
  'decode_one honors the start index and the view offset': prop(
    wire, junk, junk, ({ bytes, value }, before, skipped) => {
      const buf = U8([...before, ...skipped, ...bytes, 0xff])
      const u8 = buf.subarray(before.length, buf.length - 1)
      expect(decode_one(rval_map, u8, skipped.length), { op: 'doc', w: bytes.length, v: value })
    }),
  'iter_decode yields each document with its width': prop(
    fc.array(wire, { maxLength: 6 }), docs => {
      const want = docs.map(({ bytes, value }) => ({ op: 'doc', w: bytes.length, v: value }))
      expect(all(U8(docs.flatMap(d => d.bytes))), want)
    }),
  'the first document can be read whatever follows it': prop(
    wire, junk, ({ bytes, value }, after) => {
      const u8 = U8([...bytes, ...after]), want = { op: 'doc', w: bytes.length, v: value }
      expect(decode_one(rval_map, u8), want)
      expect(iter_decode(rval_map, u8).next().value, want)
    }),
  'decoded byte strings are copies of the input': prop(wire, ({ bytes, value }) => {
    const u8 = U8(bytes), got = decode(u8)
    u8.fill(0xff)
    expect(got, value)
  }),
  'rval_core entries cover the input without gaps': prop(wire, ({ bytes }) => {
    const u8 = U8(bytes)
    let i = 0
    while (i < u8.length) {
      const e = rval_core(u8, i)
      assert.ok(e.op !== 'und' && e.w > 0, 'underflow or empty entry')
      i += e.w
    }
    assert.equal(i, bytes.length)
  }),
  'reading as many bytes as und asks for ends exactly at the entry': prop(wire, ({ bytes }) => {
    const u8 = U8(bytes)
    for (const fn of [rval_core, read_header]) {
      const want = fn(u8)
      let n = 0, e
      while ((e = fn(u8.subarray(0, n))).op === 'und') {
        assert.ok(e.w === 0 && e.v > 0, `width ${e.w}, needs ${e.v}`)
        n += e.v
      }
      assert.equal(n, want.w)
      expect(e, want)
    }
  }),
  'reading as many bytes as decode_one asks for ends exactly at the document': prop(
    wire, ({ bytes, value }) => {
      const u8 = U8(bytes)
      let n = 0, e
      while ((e = decode_one(rval_map, u8.subarray(0, n))).op === 'und') {
        assert.ok(e.w === 0 && e.v > 0, `width ${e.w}, needs ${e.v}`)
        n += e.v
      }
      assert.equal(n, bytes.length)
      expect(e, { op: 'doc', w: n, v: value })
    }),
}

export const malformed = {
  // CBOR is prefix-free: no document is the start of another
  'every truncation throws SyntaxError': prop(wire, fc.nat(), ({ bytes }, n) => {
    const cut = n % bytes.length, u8 = U8(bytes.slice(0, cut))
    assert.throws(() => decode(u8), SyntaxError)
    if (cut > 0) assert.throws(() => all(u8), SyntaxError) // no documents is fine
  }),
  'a malformed item throws SyntaxError, however deeply nested': prop(malformed_cbor, bytes => {
    for (const fn of [decode, all]) assert.throws(() => fn(U8(bytes)), SyntaxError)
  }),
  'leftover bytes throw RangeError': prop(wire, junk, ({ bytes }, after) => {
    assert.throws(() => decode(U8([...bytes, ...after])), RangeError)
  }),
}

// Random bytes, and valid documents with a few bytes overwritten: the latter
// get much deeper into the decoder before anything is wrong
const fuzz = fc.oneof(
  fc.uint8Array({ maxLength: 64 }),
  malformed_cbor.map(U8),
  fc.tuple(wire, fc.array(fc.tuple(fc.nat(), fc.nat({ max: 255 })), { minLength: 1, maxLength: 3 }))
    .map(([{ bytes }, edits]) => {
      const u8 = U8(bytes)
      for (const [i, b] of edits) u8[i % u8.length] = b
      return u8
    }))

export const arbitrary_input = {
  'decode accepts exactly what RFC 8949 Appendix C does': prop(fuzz, u8 => {
    const before = hex(u8)
    let want = null
    try { if (check(u8) !== u8.length) want = RangeError } catch (err) { want = err.constructor }
    if (want) {
      const err = assert.throws(() => decode(u8))
      assert.ok(err.constructor === want, `expected ${want.name}, got ${err.stack}`)
    } else decode(u8)
    assert.equal(hex(u8), before, 'input was modified')
  }),
  'documents that decode agree with decode of their byte range': prop(fuzz, u8 => {
    const docs = []
    try { for (const d of iter_decode(rval_map, u8)) docs.push(d) } catch { /* malformed tail */ }
    let i = 0
    for (const { w, v } of docs) expect(decode(u8.slice(i, i += w)), v)
  }),
}
