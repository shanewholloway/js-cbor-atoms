// Strings of indefinite length: chunks between 5f or 7f and a break (RFC 8949 §3.2.3).
import * as assert from '../assert.js'
import { expect } from '../assert.js'
import { from_hex } from '../cbor.js'
import {
  decode, decode_with, iter_decode, cbor_cursor, cbor_explain, scan, r_one, r_next, res_basic,
  r_any, r_any_obj, r_any_basic, res_full, as_obj, as_text, as_bytes, as_blob, r_int, r_bytes, r_text, r_ind_bytes, r_ind_text, r_skip, r_raw, r_map, r_array,
} from '../../src/decoder.js'

const U8 = (...bytes) => Uint8Array.from(bytes)
const thrown = fn => { try { fn() } catch (err) { return err } }
const read = (fn, h) => decode_with(fn, from_hex(h))
// the chunks, joined
const j_bytes = c => as_bytes([...r_ind_bytes(c)]), j_text = c => as_text([...r_ind_text(c)])

// hex -> value, the same from r_any and the reader of that kind
const BYTES = {
  '5f42010243030405ff': U8(1, 2, 3, 4, 5),
  '5fff': U8(),                        // no chunks
  '5f40ff': U8(), '5f404040ff': U8(),  // empty chunks
  '5f404101404102ff': U8(1, 2),
  '5f41ff41ffff': U8(255, 255),        // a break is not looked for in a chunk
  '5f5801075900010859000109ff': U8(7, 8, 9), // chunk headers of other widths
}
const TEXTS = {
  '7f657374726561646d696e67ff': 'streaming',
  '7fff': '',
  '7f60ff': '', '7f606060ff': '',
  '7f60616160ff': 'a',
  '7f62c3bc63e6b0b4ff': 'ü水',
  '7f780161790001627a0000000163ff': 'abc',
  '7f63efbbbf63efbbbfff': '\ufeff\ufeff', // kept, wherever a chunk starts
}
const ALL = { ...BYTES, ...TEXTS }
// a reader that builds `res`, and else as r_any_basic
const one = res => c => r_one(c, res, res_basic)
const JOIN = { text: as_text, bytes: as_bytes }
const r_join = r_any, r_decode = c => decode(c.u8.subarray(c.i, c.i = c.u8.length))
const KINDS = [[j_bytes, BYTES], [j_text, TEXTS]]
const cases = (table, fns) => Object.fromEntries(Object.entries(table).map(
  ([h, want]) => [h, () => { for (const fn of fns) expect(read(fn, h), want) }]))

export const joined = {
  'by r_any, decode, and as_text and as_bytes': cases(ALL, [r_any, r_decode, r_any_obj, one(JOIN), one(res_full)]),
  'by iter_decode'() { expect([...iter_decode(from_hex('5f4101ff7f6161ff05'))], [U8(1), 'a', 5]) },
  'by r_ind_bytes': cases(BYTES, [j_bytes]),
  'by r_ind_text': cases(TEXTS, [j_text]),
  'into bytes of their own'() {
    for (const fn of [r_join, j_bytes]) for (const h of ['5f420102ff', '5fff']) {
      const u8 = from_hex(h), v = decode_with(fn, u8)
      assert.ok(v.constructor === Uint8Array && v.buffer !== u8.buffer, h)
    }
  },
  'nested in other items'() {
    expect(read(r_join, '9f5f4101ff827f6161ff02c17f6162ffff'), [U8(1), ['a', 2], ['tag', 1, 'b']])
  },
  'as map keys and values'() {
    expect(read(r_join, 'a27f61616162ff015f4101ff7f6163ff'), new Map([['ab', 1], [U8(1), 'c']]))
    expect(read(one({ ...JOIN, map: as_obj }), 'bf7f61616162ff017fff02ff'), { ab: 1, '': 2 })
    // equal to a key that is not in chunks
    expect(read(r_join, 'a27f61616162ff0162616202'), new Map([['ab', 2]]))
    expect(read(c => r_map(c, j_text, j_bytes), 'a27f6161ff5f4101ff61624102'), new Map([['a', U8(1)], ['b', U8(2)]]))
  },
  'a character split between chunks is replaced, in each'() {
    for (const fn of [r_join, j_text]) {
      expect(read(fn, '7f61c361bcff'), '\ufffd\ufffd')
      expect(read(fn, '7f6261c3' + '61bcff'), 'a\ufffd\ufffd')
    }
  },
  'many chunks'() {
    const n = 1e5, body = new Uint8Array(2 * n + 2)
    for (const [m, want] of [[0x40, new Uint8Array(n).fill(0x61)], [0x60, 'a'.repeat(n)]]) {
      for (let i = 0; i < n; i++) body.set([m | 1, 0x61], 2 * i + 1)
      body[0] = m | 31; body[2 * n + 1] = 0xff
      expect(decode_with(r_join, body), want)
    }
  },
}

