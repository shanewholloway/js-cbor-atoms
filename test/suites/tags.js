// tags.js: each decoder with its encoder, by_tag and lut_common. The bytes that the
// encoders write are covered by encode_with_tags.js.
import * as assert from '../assert.js'
import { skip } from '../harness.js'
import { cat, from_hex, hex_bytes, utf8_text, array, map, tag, bytes_, text_ } from '../cbor.js'
import * as encoder from '../../src/encoder.js'
import * as tags from '../../src/tags.js'
import * as decoder from '../../src/decoder.js'
import { encode as core_encode, tag_text_map as core_text_map } from '../../src/encoder_core.js'
import { encode, flat_bytes, int, text, bytes, map as map_atom, array as array_atom, tag as tag_atom, bind_encoder, by_typenames, obj_types } from '../../src/encoder.js'
import {
  cbor_cursor, decode, r_any, r_tag, r_text, r_bytes, r_end, scan, iter_decode, iter_decode_with, decode_with, r_any_std, r_any_basic, as_obj,
} from '../../src/decoder.js'
import {
  bigtag, Tag, tag_any, by_tag, as_tag_common,
  tag_dt_str, rtag_dt_str, tag_dt_epoch, rtag_dt_epoch, tag_bignum, rtag_bignum,
  tag_cbor, rtag_cbor, tag_uri, rtag_uri, tag_typed_array, rtag_typed_array, tag_self_describe, rtag_self_describe,
  tag_date_epoch, rtag_date_epoch, tag_date_str, rtag_date_str, tag_cbor_seq, rtag_cbor_seq, tag_set, rtag_set, tag_map, rtag_map, tag_text_map, rtag_text_map, tag_uuid, rtag_uuid,
  tag_base64url, rtag_base64url, tag_base64, rtag_base64, tag_base16, rtag_base16, tag_base64url_text, rtag_base64url_text, tag_base64_text, rtag_base64_text,
  lut_basic, lut_date, lut_byte_encodings, lut_typed_array,
} from '../../src/tags.js'

const r_std = r_any_std, decode_std = u8 => decode_with(r_std, u8)

const lut_common = Object.fromEntries([...lut_basic, ...lut_typed_array])
/** Pairs, from an object by tag number, or as they are. */
const pairs = t => t[Symbol.iterator] ? [...t] : Object.entries(t).map(([n, fn]) => [+n, fn])
/** Converts tags at once, from the inside out, by their `tval`. */
const at_once = t => { const add = by_tag(pairs(t)); return z => add(z).tval }

/** Read `atom` with the converters of `table`, and otherwise as `r_any_std`. */
const read = (atom, table = lut_common, res = {}) => {
  const c = cbor_cursor(flat_bytes(atom))
  const v = r_any_std.with({ ...res, tag: at_once(table) })(c)
  r_end(c)
  return v
}
/** Read a tag of known shape: the header, then the content with `r_fn`. */
const read_known = (atom, r_fn, rtag) => {
  const c = cbor_cursor(flat_bytes(atom)), n = r_tag(c)
  const v = rtag(r_fn(c), n)
  r_end(c)
  return v
}
const throws_each = (fn, ErrorType, values) => {
  for (const v of values)
    assert.throws(() => fn(v), ErrorType, `${assert.show(v)} should throw ${ErrorType.name}`)
}
const NOT_TEXT = [undefined, null, 0, 1n, true, ['a'], ['tag', 1, 'a'], new Uint8Array(1), {}, new URL('http://a.example/')]
const NOT_BYTES = [undefined, null, 0, 1n, 'a', [], [new Uint8Array(1)], ['tag', 64, new Uint8Array(1)], {},
  new ArrayBuffer(8), new DataView(new ArrayBuffer(8)), new Uint16Array(4), new Uint8ClampedArray(8)]


//////////////////////////////////////////////////////
// Modules

export const modules = {
  'encoder.js re-exports the encoders as they are, and no decoder'() {
    for (const [name, v] of Object.entries(tags))
      assert.equal(encoder[name], /^r|^by_|^lut_|^as_|^Tag$/.test(name) ? undefined : v, name)
  },
  'bignum has no alias': () => assert.ok(!('bignum' in encoder) && !('bignum' in tags)),
  async 'decoder_core.js exports nothing of tags.js, and decoder.js all'() {
    const core = await import('../../src/decoder_core.js'), full = await import('../../src/decoder.js')
    for (const [name, v] of Object.entries(tags)) {
      assert.ok(!(name in core), name)
      assert.equal(full[name], v, name)
    }
    assert.ok(!('is_tag_cbor' in full))
  },
}


//////////////////////////////////////////////////////
// Dates

const DATES = ['1970-01-01T00:00:00.000Z', '2013-03-21T20:04:00.500Z', '1969-12-31T23:59:59.999Z',
  '0000-01-01T00:00:00.000Z', '0099-02-28T01:02:03.004Z', '9999-12-31T23:59:59.999Z']
const iso = s => rtag_dt_str(s).toISOString()

export const dt_str = {
  'round trip'() {
    for (const t of DATES) {
      assert.equal(read(tag_dt_str(new Date(t))).toISOString(), t)
      assert.equal(read_known(tag_dt_str(new Date(t)), r_text, rtag_dt_str).toISOString(), t)
    }
  },
  'gives a Date': () => assert.ok(rtag_dt_str(DATES[0]) instanceof Date),
  'without a fraction, and with a short one'() {
    assert.equal(iso('2013-03-21T20:04:00Z'), '2013-03-21T20:04:00.000Z')
    assert.equal(iso('2013-03-21T20:04:00.5Z'), '2013-03-21T20:04:00.500Z')
    assert.equal(iso('2013-03-21T20:04:00.05Z'), '2013-03-21T20:04:00.050Z')
  },
  'digits beyond milliseconds are dropped, also before 1970'() {
    assert.equal(iso('2013-03-21T20:04:00.1239999Z'), '2013-03-21T20:04:00.123Z')
    assert.equal(iso('1950-03-21T20:04:00.1239999Z'), '1950-03-21T20:04:00.123Z')
  },
  'offsets are applied'() {
    assert.equal(iso('2013-03-21T20:04:00+01:30'), '2013-03-21T18:34:00.000Z')
    assert.equal(iso('2013-12-31T20:04:00.25-08:00'), '2014-01-01T04:04:00.250Z')
    assert.equal(iso('2013-03-21T20:04:00-00:00'), '2013-03-21T20:04:00.000Z')
    assert.equal(iso('0000-01-01T00:00:00+23:59'), '-000001-12-31T00:01:00.000Z')
    assert.equal(iso('9999-12-31T23:59:59-23:59'), '+010000-01-01T23:58:59.000Z')
  },
  'leap days': () => {
    assert.equal(iso('2012-02-29T00:00:00Z'), '2012-02-29T00:00:00.000Z')
    assert.equal(iso('2000-02-29T00:00:00Z'), '2000-02-29T00:00:00.000Z')
  },
  'content that is not text throws': () => throws_each(rtag_dt_str, RangeError, NOT_TEXT),
  'text that is not RFC 3339 throws RangeError, also when `new Date` accepts it': () =>
    throws_each(rtag_dt_str, RangeError, ['', 'banana', '2013', '2013-03-21', '2013-03-21T20:04Z', '2013-03-21T20:04:00',
      'Thu, 21 Mar 2013 20:04:00 GMT', 'March 21, 2013', '2013-03-21 20:04:00Z', '2013-03-21t20:04:00z',
      '2013-03-21T20:04:00.Z', '2013-03-21T20:04:00,5Z', '2013-03-21T20:04:00+0100', '2013-03-21T20:04:00+01',
      '+002013-03-21T20:04:00Z', ' 2013-03-21T20:04:00Z', '2013-03-21T20:04:00Z\n', '٢٠١٣-03-21T20:04:00Z']),
  'a day, time or offset that does not exist throws RangeError': () =>
    throws_each(rtag_dt_str, RangeError, ['2013-00-01T00:00:00Z', '2013-13-01T00:00:00Z', '2013-01-00T00:00:00Z',
      '2013-01-32T00:00:00Z', '2013-02-29T00:00:00Z', '1900-02-29T00:00:00Z', '2013-02-30T00:00:00Z', '2013-04-31T00:00:00+02:00',
      '2013-01-01T24:00:00Z', '2013-01-01T25:00:00Z', '2013-01-01T00:60:00Z', '2013-01-01T00:00:61Z',
      '2013-01-01T00:00:00+24:00', '2013-01-01T00:00:00+01:60']),
  'a leap second throws RangeError': () =>
    throws_each(rtag_dt_str, RangeError, ['2016-12-31T23:59:60Z', '1990-12-31T15:59:60.5-08:00']),
}

