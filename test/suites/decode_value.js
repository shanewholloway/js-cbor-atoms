// Decoding to JavaScript values: decode and iter_decode, with r_any and others.
import vectors from '../vectors/appendix_a.json' with {type: 'json'}
import * as assert from '../assert.js'
import { expect } from '../assert.js'
import { cat, w, from_hex } from '../cbor.js'
import { encode, w_map, w_bighead } from '../../src/encoder_core.js'
import { encode as encode_tags } from '../../src/encoder.js'
import decode_map, {
  decode, decode_with, iter_decode, iter_decode_with, cbor_cursor, r_any, r_any_std,
  r_head, r_int, r_text, r_array, r_map, r_pairs, r_skip, as_map, as_obj, Tag, Simple,
} from '../../src/decoder.js'

// Read every document with the iterator
const all = (fn, u8) => [...iter_decode_with(fn, u8)]
const all_map = u8 => [...iter_decode(u8)]

const U8 = (...bytes) => Uint8Array.from(bytes)

// docs/decoding.md has the same: maps as objects, at every level
const as_objs = v =>
  v instanceof Map ? Object.fromEntries([...v].map(([k, x]) => [k, as_objs(x)]))
  : Array.isArray(v) ? v.map(as_objs) : v

const cases = table => Object.fromEntries(Object.entries(table).map(
  ([h, want]) => [h, () => expect(decode_map(from_hex(h)), want)]))

// Malformed however it is read
const rejects = (...hexes) => Object.fromEntries(hexes.map(h => [h, () => {
  for (const [name, fn] of Object.entries({ decode_map, all_map }))
    assert.throws(() => fn(from_hex(h)), SyntaxError, `${name} should throw SyntaxError`)
}]))


//////////////////////////////////////////////////////
// RFC 8949 Appendix A

// Vectors without an upstream `decoded` value, or where ours differs by design
const VALUES = {
  '1bffffffffffffffff': 2n ** 64n - 1n,
  '3bffffffffffffffff': -(2n ** 64n),
  'c249010000000000000000': new Tag(2, U8(1, 0, 0, 0, 0, 0, 0, 0, 0)),
  'c349010000000000000000': new Tag(3, U8(1, 0, 0, 0, 0, 0, 0, 0, 0)),
  'f97c00': Infinity, 'fa7f800000': Infinity, 'fb7ff0000000000000': Infinity,
  'f9fc00': -Infinity, 'faff800000': -Infinity, 'fbfff0000000000000': -Infinity,
  'f97e00': NaN, 'fa7fc00000': NaN, 'fb7ff8000000000000': NaN,
  'f98000': -0, // the upstream JSON drops the sign
  'f7': undefined,
  'f0': new Simple(16),
  'f8ff': new Simple(255),
  'c074323031332d30332d32315432303a30343a30305a': new Date('2013-03-21T20:04:00Z'),
  'c11a514b67b0': new Date(1363896240000),
  'c1fb41d452d9ec200000': new Date(1363896240500),
  'd74401020304': new Tag(23, U8(1, 2, 3, 4)),
  'd818456449455446': new Tag(24, U8(0x64, 0x49, 0x45, 0x54, 0x46)),
  'd82076687474703a2f2f7777772e6578616d706c652e636f6d': new URL('http://www.example.com'),
  '40': U8(),
  '4401020304': U8(1, 2, 3, 4),
  'a201020304': new Map([[1, 2], [3, 4]]),
  '5f42010243030405ff': U8(1, 2, 3, 4, 5),
}

// f818 is not well-formed
const THROWS = {
  'f818': SyntaxError,
}

export const appendix_a = Object.fromEntries(vectors.map(({ hex, decoded, ...rest }) => [hex, () => {
  const u8 = from_hex(hex)
  if (THROWS[hex]) {
    const err = assert.throws(() => decode_map(u8))
    assert.ok(err.constructor === THROWS[hex], `unexpected ${err.name}: ${err.message}`)
  } else if (Object.hasOwn(VALUES, hex)) {
    expect(decode_map(u8), VALUES[hex])
  } else {
    assert.ok(decoded !== undefined, `no expected value for ${hex} ${rest.diagnostic}`)
    expect(as_objs(decode_map(u8)), decoded) // upstream writes maps as objects
  }
}]))


