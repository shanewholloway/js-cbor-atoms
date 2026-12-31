// Properties of tags.js: decoders against their encoders, and independent oracles.
import { cat, w } from '../cbor.js'
import * as fc from 'fast-check'
import * as assert from '../assert.js'
import { as_bytes, encode, w_text, tag_text_map } from '../../src/encoder.js'
import { cbor_cursor, r_tag, r_end, r_any_std } from '../../src/decoder.js'
import { by_tag, lut_basic, lut_date, lut_typed_array, tag_date_epoch, rtag_date_epoch, tag_date_str, rtag_date_str, tag_cbor_seq, rtag_cbor_seq, tag_set, rtag_set, tag_map, rtag_map, rtag_text_map, tag_uuid, rtag_uuid, lut_byte_encodings, tag_base64url, rtag_base64url, tag_base64, rtag_base64, tag_base16, rtag_base16, tag_base64url_text, rtag_base64url_text, tag_base64_text, rtag_base64_text, tag_dt_str, rtag_dt_str, tag_dt_epoch, rtag_dt_epoch, tag_bignum, rtag_bignum, tag_cbor, rtag_cbor, tag_uri, rtag_uri, tag_typed_array, rtag_typed_array } from '../../src/tags.js'
import { prop, any_bigint, be_bytes, date, decoded, js_value, U64_MAX } from './arbitraries.js'

const add = by_tag(lut_basic, lut_date, lut_byte_encodings, lut_typed_array, [[2, rtag_bignum], [3, rtag_bignum], [24, rtag_cbor], [37, rtag_uuid], [63, rtag_cbor_seq]])
const r_values = r_any_std.with({ tag: add, tag_error(err) { throw err } })
/** Both ways to read a tag: by the table, and by hand. */
function both(item, rtag) {
  const u8 = cat(item), a = cbor_cursor(u8), b = cbor_cursor(u8)
  const by_table = r_values(a), n = r_tag(b), by_hand = rtag(r_any_std(b), n)
  r_end(a)
  r_end(b)
  return [by_table, by_hand]
}

const TYPED = [
  [Uint8Array, 64, 64], [Uint8ClampedArray, 68, 68], [Int8Array, 72, 72],
  [Uint16Array, 65, 69], [Uint32Array, 66, 70], [BigUint64Array, 67, 71],
  [Int16Array, 73, 77], [Int32Array, 74, 78], [BigInt64Array, 75, 79],
  [Float32Array, 81, 85], [Float64Array, 82, 86],
  ...(globalThis.Float16Array ? [[Float16Array, 80, 84]] : []),
]
const text_value = fc.string({ unit: 'binary' })
// base64 by hand, from the bits; and hex
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64URL = B64.replace('+/', '-_')
const base64_of = u8 => {
  const bits = Array.from(u8, b => b.toString(2).padStart(8, '0')).join('')
  const s = (bits.match(/.{1,6}/g) ?? []).map(z => B64[parseInt(z.padEnd(6, '0'), 2)]).join('')
  return s.padEnd(Math.ceil(s.length / 4) * 4, '=')
}
const base64url_of = u8 => base64_of(u8).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
const base16_of = u8 => Array.from(u8, b => b.toString(16).padStart(2, '0')).join('').toUpperCase()
// RFC 8949 §3.4.5.3, by its rules: the last block, the alphabet, the padding bits, and padding
const is_base64 = (s, alphabet, padded) => {
  const z = padded ? s.replace(/={1,2}$/, '') : s, rest = z.length % 4
  return rest !== 1 && [...z].every(c => alphabet.includes(c))
    && (!rest || alphabet.indexOf(z.at(-1)) % (rest === 2 ? 16 : 4) === 0)
    && s.length - z.length === (padded && rest ? 4 - rest : 0)
}
// what `fromBase64` reads: also with spaces, any padding bits, and with all of the padding or none
const is_loose_base64 = (s, alphabet) => {
  const [, z, end] = /^([^=]*)(.*)$/.exec(s.replace(/[ \n]/g, '')), rest = z.length % 4
  return rest !== 1 && [...z].every(c => alphabet.includes(c))
    && (!end || (rest > 0 && end === '='.repeat(4 - rest)))
}
const nearly_base64 = fc.oneof(
  fc.string({ unit: fc.constantFrom(...'AQgwZ019+/-_= \n'), maxLength: 9 }),
  fc.tuple(fc.uint8Array({ maxLength: 9 }), fc.constantFrom('', '=', '==', ' ', 'A', 'Q'), fc.boolean())
    .map(([u8, end, url]) => (url ? base64url_of(u8) : base64_of(u8)) + end))