export const dt_epoch = {
  'round trip'() {
    for (const t of [...DATES, 8.64e15, -8.64e15, 8.64e15 - 1, 1001, 1363896240123, 4409327546083271, -1]) {
      const d = new Date(t)
      assert.equal(+read(tag_dt_epoch(d)), +d)
      assert.equal(+read_known(tag_dt_epoch(d), r_std, rtag_dt_epoch), +d)
    }
  },
  'rounds to the nearest millisecond'() {
    for (const [s, ms] of [[0.0004, 0], [0.0006, 1], [-0.0006, -1], [1.0009, 1001], [1.001, 1001]])
      assert.equal(+rtag_dt_epoch(s), ms)
  },
  'content that is not a number throws TypeError': () =>
    throws_each(rtag_dt_epoch, TypeError, [undefined, null, '0', true, [0], new Uint8Array(1), {}, new Date(0)]),
  'not finite, or out of range, throws RangeError': () =>
    throws_each(rtag_dt_epoch, RangeError, [NaN, Infinity, -Infinity, 8.64e12 + 1, -8.64e12 - 1, 1e300, 2n ** 60n, 1n]),
}


//////////////////////////////////////////////////////
// Dates without a time

// from RFC 8943 §1.1.1, and others around 1970, leap days and the first and last years
const DAYS = [['1940-10-09', -10676], ['1980-12-08', 3994], ['1970-01-01', 0], ['1969-12-31', -1], ['1970-01-02', 1],
  ['2000-02-29', 11016], ['0000-01-01', -719528], ['0099-02-28', -683310], ['9999-12-31', 2932896]]
const with_temporal = tests => globalThis.Temporal ? tests
  : Object.fromEntries(Object.keys(tests).map(name => [name, skip('needs Temporal')]))
const is_day = (got, want) => {
  assert.ok(got instanceof Temporal.PlainDate)
  assert.equal(got.toString(), want)
}
const NOT_DAY = () => [undefined, null, 0, 1n, true, {}, new Date(0), Temporal.PlainDateTime.from('1970-01-02T03:04'),
  Temporal.ZonedDateTime.from('1970-01-02T03:04[UTC]'), Temporal.PlainYearMonth.from('1970-01')]

export const date = with_temporal({
  'round trip of both'() {
    for (const [s, days] of DAYS) {
      const d = Temporal.PlainDate.from(s)
      is_day(read(tag_date_epoch(d), lut_date), s)
      is_day(read(tag_date_str(d), lut_date), s)
      is_day(read_known(tag_date_epoch(d), r_std, rtag_date_epoch), s)
      is_day(read_known(tag_date_str(d), r_text, rtag_date_str), s)
      is_day(rtag_date_epoch(days), s)
      assert.expect(decode(flat_bytes(tag_date_epoch(d))).tval, ['tag', 100, days])
    }
  },
  'another calendar gives the same day'() {
    const d = Temporal.PlainDate.from('1980-12-08').withCalendar('hebrew')
    is_day(read(tag_date_epoch(d), lut_date), '1980-12-08')
    is_day(read(tag_date_str(d), lut_date), '1980-12-08')
  },
  'the encoders throw TypeError for a Date, and types with a time'() {
    throws_each(tag_date_epoch, TypeError, [...NOT_DAY(), '1970-01-01'])
    throws_each(tag_date_str, TypeError, NOT_DAY())
  },
  'the first and last PlainDate, which only have an epoch form'() {
    for (const [s, days] of [['-271821-04-19', -100000001], ['+275760-09-13', 100000000]]) {
      const d = Temporal.PlainDate.from(s)
      is_day(read(tag_date_epoch(d), lut_date), s)
      is_day(rtag_date_epoch(days), s)
      assert.throws(() => tag_date_str(d), RangeError)
    }
    throws_each(s => tag_date_str(Temporal.PlainDate.from(s)), RangeError, ['-000001-12-31', '+010000-01-01'])
  },
  'days that are not a number throw TypeError': () =>
    throws_each(rtag_date_epoch, TypeError, [undefined, null, '0', true, [0], ['tag', 1, 0], new Uint8Array(1), {}, new Date(0)]),
  'days that are not an integer, or out of range, throw RangeError': () =>
    throws_each(rtag_date_epoch, RangeError, [0.5, NaN, Infinity, -Infinity, 1e8 + 1, -1e8 - 2, 2 ** 53, 1e300, 1n, 2n ** 60n]),
  'content that is not text throws TypeError': () => throws_each(rtag_date_str, TypeError, [...NOT_TEXT, ['1970-01-01'], new String('1970-01-01')]),
  'text that is not a full-date throws RangeError, also when PlainDate.from accepts it': () =>
    throws_each(rtag_date_str, RangeError, ['', 'banana', '1980', '1980-12', '19801208', '1980-12-8', '+001980-12-08', '-000001-12-08',
      '1980-12-08T00:00:00', '1980-12-08T00:00:00Z', '1980-12-08[u-ca=hebrew]', ' 1980-12-08', '1980-12-08\n', '\u0661980-12-08']),
  'a day that does not exist throws RangeError': () =>
    throws_each(rtag_date_str, RangeError, ['2023-02-30', '2023-02-29', '1900-02-29', '2023-00-01', '2023-13-01', '2023-01-00', '2023-04-31']),
})


