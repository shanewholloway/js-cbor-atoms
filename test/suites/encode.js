// encode(): JavaScript values -> CBOR bytes, as a JSON.stringify stand-in.
// Expected bytes come from RFC 8949 (Appendix A where a vector exists), not
// from the implementation. Values that need tags are in encode_with_tags.js.
import { w } from '../cbor.js'
import * as assert from '../assert.js'
import * as atoms from '../../src/encoder_core.js'
import * as tagged from '../../src/encoder.js'
import { encode, wtr_with, encode_with, w_obj, by_typenames, obj_types } from '../../src/encoder_core.js'

// Both modules must write the same bytes for everything encoder_core.js supports, but that it
// has no specific tags: 258 around Sets is only of encoder.js
const BOTH = { 'encoder_core.js': encode, 'encoder.js': tagged.encode }
const both = check => () => {
  for (const [name, encode] of Object.entries(BOTH)) check(encode, name)
}

/** What encoder_core.js writes, from what encoder.js does. */
const without_tags = hex => hex.replaceAll('d90102', '')
const both_write = (value, hex) => both((encode, name) =>
  assert.bytes(encode(value()), 'encoder.js' === name ? hex : without_tags(hex), name))

// [label, () => value, expected hex of encoder.js] -> { 'label -> hex': test }
const table = rows => Object.fromEntries(rows.map(([label, value, hex]) =>
  [`${label} -> ${hex || '(empty)'}`, both_write(value, hex)]))

export const returns = {
  'a Uint8Array'() {
    assert.ok(encode(1) instanceof Uint8Array, 'expected a Uint8Array')
  },
  'a fresh buffer that does not alias a Uint8Array input'() {
    const u = Uint8Array.of(1, 2)
    const z = encode(u)
    u[0] = 9
    assert.bytes(z, '420102')
  },
  'the default export is encode': async () => {
    const m = await import('../../src/encoder_core.js')
    assert.equal(m.default, encode)
  },
}

export const simple_values = table([
  ['null', () => null, 'f6'],
  ['true', () => true, 'f5'],
  ['false', () => false, 'f4'],
  ['undefined', () => undefined, 'f7'],
])

export const integers = table([
  ['0', () => 0, '00'],
  ['1', () => 1, '01'],
  ['23', () => 23, '17'],
  ['24', () => 24, '1818'],
  ['100', () => 100, '1864'],
  ['1000', () => 1000, '1903e8'],
  ['1000000', () => 1000000, '1a000f4240'],
  ['1000000000000', () => 1000000000000, '1b000000e8d4a51000'],
  ['MAX_SAFE_INTEGER', () => Number.MAX_SAFE_INTEGER, '1b001fffffffffffff'],
  ['-1', () => -1, '20'],
  ['-10', () => -10, '29'],
  ['-24', () => -24, '37'],
  ['-25', () => -25, '3818'],
  ['-100', () => -100, '3863'],
  ['-1000', () => -1000, '3903e7'],
  ['MIN_SAFE_INTEGER', () => Number.MIN_SAFE_INTEGER, '3b001ffffffffffffe'],
])

// Non-integers and integers beyond the safe range go through float():
// f32 when exact, else f64. f16 is never chosen automatically.
export const floats = table([
  ['1.1', () => 1.1, 'fb3ff199999999999a'],
  ['-4.1', () => -4.1, 'fbc010666666666666'],
  ['1e300', () => 1e300, 'fb7e37e43c8800759c'],
  ['100000.5 (exact in f32)', () => 100000.5, 'fa47c35040'],
  ['1.5 (exact in f16, still f32)', () => 1.5, 'fa3fc00000'],
  ['-0 keeps its sign', () => -0, 'fa80000000'],
  ['NaN', () => NaN, 'fa7fc00000'],
  ['Infinity', () => Infinity, 'fa7f800000'],
  ['-Infinity', () => -Infinity, 'faff800000'],
  ['2**53 (beyond safe range)', () => 2 ** 53, 'fa5a000000'],
  ['2**64', () => 2 ** 64, 'fa5f800000'],
])

export const strings = table([
  ["''", () => '', '60'],
  ["'a'", () => 'a', '6161'],
  ["'IETF'", () => 'IETF', '6449455446'],
  ["'\"\\\\'", () => '"\\', '62225c'],
  ["'ü'", () => 'ü', '62c3bc'],
  ["'水'", () => '水', '63e6b0b4'],
  ["'𐅑'", () => '𐅑', '64f0908591'],
  ['24-char string (1-byte length)', () => 'x'.repeat(24), '7818' + '78'.repeat(24)],
])

export const string_rejects = {
  'a lone high surrogate throws TypeError': () => assert.throws(() => encode('\ud800'), TypeError),
  'a lone low surrogate throws TypeError': () => assert.throws(() => encode('a\udc00'), TypeError),
}

