// tags.js: each decoder with its encoder, by_tag and lut_common. The bytes that the
// encoders write are covered by encode_with_tags.js.
import * as assert from '../assert.js'
import { skip } from '../harness.js'
import { w, cat, from_hex, hex_bytes, utf8_text, array, map, tag, bytes_, text_ } from '../cbor.js'
import * as encoder from '../../src/encoder.js'
import * as tags from '../../src/tags.js'
import * as decoder from '../../src/decoder.js'
import * as core from '../../src/encoder_core.js'
import { encode, w_int, w_text, w_bytes, tag_any, w_map, w_array, w_tag, w_bighead, bind_encoder, encode_with, by_typenames, obj_types } from '../../src/encoder.js'
import {
  Simple, cbor_cursor, decode, r_any, r_tag, r_text, r_bytes, r_end, scan, iter_decode, iter_decode_with, decode_with, r_any_std, as_obj,
} from '../../src/decoder.js'
import { aiter_encode_items, encode_rope } from '../../src/encoder_streams.js'
import { iter_docs } from '../../src/decoder_streams.js'
import { Tag, by_tag, by_tag_common, tag_dt_str, rtag_dt_str, tag_dt_epoch, rtag_dt_epoch, tag_bignum, rtag_bignum, tag_cbor, rtag_cbor, tag_uri, rtag_uri, tag_typed_array, rtag_typed_array, tag_self_describe, rtag_self_describe, tag_date_epoch, rtag_date_epoch, tag_date_str, rtag_date_str, tag_cbor_seq, rtag_cbor_seq, tag_set, rtag_set, tag_map, rtag_map, tag_text_map, rtag_text_map, tag_uuid, rtag_uuid, tag_base64url, rtag_base64url, tag_base64, rtag_base64, tag_base16, rtag_base16, tag_base64url_text, rtag_base64url_text, tag_base64_text, rtag_base64_text, lut_basic, lut_date, lut_byte_encodings, lut_typed_array } from '../../src/tags.js'

const r_std = r_any_std, decode_std = u8 => decode_with(r_std, u8)

const lut_common = Object.fromEntries([...lut_basic, ...lut_typed_array])
/** Pairs, from an object by tag number, or as they are. */
const pairs = t => t[Symbol.iterator] ? [...t] : Object.entries(t).map(([n, fn]) => [+n, fn])
const strict = { tag_error(err) { throw err } }

/** Read `item` with the converters of `table`, and otherwise as `r_any_std`. Bad content throws. */
const read = (item, table = lut_common, res = {}) => {
  const c = cbor_cursor(cat(item))
  const v = r_any_std.with({ ...strict, ...res, tag: by_tag(pairs(table)) })(c)
  r_end(c)
  return v
}
/** Read a tag of known shape: the header, then the content with `r_fn`. */
const read_known = (item, r_fn, rtag) => {
  const c = cbor_cursor(cat(item)), n = r_tag(c)
  const v = rtag(r_fn(c), n)
  r_end(c)
  return v
}
const throws_each = (fn, ErrorType, values) => {
  for (const v of values)
    assert.throws(() => fn(v), ErrorType, `${assert.show(v)} should throw ${ErrorType.name}`)
}
const NOT_TEXT = [undefined, null, 0, 1n, true, ['a'], new Tag(1, 'a'), new Uint8Array(1), {}, new URL('http://a.example/')]
const NOT_BYTES = [undefined, null, 0, 1n, 'a', [], [new Uint8Array(1)], new Tag(64, new Uint8Array(1)), {},
  new ArrayBuffer(8), new DataView(new ArrayBuffer(8)), new Uint16Array(4), new Uint8ClampedArray(8)]


//////////////////////////////////////////////////////
// Modules

