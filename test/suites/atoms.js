// Atom-level checks beyond Appendix A: boundaries, BigInt, constants, floats.
import * as assert from '../assert.js'
import * as encode from '../../src/encoder_core.js'
const { mval, int, bigint, float, f16, f32, f64, neg_zero } = encode

const MAJORS = [0x00, 0x20, 0x40, 0x60, 0x80, 0xa0, 0xc0, 0xe0]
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

export const mval_arguments = Object.fromEntries(
  ARGUMENT_BOUNDARIES.map(([v, ai, tail]) => [
    `mval(m, ${v}) for all 8 major types`,
    () => {
      for (const m of MAJORS)
        assert.bytes(mval(m, v), h2(m | ai) + tail, `major ${m >> 5}`)
    },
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
].map(([v, expect]) => [`int(${v})`, () => assert.bytes(int(v), expect)]))

// int() and mval() take Numbers: the domain is safe integers, unchecked by
// design to keep the common path fast. BigInt goes through bigint(), or
// tag_bignum() in encoder.js.

// bigint(): any BigInt in the 64-bit CBOR argument range, major type 0/1.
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
].map(([v, expect]) => [`bigint(${v}n)`, () => assert.bytes(bigint(v), expect)]))

export const bigint_range = {
  'bigint(2n**64n) throws RangeError': () =>
    assert.throws(() => bigint(2n ** 64n), RangeError),
  'bigint(-(2n**64n)-1n) throws RangeError': () =>
    assert.throws(() => bigint(-(2n ** 64n) - 1n), RangeError),
}

export const float_selection = {
  'float() picks f32 when exactly representable'() {
    for (const v of [0, 1, -4, 0.5, 100000, 3.4028234663852886e+38])
      assert.bytes(float(v), [...f32(v)].map(h2).join(''), `float(${v})`)
  },
  'float() picks f64 when f32 would lose precision'() {
    for (const v of [1.1, -4.1, 1e300, Number.MAX_SAFE_INTEGER, 5e-324])
      assert.bytes(float(v), [...f64(v)].map(h2).join(''), `float(${v})`)
  },
  'float(-0) preserves the sign, matching neg_zero()': () => assert.bytes(float(-0), 'fa80000000'),
  'neg_zero() is f32 -0.0': () => assert.bytes(neg_zero(), 'fa80000000'),
  'f16 rounds to nearest half-precision': () => assert.bytes(f16(1.0009765625), 'f93c01'),
  'f16 overflow encodes Infinity': () => assert.bytes(f16(65520), 'f97c00'),
}

// Exported numeric constants are complete single-byte items, except the
// `h_*` headers: indefinite-length starts and the break that ends them, and
// `h_arr#` and `h_map#`, which need # items or pairs after them. Those with a
// length suffix are checked against `mval`.
const SIZED = { bytes: 0x40, text: 0x60, arr: 0x80, map: 0xa0 }
const sized = name => /^(?:v_(?=bytes|text)|h_(?=arr|map))(bytes|text|arr|map)(\d+)$/.exec(name)

export const sized_constants = {
  ...Object.fromEntries(Object.entries(encode).filter(([name]) => sized(name)).map(([name, b]) => {
    const [, kind, n] = sized(name)
    return [`${name} is the ${kind} header for length ${n}`, () => assert.equal(b, mval(SIZED[kind], Number(n)))]
  })),
  'h_arr2 and h_map1 start a tuple and a map'() {
    const { h_arr2, h_map1, flat_bytes } = encode
    assert.bytes(flat_bytes(h_arr2, int(1), int(2)), '820102')
    assert.bytes(flat_bytes(h_map1, int(1), int(2)), 'a10102')
  },
}

const well_formed_single_byte = b =>
  ((b >> 5) <= 1 && (b & 31) < 24) // inline unsigned/negative integer
  || ((b >> 5) === 7 && (b & 31) < 24) // inline simple value

const indefinite_header = b =>
  b === 0xff // break code: terminates an indefinite-length item
  || ((b >> 5) >= 2 && (b >> 5) <= 5 && (b & 31) === 31) // byte string, text string, array, map start