export const boxed_primitives = table([
  ['new Number(1)', () => new Number(1), '01'],
  ['new Number(1.1)', () => new Number(1.1), 'fb3ff199999999999a'],
  ["new String('a')", () => new String('a'), '6161'],
  ['new Boolean(true)', () => new Boolean(true), 'f5'],
  ['new Boolean(false) (an object, but false)', () => new Boolean(false), 'f4'],
  ['Object(-(2n ** 64n)), as large as fits 64 bits', () => Object(-(2n ** 64n)), '3bffffffffffffffff'],
  ['inside others, also twice', () => { const n = new Number(1); return [n, { a: n }, new Map([[new String('b'), n]]), new Set([n])] },
    '8401a1616101a1616201d901028101'],
  ['instance of a subclass', () => new (class extends Number {})(2), '02'],
])
// They are classes in `obj_types`, so an encoder can have others for them, or none
const boxed = [new Number(1), new String('a'), new Boolean(true), Object(1n)]
export const boxed_primitives_overrides = {
  'an entry replaces that of one of them, and 0 removes it': both(encode => {
    const no_strings = encode.with([[String, 0]])
    for (const v of [new String('a'), [new String('a')]]) assert.throws(() => no_strings(v), TypeError)
    assert.bytes(no_strings(['a', new Number(1), new Boolean(true), Object(1n)]), '84616101f501')
    const enc = encode.with([[Number, (c, v, fn) => { atoms.w_tag(c, 6); fn(c, v.valueOf()) }]])
    assert.bytes(enc([1, new Number(1), { a: new Number(1.5) }, new String('a')]), '8401c601a16161c6fa3fc000006161')
  }),
  'obj_types without entries for them throws TypeError'() {
    for (const obj_types of [[], [[Array, atoms.w_array]]]) for (const v of boxed)
      assert.throws(() => encode_by({ v }, { __proto__: by_typenames, obj_types }), TypeError)
  },
  'an object handler in place of w_obj gets them as they are'() {
    const got = [], enc = wtr_with(encode_with, { object(c, o) { got.push(o); atoms.w_null(c) } })
    for (const v of boxed) assert.bytes(enc(v), 'f6')
    assert.ok(boxed.every((v, i) => v === got[i]))
  },
  'are unwrapped by the handler of their kind'() {
    const enc = wtr_with(encode_with, { __proto__: by_typenames, number: atoms.w_null, string: atoms.w_undefined })
    assert.bytes(enc(boxed), '84f6f7f501')
  },
}

export const byte_strings = table([
  ['Uint8Array []', () => new Uint8Array(0), '40'],
  ['Uint8Array [1,2,3,4]', () => Uint8Array.of(1, 2, 3, 4), '4401020304'],
  ['ArrayBuffer [1,2,3,4]', () => Uint8Array.of(1, 2, 3, 4).buffer, '4401020304'],
  ['DataView over bytes 1..2 of [0,1,2,3]', () => new DataView(Uint8Array.of(0, 1, 2, 3).buffer, 1, 2), '420102'],
  ['Uint8Array subarray keeps its offset', () => Uint8Array.of(0, 1, 2, 3).subarray(1, 3), '420102'],
])

export const arrays = table([
  ['[]', () => [], '80'],
  ['[1,2,3]', () => [1, 2, 3], '83010203'],
  ['[1,[2,3],[4,5]]', () => [1, [2, 3], [4, 5]], '8301820203820405'],
  ['[1..25] (1-byte length)', () => Array.from({ length: 25 }, (_, i) => i + 1),
    '98190102030405060708090a0b0c0d0e0f101112131415161718181819'],
  ["['a',{b:'c'}]", () => ['a', { b: 'c' }], '826161a161626163'],
  ['mixed scalars', () => [null, true, 'a', 1.5], '84f6f56161fa3fc00000'],
  ['[undefined]', () => [undefined], '81f7'],
])

// In tag 258, d9 0102, by encoder.js
export const sets = table([
  ['new Set()', () => new Set(), 'd9010280'],
  ['new Set([1,2,3])', () => new Set([1, 2, 3]), 'd9010283010203'],
  ["new Set(['a',[1]])", () => new Set(['a', [1]]), 'd901028261618101'],
])

export const maps = table([
  ['new Map()', () => new Map(), 'a0'],
  ['new Map([[1,2],[3,4]])', () => new Map([[1, 2], [3, 4]]), 'a201020304'],
  ["new Map([['a',1],['b',[2,3]]])", () => new Map([['a', 1], ['b', [2, 3]]]), 'a26161016162820203'],
  ['non-string keys: true, null, [1]', () => new Map([[true, 1], [null, 2], [[1], 3]]), 'a3f501f6028101' + '03'],
  ['keeps insertion order', () => new Map([[2, 0], [1, 0]]), 'a202000100'],
])

