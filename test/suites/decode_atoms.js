// decoder_core.js: reading data of a known shape, from what the encoding atoms write.
import * as assert from '../assert.js'
import { slow } from '../harness.js'
import { cat, w, from_hex } from '../cbor.js'
import { U8, w_int, w_bytes, w_text, w_bool, w_tag, w_array, w_map, w_f16, w_f32, w_f64, w_head, h_ind_array, h_brk, encode } from '../../src/encoder_core.js'
import { encode as encode_tagged } from '../../src/encoder.js'
import {
  cbor_cursor, r_end, r_peek, r_head, rh_arr, rh_map, r_tag, r_int, r_bytes, r_text, r_bool, r_float,
  r_array, r_map, r_pairs, r_skip, r_raw,
  r_next, rdr_with, r_any_std, Tag, Simple, CBORMap, as_map, as_obj, scan, cbor_explain,
} from '../../src/decoder_core.js'

// Read one item, which must be all of the input
const read = (fn, ...atoms) => read_from(fn, cat(...atoms))
const read_from = (fn, u8) => {
  const c = cbor_cursor(u8), v = fn(c)
  r_end(c)
  return v
}
const same = (fn, atom, v) => assert.equal(read(fn, atom), v)

const INTS = [0, 23, 24, 255, 256, 65535, 65536, 2**32-1, 2**32, Number.MAX_SAFE_INTEGER]

export const items = {
  'r_int at every width'() {
    for (const v of INTS) { same(r_int, w(w_int, v), v); same(r_int, w(w_int, -v), v ? -v : 0) }
    same(r_int, w(w_int, Number.MIN_SAFE_INTEGER), Number.MIN_SAFE_INTEGER)
  },
  'r_int beyond the safe integers throws TypeError'() {
    for (const m of [0, 0x20]) assert.throws(() => read(r_int, w(w_head, m, 2**53)), TypeError)
  },
  'r_bytes and r_raw are views of the input, not copies'() {
    const u8 = w(w_bytes, U8.of(1, 2))
    for (const [fn, want] of [[r_bytes, '0102'], [r_raw, '420102']]) {
      const v = read_from(fn, u8)
      assert.bytes(v, want)
      assert.equal(v.buffer, u8.buffer)
    }
  },
  'r_text': () => { for (const v of ['', 'IETF', '水', '\ufeffa', 'x'.repeat(300)]) same(r_text, w(w_text, v), v) },
  'short text, ASCII or not, valid or not'() {
    const utf8 = new TextDecoder('utf-8', { ignoreBOM: true })
    const texts = Array.from({ length: 40 }, (_, n) => U8.from({ length: n }, (_, i) => (i * 37 + n) % 128))
    for (const u8 of [...texts]) for (const bad of [[0xc3, 0xbc], [0xe6, 0xb0, 0xb4], [0xff], [0x80], [0xef, 0xbb, 0xbf]])
      for (let i = 0; i + bad.length <= u8.length; i++) { const z = u8.slice(); z.set(bad, i); texts.push(z) }
    for (const u8 of texts) {
      const atom = cat(w(w_head, 3, u8.length), u8), want = utf8.decode(u8)
      for (const fn of [r_text, r_any_std]) {
        assert.equal(read(fn, atom), want)
        const c = cbor_cursor(cat(0xff, atom, 0x61).subarray(1)) // and nothing around it
        assert.equal(fn(c), want)
        assert.equal(c.i, atom.length)
        if (u8.length) assert.equal(assert.throws(() => read(fn, atom.subarray(0, -1)), SyntaxError).i1, atom.length)
      }
    }
  },
  // on purpose, see AGENTS.md
  'text of 2 bytes or more is always decoded by the TextDecoder'() {
    const proto = TextDecoder.prototype, { decode } = proto
    const atoms = Array.from({ length: 64 }, (_, n) => w(w_text, 'a'.repeat(n + 2)))
    let calls = 0
    proto.decode = function (...args) { calls++; return decode.apply(this, args) }
    try { for (const atom of atoms) for (const fn of [r_text, r_any_std]) read(fn, atom) }
    finally { proto.decode = decode }
    assert.equal(calls, 2 * atoms.length)
  },
  'r_bool': () => { for (const v of [true, false]) same(r_bool, w(w_bool, v), v) },
  'r_float at every width': () => {
    for (const v of [1.5, -0, Infinity, NaN]) for (const f of [w_f16, w_f32, w_f64]) same(r_float, w(f, v), v)
    same(r_float, w(w_f64, 0.1), 0.1)
  },
  'floats and large integers after the input of a cursor was replaced'() {
    const atom = v => cat(w(w_f64, v), 0x1b, 0, 0x20, 0, 0, 0, 0, 0, v), c = cbor_cursor(U8.of())
    const check = (u8, v) => {
      c.u8 = u8; c.i = 0
      assert.equal(r_float(c), v)
      assert.equal(r_any_std(c), 2n ** 53n + BigInt(v))
      c.i = 0
      assert.equal(r_any_std(c), v)
    }
    const buf = cat(atom(1), atom(2), atom(3))
    for (const i of [1, 0, 2]) check(buf.subarray(i*18, i*18 + 18), i + 1) // another part of the same buffer
    check(atom(4), 4)
    c.u8 = buf.subarray(0, 5); c.i = 0
    assert.throws(() => r_float(c), SyntaxError)
  },
  'floats after the buffer of the input grew'() {
    const buffer = new ArrayBuffer(9, { maxByteLength: 18 }), c = cbor_cursor(new U8(buffer))
    c.u8.set(w(w_f64, 1.1))
    assert.equal(r_float(c), 1.1)
    assert.throws(() => r_float(c), SyntaxError)
    c.i = 9
    buffer.resize(18); c.u8.set(w(w_f64, 2.2), 9)
    assert.equal(r_float(c), 2.2)
  },
  'reading leaves nothing on the input, or on its buffer'() {
    const u8 = w(w_f64, 1.1), keys = Reflect.ownKeys(u8).join()
    read_from(r_float, u8); read_from(r_any_std, u8)
    assert.equal(Reflect.ownKeys(u8).join(), keys)
    assert.equal(Reflect.ownKeys(u8.buffer).length, 0)
  },
}