//////////////////////////////////////////////////////
// Bignums

export const bignum = {
  'round trip of tagged values'() {
    for (const n of [2n ** 64n, 2n ** 64n + 0xffn, 2n ** 72n - 1n, 2n ** 200n, 2n ** 4000n + 1n])
      for (const v of [n, -1n - n]) {
        assert.equal(read(tag_bignum(v)), v)
        assert.equal(read_known(tag_bignum(v), r_bytes, rtag_bignum), v)
      }
  },
  'values that fit 64 bits are plain integers, so come back as those'() {
    for (const [v, want] of [[5n, 5], [-5n, -5], [2n ** 53n, 2n ** 53n], [2n ** 64n - 1n, 2n ** 64n - 1n], [-(2n ** 64n), -(2n ** 64n)]])
      assert.equal(read(tag_bignum(v)), want)
  },
  'small values, leading zeros and empty bytes'() {
    for (const [h, want] of [['', 0n], ['00', 0n], ['0000', 0n], ['01', 1n], ['000001', 1n], ['0100', 256n], ['00ff', 255n]]) {
      assert.equal(rtag_bignum(from_hex(h), 2), want)
      assert.equal(rtag_bignum(from_hex(h), 3), -1n - want)
    }
  },
  'content that is not bytes throws TypeError': () => throws_each(v => rtag_bignum(v, 2), TypeError, NOT_BYTES),
  'another tag number throws RangeError': () =>
    throws_each(n => rtag_bignum(Uint8Array.of(1), n), RangeError, [undefined, 0, 1, 4, 24]),
}


//////////////////////////////////////////////////////
// Embedded CBOR

export const cbor = {
  'round trip'() {
    for (const v of [1, 'a', [1, [2, null]], new Map([[1, 'a']]), Uint8Array.of(1, 2)]) {
      const atom = tag_cbor(encode(v))
      assert.expect(read(atom, { 24: rtag_cbor }), v)
      assert.expect(read_known(atom, r_bytes, rtag_cbor), v)
    }
  },
  'gives the values of r_any_std, so tags as they are'() {
    for (const h of ['a10102', 'c11a514b67b0', '5f41014102ff', '7f61616162ff', '1bffffffffffffffff', 'f8ff'])
      assert.expect(rtag_cbor(from_hex(h)), decode_std(from_hex(h)))
  },
  'tags inside are left as they are, whatever the table around it'() {
    const table = { ...lut_common, 24: rtag_cbor }
    assert.expect(read(tag_cbor(encode([new Date(0)])), table), [['tag', 0, '1970-01-01T00:00:00.000Z']])
    assert.expect(read(tag_cbor(flat_bytes(tag_cbor(encode(1)))), table), ['tag', 24, Uint8Array.of(1)])
  },
  'throws as decode does'() {
    throws_each(h => rtag_cbor(from_hex(h)), SyntaxError, ['', 'ff', '8201', '1c'])
    throws_each(h => rtag_cbor(from_hex(h)), RangeError, ['0102', '01ff', '8000'])
  },
  'an error has its position in the embedded bytes'() {
    const err = assert.throws(() => read(array(1, 2, tag_cbor(from_hex('8201'))), { 24: rtag_cbor }), SyntaxError)
    assert.equal(err.i0, 2)
  },
  'content that is not bytes throws TypeError': () => throws_each(rtag_cbor, TypeError, NOT_BYTES),
}

export const cbor_seq = {
  'round trip'() {
    for (const list of [[], [1], [1, 'a', [1, [2, null]], new Map([[1, 'a']]), Uint8Array.of(1, 2)]]) {
      const atom = tag_cbor_seq(cat(...list.map(v => encode(v))))
      assert.expect(read(atom, { 63: rtag_cbor_seq }), list)
      assert.expect(read_known(atom, r_bytes, rtag_cbor_seq), list)
    }
  },
  'tags inside are left as they are, but for a reader of your own'() {
    const u8 = flat_bytes(tag_cbor_seq(encode(new Date(0))))
    assert.expect(rtag_cbor_seq(encode(new Date(0))), [['tag', 0, '1970-01-01T00:00:00.000Z']])
    const r_mine = r_any_std.with({ tag: by_tag(lut_basic, [[63, u8 => [...iter_decode_with(r_mine, u8)]]]) })
    assert.expect(decode_with(r_mine, u8).tval[0].tval, new Date(0))
  },
  'malformed or truncated items throw SyntaxError': () =>
    throws_each(h => rtag_cbor_seq(from_hex(h)), SyntaxError, ['ff', '8201', '1c', '018201', '01ff']),
  'content that is not bytes throws TypeError': () => throws_each(rtag_cbor_seq, TypeError, NOT_BYTES),
}


//////////////////////////////////////////////////////
// Sets

const is_set = (got, items) => {
  assert.ok(got instanceof Set)
  assert.expect([...got], items)
}
export const set = {
  'round trip'() {
    for (const items of [[], [1, 2, 3], ['a', 1, null, [1]], [[1], [1]], [NaN]]) {
      const atom = tag_set(new Set(items), encode.enc)
      is_set(read(atom), items)
      is_set(read_known(atom, r_std, rtag_set), items)
    }
  },
  'the item encoder is given only the item'() {
    const calls = []
    tag_set(new Set(['a']), (...args) => { calls.push(args); return 0 })
    assert.expect(calls, [['a']])
  },
  'as an entry of obj_types'() {
    const enc = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Set, tag_set]] })
    assert.bytes(enc(new Set([new Set(), 1])), 'd9010282d901028001')
  },
  'encode writes a Set without the tag': () => assert.bytes(encode(new Set([1])), '8101'),
  'items that JavaScript cannot tell apart are merged, but objects are not'() {
    for (const [h, items] of [['820101', [1]], ['836161016161', ['a', 1]], ['8201f93c00', [1]], ['8200f98000', [0]], ['82f6f6', [null]],
      ['8241014101', [Uint8Array.of(1), Uint8Array.of(1)]], ['8281018101', [[1], [1]]]])
      is_set(rtag_set(decode(from_hex(h))), items)
  },
  'content that is not an array throws TypeError': () =>
    throws_each(rtag_set, TypeError, [undefined, null, 0, 'ab', new Uint8Array(1), {}, new Map(), new Set()]),
}


//////////////////////////////////////////////////////
// Maps with keys of any type