export const modules = {
  'encoder.js and decoder.js re-export what is for the tags of by_tag_common, as it is'() {
    const common = ['dt_str', 'dt_epoch', 'bignum', 'uri', 'set', 'map', 'text_map', 'typed_array']
    for (const [m, names] of [
      [encoder, ['Tag', ...common.map(k => `tag_${k}`)]],
      [decoder, ['Tag', 'by_tag', 'by_tag_common', 'lut_basic', 'lut_typed_array', ...common.map(k => `rtag_${k}`)]],
    ]) {
      assert.equal(Object.keys(tags).filter(k => k in m).sort().join(), names.sort().join())
      for (const k of names) assert.ok(m[k] === tags[k], k)
    }
  },
  'bignum has no alias': () => assert.ok(!('bignum' in encoder) && !('bignum' in tags)),
  async 'the core modules export only Tag of tags.js, and share it and Simple'() {
    const core_decoder = await import('../../src/decoder_core.js')
    for (const m of [core, core_decoder]) assert.equal(Object.keys(tags).filter(k => k in m).join(), 'Tag')
    for (const k of ['Tag', 'Simple']) assert.ok(core[k] === core_decoder[k], k)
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
      assert.equal(read(w(tag_dt_str, new Date(t))).toISOString(), t)
      assert.equal(read_known(w(tag_dt_str, new Date(t)), r_text, rtag_dt_str).toISOString(), t)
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
  'content that is not text throws TypeError': () => throws_each(rtag_dt_str, TypeError, [...NOT_TEXT, [DATES[0]], [[DATES[0]]], new String(DATES[0])]),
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
      assert.equal(+read(w(tag_dt_epoch, d)), +d)
      assert.equal(+read_known(w(tag_dt_epoch, d), r_std, rtag_dt_epoch), +d)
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
      is_day(read(w(tag_date_epoch, d), lut_date), s)
      is_day(read(w(tag_date_str, d), lut_date), s)
      is_day(read_known(w(tag_date_epoch, d), r_std, rtag_date_epoch), s)
      is_day(read_known(w(tag_date_str, d), r_text, rtag_date_str), s)
      is_day(rtag_date_epoch(days), s)
      assert.expect(decode(w(tag_date_epoch, d)), new Tag(100, days))
    }
  },
  'another calendar gives the same day'() {
    const d = Temporal.PlainDate.from('1980-12-08').withCalendar('hebrew')
    is_day(read(w(tag_date_epoch, d), lut_date), '1980-12-08')
    is_day(read(w(tag_date_str, d), lut_date), '1980-12-08')
  },
  'the encoders throw TypeError for a Date, and types with a time'() {
    throws_each(v => w(tag_date_epoch, v), TypeError, [...NOT_DAY(), '1970-01-01'])
    throws_each(v => w(tag_date_str, v), TypeError, NOT_DAY())
  },
  'the first and last PlainDate, which only have an epoch form'() {
    for (const [s, days] of [['-271821-04-19', -100000001], ['+275760-09-13', 100000000]]) {
      const d = Temporal.PlainDate.from(s)
      is_day(read(w(tag_date_epoch, d), lut_date), s)
      is_day(rtag_date_epoch(days), s)
      assert.throws(() => w(tag_date_str, d), RangeError)
    }
    throws_each(s => w(tag_date_str, Temporal.PlainDate.from(s)), RangeError, ['-000001-12-31', '+010000-01-01'])
  },
  'days that are not a number throw TypeError': () =>
    throws_each(rtag_date_epoch, TypeError, [undefined, null, '0', true, [0], new Tag(1, 0), new Uint8Array(1), {}, new Date(0)]),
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
        assert.equal(read(w(tag_bignum, v)), v)
        assert.equal(read_known(w(tag_bignum, v), r_bytes, rtag_bignum), v)
      }
  },
  async 'encode and decode give any BigInt again, also in what holds it, and in streams'() {
    for (const n of [2n ** 64n - 1n, 2n ** 64n, 2n ** 64n + 1n, 2n ** 65n - 1n, 2n ** 70n, 2n ** 128n, 2n ** 8000n + 1n])
      for (const v of [n, -n, -1n - n, -2n - n]) {
        assert.equal(decode(encode(v)), v)
        assert.equal(decode(encode(Object(v))), v)
        const all = [[v, [v]], { a: v }, new Map([[v, v], [1, [v]]]), new Set([v, 1]), new Map([[v, new Set([v])]])]
        assert.expect(decode(encode(all)), all)
        assert.bytes(cat(...encode_rope(all)), assert.hex(encode(all)))
        assert.expect([...iter_decode(cat(encode(v), encode(all)))], [v, all])
        const chunks = await Array.fromAsync(aiter_encode_items(encode.enc, [v, all]))
        assert.expect(await Array.fromAsync(iter_docs(r_any, chunks)), [v, all])
      }
  },
  'decode gives a BigInt also for a small one, which encode writes without the tag'() {
    for (const [h, want, again] of [['c240', 0n, '00'], ['c340', -1n, '20'], ['c24101', 1n, '01'], ['c3420001', -2n, '21'],
      ['c24a00010000000000000000', 2n ** 64n, 'c249010000000000000000'], ['c249000000000000000001', 1n, '01'],
      ['c25f41014100ff', 256n, '190100'], ['c348ffffffffffffffff', -(2n ** 64n), '3bffffffffffffffff']]) {
      const v = decode(from_hex(h))
      assert.equal(v, want)
      assert.bytes(encode(v), again)
    }
  },
  'bad content stays a Tag with an error, and a nested tag one without, which encode writes again'() {
    for (const n of [2, 3]) {
      for (const item of [5, utf8_text('01'), array(hex_bytes('01')), map(), w(w_bighead, 0, 2n ** 63n), 'f6']) {
        const u8 = tag(n, 'string' === typeof item ? from_hex(item) : item), v = decode(u8)
        assert.ok(v instanceof Tag && n === v.tag && v.error instanceof TypeError)
        assert.bytes(encode(v), assert.hex(u8))
        assert.throws(() => decode(u8, strict), TypeError)
      }
      for (const item of [tag(2, hex_bytes('010000000000000000')), tag(64, hex_bytes('01')), tag(7, hex_bytes('01'))]) {
        const v = decode(tag(n, item), strict)
        assert.ok(v instanceof Tag && n === v.tag && !('error' in v))
      }
    }
    assert.expect(decode(from_hex('c1c249010000000000000000')), new Tag(1, 2n ** 64n)) // tag 1 does not allow it
  },
  'decode leaves them as they are without their decoders'() {
    const own = by_tag(lut_basic.filter(([n]) => n !== 2 && n !== 3), lut_typed_array)
    for (const h of ['c249010000000000000000', 'c3420001', 'c240']) {
      const v = decode(from_hex(h), { tag: own })
      assert.ok(v instanceof Tag && !('error' in v) && v.body instanceof Uint8Array)
      assert.bytes(encode(v), h)
    }
  },
  'values that fit 64 bits are plain integers, so come back as those'() {
    for (const [v, want] of [[5n, 5], [-5n, -5], [2n ** 53n, 2n ** 53n], [2n ** 64n - 1n, 2n ** 64n - 1n], [-(2n ** 64n), -(2n ** 64n)]])
      assert.equal(read(w(tag_bignum, v)), want)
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
      const item = w(tag_cbor, encode(v))
      assert.expect(read(item, { 24: rtag_cbor }), v)
      assert.expect(read_known(item, r_bytes, rtag_cbor), v)
    }
  },
  'gives the values of r_any_std, so tags as they are'() {
    for (const h of ['a10102', 'c11a514b67b0', '5f41014102ff', '7f61616162ff', '1bffffffffffffffff', 'f8ff'])
      assert.expect(rtag_cbor(from_hex(h)), decode_std(from_hex(h)))
  },
  'tags inside are left as they are, whatever the table around it'() {
    const table = { ...lut_common, 24: rtag_cbor }
    assert.expect(read(w(tag_cbor, encode([new Date(0)])), table), [new Tag(0, '1970-01-01T00:00:00.000Z')])
    assert.expect(read(w(tag_cbor, w(tag_cbor, encode(1))), table), new Tag(24, Uint8Array.of(1)))
  },
  'throws as decode does'() {
    throws_each(h => rtag_cbor(from_hex(h)), SyntaxError, ['', 'ff', '8201', '1c'])
    throws_each(h => rtag_cbor(from_hex(h)), RangeError, ['0102', '01ff', '8000'])
  },
  'an error has its position in the embedded bytes'() {
    const err = assert.throws(() => read(array(1, 2, w(tag_cbor, from_hex('8201'))), { 24: rtag_cbor }), SyntaxError)
    assert.equal(err.i0, 2)
  },
  'content that is not bytes throws TypeError': () => throws_each(rtag_cbor, TypeError, NOT_BYTES),
}

export const cbor_seq = {
  'round trip'() {
    for (const list of [[], [1], [1, 'a', [1, [2, null]], new Map([[1, 'a']]), Uint8Array.of(1, 2)]]) {
      const item = w(tag_cbor_seq, cat(...list.map(v => encode(v))))
      assert.expect(read(item, { 63: rtag_cbor_seq }), list)
      assert.expect(read_known(item, r_bytes, rtag_cbor_seq), list)
    }
  },
  'tags inside are left as they are, but for a reader of your own'() {
    const u8 = w(tag_cbor_seq, encode(new Date(0)))
    assert.expect(rtag_cbor_seq(encode(new Date(0))), [new Tag(0, '1970-01-01T00:00:00.000Z')])
    const r_mine = r_any_std.with({ tag: by_tag(lut_basic, [[63, u8 => [...iter_decode_with(r_mine, u8)]]]) })
    assert.expect(decode_with(r_mine, u8), [new Date(0)])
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
      const item = w(tag_set, new Set(items), encode.enc)
      is_set(read(item), items)
      is_set(read_known(item, r_std, rtag_set), items)
    }
  },
  'the item encoder is given only the item'() {
    const calls = []
    w(tag_set, new Set(['a']), (c, v, more) => { calls.push([v, more]); w_int(c, 0) })
    assert.expect(calls, [['a', undefined]])
  },
  'as an entry of obj_types'() {
    const v = new Set([new Set(), 1]), using = (m, entry) => m.bind_encoder({ __proto__: m.by_typenames, obj_types: [...m.obj_types, entry] }, m.encode_with)
    for (const enc of [encode, using(core, [Set, tag_set])]) assert.bytes(enc(v), 'd9010282d901028001')
    for (const enc of [core.encode, using(encoder, [Set, w_array])]) assert.bytes(enc(v), '828001')
  },
  'comes back from encode, at every level'() {
    const v = new Set([1, 'a', new Set([new Date(0)]), { b: new Set() }, new Map([[new Set([2]), [new Set()]]])])
    assert.expect(decode(encode(v)), v)
    is_set(decode(encode(v)), [...v])
  },
  'items that JavaScript cannot tell apart are merged, but objects are not'() {
    for (const [h, items] of [['820101', [1]], ['836161016161', ['a', 1]], ['8201f93c00', [1]], ['8200f98000', [0]], ['82f6f6', [null]],
      ['8241014101', [Uint8Array.of(1), Uint8Array.of(1)]], ['8281018101', [[1], [1]]]])
      is_set(rtag_set(decode(from_hex(h))), items)
  },
  'content that is not an array throws TypeError': () =>
    throws_each(rtag_set, TypeError, [undefined, null, 0, 'ab', new Uint8Array(1), {}, new Map(), new Set(), new Tag(258, []), new Simple(1)]),
}


//////////////////////////////////////////////////////
// Maps with keys of any type