const { tag, array, map } = res_basic, NONE = { text: null, bytes: null }
const STRICT = [one(NONE), one({ text: undefined, bytes: undefined }), c => r_one(c, { tag, array, map }), c => r_one(c, { ...res_full, ...NONE }), c => r_one(c, NONE, res_full)]
export const built = {
  'by r_any_basic, scan and res_basic, arrays of the chunks'() {
    const scanned = c => { let e; for (e of scan({}, c.u8)) c.i = e.i1; return e.v }
    for (const fn of [r_any_basic, scanned, c => r_one(c, res_basic)]) {
      expect(read(fn, '5f42010240ff'), [U8(1, 2), U8()])
      expect(read(fn, '7f6161ff'), ['a']) // also a single one
      expect(read(fn, 'a17fff5fff'), [[[], []]])
    }
  },
  'by r_any_obj, joined, also in keys'() {
    expect(read(r_any_obj, 'a17f61616162ff5f41014102ff'), { ab: U8(1, 2) })
  },
  'without text and bytes they throw, at their header'() {
    for (const [h, at] of [['5f4101ff', 0], ['7f6161ff', 0], ['5fff', 0], ['7fff', 0], ['5f', 0], ['82017f6161ff', 2], ['a17fff01', 1]])
      for (const fn of [...STRICT, c => { for (const e of scan(NONE, c.u8)) c.i = e.i1 }]) {
        const u8 = from_hex(h), err = thrown(() => fn(cbor_cursor(u8)))
        assert.ok(err instanceof SyntaxError, h)
        assert.equal(`${err.i0},${err.i1}`, `${at},${at + 1}`, h)
        assert.equal(cbor_explain(err, u8).why, 'indefinite length, where only a definite one is supported')
      }
  },
  'each is needed only for its own kind'() {
    expect(read(one({ bytes: null }), '7f6161ff'), ['a'])
    expect(read(one({ text: null }), '5f4101ff'), [U8(1)])
    assert.throws(() => read(one({ bytes: null }), '5f4101ff'), SyntaxError)
    assert.throws(() => read(one({ text: null }), '7f6161ff'), SyntaxError)
  },
  'strings of definite length are read as they are, with or without'() {
    for (const fn of [...STRICT, r_any, r_any_obj, r_any_basic, r_decode]) {
      expect(read(fn, '824060'), [U8(), ''])
      expect(read(fn, '82580101780161'), [U8(1), 'a']) // with longer headers
    }
  },
  'by text and bytes, with the chunks'() {
    const fn = one({ text: z => ['text', ...z], bytes: z => z.length })
    expect(read(fn, '827f61616162ff5f41014102ff'), [['text', 'a', 'b'], 2])
    expect(read(fn, '827fff5fff'), [['text'], 0])
  },
  'text and bytes are not called for strings of definite length'() {
    const no = () => assert.fail('called')
    expect(read(one({ text: no, bytes: no }), '8261614101'), ['a', U8(1)])
  },
  'null and undefined are results too'() {
    for (const v of [null, undefined])
      expect(read(one({ text: () => v, bytes: () => v }), '827fff5fff'), [v, v])
  },
}

export const chunks = {
  'each is yielded, also an empty one'() {
    expect(read(c => [...r_ind_bytes(c)], '5f4201024040ff'), [U8(1, 2), U8(), U8()])
    expect(read(c => [...r_ind_text(c)], '7f616160ff'), ['a', ''])
    expect(read(c => [...r_ind_text(c)], '7fff'), [])
  },
  'of bytes are views of the input'() {
    const u8 = from_hex('5f41014102ff')
    for (const v of r_ind_bytes(cbor_cursor(u8))) assert.equal(v.buffer, u8.buffer)
  },
  'the cursor moves as they are taken'() {
    const c = cbor_cursor(from_hex('5f41014102ff05')), it = r_ind_bytes(c)
    assert.equal(c.i, 0)
    it.next(); assert.equal(c.i, 3)
    it.next(); assert.equal(c.i, 5)
    assert.ok(it.next().done); assert.equal(c.i, 6)
    assert.equal(r_int(c), 5)
  },
  'those before a bad one are yielded'() {
    const it = r_ind_text(cbor_cursor(from_hex('7f616101')))
    assert.equal(it.next().value, 'a')
    assert.throws(() => it.next(), SyntaxError)
  },
  async 'make a Blob'() {
    const u8 = from_hex('5f42010243030405ff')
    for (const blob of [as_blob([...r_ind_bytes(cbor_cursor(u8))]), decode_with(c => r_one(c, { bytes: as_blob }, res_full), u8)]) {
      assert.ok(blob instanceof Blob)
      expect(new Uint8Array(await blob.arrayBuffer()), U8(1, 2, 3, 4, 5))
    }
    assert.equal(as_blob([]).size, 0)
  },
}