const is_map = (got, entries) => {
  assert.ok(got instanceof Map)
  assert.expect([...got], entries)
}
const encode_maps = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Map, tag_map]] })
export const any_map = {
  'round trip'() {
    for (const entries of [[], [[1942, 'v1'], ['k2', 'v2'], [[1, 2, 3], 'v3']], [['k1', 'v1'], ['k2', 'v2']], [[1, 'a'], ['1', 'b'], [null, []]]]) {
      const atom = tag_map(new Map(entries), encode.enc)
      is_map(read(atom), entries)
      for (const r_fn of [r_std, r_any_basic]) is_map(read_known(atom, r_fn, rtag_map), entries)
    }
  },
  'the encoders are given only the key or the value'() {
    const calls = [], fn = name => (...args) => { calls.push([name, ...args]); return 0 }
    tag_map(new Map([['a', 'b']]), fn('k'), fn('v'))
    tag_map(new Map([['a', 'b']]), fn('both'))
    assert.expect(calls, [['k', 'a'], ['v', 'b'], ['both', 'a'], ['both', 'b']])
  },
  'as an entry of obj_types, for keys and values too'() {
    assert.bytes(encode_maps(new Map([[1, new Map()], [new Map([[2, 3]]), { a: new Map() }]])),
      'd90103a2' + '01d90103a0' + 'd90103a10203' + 'd90113a16161d90103a0')
    const m = new Map()
    m.set('a', [m])
    assert.throws(() => encode_maps(m), TypeError) // a cycle
  },
  'encode writes a Map without the tag': () => assert.bytes(encode(new Map([[1, 2]])), 'a10102'),
  'gives the same Map, with its as_obj and dups'() {
    const m = new Map([[1, 2]])
    assert.ok(rtag_map(m) === m)
    const v = decode(from_hex('d90103a2616102616103'))
    assert.ok(v.tval === v.body)
    assert.expect(v.tval.dups, [['a', 2], ['a', 3]])
    assert.expect(v.tval.as_obj(), { a: 3 })
  },
  'so encode writes a change to tval'() {
    const v = decode(from_hex('d90103a10102'))
    v.tval.set(3, 4)
    for (const enc of [encode, encode_maps]) assert.bytes(enc(v), 'd90103a201020304')
  },
  'only this map: one inside it has its own tag'() {
    const { tval } = decode(from_hex('d90103a201d90103a0' + '02a0'))
    assert.ok(tval.get(1) instanceof Tag)
    is_map(tval.get(1).tval, [])
    is_map(tval.get(2), [])
  },
  'content that is not a map throws TypeError, and only from tval'() {
    throws_each(rtag_map, TypeError, [undefined, null, 0, 1n, true, 'ab', new Uint8Array(1), new Set(), new WeakMap(), {}, { a: 1 },
      [], [['a', 1]], ['tag', 259, new Map()], by_tag()(['tag', 259, new Map()])])
    for (const h of ['d9010301', 'd9010380', 'd90103d90103a0', 'd90103d90113a0']) {
      const v = decode(from_hex(h))
      assert.throws(() => v.tval, TypeError)
    }
  },
}


//////////////////////////////////////////////////////
// Maps with only text keys

const is_object = (got, entries) => {
  assert.equal(Object.getPrototypeOf(got), Object.prototype)
  assert.expect(Object.entries(got), entries)
}
export const text_map = {
  'round trip'() {
    for (const entries of [[], [['a', 1], ['', null]], [['b', [1]], ['a', 'x']], [['__proto__', 1], ['constructor', 2]]]) {
      const atom = tag_text_map(new Map(entries), encode.enc)
      is_object(read(atom), entries)
      for (const r_fn of [r_std, r_any_basic]) is_object(read_known(atom, r_fn, rtag_text_map), entries)
    }
  },
  'is the same function in encoder_core.js, encoder.js and tags.js'() {
    assert.ok(tag_text_map === core_text_map && tag_text_map === encoder.tag_text_map)
  },
  'the value encoder is given only the value'() {
    const calls = []
    tag_text_map({ a: 'b' }, (...args) => { calls.push(args); return 0 })
    assert.expect(calls, [['b']])
  },
  'a key __proto__ is plain data'() {
    const o = rtag_text_map(new Map([['__proto__', { admin: true }]]))
    assert.ok(Object.hasOwn(o, '__proto__') && o.admin === undefined)
  },
  'integer-like keys move to the front, and the last duplicate wins'() {
    is_object(rtag_text_map(decode(from_hex('a3616201613102616203'))), [['1', 2], ['b', 3]])
  },
  'only this map is converted'() {
    const o = decode(from_hex('d90113a16161a1616201')).tval
    assert.expect(o, { a: new Map([['b', 1]]) })
    const nested = decode(encode({ a: { b: 1 } })).tval
    assert.ok(nested.a instanceof Tag)
    assert.expect(nested.a.tval, { b: 1 })
  },
  'a key that is not text throws TypeError, and only from tval'() {
    for (const k of [1, 1n, null, undefined, true, ['a'], Uint8Array.of(1)]) {
      assert.throws(() => rtag_text_map(new Map([['a', 1], [k, 1]])), TypeError)
    }
    const v = decode(from_hex('d90113a2616101016162'))
    assert.expect(v.body, new Map([['a', 1], [1, 'b']]))
    assert.throws(() => v.tval, TypeError)
  },
  'content that is not a map throws TypeError': () =>
    throws_each(rtag_text_map, TypeError, [undefined, null, 0, 1n, true, 'ab', new Uint8Array(1), new Set(['ab']), new Date(0),
      by_tag()(['tag', 6, new Map()]), ['tag', 6, new Map()], ['simple', 1], ['ab', 'cd'], [['a']], [['a', 1, 2]], [null], [1], [], [['a', 1]], {}, { a: 1 }, Object.create(null)]),
}


//////////////////////////////////////////////////////
// UUIDs

const UUID = 'f81d4fae-7dec-11d0-a765-00a0c91e6bf6' // of RFC 9562
export const uuid = {
  'round trip'() {
    for (const s of [UUID, '00000000-0000-0000-0000-000000000000', 'ffffffff-ffff-ffff-ffff-ffffffffffff']) {
      assert.equal(read(tag_uuid(s), { 37: rtag_uuid }), s)
      assert.equal(read(tag_uuid(s.toUpperCase()), { 37: rtag_uuid }), s)
      assert.equal(read_known(tag_uuid(s), r_bytes, rtag_uuid), s)
    }
  },
  'decode leaves it as it is, unless it is added by hand'() {
    const u8 = flat_bytes(tag_uuid(UUID)), z = decode(u8)
    assert.expect(z.tval, ['tag', 37, from_hex(UUID.replaceAll('-', ''))])
    const r_mine = r_any_std.with({ tag: by_tag(lut_basic, [[37, rtag_uuid]]) })
    assert.equal(decode_with(r_mine, u8).tval, UUID)
  },
  'any other text throws RangeError': () =>
    throws_each(tag_uuid, RangeError, ['', UUID.replaceAll('-', ''), `{${UUID}}`, `urn:uuid:${UUID}`, UUID + '\n', ' ' + UUID, UUID.slice(1),
      UUID + '0', UUID.replace('f', 'g'), 'f81d4fae7-dec-11d0-a765-00a0c91e6bf6', UUID.replace('-', '_')]),
  'what is not text throws TypeError': () => throws_each(tag_uuid, TypeError, [...NOT_TEXT, [UUID], new String(UUID)]),
  'another length than 16 bytes throws RangeError': () =>
    throws_each(len => rtag_uuid(new Uint8Array(len)), RangeError, [0, 15, 17, 32, 36]),
  'content that is not bytes throws TypeError': () => throws_each(rtag_uuid, TypeError, [...NOT_BYTES, UUID]),
}