const is_map = (got, entries) => {
  assert.ok(got instanceof Map)
  assert.expect([...got], entries)
}
const encode_maps = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Map, tag_map]] }, encode_with)
export const any_map = {
  'round trip'() {
    for (const entries of [[], [[1942, 'v1'], ['k2', 'v2'], [[1, 2, 3], 'v3']], [['k1', 'v1'], ['k2', 'v2']], [[1, 'a'], ['1', 'b'], [null, []]]]) {
      const item = w(tag_map, new Map(entries), encode.enc)
      is_map(read(item), entries)
      is_map(read_known(item, r_std, rtag_map), entries)
    }
  },
  'the encoders are given only the key or the value'() {
    const calls = [], fn = name => (c, v, more) => { calls.push([name, v, more]); w_int(c, 0) }
    w(tag_map, new Map([['a', 'b']]), fn('k'), fn('v'))
    w(tag_map, new Map([['a', 'b']]), fn('both'))
    assert.expect(calls, [['k', 'a'], ['v', 'b'], ['both', 'a'], ['both', 'b']].map(z => [...z, undefined]))
  },
  'as an entry of obj_types, for keys and values too'() {
    assert.bytes(encode_maps(new Map([[1, new Map()], [new Map([[2, 3]]), { a: new Map() }]])),
      'd90103a2' + '01d90103a0' + 'd90103a10203' + 'a16161d90103a0')
    const m = new Map()
    m.set('a', [m])
    assert.throws(() => encode_maps(m), TypeError) // a cycle
  },
  'encode writes a Map without the tag': () => assert.bytes(encode(new Map([[1, 2]])), 'a10102'),
  'gives the same Map, with its as_obj and dups'() {
    const m = new Map([[1, 2]])
    assert.ok(rtag_map(m) === m)
    const v = decode(from_hex('d90103a2616102616103'))
    assert.expect(v.dups, [['a', 2], ['a', 3]])
    assert.expect(v.as_obj(), { a: 3 })
  },
  'decode gives a Map with the tag, also with only text keys, but not for one inside it without'() {
    assert.expect(decode(from_hex('d90103a201d90103a0' + '02a0')), new Map([[1, new Map()], [2, {}]]))
    assert.expect(decode(from_hex('d90103a26162016161a1616102')), new Map([['b', 1], ['a', { a: 2 }]]))
    is_map(decode(from_hex('d90103a2616201613102')), [['b', 1], ['1', 2]]) // in order
  },
  'as an entry of obj_types, keeps every Map a Map, in one pass'() {
    const v = [new Map(), new Map([['a', new Map([['b', {}]])]]), { a: new Map() }]
    assert.expect(decode(encode_maps(v)), v)
    assert.expect(decode(encode(v)), [{}, { a: { b: {} } }, { a: {} }])
  },
  'content that is not a map throws TypeError, and is left by decode'() {
    throws_each(rtag_map, TypeError, [undefined, null, 0, 1n, true, 'ab', new Uint8Array(1), new Set(), new WeakMap(), {}, { a: 1 },
      [], [['a', 1]], new Tag(259, new Map())])
    for (const h of ['d9010301', 'd9010380'])
      assert.ok(decode(from_hex(h)).error instanceof TypeError)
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
    for (const entries of [[], [['a', 1], ['', null]], [['b', [1]], ['a', 'x']], [['constructor', 1], ['prototype', 2], ['toString', 3], ['__proto', 4]]]) {
      const item = w(tag_text_map, new Map(entries), encode.enc)
      is_object(read(item), entries)
      is_object(read_known(item, r_std, rtag_text_map), entries)
    }
  },
  'is the same function in encoder.js and tags.js'() {
    assert.ok(tag_text_map === encoder.tag_text_map)
  },
  'the value encoder is given only the value'() {
    const calls = []
    w(tag_text_map, { a: 'b' }, (c, v, more) => { calls.push([v, more]); w_int(c, 0) })
    assert.expect(calls, [['b', undefined]])
  },
  'a key __proto__ throws TypeError, as one that is repeated, and is left by decode'() {
    assert.throws(() => rtag_text_map(new Map([['a', 1], ['__proto__', { admin: true }]])), TypeError)
    const key = '695f5f70726f746f5f5f', chunks = '7f625f5f6770726f746f5f5fff' // the second joins to the same
    for (const k of [key, chunks]) for (const h of [`a1${k}01`, `a2616102${k}01`, `bf${k}01ff`]) {
      for (const [n, v] of [[1, decode(from_hex('d90113' + h))], [2, decode(from_hex('a16162d90113' + h)).b]]) {
        assert.ok(v instanceof Tag && 275 === v.tag && v.error instanceof TypeError, `${n} ${h}`)
        assert.ok(v.body instanceof decoder.CBORMap && 1 === v.body.get('__proto__') && !('dups' in v.body))
      }
      assert.throws(() => decode(from_hex('d90113' + h), strict), TypeError)
    }
  },
  'integer-like keys move to the front'() {
    is_object(rtag_text_map(decode_std(from_hex('a2616201613102'))), [['1', 2], ['b', 1]])
  },
  'a key that is repeated throws TypeError'() {
    for (const h of ['a3616201613102616203', 'a2616101616101'])
      for (const r_fn of [r_any, r_std]) assert.throws(() => rtag_text_map(decode_with(r_fn, from_hex(h))), TypeError)
    is_object(rtag_text_map(decode_std(from_hex('a16161a2616101616102'))), [['a', new Map([['a', 2]])]]) // only this map
  },
  'only this map is converted'() {
    assert.expect(rtag_text_map(decode_std(from_hex('a16161a1616201'))), { a: new Map([['b', 1]]) })
  },
  'decode gives an object with the tag or without, and as an entry of obj_types it is written again'() {
    const v = { a: { b: 1 }, c: {} }, enc = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Object, tag_text_map]] }, encode_with)
    assert.bytes(encode(v), 'a26161a16162016163a0')
    assert.bytes(enc(v), 'd90113a26161d90113a16162016163d90113a0')
    for (const u8 of [encode(v), enc(v)]) {
      assert.expect(decode(u8), v)
      assert.bytes(enc(decode(u8)), assert.hex(enc(v)))
    }
  },
  'a key that is not text throws TypeError, and is left by decode'() {
    for (const k of [1, 1n, null, undefined, true, ['a'], Uint8Array.of(1)]) {
      assert.throws(() => rtag_text_map(new Map([['a', 1], [k, 1]])), TypeError)
    }
    const v = decode(from_hex('d90113a2616101016162'))
    assert.expect(v.body, new Map([['a', 1], [1, 'b']]))
    assert.ok(v.error instanceof TypeError)
  },
  'content that is not a map throws TypeError': () =>
    throws_each(rtag_text_map, TypeError, [undefined, null, 0, 1n, true, 'ab', new Uint8Array(1), new Set(['ab']), new Date(0),
      new Tag(6, new Map()), new Simple(1), ['ab', 'cd'], [['a']], [['a', 1, 2]], [null], [1], [], [['a', 1]], {}, { a: 1 }, Object.create(null)]),
}


//////////////////////////////////////////////////////
// UUIDs

