// Decoding: rval_core over every major type.
//
// Appendix A supplies the well-formed vectors. As with encoding, each upstream
// vector must have an entry here, so a refreshed file fails until it is mapped.
// Nesting is not checked at this level; see decode_value.js.
import vectors from '../vectors/appendix_a.json' with {type: 'json'}
import * as assert from '../assert.js'
import { from_hex } from '../cbor.js'
import {
  rval_core, bind_rval, neg, u32, u64, buf, str, _rd,
  f16 as rd_f16, f32 as rd_f32, f64 as rd_f64,
} from '../../src/decoder_core.js'

const utf8 = new TextEncoder()
const readers = { neg, u32, u64, f16: rd_f16, f32: rd_f32, f64: rd_f64 }
const read_header = bind_rval(readers) // no string bodies

/** Every entry of `u8` from `i`, in byte order; an underflow is the last. */
function read_all(u8, i = 0) {
  const ops = []
  while (i < u8.length) {
    const e = rval_core(u8, i)
    ops.push(e)
    if (e.op === 'und') break // zero width
    i += e.w
  }
  return ops
}

// Expected ops: [op, value, header width, body width]
const uint = (v, w = 1) => ['pos', v, w, 0]
const nint = (v, w = 1) => ['neg', v, w, 0]
const bstr = (h, w = 1) => ['buf', from_hex(h), w, h.length / 2]
const tstr = (s, w = 1) => ['str', s, w, utf8.encode(s).length]
const arr = (n, w = 1) => ['arr', n, w, 0] // undefined: indefinite-length
const map = (n, w = 1) => ['map', n, w, 0] // undefined: indefinite-length
const tag = (n, w = 1) => ['tag', n, w, 0]
const lit = v => ['lit', v, 1, 0]
const simple = (n, w = 1) => ['smp', ['simple', n], w, 0]
const f16 = v => ['f16', v, 3, 0]
const f32 = v => ['f32', v, 5, 0]
const f64 = v => ['f64', v, 9, 0]
const brk = ['brk', undefined, 1, 0]

const one_to_25 = Array.from({ length: 25 }, (_, i) => uint(i + 1, i + 1 < 24 ? 1 : 2))

const show = v => v instanceof Uint8Array ? `h'${assert.hex(v)}'`
  : typeof v === 'bigint' ? `${v}n`
  : Object.is(v, -0) ? '-0'
  : typeof v === 'string' ? JSON.stringify(v)
  : String(v)

const same = (a, b) => b instanceof Uint8Array
  ? a instanceof Uint8Array && assert.hex(a) === assert.hex(b)
  : Array.isArray(b) ? Array.isArray(a) && a.length === b.length && b.every((v, i) => same(a[i], v))
  : Object.is(a, b)

/** Assert ops, values, and that op widths (header and body) add up to the input. */
function check(u8, expected, i = 0) {
  const ops = read_all(u8, i)
  const got = ops.map(t => `${t.op}:${show(t.v)}`).join(' ')
  const want = expected.map(([op, v]) => `${op}:${show(v)}`).join(' ')
  assert.ok(ops.length === expected.length, `expected ${want}, got ${got}`)

  expected.forEach(([op, v, width, body], n) => {
    const t = ops[n]
    assert.ok(t.op === op && same(t.v, v), `op ${n}: expected ${want}, got ${got}`)
    assert.equal(t.w, width + body, `op ${n} (${op}): expected width ${width + body}, got ${t.w}`)
    i += t.w
  })
  assert.equal(i, u8.length, `ops cover ${i} of ${u8.length} bytes`)
}

const cases = table => Object.fromEntries(Object.entries(table).map(
  ([h, expected]) => [h, () => check(from_hex(h), expected)]))

const rejects = (...hexes) => Object.fromEntries(hexes.map(
  h => [h, () => { assert.throws(() => read_all(from_hex(h)), SyntaxError) }]))

// Well-formed, but outside what this library decodes: a plain Error
const unsupported = h => () => {
  const err = assert.throws(() => read_all(from_hex(h)))
  assert.ok(err.constructor === Error, `expected a plain Error, got ${err.name}: ${err.message}`)
}


//////////////////////////////////////////////////////
// RFC 8949 Appendix A

