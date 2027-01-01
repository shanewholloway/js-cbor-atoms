// encoder.js: tag helpers, and encode() for values that need tags.
// What it shares with encoder_core.js is covered by encode.js, which runs its
// tables against both modules.
import { w } from '../cbor.js'
import * as assert from '../assert.js'
import { skip } from '../harness.js'
import * as lean from '../../src/encoder_core.js'
import * as tagged from '../../src/encoder.js'
import { encode, bind_encoder, encode_with, by_typenames, w_int, w_text, w_null, w_bighead, tag_set, tag_map, tag_text_map, w_array, w_bytes, w_tag, tag_dt_str, tag_dt_epoch, tag_uri, tag_typed_array } from '../../src/encoder.js'
import { tag_bignum, tag_date_str, tag_date_epoch, tag_cbor_seq, tag_uuid, tag_base64url, tag_base64, tag_base16, tag_base64url_text, tag_base64_text, tag_cbor, tag_self_describe } from '../../src/tags.js'
import { decode, decode_with, r_any_std } from '../../src/decoder.js'

// [label, () => value, expected hex] -> { 'label -> hex': test }
const table = rows => Object.fromEntries(rows.map(([label, value, hex]) =>
  [`${label} -> ${hex}`, () => assert.bytes(encode(value()), hex)]))


//////////////////////////////////////////////////////
// Superset of encoder_core.js

const REPLACED = ['obj_types', 'by_typenames', 'encode', 'default']
export const superset = {
  'every other export of encoder_core.js is re-exported as-is'() {
    for (const name of Object.keys(lean))
      if (!REPLACED.includes(name)) assert.equal(tagged[name], lean[name], name)
  },
  'obj_types, by_typenames, encode and default are its own'() {
    for (const name of REPLACED)
      assert.ok(tagged[name] && tagged[name] !== lean[name], name)
  },
  'encode and default are the same function'() {
    assert.equal(tagged.default, encode)
  },
  'encoder_core.js exports no specific tags, only tag_any': () =>
    assert.equal(Object.keys(lean).filter(k => /^tag_/.test(k)).join(), 'tag_any'),
  'encode of encoder_core.js writes no tag that r_any_std would give as a Tag'() {
    const v = { a: { b: [Object.create(null)] } }
    assert.expect(decode_with(r_any_std, lean.encode(v)), new Map([['a', new Map([['b', [new Map()]]])]]))
    assert.expect(decode(encode(v)), { a: { b: [{}] } })
  },
  'by_typenames has only typeof kinds, and obj_types'() {
    const kinds = ['boolean', 'number', 'bigint', 'string', 'object', 'function', 'symbol', 'undefined']
    for (const m of [lean, tagged]) {
      const names = []
      for (const k in m.by_typenames) names.push(k) // also inherited
      assert.equal(names.sort().join(), [...kinds, 'obj_types'].sort().join())
      assert.equal(m.by_typenames.obj_types, m.obj_types)
    }
  },
}


//////////////////////////////////////////////////////
// Tag helpers