export const containers = {
  'r_array': () => assert.equal(read(c => r_array(c, r_int), w(w_array, [1, 2, 300], w_int)).join(), '1,2,300'),
  'r_map reads keys and values with kfn alone': () =>
    assert.equal([...read(c => r_map(c, r_int), w(w_map, [[1, 2], [3, 4]], w_int))].join(), '1,2,3,4'),
  'r_map gives vfn the key'() {
    const z = read(c => r_map(c, r_int, (c, k) => 1 === k ? r_text(c) : r_skip(c)),
      w(w_map, [[1, 'a'], [2, 'b']], w_int, w_text))
    assert.equal(z.get(1), 'a')
    assert.ok(z.has(2) && undefined === z.get(2))
  },
  'r_pairs keeps order and duplicate keys'() {
    const pairs = [[2, 'b'], [1, 'a'], [2, 'c']]
    const got = read(c => r_pairs(c, r_int, r_text), w(w_map, pairs, w_int, w_text))
    assert.equal(JSON.stringify(got), JSON.stringify(pairs))
  },
  'r_pairs: kfn alone, and vfn given the key'() {
    const atom = w(w_map, [[1, 2], [3, 4]], w_int)
    assert.equal(read(c => r_pairs(c, r_int), atom).join(), '1,2,3,4')
    assert.equal(read(c => r_pairs(c, r_int, (c, k) => k * r_int(c)), atom).join(), '1,2,3,12')
  },
  'array and map readers do not take each other'() {
    assert.throws(() => read(c => r_array(c, r_int), w(w_map, [[1, 2]], w_int)), TypeError)
    for (const fn of [r_map, r_pairs]) assert.throws(() => read(c => fn(c, r_int), w(w_array, [1, 2], w_int)), TypeError)
  },
  'headers return the count or tag number'() {
    const c = cbor_cursor(cat(w(w_tag, 24), 0x82, 0xa1))
    assert.equal(r_tag(c), 24)
    assert.equal(rh_arr(c, 2), 2)
    assert.equal(rh_map(c), 1)
  },
  'headers must match the number given'() {
    for (const [fn, atom] of [[rh_arr, 0x82], [rh_map, 0xa1], [r_tag, w(w_tag, 3)]])
      for (const n of [0, 4]) assert.throws(() => fn(cbor_cursor(cat(atom)), n), TypeError)
  },
}

const NESTED = [0x82, w(w_map, [['a', [1, 2]]], w_text, (c, v) => w_array(c, v, w_int)), w(w_tag, 1), w(w_f64, 1.1)]

export const any_item = {
  'r_skip moves past nested items'() {
    const c = cbor_cursor(cat(NESTED, 7))
    r_skip(c)
    assert.equal(r_int(c), 7)
  },
  'r_skip does not recurse'() { read(r_skip, new U8(1e5).fill(0x81), 0) },
  'r_raw has the bytes of the item'() {
    const c = cbor_cursor(cat(5, NESTED, 7))
    r_int(c)
    assert.equal(assert.hex(r_raw(c)), assert.hex(cat(NESTED)))
    assert.equal(r_peek(c), 0)
  },
}

// Items nested `n` levels deep, one of each kind that nests
const nested = n => Object.entries({ array: [0x81], indefinite: [0x9f], map_value: [0xa1, 0], map_key: [0xa1], tag: [0xc1] })
  .map(([kind, h]) => [kind, U8.from([...Array(n).fill(h).flat(), 0,
    ...Array(n).fill({ indefinite: [0xff], map_key: [0] }[kind] ?? []).flat()])])

// a reader that builds `res`, and else as r_std
const r_std = r_any_std
const one = res => r_std.with(res)