//////////////////////////////////////////////////////
// Headers of every width, and their limits

const MAX = 2 ** 53 - 1
export const integers = cases({
  '18ff': 0xff, '190100': 0x100, '19ffff': 0xffff, '1a00010000': 0x10000,
  '1affffffff': 0xffffffff, // stays unsigned
  '1b0000000100000000': 0x100000000,
  '1800': 0, '1b0000000000000000': 0, // non-preferred widths are well-formed
  '1b001fffffffffffff': MAX, // the last number
  '1b0020000000000000': 2n ** 53n, '1b0020000000000001': 2n ** 53n + 1n,
  '37': -24, '3818': -25, '38ff': -256, '39ffff': -65536, '3a00010000': -65537,
  '3affffffff': -4294967296, '3b0000000100000000': -4294967297,
  '3b001fffffffffffff': -(2 ** 53), // by its argument, as above
  '3b0020000000000000': -(2n ** 53n) - 1n,
})

export const strings = {
  'every length width'() {
    for (const [size, h] of [[24, '18'], [256, '190100'], [65536, '1a00010000'], [1, '1b0000000000000001']]) {
      const width = h === '18' ? '1818' : h, body = '61'.repeat(size)
      const as = major => (parseInt(width.slice(0, 2), 16) | major << 5).toString(16) + width.slice(2)
      expect(decode_map(from_hex(as(2) + body)), new Uint8Array(size).fill(0x61))
      expect(decode_map(from_hex(as(3) + body)), 'a'.repeat(size))
    }
  },
  'body bytes are not decoded as items'() { expect(all_map(from_hex('43ff1cf501')), [U8(0xff, 0x1c, 0xf5), 1]) },
  'length counts bytes, not characters'() { expect(all_map(from_hex('63e6b0b401')), ['水', 1]) },
  'byte strings are views of the input, not copies'() {
    const u8 = from_hex('ff420102').subarray(1), v = decode_map(u8)
    expect(v, U8(1, 2))
    assert.equal(v.buffer, u8.buffer)
    assert.equal(v.byteOffset, u8.byteOffset + 1)
  },
  // whether or not the bytes are there
  'too long to have': rejects('5b0020000000000000', '7b0020000000000000', '5bffffffffffffffff', '7bffffffffffffffff'),
}

export const tags_and_specials = cases({
  'd9d9f700': new Tag(55799, 0),
  'da0001000000': new Tag(65536, 0),
  'db000000000000000600': new Tag(6, 0), 'db000000000000000105': new Date(5000),
  'dbffffffffffffffff00': new Tag(2n ** 64n - 1n, 0),
  'e0': new Simple(0), 'f3': new Simple(19), 'f820': new Simple(32),
})


//////////////////////////////////////////////////////
// Containers

export const containers = cases({
  '80': [],
  'a0': new Map(),
  '9fff': [],
  'bfff': new Map(),
  '8180': [[]],
  '828080': [[], []],
  '83a080a0': [new Map(), [], new Map()],
  '8201820203': [1, [2, 3]],
  '9f9f01ff9fffff': [[1], []],
  '82f7f6': [undefined, null],
  'a1f7f7': new Map([[undefined, undefined]]),
  'a1810102': new Map([[[1], 2]]), // any item can be a key
  'bf0180a0f5ff': new Map([[1, []], [new Map(), true]]),
  'c6f7': new Tag(6, undefined),
  '9fc6f7ff': [new Tag(6, undefined)],
  'c6c78101': new Tag(6, new Tag(7, [1])),
  '82c60102': [new Tag(6, 1), 2],
  // wider counts
  '990001f6': [null], '9a00000001f6': [null],
  'b801f5f4': new Map([[true, false]]), 'b90001f5f4': new Map([[true, false]]),
  '9b0000000000000000': [],
  '9b000000000000000101': [1],
  'bb0000000000000000': new Map(),
  'bb00000000000000010102': new Map([[1, 2]]),
})

