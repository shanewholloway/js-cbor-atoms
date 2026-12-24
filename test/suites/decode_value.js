// Decoding to JavaScript values: decode_one, iter_decode and decode.
import vectors from '../vectors/appendix_a.json' with {type: 'json'}
import * as assert from '../assert.js'
import { expect } from '../assert.js'
import { from_hex } from '../cbor.js'
import { encode } from '../../src/encoder_core.js'
import decode_map, {
  decode, decode_one, iter_decode, bind_rval, core_ops, rval_core, rval_map, rval_obj,
  arr, set, map, tag, str,
} from '../../src/decoder.js'

// Read every document with the iterator
const all = (rval, ...args) => Array.from(iter_decode(rval, ...args), e => e.v)
const all_map = u8 => all(rval_map, u8)
// The operations of rval_map, with some replaced
const with_ops = ops => bind_rval({ __proto__: core_ops, arr, map, tag, ...ops })

const U8 = (...bytes) => Uint8Array.from(bytes)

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
  'c249010000000000000000': ['tag', 2, U8(1, 0, 0, 0, 0, 0, 0, 0, 0)],
  'c349010000000000000000': ['tag', 3, U8(1, 0, 0, 0, 0, 0, 0, 0, 0)],
  'f97c00': Infinity, 'fa7f800000': Infinity, 'fb7ff0000000000000': Infinity,
  'f9fc00': -Infinity, 'faff800000': -Infinity, 'fbfff0000000000000': -Infinity,
  'f97e00': NaN, 'fa7fc00000': NaN, 'fb7ff8000000000000': NaN,
  'f98000': -0, // the upstream JSON drops the sign
  'f7': undefined,
  'f0': ['simple', 16],
  'f8ff': ['simple', 255],
  'c074323031332d30332d32315432303a30343a30305a': ['tag', 0, '2013-03-21T20:04:00Z'],
  'c11a514b67b0': ['tag', 1, 1363896240],
  'c1fb41d452d9ec200000': ['tag', 1, 1363896240.5],
  'd74401020304': ['tag', 23, U8(1, 2, 3, 4)],
  'd818456449455446': ['tag', 24, U8(0x64, 0x49, 0x45, 0x54, 0x46)],
  'd82076687474703a2f2f7777772e6578616d706c652e636f6d': ['tag', 32, 'http://www.example.com'],
  '40': U8(),
  '4401020304': U8(1, 2, 3, 4),
  'a201020304': new Map([[1, 2], [3, 4]]),
}

// f818 is not well-formed; indefinite-length strings are not supported
const THROWS = {
  'f818': SyntaxError,
  '5f42010243030405ff': Error,
  '7f657374726561646d696e67ff': Error,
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
    expect(decode(rval_obj, u8), decoded) // upstream writes maps as objects
  }
}]))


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
  'c1f7': ['tag', 1, undefined],
  '9fc1f7ff': [['tag', 1, undefined]],
  'c1c28101': ['tag', 1, ['tag', 2, [1]]],
  '82c10102': [['tag', 1, 1], 2],
  // 8-byte counts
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
  misplaced_break: rejects(
    'ff', '81ff', '8201ff', 'a1ff', 'a101ff', 'c1ff', '9fc1ff', '9f81ff', '9f81ffff', 'bf01ff', 'bf010203ff'),
  after_a_document: Object.fromEntries(['01ff', '018301', '0119'].map(
    h => [h, () => { assert.throws(() => all_map(from_hex(h)), SyntaxError) }])),
}


//////////////////////////////////////////////////////
// One document, exactly one, or all