const APPENDIX_A = {
  // Unsigned integers (major type 0); BigInt above 2**53 - 1
  '00': [uint(0)],
  '01': [uint(1)],
  '0a': [uint(10)],
  '17': [uint(23)],
  '1818': [uint(24, 2)],
  '1819': [uint(25, 2)],
  '1864': [uint(100, 2)],
  '1903e8': [uint(1000, 3)],
  '1a000f4240': [uint(1000000, 5)],
  '1b000000e8d4a51000': [uint(1000000000000, 9)],
  '1bffffffffffffffff': [uint(2n ** 64n - 1n, 9)],

  // Negative integers (major type 1)
  '20': [nint(-1)],
  '29': [nint(-10)],
  '3863': [nint(-100, 2)],
  '3903e7': [nint(-1000, 3)],
  '3bffffffffffffffff': [nint(-(2n ** 64n), 9)],

  // Byte strings (major type 2)
  '40': [bstr('')],
  '4401020304': [bstr('01020304')],

  // Text strings (major type 3)
  '60': [tstr('')],
  '6161': [tstr('a')],
  '6449455446': [tstr('IETF')],
  '62225c': [tstr('"\\')],
  '62c3bc': [tstr('ü')],
  '63e6b0b4': [tstr('水')],
  '64f0908591': [tstr('𐅑')],

  // Arrays (major type 4)
  '80': [arr(0)],
  '83010203': [arr(3), uint(1), uint(2), uint(3)],
  '8301820203820405': [arr(3), uint(1), arr(2), uint(2), uint(3), arr(2), uint(4), uint(5)],
  '98190102030405060708090a0b0c0d0e0f101112131415161718181819': [arr(25, 2), ...one_to_25],
  '9fff': [arr(undefined), brk],
  '9f018202039f0405ffff': [arr(undefined), uint(1), arr(2), uint(2), uint(3), arr(undefined), uint(4), uint(5), brk, brk],
  '9f01820203820405ff': [arr(undefined), uint(1), arr(2), uint(2), uint(3), arr(2), uint(4), uint(5), brk],
  '83018202039f0405ff': [arr(3), uint(1), arr(2), uint(2), uint(3), arr(undefined), uint(4), uint(5), brk],
  '83019f0203ff820405': [arr(3), uint(1), arr(undefined), uint(2), uint(3), brk, arr(2), uint(4), uint(5)],
  '9f0102030405060708090a0b0c0d0e0f101112131415161718181819ff': [arr(undefined), ...one_to_25, brk],

  // Maps (major type 5)
  'a0': [map(0)],
  'a201020304': [map(2), uint(1), uint(2), uint(3), uint(4)],
  'a26161016162820203': [map(2), tstr('a'), uint(1), tstr('b'), arr(2), uint(2), uint(3)],
  '826161a161626163': [arr(2), tstr('a'), map(1), tstr('b'), tstr('c')],
  'a56161614161626142616361436164614461656145': [map(5), ...[...'aAbBcCdDeE'].map(s => tstr(s))],
  'bf61610161629f0203ffff': [map(undefined), tstr('a'), uint(1), tstr('b'), arr(undefined), uint(2), uint(3), brk, brk],
  '826161bf61626163ff': [arr(2), tstr('a'), map(undefined), tstr('b'), tstr('c'), brk],
  'bf6346756ef563416d7421ff': [map(undefined), tstr('Fun'), lit(true), tstr('Amt'), nint(-2), brk],

  // Tags (major type 6)
  'c249010000000000000000': [tag(2), bstr('010000000000000000')],
  'c349010000000000000000': [tag(3), bstr('010000000000000000')],
  'c074323031332d30332d32315432303a30343a30305a': [tag(0), tstr('2013-03-21T20:04:00Z')],
  'c11a514b67b0': [tag(1), uint(1363896240, 5)],
  'c1fb41d452d9ec200000': [tag(1), f64(1363896240.5)],
  'd74401020304': [tag(23), bstr('01020304')],
  'd818456449455446': [tag(24, 2), bstr('6449455446')],
  'd82076687474703a2f2f7777772e6578616d706c652e636f6d': [tag(32, 2), tstr('http://www.example.com')],

  // Simple values and floats (major type 7)
  'f4': [lit(false)],
  'f5': [lit(true)],
  'f6': [lit(null)],
  'f7': [lit(undefined)],
  'f0': [simple(16)],
  'f8ff': [simple(255, 2)],
  'f90000': [f16(0)],
  'f98000': [f16(-0)],
  'f93c00': [f16(1)],
  'f93e00': [f16(1.5)],
  'f97bff': [f16(65504)],
  'f90001': [f16(5.960464477539063e-8)],
  'f90400': [f16(0.00006103515625)],
  'f9c400': [f16(-4)],
  'f97c00': [f16(Infinity)],
  'f97e00': [f16(NaN)],
  'f9fc00': [f16(-Infinity)],
  'fa47c35000': [f32(100000)],
  'fa7f7fffff': [f32(3.4028234663852886e+38)],
  'fa7f800000': [f32(Infinity)],
  'fa7fc00000': [f32(NaN)],
  'faff800000': [f32(-Infinity)],
  'fb3ff199999999999a': [f64(1.1)],
  'fb7e37e43c8800759c': [f64(1e300)],
  'fbc010666666666666': [f64(-4.1)],
  'fb7ff0000000000000': [f64(Infinity)],
  'fb7ff8000000000000': [f64(NaN)],
  'fbfff0000000000000': [f64(-Infinity)],
}