export const nesting = {
  'large arrays'() {
    const want = Array.from({ length: 70000 }, (_, i) => i & 15)
    expect(decode_map(encode(want)), want)
  },
  // iterative, and never coerces the nested values
  'deep arrays do not overflow the stack'() {
    const depth = 100000, u8 = new Uint8Array(depth + 1).fill(0x81)
    u8[depth] = 0x07
    let v = decode_map(u8), n = 0
    for (; Array.isArray(v); v = v[0]) n++
    assert.ok(n === depth && v === 7, `depth ${n}, value ${String(v)}`)
  },
}


//////////////////////////////////////////////////////
// Malformed nesting

export const malformed = {
  ended_inside_an_item: rejects(
    '8301', '81', '8181', '9b000000000000000201', 'a1', 'a101', 'a2010203', 'c1', '81c1',
    '9f', '9f01', '9f9fff', 'bf', 'bf01', 'bf0102', '9affffffff01'),
  ended_inside_an_entry: rejects(
    '18', '1901', '6261', '4201', '5a10000000', '8119', '816261', '9f19', 'a10119', 'c118', '1b00', 'fb00'),
  // additional info 28..30, for each major type
  reserved: rejects(...[0, 1, 2, 3, 4, 5, 6, 7].flatMap(
    m => [28, 29, 30].map(v => (m << 5 | v).toString(16).padStart(2, '0')))),
  two_byte_simple: rejects('f800', 'f814', 'f81f'), // 0..31
  no_indefinite_form: rejects('1f', '3f', 'df'),
  misplaced_break: rejects(
    'ff', '81ff', '8201ff', 'a1ff', 'a101ff', 'c1ff', '9fc1ff', '9f81ff', '9f81ffff', 'bf01ff', 'bf010203ff'),
  after_a_document: Object.fromEntries(['01ff', '018301', '0119'].map(
    h => [h, () => { assert.throws(() => all_map(from_hex(h)), SyntaxError) }])),
}


//////////////////////////////////////////////////////
// One document, exactly one, or all