const pad2 = n => String(n).padStart(2, '0')

export const pairs = {
  'tag 0: any Date in the years 0000..9999': prop(date, d => {
    for (const v of both(w(tag_dt_str, d), rtag_dt_str)) assert.equal(+v, +d)
  }),
  'tag 1: any Date': prop(fc.date({ noInvalidDate: true }), d => {
    for (const v of both(w(tag_dt_epoch, d), rtag_dt_epoch)) assert.equal(+v, +d)
  }),
  'tags 2 and 3: any BigInt, tagged only beyond 64 bits': prop(any_bigint, n => {
    if ((n < 0n ? -1n - n : n) <= U64_MAX)
      return assert.equal(BigInt(r_values(cbor_cursor(w(tag_bignum, n)))), n)
    for (const v of both(w(tag_bignum, n), rtag_bignum)) assert.equal(v, n)
  }),
  'tag 24: any item': prop(js_value, x => {
    for (const v of both(w(tag_cbor, encode(x)), rtag_cbor)) assert.expect(v, decoded(x))
  }),
  'tags 21, 22 and 23: any bytes': prop(fc.uint8Array({ maxLength: 64 }), u8 => {
    for (const [tag_x, rtag_x, want] of [[tag_base64url, rtag_base64url, base64url_of(u8)], [tag_base64, rtag_base64, base64_of(u8)], [tag_base16, rtag_base16, base16_of(u8)]])
      for (const v of both(w(tag_x, u8), rtag_x)) assert.equal(v, want)
  }),
  'tags 33 and 34: any bytes, as text': prop(fc.uint8Array({ maxLength: 64 }), u8 => {
    for (const v of both(w(tag_base64url_text, base64url_of(u8)), rtag_base64url_text)) assert.expect(v, u8)
    for (const v of both(w(tag_base64_text, base64_of(u8)), rtag_base64_text)) assert.expect(v, u8)
  }),
  'tag 37: any UUID, in either case': prop(fc.uuid(), fc.boolean(), (s, upper) => {
    for (const v of both(w(tag_uuid, upper ? s.toUpperCase() : s), rtag_uuid)) assert.equal(v, s)
  }),
  'tag 63: any items': prop(fc.array(js_value, { maxLength: 5 }), list => {
    for (const v of both(w(tag_cbor_seq, as_bytes(list.map(x => encode(x)))), rtag_cbor_seq)) assert.expect(v, list.map(x => decoded(x)))
  }),
  'tag 100: any day that a PlainDate has': prop(fc.integer({ min: -1e8, max: 1e8 }), days => {
    const want = new Date(days * 864e5).toISOString().slice(0, -14), d = Temporal.PlainDate.from(want)
    for (const v of both(w(tag_date_epoch, d), rtag_date_epoch)) assert.equal(v.toString(), want)
    assert.equal(rtag_date_epoch(days).toString(), want)
  }),
  'tag 1004: any day in the years 0000..9999': prop(date, day => {
    const want = day.toISOString().slice(0, 10)
    for (const v of both(w(tag_date_str, Temporal.PlainDate.from(want)), rtag_date_str)) assert.equal(v.toString(), want)
  }),
  'tag 258: any text, with duplicates merged': prop(fc.array(fc.string({ unit: 'binary', maxLength: 2 })), items => {
    for (const v of both(w(tag_set, items, w_text), rtag_set)) {
      assert.ok(v instanceof Set)
      assert.expect([...v], items.filter((s, i) => i === items.indexOf(s)))
    }
  }),
  'tag 259: any keys and values, with the last of duplicates': prop(fc.array(fc.tuple(fc.oneof(text_value, fc.integer()), text_value)), entries => {
    for (const v of both(w(tag_map, entries, encode.enc, w_text), rtag_map)) {
      assert.ok(v instanceof Map)
      assert.expect([...v], [...new Map(entries)])
    }
  }),
  'tag 275: any text keys, but no duplicates': prop(fc.array(fc.tuple(fc.string({ unit: 'binary', maxLength: 2 }), text_value)), entries => {
    const item = w(tag_text_map, entries, w_text)
    if (new Map(entries).size < entries.length || entries.some(([k]) => '__proto__' === k)) return void assert.throws(() => both(item, rtag_text_map), TypeError)
    for (const v of both(item, rtag_text_map)) {
      assert.equal(Object.getPrototypeOf(v), Object.prototype)
      assert.expect(v, Object.fromEntries(entries))
    }
  }),
  'tag 32: any URL': prop(fc.webUrl({ withQueryParameters: true, withFragments: true }), s => {
    for (const v of both(w(tag_uri, s), rtag_uri)) assert.equal(v.href, new URL(s).href)
  }),
  'tags 64..86: any typed array, by its bits': prop(
    fc.constantFrom(...TYPED), fc.uint8Array({ maxLength: 64 }), ([T], raw) => {
      const v = new T(raw.slice(0, raw.length - raw.length % T.BYTES_PER_ELEMENT).buffer)
      for (const z of both(w(tag_typed_array, v), rtag_typed_array)) {
        assert.equal(Object.getPrototypeOf(z), T.prototype)
        assert.expect(new Uint8Array(z.buffer, z.byteOffset, z.byteLength), new Uint8Array(v.buffer))
      }
    }),
}

