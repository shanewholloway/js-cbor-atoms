// RFC 8949 Appendix A test vectors, written by the atoms.
//
// Every upstream vector must have an entry in ENCODINGS (checked below), so a
// refreshed vector file with new cases fails loudly until they are mapped.
import vectors from '../vectors/appendix_a.json' with {type: 'json'}
import * as assert from '../assert.js'
import { U8, w_int, w_bytes, w_text, w_ind_bytes, w_ind_text, w_bigint, w_float, w_f16, w_f32, w_f64, w_simple, w_bool, w_null, w_undefined } from '../../src/encoder_core.js'
import { tag_bignum } from '../../src/tags.js'
import { w, from_hex, hex_bytes, utf8_text, array, map, tag, raw_simple, bytes_, text_, array_, map_ } from '../cbor.js'

const ints = (...vs) => vs.map(v => w(w_int, v))
const one_to_25 = ints(...Array.from({ length: 25 }, (_, i) => i + 1))

// hex -> { label: () => Uint8Array }
const ENCODINGS = {
  // Unsigned integers (major type 0)
  '00': { 'w_int(0)': () => w(w_int, 0) },
  '01': { 'w_int(1)': () => w(w_int, 1) },
  '0a': { 'w_int(10)': () => w(w_int, 10) },
  '17': { 'w_int(23)': () => w(w_int, 23) },
  '1818': { 'w_int(24)': () => w(w_int, 24) },
  '1819': { 'w_int(25)': () => w(w_int, 25) },
  '1864': { 'w_int(100)': () => w(w_int, 100) },
  '1903e8': { 'w_int(1000)': () => w(w_int, 1000) },
  '1a000f4240': { 'w_int(1000000)': () => w(w_int, 1000000) },
  '1b000000e8d4a51000': { 'w_int(1000000000000)': () => w(w_int, 1000000000000) },
  '1bffffffffffffffff': {
    'w_bigint(2n**64n-1n)': () => w(w_bigint, 2n ** 64n - 1n),
    'tag_bignum(2n**64n-1n)': () => w(tag_bignum, 2n ** 64n - 1n),
  },

  // Bignums (tags 2 and 3)
  'c249010000000000000000': {
    'tag(2, hex_bytes)': () => tag(2, hex_bytes('010000000000000000')),
    'tag_bignum(2n**64n)': () => w(tag_bignum, 2n ** 64n),
  },
  'c349010000000000000000': {
    'tag(3, hex_bytes)': () => tag(3, hex_bytes('010000000000000000')),
    'tag_bignum(-(2n**64n)-1n)': () => w(tag_bignum, -(2n ** 64n) - 1n),
  },

  // Negative integers (major type 1)
  '3bffffffffffffffff': {
    'w_bigint(-(2n**64n))': () => w(w_bigint, -(2n ** 64n)),
    'tag_bignum(-(2n**64n))': () => w(tag_bignum, -(2n ** 64n)),
  },
  '20': { 'w_int(-1)': () => w(w_int, -1) },
  '29': { 'w_int(-10)': () => w(w_int, -10) },
  '3863': { 'w_int(-100)': () => w(w_int, -100) },
  '3903e7': { 'w_int(-1000)': () => w(w_int, -1000) },

  // Floating point
  'f90000': { 'w_f16(0)': () => w(w_f16, 0) },
  'f98000': { 'w_f16(-0)': () => w(w_f16, -0) },
  'f93c00': { 'w_f16(1)': () => w(w_f16, 1) },
  'fb3ff199999999999a': { 'w_f64(1.1)': () => w(w_f64, 1.1), 'w_float(1.1)': () => w(w_float, 1.1) },
  'f93e00': { 'w_f16(1.5)': () => w(w_f16, 1.5) },
  'f97bff': { 'w_f16(65504)': () => w(w_f16, 65504) },
  'fa47c35000': { 'w_f32(100000)': () => w(w_f32, 100000), 'w_float(100000)': () => w(w_float, 100000) },
  'fa7f7fffff': {
    'w_f32(3.4028234663852886e+38)': () => w(w_f32, 3.4028234663852886e+38),
    'w_float(3.4028234663852886e+38)': () => w(w_float, 3.4028234663852886e+38),
  },
  'fb7e37e43c8800759c': { 'w_f64(1e300)': () => w(w_f64, 1e300), 'w_float(1e300)': () => w(w_float, 1e300) },
  'f90001': { 'w_f16(5.960464477539063e-8)': () => w(w_f16, 5.960464477539063e-8) },
  'f90400': { 'w_f16(0.00006103515625)': () => w(w_f16, 0.00006103515625) },
  'f9c400': { 'w_f16(-4)': () => w(w_f16, -4) },
  'fbc010666666666666': { 'w_f64(-4.1)': () => w(w_f64, -4.1), 'w_float(-4.1)': () => w(w_float, -4.1) },
  'f97c00': { 'w_f16(Infinity)': () => w(w_f16, Infinity) },
  'f97e00': { 'w_f16(NaN)': () => w(w_f16, NaN) },
  'f9fc00': { 'w_f16(-Infinity)': () => w(w_f16, -Infinity) },
  'fa7f800000': {
    'w_f32(Infinity)': () => w(w_f32, Infinity), 'w_float(Infinity)': () => w(w_float, Infinity),
  },
  'fa7fc00000': { 'w_f32(NaN)': () => w(w_f32, NaN), 'w_float(NaN)': () => w(w_float, NaN) },
  'faff800000': {
    'w_f32(-Infinity)': () => w(w_f32, -Infinity), 'w_float(-Infinity)': () => w(w_float, -Infinity),
  },
  'fb7ff0000000000000': { 'w_f64(Infinity)': () => w(w_f64, Infinity) },
  'fb7ff8000000000000': { 'w_f64(NaN)': () => w(w_f64, NaN) },
  'fbfff0000000000000': { 'w_f64(-Infinity)': () => w(w_f64, -Infinity) },

  // Simple values (major type 7)
  'f4': { 'w_bool(false)': () => w(w_bool, false), 'w_simple(20)': () => w(w_simple, 20) },
  'f5': { 'w_bool(true)': () => w(w_bool, true), 'w_simple(21)': () => w(w_simple, 21) },
  'f6': { 'w_null()': () => w(w_null), 'w_simple(22)': () => w(w_simple, 22) },
  'f7': { 'w_undefined()': () => w(w_undefined), 'w_simple(23)': () => w(w_simple, 23) },
  'f0': { 'w_simple(16)': () => w(w_simple, 16) },
  // not well-formed per RFC 8949 §3.3, so the library's w_simple(24) throws
  'f818': { 'raw_simple(24)': () => raw_simple(24) },
  'f8ff': { 'w_simple(255)': () => w(w_simple, 255) },

  // Tags (major type 6)
  'c074323031332d30332d32315432303a30343a30305a': {
    'tag(0, utf8_text)': () => tag(0, utf8_text('2013-03-21T20:04:00Z')),
  },
  'c11a514b67b0': { 'tag(1, int)': () => tag(1, w(w_int, 1363896240)) },
  'c1fb41d452d9ec200000': { 'tag(1, float)': () => tag(1, w(w_float, 1363896240.5)) },
  'd74401020304': { 'tag(23, hex_bytes)': () => tag(23, hex_bytes('01020304')) },
  'd818456449455446': { 'tag(24, hex_bytes)': () => tag(24, hex_bytes('6449455446')) },
  'd82076687474703a2f2f7777772e6578616d706c652e636f6d': {
    'tag(32, utf8_text)': () => tag(32, utf8_text('http://www.example.com')),
  },

  // Byte and text strings (major types 2, 3)
  '40': {
    "hex_bytes('')": () => hex_bytes(''),
    'w_bytes(U8.of())': () => w(w_bytes, U8.of()),
    'w_bytes(new ArrayBuffer(0))': () => w(w_bytes, new ArrayBuffer(0)),
  },
  '4401020304': {
    "hex_bytes('01020304')": () => hex_bytes('01020304'),
    'w_bytes(U8.of(1,2,3,4))': () => w(w_bytes, U8.of(1, 2, 3, 4)),
    'w_bytes(U8.of(1,2,3,4).buffer)': () => w(w_bytes, U8.of(1, 2, 3, 4).buffer),
    "w_bytes(from_hex('01020304'))": () => w(w_bytes, from_hex('01020304')),
  },
  '60': { "utf8_text('')": () => utf8_text(''), "w_text('')": () => w(w_text, '') },
  '6161': { "utf8_text('a')": () => utf8_text('a'), "w_text('a')": () => w(w_text, 'a') },
  '6449455446': { "utf8_text('IETF')": () => utf8_text('IETF'), "w_text('IETF')": () => w(w_text, 'IETF') },
  '62225c': { 'utf8_text(\'"\\\\\')': () => utf8_text('"\\'), 'w_text(\'"\\\\\')': () => w(w_text, '"\\') },
  '62c3bc': { "utf8_text('ü')": () => utf8_text('ü'), "w_text('ü')": () => w(w_text, 'ü') },
  '63e6b0b4': { "utf8_text('水')": () => utf8_text('水'), "w_text('水')": () => w(w_text, '水') },
  '64f0908591': { "utf8_text('𐅑')": () => utf8_text('𐅑'), "w_text('𐅑')": () => w(w_text, '𐅑') },

  // Arrays and maps (major types 4, 5)
  '80': { 'array()': () => array() },
  '83010203': { 'array(1,2,3)': () => array(...ints(1, 2, 3)) },
  '8301820203820405': {
    'array(1,array(2,3),array(4,5))': () => array(w(w_int, 1), array(...ints(2, 3)), array(...ints(4, 5))),
  },
  '98190102030405060708090a0b0c0d0e0f101112131415161718181819': {
    'array(1..25)': () => array(...one_to_25),
  },
  'a0': { 'map()': () => map() },
  'a201020304': { 'map(1:2,3:4)': () => map(...ints(1, 2, 3, 4)) },
  'a26161016162820203': {
    "map('a':1,'b':array(2,3))": () => map(utf8_text('a'), w(w_int, 1), utf8_text('b'), array(...ints(2, 3))),
  },
  '826161a161626163': {
    "array('a',map('b':'c'))": () => array(utf8_text('a'), map(utf8_text('b'), utf8_text('c'))),
  },
  'a56161614161626142616361436164614461656145': {
    "map('a':'A',...,'e':'E')": () => map(...[...'abcde'].flatMap(k => [utf8_text(k), utf8_text(k.toUpperCase())])),
  },

  // Indefinite-length items (header | 31 ... h_brk)
  '5f42010243030405ff': {
    'bytes_(..)': () => bytes_(hex_bytes('0102'), hex_bytes('030405')),
    'w_ind_bytes(..)': () => w(w_ind_bytes, [U8.of(1, 2), U8.of(3, 4, 5)]),
  },
  '7f657374726561646d696e67ff': {
    'text_(..)': () => text_(utf8_text('strea'), utf8_text('ming')),
    "w_ind_text(['strea','ming'])": () => w(w_ind_text, ['strea', 'ming']),
  },
  '9fff': { 'array_()': () => array_() },
  '9f018202039f0405ffff': {
    'array_(1,array(2,3),array_(4,5))': () => array_(w(w_int, 1), array(...ints(2, 3)), array_(...ints(4, 5))),
  },
  '9f01820203820405ff': {
    'array_(1,array(2,3),array(4,5))': () => array_(w(w_int, 1), array(...ints(2, 3)), array(...ints(4, 5))),
  },
  '83018202039f0405ff': {
    'array(1,array(2,3),array_(4,5))': () => array(w(w_int, 1), array(...ints(2, 3)), array_(...ints(4, 5))),
  },
  '83019f0203ff820405': {
    'array(1,array_(2,3),array(4,5))': () => array(w(w_int, 1), array_(...ints(2, 3)), array(...ints(4, 5))),
  },
  '9f0102030405060708090a0b0c0d0e0f101112131415161718181819ff': {
    'array_(1..25)': () => array_(...one_to_25),
  },
  'bf61610161629f0203ffff': {
    "map_('a':1,'b':array_(2,3))": () => map_(utf8_text('a'), w(w_int, 1), utf8_text('b'), array_(...ints(2, 3))),
  },
  '826161bf61626163ff': {
    "array('a',map_('b':'c'))": () => array(utf8_text('a'), map_(utf8_text('b'), utf8_text('c'))),
  },
  'bf6346756ef563416d7421ff': {
    "map_('Fun':true,'Amt':-2)": () => map_(utf8_text('Fun'), 0xf5, utf8_text('Amt'), w(w_int, -2)),
  },
}


const describe_vector = v => {
  const d = v.diagnostic ?? JSON.stringify(v.decoded)
  return `${v.hex.length > 24 ? v.hex.slice(0, 22) + '…' : v.hex}  ${d.length > 40 ? d.slice(0, 39) + '…' : d}`
}

/** One nested suite per vector, one test per atom expression. */
export const appendix_a = Object.fromEntries(
  vectors.map(v => [
    describe_vector(v),
    Object.fromEntries(
      Object.entries(ENCODINGS[v.hex] ?? {}).map(([label, encode]) =>
        [label, () => assert.bytes(encode(), v.hex)])),
  ]))

export const coverage = {
  'every Appendix A vector has an atom encoding'() {
    const missing = vectors.filter(v => !ENCODINGS[v.hex]).map(v => v.hex)
    assert.ok(missing.length === 0, `unmapped vectors: ${missing.join(', ')}`)
  },
  'every atom encoding matches an Appendix A vector'() {
    const known = new Set(vectors.map(v => v.hex))
    const extra = Object.keys(ENCODINGS).filter(h => !known.has(h))
    assert.ok(extra.length === 0, `encodings without a vector: ${extra.join(', ')}`)
  },
}