export const documents = {
  'r_any is the default reader'() {
    const u8 = from_hex('a10102')
    expect(decode_map(u8), new Map([[1, 2]]))
    expect(decode_with(r_any, u8), new Map([[1, 2]]))
    expect([...iter_decode_with(r_any, u8)], all_map(u8))
    assert.equal(decode_map, decode)
  },
  'decode can be a callback, as an index changes nothing'() {
    expect(['01', '8102', 'a10102'].map(from_hex).map(decode_map),
      [1, [2], new Map([[1, 2]])])
  },
  'empty input: decode throws'() { assert.throws(() => decode_map(U8()), SyntaxError) },
  'empty input: iter_decode yields nothing'() { expect(all_map(U8()), []) },

  'decode throws RangeError on leftover bytes'() {
    for (const h of ['0102', '616101', '8001', '9fff01', '01ff', '011c', '0119'])
      assert.throws(() => decode_map(from_hex(h)), RangeError, `${h} should throw RangeError`)
  },
  'decode accepts documents that end in a string'() {
    expect(decode_map(from_hex('6161')), 'a')
    expect(decode_map(from_hex('82014101')), [1, U8(1)])
  },
  // break, reserved, truncated: leftover bytes need not be CBOR
  'the first document can be read whatever follows it'() {
    for (const h of ['', '02', 'ff', '1c', '19', '450102']) {
      const u8 = from_hex('82016161' + h), c = cbor_cursor(u8)
      expect(iter_decode(u8).next().value, [1, 'a'])
      expect(r_any(c), [1, 'a'])
      assert.equal(c.i, 4)
    }
  },
  'consecutive documents'() {
    expect(all_map(from_hex('01616182020380f7a0')), [1, 'a', [2, 3], [], undefined, new Map()])
  },
  'a cursor has the position of each document'() {
    const c = cbor_cursor(from_hex('ff01616182020380019f05ff'), 1), got = []
    while (c.i < c.u8.length) got.push([c.i, r_any(c)])
    expect(got, [[1, 1], [2, 'a'], [4, [2, 3]], [7, []], [8, 1], [9, [5]]])
  },
  'documents are yielded before a later error'() {
    for (const h of ['011c', '0119', '018201']) {
      const it = iter_decode(from_hex(h))
      expect(it.next().value, 1)
      assert.throws(() => it.next(), SyntaxError, `${h} should throw SyntaxError`)
    }
  },
  'every header width honors the start index and the view offset'() {
    for (const [h, v] of Object.entries({
      '01': 1, '18ff': 255, '190100': 256, '1a00010000': 65536, '1b0000000000000001': 1,
      '1bffffffffffffffff': 2n ** 64n - 1n, '420102': U8(1, 2), '626162': 'ab',
      'f93c00': 1, 'fa3f800000': 1, 'fb3ff0000000000000': 1, '820102': [1, 2],
    })) {
      const u8 = from_hex('ffffff' + h + 'ffff').subarray(1, -2)
      const c = cbor_cursor(u8, 2)
      expect(r_any(c), v)
      assert.equal(c.i, u8.length)
    }
  },
  'any reader of one item will do'() {
    expect(decode_with(c => r_array(c, r_int), from_hex('820102')), [1, 2])
    expect(all(r_text, from_hex('61616162')), ['a', 'b'])
    assert.throws(() => decode_with(r_int, from_hex('6161')), TypeError)
    assert.throws(() => decode_with(r_int, from_hex('0102')), RangeError)
  },
}

// After a SyntaxError, how far the cursor is past the end is the least it still needs
const missing = (fn, h, i = 0) => {
  const c = cbor_cursor(from_hex(h), i)
  assert.throws(() => fn(c), SyntaxError, h)
  return c.i - c.u8.length
}
const underflows = (fns, table) => Object.fromEntries(Object.entries(table).map(
  ([h, n]) => [h || '(empty)', () => { for (const fn of fns) assert.equal(missing(fn, h), n) }]))

export const underflow = {
  header: underflows([r_any, r_skip, r_head], {
    '': 1, '18': 1, '19': 2, '1901': 1, '1a00': 3, '1a000000': 1, '1b': 8, '1b00000000000000': 1,
    '38': 1, '58': 1, '78': 1, '98': 1, '9b': 8, 'b8': 1, 'd8': 1,
    'f8': 1, 'f9': 2, 'f93c': 1, 'fa000000': 1, 'fb00': 7,
  }),
  string: underflows([r_any, r_skip], {
    '41': 1, '450102': 3, '5903e800': 999, '61': 1, '656162': 3, '7903e861': 999,
    '5a10000000': 2 ** 28, '7a10000000': 2 ** 28,
  }),
  nested: underflows([r_any, r_skip], {
    '81': 1, '8301': 1, 'a101': 1, 'c1': 1, // between items
    '8119': 2, 'a1016361': 2, // inside a nested item
  }),
  indefinite: underflows([r_any], { '9f': 1, '9f01': 1, 'bf01': 1, '9f8119': 2, '5f': 1, '7f6161': 1, '5f42': 2 }),
  'counts from the end of the input, whatever the start index'() {
    assert.equal(missing(r_any, 'ffff8119', 2), 2)
    assert.equal(missing(r_any, '01', 1), 1)
  },
  'malformed input is not taken for truncated'() {
    for (const h of ['ff', '1c', '81ff', '821c', '1f', '5f01', 'f81f', 'bf01ff'])
      assert.ok(missing(r_any, h) <= 0, h)
  },
}


//////////////////////////////////////////////////////
// Choosing what is built

// a reader that builds `res`, and else as r_any_std
const one = res => r_any_std.with(res)

