// encode_with (what a writer writes -> Uint8Array), the buffer of each call, cursors, and as_bytes.
import * as assert from '../assert.js'
import {
  U8, encode_with, WCursor, encode, wtr_with, by_typenames, obj_types, as_bytes, Tag,
  w_int, w_bigint, w_text, w_bytes, w_raw, w_byte, w_float, w_f16, w_f32, w_f64, w_tag, w_array, w_map, wh_arr,
} from '../../src/encoder_core.js'
import { tag_self_describe } from '../../src/tags.js'
import { cbor_cursor, r_text, r_int, r_array } from '../../src/decoder_core.js'

// a real Uint8Array; assert.bytes alone accepts arrays of bytes
const u8 = (r, hex) => {
  assert.ok(r instanceof Uint8Array, `expected Uint8Array, got ${typeof r} ${r}`)
  assert.bytes(r, hex)
}

export const encode_with_ = {
  'gives what is written for the value': () => u8(encode_with(w_int, 500), '1901f4'),
  'several items, without a value': () => u8(encode_with(c => { wh_arr(c, 2); w_int(c, 1); w_text(c, 'a') }), '82016161'),
  'as in the JSDoc': () => u8(encode_with((c, v) => w_array(c, v, w_int), [1, 2]), '820102'),
  'w_raw and w_byte write bytes as they are'() {
    u8(encode_with(w_raw, U8.of(1, 2)), '0102')
    u8(encode_with(w_raw, U8.of(3, 4).buffer), '0304')
    u8(encode_with(w_raw, new DataView(U8.of(9, 1, 2, 9).buffer, 1, 2)), '0102')
    u8(encode_with(w_byte, 0xff), 'ff')
    for (const v of [null, undefined, 1, 'a', [1], Uint16Array.of(1)]) assert.throws(() => encode_with(w_raw, v), TypeError)
  },
  'deep nesting'() {
    const w_nest = (c, n) => { if (n) { wh_arr(c, 1); w_nest(c, n - 1) } else w_int(c, 0) }
    u8(encode_with(w_nest, 1000), '81'.repeat(1000) + '00')
  },
}

// One that writes nothing would leave out an item, and make the rest malformed
export const forgotten_items = {
  'a writer that writes nothing throws TypeError, wherever it is'() {
    const none = () => 5, some = (c, v) => w_int(c, v)
    assert.throws(() => encode_with(none), TypeError)
    assert.throws(() => encode_with(c => w_array(c, [1], none)), TypeError)
    assert.throws(() => encode_with(c => w_map(c, { a: 1 }, w_text, none)), TypeError)
    for (const z of [[[1, 1]], new Map([[1, 1]]), { a: 1 }]) assert.throws(() => encode_with(c => w_map(c, z, none, some)), TypeError)
    assert.throws(() => encode_with(c => w_array(c, [1, 0], (c, v) => { if (v) w_int(c, v) })), TypeError)
  },
  'and so does the one of tag_self_describe'() {
    assert.throws(() => encode_with(c => tag_self_describe(c, 1, () => {})), TypeError)
  },
  'and so does an encoder for a kind or class, also right after a tag'() {
    class Point {}
    for (const more of [{ number: () => {} }, { obj_types: [...obj_types, [Point, () => {}]] }]) {
      const encode = wtr_with(encode_with, { __proto__: by_typenames, ...more }), v = more.number ? 1 : new Point()
      for (const x of [v, [v], { a: v }, new Map([[v, 1]]), new Set([v]), new Tag(1, v)]) assert.throws(() => encode(x), TypeError)
      assert.throws(() => encode_with(c => { w_tag(c, 1); encode.enc(c, v) }), TypeError)
    }
  },
}