export const r_any_ = {
  // values are checked in decode_value.js and props/decode.js
  'in place of a reader, given a key or not'() {
    const z = read(c => r_map(c, r_std), w(w_map, [[1, 'a'], ['b', [2]]], encode.enc))
    assert.equal(z.get(1), 'a')
    assert.equal(z.get('b')[0], 2)
    // keys are not taken for a limit
    assert.equal(read(c => r_map(c, r_int, r_std), w(w_map, [[0, [[7]]]], w_int, encode.enc)).get(0)[0][0], 7)
  },
  'map keys of any kind are not taken for options'() {
    for (const k of [0, 'map', null, undefined, U8.of(1), [1], new Map([[1, 2]])]) {
      const z = read(c => r_map(c, r_std), encode(new Map([[k, new Map([[1, [2]]])]])))
      assert.equal([...z.values()][0].get(1)[0], 2)
    }
  },
  'with replaces what is built, at every level'() {
    const fn = one({ tag: z => `tag ${z.tag} ${z.body}` })
    const z = read(fn, encode_tagged(new Map([['a', [new Map([['b', [new Date(0)]]])]]])))
    assert.equal(z.get('a')[0].get('b')[0], 'tag 0 1970-01-01T00:00:00.000Z')
    assert.equal(read(fn, w(w_tag, 7), w(w_tag, 8), 0xf5), 'tag 7 tag 8 true')
  },
  'null and undefined results are used'() {
    for (const v of [null, undefined]) {
      const f = () => v, fn = one({ tag: f, text: f, bytes: f })
      for (const atom of [[w(w_tag, 7), 1], [0x5f, 0xff], [0x7f, 0x61, 0x61, 0xff]])
        assert.equal(read(fn, atom), v)
      assert.equal(read(one({ tag: f }), 0x82, w(w_tag, 7), 1, 2).join(), ',2')
    }
  },
  'simple values are always a Simple'() {
    const res = { simple: () => 'replaced' }
    const scanned = c => { const [e] = scan(one(res), c.u8); c.i = e.i1; return e.v }
    for (const fn of [r_std, one(res), one(res).step, scanned])
      for (const [n, ...b] of [[0, 0xe0], [19, 0xf3], [32, 0xf8, 32], [255, 0xf8, 255]])
        assert.expect(read(fn, b), new Simple(n))
  },
  'results not replaced are the defaults'() {
    const z = read(one({ text: z => z.length }), w(w_tag, 7), 0xa1, w(w_text, 'a'), 0xe0)
    assert.expect(z, new Tag(7, new Map([['a', new Simple(0)]])))
    for (const fn of [one(), one({}), r_std])
      assert.equal(JSON.stringify(read(fn, 0x7f, w(w_text, 'a'), 0xff)), '"a"')
  },
  'arrays are always an array, and maps a CBORMap without a map function'() {
    const other = { array: () => assert.fail('called') }
    for (const fn of [r_std, one(other), one({ map: null }), one({ map: undefined }), rdr_with({ tag: z => z, ...other })])
      for (const [k, v] of [[1, 1], [w(w_text, 'a'), 'a']]) {
        const got = read(fn, 0x82, 1, 0xa1, k, 2)
        assert.expect(got, [1, new Map([[v, 2]])])
        assert.ok(got[1] instanceof CBORMap)
      }
  },
  'map is given the pairs of each map, in order, also repeated, and gives what is used'() {
    const calls = [], fn = one({ map: z => { calls.push(z); return calls.length } })
    assert.expect(read(fn, 0x83, 0xa0, 0xa3, 2, 0xa1, 5, 6, 1, 2, 1, 3, 0xbf, 0xff), [1, 3, 4])
    assert.expect(calls, [[], [[5, 6]], [[2, 2], [1, 2], [1, 3]], []])
    for (const v of [null, undefined, false]) assert.expect(read(one({ map: () => v }), 0x81, 0xa0), [v])
    for (const [map, v] of [[as_obj, { 1: 2 }], [z => z, [[1, 2]]], [as_map, new Map([[1, 2]])]]) assert.expect(read(one({ map }), 0xa1, 1, 2), v)
  },
  'a map that is itself the content of a tag is a CBORMap, for every loop, but none other'() {
    const res = { map: z => z.length }, is_map = v => v instanceof CBORMap
    const scanned = c => { const e = [...scan(one(res), c.u8)].at(-1); c.i = e.i1; return e.v }
    const by_hand = c => { // as a loop with r_next
      const stack = []
      for (;;) {
        let v = r_next(c, { tag: z => z, ...res })
        while ('function' !== typeof v) { if (!stack.length) return v; v = stack.pop()(v) }
        stack.push(v)
      }
    }
    for (const fn of [one(res), scanned, by_hand]) {
      for (const h of ['c6a10102', 'c6bf0102ff', 'd80aa10102', 'd90103b90001' + '0102', 'db0000000000000006a10102']) {
        const v = read_from(fn, from_hex(h))
        assert.ok(is_map(v.body) && 1 === v.body.size, h)
      }
      assert.ok(is_map(read_from(fn, from_hex('c6c7a0')).body.body))
      assert.expect(read_from(fn, from_hex('c681a10102')).body, [1])
      assert.expect(read_from(fn, from_hex('c6a101a10203')).body, new Map([[1, 1]]))
      assert.expect(read_from(fn, from_hex('c6a1a1020301')).body, new Map([[1, 1]]))
      assert.expect(read_from(fn, from_hex('83c601a1' + '0102' + 'c680')).slice(1), [1, new Tag(6, [])])
      assert.expect(read_from(fn, from_hex('82c6a0a0'))[1], 0)
    }
  },
  'that is by where the cursor is, so not after it was moved back'() {
    const r = one({ map: () => 'map' })
    for (const h of ['a0', 'c6a0', 'c680a0', '80a0']) {
      const u8 = from_hex(h), i = u8.length - 1, c = cbor_cursor(u8)
      while (c.i < u8.length) r(c)
      c.i = i
      assert.equal(r(c), 'map', h)
    }
    // given other bytes, after a tag around anything
    for (const h of ['c100', 'c12a', 'c1fb0000000000000000', 'c16161', 'c14101', 'c1f6', 'c1e5', 'c180', 'c1a0', 'c1c100', 'd8407f6161ff', 'c1a10102']) for (const next of ['a0', '00a0', '0000a0', '6161a0', '000000a0'])
      for (const read of [r, r_any_std.with({ map: () => 'map', tag: () => 0 })]) {
        const c = cbor_cursor(from_hex(h))
        read(c)
        c.u8 = from_hex(next); c.i = 0
        let v
        while (c.i < c.u8.length) v = read(c)
        assert.equal(v, 'map', `${h} ${next}`)
      }
    const c = cbor_cursor(from_hex('c6a0')) // the header by another reader: nothing says that it is in a tag
    r_tag(c)
    assert.equal(r(c), 'map')
  },
  'and stays so when the content of a tag was truncated, and is read again with more bytes'() {
    const r = one({ map: () => 'map' })
    for (const [h, more] of [['d90103bf', '616101ff'], ['d90103a1', '616101'], ['c6b9', '0001616101']]) {
      const c = cbor_cursor(from_hex(h)), fn = r.step(c), { i } = c
      assert.throws(() => r(c), SyntaxError)
      c.u8 = from_hex(h + more); c.i = i
      assert.expect(fn(r(c)).body, new Map([['a', 1]]))
    }
  },
  'open is given each array as it starts, where its header ends, the major type, and the argument'() {
    const got = [], zs = []
    const open = (z, i1, m, n) => { zs.push(z); assert.equal(z.length, 0); got.push(`${m}:${typeof n} ${n}@${i1}`) }
    const v = read(one({ open }), 0x82, w(w_tag, 24), 5, 0xa1, 1, 2)
    assert.equal(got.join(), '4:number 2@1,6:number 24@3,5:number 1@5')
    assert.ok(zs[0] === v)
    assert.expect(zs[1], [v[0].body])
    assert.expect(zs[2], [...v[1]]) // the pairs of the map
    got.length = 0
    read(one({ open }), 0x9f, 0xbf, 0xff, 0x5f, 0xff, 0x7f, 0xff, 0x80, 0xa0, 0xdb, 0xff, 0, 0, 0, 0, 0, 0, 0, 1, 0xff)
    assert.equal(got.join(), '4:undefined undefined@1,5:undefined undefined@2,2:undefined undefined@4,3:undefined undefined@6,4:number 0@8,5:number 0@9,6:bigint 18374686479671623680@18')
  },
  'with keeps what it is not given, and changes nothing it is made from'() {
    const a = r_any_std.with({ tag: z => z.body }), b = a.with({ text: z => z.length })
    const u8 = cat(w(w_tag, 7), 0x7f, w(w_text, 'a'), w(w_text, 'b'), 0xff)
    assert.equal(read(b, u8), 2)
    assert.equal(read(a, u8), 'ab')
    assert.expect(read(r_std, u8), new Tag(7, 'ab'))
    assert.equal(read(rdr_with({ tag: z => z.tag }), w(w_tag, 7), 1), 7)
  },
  'every reader makes a Tag, and passes tag_error on as it is'() {
    for (const tag_error of [undefined, null, () => assert.fail('called')]) {
      const calls = [], res = { tag: (...args) => { calls.push(args); return 0 }, tag_error }
      for (const fn of [r_std.with(res), rdr_with(res)]) assert.equal(read(fn, w(w_tag, 7), 1), 0)
      for (const [z, ...rest] of calls) {
        assert.expect(z, new Tag(7, 1))
        assert.ok(2 === rest.length && rest[0] === tag_error && rest[1] === false)
      }
      assert.equal(calls.length, 2)
    }
    // which those that convert nothing don't call
    assert.expect(read(r_std.with({ tag_error: () => assert.fail('called') }), w(w_tag, 1), w(w_text, 'a')), new Tag(1, 'a'))
    assert.ok(!('error' in new Tag(1, 2)))
  },
  'tag is given whether its content is directly a tag, whatever that was converted to'() {
    // calls as the tag number, and + for nested
    for (const [h, want] of [
      ['c105', '1-'], ['c1c205', '2-,1+'], ['c1c2c305', '3-,2+,1+'], ['c181c205', '2-,1-'], ['c19fc205ff', '2-,1-'],
      ['c1a1c205c305', '2-,3-,1-'], ['c1bfc205c305ff', '2-,3-,1-'], ['82c105c205', '1-,2-'], ['82c1c20581c3c405', '2-,1+,4-,3+'],
      ['82c10500', '1-'], ['82c105c200', '1-,2-'], ['82c105c280', '1-,2-'], ['82c105c2a0', '1-,2-'], ['82c105c29fff', '1-,2-'], ['82c105c2bfff', '1-,2-'],
      ['82c105c25f4101ff', '1-,2-'], ['82c105c27fff', '1-,2-'], ['82c105c2f93c00', '1-,2-'], ['82c105c24101', '1-,2-'], ['82c105c26161', '1-,2-'],
      ['82c105c2f6', '1-,2-'], ['82c105c2e0', '1-,2-'], ['82c105c21bffffffffffffffff', '1-,2-'], ['a1c105c2c305', '1-,3-,2+'],
      ['a2c1c20500c3a000', '2-,1+,3-'], ['c182c205a0', '2-,1-'], ['c18200c205', '2-,1-'], ['c1a1c20500', '2-,1-'], ['c181c2c305', '3-,2+,1-'],
      ['d820d9010281d84040', '64-,258-,32+'], ['c1d8405f4101ff', '64-,1+'],
    ]) for (const result of [z => z, () => 0, () => undefined, () => [], () => new Tag(1, 1)]) {
      const calls = [], res = { tag: (z, _, nested) => { calls.push(`${z.tag}${nested ? '+' : '-'}`); assert.equal(typeof nested, 'boolean'); return result(z) } }
      const u8 = from_hex(h), check = how => assert.equal(calls.splice(0).join(), want, `${how} ${h}`)
      read_from(r_std.with(res), u8); check('reader')
      ;[...scan(r_std.with(res), u8)]; check('scan')
      const { step } = r_std.with(res), c = cbor_cursor(u8), stack = []
      for (;;) {
        let v = step(c)
        while ('function' !== typeof v && stack.length) v = stack.pop()(v)
        if ('function' !== typeof v) break
        stack.push(v)
      }
      check('step')
    }
  },
  'and so when its content is read by another reader'() {
    const calls = [], r = r_std.with({ tag: (z, _, nested) => { calls.push(`${z.tag}${nested ? '+' : '-'}`); return z.body } })
    const own = c => { r_tag(c); return r_int(c) }, loop = c => { const f = r.step(c); return f(r(c)) }
    for (const [h, fn, want] of [
      ['c105', r_int, '1-'], ['c16161', r_text, '1-'], ['c14101', r_bytes, '1-'], ['c1a10102', c => r_map(c, r_int), '1-'], ['c105', r_raw, '1-'], ['c105', r_skip, '1-'],
      ['c181c205', c => r_array(c, r), '2-,1-'], ['c1a1c205c305', c => r_map(c, r), '2-,3-,1-'], ['c182c2050a', c => { rh_arr(c, 2); return [r(c), r_int(c)] }, '2-,1-'],
      ['c181c205', c => { rh_arr(c, 1); return r(c) }, '2-,1-'], ['c181c2c305', c => r_array(c, r), '3-,2+,1-'],
      ['c1c205', own, '1+'], ['c1c205', r_raw, '1+'], ['c1c205', r_skip, '1+'], ['c1c205', r, '2-,1+'], ['c1c205', loop, '2-,1+'], ['c1c2c305', loop, '3-,2+,1+'],
      ['c1c281c305', c => { r_tag(c); return r_array(c, r) }, '3-,1+'], ['d9d9f7d82005', own, '55799+'],
    ]) {
      const u8 = from_hex(h), c = cbor_cursor(u8)
      for (let i = 0; i < 2; i++) { // again with the same cursor
        c.i = 0
        r.step(c)(fn(c))
        r_end(c)
        assert.equal(calls.splice(0).join(), want, h)
      }
      for (let n = 0; n < u8.length; n++) { // and after an error
        Object.assign(c, { i: 0, u8: u8.subarray(0, n) })
        assert.throws(() => r.step(c)(fn(c)), undefined, h)
        calls.length = 0
        Object.assign(c, { i: 0, u8 })
        r.step(c)(fn(c))
        assert.equal(calls.splice(0).join(), want, h)
      }
    }
    // each level of the items of an array or map, by another reader or not
    const c = cbor_cursor(from_hex('84c105c2c30681c40707')), f = r.step(c)
    f(r.step(c)(r_int(c))); f(r.step(c)(r(c))); f(r_array(c, r)); f(r_int(c))
    assert.equal(calls.join(), '1-,3-,2+,4-')
  },
  'open is never taken from the global object'() {
    const own = Object.getOwnPropertyDescriptor(globalThis, 'open')
    Object.defineProperty(globalThis, 'open', { value: () => assert.fail('called'), configurable: true, writable: true })
    try { read(r_std, NESTED) }
    finally { own ? Object.defineProperty(globalThis, 'open', own) : delete globalThis.open }
  },
  'step and r_next read one step, building what res says'() {
    const res = { tag: z => new Set([z.body]) }
    for (const [step, want] of [[r_any_std.step, Tag], [rdr_with(res).step, Set], [c => r_next(c, res), Set]]) {
      const c = cbor_cursor(U8.of(0xc7, 5, 0x81, 5, 0x80, 0xa0)), fn = step(c)
      assert.equal(c.i, 1)
      const v = fn(step(c))
      assert.ok(v instanceof want && 5 === (v.body ?? [...v][0]))
      assert.expect(step(c)(step(c)), [5])
      assert.expect(step(c), []) // empty: complete at once
      assert.expect(step(c), new Map())
      r_end(c)
    }
  },
  'moves past exactly one item'() {
    const c = cbor_cursor(cat(NESTED, 7))
    r_std(c)
    assert.equal(r_int(c), 7)
  },
  'nesting does not use the call stack': slow(() => {
    for (const [, u8] of nested(1e5)) read(r_std, u8)
  }),
  'breaks elsewhere throw SyntaxError'() {
    for (const b of [[0xff], [0x81, 0xff], [0xc1, 0xff], [0xbf, 1, 0xff]])
      assert.throws(() => read(r_std, U8.from(b)), SyntaxError, b.join())
  },
}