const BAD_TAGS = {
  'c06662616e616e61': RangeError, 'c001': TypeError, // 'banana', and an integer, as a date
  'c16161': TypeError, 'c1f97e00': RangeError,
  'd8206161': TypeError, 'd8411a05f5e100': TypeError, 'd84143010203': RangeError,
}
export const tags = {
  'common tags are converted by decode, iter_decode and r_any'() {
    const v = [new Date(1500), new URL('http://a.example/'), 2n ** 60n, new Set([1]), Float32Array.of(1.5), Uint8Array.of(1)]
    const u8 = encode_tags(v)
    for (const got of [decode(u8), decode_with(r_any, u8), ...iter_decode(u8)]) expect(got, v)
    expect(decode(encode_tags({ a: { b: new Date(0) } })), { a: { b: new Date(0) } })
  },
  'tag 24, and others that are not common, stay as they are'() {
    expect(decode(from_hex('82d8184101c601')), [new Tag(24, U8(1)), new Tag(6, 1)])
  },
  'a common tag with bad content stays a Tag, with the error'() {
    for (const [h, ErrorType] of Object.entries(BAD_TAGS)) {
      const u8 = from_hex(h)
      for (const v of [decode(u8), ...iter_decode(u8), decode_with(r_any, u8)]) {
        assert.ok(v instanceof Tag && v.error instanceof ErrorType, h)
        expect(new Tag(v.tag, v.body), decode_with(r_any_std, u8))
      }
    }
  },
  'and the rest of the document is there'() {
    for (const h of Object.keys(BAD_TAGS)) {
      const [a, bad, m, d] = decode(from_hex('8401' + h + 'a1' + h + h + 'c100'))
      assert.ok(1 === a && bad.error && [...m.keys()][0].error && [...m.values()][0].error)
      expect(d, new Date(0))
    }
  },
  'tag_error is an option of decode and iter_decode'() {
    for (const [h, ErrorType] of Object.entries(BAD_TAGS)) {
      const u8 = from_hex(h), boom = { tag_error(err) { throw err } }
      for (const fn of [() => decode(u8, boom), () => [...iter_decode(u8, boom)], () => decode_with(r_any.with(boom), u8)]) assert.throws(fn, ErrorType, h)
      expect(decode(u8, { tag_error: (err, z) => [err instanceof ErrorType, z.tag] }), [true, decode_with(r_any_std, u8).tag])
    }
  },
  'no content of a tag makes decode throw'() {
    const items = ['00', '20', '1bffffffffffffffff', '40', '4101', '48' + '00'.repeat(8), '60', '6161', '7f6161ff', '80', '820102', '81a0', 'a0', 'a10102', 'a1616101',
      'a201020103', 'a2616101616102', 'bfff', 'c100', 'c0f6', 'd82061' + '61', 'd9010280', 'd90103a0', 'd90113a0', 'd90113a10102', 'c1fb7ff8000000000000', 'c600',
      'e0', 'f820', 'f4', 'f6', 'f7', 'f97c00', 'f97e00', 'fb7fefffffffffffff']
    for (const n of [...Array(300).keys(), 1004, 55799, 2n ** 64n - 1n]) for (const item of items) {
      const u8 = cat(w(w_bighead, 6, BigInt(n)), from_hex(item))
      const v = decode(u8)
      if (v instanceof Tag) assert.equal(v.tag, n)
    }
    for (const h of ['c1', 'c1ff', 'd90102ff', 'd90113a161']) assert.throws(() => decode(from_hex(h), { tag_error: () => 0 }), SyntaxError)
  },
}