const UUID = 'f81d4fae-7dec-11d0-a765-00a0c91e6bf6' // of RFC 9562
export const uuid = {
  'round trip'() {
    for (const s of [UUID, '00000000-0000-0000-0000-000000000000', 'ffffffff-ffff-ffff-ffff-ffffffffffff']) {
      assert.equal(read(w(tag_uuid, s), { 37: rtag_uuid }), s)
      assert.equal(read(w(tag_uuid, s.toUpperCase()), { 37: rtag_uuid }), s)
      assert.equal(read_known(w(tag_uuid, s), r_bytes, rtag_uuid), s)
    }
  },
  'decode leaves it as it is, unless it is added by hand'() {
    const u8 = w(tag_uuid, UUID), z = decode(u8)
    assert.expect(z, new Tag(37, from_hex(UUID.replaceAll('-', ''))))
    const r_mine = r_any_std.with({ tag: by_tag(lut_basic, [[37, rtag_uuid]]) })
    assert.equal(decode_with(r_mine, u8), UUID)
  },
  'any other text throws RangeError': () =>
    throws_each(v => w(tag_uuid, v), RangeError, ['', UUID.replaceAll('-', ''), `{${UUID}}`, `urn:uuid:${UUID}`, UUID + '\n', ' ' + UUID, UUID.slice(1),
      UUID + '0', UUID.replace('f', 'g'), 'f81d4fae7-dec-11d0-a765-00a0c91e6bf6', UUID.replace('-', '_')]),
  'what is not text throws TypeError': () => throws_each(v => w(tag_uuid, v), TypeError, [...NOT_TEXT, [UUID], new String(UUID)]),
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
      for (const [item, r_fn, rtag, n, want] of [
        [w(tag_base64url, u8), r_bytes, rtag_base64url, 21, unpadded(b64)], [w(tag_base64, u8), r_bytes, rtag_base64, 22, b64],
        [w(tag_base16, u8), r_bytes, rtag_base16, 23, b16],
        [w(tag_base64url_text, unpadded(b64)), r_text, rtag_base64url_text, 33, u8], [w(tag_base64_text, b64), r_text, rtag_base64_text, 34, u8]]) {
        assert.expect(read(item, lut_byte_encodings), want)
        assert.expect(read_known(item, r_fn, rtag), want)
        assert.equal(r_tag(cbor_cursor(cat(item))), n)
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
    const z = decode_with(r_any_std.with({ tag: by_tag(lut_byte_encodings) }), w(tag_base64_text, 'Zh'))
    assert.expect(z, Uint8Array.of(0x66))
  },
  'content of the wrong type throws TypeError'() {
    for (const rtag of [rtag_base64url, rtag_base64, rtag_base16]) throws_each(rtag, TypeError, NOT_BYTES)
    for (const rtag of [rtag_base64url_text, rtag_base64_text]) throws_each(rtag, TypeError, [...NOT_TEXT, new String('Zm9v')])
  },
  'for every Uint8Array, by obj_types, and by w_array'() {
    for (const [fn, h] of [[tag_base64url, 'd5420102'], [tag_base64, 'd6420102'], [tag_base16, 'd7420102']]) {
      const enc = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Uint8Array, fn]] }, encode_with)
      assert.bytes(enc(Uint8Array.of(1, 2)), h)
      assert.bytes(enc([Uint8Array.of(1, 2)]), '81' + h)
      assert.bytes(w(w_array, [Uint8Array.of(1, 2), Uint8Array.of(1, 2)], fn), '82' + h + h)
    }
  },
  'decode leaves them as they are, unless lut_byte_encodings is added'() {
    for (const [h, n, body] of [['d54101', 21, Uint8Array.of(1)], ['d64101', 22, Uint8Array.of(1)], ['d74101', 23, Uint8Array.of(1)],
      ['d821624151', 33, 'AQ'], ['d8226441513d3d', 34, 'AQ==']])
      assert.expect(decode(from_hex(h)), new Tag(n, body))
    const r_mine = r_any_std.with({ tag: by_tag(lut_basic, lut_byte_encodings) })
    assert.expect(decode_with(r_mine, from_hex('85d541ffd641ffd741ffd821625f77d822642f773d3d')),
      ['_w', '/w==', 'FF', Uint8Array.of(255), Uint8Array.of(255)])
  },
  'around an array is an error, and the content is left'() {
    const z = decode_with(r_any_std.with({ tag: by_tag(lut_byte_encodings) }), cat(w(w_tag, 22), w(w_array, [FB], w_bytes)))
    assert.expect(z.body, [FB])
    assert.ok(z.error instanceof TypeError)
  },
}


//////////////////////////////////////////////////////
// URIs