// Events as text: kind, bytes from-to, and value
const events = (u8, i) => [...scan(r_any_std, u8, i)].map(e => `${e.maj} ${e.i0}-${e.i1} ${JSON.stringify(e.v ?? null, (k, v) => v instanceof Map ? { map: [...v] } : v)}`).join('; ')

export const scan_ = {
  'yields containers as they start, and items as they complete': () =>
    assert.equal(events(cat(NESTED)), [
      'array0 0-1 null', 'map0 1-2 null', 'text 2-4 "a"', 'array0 4-5 null', 'uint 5-6 1', 'uint 6-7 2',
      'array 4-7 [1,2]', 'map 1-7 {"map":[["a",[1,2]]]}', 'tag0 7-8 null', 'float 8-17 1.1',
      'tag 7-17 {"tag":1,"body":1.1}', 'array 0-17 [{"map":[["a",[1,2]]]},{"tag":1,"body":1.1}]'].join('; ')),
  'empty containers start and complete'() {
    for (const [b, want] of [
      [[0x80], 'array0 0-1 null; array 0-1 []'], [[0xa0], 'map0 0-1 null; map 0-1 {"map":[]}'],
      [[0x9f, 0xff], 'array0 0-1 null; array 0-2 []'], [[0xbf, 0xff], 'map0 0-1 null; map 0-2 {"map":[]}'],
    ]) assert.equal(events(U8.from(b)), want)
  },
  'the start of a container has the array that becomes its value'() {
    const es = [...scan(r_any_std, cat(0x82, 1, 2))]
    assert.equal(es[0].z, es.at(-1).v)
    const ts = [...scan(r_any_std, cat(w(w_tag, 24), 0))]
    assert.expect(ts[0].z, [ts.at(-1).v.body])
  },
  'the start has the argument of the header, as n: a tag number or a count'() {
    const start = (...b) => { const e = scan(r_any_std, U8.from(b)).next().value; return `${e.maj} ${'n' in e} ${e.n}` }
    assert.equal([[0xc1, 0], [0xd8, 24, 0], [0x82, 1, 2], [0xa1, 1, 2], [0x80], [0x9f, 0xff], [0xbf, 0xff], [0x5f, 0xff], [0x7f, 0xff]].map(b => start(...b)).join(),
      'tag0 true 1,tag0 true 24,array0 true 2,map0 true 1,array0 true 0,array0 true undefined,map0 true undefined,bytes0 true undefined,text0 true undefined')
    assert.ok(!('n' in [...scan(r_any_std, U8.of(0xc1, 0))].at(-1)))
  },
  'kinds'() {
    const u8s = [[0], [0x20], [0x40], [0x60], [0x80], [0xa0], [0xc1, 0], [0xe0], [0xf3], [0xf8, 32],
      [0xf4], [0xf5], [0xf6], [0xf7], [0xf9, 0, 0], [0xfa, 0, 0, 0, 0], [0xfb, 0, 0, 0, 0, 0, 0, 0, 0]].map(b => U8.from(b))
    assert.equal(u8s.map(u8 => [...scan(r_any_std, u8)].at(-1).maj).join(),
      'uint,nint,bytes,text,array,map,tag,simple,simple,simple,literal,literal,literal,literal,float,float,float')
  },
  'the reader chooses what is built, from the same z, but not open'() {
    let opened = 0
    const r_scan = one({ tag: z => z.body, text: z => z.length, open: () => opened++ })
    const es = [...scan(r_scan, cat(0xa1, 1, w(w_tag, 7), 0x7f, w(w_text, 'a'), w(w_text, 'b'), 0xff))]
    assert.equal(es.map(e => e.maj).join(), 'map0,uint,tag0,text0,text,text,text,tag,map')
    assert.equal(es.at(-3).v, 2)
    assert.equal(es.at(-2).v, 2)
    assert.equal(es.at(-1).v.get(1), 2)
    assert.equal(JSON.stringify([es[0].z, es[2].z, es[3].z]), '[[[1,2]],[2],["a","b"]]')
    assert.equal(opened, 0)
  },
  'z has only complete pairs while a map is read'() {
    const seen = [], it = scan(r_any_std, cat(0xa2, 1, 2, 3, 4)), { z } = it.next().value
    for (const e of it) seen.push(`${e.maj} ${JSON.stringify(z)}`)
    assert.equal(seen.join('; '), 'uint []; uint []; uint [[1,2]]; uint [[1,2]]; map [[1,2],[3,4]]')
  },
  'z has all pairs of a map with duplicate keys, as its dups'() {
    const es = [...scan(r_any_std, U8.of(0xa2, 1, 2, 1, 3))]
    assert.expect(es[0].z, [[1, 2], [1, 3]])
    assert.expect(es.at(-1).v, new Map([[1, 3]]))
    assert.expect(es.at(-1).v.dups, es[0].z)
  },
  'with a reader made from others'() {
    const r_mine = r_any_std.with({ tag: z => z.body }).with({ bytes: z => z.length })
    const { v } = [...scan(r_mine, U8.of(0xa1, 0x7f, 0x61, 0x61, 0x61, 0x62, 0xff, 0xc7, 0x5f, 0x41, 1, 0xff))].at(-1)
    assert.expect(v, new Map([['ab', 1]]))
  },
  'the reader is required'() {
    for (const r_scan of [undefined, null, {}]) assert.throws(() => scan(r_scan, U8.of(1)).next(), TypeError)
  },
  'scans do not share state'() {
    const u8 = cat(NESTED), a = scan(r_any_std, u8), b = scan(r_any_std, u8), got = [[], []]
    for (let x, y; x = a.next(), y = b.next(), !x.done;) { got[0].push(x.value); got[1].push(y.value) }
    for (const es of got) assert.equal(JSON.stringify(es), JSON.stringify([...scan(r_any_std, u8)]))
  },
  'starts at an index, and ignores what follows the item': () =>
    assert.equal(events(U8.of(9, 0x81, 1, 0xff), 1), 'array0 1-2 null; uint 2-3 1; array 1-3 [1]'),
  'errors come after the events before them'() {
    const it = scan(r_any_std, U8.of(0x82, 1))
    assert.equal([it.next(), it.next()].map(e => e.value.maj).join(), 'array0,uint')
    assert.throws(() => it.next(), SyntaxError)
    for (const b of [[], [0xff], [0x5f, 1], [0xbf, 1, 0xff], [0xfc]])
      assert.throws(() => [...scan(r_any_std, U8.from(b))], SyntaxError, b.join())
  },
  'nesting does not use the call stack': slow(() => {
    for (const [, u8] of nested(1e5)) for (const e of scan(r_any_std, u8)) e.maj
  }),
}

