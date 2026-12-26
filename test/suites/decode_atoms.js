// decoder_atoms.js: reading data of a known shape, from what the encoding atoms write.
import * as assert from '../assert.js'
import {
  u8_flat, U8, h_arr2, h_map1, int, bstr, tstr, bool, tag, array, map, f16, f32, f64,
  mval, v_null, h_ind_array, h_brk,
} from '../../src/encoder_core.js'
import {
  cbor_cursor, r_end, r_peek, r_head, rh_arr, rh_map, r_tag, r_int, r_bstr, r_tstr, r_bool, r_float,
  r_array, r_map, r_pairs, r_skip, r_raw,
} from '../../src/decoder_atoms.js'

// Read one item, which must be all of the input
const read = (fn, ...atoms) => read_from(fn, u8_flat(...atoms))
const read_from = (fn, u8) => {
  const c = cbor_cursor(u8), v = fn(c)
  r_end(c)
  return v
}
const same = (fn, atom, v) => assert.equal(read(fn, atom), v)

const INTS = [0, 23, 24, 255, 256, 65535, 65536, 2**32-1, 2**32, Number.MAX_SAFE_INTEGER]

export const items = {
  'r_int at every width'() {
    for (const v of INTS) { same(r_int, int(v), v); same(r_int, int(-v), v ? -v : 0) }
    same(r_int, int(Number.MIN_SAFE_INTEGER), Number.MIN_SAFE_INTEGER)
  },
  'r_int beyond the safe integers throws TypeError'() {
    for (const m of [0, 0x20]) assert.throws(() => read(r_int, mval(m, 2**53)), TypeError)
  },
  'r_bstr and r_raw are views of the input, not copies'() {
    const u8 = u8_flat(bstr(U8.of(1, 2)))
    for (const [fn, want] of [[r_bstr, '0102'], [r_raw, '420102']]) {
      const v = read_from(fn, u8)
      assert.bytes(v, want)
      assert.equal(v.buffer, u8.buffer)
    }
  },
  'r_tstr': () => { for (const v of ['', 'IETF', '水', '\ufeffa', 'x'.repeat(300)]) same(r_tstr, tstr(v), v) },
  'r_bool': () => { for (const v of [true, false]) same(r_bool, bool(v), v) },
  'r_float at every width': () => {
    for (const v of [1.5, -0, Infinity, NaN]) for (const f of [f16, f32, f64]) same(r_float, f(v), v)
    same(r_float, f64(0.1), 0.1)
  },
}

export const containers = {
  'r_array': () => assert.equal(read(c => r_array(c, r_int), array([1, 2, 300], int)).join(), '1,2,300'),
  'r_map reads keys and values with kfn alone': () =>
    assert.equal([...read(c => r_map(c, r_int), map([[1, 2], [3, 4]], int))].join(), '1,2,3,4'),
  'r_map gives vfn the key'() {
    const z = read(c => r_map(c, r_int, (c, k) => 1 === k ? r_tstr(c) : r_skip(c)),
      map([[1, 'a'], [2, 'b']], int, tstr))
    assert.equal(z.get(1), 'a')
    assert.ok(z.has(2) && undefined === z.get(2))
  },
  'r_pairs keeps order and duplicate keys'() {
    const pairs = [[2, 'b'], [1, 'a'], [2, 'c']]
    const got = read(c => r_pairs(c, r_int, r_tstr), map(pairs, int, tstr))
    assert.equal(JSON.stringify(got), JSON.stringify(pairs))
  },
  'r_pairs: kfn alone, and vfn given the key'() {
    const atom = map([[1, 2], [3, 4]], int)
    assert.equal(read(c => r_pairs(c, r_int), atom).join(), '1,2,3,4')
    assert.equal(read(c => r_pairs(c, r_int, (c, k) => k * r_int(c)), atom).join(), '1,2,3,12')
  },
  'array and map readers do not take each other'() {
    assert.throws(() => read(c => r_array(c, r_int), map([[1, 2]], int)), TypeError)
    for (const fn of [r_map, r_pairs]) assert.throws(() => read(c => fn(c, r_int), array([1, 2], int)), TypeError)
  },
  'headers return the count or tag number'() {
    const c = cbor_cursor(u8_flat(tag(24), h_arr2, h_map1))
    assert.equal(r_tag(c), 24)
    assert.equal(rh_arr(c, 2), 2)
    assert.equal(rh_map(c), 1)
  },
  'headers must match the number given'() {
    for (const [fn, atom] of [[rh_arr, h_arr2], [rh_map, h_map1], [r_tag, tag(3)]])
      for (const n of [0, 4]) assert.throws(() => fn(cbor_cursor(u8_flat(atom)), n), TypeError)
  },
}

const NESTED = [h_arr2, map([['a', [1, 2]]], tstr, v => array(v, int)), tag(1), f64(1.1)]

export const any_item = {
  'r_skip moves past nested items'() {
    const c = cbor_cursor(u8_flat(NESTED, 7))
    r_skip(c)
    assert.equal(r_int(c), 7)
  },
  'r_skip does not recurse'() { read(r_skip, new U8(1e5).fill(0x81), 0) },
  'r_raw has the bytes of the item'() {
    const c = cbor_cursor(u8_flat(5, NESTED, 7))
    r_int(c)
    assert.equal(assert.hex(r_raw(c)), assert.hex(u8_flat(NESTED)))
    assert.equal(r_peek(c), 0)
  },
}

const READERS = { r_int, r_bstr, r_tstr, r_bool, r_float, rh_arr, rh_map, r_tag }
const SAMPLES = {
  r_int: int(1000), r_bstr: bstr(U8.of(1)), r_tstr: tstr('a'), r_bool: bool(true),
  r_float: f32(1), rh_arr: h_arr2, rh_map: h_map1, r_tag: tag(1), null: v_null,
}

export const rejects = {
  ...Object.fromEntries(Object.entries(READERS).map(([name, fn]) =>
    [`${name} throws TypeError for other kinds`, () => {
      for (const [k, atom] of Object.entries(SAMPLES))
        if (k !== name) assert.throws(() => fn(cbor_cursor(u8_flat(atom))), TypeError, `${name} accepts ${k}`)
    }])),
  'every truncation throws SyntaxError'() {
    for (const [name, atom] of [...Object.entries(SAMPLES), ['r_skip', NESTED]]) {
      const u8 = u8_flat(atom), fn = READERS[name] ?? r_skip
      for (let n = 0; n < u8.length; n++) assert.throws(() => fn(cbor_cursor(u8.slice(0, n))), SyntaxError, `${name} ${n}`)
    }
  },
  'two-byte simple values below 32 throw SyntaxError'() {
    assert.throws(() => read(r_skip, 0xf8, 31), SyntaxError)
    read(r_skip, 0xf8, 32)
  },
  'a view does not read past its end': () =>
    assert.throws(() => r_float(cbor_cursor(u8_flat(f64(1)).subarray(0, 5))), SyntaxError),
  'indefinite lengths and reserved info throw SyntaxError'() {
    for (const b of [0x1c, 0x5d, 0x9e, h_ind_array, h_brk])
      for (const fn of [r_head, r_skip]) assert.throws(() => fn(cbor_cursor(U8.of(b, 1, h_brk))), SyntaxError)
  },
  'r_end throws RangeError on leftover bytes': () => assert.throws(() => read(r_int, 1, 2), RangeError),
}