export const uri = {
  'round trip'() {
    for (const s of ['http://a.example/b?c=%20#d', 'urn:isbn:0451450523', 'mailto:a@a.example']) {
      for (const v of [s, new URL(s)]) {
        const u = read(w(tag_uri, v))
        assert.ok(u instanceof URL)
        assert.equal(u.href, s)
        assert.equal(read_known(w(tag_uri, v), r_text, rtag_uri).href, s)
      }
    }
  },
  'is normalized': () => assert.equal(rtag_uri('HTTP://a.example').href, 'http://a.example/'),
  'text that is not an absolute URL throws TypeError': () =>
    throws_each(rtag_uri, TypeError, ['', 'banana', '/a', '//a.example/', 'http://']),
  'content that is not text throws TypeError, also a URL, and an array that would convert': () =>
    throws_each(rtag_uri, TypeError, [...NOT_TEXT, ['http://a.example/'], new String('http://a.example/')]),
  'nested tags parse the URL once, whatever the depth, also with arrays between'() {
    const depth = 1e4, s = 'http://a.example/'.padEnd(1e5, 'b'), u8 = cat(new Uint8Array(2 * depth).map((_, i) => i & 1 ? 32 : 0xd8), utf8_text(s))
    const own = globalThis.URL
    let calls = 0, v
    globalThis.URL = class extends own { constructor(...args) { calls++; super(...args) } }
    try { v = decode(u8) } finally { globalThis.URL = own }
    assert.equal(calls, 1)
    for (let i = 1; i < depth; i++) {
      if (!(v instanceof Tag) || 'error' in v) assert.fail(`converted at ${i}`)
      v = v.body
    }
    assert.equal(v.href, s)
    assert.ok(decode(cat(w(w_tag, 32), array(utf8_text(s), tag(32, utf8_text(s))))).error instanceof TypeError)
  },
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
        is_typed(read(w(tag_typed_array, v)), T, [...v])
        is_typed(read_known(w(tag_typed_array, v), r_bytes, rtag_typed_array), T, [...v])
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
  'a view where it can be, else a copy with a buffer of its own, and the input is unchanged'() {
    for (const [T, be, le, values, h] of TYPES) for (const n of new Set([be, le])) for (let offset = 0; offset < 17; offset++) {
      const size = T.BYTES_PER_ELEMENT, is_host = size < 2 || n === (LE ? le : be), what = `${T.name} ${n} at ${offset}`
      for (const part of [u8 => u8, u8 => u8.subarray(size), u8 => u8.subarray(0, 0)]) {
        const u8 = part(at_offset(n === be ? from_hex(h) : swapped(from_hex(h), size), offset)), whole = new Uint8Array(u8.buffer), before = whole.slice()
        const v = rtag_typed_array(u8, n)
        assert.equal(v.byteLength, u8.length)
        assert.expect(whole, before)
        assert.equal(v.buffer === u8.buffer, is_host && u8.byteOffset % size === 0, what)
        if (v.buffer === u8.buffer) assert.equal(v.byteOffset, u8.byteOffset, what)
        else assert.ok(v.byteOffset === 0 && v.buffer.byteLength === u8.length, what)
        // slice() is a copy always
        v.slice().fill(values[0])
        assert.expect(whole, before)
      }
    }
  },
  'a plain view of a Buffer'() {
    if (!globalThis.Buffer) return
    for (const [n, T] of [[64, Uint8Array], [LE ? 69 : 65, Uint16Array]]) {
      const buf = Buffer.from(new ArrayBuffer(16), 4, 4), v = rtag_typed_array(buf, n)
      is_typed(v, T, Array(4 / T.BYTES_PER_ELEMENT).fill(0))
      assert.ok(v.buffer === buf.buffer && v.byteOffset === 4)
      const copy = v.slice()
      buf.fill(1)
      assert.ok(v[0] > 0 && copy[0] === 0)
    }
  },
  'through decode: a view of the input, or of the joined chunks'() {
    const u8 = from_hex('82d8484201fe' + 'd8485f410141feff'), [a, b] = decode(u8)
    is_typed(a, Int8Array, [1, -2])
    is_typed(b, Int8Array, [1, -2])
    assert.ok(a.buffer === u8.buffer && a.byteOffset === 4)
    assert.ok(b.buffer !== u8.buffer && b.buffer.byteLength === 2)
  },
  'nested tag 64 copies nothing, whatever the depth'() {
    const depth = 1e5, u8 = cat(new Uint8Array(2 * depth).map((_, i) => i & 1 ? 64 : 0xd8), hex_bytes('010203'))
    let v = decode(u8), n = 1
    for (; v instanceof Tag; n++) v = v.body
    assert.equal(n, depth)
    is_typed(v, Uint8Array, [1, 2, 3])
    assert.ok(v.buffer === u8.buffer && v.byteOffset === u8.length - 3)
  },
  'the bits of a NaN are kept, in either order'() {
    const u8 = from_hex('7fa0000100000000')
    const bits = v => assert.hex(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))
    assert.equal(bits(rtag_typed_array(u8, 81)),
      assert.hex(LE ? swapped(u8, 4) : u8))
    assert.equal(bits(rtag_typed_array(u8, 85)),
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
    for (const result of [null, undefined, 0, false, 'a']) {
      const calls = [], fn = (...args) => { calls.push(args); return result }
      for (const t of [{ 7: fn }, new Map([[7, fn]]), [[7, fn]]])
        assert.equal(read(tag(7, utf8_text('a')), t), result)
      assert.expect(calls, [['a', 7], ['a', 7], ['a', 7]])
    }
  },
  'a tag that is not in the table stays as it is, and is not an error'() {
    for (const t of [{}, { 6: rtag_uri }, new Map(), [], Object.create(null)])
      assert.expect(read(tag(7, utf8_text('a')), t), new Tag(7, 'a'))
    const z = new Tag(7, 'a')
    assert.ok(by_tag()(z) === z && by_tag()(z, () => assert.fail('called')) === z)
    assert.equal(Object.keys(z).join(), 'tag,body')
  },
  'tags in an array or map in the content are converted before'() {
    const add = (v, n) => `${n}(${v})`
    for (const t of [{ 1: add, 3: add }, new Map([[1, add], [3, add]])]) {
      assert.equal(read(tag(1, array(tag(3, array(tag(1, 5))))), t), '1(3(1(5)))')
      assert.expect(read(tag(2, array(tag(3, 5), map(tag(1, 6), 7))), t), new Tag(2, ['3(5)', new Map([['1(6)', 7]])]))
    }
  },
  'a tag directly around another stays a Tag, with what that gave, and is not an error'() {
    for (const [h, want] of [
      ['d820d82068' + '687474703a2f2f61', new Tag(32, new URL('http://a'))], ['c1c105', new Tag(1, new Date(5000))], ['c1c1c105', new Tag(1, new Tag(1, new Date(5000)))],
      ['c1d9010281c105', new Tag(1, new Set([new Date(5000)]))], ['d90103d90103a0', new Tag(259, new Map())], ['d90113d90103a0', new Tag(275, new Map())],
      ['d90102d901028101', new Tag(258, new Set([1]))], ['d9d9f7d90113a0', new Tag(55799, {})], ['d903e9d903e905', new Tag(1001, new Tag(1001, 5))],
      ['81c1c105', [new Tag(1, new Date(5000))]], ['a1c1c1050a', new Map([[new Tag(1, new Date(5000)), 10]])],
    ]) assert.expect(decode(from_hex(h), { tag_error: () => assert.fail('called') }), want)
    const v = decode(from_hex('c0c06161')), calls = [] // bad content is an error of the innermost only
    assert.ok(!('error' in v) && v.body.error instanceof RangeError)
    assert.expect(decode(from_hex('c1c06161'), { tag_error: (err, z) => { calls.push(z); return 'x' } }), new Tag(1, 'x'))
    assert.expect(calls, [new Tag(0, 'a')])
  },
  // so none can be called for each of many tags on what others gave, which could take long, or grow
  'also with every decoder in the table, in pairs and triples'() {
    const all = [...lut_basic, ...lut_date, ...lut_byte_encodings, ...lut_typed_array, [24, rtag_cbor], [37, rtag_uuid], [63, rtag_cbor_seq], [55799, rtag_self_describe]]
    let calls = 0
    const r = r_any.with({ tag: by_tag(all.map(([n, fn]) => [n, (...args) => { calls++; return fn(...args) }])) })
    const items = ['05', '4101', '50' + '01'.repeat(16), '48' + '00'.repeat(8), '6161', '644151' + '4944', '80', 'a0', 'a1616101'].map(from_hex)
    const numbers = all.map(([n]) => n)
    for (const a of numbers) for (const item of items) {
      const one = tag(a, item), v = decode_with(r, one)
      for (const b of numbers) {
        calls = 0
        const two = decode_with(r, tag(b, one)), three = decode_with(r, tag(a, tag(b, one)))
        assert.equal(calls, 2)
        if (!(two instanceof Tag && two.tag === b && !('error' in two) && three.body instanceof Tag && three.body.tag === b)) assert.fail(`${b} around ${a}`)
        if (!assert.same(two.body, v)) assert.fail(`${b} around ${a}, body`)
      }
    }
  },
  'a tag given by hand is converted, unless nested says that it was around another'() {
    const fn = by_tag(lut_basic), z = new Tag(1, 5)
    assert.expect(fn(z), new Date(5000))
    assert.ok(fn(z, undefined, true) === z && !('error' in z))
    assert.equal(rtag_uri(decode(from_hex('d820d82068687474703a2f2f61')).body.href).href, 'http://a/')
  },
  'several tables: the last wins, and they are copied'() {
    const a = [[7, () => 'a'], [8, () => 'a']], b = [[8, () => 'b']], fn = by_tag(a, b, [])
    a.length = b.length = 0
    assert.equal([7, 8].map(n => fn(new Tag(n, 0))).join(), 'a,b')
  },
  'a tag number above 2**53 - 1 is a bigint'() {
    for (const n of [2n ** 53n, 2n ** 64n - 1n]) {
      const item = [w(w_bighead, 6, n), 5]
      assert.expect(read(item, [[n, (v, n) => [v, n]]]), [5, n])
      assert.expect(read(item), new Tag(n, 5))
    }
    assert.expect(read([w(w_tag, 2 ** 53 - 1), 5], [[2 ** 53 - 1, () => 'found']]), 'found')
  },
  'is the same Tag from every module': () => assert.ok(tags.Tag === decoder.Tag),
  'tags inside one that stays are converted'() {
    assert.expect(decode(tag(6, array(tag(1, 5), tag(7, tag(64, hex_bytes('05')))))), new Tag(6, [new Date(5000), new Tag(7, Uint8Array.of(5))]))
    assert.expect(decode(map(tag(1, 5), tag(258, array(tag(275, map(utf8_text('a'), tag(259, map()))))))),
      new Map([[new Date(5000), new Set([{ a: new Map() }])]]))
  },
  'with other parts of a res': () =>
    assert.expect(read(map(utf8_text('a'), tag(7, 1)), { 7: v => -v }, { text: null }), new Map([['a', -1]])),
  'in scan'() {
    const es = [...scan(r_any, tag(1, 5))]
    assert.expect(es, [{ maj: 'tag0', i0: 0, i1: 1, z: [5], n: 1 }, { maj: 'uint', i0: 1, i1: 2, v: 5 }, { maj: 'tag', i0: 0, i1: 2, v: new Date(5000) }])
  },
  'in scan, with tag_error'() {
    const last = kw => [...scan(r_any.with(kw), from_hex('82c16161c1f6'))].at(-1).v
    assert.expect(last({ tag_error: (err, z) => [err instanceof TypeError, z.body] }), [[true, 'a'], [true, null]])
    assert.throws(() => last(strict), TypeError)
    assert.ok(last()[0].error instanceof TypeError)
  },
  'r_any_std converts none, and decode does'() {
    const u8 = tag(1, 5)
    assert.expect(r_any_std(cbor_cursor(u8)), new Tag(1, 5))
    assert.expect(decode(u8), new Date(5000))
    assert.expect(decode(u8, { tag: z => z }), new Tag(1, 5))
  },
}

