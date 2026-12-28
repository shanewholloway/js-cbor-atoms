// RFC 8949 Appendix A test vectors, expressed as compositions of atoms.
//
// Every upstream vector must have an entry in ENCODINGS (checked below), so a
// refreshed vector file with new cases fails loudly until they are mapped.
import vectors from '../vectors/appendix_a.json' with {type: 'json'}
import * as assert from '../assert.js'
import {
  U8, mval, int, bstr, tstr, ind_bstr, ind_tstr, bigint, float, f16, f32, f64,
  v0, v_zero, p1, p10, p23, n1, n10,
  simple, v_false, v_true, v_null, v_undefined,
  v_bstr0, v_tstr0, h_arr0, h_map0,
  inf, pos_inf, neg_inf, nan,
} from '../../src/encoder_core.js'
import { bignum } from '../../src/encoder.js'
import {
  cat, from_hex, hex_bstr, utf8_tstr, arr, map, tag, raw_simple,
  bstr_, tstr_, arr_, map_,
} from '../cbor.js'

const ints = (...vs) => vs.map(v => int(v))
const one_to_25 = ints(...Array.from({ length: 25 }, (_, i) => i + 1))
const b = v => U8.of(v) // single-byte constant -> Uint8Array

// hex -> { label: () => Uint8Array }
const ENCODINGS = {
  // Unsigned integers (major type 0)
  '00': { 'int(0)': () => int(0), 'v0': () => b(v0), 'v_zero': () => b(v_zero) },
  '01': { 'int(1)': () => int(1), 'p1': () => b(p1) },
  '0a': { 'int(10)': () => int(10), 'p10': () => b(p10) },
  '17': { 'int(23)': () => int(23), 'p23': () => b(p23) },
  '1818': { 'int(24)': () => int(24) },
  '1819': { 'int(25)': () => int(25) },
  '1864': { 'int(100)': () => int(100) },
  '1903e8': { 'int(1000)': () => int(1000) },
  '1a000f4240': { 'int(1000000)': () => int(1000000) },
  '1b000000e8d4a51000': { 'int(1000000000000)': () => int(1000000000000) },
  '1bffffffffffffffff': {
    'bigint(2n**64n-1n)': () => bigint(2n ** 64n - 1n),
    'bignum(2n**64n-1n)': () => bignum(2n ** 64n - 1n),
  },

  // Bignums (tags 2 and 3)
  'c249010000000000000000': {
    'tag(2, hex_bstr)': () => tag(2, hex_bstr('010000000000000000')),
    'bignum(2n**64n)': () => bignum(2n ** 64n),
  },
  'c349010000000000000000': {
    'tag(3, hex_bstr)': () => tag(3, hex_bstr('010000000000000000')),
    'bignum(-(2n**64n)-1n)': () => bignum(-(2n ** 64n) - 1n),
  },

  // Negative integers (major type 1)
  '3bffffffffffffffff': {
    'bigint(-(2n**64n))': () => bigint(-(2n ** 64n)),
    'bignum(-(2n**64n))': () => bignum(-(2n ** 64n)),
  },
  '20': { 'int(-1)': () => int(-1), 'n1': () => b(n1) },
  '29': { 'int(-10)': () => int(-10), 'n10': () => b(n10) },
  '3863': { 'int(-100)': () => int(-100) },
  '3903e7': { 'int(-1000)': () => int(-1000) },

  // Floating point
  'f90000': { 'f16(0)': () => f16(0) },
  'f98000': { 'f16(-0)': () => f16(-0) },
  'f93c00': { 'f16(1)': () => f16(1) },
  'fb3ff199999999999a': { 'f64(1.1)': () => f64(1.1), 'float(1.1)': () => float(1.1) },
  'f93e00': { 'f16(1.5)': () => f16(1.5) },
  'f97bff': { 'f16(65504)': () => f16(65504) },
  'fa47c35000': { 'f32(100000)': () => f32(100000), 'float(100000)': () => float(100000) },
  'fa7f7fffff': {
    'f32(3.4028234663852886e+38)': () => f32(3.4028234663852886e+38),
    'float(3.4028234663852886e+38)': () => float(3.4028234663852886e+38),
  },
  'fb7e37e43c8800759c': { 'f64(1e300)': () => f64(1e300), 'float(1e300)': () => float(1e300) },
  'f90001': { 'f16(5.960464477539063e-8)': () => f16(5.960464477539063e-8) },
  'f90400': { 'f16(0.00006103515625)': () => f16(0.00006103515625) },
  'f9c400': { 'f16(-4)': () => f16(-4) },
  'fbc010666666666666': { 'f64(-4.1)': () => f64(-4.1), 'float(-4.1)': () => float(-4.1) },
  'f97c00': { 'f16(Infinity)': () => f16(Infinity) },
  'f97e00': { 'f16(NaN)': () => f16(NaN) },
  'f9fc00': { 'f16(-Infinity)': () => f16(-Infinity) },
  'fa7f800000': {
    'f32(Infinity)': () => f32(Infinity), 'float(Infinity)': () => float(Infinity),
    'inf()': () => inf(), 'pos_inf()': () => pos_inf(),
  },
  'fa7fc00000': { 'f32(NaN)': () => f32(NaN), 'float(NaN)': () => float(NaN), 'nan()': () => nan() },
  'faff800000': {
    'f32(-Infinity)': () => f32(-Infinity), 'float(-Infinity)': () => float(-Infinity),
    'neg_inf()': () => neg_inf(),
  },
  'fb7ff0000000000000': { 'f64(Infinity)': () => f64(Infinity) },
  'fb7ff8000000000000': { 'f64(NaN)': () => f64(NaN) },
  'fbfff0000000000000': { 'f64(-Infinity)': () => f64(-Infinity) },

  // Simple values (major type 7)
  'f4': { 'v_false': () => b(v_false), 'simple(20)': () => simple(20) },
  'f5': { 'v_true': () => b(v_true), 'simple(21)': () => simple(21) },
  'f6': { 'v_null': () => b(v_null), 'simple(22)': () => simple(22) },
  'f7': { 'v_undefined': () => b(v_undefined), 'simple(23)': () => simple(23) },
  'f0': { 'simple(16)': () => simple(16) },
  // not well-formed per RFC 8949 §3.3, so the library's simple(24) throws
  'f818': { 'raw_simple(24)': () => raw_simple(24) },
  'f8ff': { 'simple(255)': () => simple(255) },

  // Tags (major type 6)
  'c074323031332d30332d32315432303a30343a30305a': {
    'tag(0, utf8_tstr)': () => tag(0, utf8_tstr('2013-03-21T20:04:00Z')),
  },
  'c11a514b67b0': { 'tag(1, int)': () => tag(1, int(1363896240)) },
  'c1fb41d452d9ec200000': { 'tag(1, float)': () => tag(1, float(1363896240.5)) },
  'd74401020304': { 'tag(23, hex_bstr)': () => tag(23, hex_bstr('01020304')) },
  'd818456449455446': { 'tag(24, hex_bstr)': () => tag(24, hex_bstr('6449455446')) },
  'd82076687474703a2f2f7777772e6578616d706c652e636f6d': {
    'tag(32, utf8_tstr)': () => tag(32, utf8_tstr('http://www.example.com')),
  },

  // Byte and text strings (major types 2, 3)
  '40': {
    "hex_bstr('')": () => hex_bstr(''),
    'bstr(U8.of())': () => bstr(U8.of()),
    'bstr(new ArrayBuffer(0))': () => bstr(new ArrayBuffer(0)),
    'v_bstr0': () => b(v_bstr0),
  },
  '4401020304': {
    "hex_bstr('01020304')": () => hex_bstr('01020304'),
    'bstr(U8.of(1,2,3,4))': () => bstr(U8.of(1, 2, 3, 4)),
    'bstr(U8.of(1,2,3,4).buffer)': () => bstr(U8.of(1, 2, 3, 4).buffer),
    "bstr(from_hex('01020304'))": () => bstr(from_hex('01020304')),
  },
  '60': { "utf8_tstr('')": () => utf8_tstr(''), "tstr('')": () => tstr(''), 'v_tstr0': () => b(v_tstr0) },
  '6161': { "utf8_tstr('a')": () => utf8_tstr('a'), "tstr('a')": () => tstr('a') },
  '6449455446': { "utf8_tstr('IETF')": () => utf8_tstr('IETF'), "tstr('IETF')": () => tstr('IETF') },
  '62225c': { 'utf8_tstr(\'"\\\\\')': () => utf8_tstr('"\\'), 'tstr(\'"\\\\\')': () => tstr('"\\') },
  '62c3bc': { "utf8_tstr('ü')": () => utf8_tstr('ü'), "tstr('ü')": () => tstr('ü') },
  '63e6b0b4': { "utf8_tstr('水')": () => utf8_tstr('水'), "tstr('水')": () => tstr('水') },
  '64f0908591': { "utf8_tstr('𐅑')": () => utf8_tstr('𐅑'), "tstr('𐅑')": () => tstr('𐅑') },

  // Arrays and maps (major types 4, 5)
  '80': { 'arr()': () => arr(), 'h_arr0': () => b(h_arr0) },
  '83010203': { 'arr(1,2,3)': () => arr(...ints(1, 2, 3)) },
  '8301820203820405': {
    'arr(1,arr(2,3),arr(4,5))': () => arr(int(1), arr(...ints(2, 3)), arr(...ints(4, 5))),
  },
  '98190102030405060708090a0b0c0d0e0f101112131415161718181819': {
    'arr(1..25)': () => arr(...one_to_25),
  },
  'a0': { 'map()': () => map(), 'h_map0': () => b(h_map0) },
  'a201020304': { 'map(1:2,3:4)': () => map(...ints(1, 2, 3, 4)) },
  'a26161016162820203': {
    "map('a':1,'b':arr(2,3))": () => map(utf8_tstr('a'), int(1), utf8_tstr('b'), arr(...ints(2, 3))),
  },
  '826161a161626163': {
    "arr('a',map('b':'c'))": () => arr(utf8_tstr('a'), map(utf8_tstr('b'), utf8_tstr('c'))),
  },
  'a56161614161626142616361436164614461656145': {
    "map('a':'A',...,'e':'E')": () => map(...[...'abcde'].flatMap(k => [utf8_tstr(k), utf8_tstr(k.toUpperCase())])),
  },

  // Indefinite-length items (header | 31 ... h_brk)
  '5f42010243030405ff': {
    'bstr_(..)': () => bstr_(hex_bstr('0102'), hex_bstr('030405')),
    'ind_bstr(..)': () => [...ind_bstr([U8.of(1, 2), U8.of(3, 4, 5)])],
  },
  '7f657374726561646d696e67ff': {
    'tstr_(..)': () => tstr_(utf8_tstr('strea'), utf8_tstr('ming')),
    "ind_tstr(['strea','ming'])": () => [...ind_tstr(['strea', 'ming'])],
  },
  '9fff': { 'arr_()': () => arr_() },
  '9f018202039f0405ffff': {
    'arr_(1,arr(2,3),arr_(4,5))': () => arr_(int(1), arr(...ints(2, 3)), arr_(...ints(4, 5))),
  },
  '9f01820203820405ff': {
    'arr_(1,arr(2,3),arr(4,5))': () => arr_(int(1), arr(...ints(2, 3)), arr(...ints(4, 5))),
  },
  '83018202039f0405ff': {
    'arr(1,arr(2,3),arr_(4,5))': () => arr(int(1), arr(...ints(2, 3)), arr_(...ints(4, 5))),
  },
  '83019f0203ff820405': {
    'arr(1,arr_(2,3),arr(4,5))': () => arr(int(1), arr_(...ints(2, 3)), arr(...ints(4, 5))),
  },
  '9f0102030405060708090a0b0c0d0e0f101112131415161718181819ff': {
    'arr_(1..25)': () => arr_(...one_to_25),
  },
  'bf61610161629f0203ffff': {
    "map_('a':1,'b':arr_(2,3))": () => map_(utf8_tstr('a'), int(1), utf8_tstr('b'), arr_(...ints(2, 3))),
  },
  '826161bf61626163ff': {
    "arr('a',map_('b':'c'))": () => arr(utf8_tstr('a'), map_(utf8_tstr('b'), utf8_tstr('c'))),
  },
  'bf6346756ef563416d7421ff': {
    "map_('Fun':true,'Amt':-2)": () => map_(utf8_tstr('Fun'), v_true, utf8_tstr('Amt'), int(-2)),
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
