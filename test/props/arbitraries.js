// Generators and oracles for the property-based tests. Not a suite.
// The oracles never call the library, so a bug can't hide in both sides. `Tag` and `Simple` only
// hold what they are given.
import * as fc from 'fast-check'
import { Tag, Simple } from '../../src/decoder_core.js'

const utf8 = new TextEncoder()

/** An async test checking `fn` against generated arguments (fc.assert returns a promise). */
export const prop = (...args) => async () => fc.assert(fc.property(...args))

export const U32_MAX = 2n ** 32n - 1n
export const U64_MAX = 2n ** 64n - 1n
const SAFE_MAX = 2n ** 53n - 1n


//////////////////////////////////////////////////////
// Oracles

/** Big-endian bytes of a non-negative BigInt, at least `size` of them. */
export function be_bytes(n, size = 1) {
  const out = []
  for (; n > 0n || out.length < size; n >>= 8n) out.unshift(Number(n & 0xffn))
  return out
}

/** Header width class of argument `n`: 0 inline, else 1..4 for 1, 2, 4, 8 bytes. */
const min_width = n =>
  n < 24n ? 0 : n <= 0xffn ? 1 : n <= 0xffffn ? 2 : n <= U32_MAX ? 3 : 4

/** Header bytes for major type 0..7; shortest unless a wider `width` is given. */
export function header(major, n, width = 0) {
  n = BigInt(n)
  width = Math.max(width, min_width(n))
  return width === 0 ? [major << 5 | Number(n)]
    : [major << 5 | 23 + width, ...be_bytes(n, 2 ** (width - 1))]
}

/** The integer as decoded: a BigInt when its argument is above 2**53 - 1. */
const wire_int = n => (n < 0n ? -1n - n : n) > SAFE_MAX ? n : Number(n)

/** IEEE 754 half-precision value of 16 raw bits. */
export function half(bits) {
  const sign = bits >> 15 ? -1 : 1, exp = bits >> 10 & 31, frac = bits & 1023
  return exp === 31 ? (frac ? NaN : sign * Infinity)
    : sign * (exp ? (1 + frac / 1024) * 2 ** (exp - 15) : frac * 2 ** -24)
}

/**
 * Check one item at `i`, after the pseudocode in RFC 8949 Appendix C. Returns
 * the index after it, or throws SyntaxError when it is not well-formed.
 */
export function well_formed(u8, i = 0, breakable = false) {
  const take = n => {
    if (i + n > u8.length) throw new SyntaxError('truncated')
    return u8.subarray(i, i += n)
  }
  const [ib] = take(1), major = ib >> 5, info = ib & 31
  if (info > 27 && info < 31) throw new SyntaxError('reserved')
  if (info === 31) {
    if (major === 7 && breakable) return -i // break
    if (major < 2 || major > 5) throw new SyntaxError('no indefinite form')
    if (major < 4) for (; ; i = well_formed(u8, i)) { // chunks
      if (i < u8.length && u8[i] === 0xff) return i + 1
      if (i < u8.length && (u8[i] >> 5 !== major || (u8[i] & 31) === 31)) throw new SyntaxError('chunk')
    }
    for (let count = 0; ; count++) {
      const end = well_formed(u8, i, major === 4 || count % 2 === 0)
      i = Math.abs(end)
      if (end < 0) return i
    }
  }

  let n = BigInt(info)
  if (info > 23) n = take(2 ** (info - 24)).reduce((n, b) => n << 8n | BigInt(b), 0n)
  if (major === 7 && info === 24 && n < 32n) throw new SyntaxError('simple')
  if (major === 2 || major === 3) {
    if (n > SAFE_MAX) throw new SyntaxError('string too long')
    take(Number(n))
  }
  const items = major === 4 ? n : major === 5 ? 2n * n : major === 6 ? 1n : 0n
  for (let k = 0n; k < items; k++) i = well_formed(u8, i)
  return i
}

/** What decode(encode(v)) should return, with `to_map` building maps from entries. */
export function decoded(v, to_map = entries => new Map(entries)) {
  const again = x => decoded(x, to_map)
  if (typeof v === 'number')
    return Number.isSafeInteger(v) && !Object.is(v, -0) ? wire_int(BigInt(v)) : v
  if (typeof v === 'bigint') {
    const n = v < 0n ? -1n - v : v
    return n <= U64_MAX ? wire_int(v) : new Tag(v < 0n ? 3 : 2, Uint8Array.from(be_bytes(n)))
  }
  if (typeof v === 'function' || typeof v === 'symbol') return undefined
  if (v === null || typeof v !== 'object' || v instanceof Uint8Array || v instanceof Simple) return v
  if (v instanceof Date) return new Tag(0, v.toISOString())
  if (Array.isArray(v)) return Array.from(v, again)
  if (v instanceof Set) return new Tag(258, Array.from(v, again))
  if (v instanceof Tag) return new Tag(wire_int(BigInt(v.tag)), again(v.body))
  return to_map((v instanceof Map ? [...v] : Object.entries(v)).map(e => e.map(again)))
}