// Plain objects are in tag 275, d9 0113, by encoder.js: maps with only text keys. A Map is not
export const objects = table([
  ['{}', () => ({}), 'a0'],
  ['{a:1,b:[2,3]}', () => ({ a: 1, b: [2, 3] }), 'a26161016162820203'],
  ["{a:'A',...,e:'E'}", () => ({ a: 'A', b: 'B', c: 'C', d: 'D', e: 'E' }),
    'a56161614161626142616361436164614461656145'],
  ['keeps insertion order', () => ({ b: 1, a: 2 }), 'a2616201616102'],
  ['nested object', () => ({ a: { b: null } }), 'a16161a16162f6'],
  ['only own enumerable string keys', () => {
    const o = Object.create({ inherited: 1 })
    o.own = 2
    Object.defineProperty(o, 'hidden', { value: 3, enumerable: false })
    o[Symbol('s')] = 4
    return o
  }, 'a1636f776e02'],
])

export const bigints = table([
  ['0n', () => 0n, '00'],
  ['1n', () => 1n, '01'],
  ['-1n', () => -1n, '20'],
  ['1000000n', () => 1000000n, '1a000f4240'],
  ['2n**64n-1n (largest 64-bit argument)', () => 2n ** 64n - 1n, '1bffffffffffffffff'],
  ['-(2n**64n) (smallest 64-bit argument)', () => -(2n ** 64n), '3bffffffffffffffff'],
  ['Object(1n) (boxed)', () => Object(1n), '01'],
])

// Values that need a tag throw rather than being written as something else, such
// as a map of a typed array's indexes. encoder.js supports them.
const unsupported = [
  ['Date', () => new Date(0), TypeError],
  ['invalid Date', () => new Date(NaN), TypeError],
  ['URL', () => new URL('http://a.example/'), TypeError],
  ['Int8Array', () => Int8Array.of(1), TypeError],
  ['Uint8ClampedArray', () => Uint8ClampedArray.of(1), TypeError],
  ['Uint16Array', () => Uint16Array.of(1), TypeError],
  ['BigInt64Array', () => BigInt64Array.of(1n), TypeError],
  ['Float64Array', () => Float64Array.of(1), TypeError],
  ['empty Float32Array', () => new Float32Array(0), TypeError],
  ['2n**64n', () => 2n ** 64n, RangeError],
  ['-(2n**64n)-1n', () => -(2n ** 64n) - 1n, RangeError],
]
export const needs_tags = Object.fromEntries(unsupported.map(([label, value, Err]) =>
  [`${label} throws ${Err.name}, also when nested`, () => {
    assert.throws(() => encode(value()), Err)
    assert.throws(() => encode([value()]), Err)
    assert.throws(() => encode({ a: value() }), Err)
    assert.throws(() => encode(new Map([[value(), 1]])), Err)
  }]))
export const needs_tags_overrides = {
  'a Date can be supported by overriding object'() {
    const encode = wtr_with(encode_with, {
      __proto__: by_typenames,
      object(c, o, fn) {
        if (o instanceof Date) { atoms.w_tag(c, 1); fn(c, o.getTime() / 1000) } else super.object(c, o, fn)
      },
    })
    assert.bytes(encode([new Date(1000)]), '81c101')
  },
}

// Functions and symbols have no CBOR form: they encode as undefined (f7),
// wherever they appear, so arrays keep positions and objects keep keys.
// Symbol-keyed object properties are not enumerated (as Object.entries).
const f = () => 1, sym = Symbol('s')
export const functions_and_symbols = table([
  ['f (root)', () => f, 'f7'],
  ['sym (root)', () => sym, 'f7'],
  ['[1, f, sym, 2]', () => [1, f, sym, 2], '8401f7f702'],
  ['[f]', () => [f], '81f7'],
  ['new Set([1, f, sym])', () => new Set([1, f, sym]), 'd901028301f7f7'],
  ['{a:1, f, s:sym, b:2}', () => ({ a: 1, f, s: sym, b: 2 }), 'a46161016166f76173f7616202'],
  ['{ m() {} } (method)', () => ({ m() {} }), 'a1616df7'],
  ['{[sym]: 1} (symbol key not enumerated)', () => ({ [sym]: 1 }), 'a0'],
  ['Map with function / symbol values', () => new Map([[1, f], [2, sym], [3, 4]]), 'a301f702f70304'],
  ['Map with function / symbol keys', () => new Map([[f, 1], [3, 4]]), 'a2f7010304'],
  ['nested: [{f}, [sym]]', () => [{ f }, [sym]], '82a16166f781f7'],
])

// undefined encodes as f7 wherever it appears. Unlike JSON.stringify, object
// properties keep their key (JSON omits them) and arrays keep positions
// (JSON writes null), including array holes.
export const undefined_values = table([
  ['{a: undefined}', () => ({ a: undefined }), 'a16161f7'],
  ['{a: 1, b: undefined, c: 2}', () => ({ a: 1, b: undefined, c: 2 }), 'a36161016162f7616302'],
  ['{a: {b: undefined}} (nested)', () => ({ a: { b: undefined } }), 'a16161a16162f7'],
  ['[undefined, 1]', () => [undefined, 1], '82f701'],
  ['[, 1] (hole)', () => [, 1], '82f701'],
  ['new Array(2) (all holes)', () => new Array(2), '82f7f7'],
  ['new Set([undefined])', () => new Set([undefined]), 'd9010281f7'],
  ['Map with undefined value', () => new Map([[1, undefined]]), 'a101f7'],
  ['Map with undefined key', () => new Map([[undefined, 1]]), 'a1f701'],
])