export const single_byte_constants = Object.fromEntries(
  Object.entries(encode)
    .filter(([name, v]) => typeof v === 'number' && !sized(name))
    .map(([name, b]) => name.startsWith('h_')
      ? [`${name} = 0x${h2(b)} is an indefinite-length header or break`,
        () => assert.ok(indefinite_header(b),
          `0x${h2(b)} is not an indefinite-length start (major 2..5, info 31) or break`)]
      : [`${name} = 0x${h2(b)} is a well-formed single-byte item`,
        () => assert.ok(well_formed_single_byte(b),
          `0x${h2(b)} has additional info ${b & 31}; values >= 24 need following bytes`)]))

export const constants_match_int = Object.fromEntries(
  Object.entries(encode)
    .filter(([name, v]) => typeof v === 'number' && /^[pn]\d+$/.test(name))
    .map(([name, b]) => {
      const v = (name[0] === 'n' ? -1 : 1) * Number(name.slice(1))
      return [`${name} === int(${v})`, () => assert.equal(int(v), b)]
    }))

// Arguments return plain bytes rather than allocating Uint8Arrays:
// inline (0..23) is a single byte; others are byte lists.
const has_u8 = atom => atom instanceof Uint8Array || (Array.isArray(atom) && atom.some(has_u8))
export const mval_shape = {
  'inline arguments (0..23) return a single byte'() {
    for (const m of MAJORS) for (const v of [0, 1, 23]) {
      const r = mval(m, v)
      assert.equal(typeof r, 'number', `mval(0x${h2(m)}, ${v}) returned ${typeof r}`)
      assert.equal(r, m | v)
    }
  },
  'int() inline values return a single byte'() {
    for (const v of [0, 23, -1, -24]) assert.equal(typeof int(v), 'number', `int(${v})`)
  },
  'larger arguments allocate no Uint8Array'() {
    for (const m of MAJORS) for (const v of [24, 255, 256, 65535, 65536, 2 ** 32])
      assert.ok(!has_u8(mval(m, v)), `mval(0x${h2(m)}, ${v}) contains a Uint8Array`)
  },
  'bigint() small values share the same shape': () =>
    assert.equal(bigint(23n), 0x17),
}

// Numbers are made in 8 bytes that all calls share, and copied out as a plain array
export const number_arrays = {
  'integers, floats and constants are plain arrays of bytes, new for each call'() {
    const { inf, pos_inf, neg_inf, nan } = encode
    for (const fn of [neg_zero, inf, pos_inf, neg_inf, nan, () => f16(1.1), () => f32(1.1), () => f64(1.1), () => float(1.1),
      ...[24, 256, 65536, 2 ** 32].flatMap(v => [() => int(v), () => mval(0x40, v), () => bigint(BigInt(v))])]) {
      const a = fn(), b = fn(), want = `${b}`
      assert.ok(Array.isArray(a) && a.every(Number.isInteger), `${fn} is not an array of bytes`)
      a.fill(0)
      assert.equal(`${b}`, want)
      assert.equal(`${fn()}`, want)
    }
  },
  'a later number leaves the earlier ones as they were'() {
    const atoms = [int(2 ** 40 + 1), f64(1.1), int(65536), f32(1.5), f16(1.5), int(-(2 ** 32) - 1), f64(-4.1)]
    assert.bytes(atoms, '1b0000010000000001' + 'fb3ff199999999999a' + '1a00010000' + 'fa3fc00000' + 'f93e00'
      + '3b0000000100000000' + 'fbc010666666666666')
  },
  'a valueOf that makes numbers itself changes nothing'() {
    const with_v = v => ({ valueOf() { f64(-1.1); int(2 ** 53 - 1); return v } })
    for (const [fn, v] of [[f16, 1.5], [f32, 1.5], [f64, 1.1], [int, 65536], [int, 2 ** 40]])
      assert.equal(`${fn(with_v(v))}`, `${fn(v)}`)
    assert.equal(`${mval(with_v(0x40), 65536)}`, `${mval(0x40, 65536)}`)
    assert.equal(`${mval(with_v(0x40), 2 ** 40)}`, `${mval(0x40, 2 ** 40)}`)
  },
  'NaN, Infinity and fractions above 32 bits throw RangeError, a BigInt as a float TypeError'() {
    for (const v of [NaN, Infinity, 2 ** 32 + 0.5]) assert.throws(() => mval(0, v), RangeError)
    for (const fn of [f16, f32, f64, float]) assert.throws(() => fn(1n), TypeError)
  },
}