const hex_of = s => assert.hex(new TextEncoder().encode(s))
const with_temporal = fn => globalThis.Temporal ? fn : skip('needs Temporal')
export const tag_helpers = {
  'tag_dt_str(string) is written as-is': () =>
    assert.bytes(w(tag_dt_str, '2013-03-21T20:04:00Z'), 'c074' + hex_of('2013-03-21T20:04:00Z')),
  'tag_dt_epoch(1363896240)': () => assert.bytes(w(tag_dt_epoch, 1363896240), 'c11a514b67b0'),
  'tag_dt_epoch(1363896240.5)': () => assert.bytes(w(tag_dt_epoch, 1363896240.5), 'c1fb41d452d9ec200000'),
  'tag_dt_epoch(Date)': () => assert.bytes(w(tag_dt_epoch, new Date(1363896240500)), 'c1fb41d452d9ec200000'),
  'tag_dt_epoch() of a non-finite time throws RangeError'() {
    for (const v of [NaN, Infinity, new Date(NaN)])
      assert.throws(() => w(tag_dt_epoch, v), RangeError)
  },
  'tag_cbor(Uint8Array or ArrayBuffer)'() {
    const u8 = encode('IETF')
    assert.bytes(w(tag_cbor, u8), 'd818456449455446')
    assert.bytes(w(tag_cbor, u8.slice().buffer), 'd818456449455446')
  },
  'tag_cbor() of anything else throws TypeError'() {
    for (const v of [null, undefined, 1, [1], 'IETF', Uint16Array.of(1)])
      assert.throws(() => w(tag_cbor, v), TypeError)
  },
  // examples of RFC 8943 §1.1.1
  'tag_date_epoch(PlainDate), before and after 1970': with_temporal(() => {
    assert.bytes(w(tag_date_epoch, Temporal.PlainDate.from('1940-10-09')), 'd8643929b3')
    assert.bytes(w(tag_date_epoch, Temporal.PlainDate.from('1980-12-08')), 'd864190f9a')
  }),
  'tag_date_str(PlainDate)': with_temporal(() =>
    assert.bytes(w(tag_date_str, Temporal.PlainDate.from('1940-10-09')), 'd903ec6a' + hex_of('1940-10-09'))),
  'tag_date_str(string) is written as-is': () => assert.bytes(w(tag_date_str, '1980-12-08'), 'd903ec6a' + hex_of('1980-12-08')),
  'tag_cbor_seq(bytes)'() {
    assert.bytes(w(tag_cbor_seq, Uint8Array.of(1, 0x61, 0x61)), 'd83f43016161')
    assert.bytes(w(tag_cbor_seq, new ArrayBuffer(0)), 'd83f40')
    assert.throws(() => w(tag_cbor_seq, [1]), TypeError)
  },
  'tag_text_map(object, value encoder)': () => assert.bytes(w(tag_text_map, { a: 1 }, w_int), 'd90113a1616101'),
  'tag_text_map takes the entries of map, and converts keys to text'() {
    for (const v of [new Map([[1, 2], [null, 3]]), [[1, 2], [null, 3]]])
      assert.bytes(w(tag_text_map, v, w_int), 'd90113a2613102646e756c6c03')
    assert.bytes(w(tag_text_map, {}, w_int), 'd90113a0')
    for (const v of [null, undefined, 1, 'a', new Map([[Symbol('s'), 1]]), { '\ud800': 1 }])
      assert.throws(() => w(tag_text_map, v, w_int), TypeError)
  },
  'tag_set(Set, item encoder)': () => assert.bytes(w(tag_set, new Set([1, 2, 3]), w_int), 'd9010283010203'), // of its spec
  'tag_map(Map, encoder), of its spec'() {
    assert.bytes(w(tag_map, new Map([[1942, 'v1'], ['k2', 'v2'], [[1, 2, 3], 'v3']]), encode.enc), 'd90103a3190796627631626b3262763283010203627633')
    assert.bytes(w(tag_map, new Map([['k1', 'v1'], ['k2', 'v2']]), w_text), 'd90103a2626b31627631626b32627632')
  },
  'tag_map takes the entries and encoders of map'() {
    for (const v of [new Map([[1, 'a']]), [[1, 'a']]]) assert.bytes(w(tag_map, v, w_int, w_text), 'd90103a1016161')
    assert.bytes(w(tag_map, { a: 1 }, w_text, w_int), 'd90103a1616101')
    assert.bytes(w(tag_map, [[1, 2], [1, 3]], w_int), 'd90103a201020103') // duplicates are not checked
    assert.bytes(w(tag_map, new Map(), w_int), 'd90103a0')
    for (const v of [null, undefined, 1, 'a']) assert.throws(() => w(tag_map, v, w_int), TypeError)
  },
  'tag_uuid(text)': () => assert.bytes(w(tag_uuid, 'F81d4fae-7dec-11d0-a765-00a0c91e6bf6'), 'd82550f81d4fae7dec11d0a76500a0c91e6bf6'),
  'tag_base64url, tag_base64 and tag_base16 of bytes, or by hand around an array'() {
    for (const [fn, h, n] of [[tag_base64url, 'd5', 21], [tag_base64, 'd6', 22], [tag_base16, 'd7', 23]]) {
      const u8 = Uint8Array.of(1, 2)
      for (const v of [u8, u8.buffer, new DataView(u8.buffer)]) assert.bytes(w(fn, v), h + '420102')
      assert.bytes(w(fn, new Uint8Array()), h + '40')
      assert.bytes([w(w_tag, n), w(w_array, [u8, u8], w_bytes)], h + '82420102420102')
      for (const v of [null, undefined, 1, 'AQI', '0102', [u8], Uint16Array.of(1)]) assert.throws(() => w(fn, v), TypeError)
    }
  },
  'tag_base64url_text and tag_base64_text write a string as-is'() {
    assert.bytes(w(tag_base64url_text, 'AQ'), 'd821624151')
    assert.bytes(w(tag_base64_text, 'AQ=='), 'd8226441513d3d')
    assert.bytes(w(tag_base64_text, ' ?'), 'd82262203f')
  },
  'tag_uri(string or URL)'() {
    assert.bytes(w(tag_uri, 'http://www.example.com'), 'd82076' + hex_of('http://www.example.com'))
    assert.bytes(w(tag_uri, new URL('http://a.example/b')), 'd82072' + hex_of('http://a.example/b'))
  },
  'tag_self_describe(int(1))': () => assert.bytes(w(tag_self_describe, 1, w_int), 'd9d9f701'),
  'tag_typed_array() of anything else throws TypeError'() {
    for (const v of [new DataView(new ArrayBuffer(1)), new ArrayBuffer(1), [1], null, undefined])
      assert.throws(() => w(tag_typed_array, v), TypeError)
  },
  'w_tag writes the same for a number as w_bighead for a BigInt'() {
    for (const n of [0, 23, 24, 0xff, 0x100, 0xffff, 0x10000, 0xffffffff, 2 ** 32, Number.MAX_SAFE_INTEGER])
      assert.bytes(w(w_tag, n), assert.hex(w(w_bighead, 6, BigInt(n))))
  },
  'w_tag of a number that is no tag number throws RangeError, and of a BigInt TypeError': () => {
    for (const n of [0n, 2n ** 64n]) assert.throws(() => w(w_tag, n), TypeError)
    for (const n of [2 ** 64, -1, -0.5, 0.5, 1.5, 65536.5, 2 ** 32 + 0.5, NaN, Infinity, -Infinity])
      assert.throws(() => w(w_tag, n), RangeError, String(n))
  },
  'w_tag(-0) is 0': () => assert.bytes(w(w_tag, -0), 'c0'),
}