// Cycles throw TypeError, as JSON.stringify. Only the current path counts:
// an object reached twice without looping back is encoded each time.
const cyclic = build => both((encode, name) =>
  assert.throws(() => encode(build()), TypeError, `${name} should throw TypeError`))
export const cycles = {
  'object referencing itself': cyclic(() => { const o = {}; o.self = o; return o }),
  'array containing itself': cyclic(() => { const a = [1]; a.push(a); return a }),
  'Set containing itself': cyclic(() => { const s = new Set(); s.add(s); return s }),
  'Map with itself as a value': cyclic(() => { const m = new Map(); m.set('m', m); return m }),
  'Map with itself as a key': cyclic(() => { const m = new Map(); m.set(m, 1); return m }),
  'mutual references (a.b = b, b.a = a)': cyclic(() => { const a = {}, b = { a }; a.b = b; return a }),
  'cycle three levels deep': cyclic(() => { const r = { a: { b: { c: null } } }; r.a.b.c = r; return r }),
  'cycle through mixed containers': cyclic(() => { const r = []; r.push(new Map([['s', new Set([{ r }])]])); return r }),
  'cycle nested inside acyclic data': cyclic(() => { const c = {}; c.c = c; return [1, { x: [c] }] }),
  'is a TypeError, not a stack overflow (RangeError)'() {
    const o = {}; o.self = o
    const err = assert.throws(() => encode(o), TypeError)
    assert.ok(!(err instanceof RangeError), 'expected TypeError')
  },
  // It is not looked for at every depth: so try all of these, before the cycle and around it
  'at any depth, and of any length': both(encode => {
    class Box { constructor(v) { this.v = v } }
    const nested = encode.with([[Box, (c, o) => atoms.w_bytes(c, nested(o.v))]])
    const wraps = [v => [v], v => ({ v }), v => new Map([[v, 1]]), v => new Set([v]), v => [[], v, 1], v => new Box(v)]
    for (let before = 0; before < 20; before++) for (let length = 1; length < 20; length++) {
      const first = []
      let v = first
      for (let i = 1; i < length; i++) v = wraps[i % wraps.length](v)
      for (const more of [[], [1, 2]]) {
        first.splice(0, 9, v, ...more)
        let all = first
        for (let i = 0; i < before; i++) all = wraps[(i + length) % wraps.length](all)
        assert.throws(() => nested(all), TypeError)
        assert.equal(nested.enc.active.length, 0)
      }
      first.length = 0
      nested(v) // no cycle any more
    }
  }),
  'through objects that an encoder makes anew each time': both(encode => {
    class Node {}
    const encoders = [(c, o, fn) => fn(c, { ...o }), (c, o, fn) => fn(c, [[o.v]]), (c, o, fn) => fn(c, [{ a: [o.v] }])]
    for (const w_node of encoders) for (let before = 0; before < 20; before++) {
      const enc = encode.with([[Node, w_node]]), node = new Node()
      let v = node.v = node
      for (let i = 0; i < before; i++) v = [v]
      assert.throws(() => enc(v), TypeError)
    }
  }),
  'the same object is no cycle beside another, at any depth': both(encode => {
    const same = [1]
    let v = same, hex = '8101'
    for (let i = 0; i < 70; i++) { v = [v, same]; hex = '82' + hex + '8101' }
    assert.bytes(encode(v), hex)
  }),
}

const s = { x: 1 } //  a1 6178 01
export const shared_references = table([
  ['[s, s]', () => [s, s], '82a1617801a1617801'],
  ['{l: s, r: s} (diamond)', () => ({ l: s, r: s }), 'a2616ca16178016172a1617801'],
  ['new Map([[s, s]]) (key and value)', () => new Map([[s, s]]), 'a1a1617801a1617801'],
  ['[[s], [s]] (siblings)', () => [[s], [s]], '8281a161780181a1617801'],
  ['shared Uint8Array', () => { const u = Uint8Array.of(1); return [u, u] }, '8241014101'],
])

export const cycle_state = {
  'each encode() call starts clean after a cycle throws'() {
    const o = {}; o.self = o
    assert.throws(() => encode(o), TypeError)
    delete o.self
    assert.bytes(encode([o, o]), '82a0a0')
  },
  'each encode() call starts clean after an unsupported value throws'() {
    const o = { d: new Date(0) }
    assert.throws(() => encode(o), TypeError)
    o.d = 1
    assert.bytes(encode(o), 'a1616401')
  },
  'the same object can be encoded by successive calls'() {
    assert.bytes(encode(s), 'a1617801')
    assert.bytes(encode(s), 'a1617801')
  },
}