// simple(): 0..23 inline, 32..255 in two bytes; everything else is rejected.
export const simple_encoding = {
  ...Object.fromEntries([
    [0, 'e0'], [19, 'f3'], [23, 'f7'], [32, 'f820'], [255, 'f8ff'],
  ].map(([n, expect]) => [`simple(${n})`, () => assert.bytes(encode.simple(n), expect)])),

  'simple(20..23) equal the named constants'() {
    const { v_false, v_true, v_null, v_undefined } = encode
    for (const [i, b] of [v_false, v_true, v_null, v_undefined].entries())
      assert.equal(encode.simple(20 + i), b)
  },
  'simple(24..31) throws RangeError'() {
    for (let n = 24; n < 32; n++)
      assert.throws(() => encode.simple(n), RangeError)
  },
  'simple(16n) throws TypeError (takes a Number)': () =>
    assert.throws(() => encode.simple(16n), TypeError),
  ...Object.fromEntries([-1, 256, 1.5, NaN, Infinity, 2 ** 32, '16', null, undefined]
    .map(v => [`simple(${typeof v} ${v}) throws RangeError`,
      () => assert.throws(() => encode.simple(v), RangeError)])),
}

// map(): one encoder, or separate key and value encoders; entries in iteration order.
export const map_encoding = {
  'empty map': () => assert.bytes(encode.map(new Map(), int, encode.text), 'a0'),
  'one encoder for keys and values': () =>
    assert.bytes(encode.map(new Map([[1, 2]]), int), 'a10102'),
  'Map with int keys, text values': () =>
    assert.bytes(encode.map(new Map([[1, 'a']]), int, encode.text), 'a1016161'),
  'object entries with text keys, int values': () =>
    assert.bytes(encode.map(Object.entries({ a: 1 }), encode.text, int), 'a1616101'),
  'entries keep iteration order, unsorted': () =>
    assert.bytes(encode.map([[2, 'b'], [1, 'a']], int, encode.text), 'a2026162016161'),
}

export const runtime = {
  'DataView.prototype.setFloat16 is available (required by f16)': () =>
    assert.ok(typeof DataView.prototype.setFloat16 === 'function',
      'this runtime lacks DataView#setFloat16 (ES2025); f16() cannot work here'),
}

// bytes(): Uint8Array, ArrayBuffer or DataView only, referenced without copying.
const seq = n => Uint8Array.from({ length: n }, (_, i) => i & 0xff)
const seq_hex = n => [...seq(n)].map(h2).join('')
export const bytes_encoding = {
  ...Object.fromEntries([
    [23, '57'], [24, '5818'], [255, '58ff'], [256, '590100'], [65536, '5a00010000'],
  ].map(([n, head]) => [`bytes() of length ${n} has header 0x${head}`,
    () => assert.bytes(encode.bytes(seq(n)), head + seq_hex(n))])),

  'Uint8Array subarray encodes only the viewed bytes': () =>
    assert.bytes(encode.bytes(seq(8).subarray(2, 5)), '43020304'),
  'ArrayBuffer encodes all of its bytes': () =>
    assert.bytes(encode.bytes(seq(4).buffer), '4400010203'),
  'DataView encodes only the viewed bytes': () =>
    assert.bytes(encode.bytes(new DataView(seq(8).buffer, 2, 3)), '43020304'),
}

const payload = atom => atom.find(p => p instanceof Uint8Array)
export const bytes_references = {
  'a Uint8Array is used as-is, not copied'() {
    const src = seq(4)
    assert.equal(payload(encode.bytes(src)), src)
  },
  'an ArrayBuffer is viewed, not copied'() {
    const src = seq(4), z = payload(encode.bytes(src.buffer))
    assert.equal(z.buffer, src.buffer)
    assert.equal(z.byteOffset, 0)
    assert.equal(z.byteLength, 4)
  },
  'a DataView is viewed over the same memory, not copied'() {
    const src = seq(8), z = payload(encode.bytes(new DataView(src.buffer, 2, 3)))
    assert.equal(z.buffer, src.buffer)
    assert.equal(z.byteOffset, 2)
    assert.equal(z.byteLength, 3)
  },
  'changes to the input before serializing appear in the output'() {
    const src = seq(4), atom = encode.bytes(src)
    src.fill(0xee)
    assert.bytes(atom, '44eeeeeeee')
  },
  'callers can snapshot by passing a copy'() {
    const src = seq(4), atom = encode.bytes(src.slice())
    src.fill(0xee)
    assert.bytes(atom, '4400010203')
  },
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
].map(([name, make]) => [`bytes(${name}) throws TypeError`,
  () => assert.throws(() => encode.bytes(make()), TypeError)]))