export const documents = {
  'the default export is decode with rval_map'() {
    const u8 = from_hex('a10102')
    expect(decode_map(u8), new Map([[1, 2]]))
    expect(decode(rval_map, u8), new Map([[1, 2]]))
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
      const u8 = from_hex('82016161' + h), want = { op: 'doc', w: 4, v: [1, 'a'] }
      expect(decode_one(rval_map, u8), want)
      expect(iter_decode(rval_map, u8).next().value, want)
    }
  },
  'consecutive documents'() {
    expect(all_map(from_hex('01616182020380f7a0')), [1, 'a', [2, 3], [], undefined, new Map()])
  },
  'documents carry their width'() {
    expect([...iter_decode(rval_map, from_hex('ff01616182020380019f05ff'), 1)], [
      { op: 'doc', w: 1, v: 1 },
      { op: 'doc', w: 2, v: 'a' },
      { op: 'doc', w: 3, v: [2, 3] },
      { op: 'doc', w: 1, v: [] },
      { op: 'doc', w: 1, v: 1 },
      { op: 'doc', w: 3, v: [5] },
    ])
  },
  'documents are yielded before a later error'() {
    for (const h of ['011c', '0119', '018201']) {
      const it = iter_decode(rval_map, from_hex(h))
      expect(it.next().value.v, 1)
      assert.throws(() => it.next(), SyntaxError, `${h} should throw SyntaxError`)
    }
  },
  'both honor the start index and the view offset'() {
    const u8 = from_hex('ffffff820102').subarray(1)
    expect(decode_one(rval_map, u8, 2), { op: 'doc', w: 3, v: [1, 2] })
    expect(all(rval_map, u8, 2), [[1, 2]])
  },
}

// decode_one does not throw for truncated input: `v` is the least it still needs
export const underflow = {
  ...Object.fromEntries(Object.entries({
    '': 1, '19': 2, '6261': 1, '450102': 3, // inside the only entry
    '81': 1, '8301': 1, 'a101': 1, 'c1': 1, '9f': 1, '9f01': 1, 'bf01': 1, // between entries
    '8119': 2, 'a1016361': 2, '9f8119': 2, // inside a nested entry
  }).map(([h, v]) => [h || '(empty)', () =>
    expect(decode_one(rval_map, from_hex(h)), { op: 'und', w: 0, v })])),
  'counts from the end of the input, whatever the start index'() {
    expect(decode_one(rval_map, from_hex('ffff8119'), 2), { op: 'und', w: 0, v: 2 })
    expect(decode_one(rval_map, from_hex('01'), 1), { op: 'und', w: 0, v: 1 })
  },
  'malformed input still throws'() {
    for (const h of ['ff', '1c', '81ff', '821c'])
      assert.throws(() => decode_one(rval_map, from_hex(h)), SyntaxError, `${h} should throw SyntaxError`)
  },
}


//////////////////////////////////////////////////////
// Custom operations

