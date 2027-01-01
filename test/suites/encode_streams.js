// WRopeCursor (chunks in place of one Uint8Array), and aiter_encode_items.
import * as assert from '../assert.js'
import { U8, WCursor, encode, encode_with, wtr_with, by_typenames, obj_types, as_bytes, w_int, w_text, w_bytes, w_raw, w_byte, w_float, w_array } from '../../src/encoder.js'
import encode_default, { WRopeCursor, aiter_encode_items, encode_rope, encode_rope_with } from '../../src/encoder_streams.js'

const rope = (v, size) => encode_rope_with(encode.enc, v, new WRopeCursor(size))
const same = (a, b) => assert.bytes(a, assert.hex(b))
const lengths = list => list.map(u8 => u8.length).join()
const collect = async source => { const res = []; for await (const v of source) res.push(v); return res }

const MIN = 128 // the smallest size of a chunk
const ones = n => new U8(n).fill(1)

const VALUES = [
  0, 24, -500, 2 ** 40, 2n ** 60n, 1.5, 1.1, true, null, '', 'abc', new Date(0), new U8(30), Float32Array.of(1, 2, 3),
  { a: [1, { b: 'c' }], d: new Map([[1, 'ü']]) }, new Set([1, 'x']),
  // around where the header of a string gets longer, and where text is encoded in another way
  ...[22, 23, 24, 25, 62, 63, 64, 65].flatMap(n => ['x'.repeat(n), 'x'.repeat(n - 1) + 'ü', 'ü'.repeat(n)]),
]

export const rope_cursor = {
  'the same bytes as encode, with every kind of item at every place around the end of a chunk'() {
    for (const v of [...VALUES, VALUES]) for (let pad = 0; pad <= MIN + 2; pad++) {
      const w_fn = c => { for (let i = 0; i < pad; i++) w_byte(c, 1); encode.enc(c, v); encode.enc(c, v) }
      same(as_bytes(encode_rope_with(w_fn, 0, new WRopeCursor(MIN))), as_bytes([ones(pad), encode(v), encode(v)]))
    }
  },
  'and at every size of a chunk; one below 128 counts as that'() {
    const want = encode(VALUES), least = lengths(rope(VALUES, MIN))
    for (let size = MIN; size < 2 * MIN; size++) {
      const list = rope(VALUES, size)
      same(as_bytes(list), want)
    }
    for (const size of [-1, 0, 1, 127, NaN]) same(as_bytes(rope(VALUES, size)), want)
    for (const size of [-1, 0, 1, 127]) assert.equal(lengths(rope(VALUES, size)), least)
  },
  'no chunk is empty, and each has a buffer of its own'() {
    for (const size of [MIN, 200, 65536]) {
      const list = rope(VALUES, size)
      assert.equal(new Set(list.map(u8 => u8.buffer)).size, list.length)
      assert.ok(list.every(u8 => u8.length))
    }
    for (const u8 of rope(['ü'.repeat(100), new U8(200), 'x'.repeat(200), 1], MIN)) assert.equal(u8.length, u8.buffer.byteLength)
  },
  'numbers and headers are not split': () =>
    assert.equal(lengths(encode_rope_with(c => { w_raw(c, ones(125)); w_int(c, 1e9); w_raw(c, ones(120)); w_float(c, 1.1) }, 0, new WRopeCursor(MIN))), '125,125,9'),
  'a string of the size or longer is a chunk of its own'() {
    for (const n of [128, 200]) {
      assert.equal(lengths(rope([1, 'x'.repeat(n), 2], MIN)), `4,${n},1`)
      assert.equal(lengths(rope([1, new U8(n), 2], MIN)), `4,${n},1`)
    }
    assert.equal(lengths(rope([1, new U8(127), 2], MIN)), '4,128')
  },
  'bytes of the caller are copied, also when long'() {
    const own = ones(200), list = rope(own, MIN)
    own.fill(2)
    same(as_bytes(list), encode(ones(200)))
    assert.ok(encode_rope_with(w_raw, own, new WRopeCursor(MIN))[0].buffer !== own.buffer)
  },
  'buf keeps long bytes that are owned, and copies all others'() {
    const c = new WRopeCursor(MIN), long = ones(MIN), short = U8.of(5, 6, 7)
    c.buf(long, true); c.buf(short, true); w_byte(c, 8); c.buf(long); c.buf(long, true)
    const list = c.fin()
    assert.equal(lengths(list), '128,4,128,128')
    assert.ok(list[0] === long && list[2].buffer !== long.buffer && list[3] === long)
    assert.ok(list[1].buffer !== short.buffer)
    same(as_bytes(list), as_bytes([long, U8.of(5, 6, 7, 8), long, long]))
  },
  'text that was encoded is passed along, not copied'() {
    const given = [], c = new WRopeCursor(MIN)
    c.buf = (u8, owned) => { if (owned) given.push(u8); WRopeCursor.prototype.buf.call(c, u8, owned) }
    encode.enc(c, ['x'.repeat(200), 'ü'.repeat(100), ones(200)])
    const list = c.fin()
    assert.equal(given.length, 2) // not the byte string
    assert.ok(given.every(u8 => list.includes(u8)))
  },
  'take gives the full chunks, and writing goes on'() {
    const c = new WRopeCursor(MIN)
    w_raw(c, ones(127)); w_int(c, 2)
    assert.equal(c.take().length, 0)
    w_int(c, 3)
    assert.equal(lengths(c.take()), '128')
    w_int(c, 4)
    assert.equal(c.fin().map(assert.hex).join(), '0304')
    assert.equal(c.fin().length, 0)
    w_int(c, 5)
    assert.equal(c.fin().map(assert.hex).join(), '05')
  },
  'the buffer that is used again shows in no chunk, nor in what others write'() {
    const c = new WRopeCursor(MIN)
    for (let i = 0; i < 5; i++) { w_raw(c, new U8(100).fill(i)); assert.bytes(encode('abc'), '63616263') }
    c.fin().forEach((u8, i) => assert.ok(u8.length === 100 && u8.every(b => b === i)))
    assert.ok(new WCursor().u8.every(b => 0 === b))
  },
  'a writer that writes nothing throws TypeError, but one that ends at the same index in a new chunk does not'() {
    assert.throws(() => encode_rope_with(() => {}, 1, new WRopeCursor()), TypeError)
    const c = new WRopeCursor(MIN)
    w_raw(c, ones(100))
    w_array(c, [ones(97)], w_bytes) // from 100 to 1, then on to 100
    w_raw(c, U8.of(1))
    encode_rope_with(w_raw, ones(MIN), new WRopeCursor(MIN)) // from 0 to 0
    same(as_bytes(c.fin()), as_bytes([ones(100), encode([ones(97)]), U8.of(1)]))
  },
  'lone surrogates throw TypeError': () => assert.throws(() => rope('x'.repeat(100) + '\ud800', MIN), TypeError),
}