// Classes are found along the prototype chain, but never as far as Object
class Bytes extends Uint8Array {}
class List extends Array {}
class Plain { constructor() { this.a = 1 } }
export const subclasses = table([
  ['Uint8Array subclass', () => Bytes.of(1, 2), '420102'],
  ['Array subclass', () => List.of(1, 2), '820102'],
  ['Map subclass', () => new (class extends Map {})([[1, 2]]), 'a10102'],
  ['subclass of a subclass', () => new (class extends Bytes {})(1), '4100'],
])
export const plain_objects = table([
  ['null prototype', () => Object.assign(Object.create(null), { a: 1 }), 'a1616101'],
  ['Object.create(plain object)', () => Object.assign(Object.create({ b: 2 }), { a: 1 }), 'a1616101'],
  ['a key named constructor', () => ({ constructor: 1 }), 'a16b636f6e7374727563746f7201'],
  ['a key named constructor, with a class', () => ({ constructor: Date }), 'a16b636f6e7374727563746f72f7'],
])
export const unknown_classes = Object.fromEntries(Object.entries({
  'class instance': () => new Plain(),
  'class instance with a constructor property': () => Object.assign(new Plain(), { constructor: Object }),
  Promise: () => Promise.resolve(1),
  WeakMap: () => new WeakMap(),
  RegExp: () => /a/,
}).map(([label, value]) => [`${label} throws TypeError, also when nested`, both((encode, name) => {
  assert.throws(() => encode(value()), TypeError, name)
  assert.throws(() => encode([value()]), TypeError, name)
})]))

// No custom encoding hooks: toJSON and toCBOR are never called. An own method
// is just a function-valued property (f7).
const never = () => { throw new Error('hook must not be called') }
class WithHooks extends Array { toJSON() { return never() } toCBOR() { return never() } }
export const no_hooks = table([
  ['{toJSON} (own method)', () => ({ toJSON: never }), 'a166746f4a534f4ef7'],
  ['{toCBOR} (own method)', () => ({ toCBOR: never }), 'a166746f43424f52f7'],
  ['Array subclass with prototype toJSON / toCBOR', () => WithHooks.of(1), '8101'],
  ['Map value with toJSON', () => new Map([[1, { toJSON: never }]]), 'a101a166746f4a534f4ef7'],
])

