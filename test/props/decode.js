// Properties of the decoder over generated well-formed CBOR, in every valid
// serialization, and over malformed input.
import * as fc from 'fast-check'
import * as assert from '../assert.js'
import { expect, hex } from '../assert.js'
import {
  decode_with, iter_decode_with, cbor_cursor, r_any_std,
  as_text, as_bytes, as_obj_or_map_lean, r_skip,
  r_ind_bytes, r_ind_text, scan, Tag, CBORMap, decode as decode_values, r_any as r_values,
} from '../../src/decoder.js'
import { iter_docs } from '../../src/decoder_streams.js'
import { prop, header, object_or_map, wire, chunked_bytes, chunked_text, malformed as malformed_cbor, well_formed as check } from './arbitraries.js'

const U8 = bytes => Uint8Array.from(bytes)
// as decode, iter_decode and r_any, but strings of indefinite length are arrays of chunks
const r_chunks = r_any_std.with({text: z => z, bytes: z => z})
const r_any = r_chunks, decode = u8 => decode_with(r_any, u8)
const iter_decode = u8 => iter_decode_with(r_any, u8), all = u8 => [...iter_decode(u8)]
const decode_joined = u8 => decode_with(r_any_std, u8)
const r_strict = r_any_std.with({ text: null, bytes: null })
const junk = fc.uint8Array({ minLength: 1, maxLength: 12 })

// Items with many maps, most with only text keys, in tags or not: `value(in_tag)` is what `decode` gives,
// with every tag as a `Tag`
const text_key = fc.constantFrom('a', 'b', '1', '0', '__proto__', 'constructor').chain(s => fc.constantFrom(
  [...header(3, s.length), ...utf8(s)], [0x7f, 0x61, s.charCodeAt(0), ...header(3, s.length - 1), ...utf8(s.slice(1)), 0xff]).map(bytes => ({ bytes, value: () => s })))
const mapped = fc.letrec(tie => ({
  item: fc.oneof({ depthSize: 'medium', withCrossShrink: true },
    fc.nat({ max: 30 }).map(n => ({ bytes: header(0, n), value: () => n })),
    fc.tuple(fc.constantFrom(6, 259, 275, 2 ** 40), tie('item')).map(([n, e]) => ({ bytes: [...header(6, n), ...e.bytes], value: () => new Tag(n, e.value(true)) })),
    fc.array(tie('item'), { maxLength: 4 }).map(z => ({ bytes: [...header(4, z.length), ...z.flatMap(e => e.bytes)], value: () => z.map(e => e.value()) })),
    fc.tuple(fc.array(fc.tuple(fc.oneof({ weight: 9, arbitrary: text_key }, { weight: 1, arbitrary: tie('item') }), tie('item')), { maxLength: 4 }), fc.boolean()).map(([z, ind]) => ({
      bytes: [...ind ? [0xbf] : header(5, z.length), ...z.flat().flatMap(e => e.bytes), ...ind ? [0xff] : []],
      value: in_tag => (in_tag ? z => new Map(z) : object_or_map)(z.map(e => e.map(e => e.value()))),
    }))),
})).item
function utf8(s) { return new TextEncoder().encode(s) }

export const maps = {
  'an object for text keys, but for the content of a tag, by decode and scan': prop(mapped, ({ bytes, value }) => {
    const u8 = U8(bytes), kw = { tag: z => z }
    expect(decode_values(u8, kw), value())
    expect([...scan(r_values.with(kw), u8)].at(-1).v, value())
    // and with map: null, a CBORMap for every one
    expect(decode_values(u8, { ...kw, map: null }), decode_joined(u8))
  }),
  'the same as by r_next, with the order of keys, and whatever the cache has': (() => {
    const cache = [], tag = z => z
    return prop(mapped, ({ bytes }) => {
      const u8 = U8(bytes), by_next = decode_values(u8, { tag, open() {} })
      for (const kw of [{ cache }, { cache: null }, {}, { map: as_obj_or_map_lean }]) {
        const got = decode_values(u8, { tag, ...kw })
        expect(got, by_next)
        assert.equal(assert.show(got), assert.show(by_next))
      }
    })
  })(),
  'the same from a stream, however it is split': () => fc.assert(fc.asyncProperty(fc.array(mapped, { maxLength: 4 }), fc.integer({ min: 1, max: 9 }), async (list, size) => {
    const u8 = U8(list.flatMap(e => e.bytes)), chunks = [], got = []
    for (let i = 0; i < u8.length; i += size) chunks.push(u8.slice(i, i + size))
    for await (const v of iter_docs(r_values.with({ tag: z => z }), chunks)) got.push(v)
    expect(got, list.map(e => e.value()))
  })),
  'a map is an object or a CBORMap, and with dups only for repeated keys': prop(mapped, ({ bytes }) => {
    const todo = [decode_values(U8(bytes), { tag: z => z })]
    for (const v of todo) {
      if (v instanceof Tag) todo.push(v.body)
      else if (v instanceof Map) {
        assert.ok(v instanceof CBORMap && (!v.dups || v.dups.length > v.size))
        todo.push(...v.keys(), ...v.values())
      }
      else if (v && 'object' === typeof v) {
        assert.ok(Array.isArray(v) || Object.prototype === Object.getPrototypeOf(v) && !Object.hasOwn(v, '__proto__'))
        todo.push(...Object.values(v))
      }
    }
  }),
}