//////////////////////////////////////////////////////
// base64url, base64 and base16

// RFC 4648 §10: text, then its bytes as base64 and as base16
const RFC4648 = [['', '', ''], ['f', 'Zg==', '66'], ['fo', 'Zm8=', '666F'], ['foo', 'Zm9v', '666F6F'],
  ['foob', 'Zm9vYg==', '666F6F62'], ['fooba', 'Zm9vYmE=', '666F6F6261'], ['foobar', 'Zm9vYmFy', '666F6F626172']]
const unpadded = s => s.replaceAll('=', '')
const FB = Uint8Array.of(0xfb, 0xff) // '-_8' or '+/8=', which differ by alphabet

// in any alphabet: other characters, a last block of 1 character, and padding of the wrong length
const BAD_BASE64 = ['Zm9*', 'Zm9v\0', 'Zm9\u00e9', 'Zm9\ud800', 'Zm9v\u00a0', 'Z', 'Zm9vZ', 'Z=', 'Z==', 'Z===', 'Zm9vZ===',
  '=', '==', '====', 'Zm9=v', 'Zm9v=', 'Zm9v====', 'Zg=', 'Zg===', 'Zg==Zg==', 'Zm8==']

export const base = {
  'the vectors of RFC 4648, both ways'() {
    for (const [s, b64, b16] of RFC4648) {
      const u8 = Uint8Array.from(s, c => c.charCodeAt(0))
      for (const [atom, r_fn, rtag, n, want] of [
        [tag_base64url(u8), r_bytes, rtag_base64url, 21, unpadded(b64)], [tag_base64(u8), r_bytes, rtag_base64, 22, b64],
        [tag_base16(u8), r_bytes, rtag_base16, 23, b16],
        [tag_base64url_text(unpadded(b64)), r_text, rtag_base64url_text, 33, u8], [tag_base64_text(b64), r_text, rtag_base64_text, 34, u8]]) {
        assert.expect(read(atom, lut_byte_encodings), want)
        assert.expect(read_known(atom, r_fn, rtag), want)
        assert.equal(r_tag(cbor_cursor(flat_bytes(atom))), n)
      }
    }
  },
  'each alphabet'() {
    assert.equal(rtag_base64url(FB), '-_8')
    assert.equal(rtag_base64(FB), '+/8=')
    assert.expect(rtag_base64url_text('-_8'), FB)
    assert.expect(rtag_base64_text('+/8='), FB)
    throws_each(rtag_base64url_text, SyntaxError, ['+/8', '+_8', '-/8'])
    throws_each(rtag_base64_text, SyntaxError, ['-_8=', '+_8=', '-/8='])
  },
  'other text that is not base64 throws SyntaxError'() {
    for (const rtag of [rtag_base64url_text, rtag_base64_text]) throws_each(rtag, SyntaxError, BAD_BASE64)
  },
  // by choice: RFC 8949 §3.4.5.3 calls these invalid, but `fromBase64` reads them
  'accepts spaces, any padding bits, and padding or none'() {
    for (const [s, want] of [['', ''], [' ', ''], ['Zm 9v\r\n', 'foo'], ['Zg', 'f'], ['Zg==', 'f'], ['Zh', 'f'], ['Zh==', 'f'], ['Zm9', 'fo'], ['Zm9=', 'fo']])
      for (const rtag of [rtag_base64url_text, rtag_base64_text])
        assert.equal(String.fromCharCode(...rtag(s)), want, assert.show(s))
    const z = decode_with(r_any_std.with({ tag: by_tag(lut_byte_encodings) }), flat_bytes(tag_base64_text('Zh')))
    assert.expect(z.tval, Uint8Array.of(0x66))
    assert.equal(z.body, 'Zh')
  },
  'content of the wrong type throws TypeError'() {
    for (const rtag of [rtag_base64url, rtag_base64, rtag_base16]) throws_each(rtag, TypeError, NOT_BYTES)
    for (const rtag of [rtag_base64url_text, rtag_base64_text]) throws_each(rtag, TypeError, [...NOT_TEXT, new String('Zm9v')])
  },
  'for every Uint8Array, by obj_types, and by map of a list'() {
    for (const [fn, h] of [[tag_base64url, 'd5420102'], [tag_base64, 'd6420102'], [tag_base16, 'd7420102']]) {
      const enc = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Uint8Array, fn]] })
      assert.bytes(enc(Uint8Array.of(1, 2)), h)
      assert.bytes(enc([Uint8Array.of(1, 2)]), '81' + h)
      assert.bytes([Uint8Array.of(1, 2), Uint8Array.of(1, 2)].map(fn), h + h)
    }
  },
  'decode leaves them as they are, unless lut_byte_encodings is added'() {
    for (const [h, n, body] of [['d54101', 21, Uint8Array.of(1)], ['d64101', 22, Uint8Array.of(1)], ['d74101', 23, Uint8Array.of(1)],
      ['d821624151', 33, 'AQ'], ['d8226441513d3d', 34, 'AQ==']])
      assert.expect(decode(from_hex(h)).tval, ['tag', n, body])
    const r_mine = r_any_std.with({ tag: by_tag(lut_basic, lut_byte_encodings) })
    assert.expect(decode_with(r_mine, from_hex('85d541ffd641ffd741ffd821625f77d822642f773d3d')).map(z => z.tval),
      ['_w', '/w==', 'FF', Uint8Array.of(255), Uint8Array.of(255)])
  },
  'around an array the content is left, and only its tval throws'() {
    const z = decode_with(r_any_std.with({ tag: by_tag(lut_byte_encodings) }), flat_bytes(encoder.tag(22), encoder.array([FB], bytes)))
    assert.expect(z.body, [FB])
    assert.throws(() => z.tval, TypeError)
  },
}


//////////////////////////////////////////////////////
// URIs

export const uri = {
  'round trip'() {
    for (const s of ['http://a.example/b?c=%20#d', 'urn:isbn:0451450523', 'mailto:a@a.example']) {
      for (const v of [s, new URL(s)]) {
        const u = read(tag_uri(v))
        assert.ok(u instanceof URL)
        assert.equal(u.href, s)
        assert.equal(read_known(tag_uri(v), r_text, rtag_uri).href, s)
      }
    }
  },
  'is normalized': () => assert.equal(rtag_uri('HTTP://a.example').href, 'http://a.example/'),
  'text that is not an absolute URL throws TypeError': () =>
    throws_each(rtag_uri, TypeError, ['', 'banana', '/a', '//a.example/', 'http://']),
  'content that does not convert to a URL throws TypeError': () => throws_each(rtag_uri, TypeError, NOT_TEXT.slice(0, -1)),
}


//////////////////////////////////////////////////////
// Typed arrays

