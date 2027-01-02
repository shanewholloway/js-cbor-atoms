// Atom-level checks beyond Appendix A: boundaries, BigInt, constants, floats.
import * as assert from '../assert.js'
import { w } from '../cbor.js'
import * as encoder from '../../src/encoder_core.js'
import { tag_map, tag_text_map } from '../../src/tags.js'
const {
  encode, w_byte, w_head, w_bighead, w_int, w_bigint, w_float, w_f16, w_f32, w_f64, w_number, w_simple, w_bytes, w_text, w_ind_bytes, w_ind_text,
  w_array, w_array_list, w_map, w_map_list, U8, WCursor,
} = encoder

const MAJORS = [0, 1, 2, 3, 4, 5, 6, 7]
const h2 = n => n.toString(16).padStart(2, '0')

// [argument, additional-info byte, big-endian argument bytes]
const ARGUMENT_BOUNDARIES = [
  [0, 0, ''],
  [23, 23, ''],
  [24, 24, '18'],
  [255, 24, 'ff'],
  [256, 25, '0100'],
  [65535, 25, 'ffff'],
  [65536, 26, '00010000'],
  [0x7fffffff, 26, '7fffffff'],
  [0x80000000, 26, '80000000'],
  [0xffffffff, 26, 'ffffffff'],
  [2 ** 32, 27, '0000000100000000'],
  [Number.MAX_SAFE_INTEGER, 27, '001fffffffffffff'],
  [2 ** 64 - 2048, 27, 'fffffffffffff800'], // largest double below 2**64
]

export const head_arguments = Object.fromEntries(
  ARGUMENT_BOUNDARIES.flatMap(([v, ai, tail]) => [
    [`w_head(c, m, ${v}) for all 8 major types`, () => {
      for (const m of MAJORS) assert.bytes(w(w_head, m, v), h2(m << 5 | ai) + tail, `major ${m}`)
    }],
    [`w_bighead(c, m, ${v}n) for all 8 major types`, () => {
      for (const m of MAJORS) assert.bytes(w(w_bighead, m, BigInt(v)), h2(m << 5 | ai) + tail, `major ${m}`)
    }],
  ]))

export const int_negative = Object.fromEntries([
  [-1, '20'],
  [-24, '37'],
  [-25, '3818'],
  [-256, '38ff'],
  [-257, '390100'],
  [-65536, '39ffff'],
  [-65537, '3a00010000'],
  [-(2 ** 32), '3affffffff'],
  [-(2 ** 32) - 1, '3b0000000100000000'],
  [-(2 ** 53), '3b001fffffffffffff'],
].map(([v, expect]) => [`w_int(${v})`, () => assert.bytes(w(w_int, v), expect)]))

// w_int and w_head take Numbers: the domain is safe integers, unchecked by
// design to keep the common path fast. BigInt goes through w_bigint, or
// tag_bignum() in encoder.js.

// w_bigint: any BigInt in the 64-bit CBOR argument range, major type 0/1.
export const bigint_encoding = Object.fromEntries([
  [0n, '00'],
  [23n, '17'],
  [24n, '1818'],
  [1000n, '1903e8'],
  [2n ** 32n - 1n, '1affffffff'],
  [2n ** 32n, '1b0000000100000000'],
  [2n ** 53n + 1n, '1b0020000000000001'], // beyond Number precision
  [2n ** 64n - 1n, '1bffffffffffffffff'],
  [-1n, '20'],
  [-24n, '37'],
  [-25n, '3818'],
  [-1000n, '3903e7'],
  [-(2n ** 32n), '3affffffff'],
  [-(2n ** 32n) - 1n, '3b0000000100000000'],
  [-(2n ** 64n), '3bffffffffffffffff'],
].map(([v, expect]) => [`w_bigint(${v}n)`, () => assert.bytes(w(w_bigint, v), expect)]))

export const bigint_range = {
  'beyond 64 bits throws RangeError'() {
    for (const v of [2n ** 64n, -(2n ** 64n) - 1n]) assert.throws(() => w(w_bigint, v), RangeError)
    for (const v of [2n ** 64n, -1n]) assert.throws(() => w(w_bighead, 6, v), RangeError)
  },
}