export const well_formed = {
  'decode returns the value of any valid serialization': prop(wire, ({ bytes, value }) =>
    expect(decode(U8(bytes)), value)),
  'only strings of indefinite length are refused without text and bytes, and r_any_std accepts them': prop(wire, ({ bytes, value }) => {
    const u8 = U8(bytes)
    let chunked = false
    for (const e of scan(r_chunks, u8)) chunked ||= 'bytes0' === e.maj || 'text0' === e.maj
    if (chunked) assert.throws(() => decode_with(r_strict, u8), SyntaxError)
    else expect(decode_with(r_strict, u8), value)
    const v = decode_joined(u8)
    if (!chunked) expect(v, value)
  }),
  'a cursor honors the start index and the view offset': prop(
    wire, junk, junk, ({ bytes, value }, before, skipped) => {
      const buf = U8([...before, ...skipped, ...bytes, 0xff])
      const u8 = buf.subarray(before.length, buf.length - 1)
      const c = cbor_cursor(u8, skipped.length)
      expect(r_any(c), value)
      assert.equal(c.i, u8.length)
    }),
  'iter_decode yields the value of each document': prop(
    fc.array(wire, { maxLength: 6 }), docs =>
      expect(all(U8(docs.flatMap(d => d.bytes))), docs.map(d => d.value))),
  'the first document can be read whatever follows it': prop(
    wire, junk, ({ bytes, value }, after) => {
      const u8 = U8([...bytes, ...after]), c = cbor_cursor(u8)
      expect(iter_decode(u8).next().value, value)
      expect(r_any(c), value)
      assert.equal(c.i, bytes.length)
    }),
  'decoding does not change the input': prop(wire, ({ bytes }) => {
    const u8 = U8(bytes)
    decode(u8)
    expect(u8, U8(bytes))
  }),
  'after truncated input, reading as many more bytes as the cursor is past the end finishes exactly': prop(
    wire, ({ bytes, value }) => {
      const u8 = U8(bytes)
      let n = 0, v
      for (;;) {
        const c = cbor_cursor(u8.subarray(0, n))
        try { v = r_any(c); break } catch (err) {
          assert.ok(err instanceof SyntaxError && c.i > n, `${err}, at ${c.i} of ${n}`)
          n = c.i
        }
      }
      assert.equal(n, bytes.length)
      expect(v, value)
    }),
  'scan gives each item the value and bytes that its reader reads': prop(wire, ({ bytes }) => {
    const u8 = U8(bytes)
    let e
    for (e of scan(r_chunks, u8)) if ('v' in e) {
      const c = cbor_cursor(u8, e.i0)
      expect(e.v, r_chunks(c))
      assert.equal(e.i1, c.i)
    }
    assert.equal(e.i0, 0)
    assert.equal(e.i1, bytes.length)
  }),
  'chunks of any size are read as an array, and scan has each': prop(
    fc.oneof(chunked_bytes.map(e => [e, r_ind_bytes]), chunked_text.map(e => [e, r_ind_text])),
    ([{ bytes, value }, r_ind]) => {
      const u8 = U8(bytes), c = cbor_cursor(u8)
      expect([...r_ind(c)], value)
      assert.equal(c.i, u8.length)
      expect(decode(u8), value)
      expect(decode_joined(u8), (r_ind === r_ind_text ? as_text : as_bytes)(value))
      expect([...scan(r_chunks, u8)].slice(1).map(e => e.v), [...value, value])
    }),
  'r_skip moves past the same bytes, without indefinite lengths': prop(wire, ({ bytes }) => {
    const c = cbor_cursor(U8(bytes))
    try { r_skip(c) } catch (err) { return assert.ok(err instanceof SyntaxError, err) }
    assert.equal(c.i, bytes.length)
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
  'a malformed item is not taken for truncated': prop(malformed_cbor, bytes => {
    const c = cbor_cursor(U8(bytes))
    assert.throws(() => r_any(c), SyntaxError)
    assert.ok(c.i <= bytes.length, `cursor at ${c.i} of ${bytes.length}`)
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
    const docs = [], c = cbor_cursor(u8)
    try { for (const v of iter_decode(u8)) docs.push(v) } catch { /* malformed tail */ }
    for (const v of docs) {
      const i = c.i
      expect(r_any(c), v)
      expect(decode(u8.slice(i, c.i)), v)
    }
  }),
}