const N = 64 // size of the buffer of `encode_with`, at first
const filled = (n, v) => new U8(n).fill(v)
const header_of = n => n > 0xffff ? 5 : n > 0xff ? 3 : n > 23 ? 2 : 1
export const growing = {
  ...Object.fromEntries([N-1, N, N+1, 3*N].flatMap(n => [
    [`${n} single bytes`, () =>
      assert.ok(assert.same(encode_with(c => { for (let i = 0; i < n; i++) w_byte(c, 7) }), filled(n, 7)))],
    [`${n} bytes, most of them at once`, () => {
      const z = encode_with(c => { w_byte(c, 1); w_raw(c, filled(n-2, 5)); w_byte(c, 2) }), want = filled(n, 5)
      want[0] = 1; want[n-1] = 2
      assert.ok(assert.same(z, want))
    }],
  ])),
  'at every kind of item, inside arrays and maps that are not finished'() {
    const items = [1000, 2 ** 40, 1.5, 1.1, 'abc', 'ü'.repeat(5), 'x'.repeat(100), U8.of(1, 2), { a: [1] }, new Map([[1, 'b']]), 70n, 2n ** 60n, true, null]
    const one = v => assert.hex(encode(v))
    for (const v of items) for (let pad = N - 24; pad < N + 2; pad++) {
      const z = encode([[filled(pad - 5, 0), v], v])
      assert.equal(z.length, 2 + pad - 5 + header_of(pad - 5) + one(v).length)
      assert.equal(assert.hex(z.subarray(2 + pad - 5 + header_of(pad - 5))), one(v) + one(v))
    }
  },
  'exactly at a number, of any width, at a cursor of its own'() {
    const numbers = [[w_int, 5], [w_int, 200], [w_int, -60000], [w_int, 1e9], [w_int, 2 ** 40], [w_bigint, 2n ** 60n],
      [w_f16, 1.5], [w_f32, 1.5], [w_f64, 1.1], [w_float, 1.5], [w_float, 1.1], [w_tag, 55799]]
    for (const [fn, v] of numbers) {
      const want = assert.hex(encode_with(fn, v)), size = want.length / 2
      for (let room = 0; room <= size; room++) {
        const own = new U8(3 + room), c = new WCursor(own)
        w_raw(c, U8.of(1, 2, 3)); fn(c, v)
        assert.equal(c.u8 === own, room === size)
        u8(c.u8.subarray(0, c.i), '010203' + want)
      }
    }
  },
  'floats, between other items, in every buffer that takes the place of another'() {
    const n = 500, z = encode_with(c => { for (let i = 0; i < n; i++) { w_float(c, i + 0.1); w_int(c, 1); w_f32(c, i); w_f16(c, 1.5) } })
    const dv = new DataView(z.buffer)
    assert.equal(z.length, n * 18)
    for (let i = 0, at = 0; i < n; i++, at += 18) {
      assert.equal(dv.getFloat64(at + 1), i + 0.1)
      assert.equal(dv.getFloat32(at + 11), i)
      assert.equal(assert.hex(z.subarray(at + 9, at + 11)) + assert.hex(z.subarray(at + 15, at + 18)), '01faf93e00')
    }
  },
  'floats, in a buffer of the caller that is a view with an offset'() {
    const all = filled(40, 9), c = new WCursor(all.subarray(5, 30))
    w_int(c, 1); w_f64(c, 1.1)
    u8(all.subarray(4, 16), '0901fb3ff199999999999a09')
  },
  'in a call inside another'() {
    const big = filled(0x30000, 5)
    const z = encode_with(c => { w_int(c, 1); w_int(c, encode_with(w_raw, big).length); w_raw(c, big); w_raw(c, encode([2])) })
    assert.equal(z.length, 1 + 5 + big.length + 2)
    assert.bytes(z.subarray(0, 7), '011a0003000005')
    assert.bytes(z.subarray(-3), '058102')
  },
}