// text(): UTF-8 text; strings that are not well-formed UTF-16 are rejected
// rather than silently replaced with U+FFFD.
export const text_encoding = {
  ...Object.fromEntries([
    [23, '77'], [24, '7818'], [255, '78ff'], [256, '790100'],
  ].map(([n, head]) => [`text() of ${n} ASCII chars has header 0x${head}`,
    () => assert.bytes(encode.text('a'.repeat(n)), head + '61'.repeat(n))])),
  'length counts UTF-8 bytes, not UTF-16 units': () =>
    assert.bytes(encode.text('ü水𐅑'), '69c3bce6b0b4f0908591'),
  'surrogate pair encodes as one 4-byte character': () =>
    assert.bytes(encode.text('\ud800\udd51'), '64f0908591'),
  'U+FFFD itself is allowed': () => assert.bytes(encode.text('\ufffd'), '63efbfbd'),
  'NUL is allowed': () => assert.bytes(encode.text('\0'), '6100'),
}

export const text_rejects = Object.fromEntries([
  ['lone high surrogate', '\ud800'],
  ['lone low surrogate', '\udc00'],
  ['high surrogate mid-string', 'a\ud800b'],
  ['reversed pair', '\udd51\ud800'],
  ['high surrogate at end', 'abc\udbff'],
].map(([name, s]) => [`text(${name}) throws TypeError`,
  () => assert.throws(() => encode.text(s), TypeError)]))

// array(), map(), and of several parts, array_list() and map_list()
export const collections = {
  'map of a Map, pairs, an iterable of pairs, or an object'() {
    const { map, text, int } = encode, each = function * () { yield ['a', 1] }
    for (const z of [new Map([['a', 1]]), [['a', 1]], each(), { a: 1 }, Object.assign(Object.create(null), { a: 1 })])
      assert.bytes(map(z, text, int), 'a1616101')
    for (const z of [new Map, [], {}]) assert.bytes(map(z, int), 'a0')
    assert.bytes(map([[1, 2]], int), 'a10102')
  },
  'map of an object has its own enumerable string keys'() {
    const o = Object.create({ inherited: 1 }, { hidden: { value: 1 } })
    o.a = 1; o[Symbol('s')] = 1
    assert.bytes(encode.map(o, encode.text, encode.int), 'a1616101')
  },
  'all parts are in one array or map, in order'() {
    const { array_list, map_list, text, int } = encode
    assert.bytes(array_list([[1, 2], new Set([3]), []], int), '83010203')
    assert.bytes(map_list([{ b: 1 }, new Map([['a', 2]]), [['c', 3]], {}], text, int), 'a3616201616102616303')
    assert.bytes(map_list(new Set([[[1, 2]], [[3, 4]]]), int), 'a201020304')
  },
  'the header counts the items of all parts'() {
    const ten = Array.from({ length: 10 }, (_, i) => i)
    assert.bytes(encode.array_list([ten, ten, ten], () => 0), '981e' + '00'.repeat(30))
    assert.bytes(encode.map_list([ten, ten, ten].map(z => z.map(i => [i, i])), () => 0), 'b81e' + '00'.repeat(60))
  },
  'no parts, and empty parts'() {
    const { array_list, map_list, int } = encode
    for (const list of [[], [[]], [[], []]]) {
      assert.bytes(array_list(list, int), '80')
      assert.bytes(map_list(list, int), 'a0')
    }
  },
  'other values throw TypeError, also as a part'() {
    const { array, array_list, map, map_list, int } = encode
    for (const z of [null, undefined, 5, true, 1n]) {
      for (const fn of [array, map, array_list, map_list]) assert.throws(() => fn(z, int), TypeError)
      for (const fn of [array_list, map_list]) assert.throws(() => fn([[], z], int), TypeError)
    }
    assert.throws(() => map('ab', int), TypeError)
    assert.throws(() => array({ length: 1 }, int), TypeError)
  },
  'encoders get only the item'() {
    const got = [], fn = (...args) => { got.push(args.length); return 0 }
    encode.array([7, 8], fn); encode.array_list([[7], [8]], fn); encode.map([[7, 8]], fn, fn); encode.map_list([[[7, 8]]], fn, fn)
    assert.equal(got.join(), '1,1,1,1,1,1,1,1')
  },
  'a key in two parts is written twice': () =>
    assert.bytes(encode.map_list([{ a: 1 }, { a: 2 }], encode.text, encode.int), 'a2616101616102'),
}