// A date that is not one, in the middle, also as a key; then more
const BAD_INSIDE = array(1, tag(0, utf8_text('banana')), map(tag(64, 5), tag(1, 5)), tag(6, 7))
const mine = new Error('mine')
// Tag.tag_decode
export const by_hand = {
  'converts a tag directly around another, by the decoder of the table'() {
    for (const [h, want] of [['d90103d90103a10102', new Map([[1, 2]])], ['d90113d90103a1616102', { a: 2 }], ['d840d8404101', Uint8Array.of(1)], ['d845d840420100', Uint16Array.of(1)]]) {
      const v = decode(from_hex(h)), { tag: n, body } = v
      for (let i = 0; i < 2; i++) assert.expect(v.tag_decode(), want) // also again
      assert.ok(v.tag === n && v.body === body && 'tag,body' === Object.keys(v).join())
    }
    assert.throws(() => decode(from_hex('c1c105')).tag_decode(), TypeError) // around a Date
    assert.throws(() => decode(from_hex('d820d82068687474703a2f2f61')).tag_decode(), TypeError) // around a URL
  },
  'calls the decoder only then, for one level, with the body and the tag number'() {
    const calls = [], fn = (...args) => { calls.push(args); return `got ${args[1]}` }
    const depth = 1e4, u8 = cat(new Uint8Array(depth).fill(0xc7), 5), r = r_any.with({ tag: by_tag([[7, fn]]) })
    const outer = decode_with(r, u8)
    assert.expect(calls.splice(0), [[5, 7]]) // the innermost, while reading
    let v = outer, n = 0
    for (; v.body instanceof Tag; n++) v = v.body
    assert.equal(n, depth - 2)
    assert.equal(calls.length, 0)
    for (let i = 0; i < 2; i++) {
      assert.equal(v.tag_decode(), 'got 7')
      assert.expect(calls.splice(0), [['got 7', 7]])
    }
    assert.equal(outer.tag_decode(), 'got 7')
    assert.ok(1 === calls.length && calls[0][0] === outer.body && outer.body.body instanceof Tag)
  },
  'throws again for bad content, each time, with the error the same'() {
    for (const [h, ErrorType] of [['c06161', RangeError], ['c16161', TypeError], ['d90113a2616101616102', TypeError]]) {
      const v = decode(from_hex(h)), { error } = v
      for (let i = 0; i < 2; i++) assert.throws(() => v.tag_decode(), ErrorType)
      assert.ok(v.error === error)
    }
    const v = decode(from_hex('c06161'))
    v.body = '1970-01-01T00:00:00Z' // the content as it is now
    assert.expect(v.tag_decode(), new Date(0))
  },
  'gives the Tag itself without a decoder'() {
    for (const v of [new Tag(1, 5), decode(from_hex('c605')), decode_std(from_hex('c105')), decode(from_hex('c105'), { tag: z => z }), decode(from_hex('c6c605'))])
      assert.ok(v.tag_decode() === v)
  },
  'throws again on a Tag that tag_error was given, and may give back'() {
    const seen = []
    const [v] = decode(from_hex('81c06161'), { tag_error(err, z) { seen.push(assert.throws(() => z.tag_decode(), RangeError)); return z } })
    assert.ok(v instanceof Tag && !('error' in v) && 1 === seen.length)
    for (let i = 0; i < 2; i++) assert.throws(() => v.tag_decode(), RangeError)
  },
  'by the method of Tag, for a tag function that chooses the table'() {
    const by = new Map([[1, rtag_dt_epoch], [7, v => [v]]]), kw = { tag: (z, ...args) => z.by_tag(by, ...args) }
    assert.expect(decode(from_hex('82c1056161'), kw), [new Date(5000), 'a'])
    const [a, b, c] = decode(from_hex('83c7c105c16161c001'), kw)
    assert.expect([a, a.tag_decode()], [new Tag(7, new Date(5000)), [new Date(5000)]])
    assert.ok(b.error instanceof TypeError && c.tag_decode() === c && !('error' in c))
    assert.equal(decode(from_hex('c16161'), { ...kw, tag_error: () => 'x' }), 'x')
    const z = new Tag(1, 5) // the last table counts
    assert.ok(z.by_tag(new Map([[1, () => 'a']])) === 'a' && z.tag_decode() === 'a')
    assert.ok(z.by_tag(new Map) === z && z.tag_decode() === z)
  },
  'is not seen by structuredClone, which gives a plain object, nor by JSON and encode'() {
    const nested = decode(from_hex('c1c105')), bad = decode(from_hex('c06161'))
    const [a, b] = structuredClone([nested, bad])
    assert.ok(![a, b].some(v => v instanceof Tag || 'tag_decode' in v))
    assert.expect(a, { tag: 1, body: new Date(5000) })
    assert.ok('tag,body,error' === Object.keys(b).join() && 0 === b.tag && 'a' === b.body && b.error instanceof RangeError)
    assert.equal(JSON.stringify(nested), '{"tag":1,"body":"1970-01-01T00:00:05.000Z"}')
    assert.bytes(encode(bad), 'c06161')
    assert.bytes(encode(decode(from_hex('d90103d90103a0'))), 'd90103a0')
    assert.bytes(encode(a).subarray(0, 5), 'a263746167') // so a copy is written as an object
  },
}

export const bad_content = {
  'the tag stays, with the error, and the rest is there'() {
    const [one, bad, m, six] = decode(BAD_INSIDE), [[k, v]] = m
    assert.equal(one, 1)
    assert.ok(bad instanceof Tag && bad.error instanceof RangeError && k.error instanceof TypeError)
    assert.expect([bad.tag, bad.body, k.tag, k.body, v], [0, 'banana', 64, 5, new Date(5000)])
    assert.expect(six, new Tag(6, 7))
    assert.ok(!('error' in six))
  },
  'the error is what the decoder threw, whatever it is'() {
    for (const thrown of [mine, 'text', null, undefined, 0]) {
      const z = new Tag(7, 1), got = by_tag([[7, () => { throw thrown }]])(z)
      assert.ok(got === z && 'error' in z && z.error === thrown)
      assert.equal(by_tag([[7, () => { throw thrown }]])(new Tag(7, 1), err => [err])[0], thrown)
    }
  },
  'tag_error is called once, with the error and the Tag, and what it gives is used'() {
    for (const result of ['a', null, undefined, 0, new Tag(5, 5)]) {
      const calls = []
      const got = decode(BAD_INSIDE, { tag_error: (...args) => { calls.push(args); return result } })
      assert.equal(calls.length, 2)
      const [[err, z, ...more], [, k]] = calls
      assert.ok(err instanceof RangeError && z instanceof Tag && !more.length && !('error' in z))
      assert.expect([z, k], [new Tag(0, 'banana'), new Tag(64, 5)])
      assert.expect(got, [1, result, 'string' === typeof result ? { a: new Date(5000) } : new Map([[result, new Date(5000)]]), new Tag(6, 7)])
    }
  },
  'tag_error can give the Tag itself, with no error': () =>
    assert.expect(decode(from_hex('c06161'), { tag_error: (err, z) => z }), new Tag(0, 'a')),
  'tag_error that throws refuses the document'() {
    const strict = { tag_error(err) { throw err } }
    assert.throws(() => decode(BAD_INSIDE, strict), RangeError)
    assert.throws(() => [...iter_decode(from_hex('c16161'), strict)], TypeError)
    assert.ok(mine === assert.throws(() => decode(BAD_INSIDE, { tag_error() { throw mine } })))
    assert.expect(decode(from_hex('82c105c601'), strict), [new Date(5000), new Tag(6, 1)]) // a tag not known is not an error
  },
  'null and undefined are as no tag_error'() {
    for (const tag_error of [null, undefined]) assert.ok(decode(from_hex('c06161'), { tag_error }).error instanceof RangeError)
  },
  'a tag of your own replaces the use of tag_error'() {
    assert.expect(decode(from_hex('c06161'), { tag: z => z.body, tag_error: () => assert.fail('called') }), 'a')
  },
  'a tag with bad content inside another is its content'() {
    for (const h of ['c6c06161', 'c1c06161']) {
      const v = decode(from_hex(h))
      assert.ok(!('error' in v) && v.body.error instanceof RangeError && 'a' === v.body.body)
    }
  },
  'the error is not written by encode'() {
    for (const h of ['c06161', 'c6c06161', 'd90113a2616101616102', 'd9010301', 'c1a16161c06161', 'd84143010203']) {
      if (!h.startsWith('d90113')) assert.bytes(encode(decode(from_hex(h))), h) // that has a map with dups
      const z = new Tag(6, 1)
      z.error = mine
      assert.bytes(encode([z]), '81c601')
    }
  },
  'a map with keys that are repeated is bad content for tag 275, and has them in the body'() {
    const z = decode(from_hex('d90113a2616101616102'))
    assert.ok(z.error instanceof TypeError)
    assert.expect(z.body.dups, [['a', 1], ['a', 2]])
  },
}