export const nested_calls = {
  'a call inside another writes nothing to it': () =>
    u8(encode_with(c => { w_int(c, 1); w_bytes(c, encode({ a: [encode(5)] })); w_int(c, 2) }), '0146a16161814105' + '02'),
  'in a getter, an iterator, toString and valueOf'() {
    const inner = () => encode([1, 'abc', 1.5]).length // 1 + 1 + 4 + 5
    u8(encode({ a: 1, get b() { return inner() }, c: 2 }), 'a361610161620b616302')
    u8(encode_with(c => w_array(c, { * [Symbol.iterator]() { yield inner(); yield inner() } }, w_int)), '820b0b')
    u8(encode_with(c => { w_int(c, 1); w_text(c, { toString: () => 'n' + inner() }) }), '01636e3131')
    u8(encode_with(c => { w_int(c, 1); w_float(c, { valueOf: () => inner() / 2 }) }), '01fb4016000000000000')
  },
  'one that throws leaves nothing, so writing can go on'() {
    const w_or_null = (c, v) => {
      let z
      try { z = encode(v) } catch { z = U8.of(0xf6) }
      w_raw(c, z)
    }
    u8(encode_with(c => w_array(c, [1, ['abc', new Date()], 'b'], w_or_null)), '8301f66162')
  },
  'a cycle through a nested call of the same encoder throws TypeError'() {
    class Box { constructor(v) { this.v = v } }
    const enc = encode.with([[Box, (c, o) => w_bytes(c, enc(o.v))]])
    const box = new Box([1])
    u8(enc([box, box]), '8242810142' + '8101')
    box.v.push(box)
    assert.throws(() => enc(box), TypeError)
    box.v.pop()
    u8(enc(box), '428101')
  },
}

// What the engine throws when its stack is full: RangeError, but InternalError in Firefox
const StackError = (() => {
  const deeper = () => deeper() + 1
  try { deeper() } catch (err) { return err.constructor }
})()

// Too deep for recursion: that error at any point, also where one is cleaned up
export const too_deep = {
  'an object that one could not take off the path, as the stack was full, is taken off further up'() {
    const enc = wtr_with(encode_with, by_typenames), { active } = enc.enc, v = [[[1]]]
    active.pop = () => { delete active.pop; throw new RangeError() } // as a call does then, once
    assert.throws(() => enc(v), RangeError)
    assert.equal(active.length, 0)
    u8(enc(v), '81818101') // else a cycle
  },
  'leaves nothing behind that changes later calls'() {
    let v = []
    for (let i = 0; i < 2e4; i++) v = i % 2 ? [v] : { v }
    for (let i = 0; i < 20; i++) {
      const at_depth = n => n ? at_depth(n - 1) : encode(v)
      assert.throws(() => at_depth(i), StackError)
      assert.equal(encode.enc.active.length, 0)
      u8(encode([v, 1].slice(1)), '8101')
    }
  },
}

export const own_buffer = {
  'results do not share memory'() {
    const a = encode_with(w_int, 1), b = encode_with(w_int, 2)
    u8(a, '01'); u8(b, '02')
    assert.ok(a.buffer !== b.buffer)
    assert.equal(a.buffer.byteLength, 1)
  },
  'a result does not share memory with the input'() {
    for (const n of [2, 2 * N]) {
      const z = filled(n, 5)
      assert.ok(encode_with(w_raw, z).buffer !== z.buffer)
    }
  },
  'what is written after the call, to its cursor, changes nothing else'() {
    let late
    const z = encode_with(c => { late = c; w_int(c, 1) })
    u8(encode_with(c => { w_int(c, 2); w_text(late, 'late'); w_int(c, 3) }), '0203')
    w_raw(late, filled(3 * N, 5))
    u8(z, '01'); u8(encode([1]), '8101')
  },
}