// wtr_with: encoders by typeof kind, normally inheriting by_typenames.
class Point { constructor(x) { this.x = x } }
const point = (c, o, fn) => { atoms.w_tag(c, 102); fn(c, o.x) }
const with_super = {
  __proto__: by_typenames,
  object(c, o, fn) { o instanceof Point ? point(c, o, fn) : super.object(c, o, fn) },
}
const PROTOS = {
  'super.object': with_super,
  'obj(o, fn)': {
    __proto__: by_typenames,
    object(c, o, fn) { o instanceof Point ? point(c, o, fn) : w_obj(c, o, fn) },
  },
  'obj_types': { __proto__: by_typenames, obj_types: [...obj_types, [Point, point]] },
  'inherited from other overrides': { __proto__: with_super, boolean: atoms.w_null },
}
const null_numbers = { __proto__: by_typenames, number: atoms.w_null }
const encode_by = (value, proto) => wtr_with(encode_with, proto)(value)
export const proto_overrides = {
  ...Object.fromEntries(Object.entries(PROTOS).flatMap(([name, proto]) => [
    [`${name}: applies to nested values`, () =>
      assert.bytes(encode_by({ a: [new Point(1)] }, proto), 'a1616181d86601')],
    [`${name}: keeps cycle detection`, () => {
      const cyc = []; cyc.push(cyc)
      assert.throws(() => encode_by(cyc, proto), TypeError)
    }],
  ])),
  'overrides combine through the prototype chain': () =>
    assert.bytes(encode_by([new Point(1), true], PROTOS['inherited from other overrides']), '82d86601f6'),
  'encode.enc is a writer, of the same encoder'() {
    const nulls = wtr_with(encode_with, null_numbers)
    assert.bytes(w(nulls.enc, [1]), '81f6')
    assert.bytes(nulls([1]), '81f6')
    assert.bytes(w(encode.enc, [1]), '8101')
  },
  'encoders are independent of each other and of encode'() {
    const nulls = wtr_with(encode_with, null_numbers), same = wtr_with(encode_with, by_typenames)
    assert.bytes(nulls(1), 'f6')
    assert.bytes(same(1), '01')
    assert.bytes(encode(1), '01')
  },
  'encoders can be nested, and used again after a cycle throws'() {
    const outer = encode.with([[Point, (c, o) => atoms.w_bytes(c, outer([o.x]))]])
    const cyc = []; cyc.push(cyc)
    assert.bytes(outer([new Point(1), 2]), '8242810102')
    assert.throws(() => outer(cyc), TypeError)
    cyc.pop()
    assert.bytes(outer(cyc), '80')
  },
  'encode takes only a value, so it can be a callback': () =>
    assert.bytes([[1], [2]].map(encode), '81018102'),
  'without by_typenames, only the defined kinds are supported'() {
    const proto = { object: w_obj, obj_types, number: atoms.w_int }
    assert.bytes(encode_by([1, null], proto), '8201f6')
    assert.throws(() => encode_by([1, 'a'], proto), TypeError)
  },
  'a kind that is missing, or is no function, throws TypeError only when it is written'() {
    const values = { boolean: true, number: 1, bigint: 1n, string: 'a', object: [], function: () => {}, symbol: Symbol(), undefined: undefined }
    for (const [kind, v] of Object.entries(values)) for (const none of [undefined, null, 1]) {
      const enc = wtr_with(encode_with, { __proto__: by_typenames, [kind]: none })
      for (const [k, v] of Object.entries(values)) if (k !== kind) enc(v)
      assert.throws(() => enc(v), TypeError)
      assert.bytes(enc(null), 'f6')
    }
    for (const v of Object.values(values)) assert.throws(() => encode_by(v, {}), TypeError)
  },
  'the handlers are read once, also for `with`'() {
    const reads = [], base = { __proto__: by_typenames, number: atoms.w_null }
    const proto = { __proto__: base, get string() { reads.push('string'); return atoms.w_text } }
    const enc = wtr_with(encode_with, proto)
    base.number = atoms.w_undefined
    Object.defineProperty(proto, 'string', { value: atoms.w_undefined })
    proto.boolean = atoms.w_undefined
    for (const one of [enc, enc.with([[Point, point]])]) assert.bytes(one([1, 'a', true]), '83f66161f5')
    assert.equal(reads.length, 1)
  },
  'the handlers may be those of a class, as its methods'() {
    class Handlers { number(c) { atoms.w_null(c) } object(c, o, fn) { w_obj(c, o, fn) } }
    class More extends Handlers { object(c, o, fn) { o instanceof Point ? point(c, o, fn) : super.object(c, o, fn) } }
    assert.bytes(encode_by({ a: new Point(1) }, new More()), 'a16161d866f6')
  },
  'without obj_types, obj supports only plain objects, without a tag'() {
    const proto = { object: w_obj, number: atoms.w_int }
    assert.bytes(encode_by({ a: { b: 1 } }, proto), 'a16161a1616201')
    assert.throws(() => encode_by([1], proto), TypeError)
  },
  'the nearest class in obj_types wins, and 0 is unsupported'() {
    class Point2 extends Point {}
    const using = (...more) => ({ __proto__: by_typenames, obj_types: [...obj_types, [Point, point], ...more] })
    assert.bytes(encode_by(new Point2(1), using()), 'd86601')
    assert.bytes(encode_by(new Point2(1), using([Point2, atoms.w_null])), 'f6')
    assert.throws(() => encode_by(new Point2(1), using([Point2, 0])), TypeError)
  },
  'later pairs in obj_types replace earlier ones': () =>
    assert.bytes(encode_by([1], {
      __proto__: by_typenames, obj_types: [...obj_types, [Array, atoms.w_null]],
    }), 'f6'),
  'map encodes instances of a class as a map': () =>
    assert.bytes(encode_by([new Plain()], {
      __proto__: by_typenames, obj_types: [...obj_types, [Plain, atoms.w_map]],
    }), '81a1616101'),
  'keys of plain objects are text, whatever the handler of strings does'() {
    assert.bytes(encode_by({ a: 'b' }, { __proto__: by_typenames, string(c, v) { atoms.w_tag(c, 99); atoms.w_text(c, v) } }), 'a16161d8636162')
    assert.bytes(encode_by({ a: 1 }, { number: atoms.w_int, object: atoms.w_obj }), 'a1616101')
  },
  'tag_text_map in obj_types, for a Map or plain objects'() {
    const using = (m, K) => m.encode.with([[K, tagged.tag_text_map]])
    const v = new Map([['a', new Map([[1, {}]])]]) // key 1 as '1'
    for (const m of [tagged, atoms]) {
      assert.bytes(using(m, Map)(v), 'd90113a16161d90113a16131a0')
      assert.bytes(using(m, Object)(v), 'a16161a101d90113a0')
    }
  },
  ...Object.fromEntries(Object.entries({ 'encoder_core.js': atoms, 'encoder.js': tagged }).map(([name, m]) =>
    [`Object in obj_types is for plain objects, and only those: ${name}`, () => {
      const using = (...more) => m.encode.with(more)
      const maps = [Object, (c, o, fn) => m.w_map(c, o, m.w_text, fn)]
      for (const entry of [maps, [Object, m.w_untagged]]) {
        const plain = using(entry)
        assert.bytes(plain({ a: { b: [{}] } }), 'a16161a1616281a0')
        assert.bytes(plain(new Map([[1, { a: 1 }]])), 'a101a1616101')
        assert.bytes(plain(Object.assign(Object.create(null), { a: 1 })), 'a1616101')
        assert.bytes(plain({ constructor: 1 }), 'a16b636f6e7374727563746f7201')
        const s = {}, cyc = { a: [] }
        cyc.a.push(cyc)
        assert.bytes(plain([s, s]), '82a0a0')
        assert.throws(() => plain(cyc), TypeError)

        for (const enc of [plain, using([Object, 0])]) {
          assert.throws(() => enc(new Plain()), TypeError)
          assert.throws(() => enc([Promise.resolve(1)]), TypeError)
          assert.bytes(enc([new Map()]), '81a0')
        }
      }
      for (const o of [{}, Object.create(null), [{ a: 1 }]]) assert.throws(() => using([Object, 0])(o), TypeError)
      assert.bytes(using([Plain, m.w_map], maps)([new Plain(), {}]), '82a1616101a0')
      assert.bytes(using([Object, null])({}), 'a0') // no encoder, so the default of `obj`
    }])),
  'untagged has no tag for a Map, bytes, array or plain object, and gives the rest to fn'() {
    const enc = wtr_with(encode_with, { __proto__: by_typenames, obj_types: [Map, Array, Uint8Array, Object].map(K =>
      [K, (c, v, fn) => { atoms.w_tag(c, 6); atoms.w_untagged(c, v, fn) }]) }).enc
    for (const [v, hex] of [
      [new Map([[1, 'a']]), 'a1016161'], [new Map([[[], {}]]), 'a1c680c6a0'], [{ a: [1] }, 'a16161c68101'], [Object.create(null), 'a0'],
      [[1, Uint8Array.of(2)], '8201c64102'], [Uint8Array.of(1), '4101'], [[new Map()], '81c6a0'],
      [1, '01'], ['a', '6161'], [null, 'f6'], [undefined, 'f7'],
    ]) assert.bytes(w(atoms.w_untagged, v, enc), hex)
    for (const v of [new Set(), new Plain(), new Date(0)]) assert.throws(() => w(atoms.w_untagged, v, enc), TypeError)
    assert.bytes(w(atoms.w_untagged, Object(1), encode.enc), '01')
    const calls = []
    w(atoms.w_untagged, [1, 2], (c, v, more) => { calls.push([v, more]); atoms.w_int(c, 0) })
    assert.expect(calls, [[1, undefined], [2, undefined]])
  },
  'untagged writes subclasses as their base class, whatever their entries, but not what is inside'() {
    class Dict extends Map {}
    const six = c => { atoms.w_tag(c, 6); atoms.w_null(c) }
    const enc = encode.with([[Dict, six], [List, six], [Bytes, six]]).enc
    for (const [v, hex] of [[new Dict([[1, 2]]), 'a10102'], [List.of(1, 2), '820102'], [Bytes.of(1, 2), '420102']]) {
      assert.bytes(w(atoms.w_untagged, v, enc), hex)
      assert.bytes(w(atoms.w_untagged, [v], enc), '81c6f6')
    }
  },
  'untagged ignores entries of 0, but not for what is inside'() {
    const enc = wtr_with(encode_with, { __proto__: by_typenames, obj_types: [Map, Array, Uint8Array, Object].map(K => [K, 0]) }).enc
    for (const [v, hex] of [[new Map(), 'a0'], [[], '80'], [Uint8Array.of(1), '4101'], [{}, 'a0']]) {
      assert.bytes(w(atoms.w_untagged, v, enc), hex)
      assert.throws(() => w(atoms.w_untagged, [v], enc), TypeError)
    }
  },
  'untagged gives ArrayBuffer and DataView to fn, so their entries are used'() {
    const ab = Uint8Array.of(1, 2).buffer, dv = new DataView(ab)
    const enc = wtr_with(encode_with, { __proto__: by_typenames, obj_types: [ArrayBuffer, DataView].map((K, i) => [K, c => { atoms.w_tag(c, 6); atoms.w_int(c, i) }]) }).enc
    for (const [v, hex] of [[ab, 'c600'], [dv, 'c601']]) {
      assert.bytes(w(atoms.w_untagged, v, enc), hex)
      assert.bytes(w(atoms.w_untagged, v, encode.enc), '420102')
    }
  },
  'untagged writes the keys of a plain object as text, whatever the handler of strings does'() {
    const enc = wtr_with(encode_with, { __proto__: by_typenames, string(c, v) { atoms.w_tag(c, 99); atoms.w_text(c, v) } }).enc
    assert.bytes(w(atoms.w_untagged, { a: 'b' }, enc), 'a16161d8636162')
    assert.bytes(w(atoms.w_untagged, new Map([['a', 'b']]), enc), 'a1d8636161d8636162') // but those of a Map by it
  },
  // nor is it an `object` handler, but that is not tested: it hangs in engines with tail calls
  'untagged is not an entry for other classes'() {
    assert.throws(() => encode_by(new Set(), { __proto__: by_typenames, obj_types: [...obj_types, [Set, atoms.w_untagged]] }), TypeError)
  },
  'untagged keeps cycle detection'() {
    const o = {}, a = [], m = new Map()
    o.o = o; a.push(a); m.set(m, 1)
    for (const v of [o, a, m]) assert.throws(() => w(atoms.w_untagged, v, encode.enc), TypeError)
  },
  'atoms work as handlers': () =>
    assert.bytes(encode_by(['a', 1], { number: atoms.w_int, string: atoms.w_text, object: atoms.w_array }), '82616101'),
}