// What `fn` throws
const thrown = fn => { try { fn() } catch (err) { return err } }

export const errors = {
  'have where the item that failed starts, and where reading stopped'() {
    for (const fn of [u8 => r_std(cbor_cursor(u8)), u8 => [...scan(r_any_std, u8)]])
      for (const [b, i0, i1] of [[[], 0, 1], [[0x82, 1], 2, 3], [[0x81, 0x19, 1], 1, 4], [[0xa1, 1, 0x63, 0x61], 2, 6], [[0x81, 0xff], 1, 2]]) {
        const err = thrown(() => fn(U8.from(b)))
        assert.ok(err instanceof SyntaxError, b.join())
        assert.equal(`${err.i0},${err.i1}`, `${i0},${i1}`, b.join())
      }
  },
  'have the same from every reader of one item'() {
    for (const [name, atom] of Object.entries(SAMPLES)) {
      const u8 = cat(0, atom)
      for (const fn of [READERS[name] ?? r_std, r_std, r_skip, r_raw]) for (let n = 1; n < u8.length; n++) {
        const c = cbor_cursor(u8.subarray(0, n), 1), err = thrown(() => fn(c))
        if (!err) continue // only a header is read
        assert.ok(err instanceof SyntaxError, `${name} ${n}`)
        assert.equal(err.i1, c.i, `${name} ${n}`)
        assert.equal(err.i0, fn === READERS[name] || !/^r[h_]_?(arr|map|tag)/.test(name) ? 1 : n, `${name} ${n}`)
      }
    }
  },
  'have the start of their own item, whatever the cursor read before'() {
    // each after a string and an int, so that a start left from those would show
    for (const [name, atom] of Object.entries(SAMPLES)) {
      const u8 = cat(w(w_text, 'ab'), 7, atom), fn = READERS[name] ?? r_std
      for (let n = 4; n < u8.length; n++) {
        const c = cbor_cursor(u8.subarray(0, n))
        r_text(c); r_int(c)
        assert.equal(thrown(() => fn(c)).i0, 4, `${name} ${n}`)
      }
    }
  },
  'cbor_explain adds why, also for indefinite lengths where a definite one is needed'() {
    for (const [fn, b] of [[c => r_array(c, r_int), 0x9f], [c => r_map(c, r_int), 0xbf], [r_skip, 0x9f],
      [r_bytes, 0x5f], [r_text, 0x7f], [r_skip, 0x5f]]) {
      const u8 = U8.of(b, 0xff)
      assert.equal(cbor_explain(thrown(() => fn(cbor_cursor(u8))), u8).why,
        'indefinite length, where only a definite one is supported')
    }
  },
  'cbor_explain adds why, and returns the same error'() {
    for (const [b, why] of [
      [[], 'truncated: at least 1 more byte needed'],
      [[0x81, 0x1a, 1], 'truncated: at least 3 more bytes needed'],
      [[0x43, 1], 'truncated: at least 2 more bytes needed'],
      [[0xfb, 1], 'truncated: at least 7 more bytes needed'],
      [[0x81, 0xff], 'break where an item should start'],
      [[0x7f], 'truncated: at least 1 more byte needed'],
      [[0x5f, 0x61, 0x61], 'chunk that is not a definite-length string of the same kind'],
      [[0xf8, 31], 'simple value below 32 in two bytes'],
      ...[0x1f, 0x3f, 0xdf].map(h => [[h, 0], 'indefinite length on a kind that has none']),
      ...[0x1c, 0x5d, 0x9e, 0xfc].map(h => [[h], `reserved additional information ${h & 31}`]),
    ]) {
      const u8 = U8.from(b), err = thrown(() => r_std(cbor_cursor(u8)))
      assert.equal(cbor_explain(err, u8), err)
      assert.equal(err.why, why, b.join())
    }
  },
  'the err of a cursor is called in place of throwing'() {
    const got = [], err = c => { got.push(`${c.i0},${c.i}`); return 'mine' }
    const head = b => r_head(cbor_cursor(U8.from(b), 0, err)).join()
    for (const [b, want, at] of [
      [[], '0,mine', '0,1'], [[0x1c], '0,mine', '0,1'], [[0xff], '7,mine', '0,1'], [[0x9f], '4,mine', '0,1'],
      [[0x19, 1], '0,mine', '0,3'], [[0xf8, 31], '7,mine', '0,2'],
    ]) {
      assert.equal(head(b), want, b.join())
      assert.equal(got.pop(), at, b.join())
    }
    assert.equal(head([0x18, 24]), '0,24')
    assert.equal(got.length, 0)
    // one that throws is passed on, by every reader
    const mine = new Error('mine'), fail = () => { throw mine }
    for (const fn of [r_int, r_text, r_float, r_bool, r_skip, r_std])
      assert.equal(thrown(() => fn(cbor_cursor(U8.of(), 0, fail))), mine)
  },
  'cbor_explain leaves other errors unchanged'() {
    for (const err of [new Error('x'), new TypeError, 'text', null, undefined, thrown(() => r_int(cbor_cursor(U8.of(0x60))))])
      assert.ok(cbor_explain(err, U8.of()) === err && undefined === err?.why)
  },
  'errors from the functions of res are thrown as they are'() {
    for (const mine of [new Error('mine'), new SyntaxError('mine'), 'mine', null]) {
      const f = () => { throw mine }
      for (const [res, ...atoms] of [
        [{ open: f }, 0x80, 0xa0, [w(w_tag, 7), 1], [0x82, 1, 2], [0x5f, 0xff]],
        [{ tag: f, text: f, bytes: f }, [w(w_tag, 7), 1], [0x82, w(w_tag, 7), 1, 2], [0x5f, 0xff], [0x7f, 0xff]],
      ]) for (const atom of atoms) assert.ok(thrown(() => one(res)(cbor_cursor(cat(atom)))) === mine)
      assert.equal(mine?.i0, undefined)
    }
  },
}