export const float_selection = {
  'w_float picks f32 when exactly representable'() {
    for (const v of [0, 1, -4, 0.5, 100000, 3.4028234663852886e+38])
      assert.bytes(w(w_float, v), assert.hex(w(w_f32, v)), `w_float(${v})`)
  },
  'w_float picks f64 when f32 would lose precision'() {
    for (const v of [1.1, -4.1, 1e300, Number.MAX_SAFE_INTEGER, 5e-324])
      assert.bytes(w(w_float, v), assert.hex(w(w_f64, v)), `w_float(${v})`)
  },
  'w_float and w_number keep the sign of -0'() {
    for (const fn of [w_float, w_number]) assert.bytes(w(fn, -0), 'fa80000000')
  },
  'f16 rounds to nearest half-precision': () => assert.bytes(w(w_f16, 1.0009765625), 'f93c01'),
  'f16 overflow encodes Infinity': () => assert.bytes(w(w_f16, 65520), 'f97c00'),
}

export const constants = {
  'every numeric constant is an indefinite-length header or break'() {
    const all = Object.entries(encoder).filter(([, v]) => typeof v === 'number')
    assert.equal(all.map(([name, b]) => name + h2(b)).sort().join(), 'h_brkff,h_ind_array9f,h_ind_bytes5f,h_ind_mapbf,h_ind_text7f')
  },
}

export const numbers = {
  'a fraction at the limit of a width is still well-formed, with that many bytes'() {
    for (const [v, hex] of [[22.5, '16'], [23.5, '1817'], [255.5, '1900ff'], [65535.5, '1a0000ffff'], [2 ** 32 - 0.5, '1b00000000ffffffff']]) {
      assert.bytes(w(w_int, v), hex)
      assert.bytes(w(w_array, [v], w_int), '81' + hex)
    }
  },
  'a valueOf that encodes itself changes nothing, even when the buffer grows'() {
    const with_v = v => ({ valueOf() { w(w_f64, -1.1); encode([2 ** 53 - 1, new U8(70000)]); return v } })
    for (const [fn, v] of [[w_f16, 1.5], [w_f32, 1.5], [w_f64, 1.1], [w_float, 1.1], [w_int, 65536], [w_int, -(2 ** 40)]])
      assert.bytes(encoder.encode_with(c => { w_int(c, 1); fn(c, with_v(v)); w_int(c, 2) }), '01' + assert.hex(w(fn, v)) + '02')
  },
  'NaN, Infinity and 2**64 as an integer throw RangeError, a BigInt as a number TypeError'() {
    for (const v of [NaN, Infinity, 2 ** 64]) assert.throws(() => w(w_head, 0, v), RangeError)
    for (const v of [NaN, Infinity, -Infinity]) assert.throws(() => w(w_int, v), RangeError)
    for (const fn of [w_int, w_f16, w_f32, w_f64, w_float]) assert.throws(() => w(fn, 1n), TypeError)
  },
}

// w_simple: 0..23 inline, 32..255 in two bytes; everything else is rejected.
export const simple_encoding = {
  ...Object.fromEntries([
    [0, 'e0'], [19, 'f3'], [23, 'f7'], [32, 'f820'], [255, 'f8ff'],
  ].map(([n, expect]) => [`w_simple(${n})`, () => assert.bytes(w(w_simple, n), expect)])),

  'w_simple(20..23) are false, true, null and undefined'() {
    const { w_bool, w_null, w_undefined } = encoder
    for (const [i, u8] of [w(w_bool, false), w(w_bool, 1), w(w_null), w(w_undefined)].entries())
      assert.bytes(u8, assert.hex(w(w_simple, 20 + i)))
  },
  'w_simple(24..31) throws RangeError'() {
    for (let n = 24; n < 32; n++)
      assert.throws(() => w(w_simple, n), RangeError)
  },
  'w_simple(16n) throws TypeError (takes a Number)': () =>
    assert.throws(() => w(w_simple, 16n), TypeError),
  ...Object.fromEntries([-1, 256, 1.5, NaN, Infinity, 2 ** 32, '16', null, undefined]
    .map(v => [`w_simple(${typeof v} ${v}) throws RangeError`,
      () => assert.throws(() => w(w_simple, v), RangeError)])),
}