// [class, big-endian tag, little-endian tag, values, big-endian bytes]
const TYPES = [
  [Uint8Array, 64, 64, [1, 255], '01ff'],
  [Uint8ClampedArray, 68, 68, [1, 255], '01ff'],
  [Uint16Array, 65, 69, [1, 0xfffe], '0001fffe'],
  [Uint32Array, 66, 70, [1, 0xfffefdfc], '00000001fffefdfc'],
  [BigUint64Array, 67, 71, [1n, 0xfffefdfcfbfaf9f8n], '0000000000000001fffefdfcfbfaf9f8'],
  [Int8Array, 72, 72, [1, -2], '01fe'],
  [Int16Array, 73, 77, [1, -2], '0001fffe'],
  [Int32Array, 74, 78, [1, -2], '00000001fffffffe'],
  [BigInt64Array, 75, 79, [1n, -2n], '0000000000000001fffffffffffffffe'],
  ...(globalThis.Float16Array ? [[Float16Array, 80, 84, [1.5, -2], '3e00c000']] : []),
  [Float32Array, 81, 85, [1.5, -2], '3fc00000c0000000'],
  [Float64Array, 82, 86, [1.5, -2], '3ff8000000000000c000000000000000'],
]
/** The bytes of `u8` with each element of `size` bytes reversed. */
const swapped = (u8, size) => u8.map((_, i) => u8[i - i % size + size - 1 - i % size])
/** The same bytes, starting at `offset` in a larger buffer. */
const at_offset = (u8, offset) => {
  const z = new Uint8Array(u8.length + offset + 3).fill(0xee)
  z.set(u8, offset)
  return z.subarray(offset, offset + u8.length)
}
const is_typed = (got, T, values, msg) => {
  assert.equal(Object.getPrototypeOf(got), T.prototype, msg)
  assert.expect([...got], values)
}

export const typed_array = {
  ...Object.fromEntries(TYPES.flatMap(([T, be, le, values, h]) => [
    [`${T.name}: round trip`, () => {
      for (const v of [T.from(values), new T(0), T.from([0, ...values, 0].map(values[0].constructor)).subarray(1, 3)]) {
        is_typed(read(tag_typed_array(v)), T, [...v])
        is_typed(read_known(tag_typed_array(v), r_bytes, rtag_typed_array), T, [...v])
      }
    }],
    [`${T.name}: tag ${be}, big-endian, and tag ${le}, little-endian, at any alignment`, () => {
      const u8 = from_hex(h)
      for (let offset = 0; offset < 9; offset++) {
        is_typed(rtag_typed_array(at_offset(u8, offset), be), T, values, `${be} at ${offset}`)
        is_typed(rtag_typed_array(at_offset(swapped(u8, be === le ? 1 : T.BYTES_PER_ELEMENT), offset), le), T, values, `${le} at ${offset}`)
      }
    }],
    ...T.BYTES_PER_ELEMENT < 2 ? [] : [[`${T.name}: a length that is not a multiple throws RangeError`, () => {
      for (const n of [be, le])
        throws_each(len => rtag_typed_array(new Uint8Array(len), n), RangeError, [1, T.BYTES_PER_ELEMENT - 1, T.BYTES_PER_ELEMENT + 1])
    }]],
  ])),
  'always a copy, with a buffer of its own, and the input unchanged'() {
    for (const [T, be, le, , h] of TYPES)
      for (const n of [be, le]) {
        const u8 = from_hex(h), v = rtag_typed_array(u8, n)
        assert.ok(v.buffer !== u8.buffer && v.byteOffset === 0 && v.buffer.byteLength === u8.length, T.name)
        assert.equal(assert.hex(u8), h)
        new Uint8Array(v.buffer).fill(0)
        assert.equal(assert.hex(u8), h)
      }
  },
  'a copy also of a Buffer, whose slice() is a view'() {
    if (!globalThis.Buffer) return
    const buf = Buffer.from([1, 2]), v = rtag_typed_array(buf, 64)
    buf[0] = 9
    is_typed(v, Uint8Array, [1, 2])
  },
  'the bits of a NaN are kept, in either order'() {
    const u8 = from_hex('7fa0000100000000')
    assert.equal(assert.hex(new Uint8Array(rtag_typed_array(u8, 81).buffer)),
      assert.hex(LE ? swapped(u8, 4) : u8))
    assert.equal(assert.hex(new Uint8Array(rtag_typed_array(u8, 85).buffer)),
      assert.hex(LE ? u8 : swapped(u8, 4)))
  },
  'tag numbers without a type throw RangeError': () =>
    throws_each(n => rtag_typed_array(new Uint8Array(16), n), RangeError,
      [76, 83, 87, undefined, 0, 24, 63, 88, 96, 2 ** 32 + 64, 2n ** 64n - 1n]),
  'content that is not bytes throws TypeError': () => throws_each(v => rtag_typed_array(v, 64), TypeError, NOT_BYTES),
}
const LE = new Uint8Array(Uint16Array.of(1).buffer)[0] === 1


//////////////////////////////////////////////////////
// by_tag