/** What `decode` gives for a map, but for one that is the content of a tag; for `to_map` of `decoded`. */
export function object_or_map(entries) {
  const keys = entries.map(([k]) => k)
  return new Set(keys).size === keys.length && keys.every(k => 'string' === typeof k && '__proto__' !== k)
    ? Object.fromEntries(entries) : new Map(entries)
}


//////////////////////////////////////////////////////
// Scalars

/** BigInt 0..2**64-1, spread evenly over the header widths. */
export const u64 = fc.oneof(
  ...[23n, 0xffn, 0xffffn, U32_MAX, U64_MAX].map(max => fc.bigInt({ min: 0n, max })))

/** Safe integers of either sign, spread over the header widths. */
export const safe_int = fc.oneof(
  fc.integer({ min: -300, max: 300 }),
  fc.integer({ min: -70000, max: 70000 }),
  fc.integer({ min: -(2 ** 33), max: 2 ** 33 }),
  fc.maxSafeInteger())

/** BigInts of either sign in the 64-bit argument range, as `encode` takes. */
const int64 = fc.oneof(u64, u64.map(n => -1n - n))

/** BigInts on both sides of the 64-bit argument range. */
export const any_bigint = fc.oneof(
  int64,
  fc.bigInt({ min: -(2n ** 65n), max: 2n ** 65n }),
  fc.bigInt({ min: -(2n ** 200n), max: 2n ** 200n }))

/** Well-formed strings over all of Unicode, some with a leading U+FEFF (BOM). */
export const text = fc.oneof(
  { weight: 9, arbitrary: fc.string({ unit: 'binary' }) },
  { weight: 1, arbitrary: fc.string({ unit: 'binary' }).map(s => '\ufeff' + s) })

/** Strings of arbitrary UTF-16 code units, so often with lone surrogates. */
export const utf16 = fc.string({ unit: fc.oneof(
  fc.integer({ min: 0, max: 0xffff }), fc.integer({ min: 0xd800, max: 0xdfff }),
).map(c => String.fromCharCode(c)) })

/** Valid Dates in the years RFC 3339 can write, 0000..9999. */
export const date = fc.date({
  min: new Date('0000-01-01T00:00:00.000Z'),
  max: new Date('9999-12-31T23:59:59.999Z'),
  noInvalidDate: true,
})


//////////////////////////////////////////////////////
// JavaScript values that encode() accepts

export const js_value = fc.letrec(tie => ({
  value: fc.oneof({ depthSize: 'small', withCrossShrink: true },
    tie('leaf'),
    fc.array(tie('value'), { maxLength: 6 }),
    fc.array(tie('value'), { maxLength: 6 }).map(z => new Set(z)),
    fc.array(fc.tuple(tie('value'), tie('value')), { maxLength: 6 }).map(z => new Map(z)),
    fc.dictionary(text, tie('value'), { maxKeys: 6 })),
  leaf: fc.oneof(
    safe_int, fc.double(), fc.float(), int64, text, fc.uint8Array(), date,
    fc.constantFrom(true, false, null, undefined, () => 1, Symbol('s'))),
})).value


//////////////////////////////////////////////////////
// Well-formed CBOR: {bytes: number[], value} in any valid serialization, with
// oversized headers, indefinite-length containers and strings, and every float width.

const width = fc.nat({ max: 4 })
const raw_float = (size, ib, get) => fc.uint8Array({ minLength: size, maxLength: size })
  .map(u8 => ({ bytes: [ib, ...u8], value: get(new DataView(u8.buffer, u8.byteOffset)) }))

const container = (major, items, value) =>
  fc.tuple(items, fc.option(width)).map(([z, w]) => {
    const body = z.flat().flatMap(e => e.bytes)
    return {
      bytes: w === null ? [major << 5 | 31, ...body, 0xff]
        : [...header(major, z.length, w), ...body],
      value: value(z),
    }
  })