// Bytes that must come back the same, when every tag stays a Tag: with a decoder, without one,
// with bad content, nested, as a key, and tag numbers of each size
const REENCODED = ['e0', 'e5', 'f3', 'f820', 'f8ff', 'c6e5', 'd90102e5', 'd9010281e5', 'd90113a16161f8ff', 'a1e5f8ff', 'a2e500e501', '82e5e5', 'c1f820', 'c100', 'c074323031332d30332d32315432303a30343a30305a', 'c249010000000000000000', 'c24101', 'd81845' + '6449455446',
  'c6f6', 'd9d9f7c100', 'c06161', 'd84143010203', 'd9010282c100c6c101', 'a2c10001c100a16161c101', '82d84044010203' + '0405',
  'da0001000000',
  'd54101', 'd64101', 'd7426869', 'd58241014102', 'd760', 'd821624151', 'd8226441513d3d', 'd8226141', 'd8214101',
  'd90113a0', 'd90113a1616101', 'd90113a16161d90113a1616201', 'd90113a16161c100', 'd9011301', 'd90113d90113a0', 'd90113f6', 'd90113f7', 'db0020000000000000c100', 'dbffffffffffffffff82c10040']
// With values in place of the tags: which come back the same, and what others become
const EPOCH = '7818' + assert.hex(utf8_text('1970-01-01T00:00:00.000Z')).slice(4)
const REENCODED_VALUES = {
  'e5': 'e5', 'f8ff': 'f8ff', 'c6e5': 'c6e5', 'd90102e5': 'd90102e5', 'd9010281e5': 'd9010281e5', 'd90113a16161f8ff': 'a16161f8ff', 'a1e5f8ff': 'a1e5f8ff', 'a2e500e501': 'a2e500e501', 'c1f820': 'c1f820',
  'c06161': 'c06161', 'c6f6': 'c6f6', 'd84143010203': 'd84143010203', 'd9010301': 'd9010301', 'd54101': 'd54101', 'dbffffffffffffffff8140': 'dbffffffffffffffff8140',
  'c249010000000000000000': 'c249010000000000000000', 'd90113a16161d90113a1616201': 'a16161a1616201', 'd84842ff01': 'd84842ff01',
  'c100': 'c0' + EPOCH, 'c6c100': 'c6c0' + EPOCH, 'c24101': '01', 'c6c24101': 'c601', 'c34a00010000000000000000': 'c349010000000000000000', 'd8404101': '4101',
  'd901028101': 'd901028101', 'd90103a10102': 'a10102', 'd90102d901028101': 'd90102d901028101', 'c6d9010280': 'c6d9010280',
  // directly in a tag that stays, 275 is lost, as 259 is
  'd9d9f7d90113a1616101': 'd9d9f7a1616101', 'd9d9f7c6d90113a0': 'd9d9f7c6a0', 'd90103d90113a0': 'd90103a0',   'c6d90113a1616101': 'c6a1616101', 'c6d90103a1616101': 'c6a1616101', 'c681d90113a1616101': 'c681a1616101', 'd90113d90113a0': 'd90113a0',
}
/** Every tag as a Tag. */
const keep = u8 => decode(u8, { tag: z => z })
export const reencode = {
  ...Object.fromEntries(REENCODED.map(h => [h, () => assert.bytes(encode(keep(from_hex(h))), h)])),
  ...Object.fromEntries(Object.entries(REENCODED_VALUES).map(([h, want]) => [`${h} by its value`, () => assert.bytes(encode(decode(from_hex(h))), want)])),
  'writes body, as it is now'() {
    const date = keep(from_hex('c105'))
    date.body = 6
    assert.bytes(encode(date), 'c106')
  },
  'maps keep the bytes, with a tag or without'() {
    for (const h of ['a1616101', 'c6a1616101', 'd903e9a1616101', 'd90103a1616101', 'c681a0', 'd90113a16161a0', 'd90113a10102'])
      assert.bytes(encode(keep(from_hex(h))), h)
  },
  'a plain object directly in a Tag gets no tag, whatever its entry'() {
    const using = entry => bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, entry] }, encode_with)
    const own = using([Object, (c, o, fn) => { w_tag(c, 7); w_map(c, o, w_text, fn) }]), refuse = using([Object, 0])
    for (const o of [{ a: {} }, Object.assign(Object.create(null), { a: {} })]) for (const [n, h] of [[6, 'c6'], [275, 'd90113'], [275n, 'd90113']]) {
      for (const m of [encoder, core]) assert.bytes(m.encode(new Tag(n, o)), h + 'a16161a0')
      assert.bytes(own(new Tag(n, o)), h + 'a16161c7a0')
      assert.throws(() => refuse(new Tag(n, o)), TypeError) // for the one inside
      assert.bytes(refuse(new Tag(n, {})), h + 'a0')
    }
  },
  'tag 275 is written once, with keys kept, by an encoder that writes it for each Map'() {
    const enc = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Map, tag_text_map]] }, encode_with)
    for (const h of ['d90113a0', 'd90113a1616101', 'd90113a16161d90113a1616201', 'c6d90113a1616101', 'd90113a1616181d90113a0',
      'd90113a2616101016162', 'd90113a1d90113a0c100', 'd9011301', 'd90113d90113a0'])
      assert.bytes(enc(keep(from_hex(h))), h)
    const maps = { tag: z => z, map: decoder.as_map }
    assert.bytes(enc(decode(from_hex('d90113a16161a0'), maps)), 'd90113a16161d90113a0') // a Map inside, without the tag
  },
  'tags 259 and 275 are written once, by an encoder that writes 259 for each Map'() {
    for (const h of ['d90103a0', 'd90103a10102', 'd90103a101d90103a10203', 'd90103a1d90103a001', 'd90103a3190796627631626b3262763283010203627633',
      'd90113a0', 'd90113a1616101', 'd90113a16161d90113a1616201', 'd90113a16161d90103a10102', 'd90103a101d90113a1616101', 'c6d90103a10102',
      'd90103d90103a0', 'd9010301', 'd90113a10102'])
      for (const enc of [encode, encode_maps]) assert.bytes(enc(keep(from_hex(h))), h)
    // by their values too, but for a tag directly in a tag that stays
    for (const h of ['d90103a0', 'd90103a101d90103a10203', 'a16161d90103a10102', 'd90103a101a1616101', 'd9010301', 'd90113a10102'])
      assert.bytes(encode_maps(decode(from_hex(h))), h)
    assert.bytes(encode_maps(decode(from_hex('d90113a16161a10102'))), 'a16161d90103a10102') // a Map inside, without the tag
  },
  'tag 275 of a Tag is kept, though plain objects are written without it'() {
    for (const h of ['d90113a0', 'd90113a16161d90113a1616201', 'a16161d90113a1616201', 'd90113a16161a1616201'])
      assert.bytes(encode(keep(from_hex(h))), h)
  },
  'content directly in a tag gets no tag from entries of obj_types that write one'() {
    const using = entry => bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, entry] }, encode_with)
    const maps = using([Map, tag_map])
    const arrays = using([Array, (c, v, fn) => { w_tag(c, 6); w_array(c, v, fn) }])
    const base64s = using([Uint8Array, (c, v) => { w_tag(c, 21); w_bytes(c, v) }])
    for (const [enc, ...list] of [
      [maps, 'd90103a1616101', 'd90103a10102', 'd90103a101d90103a10203', 'd90113a1616101', 'c6d90103a10102', 'd90103d90103a0', 'd9010301', 'd9010380'],
      [arrays, 'd90102820102', 'c68101', 'd9010281c680', 'c6c680', 'd9010201'],
      [base64s, 'd54101', 'd825500102030405060708090a0b0c0d0e0f10', 'd581d54101', 'd501', 'c24101'],
    ]) for (const h of list) assert.bytes(enc(keep(from_hex(h))), h)
    assert.bytes(maps(keep(from_hex('a10102'))), 'd90103a10102') // but used elsewhere
    assert.bytes(arrays(keep(from_hex('c68180'))), 'c681c680')
    assert.bytes(base64s(keep(from_hex('4101'))), 'd54101')
  },
  'a cycle through the body of a tag throws TypeError, and not RangeError'() {
    for (const make of [t => ({ t }), t => [t], t => new Map([['t', t]]), t => new Map([[t, 1]]), t => t, t => [[{ t }]]]) {
      const v = new Tag(6, 0)
      v.body = make(v)
      assert.throws(() => encode(v), TypeError)
    }
    const a = []; a.push(a)
    assert.throws(() => encode(new Tag(6, a)), TypeError)
  },
  'tags of bytes are written once, by an encoder that writes one for each Uint8Array'() {
    const enc = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Uint8Array, tag_base64url]] }, encode_with)
    assert.bytes(enc(Uint8Array.of(1, 2)), 'd5420102')
    for (const h of ['d5420102', 'd82550' + UUID.replaceAll('-', '')]) assert.bytes(enc(decode(from_hex(h))), h)
    assert.bytes(enc(decode(from_hex('d581420102'))), 'd581d5420102') // inside an array, without the tag
  },
  'tag 275 as a BigInt is the same'() {
    for (const body of [{ a: 1 }, new Map([['a', 1]])])
      assert.bytes(encode(new Tag(275n, body)), 'd90113a1616101')
  },
  'the content of a tag that stays is a CBORMap, so written with its keys in order'() {
    for (const h of ['c6a2616201613102', 'c1a2616201613102', 'c6c6a2616201613102', 'd9d9f7a0', '81c6a2616201613102', 'd90103d90103a2616201613102'])
      for (const read of [decode, keep]) assert.bytes(encode(read(from_hex(h))), h.replace(/^d90103d90103/, read === keep ? '$&' : 'd90103'))
    assert.bytes(encode(decode(from_hex('c681a2616201613102'))), 'c681a2613102616201') // one deeper is an object
  },
  'any tag, made by new Tag, or an object with the same'() {
    assert.bytes(encode(new Tag(27, ['a', new Date(0)])), assert.hex(w(tag_any, { tag: 27, body: ['a', new Date(0)] }, encode.enc)))
    assert.bytes(w(tag_any, { tag: 27, body: 1 }, w_int), 'd81b01')
  },
  'a Simple with a number that is no simple value throws RangeError': () =>
    throws_each(n => encode([new Simple(n)]), RangeError, [-1, 24, 31, 256, 1.5, undefined]),
  'a tag number out of range throws RangeError': () =>
    throws_each(n => w(tag_any, { tag: n, body: 0 }, w_int), RangeError, [2 ** 64, 2n ** 64n, -1, -1n, 1.5, NaN, -Infinity]),
  'and so from encode of both': () => {
    for (const enc of [encode, core.encode]) throws_each(n => enc([new Tag(n, 0)]), RangeError, [2 ** 64, -1, -1n, 1.5, NaN, Infinity])
  },
  'the same by encode of encoder_core.js'() {
    for (const h of REENCODED) for (const v of [keep(from_hex(h)), decode_std(from_hex(h))]) assert.bytes(core.encode(v), h)
  },
}