export const table = {
  'calls the decoder with the content and the tag number, and gives its result'() {
    const calls = [], fn = (...args) => { calls.push(args); return null }
    for (const t of [{ 7: fn }, new Map([[7, fn]]), [[7, fn]]])
      assert.equal(read(tag(7, utf8_text('a')), t), null)
    assert.expect(calls, [['a', 7], ['a', 7], ['a', 7]])
  },
  'a tag that is not in the table stays as it is'() {
    for (const t of [{}, { 6: rtag_uri }, new Map(), [], Object.create(null)])
      assert.expect(read(tag(7, utf8_text('a')), t), ['tag', 7, 'a'])
    const z = ['tag', 7, 'a']
    assert.ok(by_tag()(z).tval === z && 3 === z.length)
  },
  'nested tags, from the inside out'() {
    const add = (v, n) => `${n}(${v})`
    for (const t of [{ 1: add, 3: add }, new Map([[1, add], [3, add]])]) {
      assert.equal(read(tag(1, tag(3, 5)), t), '1(3(5))')
      assert.expect(read(tag(1, tag(2, tag(3, 5))), t), '1(tag,2,3(5))')
      assert.expect(read(tag(2, array(tag(3, 5), map(tag(1, 6), 7))), t), ['tag', 2, ['3(5)', new Map([['1(6)', 7]])]])
    }
  },
  'several tables: the last wins, and they are copied'() {
    const a = [[7, () => 'a'], [8, () => 'a']], b = [[8, () => 'b']], fn = by_tag(a, b, [])
    a.length = b.length = 0
    assert.equal([7, 8].map(n => fn(['tag', n, 0]).tval).join(), 'a,b')
  },
  'a tag number above 2**53 - 1 is a bigint'() {
    for (const n of [2n ** 53n, 2n ** 64n - 1n]) {
      const atom = [bigtag(n), int(5)]
      assert.expect(read(atom, [[n, (v, n) => [v, n]]]), [5, n])
      assert.expect(read(atom), ['tag', n, 5])
    }
    assert.expect(read([bigtag(2n ** 53n - 1n), int(5)], [[2 ** 53 - 1, () => 'found']]), 'found')
  },
  'gives a Tag, with the number, the content and the value'() {
    const z = ['tag', 1, 5], v = by_tag(lut_basic)(z)
    assert.ok(v instanceof Tag && !(z instanceof Tag))
    assert.equal(Object.keys(v).sort().join(), 'body,tag,tval')
    assert.expect([v.tag, v.body, v.tval], [1, 5, new Date(5000)])
    assert.expect(z, ['tag', 1, 5])
    assert.ok(tags.Tag === decoder.Tag)
  },
  'converts when tval is first read, once'() {
    for (const result of ['a', null, undefined, 0]) {
      let calls = 0
      const v = by_tag([[7, () => { calls++; return result }]])(['tag', 7, 0])
      assert.equal(v.body + v.tag, 7)
      assert.equal(calls, 0)
      assert.ok(v.tval === result && v.tval === result)
      assert.equal(calls, 1)
    }
  },
  'only tval throws for bad content, each time, and not reading'() {
    const v = decode(flat_bytes(array(tag(0, utf8_text('banana')), 1, tag(64, 5))))
    assert.expect([v[0].tag, v[0].body], [0, 'banana'])
    assert.equal(v[1], 1)
    for (let i = 2; i--;) {
      assert.throws(() => v[0].tval, RangeError)
      assert.throws(() => v[2].tval, TypeError)
    }
  },
  'tags inside a tag have their own'() {
    const v = decode(flat_bytes(tag(6, array(tag(1, 5)))))
    assert.ok(v.tval[2] === v.body && v.body[0] instanceof Tag)
    assert.expect(v.body[0].tval, new Date(5000))
  },
  'structuredClone gives a plain object with the value'() {
    const v = structuredClone(decode(from_hex('c105')))
    assert.ok(!(v instanceof Tag))
    assert.expect(v, { tag: 1, tval: new Date(5000), body: 5 })
    assert.throws(() => structuredClone(decode(from_hex('c06161'))), RangeError)
  },
  'with other parts of a res': () =>
    assert.expect(read(map(utf8_text('a'), tag(7, 1)), { 7: v => -v }, { text: null }), new Map([['a', -1]])),
  'in scan'() {
    const e = [...scan(r_any_std.with({ tag: at_once(lut_common) }), tag(1, 5))].at(-1)
    assert.equal(e.maj, 'tag')
    assert.equal(+e.v, 5000)
  },
  'r_any_std gives an array, and decode a Tag'() {
    const u8 = tag(1, 5)
    assert.expect(r_std(cbor_cursor(u8)), ['tag', 1, 5])
    assert.expect(decode(u8).tval, new Date(5000))
  },
}

// Bytes that must come back the same: with a decoder, without one, with bad content, nested,
// as a key, and tag numbers of each size
const REENCODED = ['c100', 'c074323031332d30332d32315432303a30343a30305a', 'c249010000000000000000', 'c24101', 'd81845' + '6449455446',
  'c6f6', 'd9d9f7c100', 'c06161', 'd84143010203', 'd9010282c100c6c101', 'a2c10001c100a16161c101', '82d84044010203' + '0405',
  'da0001000000',
  'd54101', 'd64101', 'd7426869', 'd58241014102', 'd760', 'd821624151', 'd8226441513d3d', 'd8226141', 'd8214101',
  'd90113a0', 'd90113a1616101', 'd90113a16161d90113a1616201', 'd90113a16161c100', 'd9011301', 'd90113d90113a0', 'd90113f6', 'd90113f7', 'db0020000000000000c100', 'dbffffffffffffffff82c10040']
export const reencode = {
  ...Object.fromEntries(REENCODED.map(h => [h, () => {
    const u8 = from_hex(h)
    assert.bytes(encode(decode(u8)), h)
  }])),
  'with a reader that has lut_byte_encodings, also once tval was read'() {
    const r_mine = r_any.with({ tag: by_tag(lut_basic, lut_byte_encodings) })
    for (const h of ['d54101', 'd64101', 'd7426869', 'd821624151', 'd8226441513d3d', 'd58241014102', 'd8226141']) {
      const z = decode_with(r_mine, from_hex(h))
      assert.bytes(encode(z), h)
      try { z.tval } catch {} // the last two throw
      assert.bytes(encode(z), h)
    }
  },
  'does not convert the content, and writes body rather than tval'() {
    const v = by_tag([[7, () => assert.fail('converted')]])(['tag', 7, 1])
    assert.bytes(encode(v), 'c701')
    const date = decode(from_hex('c105'))
    assert.expect(date.tval, new Date(5000))
    date.body = 6
    assert.bytes(encode(date), 'c106')
  },
  'maps keep the bytes, with a tag or without'() {
    for (const h of ['a1616101', 'c6a1616101', 'd903e9a1616101', 'd90103a1616101', 'c681a0', 'd90113a16161a0', 'd90113a10102'])
      assert.bytes(encode(decode(from_hex(h))), h)
  },
  'a plain object as the content of a tag gets no tag 275, but one inside it does'() {
    const z = by_tag()(['tag', 6, { a: {} }])
    assert.bytes(encode(z), 'c6a16161d90113a0')
  },
  'tag 275 is written once, with keys kept, by an encoder that writes it for each Map'() {
    const enc = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Map, tag_text_map]] })
    for (const h of ['d90113a0', 'd90113a1616101', 'd90113a16161d90113a1616201', 'c6d90113a1616101', 'd90113a1616181d90113a0',
      'd90113a2616101016162', 'd90113a1d90113a0c100', 'd9011301', 'd90113d90113a0'])
      assert.bytes(enc(decode(from_hex(h))), h)
    assert.bytes(enc(decode(from_hex('d90113a16161a0'))), 'd90113a16161d90113a0') // a Map inside, without the tag
  },
  'tags 259 and 275 are written once, by an encoder that writes 259 for each Map, also once tval was read'() {
    for (const h of ['d90103a0', 'd90103a10102', 'd90103a101d90103a10203', 'd90103a1d90103a001', 'd90103a3190796627631626b3262763283010203627633',
      'd90113a0', 'd90113a1616101', 'd90113a16161d90113a1616201', 'd90113a16161d90103a10102', 'd90103a101d90113a1616101', 'c6d90103a10102',
      'd90103d90103a0', 'd9010301', 'd90113a10102'])
      for (const enc of [encode, encode_maps]) {
        const v = decode(from_hex(h))
        assert.bytes(enc(v), h)
        try { v.tval } catch {} // the last three throw
        assert.bytes(enc(v), h)
      }
    assert.bytes(encode_maps(decode(from_hex('d90113a16161a10102'))), 'd90113a16161d90103a10102') // a Map inside, without the tag
  },
  'tag 275 is kept by an encoder that writes plain objects without it'() {
    const enc = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Object, (o, fn) => map_atom(o, text, fn)]] })
    for (const h of ['d90113a0', 'd90113a16161d90113a1616201', 'a16161d90113a1616201', 'd90113a16161a1616201'])
      assert.bytes(enc(decode(from_hex(h))), h)
  },
  'content directly in a tag gets no tag from entries of obj_types that write one'() {
    const using = entry => bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, entry] })
    const maps = using([Map, tag_map])
    const arrays = using([Array, (v, fn) => [tag_atom(6), array_atom(v, fn)]])
    const base64s = using([Uint8Array, v => [tag_atom(21), bytes(v)]])
    for (const [enc, ...list] of [
      [maps, 'd90103a1616101', 'd90103a10102', 'd90103a101d90103a10203', 'd90113a1616101', 'c6d90103a10102', 'd90103d90103a0', 'd9010301', 'd9010380'],
      [arrays, 'd90102820102', 'c68101', 'd9010281c680', 'c6c680', 'd9010201'],
      [base64s, 'd54101', 'd825500102030405060708090a0b0c0d0e0f10', 'd581d54101', 'd501', 'c24101'],
    ]) for (const h of list) assert.bytes(enc(decode(from_hex(h))), h)
    assert.bytes(maps(decode(from_hex('a0'))), 'd90103a0') // but used elsewhere
    assert.bytes(arrays(decode(from_hex('c68180'))), 'c681c680')
    assert.bytes(base64s(decode(from_hex('4101'))), 'd54101')
  },
  'a cycle through the body of a tag throws TypeError, and not RangeError'() {
    for (const make of [t => ({ t }), t => [t], t => new Map([['t', t]]), t => new Map([[t, 1]]), t => t, t => [[{ t }]]]) {
      const v = by_tag()(['tag', 6, 0])
      v.body = make(v)
      assert.throws(() => encode(v), TypeError)
    }
    const a = []; a.push(a)
    assert.throws(() => encode(by_tag()(['tag', 6, a])), TypeError)
  },
  'tags of bytes are written once, by an encoder that writes one for each Uint8Array'() {
    const enc = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Uint8Array, tag_base64url]] })
    assert.bytes(enc(Uint8Array.of(1, 2)), 'd5420102')
    for (const h of ['d5420102', 'd82550' + UUID.replaceAll('-', '')]) assert.bytes(enc(decode(from_hex(h))), h)
    assert.bytes(enc(decode(from_hex('d581420102'))), 'd581d5420102') // inside an array, without the tag
  },
  'tag 275 as a BigInt is the same'() {
    for (const body of [{ a: 1 }, new Map([['a', 1]])])
      assert.bytes(encode(by_tag(lut_basic)(['tag', 275n, body])), 'd90113a1616101')
  },
  'any tag, made by by_tag'() {
    assert.bytes(encode(by_tag()(['tag', 27, ['a', new Date(0)]])), assert.hex(flat_bytes(tag_any({ tag: 27, body: ['a', new Date(0)] }, encode.enc))))
    assert.bytes(flat_bytes(tag_any({ tag: 27, body: 1 }, int)), 'd81b01')
  },
  'a tag number out of range throws RangeError': () =>
    throws_each(n => flat_bytes(tag_any({ tag: n, body: 0 }, int)), RangeError, [2 ** 64, 2n ** 64n]),
  'encode of encoder_core.js has no tags, so throws TypeError': () =>
    assert.throws(() => core_encode(decode(from_hex('c100'))), TypeError),
}