const bytes_wire = fc.tuple(fc.uint8Array(), width).map(([u8, w]) =>
  ({ bytes: [...header(2, u8.length, w), ...u8], value: u8 }))
const text_wire = fc.tuple(text, width).map(([s, w]) => {
  const u8 = utf8.encode(s)
  return { bytes: [...header(3, u8.length, w), ...u8], value: s }
})

/** Strings of indefinite length, in any chunks: the value is an array of them. */
const chunked = (major, chunk) => fc.array(chunk, { maxLength: 5 }).map(z =>
  ({ bytes: [major << 5 | 31, ...z.flatMap(e => e.bytes), 0xff], value: z.map(e => e.value) }))
export const chunked_bytes = chunked(2, bytes_wire)
export const chunked_text = chunked(3, text_wire)

export const wire = fc.letrec(tie => ({
  item: fc.oneof({ depthSize: 'small', withCrossShrink: true },
    tie('leaf'),
    container(4, fc.array(tie('item'), { maxLength: 6 }), z => z.map(e => e.value)),
    container(5, fc.array(fc.tuple(tie('item'), tie('item')), { maxLength: 6 }),
      z => new Map(z.map(([k, v]) => [k.value, v.value]))),
    fc.tuple(u64, width, tie('item')).map(([n, w, e]) =>
      ({ bytes: [...header(6, n, w), ...e.bytes], value: new Tag(wire_int(n), e.value) }))),
  leaf: fc.oneof(
    fc.tuple(u64, width).map(([n, w]) => ({ bytes: header(0, n, w), value: wire_int(n) })),
    fc.tuple(u64, width).map(([n, w]) => ({ bytes: header(1, n, w), value: wire_int(-1n - n) })),
    bytes_wire, text_wire, chunked_bytes, chunked_text,
    fc.constantFrom([0xf4, false], [0xf5, true], [0xf6, null], [0xf7, undefined])
      .map(([b, value]) => ({ bytes: [b], value })),
    fc.oneof(fc.integer({ min: 0, max: 19 }), fc.integer({ min: 32, max: 255 }))
      .map(n => ({ bytes: header(7, n), value: new Simple(n) })),
    raw_float(2, 0xf9, dv => half(dv.getUint16(0))),
    raw_float(4, 0xfa, dv => dv.getFloat32(0)),
    raw_float(8, 0xfb, dv => dv.getFloat64(0))),
})).item


//////////////////////////////////////////////////////
// Malformed CBOR: number[] with one bad item, inside any containers

const items = constraints => fc.array(wire, { maxLength: 4, ...constraints })
  .map(z => z.flatMap(e => e.bytes))

const bad_item = fc.oneof(
  // misplaced breaks: in a tag, and in a definite array or map
  // (in an array of one, as a bare break would be valid in an indefinite array)
  fc.constantFrom([0x81, 0xff], [0xc1, 0xff]),
  fc.tuple(fc.constantFrom(4, 5), items()).map(([m, body]) => [...header(m, 5), ...body, 0xff]),
  // an indefinite map ending after a key
  fc.tuple(items(), items(), wire).map(([a, b, key]) =>
    [0xbf, ...a, ...a, ...b, ...b, ...key.bytes, 0xff]),
  // two-byte simple values below 32, reserved info, no indefinite form
  fc.nat({ max: 31 }).map(n => [0xf8, n]),
  fc.tuple(fc.nat({ max: 7 }), fc.constantFrom(28, 29, 30)).map(([m, info]) => [m << 5 | info]),
  fc.constantFrom([0x1f], [0x3f], [0xdf]),
  // chunks that are not a definite-length string of the same kind
  fc.tuple(fc.constantFrom([2, chunked_bytes], [3, chunked_text]).chain(([m, z]) => fc.tuple(z,
    wire.filter(({ bytes: [b] }) => b >> 5 !== m || (b & 31) === 31))), items())
    .map(([[good, bad], after]) => [...good.bytes.slice(0, -1), ...bad.bytes, ...after, 0xff]))

export const malformed = fc.letrec(tie => ({
  item: fc.oneof({ depthSize: 'small', withCrossShrink: true },
    bad_item,
    fc.tuple(items(), tie('item'), items()).map(([a, bad, b]) => [0x9f, ...a, ...bad, ...b, 0xff]),
    fc.tuple(wire, tie('item')).map(([k, bad]) => [0xa1, ...k.bytes, ...bad]),
    tie('item').map(bad => [0xc1, ...bad]),
    tie('item').map(bad => [0x81, ...bad])),
})).item