export const reading = {
  'tags 33 and 34: valid text comes back the same, and only what is not base64 throws': prop(nearly_base64, s => {
    for (const [rtag_x, to_text, alphabet, padded] of [[rtag_base64url_text, base64url_of, B64URL, false], [rtag_base64_text, base64_of, B64, true]]) {
      if (!is_loose_base64(s, alphabet))
        assert.throws(() => rtag_x(s), SyntaxError, `${JSON.stringify(s)} should throw SyntaxError`)
      else if (is_base64(s, alphabet, padded)) assert.equal(to_text(rtag_x(s)), s)
      else assert.equal(rtag_x(s).length, Math.floor(s.replace(/[ \n=]/g, '').length * 3 / 4))
    }
  }),
  'rtag_typed_array: as DataView reads the elements, in either order, at any offset': prop(
    fc.constantFrom(...TYPED), fc.boolean(), fc.uint8Array({ maxLength: 64 }), fc.nat({ max: 9 }), (type, le, raw, offset) => {
      const [T, be_tag, le_tag] = type, size = T.BYTES_PER_ELEMENT
      const u8 = raw.subarray(Math.min(offset, raw.length)), n = le ? le_tag : be_tag
      if (u8.length % size) return void assert.throws(() => rtag_typed_array(u8, n), RangeError)
      const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
      const get = `get${T.name.replace(/Clamped|Array/g, '')}`
      assert.expect([...rtag_typed_array(u8, n)],
        Array.from({ length: u8.length / size }, (_, i) => dv[get](i * size, le)))
    }),
  'rtag_bignum: any bytes, with leading zeros': prop(any_bigint, fc.nat({ max: 9 }), (n, zeros) => {
    const mag = n < 0n ? -1n - n : n
    const u8 = Uint8Array.of(...Array(zeros).fill(0), ...be_bytes(mag, 0))
    assert.equal(rtag_bignum(u8, n < 0n ? 3 : 2), n)
  }),
  'rtag_dt_str: exactly the dates that exist, with any fraction and offset': prop(
    fc.nat({ max: 9999 }), fc.nat({ max: 13 }), fc.nat({ max: 32 }), fc.nat({ max: 24 }), fc.nat({ max: 60 }), fc.nat({ max: 60 }),
    fc.string({ unit: fc.constantFrom(...'0123456789'), maxLength: 12 }), fc.integer({ min: -1439, max: 1439 }),
    (year, month, day, h, m, s, frac, offset) => {
      const str = `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}T${pad2(h)}:${pad2(m)}:${pad2(s)}`
        + (frac && `.${frac}`) + (offset ? `${offset < 0 ? '-' : '+'}${pad2(Math.trunc(Math.abs(offset) / 60))}:${pad2(Math.abs(offset) % 60)}` : 'Z')
      const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
      const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
      if (!(day > 0 && day <= days && h < 24 && m < 60 && s < 60)) // no days for a bad month
        return void assert.throws(() => rtag_dt_str(str), RangeError, `${str} should throw RangeError`)
      const want = new Date(0)
      want.setUTCFullYear(year, month - 1, day)
      want.setUTCHours(h, m - offset, s, Number(frac.slice(0, 3).padEnd(3, '0')))
      assert.equal(+rtag_dt_str(str), +want, str)
    }),
}