const TYPED_TAGS = [64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 77, 78, 79, 80, 81, 82, 84, 85, 86]
export const common = {
  'lut_basic and lut_typed_array have every tag but 24, 37, 63, 76, 83, 87, and those of lut_date and lut_byte_encodings'() {
    assert.equal(Object.keys(lut_common).join(), [0, 1, 2, 3, 32, ...TYPED_TAGS, 258, 259, 275].join())
    assert.equal(lut_date.map(([n]) => n).join(), '100,1004')
    assert.equal(lut_byte_encodings.map(([n]) => n).join(), '21,22,23,33,34')
    for (const n of [21, 22, 23, 24, 33, 34, 37, 63, 100, 1004]) assert.expect(by_tag_common(new Tag(n, 0)), new Tag(n, 0))
  },
  'converts what encode writes with a tag'() {
    const [d, u, f] = read(encode([new Date(1500), new URL('http://a.example/b'), Float64Array.of(1.5)]))
    assert.equal(+d, 1500)
    assert.equal(u.href, 'http://a.example/b')
    is_typed(f, Float64Array, [1.5])
  },
  'leaves other tags as they are, embedded CBOR and typed arrays without a type included'() {
    assert.expect(read(w(tag_cbor, encode(1))), new Tag(24, Uint8Array.of(1)))
    assert.expect(read(w(tag_self_describe, 1, w_int)), new Tag(55799, 1))
    for (const n of [76, 83, 87])
      assert.expect(read(tag(n, hex_bytes('01'))), new Tag(n, Uint8Array.of(1)))
  },
  'rtag_self_describe gives any content as it is'() {
    for (const v of [[1, 2], 'a', null, new Uint8Array(1)]) {
      assert.equal(rtag_self_describe(v), v)
      assert.expect(read(w(tag_self_describe, v, encode.enc), { 55799: rtag_self_describe }), v)
    }
  },
  'bad content throws'() {
    for (const [n, item, ErrorType] of [
      [0, utf8_text('banana'), RangeError], [0, 1, TypeError], [1, utf8_text('a'), TypeError],
      [1, w(w_int, 2 ** 53), RangeError],
      [32, utf8_text('banana'), TypeError], [32, hex_bytes('61'), TypeError],
      [65, hex_bytes('010203'), RangeError], [64, array(1), TypeError], [64, w(w_int, 1e8), TypeError],
    ])
      assert.throws(() => read(tag(n, item)), ErrorType, `tag ${n} around ${assert.show(item)} should throw ${ErrorType.name}`)
  },
  'strings in chunks: joined by r_any_std, but arrays from a reader that keeps them, so of the wrong type for bytes'() {
    const r_chunks = r_any_std.with({text: z => z, bytes: z => z})
    const items = [
      tag(0, text_(utf8_text('1970-01-01T'), utf8_text('00:00:00Z'))), tag(2, bytes_(hex_bytes('01'), hex_bytes('00'))),
      tag(32, text_(utf8_text('http://a.example/'))), tag(64, bytes_(hex_bytes('01'))),
    ]
    assert.expect(items.map(u8 => String(read(u8))), [String(new Date(0)), '256', 'http://a.example/', '1'])
    assert.throws(() => r_chunks.with({ ...strict, tag: by_tag_common })(cbor_cursor(items[0])), TypeError)
    for (const u8 of [items[1], items[3], tag(24, bytes_(hex_bytes('01')))])
      assert.throws(() => r_chunks.with({ ...strict, tag: by_tag(lut_basic, lut_typed_array, [[24, rtag_cbor]]) })(cbor_cursor(u8)), TypeError)
  },
}