// ind_bytes() and ind_text(): strings in the chunks given
const { U8 } = encode
export const indefinite_strings = {
  'no chunks, and empty chunks'() {
    assert.bytes([...encode.ind_bytes([])], '5fff')
    assert.bytes([...encode.ind_text([])], '7fff')
    assert.bytes([...encode.ind_bytes([U8.of(), U8.of(1), U8.of()])], '5f40410140ff')
    assert.bytes([...encode.ind_text(['', 'a', ''])], '7f60616160ff')
  },
  'chunks from any iterable'() {
    const each = function * (...z) { yield * z }
    assert.bytes([...encode.ind_bytes(each(U8.of(1), U8.of(2).buffer, new DataView(U8.of(3).buffer)))], '5f410141024103ff')
    assert.bytes([...encode.ind_text(new Set(['a', 'ü']))], '7f616162c3bcff')
    assert.bytes([...encode.ind_text('a𐅑')], '7f616164f0908591ff') // by character
  },
  'chunks keep their size, with a header of the width each needs': () =>
    assert.bytes([...encode.ind_text(['a'.repeat(24), 'b'])], '7f7818' + '61'.repeat(24) + '6162ff'),
  'chunks of bytes are not copied'() {
    const src = seq(2), atom = [...encode.ind_bytes([src])]
    src.fill(0xee)
    assert.bytes(atom, '5f42eeeeff')
  },
  'chunks of another kind throw TypeError'() {
    for (const v of ['a', 1, null, [1], new Uint16Array(1)])
      assert.throws(() => [...encode.ind_bytes([U8.of(1), v])], TypeError)
  },
  'a surrogate pair split between chunks throws TypeError'() {
    assert.throws(() => [...encode.ind_text(['a\ud800', '\udd51'])], TypeError)
    assert.bytes([...encode.ind_text(['a', '\ud800\udd51'])], '7f616164f0908591ff')
  },
  'lazy: a chunk is only taken when its atom is'() {
    let taken = 0
    const it = encode.ind_text({ * [Symbol.iterator]() { while (true) yield `${taken++}` } })
    assert.equal(it.next().value, encode.h_ind_text)
    assert.equal(taken, 0)
    assert.bytes(it.next().value, '6130')
    assert.equal(taken, 1)
  },
  'not an atom unless spread, so it cannot be left out by mistake'() {
    assert.throws(() => encode.flat_bytes(encode.ind_text(['a'])), TypeError)
    assert.bytes([encode.tag(1), ...encode.ind_text(['a'])], 'c17f6161ff')
  },
  'what is not iterable throws TypeError'() {
    for (const v of [null, undefined, 1, {}]) assert.throws(() => [...encode.ind_bytes(v)], TypeError)
  },
  async 'from an async iterable, async'() {
    const each = async function * (...z) { yield * z }
    const all = async it => { let z = []; for await (const atom of it) z.push(atom); return z }
    assert.bytes(await all(encode.ind_bytes(each(U8.of(1, 2), U8.of(3)))), '5f4201024103ff')
    assert.bytes(await all(encode.ind_text(each('a', 'ü'))), '7f616162c3bcff')
    assert.bytes(await all(encode.ind_text(each())), '7fff')
    let err
    try { await all(encode.ind_bytes(each('a'))) } catch (e) { err = e }
    assert.ok(err instanceof TypeError)
  },
  'encode does not choose them'() {
    assert.bytes(encode.encode(['a', U8.of(1)]), '8261614101')
  },
}