export const definite = {
  'r_ind_bytes yields one chunk, a view, as r_bytes'() {
    const u8 = from_hex('420102'), v = decode_with(c => [...r_ind_bytes(c)], u8)
    expect(v, [U8(1, 2)])
    assert.equal(v[0].buffer, u8.buffer)
  },
  'r_ind_text reads what r_text does'() {
    for (const h of ['60', '6161', '62c3bc', '61c3']) expect(read(j_text, h), read(r_text, h))
  },
  'items of another kind throw TypeError'() {
    for (const h of ['05', '20', '80', 'a0', 'c100', 'f5', 'f6', 'f93c00'])
      for (const fn of [j_bytes, j_text]) assert.throws(() => read(fn, h), TypeError, h)
    assert.throws(() => read(j_bytes, '6161'), TypeError)
    assert.throws(() => read(j_text, '4101'), TypeError)
  },
  'indefinite lengths of another kind throw SyntaxError, as from other readers'() {
    for (const [fn, h] of [[j_bytes, '7fff'], [j_text, '5fff'], [j_bytes, '9fff'], [r_int, '5fff']])
      assert.throws(() => read(fn, h), SyntaxError, h)
  },
  'strict readers still refuse chunks'() {
    for (const [fn, h] of [[r_bytes, '5f4101ff'], [r_text, '7f6161ff'], [r_skip, '5f4101ff'], [r_raw, '7f6161ff'], [r_skip, '815fff']]) {
      const err = thrown(() => read(fn, h))
      assert.ok(err instanceof SyntaxError, h)
      assert.equal(cbor_explain(err, from_hex(h)).why, 'indefinite length, where only a definite one is supported')
    }
  },
}

const events = (h, res = {}) => [...scan(res, from_hex(h))].map(e => `${e.maj} ${e.i0}-${e.i1} ${'v' in e ? assert.show(e.v) : 'z'}`).join('; ')

export const steps = {
  'scan has the start, each chunk, and the value'() {
    assert.equal(events('5f42010240ff', JOIN), "bytes0 0-1 z; bytes 1-4 h'0102'; bytes 4-5 h''; bytes 0-6 h'0102'")
    assert.equal(events('5f42010240ff', { bytes: z => z }), "bytes0 0-1 z; bytes 1-4 h'0102'; bytes 4-5 h''; bytes 0-6 [h'0102', h'']")
    assert.equal(events('817f61616162ff', JOIN),
      'array0 0-1 z; text0 1-2 z; text 2-4 "a"; text 4-6 "b"; text 1-7 "ab"; array 0-7 ["ab"]')
    assert.equal(events('7fff', JOIN), 'text0 0-1 z; text 0-2 ""')
  },
  'scan gives the array of chunks, as they are added'() {
    const it = scan(JOIN, from_hex('7f61616162ff')), { z } = it.next().value, seen = []
    for (const e of it) seen.push(`${e.v}:${z}`)
    assert.equal(seen.join(' '), 'a: b:a ab:a,b')
  },
  'scan uses the names of by_major'() {
    assert.equal([...scan({ ...JOIN, by_major: 'abcdefghij' }, from_hex('825f40ff7f60ff'))].map(e => e.maj).join(), 'e0,c0,c,c,d0,d,d,e')
  },
  'scan has the start before the error of a bad first chunk'() {
    for (const [h, maj] of [['5f01', 'bytes0'], ['7f5f', 'text0'], ['5f', 'bytes0']]) {
      const it = scan(JOIN, from_hex(h))
      assert.equal(it.next().value.maj, maj)
      assert.throws(() => it.next(), SyntaxError, h)
      assert.ok(it.next().done)
    }
  },
  'open is called for them, with the major type'() {
    const got = [], open = (z, i1, m) => got.push(`${m}:${z.length}@${i1}`)
    read(one({ ...JOIN, open }), '835f4101ff7f6161ff4101')
    assert.equal(got.join(' '), '4:0@1 2:0@2 3:0@6')
  },
  'array and tag are not given the chunks'() {
    const no = () => assert.fail('called')
    expect(read(one({ array: no, map: no, tag: no, ...JOIN }), '5f4101ff'), U8(1))
  },
  'r_next returns a closure that takes the chunks'() {
    const res = { ...res_basic, bytes: z => z }
    const c = cbor_cursor(from_hex('5f41014102ff')), fn = r_next(c, res)
    assert.equal(typeof fn, 'function')
    assert.equal(fn(r_next(c, res)), fn)
    expect(fn(r_next(c, res)), [U8(1), U8(2)])
    assert.equal(c.i, 6)
  },
}