// encode.with: the same encoder, with more classes
const nine = c => atoms.w_int(c, 9)
const with_of = m => ({
  'adds a class, also for nested values'() {
    const enc = m.encode.with([[Point, point]])
    assert.bytes(enc(new Point(1)), 'd86601')
    assert.bytes(enc({ a: [new Point(new Map([[1, new Point(2)]]))] }), 'a1616181d866a101d86602')
    assert.bytes(w(enc.enc, [new Point(1)]), '81d86601')
  },
  'replaces a class, and 0 removes one'() {
    assert.bytes(m.encode.with([[Map, nine]])([new Map(), [], {}]), '830980a0')
    const enc = m.encode.with([[Map, 0]])
    assert.throws(() => enc([new Map()]), TypeError)
    assert.bytes(enc([[], {}]), '8280a0')
    assert.bytes(enc.with([[Map, nine]])(new Map()), '09')
  },
  'later pairs replace earlier ones': () =>
    assert.bytes(m.encode.with([[Point, 0], [Point, point], [Point, nine]])(new Point(1)), '09'),
  'again, it keeps what was added before'() {
    const enc = m.encode.with([[Point, point], [Map, nine]]).with([[Plain, nine]]).with([[Map, point]])
    assert.bytes(enc([new Point(1), new Plain()]), '82d8660109')
    assert.bytes(enc(Object.assign(new Map(), { x: 1 })), 'd86601')
  },
  'the encoder it is made from stays the same'() {
    const one = m.encode.with([[Point, point]]), two = one.with([[Point, nine], [Map, 0]])
    assert.bytes(two(new Point(1)), '09')
    assert.bytes(one([new Point(1), new Map()]), '82d86601a0')
    assert.throws(() => m.encode(new Point(1)), TypeError)
    assert.ok(!m.encode.enc.obj_type_map.has(Point) && !m.obj_types.some(([K]) => K === Point))
  },
  'without types, or for null, it is the same encoder'() {
    for (const enc of [m.encode, m.encode.with([[Point, point]])]) {
      assert.ok(enc.with() === enc && enc.with(null) === enc)
      assert.ok(enc.with([]) !== enc)
    }
  },
  'keeps the overrides by typeof, also with super'() {
    const base = m.wtr_with(m.encode_with, {
      __proto__: m.by_typenames,
      number: m.w_null,
      object(c, o, fn) { Array.isArray(o) ? super.object(c, [...o, true], fn) : super.object(c, o, fn) },
    })
    assert.bytes(base.with([[Point, point]])([new Point(1)]), '82d866f6f5')
    assert.bytes(base.with([[Point, point]]).with([[Array, nine]])([1]), '09')
  },
  'works without obj_types in proto'() {
    const base = m.wtr_with(m.encode_with, { number: m.w_int, object: m.w_obj })
    const enc = base.with([[Point, point]])
    assert.bytes(enc({ a: new Point(1) }), 'a16161d86601')
    assert.throws(() => base(new Point(1)), TypeError)
    assert.throws(() => enc([1]), TypeError)
  },
  'wtr_with takes the classes as its third argument, in place of those of proto'() {
    const enc = m.wtr_with(m.encode_with, m.by_typenames, [[Point, point]])
    assert.bytes(enc({ a: new Point(1) }), 'a16161d86601')
    assert.throws(() => enc([1]), TypeError)
    assert.bytes(enc.with([[Array, m.w_array]])([new Point(1)]), '81d86601')
  },
  'later changes to a list have no effect'() {
    const list = [[Point, point]], own = [[Point, point]], third = [[Point, point]]
    const encoders = [m.encode.with(list), m.wtr_with(m.encode_with, { __proto__: m.by_typenames, obj_types: own }),
      m.wtr_with(m.encode_with, m.by_typenames, third)]
    for (const z of [list, own, third]) { z[0][1] = nine; z.push([Plain, nine]) }
    for (const enc of encoders) for (const one of [enc, enc.with([])]) {
      assert.bytes(one(new Point(1)), 'd86601')
      assert.throws(() => one(new Plain()), TypeError)
    }
  },
  'each encoder has its own list of what is being encoded'() {
    const one = m.encode.with([[Point, point]]), two = one.with([])
    assert.ok(one.enc.active !== two.enc.active && one.enc.active !== m.encode.enc.active)
    const cyc = []; cyc.push(cyc)
    for (const enc of [one, two]) assert.throws(() => enc(cyc), TypeError)
    // so the same object, in a call of another encoder, is no cycle
    const inner = m.encode.with([[Point, nine]]), o = { p: new Point(1) }
    const outer = m.encode.with([[Point, c => m.w_raw(c, inner(o))]])
    assert.bytes(outer(o), 'a16170a1617009')
  },
})
export const with_ = { 'encoder_core.js': with_of(atoms), 'encoder.js': with_of(tagged) }