// Vectors without a plain expectation above
const APPENDIX_A_OTHER = {
  // not well-formed per RFC 8949 §3.3, though upstream still includes it
  'f818': rejects('f818')['f818'],
  // indefinite-length strings are not supported, by design
  '5f42010243030405ff': unsupported('5f42010243030405ff'),
  '7f657374726561646d696e67ff': unsupported('7f657374726561646d696e67ff'),
}

export const appendix_a = { ...cases(APPENDIX_A), ...APPENDIX_A_OTHER }

export const coverage = {
  'Appendix A vectors and expectations match one to one'() {
    const known = new Set(vectors.map(v => v.hex))
    const missing = [...known].filter(h => !Object.hasOwn(appendix_a, h))
    const extra = Object.keys(appendix_a).filter(h => !known.has(h))
    assert.ok(!missing.length && !extra.length, `unmapped: ${missing}; without a vector: ${extra}`)
  },
}


//////////////////////////////////////////////////////
// Beyond Appendix A, by major type

const X24 = 'ab'.repeat(24), X256 = 'cd'.repeat(256), X65536 = 'ef'.repeat(65536)
const A24 = '61'.repeat(24), A256 = '61'.repeat(256), A65536 = '61'.repeat(65536)

export const unsigned = cases({
  '18ff': [uint(0xff, 2)],
  '190100': [uint(0x100, 3)],
  '19ffff': [uint(0xffff, 3)],
  '1a00010000': [uint(0x10000, 5)],
  '1affffffff': [uint(0xffffffff, 5)], // stays unsigned
  '1b0000000100000000': [uint(0x100000000, 9)],
  '1800': [uint(0, 2)], // non-preferred widths are well-formed
  '1b0000000000000000': [uint(0, 9)],
  '1b001fffffffffffff': [uint(2 ** 53 - 1, 9)], // the last number
  '1b0020000000000000': [uint(2n ** 53n, 9)],
  '1b0020000000000001': [uint(2n ** 53n + 1n, 9)],
})

export const negative = cases({
  '37': [nint(-24)],
  '3818': [nint(-25, 2)],
  '38ff': [nint(-256, 2)],
  '39ffff': [nint(-65536, 3)],
  '3a00010000': [nint(-65537, 5)],
  '3affffffff': [nint(-4294967296, 5)],
  '3b0000000100000000': [nint(-4294967297, 9)],
  '3b001fffffffffffff': [nint(-(2 ** 53), 9)], // by its argument, as above
  '3b0020000000000000': [nint(-(2n ** 53n) - 1n, 9)],
})

export const byte_strings = {
  '1-byte length': () => check(from_hex('5818' + X24), [bstr(X24, 2)]),
  '2-byte length': () => check(from_hex('590100' + X256), [bstr(X256, 3)]),
  '4-byte length': () => check(from_hex('5a00010000' + X65536), [bstr(X65536, 5)]),
  'body bytes are not decoded as items': () => check(from_hex('43ff1cf501'), [bstr('ff1cf5'), uint(1)]),
}

export const text_strings = {
  '1-byte length': () => check(from_hex('7818' + A24), [tstr('a'.repeat(24), 2)]),
  '2-byte length': () => check(from_hex('790100' + A256), [tstr('a'.repeat(256), 3)]),
  '4-byte length': () => check(from_hex('7a00010000' + A65536), [tstr('a'.repeat(65536), 5)]),
  'length counts bytes, not characters': () => check(from_hex('63e6b0b401'), [tstr('水'), uint(1)]),
}

export const arrays = cases({
  '818180': [arr(1), arr(1), arr(0)],
  '8261614101': [arr(2), tstr('a'), bstr('01')],
  '990001f6': [arr(1, 3), lit(null)],
  '9a00000001f6': [arr(1, 5), lit(null)],
})