// tag_bignum(): preferred serialization -- major type 0/1 when the value fits a
// 64-bit argument, otherwise tag 2/3 + minimal big-endian byte string.
const zeros = n => '00'.repeat(n)
export const bignum_encoding = Object.fromEntries([
  [0n, '00'],
  [-1n, '20'],
  [2n ** 64n - 1n, '1bffffffffffffffff'],
  [-(2n ** 64n), '3bffffffffffffffff'],
  [2n ** 64n, 'c249' + '01' + zeros(8)],
  [-(2n ** 64n) - 1n, 'c349' + '01' + zeros(8)],
  [2n ** 64n + 0xffn, 'c249' + '01' + zeros(7) + 'ff'],
  [2n ** 72n - 1n, 'c249' + 'ff'.repeat(9)],
  [2n ** 128n, 'c251' + '01' + zeros(16)],
  [-(2n ** 128n) - 1n, 'c351' + '01' + zeros(16)],
  [2n ** 184n, 'c25818' + '01' + zeros(23)], // 24-byte string: 1-byte length
].map(([v, expect]) => [`tag_bignum(${v < 0n ? '-' : ''}0x${(v < 0n ? -v : v).toString(16)}n)`,
  () => assert.bytes(w(tag_bignum, v), expect)]))


//////////////////////////////////////////////////////
// encode()

export const bigints = {
  'beyond 64 bits throws RangeError from encoder_core.js, and with w_bigint for bigint'() {
    const narrow = bind_encoder({ __proto__: by_typenames, bigint: tagged.w_bigint }, encode_with)
    for (const enc of [lean.encode, narrow])
      for (const v of [2n ** 64n, -(2n ** 64n) - 1n, [Object(2n ** 64n)]]) assert.throws(() => enc(v), RangeError)
  },
  'any size, also by encoder_core.js with tag_bignum for bigint'() {
    for (const enc of [encode, lean.bind_encoder({ __proto__: lean.by_typenames, bigint: tag_bignum }, lean.encode_with)]) {
      for (const [v, hex] of [[2n ** 64n, 'c249010000000000000000'], [-(2n ** 64n) - 1n, 'c349010000000000000000'],
        [[Object(2n ** 64n)], '81c249010000000000000000'], [2n ** 64n - 1n, '1bffffffffffffffff']]) assert.bytes(enc(v), hex)
    }
  },
}

// Tag 0: RFC 3339 string via Date#toISOString (millisecond precision, UTC)
export const dates = table([
  ['Date 2013-03-21T20:04:00Z', () => new Date('2013-03-21T20:04:00Z'),
    'c07818' + '323031332d30332d32315432303a30343a30302e3030305a'],
  ['Date 0 (epoch)', () => new Date(0),
    'c07818' + '313937302d30312d30315430303a30303a30302e3030305a'],
  ['[Date 0] (nested)', () => [new Date(0)],
    '81c07818' + '313937302d30312d30315430303a30303a30302e3030305a'],
  ['shared Date', () => { const d = new Date(0); return [d, d] },
    '82' + ('c07818' + '313937302d30312d30315430303a30303a30302e3030305a').repeat(2)],
])