export const encode_rope_ = {
  'gives the bytes of encode of encoder.js, as chunks'() {
    for (const v of [...VALUES, VALUES, new URL('http://a.example/'), 'x'.repeat(1e5)]) {
      const list = encode_rope(v)
      assert.ok(Array.isArray(list))
      same(as_bytes(list), encode(v))
    }
    assert.equal(lengths(encode_rope(['x'.repeat(1e5), 1])), '6,100000,1')
  },
  'is the default export': () => assert.ok(encode_default === encode_rope),
  'its enc writes at any cursor': () => assert.bytes(encode_with(encode_rope.enc, [1, 'a']), '82016161'),
  'throws as encode does, and can be used again'() {
    const cycle = []; cycle.push(cycle)
    for (const v of [cycle, 'x\ud800', new (class A {})()]) assert.throws(() => encode_rope(v), TypeError)
    assert.bytes(as_bytes(encode_rope([1])), '8101')
  },
  'encode_rope_with gives what a writer writes, by a cursor of its own or the one given'() {
    assert.equal(encode_rope_with(w_text, 'a').map(assert.hex).join(), '6161')
    assert.equal(lengths(encode_rope_with(encode.enc, [ones(100), ones(100)], new WRopeCursor(MIN))), '105,100')
    assert.throws(() => encode_rope_with(() => {}), TypeError)
    const c = new WRopeCursor()
    w_int(c, 1)
    assert.throws(() => encode_rope_with(w_int, 2, c), TypeError)
  },
  'a cursor with chunks left in it throws TypeError, also when it is at 0'() {
    const c = new WRopeCursor(MIN)
    assert.throws(() => encode_rope_with(encode.enc, ['x'.repeat(200), new (class A {})()], c), TypeError)
    assert.equal(c.i, 0)
    assert.throws(() => encode_rope_with(w_int, 1, c), TypeError)
    c.fin()
    assert.equal(encode_rope_with(w_int, 1, c).map(assert.hex).join(), '01')
  },
  'encode_rope.with and wtr_with make encoders of your own, that give chunks'() {
    const entry = [Date, (c, o) => w_int(c, +o)]
    for (const enc of [encode_rope.with([entry]), wtr_with(encode_rope_with, { __proto__: by_typenames, obj_types: [...obj_types, entry] })]) {
      assert.equal(enc([new Date(5)]).map(assert.hex).join(), '8105')
      assert.equal(lengths(enc([new Date(5), 'x'.repeat(65536)])), '7,65536')
    }
  },
}

const slowly = async function * (list) { for (const v of list) { await 0; yield v } }
export const items = {
  async 'each item in order, from sync and async iterables'() {
    for (const source of [VALUES, slowly(VALUES)])
      same(as_bytes(await collect(aiter_encode_items(encode.enc, source, new WRopeCursor(MIN)))), as_bytes(VALUES.map(encode)))
  },
  async 'no items give no chunks'() { assert.equal((await collect(aiter_encode_items(w_int, []))).length, 0) },
  async 'one chunk for what fits'() { assert.equal(lengths(await collect(aiter_encode_items(w_int, [1, 2, 3]))), '3') },
  async 'a chunk comes as soon as it is full'() {
    let taken = 0
    const it = aiter_encode_items(w_int, function * () { for (;;) { taken++; yield 1 } }(), new WRopeCursor(MIN))
    same((await it.next()).value, ones(MIN))
    assert.equal(taken, MIN + 1)
    await it.return()
  },
  async 'throws what the encoder or source does, after the full chunks'() {
    const mine = new Error('mine'), full = [ones(200), 2] // 02 is held back, and lost
    for (const [w_fn, source, want] of [
      [encode.enc, function * () { yield * full; throw mine }(), e => e === mine],
      [encode.enc, [...full, 'x\ud800'], e => e instanceof TypeError],
      [(c, v) => { if (v) encode.enc(c, v) }, [...full, 0], e => e instanceof TypeError],
    ]) {
      const got = []
      let err
      try { for await (const u8 of aiter_encode_items(w_fn, source, new WRopeCursor(MIN))) got.push(u8) } catch (e) { err = e }
      assert.ok(want(err), String(err))
      same(as_bytes(got), encode(ones(200)))
    }
  },
}