export const maps = cases({
  'a1810102': [map(1), arr(1), uint(1), uint(2)], // any item can be a key
  'b801f5f4': [map(1, 2), lit(true), lit(false)],
  'b90001f5f4': [map(1, 3), lit(true), lit(false)],
  'bfff': [map(undefined), brk],
})

export const tags = cases({
  'c1c200': [tag(1), tag(2), uint(0)],
  'd9d9f700': [tag(55799, 3), uint(0)],
  'da0001000000': [tag(65536, 5), uint(0)],
  'db000000000000000100': [tag(1, 9), uint(0)],
  'dbffffffffffffffff00': [tag(2n ** 64n - 1n, 9), uint(0)],
})

export const specials = cases({
  'e0': [simple(0)],
  'f3': [simple(19)],
  'f820': [simple(32, 2)],
  'ff': [brk],
})


//////////////////////////////////////////////////////
// Positions and sequences

export const positions = {
  'empty input has no ops': () => check(from_hex(''), []),
  'start index at the end has no ops': () => check(from_hex('01'), [], 1),
  'consecutive documents': () => check(from_hex('0120410061618001a0c100f5f93c00'), [
    uint(1), nint(-1), bstr('00'), tstr('a'), arr(0), uint(1), map(0), tag(1), uint(0), lit(true), f16(1)]),
  'every header width honors the start index and the view offset'() {
    for (const [h, op] of [
      ['01', uint(1)], ['18ff', uint(255, 2)], ['190100', uint(256, 3)],
      ['1a00010000', uint(65536, 5)], ['1b0000000000000001', uint(1, 9)],
      ['420102', bstr('0102')], ['626162', tstr('ab')],
      ['f93c00', f16(1)], ['fa3f800000', f32(1)], ['fb3ff0000000000000', f64(1)],
    ]) check(from_hex('ffffff' + h + 'ffff').subarray(1, -2), [op], 2)
  },
  'byte strings are views of the input, not copies'() {
    const u8 = from_hex('420102'), [t] = read_all(u8)
    assert.equal(assert.hex(t.v), '0102')
    assert.equal(t.v.buffer, u8.buffer)
    assert.equal(t.v.byteOffset, u8.byteOffset + 1)
  },
  '_rd without xform skips the body'() {
    const e = bind_rval({ str: _rd.bind(null, null) })(from_hex('626162'))
    assert.equal(e.w, 3)
    assert.equal(e.v, undefined)
  },
}


//////////////////////////////////////////////////////
// Headers alone: bind_rval without buf, str and smp

const show_entry = e => `{op: ${e.op}, w: ${e.w}, v: ${show(e.v)}}`

/** Assert that `fn` reads exactly the entry {op, w, v} at the start of `u8`. */
function check_entry(fn, u8, op, w, v) {
  const e = fn(u8), want = { op, w, v }
  assert.ok(Object.keys(e).sort().join() === 'op,v,w' && e.op === op && e.w === w && same(e.v, v),
    `expected ${show_entry(want)}, got ${show_entry(e)}`)
}

export const header_values = Object.fromEntries(Object.entries({
  '01': ['pos', 1, 1], '1903e8': ['pos', 3, 1000], '1b0000000000000001': ['pos', 9, 1],
  '20': ['neg', 1, -1], '3863': ['neg', 2, -100],
  '42': ['buf', 1, 2], '7803': ['str', 2, 3], '5f': ['buf', 1, undefined], // body not needed
  '5bffffffffffffffff': ['buf', 9, 2n ** 64n - 1n],
  '82': ['arr', 1, 2], '9f': ['arr', 1, undefined], 'bf': ['map', 1, undefined], 'c1': ['tag', 1, 1],
  'e0': ['smp', 1, 0], 'f820': ['smp', 2, 32], 'f4': ['lit', 1, false], 'f7': ['lit', 1, undefined],
  'f93c00': ['f16', 3, 1], 'fa3f800000': ['f32', 5, 1], 'fb3ff0000000000000': ['f64', 9, 1],
  'ff': ['brk', 1, undefined],
}).map(([h, want]) => [h, () => check_entry(read_header, from_hex(h), ...want)]))


//////////////////////////////////////////////////////
// Underflow: truncated input gives an `und` entry with the missing byte count

const underflows = (fns, table) => Object.fromEntries(Object.entries(table).map(
  ([h, missing]) => [h || '(empty)', () => {
    for (const fn of fns) check_entry(fn, from_hex(h), 'und', 0, missing)
  }]))