const NESTED = new Map([['a', new Map([['b', [1, new Map([['c', 2]])]]])]])
export const readers = {
  'maps as objects at every level, by the recipe'() {
    expect(as_objs(decode(encode(NESTED))), { a: { b: [1, { c: 2 }] } })
  },
  'kw chooses what is built, as with() does, for this call only'() {
    const u8 = from_hex('a16161c67f61616162ff'), want = new Map([['a', 'ab']]), kw = { tag: z => z.body }
    for (const got of [decode(u8, kw), ...iter_decode(u8, kw), decode_with(r_any_std, u8, kw), ...iter_decode_with(r_any_std, u8, kw)])
      expect(got, want)
    for (const none of [undefined, null]) {
      expect(decode(u8, none), decode(u8))
      assert.ok(r_any.with(none) === r_any)
    }
    assert.equal(decode(u8).get('a').tag, 6)
  },
  'kw keeps the rest of the reader'() {
    expect(decode(encode_tags(new Map([['a', new Date(0)]])), { text: null }).get('a'), new Date(0))
  },
  'plain objects come back as they were'() {
    for (const v of [{ a: { b: [1, { c: new Date(0) }] }, d: {} }, { a: new Map([['b', {}]]) }]) expect(decode(encode_tags(v)), v)
  },
  'kw throws TypeError for a reader without with()'() {
    assert.throws(() => decode_with(r_int, U8(1), {}), TypeError)
    assert.throws(() => [...iter_decode_with(r_int, U8(1), {})], TypeError)
  },
  'maps have an as_obj(), which leaves the maps inside'() {
    const u8 = encode(new Map([['a', new Map([['b', 1]])]]))
    for (const v of [decode(u8), decode_with(r_any_std, u8), r_map(cbor_cursor(u8), r_text, r_any), as_map([['a', new Map([['b', 1]])]])]) {
      assert.ok(v instanceof Map)
      const o = v.as_obj()
      expect(as_obj(v), o)
      expect(as_obj([...v]), o)
      assert.equal(Object.getPrototypeOf(o), Object.prototype)
      expect(o, { a: new Map([['b', 1]]) })
    }
  },
  'as_obj keeps a __proto__ key as plain data'() {
    for (const k of ['__proto__', ['__proto__']]) {
      const o = decode(encode(new Map([[k, { admin: true }]]))).as_obj()
      assert.ok(Object.hasOwn(o, '__proto__') && Object.getPrototypeOf(o) === Object.prototype)
      assert.equal(o.admin, undefined)
    }
  },
  'a tag can convert its content'() {
    const fn = one({ tag: z => 1 === z.tag ? new Date(z.body * 1000) : z })
    expect(all(fn, from_hex('c100c200')).map(v => v instanceof Date ? v.getTime() : v),
      [0, new Tag(2, 0)])
  },
  'a break is rejected inside a tag that is unwrapped'() {
    const fn = one({ tag: z => z.body })
    expect(all(fn, from_hex('c1019fc102ffc180c19f03ff')), [1, [2], [], [3]])
    for (const h of ['c1ff', 'c1ff01', '9fc1ffff', '9fc1ff01ff', 'c1c2ff01'])
      assert.throws(() => all(fn, from_hex(h)), SyntaxError, `${h} should throw SyntaxError`)
  },
}

// Every reader that gives a Map
const MAP_READERS = { decode, r_any_std: u8 => decode_with(r_any_std, u8),
  r_map: u8 => decode_with(c => r_map(c, r_any_std), u8), as_map: u8 => as_map(decode_with(c => r_pairs(c, r_any_std), u8)) }