// w_map: one encoder, or separate key and value encoders; entries in iteration order.
export const map_encoding = {
  'empty map': () => assert.bytes(w(w_map, new Map(), w_int, w_text), 'a0'),
  'one encoder for keys and values': () =>
    assert.bytes(w(w_map, new Map([[1, 2]]), w_int), 'a10102'),
  'Map with int keys, text values': () =>
    assert.bytes(w(w_map, new Map([[1, 'a']]), w_int, w_text), 'a1016161'),
  'object entries with text keys, int values': () =>
    assert.bytes(w(w_map, Object.entries({ a: 1 }), w_text, w_int), 'a1616101'),
  'entries keep iteration order, unsorted': () =>
    assert.bytes(w(w_map, [[2, 'b'], [1, 'a']], w_int, w_text), 'a2026162016161'),
}

export const runtime = {
  'DataView.prototype.setFloat16 is available (required by w_f16)': () =>
    assert.ok(typeof DataView.prototype.setFloat16 === 'function',
      'this runtime lacks DataView#setFloat16 (ES2025); w_f16 cannot work here'),
}

// w_bytes: Uint8Array, ArrayBuffer or DataView only
const seq = n => Uint8Array.from({ length: n }, (_, i) => i & 0xff)
const seq_hex = n => [...seq(n)].map(h2).join('')
export const bytes_encoding = {
  ...Object.fromEntries([
    [23, '57'], [24, '5818'], [255, '58ff'], [256, '590100'], [65536, '5a00010000'],
  ].map(([n, head]) => [`w_bytes() of length ${n} has header 0x${head}`,
    () => assert.bytes(w(w_bytes, seq(n)), head + seq_hex(n))])),

  'Uint8Array subarray encodes only the viewed bytes': () =>
    assert.bytes(w(w_bytes, seq(8).subarray(2, 5)), '43020304'),
  'ArrayBuffer encodes all of its bytes': () =>
    assert.bytes(w(w_bytes, seq(4).buffer), '4400010203'),
  'DataView encodes only the viewed bytes': () =>
    assert.bytes(w(w_bytes, new DataView(seq(8).buffer, 2, 3)), '43020304'),
}

export const bytes_rejects = Object.fromEntries([
  ['Uint8ClampedArray', () => new Uint8ClampedArray(4)],
  ['Int8Array', () => new Int8Array(4)],
  ['Uint16Array', () => new Uint16Array(4)],
  ['Float64Array', () => new Float64Array(4)],
  ['Array', () => [1, 2, 3, 4]],
  ['string', () => '01020304'],
  ['null', () => null],
  ['undefined', () => undefined],
  ['number', () => 4],
].map(([name, make]) => [`w_bytes(${name}) throws TypeError`,
  () => assert.throws(() => w(w_bytes, make()), TypeError)]))

// w_text: UTF-8 text; strings that are not well-formed UTF-16 are rejected
// rather than silently replaced with U+FFFD.
export const text_encoding = {
  ...Object.fromEntries([
    [23, '77'], [24, '7818'], [255, '78ff'], [256, '790100'],
  ].map(([n, head]) => [`w_text() of ${n} ASCII chars has header 0x${head}`,
    () => assert.bytes(w(w_text, 'a'.repeat(n)), head + '61'.repeat(n))])),
  'length counts UTF-8 bytes, not UTF-16 units': () =>
    assert.bytes(w(w_text, 'ü水𐅑'), '69c3bce6b0b4f0908591'),
  'surrogate pair encodes as one 4-byte character': () =>
    assert.bytes(w(w_text, '\ud800\udd51'), '64f0908591'),
  'U+FFFD itself is allowed': () => assert.bytes(w(w_text, '\ufffd'), '63efbfbd'),
  'NUL is allowed': () => assert.bytes(w(w_text, '\0'), '6100'),
  'U+007F is the last character of one byte, and U+0080 the first of two'() {
    assert.bytes(w(w_text, 'a\x7f'), '62617f')
    assert.bytes(w(w_text, 'a\x80'), '6361c280')
    assert.bytes(w(w_text, '\x80'.repeat(40)), '7850' + 'c280'.repeat(40))
  },
  'text of any length, where the buffer ends before, in, or right after it'() {
    for (let n = 0; n < 70; n++) {
      const size = n + (n < 24 ? 1 : 2), want = '05' + (n < 24 ? h2(0x60 + n) : '78' + h2(n)) + '61'.repeat(n)
      for (let room = 0; room <= size + 1; room++) {
        const c = new WCursor(new U8(1 + room)) // of its own, as the spare one may be larger
        w_int(c, 5); w_text(c, 'a'.repeat(n))
        assert.equal(c.i, 1 + size)
        assert.bytes(c.fin(), want)
      }
    }
  },
}