export const underflow = {
  header: underflows([rval_core, read_header], {
    '': 1, '18': 1, '19': 2, '1901': 1, '1a00': 3, '1a000000': 1, '1b': 8, '1b00000000000000': 1,
    '38': 1, '58': 1, '78': 1, '98': 1, '9b': 8, 'b8': 1, 'd8': 1,
    'f8': 1, 'f9': 2, 'f93c': 1, 'fa000000': 1, 'fb00': 7,
  }),
  string: underflows([rval_core], {
    '41': 1, '450102': 3, '5903e800': 999, '61': 1, '656162': 3, '7903e861': 999,
    '5a10000000': 2 ** 28, '7a10000000': 2 ** 28,
  }),
  'counts from the start index'() {
    const e = rval_core(from_hex('01024301'), 2)
    assert.ok(e.op === 'und' && e.v === 2, show_entry(e))
    assert.equal(read_header(from_hex('01'), 1).v, 1)
  },
}


//////////////////////////////////////////////////////
// Malformed input, and strings that are not supported

export const malformed = {
  // additional info 28..30, for each major type
  reserved: rejects(...[0, 1, 2, 3, 4, 5, 6, 7].flatMap(
    m => [28, 29, 30].map(v => (m << 5 | v).toString(16).padStart(2, '0')))),

  // simple values 0..31 in two bytes; f818 is with the vectors above
  two_byte_simple: rejects('f800', 'f814', 'f81f'),

  // integers and tags have no indefinite-length form
  indefinite: rejects('1f', '3f', 'df'),
}

// Lengths above 2**53 - 1, whether or not the bytes are there
export const string_limits = Object.fromEntries(
  ['5b0020000000000000', '7b0020000000000000', '5bffffffffffffffff', '7bffffffffffffffff'].map(
    h => [h, unsupported(h)]))

export const long_lengths = cases({
  '5b000000000000000101': [bstr('01', 9)],
  '7b000000000000000161': [tstr('a', 9)],
})


//////////////////////////////////////////////////////
// bind_rval: other operations

export const custom = {
  'another u64, which neg then converts'() {
    const big = bind_rval({ ...readers, u64: (e, u8, i) => (e = u64(e, u8, i), e.v = BigInt(e.v), e) })
    check_entry(big, from_hex('1b0000000000000001'), 'pos', 9, 1n)
    check_entry(big, from_hex('3b0000000000000001'), 'neg', 9, -2n)
    check_entry(big, from_hex('1a00000001'), 'pos', 5, 1)
  },
  'text strings as bytes'() {
    const fn = bind_rval({ ...readers, buf, str: buf })
    check_entry(fn, from_hex('626162'), 'str', 3, from_hex('6162'))
    check_entry(fn, from_hex('6261'), 'und', 0, 1)
  },
  'an operation may modify the entry, replace it, or return nothing'() {
    const fn = bind_rval({ ...readers,
      pos(e) { e.v *= 10 }, tag: e => ({ ...e, v: `#${e.v}` }), lit: () => null })
    check_entry(fn, from_hex('02'), 'pos', 1, 20)
    check_entry(fn, from_hex('da00010000'), 'tag', 5, '#65536')
    check_entry(fn, from_hex('f5'), 'lit', 1, true)
  },
  'operations receive the index the entry starts at'() {
    const seen = [], see = (e, u8, i) => { seen.push(e.op, u8.length, i) }
    const fn = bind_rval({ u32: see, pos: see, f16: see })
    fn(from_hex('00001a00000001'), 2)
    fn(from_hex('00f93c00'), 1)
    assert.equal(seen.join(), 'pos,7,2,pos,7,2,f16,4,1')
  },
  'without a number reader the header width is right, and v is a placeholder'() {
    const fn = bind_rval({})
    for (const [h, op] of Object.entries({
      '1a00000001': 'pos', '3b0000000000000001': 'neg', '9a00000001': 'arr', '5a00000001': 'buf',
      'f93c00': 'f16', 'fa3f800000': 'f32', 'fb3ff0000000000000': 'f64',
    })) {
      const e = fn(from_hex(h))
      assert.ok(e.op === op && e.w === h.length / 2 && typeof e.v === 'symbol',
        `${h}: ${show_entry(e)}`)
    }
  },
  'neg, buf and str throw without the integer readers'() {
    const fn = bind_rval({ neg, buf, str })
    for (const h of ['3a00000001', '3b0000000000000001', '5a0000000161', '7a0000000161'])
      assert.throws(() => fn(from_hex(h)), Error, h)
  },
}