const READERS = { r_int, r_bytes, r_text, r_bool, r_float, rh_arr, rh_map, r_tag }
const SAMPLES = {
  r_int: w(w_int, 1000), r_bytes: w(w_bytes, U8.of(1)), r_text: w(w_text, 'a'), r_bool: w(w_bool, true),
  r_float: w(w_f32, 1), rh_arr: 0x82, rh_map: 0xa1, r_tag: w(w_tag, 1), null: 0xf6,
}

export const rejects = {
  ...Object.fromEntries(Object.entries(READERS).map(([name, fn]) =>
    [`${name} throws TypeError for other kinds`, () => {
      for (const [k, atom] of Object.entries(SAMPLES))
        if (k !== name) assert.throws(() => fn(cbor_cursor(cat(atom))), TypeError, `${name} accepts ${k}`)
    }])),
  'every truncation throws SyntaxError'() {
    for (const [name, atom] of [...Object.entries(SAMPLES), ['r_skip', NESTED], ['r_std', NESTED]]) {
      const u8 = cat(atom), fn = { r_std, ...READERS }[name] ?? r_skip
      for (let n = 0; n < u8.length; n++) assert.throws(() => fn(cbor_cursor(u8.slice(0, n))), SyntaxError, `${name} ${n}`)
    }
  },
  'two-byte simple values below 32 throw SyntaxError'() {
    assert.throws(() => read(r_skip, 0xf8, 31), SyntaxError)
    read(r_skip, 0xf8, 32)
  },
  'after truncated input, the cursor is past the end by the bytes needed at least'() {
    for (const [name, atom] of Object.entries(SAMPLES)) {
      const u8 = cat(atom), fn = READERS[name] ?? r_std
      let n = 0, c
      for (;;) {
        c = cbor_cursor(u8.subarray(0, n))
        try { fn(c); break } catch { assert.ok(c.i > n, `${name} ${n}`); n = c.i }
      }
      assert.equal(n, u8.length, name)
    }
  },
  'a view does not read past its end': () =>
    assert.throws(() => r_float(cbor_cursor(w(w_f64, 1).subarray(0, 5))), SyntaxError),
  'indefinite lengths and reserved info throw SyntaxError'() {
    for (const b of [0x1c, 0x5d, 0x9e, h_ind_array, h_brk])
      for (const fn of [r_head, r_skip]) assert.throws(() => fn(cbor_cursor(U8.of(b, 1, h_brk))), SyntaxError)
  },
  'r_end throws RangeError on leftover bytes': () => assert.throws(() => read(r_int, 1, 2), RangeError),
}