export const text_rejects = Object.fromEntries([
  ['lone high surrogate', '\ud800'],
  ['lone low surrogate', '\udc00'],
  ['high surrogate mid-string', 'a\ud800b'],
  ['reversed pair', '\udd51\ud800'],
  ['high surrogate at end', 'abc\udbff'],
].map(([name, s]) => [`w_text(${name}) throws TypeError`,
  () => assert.throws(() => w(w_text, s), TypeError)]))

// w_array, w_map, and of several parts, w_array_list and w_map_list
export const collections = {
  'map of a Map, pairs, an iterable of pairs, or an object'() {
    const each = function * () { yield ['a', 1] }
    for (const z of [new Map([['a', 1]]), [['a', 1]], each(), { a: 1 }, Object.assign(Object.create(null), { a: 1 })])
      assert.bytes(w(w_map, z, w_text, w_int), 'a1616101')
    for (const z of [new Map, [], {}]) assert.bytes(w(w_map, z, w_int), 'a0')
    assert.bytes(w(w_map, [[1, 2]], w_int), 'a10102')
  },
  'map of an object has its own enumerable string keys'() {
    const o = Object.create({ inherited: 1 }, { hidden: { value: 1 } })
    o.a = 1; o[Symbol('s')] = 1
    assert.bytes(w(w_map, o, w_text, w_int), 'a1616101')
  },
  'map of an object reads each value right before it writes the key'() {
    const o = { a: 1, b: 2 }
    assert.bytes(w(w_map, o, (c, k) => { o[k] = 9; w_text(c, k) }, w_int), 'a2616101616202')
    // so an error of the value comes before that of the key
    assert.throws(() => encode({ get ['\ud800']() { throw new RangeError() } }), RangeError)
  },
  'all parts are in one array or map, in order'() {
    assert.bytes(w(w_array_list, [[1, 2], new Set([3]), []], w_int), '83010203')
    assert.bytes(w(w_map_list, [{ b: 1 }, new Map([['a', 2]]), [['c', 3]], {}], w_text, w_int), 'a3616201616102616303')
    assert.bytes(w(w_map_list, new Set([[[1, 2]], [[3, 4]]]), w_int), 'a201020304')
  },
  'the header counts the items of all parts'() {
    const w_zero = c => w_byte(c, 0)
    const ten = Array.from({ length: 10 }, (_, i) => i)
    assert.bytes(w(w_array_list, [ten, ten, ten], w_zero), '981e' + '00'.repeat(30))
    assert.bytes(w(w_map_list, [ten, ten, ten].map(z => z.map(i => [i, i])), w_zero), 'b81e' + '00'.repeat(60))
  },
  'no parts, and empty parts'() {
    for (const list of [[], [[]], [[], []]]) {
      assert.bytes(w(w_array_list, list, w_int), '80')
      assert.bytes(w(w_map_list, list, w_int), 'a0')
    }
  },
  'other values throw TypeError, also as a part'() {
    for (const z of [null, undefined, 5, true, 1n]) {
      for (const fn of [w_array, w_map, w_array_list, w_map_list]) assert.throws(() => w(fn, z, w_int), TypeError)
      for (const fn of [w_array_list, w_map_list]) assert.throws(() => w(fn, [[], z], w_int), TypeError)
    }
    assert.throws(() => w(w_map, 'ab', w_int), TypeError)
    assert.throws(() => w(w_array, { length: 1 }, w_int), TypeError)
  },
  'encoders get the cursor and the item'() {
    const got = [], fn = (c, v, more) => { got.push(v, more); w_byte(c, 0) }
    w(w_array, [7], fn); w(w_array_list, [[8]], fn); w(w_map, [[1, 2]], fn, fn); w(w_map_list, [[[3, 4]]], fn, fn)
    assert.equal(got.join(), '7,,8,,1,,2,,3,,4,')
  },
  'entries that are not pairs throw TypeError, but any iterable is one'() {
    for (const z of [[1, 2], new Set([1, 2]), U8.of(1, 2), [null], [undefined], [{}], [[1, 2], 3]]) {
      for (const args of [[w_map, z, encode.enc], [w_map_list, [{}, z], encode.enc], [tag_map, z, encode.enc], [tag_text_map, z, encode.enc]])
        assert.throws(() => w(...args), TypeError)
    }
    assert.bytes(w(w_map, [new Set([1, 2])], encode.enc), 'a10102')
  },
  'an iterable whose count is only known at the end'() {
    const n = 30, each = function * (fn) { for (let i = 0; i < n; i++) yield fn(i) }
    assert.bytes(w(w_array, each(() => 0), w_int), '981e' + '00'.repeat(n))
    assert.bytes(w(w_map, each(() => [0, 1]), w_int), 'b81e' + '0001'.repeat(n))
  },
  'an array that an encoder changes keeps the count of its header'() {
    for (const change of [z => z.push(9), z => { z.length = 1 }]) {
      const z = [1, 2], fn = (c, v) => { change(z); encoder.w_number(c, v ?? 0) }
      assert.equal(w(w_array, z, fn)[0], 0x82)
      assert.equal(w(w_array, [[1, 2]], (c, v) => w_array(c, v, w_int)).length, 4)
    }
  },
  'a Map whose size an encoder changes throws TypeError'() {
    for (const change of [m => m.set({}, 1), m => m.delete(2)]) {
      const m = new Map([[1, 1], [2, 2]])
      assert.throws(() => w(w_map, m, w_int, (c, v) => { change(m); w_int(c, v) }), TypeError)
    }
  },
  'a key in two parts is written twice': () =>
    assert.bytes(w(w_map_list, [{ a: 1 }, { a: 2 }], w_text, w_int), 'a2616101616102'),
}