const TYPED_TAGS = [64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 77, 78, 79, 80, 81, 82, 84, 85, 86]
export const common = {
  'lut_basic and lut_typed_array have every tag but 24, 37, 63, 76, 83, 87, and those of lut_date and lut_byte_encodings'() {
    assert.equal(Object.keys(lut_common).join(), [0, 1, 2, 3, 32, ...TYPED_TAGS, 258, 259, 275].join())
    assert.equal(lut_date.map(([n]) => n).join(), '100,1004')
    assert.equal(lut_byte_encodings.map(([n]) => n).join(), '21,22,23,33,34')
    for (const n of [21, 22, 23, 24, 33, 34, 37, 63, 100, 1004]) assert.expect(as_tag_common(['tag', n, 0]).tval, ['tag', n, 0])
  },
  'converts what encode writes with a tag'() {
    const [d, u, b, nb, f] = read(encode.enc([new Date(1500), new URL('http://a.example/b'), 2n ** 64n, -(2n ** 65n), Float64Array.of(1.5)]))
    assert.equal(+d, 1500)
    assert.equal(u.href, 'http://a.example/b')
    assert.equal(b, 2n ** 64n)
    assert.equal(nb, -(2n ** 65n))
    is_typed(f, Float64Array, [1.5])
  },
  'leaves other tags as they are, embedded CBOR and typed arrays without a type included'() {
    assert.expect(read(tag_cbor(encode(1))), ['tag', 24, Uint8Array.of(1)])
    assert.expect(read(tag_self_describe(int(1))), ['tag', 55799, 1])
    for (const n of [76, 83, 87])
      assert.expect(read(tag(n, hex_bytes('01'))), ['tag', n, Uint8Array.of(1)])
  },
  'rtag_self_describe gives any content as it is'() {
    for (const v of [[1, 2], 'a', null, new Uint8Array(1)]) {
      assert.equal(rtag_self_describe(v), v)
      assert.expect(read(tag_self_describe(encode(v)), { 55799: rtag_self_describe }), v)
    }
  },
  'bad content throws'() {
    for (const [n, item, ErrorType] of [
      [0, utf8_text('banana'), RangeError], [0, 1, RangeError], [1, utf8_text('a'), TypeError],
      [1, cat(int(2 ** 53)), RangeError], [2, utf8_text('a'), TypeError], [3, 1, TypeError],
      [32, utf8_text('banana'), TypeError], [32, hex_bytes('61'), TypeError],
      [65, hex_bytes('010203'), RangeError], [64, array(1), TypeError], [64, int(1e8), TypeError],
      [1, tag(0, utf8_text(DATES[0])), TypeError],
    ])
      assert.throws(() => read(tag(n, item)), ErrorType, `tag ${n} around ${assert.show(item)} should throw ${ErrorType.name}`)
  },
  'strings in chunks: joined by r_any_std, but arrays with r_any_basic, so of the wrong type for bytes'() {
    const items = [
      tag(0, text_(utf8_text('1970-01-01T'), utf8_text('00:00:00Z'))), tag(2, bytes_(hex_bytes('01'), hex_bytes('00'))),
      tag(32, text_(utf8_text('http://a.example/'))), tag(64, bytes_(hex_bytes('01'))),
    ]
    assert.expect(items.map(u8 => String(read(u8))), [String(new Date(0)), '256', 'http://a.example/', '1'])
    assert.throws(() => r_any_basic.with({ tag: at_once(lut_common) })(cbor_cursor(items[0])), RangeError)
    for (const u8 of [items[1], items[3], tag(24, bytes_(hex_bytes('01')))])
      assert.throws(() => r_any_basic.with({ tag: at_once({ ...lut_common, 24: rtag_cbor }) })(cbor_cursor(u8)), TypeError)
  },
}