export const custom = {
  'rval_obj decodes maps as null-prototype objects, nested too'() {
    const o = decode(rval_obj, encode({ a: { b: [1, { c: 2 }] } }))
    expect(o, { a: { b: [1, { c: 2 }] } })
    assert.equal(Object.getPrototypeOf(o), null)
  },
  'obj keeps a __proto__ key as plain data'() {
    const o = decode(rval_obj, encode(new Map([['__proto__', 1]])))
    assert.ok(Object.hasOwn(o, '__proto__') && Object.getPrototypeOf(o) === null)
  },
  'obj keeps its null prototype, whatever type the key is'() {
    const o = decode(rval_obj, encode(new Map([[['__proto__'], { admin: true }]])))
    assert.ok(Object.getPrototypeOf(o) === null && o.admin === undefined)
  },
  'set decodes arrays of either length form as a Set'() {
    const rval = with_ops({ arr: set })
    for (const [h, want] of [['83010202', [1, 2]], ['9f010202ff', [1, 2]], ['80', []], ['9fff', []]]) {
      const got = decode(rval, from_hex(h))
      assert.ok(got instanceof Set, `${h} should decode to a Set`)
      expect([...got], want)
    }
  },
  'rval_core reads each entry as a document'() {
    expect(all(rval_core, from_hex('01206161f5f93c00f08201')), [1, -1, 'a', true, 1, ['simple', 16], 2, 1])
  },
  'a tag operation can convert its content'() {
    const rval = with_ops({ tag(e) {
      const n = e.v
      e.v = v => n === 1 ? new Date(v * 1000) : ['tag', n, v]
    } })
    expect(all(rval, from_hex('c100c200')).map(v => v instanceof Date ? v.getTime() : v),
      [0, ['tag', 2, 0]])
  },
  'a custom builder returns itself until complete, or at a break'() {
    // count the children, of either length form
    const rval = with_ops({ arr(e) {
      let n = 0
      const size = e.v
      if (size === 0) return
      if (size === undefined) e.indef = true
      e.v = function add(v, brk) { return brk || ++n === size ? n : add }
    } })
    expect(all(rval, from_hex('8301020380' + '9f0102ff' + '9fff')), [3, 0, 2, 0])
  },
  'a builder may complete with undefined'() {
    const rval = with_ops({ tag(e) { e.v = v => v } })
    expect(all(rval, from_hex('c1f7' + '01' + '9fc1f7ff' + '82f7c1f7')),
      [undefined, 1, [undefined], [undefined, undefined]])
  },
  'a builder may return another builder for the next child'() {
    const rval = with_ops({ arr(e) { e.v = a => b => `${a}-${b}` } }) // pairs
    expect(all(rval, from_hex('820102' + '8282010203')), ['1-2', '1-2-3'])
  },
  'an operation may return a new entry'() {
    const rval = with_ops({ tag: ({ op, w, v: n }) => ({ op, w, v: v => [n, v] }) })
    expect(decode(rval, from_hex('c1c202')), [1, [2, 2]])
  },
  'an operation may read the whole string, and knows where it is'() {
    const seen = []
    const rval = with_ops({ str(e, u8, i) {
      e = str(e, u8, i)
      seen.push([e.op, i, e.w, e.v])
      return e
    } })
    expect(decode_one(rval, from_hex('ff82' + '626162' + '6163'), 1).v, ['ab', 'c'])
    expect(decode_one(rval, from_hex('6261')), { op: 'und', w: 0, v: 1 })
    expect(seen, [['str', 2, 3, 'ab'], ['str', 5, 2, 'c'], ['und', 0, 0, 1]])
  },
}

export const custom_breaks = {
  'a break must complete its item'() {
    const rval = with_ops({ arr(e) { e.indef = true; e.v = function add() { return add } } })
    assert.throws(() => all(rval, from_hex('9f01ff01')), SyntaxError)
  },
  'a break is rejected when the operation did not set indef'() {
    const rval = with_ops({ arr(e) {
      const z = [], size = e.v
      e.v = function add(v, brk) { return brk || z.push(v) === size ? z : add }
    } })
    expect(decode(rval, from_hex('820102')), [1, 2])
    for (const h of ['9fff', '9f01ff'])
      assert.throws(() => decode(rval, from_hex(h)), SyntaxError, `${h} should throw SyntaxError`)
  },
  'a break is not accepted by a definite-length item, whatever its builder does'() {
    const zero = e => { e.v = () => 0 }
    const rval = with_ops({ arr: zero, lit: zero })
    for (const h of ['81ff', 'f7ff', '9f81ffff'])
      assert.throws(() => all(rval, from_hex(h)), SyntaxError, `${h} should throw SyntaxError`)
  },
  'a break is rejected inside a tag that ignores it'() {
    const rval = with_ops({ tag(e) { e.v = v => v } }) // unwrap every tag
    expect(all(rval, from_hex('c1019fc102ffc180c19f03ff')), [1, [2], [], [3]])
    for (const h of ['c1ff', 'c1ff01', '9fc1ffff', '9fc1ff01ff', 'c1c2ff01'])
      assert.throws(() => all(rval, from_hex(h)), SyntaxError, `${h} should throw SyntaxError`)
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