// w_ind_bytes and w_ind_text: strings in the chunks given
export const indefinite_strings = {
  'no chunks, and empty chunks'() {
    assert.bytes(w(w_ind_bytes, []), '5fff')
    assert.bytes(w(w_ind_text, []), '7fff')
    assert.bytes(w(w_ind_bytes, [U8.of(), U8.of(1), U8.of()]), '5f40410140ff')
    assert.bytes(w(w_ind_text, ['', 'a', '']), '7f60616160ff')
  },
  'chunks from any iterable'() {
    const each = function * (...z) { yield * z }
    assert.bytes(w(w_ind_bytes, each(U8.of(1), U8.of(2).buffer, new DataView(U8.of(3).buffer))), '5f410141024103ff')
    assert.bytes(w(w_ind_text, new Set(['a', 'ü'])), '7f616162c3bcff')
    assert.bytes(w(w_ind_text, 'a𐅑'), '7f616164f0908591ff') // by character
  },
  'chunks keep their size, with a header of the width each needs': () =>
    assert.bytes(w(w_ind_text, ['a'.repeat(24), 'b']), '7f7818' + '61'.repeat(24) + '6162ff'),
  'chunks of another kind throw TypeError'() {
    for (const v of ['a', 1, null, [1], new Uint16Array(1)])
      assert.throws(() => w(w_ind_bytes, [U8.of(1), v]), TypeError)
  },
  'a surrogate pair split between chunks throws TypeError'() {
    assert.throws(() => w(w_ind_text, ['a\ud800', '\udd51']), TypeError)
    assert.bytes(w(w_ind_text, ['a', '\ud800\udd51']), '7f616164f0908591ff')
  },
  'what is not iterable throws TypeError'() {
    for (const v of [null, undefined, 1, {}]) assert.throws(() => w(w_ind_bytes, v), TypeError)
  },
  async 'one chunk at a time, from an async iterable, as in docs/atoms.md'() {
    const { encode_with, w_byte, h_ind_bytes, h_brk } = encoder
    async function * encode_chunks(source) {
      yield encode_with(w_byte, h_ind_bytes)
      for await (const u8 of source) yield encode_with(w_bytes, u8)
      yield encode_with(w_byte, h_brk)
    }
    const got = []
    for await (const u8 of encode_chunks((async function * () { yield U8.of(1, 2); yield U8.of(3) })())) got.push(u8)
    assert.bytes(got, '5f4201024103ff')
  },
  'encode does not choose them'() {
    assert.bytes(encode(['a', U8.of(1)]), '8261614101')
  },
}