// A new cursor has the spare buffer, if there is one: so it shows here
export const spare_buffer = {
  'is cleared of what was written, also of text that was written again'() {
    for (const v of ['secret', 'x'.repeat(62) + 'ü', 'x'.repeat(63), 1.1, ['secret', filled(5000, 7)], new U8(5000).fill(7)]) {
      new WCursor() // takes the spare, for good
      encode(v)
      const { u8 } = new WCursor()
      assert.ok(u8.length >= N && u8.every(b => 0 === b))
    }
  },
  'is cleared of text whose error was caught, too'() {
    new WCursor()
    encode_with(c => { try { w_text(c, 'x'.repeat(62) + '\ud800') } catch {} w_int(c, 1) })
    assert.ok(new WCursor().u8.every(b => 0 === b))
  },
  'is never the buffer of the caller, nor one that a cursor still has'() {
    new WCursor()
    const own = filled(5000, 5), c = new WCursor(own)
    w_int(c, 1); c.fin()
    assert.ok(new WCursor().u8 !== own)
    assert.equal(own[1], 5)
    const a = new WCursor(), b = new WCursor()
    assert.ok(a.u8 !== b.u8)
    w_int(a, 1); a.fin(); a.fin()
    const d = new WCursor()
    assert.ok(d.u8 !== a.u8 && d.u8 !== new WCursor().u8)
  },
  'is the largest of late, up to 1 MB'() {
    new WCursor()
    const big = new WCursor(), small = new WCursor()
    w_raw(big, filled(5000, 7)); w_int(small, 1)
    big.fin(); small.fin()
    assert.ok(new WCursor().u8.length >= 5000)
    encode(filled(2 ** 20, 7))
    assert.equal(new WCursor().u8.length, N)
  },
  'the cursor can be used again after fin, apart from other calls'() {
    const c = new WCursor()
    w_int(c, 1)
    u8(c.fin(), '01')
    w_int(c, 2)
    u8(encode('abc'), '63616263')
    w_int(c, 3)
    u8(c.fin(), '0203')
  },
  'fin copies, also from a buffer whose slice does not'() {
    class Buf extends U8 { slice(...a) { return this.subarray(...a) } } // as Buffer of Node
    const own = new Buf(8), c = new WCursor(own)
    w_int(c, 500)
    const z = c.fin()
    own.fill(255)
    u8(z, '1901f4')
    assert.equal(z.constructor, U8)
  },
}

export const own_cursor = {
  'writes from its index, and moves it': () => {
    const c = new WCursor(new U8(8), 2)
    w_int(c, 500); w_text(c, 'a')
    assert.equal(c.i, 7)
    u8(c.u8, '00001901f4616100')
  },
  'gets a larger buffer in place of the one given'() {
    const own = new U8(2), c = new WCursor(own)
    w_int(c, 1); w_text(c, 'abc'); w_int(c, 2)
    u8(c.u8.subarray(0, c.i), '016361626302')
    u8(own, '0100') // but for what was written before it was full
  },
  'an empty buffer grows too'() {
    const c = new WCursor(new U8())
    w_array(c, [1, 2], w_int)
    u8(c.u8.subarray(0, c.i), '820102')
  },
  'fin gives a copy, and leaves the buffer it was given as it is'() {
    const own = new U8(4), c = new WCursor(own)
    w_int(c, 500)
    const z = c.fin()
    u8(z, '1901f4'); u8(own, '1901f400')
    encode('abc')
    assert.ok(z.buffer !== own.buffer)
    u8(own, '1901f400') // nor taken for other calls
  },
  'its buffer can be read by the cursor of the readers'() {
    const w = new WCursor(new U8(1))
    w_array(w, [1, 2], w_int); w_text(w, 'a')
    const c = cbor_cursor(w.u8)
    assert.expect(r_array(c, r_int), [1, 2])
    assert.equal(r_text(c), 'a')
  },
}

export const as_bytes_ = {
  'no parts': () => u8(as_bytes([]), ''),
  'runs of bytes, in order': () => u8(as_bytes([U8.of(1), U8.of(2, 3), U8.of(), U8.of(4)]), '01020304'),
  'from any iterable': () => u8(as_bytes(new Set([U8.of(1), U8.of(2)])), '0102'),
  'an ArrayBuffer adds its bytes': () => u8(as_bytes([U8.of(1), U8.of(2, 3).buffer]), '010203'),
  'a DataView adds only the viewed bytes': () =>
    u8(as_bytes([new DataView(U8.of(9, 1, 2, 9).buffer, 1, 2), U8.of(3)]), '010203'),
  'a new buffer, even for one part'() {
    const z = U8.of(1, 2)
    assert.ok(as_bytes([z]).buffer !== z.buffer)
  },
  ...Object.fromEntries([null, undefined, 1, 'abc', [U8.of(1)], Uint16Array.of(1, 258)].map(v => [
    `${v?.constructor.name ?? v} part throws TypeError`,
    () => assert.throws(() => as_bytes([U8.of(1), v]), TypeError)])),
}