export const urls = table([
  ['URL', () => new URL('http://a.example/b'), 'd82072' + hex_of('http://a.example/b')],
  ['{u: URL} (nested)', () => ({ u: new URL('http://a.example/b') }),
    'a16175d82072' + hex_of('http://a.example/b')],
])

export const date_rejects = {
  'a Date outside the years 0000..9999 throws RangeError'() {
    for (const t of ['-000001-12-31T23:59:59.999Z', '+010000-01-01T00:00:00.000Z'])
      assert.throws(() => encode(new Date(t)), RangeError, `${t} should throw RangeError`)
  },
  'the first and last RFC 3339 dates encode'() {
    for (const t of ['0000-01-01T00:00:00.000Z', '9999-12-31T23:59:59.999Z'])
      assert.bytes(encode(new Date(t)), 'c07818' + assert.hex(new TextEncoder().encode(t)))
  },
  'an invalid Date throws RangeError': () => assert.throws(() => encode(new Date(NaN)), RangeError),
  'an invalid Date nested in an object throws RangeError': () =>
    assert.throws(() => encode({ d: new Date('nope') }), RangeError),
}

// RFC 8746: elements in host byte order; tag sets the little-endian bit (4)
// for multi-byte elements on a little-endian host.
const LE = new Uint8Array(Uint16Array.of(1).buffer)[0] === 1
const h2 = n => n.toString(16).padStart(2, '0')
const typed = (tag, arr) => {
  const t = arr.BYTES_PER_ELEMENT > 1 && LE ? tag | 4 : tag
  const b = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength)
  return 'd8' + h2(t) + h2(0x40 | b.length) + Array.from(b, h2).join('')
}
export const typed_arrays = table([
  ['Int8Array [1,-2]', () => Int8Array.of(1, -2), typed(72, Int8Array.of(1, -2))],
  ['Uint8ClampedArray [1,255]', () => Uint8ClampedArray.of(1, 255), 'd8444201ff'],
  ['Uint16Array [1,255]', () => Uint16Array.of(1, 255), typed(65, Uint16Array.of(1, 255))],
  ['Int32Array [-1]', () => Int32Array.of(-1), typed(74, Int32Array.of(-1))],
  ['BigUint64Array [1n]', () => BigUint64Array.of(1n), typed(67, BigUint64Array.of(1n))],
  ['Float32Array [1]', () => Float32Array.of(1), typed(81, Float32Array.of(1))],
  ['Float64Array [1.5]', () => Float64Array.of(1.5), typed(82, Float64Array.of(1.5))],
  ['Uint16Array subarray keeps its offset', () => Uint16Array.of(9, 1, 2, 9).subarray(1, 3),
    typed(65, Uint16Array.of(1, 2))],
])
export const typed_array_tags = {
  'little-endian hosts use the LE tags (69, 85)': () => {
    if (!LE) return
    assert.bytes(encode(Uint16Array.of(1)), 'd845420100')
    assert.bytes(encode(Float32Array.of(1)), 'd855440000803f')
  },
}


//////////////////////////////////////////////////////
// Context and overrides

class Point { constructor(x) { this.x = x } }
const epoch_dates = bind_encoder({
  __proto__: by_typenames,
  object(c, o, fn) {
    if (o instanceof Point) { w_tag(c, 102); fn(c, o.x) }
    else if (o instanceof Date) tag_dt_epoch(c, o)
    else super.object(c, o, fn)
  },
}, encode_with)
export const proto_overrides = {
  'overrides take precedence, and super.object keeps the tags': () =>
    assert.bytes(epoch_dates([new Point(1), new Date(1000), Int8Array.of(1)]),
      '83d86601c101d8484101'),
  'super.object keeps cycle detection'() {
    const cyc = [new Date(0)]; cyc.push({ cyc })
    assert.throws(() => epoch_dates(cyc), TypeError)
  },
  'overriding another kind keeps the tags': () =>
    assert.bytes(bind_encoder({ __proto__: by_typenames, number: w_null }, encode_with)([1, Int8Array.of(1), 2n]),
      '83f6d848410102'),
  'obj_types extends the tagged types'() {
    const encode = bind_encoder({
      __proto__: by_typenames, obj_types: [...tagged.obj_types, [Date, tag_dt_epoch]],
    }, encode_with)
    assert.bytes(encode([new Date(1000), Int8Array.of(1)]), '82c101d8484101')
  },
  'encode.enc is the writer of encode': () =>
    assert.bytes(w(encode.enc, [Int8Array.of(1)]), '81d8484101'),
}