export const dups = {
  'are not there without duplicate keys'() {
    for (const h of ['a0', 'a10102', 'a201020304', 'a2016131' + '613102', 'a20001' + '2002', 'a2f401f602', 'a21b002000000000000001' + '1b002000000000000102'])
      for (const [name, fn] of Object.entries(MAP_READERS)) {
        const m = fn(from_hex(h))
        assert.ok(m instanceof Map && !('dups' in m) && undefined === m.dups, `${name} ${h}`)
      }
    assert.ok(!('dups' in decode(from_hex('bf0102ff'))))
    assert.ok(!('dups' in as_map()) && !('dups' in as_map(new Map([[1, 2]]))))
  },
  'have all pairs in order, and the map the last of each key'() {
    for (const [h, pairs] of [
      ['a201020103', [[1, 2], [1, 3]]], ['a201020102', [[1, 2], [1, 2]]], // also with equal values
      ['a301020103' + '0104', [[1, 2], [1, 3], [1, 4]]], ['a4010203046161050106', [[1, 2], [3, 4], ['a', 5], [1, 6]]],
      ['a2f97e0001f97e0002', [[NaN, 1], [NaN, 2]]], ['a20101f93c0002', [[1, 1], [1, 2]]], // 1 and 1.0
      ['a2f601f602', [[null, 1], [null, 2]]], ['a2616101616102', [['a', 1], ['a', 2]]],
      ['a2010218' + '0103', [[1, 2], [1, 3]]], // another encoding of 1
      ['a21b0020000000000000011b002000000000000002', [[2n ** 53n, 1], [2n ** 53n, 2]]],
    ]) for (const [name, fn] of Object.entries(MAP_READERS)) {
      const m = fn(from_hex(h))
      expect(m.dups, pairs)
      expect(m, new Map(pairs))
      expect(m.as_obj(), Object.fromEntries(pairs))
      assert.ok(m.dups.length === pairs.length, name)
    }
  },
  'are not there for keys that are objects, though equal'() {
    for (const h of ['a2810101810102', 'a2410101410102', 'a2a001a002', 'a2c10001c10002', 'a2e001e002'])
      for (const [name, fn] of Object.entries(MAP_READERS)) {
        const m = fn(from_hex(h))
        assert.ok(2 === m.size && undefined === m.dups, `${name} ${h}`)
      }
  },
  'of indefinite length, and with a key in chunks'() {
    for (const fn of [decode, MAP_READERS.r_any_std]) {
      expect(fn(from_hex('bf01020103ff')).dups, [[1, 2], [1, 3]])
      expect(fn(from_hex('bf6161017f6161ff02ff')).dups, [['a', 1], ['a', 2]])
    }
    const r_chunks = r_any_std.with({text: z => z, bytes: z => z})
    assert.equal(decode_with(r_chunks, from_hex('bf7f6161ff017f6161ff02ff')).dups, undefined)
  },
  'are only for the map that has them'() {
    const twice = 'a201020103', want = [[1, 2], [1, 3]]
    const outer = decode(from_hex('a16161' + twice))
    assert.equal(outer.dups, undefined)
    expect(outer.get('a').dups, want)
    expect(decode(from_hex('81' + twice))[0].dups, want)
    expect(decode(from_hex('c6' + twice)).body.dups, want)
    expect([...decode(from_hex('a1' + twice + '05')).keys()][0].dups, want)
    // a map in the first of two values is only there in `dups`
    const m = decode(from_hex('a201' + twice + '0104'))
    expect(m.get(1), 4)
    expect(m.dups[0][1].dups, want)
  },
  'can be written again as they were'() {
    for (const h of ['a201020103', 'a4010203046161050106', 'a3616101616102616102'])
      assert.equal(assert.hex(w(w_map, decode(from_hex(h)).dups, encode.enc)), h)
  },
  'with tag 275, are bad content, so in the body'() {
    const v = decode(from_hex('d90113a2616101616102'))
    assert.ok(v instanceof Tag && v.error instanceof TypeError)
    expect(v.body.dups, [['a', 1], ['a', 2]])
  },
}

export const roundtrip = {
  'a leading U+FEFF is kept'() {
    for (const s of ['\ufeffa', '\ufeff', 'a\ufeff']) expect(decode_map(encode(s)), s)
  },
  'encode then decode'() {
    const v = new Map([
      ['ints', [0, 23, 24, -1, -65537, 0xffffffff]],
      ['floats', [1.5, 1.1, -0, NaN, -Infinity]],
      ['misc', [true, false, null, undefined, 'ü水𐅑', U8(1, 2, 3)]],
      [7, new Map([[[1], []]])],
    ])
    expect(decode_map(encode(v)), v)
  },
}