const BAD = 'chunk that is not a definite-length string of the same kind'
const readers_of = h => [r_join, c => { for (const e of scan(JOIN, c.u8)) c.i = e.i1 }, h.startsWith('5f') ? j_bytes : j_text]

export const errors = {
  // each kind of item in place of the first chunk, and of the second
  'a chunk of any other kind is rejected at its header'() {
    for (const [h, good] of [['5f', '4101'], ['7f', '6161']])
      for (const before of ['', good]) for (const bad of [
        '00', '1f', '1c', '20', h === '5f' ? '6161' : '4101', '5f', '7f', '5fff', '7fff', '80', '9f', 'a0', 'bf',
        'c1' + good, 'e0', 'f5', 'f6', 'f820', 'f93c00', 'fc',
      ]) for (const fn of readers_of(h)) {
        const hex = h + before + bad + 'ff', u8 = from_hex(hex), at = 1 + before.length / 2
        const err = thrown(() => fn(cbor_cursor(u8)))
        assert.ok(err instanceof SyntaxError, hex)
        assert.equal(`${err.i0},${err.i1}`, `${at},${at}`, hex)
        assert.equal(cbor_explain(err, u8).why, BAD, hex)
      }
  },
  // whether or not more input follows
  'a bad chunk is not taken for truncated'() {
    for (const h of ['5f01', '5f5f', '5f19', '5f61', '7f41', '7f6161c1', '7f7f'])
      for (const fn of [r_join, h.startsWith('5f') ? j_bytes : j_text]) {
        const c = cbor_cursor(from_hex(h))
        assert.throws(() => fn(c), SyntaxError)
        assert.ok(c.i <= c.u8.length, h)
      }
  },
  'a tag function cannot make a chunk'() {
    for (const [h, v] of [['5fc100ff', U8(1)], ['7fc100ff', 'a']])
      assert.throws(() => read(one({ ...JOIN, tag: () => v }), h), SyntaxError)
  },
  'reserved additional information in a chunk'() {
    for (const h of ['5f5cff', '7f7eff']) for (const fn of readers_of(h)) {
      const u8 = from_hex(h), err = cbor_explain(thrown(() => fn(cbor_cursor(u8))), u8)
      assert.equal(`${err.i0},${err.i1} ${err.why}`, `1,2 reserved additional information ${u8[1] & 31}`)
    }
  },
  'a missing break is truncated input'() {
    for (const h of ['5f', '5f4101', '7f', '7f6161']) for (const fn of readers_of(h)) {
      const u8 = from_hex(h), err = cbor_explain(thrown(() => fn(cbor_cursor(u8))), u8)
      assert.equal(`${err.i0} ${err.why}`, `${u8.length} truncated: at least 1 more byte needed`)
    }
  },
  'truncation at every byte: the cursor is past the end, and what it needs finishes exactly'() {
    const r_all = c => r_array(c, r_join)
    const list = [...KINDS.flatMap(([fn, table]) => Object.keys(table).map(h => [fn, h])),
      ...Object.keys(ALL).map(h => [r_join, h]), [r_join, 'bf7f61616162ff5f4101ffff'], [r_all, '825f4101ff7f6161ff']]
    for (const [fn, h] of list) {
      const u8 = from_hex(h)
      let next = 0
      for (let n = 0; n < u8.length; n++) {
        const c = cbor_cursor(u8.subarray(0, n)), err = thrown(() => fn(c))
        assert.ok(err instanceof SyntaxError && c.i > n && c.i <= u8.length && err.i1 === c.i, `${h} ${n}`)
        if (n === next) next = c.i
      }
      assert.equal(next, u8.length, h)
    }
  },
}
