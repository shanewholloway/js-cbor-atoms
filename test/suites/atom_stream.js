// Regrouping chunks of bytes into complete atoms, and parts of strings.
import vectors from '../vectors/appendix_a.json' with {type: 'json'}
import * as assert from '../assert.js'
import { from_hex, cat } from '../cbor.js'
import { cbor_cursor, r_head, cbor_explain, decode } from '../../src/decoder.js'
import { iter_atoms } from '../../src/decoder_streams.js'

const U8 = (...b) => Uint8Array.from(b)
const by_byte = u8 => Array.from(u8, b => U8(b))
/** Whole, one byte at a time, with empty chunks, and split in two at every position. */
const splits = u8 => [[u8], by_byte(u8), by_byte(u8).flatMap(z => [U8(), z, U8()]),
  ...Array.from(u8, (_, i) => [u8.subarray(0, i), u8.subarray(i)])]
const label = chunks => chunks.map(assert.hex).join('|')

/** What is yielded, and what is then thrown. */
async function outcome(source) {
  const got = []
  let err
  try { for await (const z of iter_atoms(source)) got.push(z) } catch (e) { err = e }
  return { got, err }
}
const show = got => got.map(([is_cbor, u8]) => (is_cbor ? '' : '-') + assert.hex(u8)).join(' ')

/** Checks each pair by the definition of an atom; returns the bytes in all of them. */
function check(got, msg) {
  let body = 0 // bytes that must follow of a string
  for (const [is_cbor, u8] of got) {
    assert.ok(u8.length && u8.constructor === Uint8Array, msg)
    assert.equal(is_cbor, !body, msg)
    if (!is_cbor) { body -= u8.length; assert.ok(body >= 0, msg); continue }
    for (const c = cbor_cursor(u8); c.i < u8.length;) {
      if (31 === (u8[c.i] & 31)) { c.i++; continue }
      const [m, n] = r_head(c) // throws if the header is not complete
      if (2 !== m && 3 !== m) continue
      if (c.i + n > u8.length) { assert.equal(c.i, u8.length, `${msg}: part of a body with atoms`); body = n }
      else c.i += n
    }
  }
  return { bytes: cat(...got.map(z => z[1])), body }
}

const SAMPLES = [...vectors.map(v => v.hex).filter(h => 'f818' !== h), '', '0102', '9f5f4101ff7f6162ffff',
  '8261614101a0', '58020102590003010203', '1bffffffffffffffff', 'fb3ff199999999999a', 'f8ff', '4040606041ff',
  'ffff9f', '83', 'd9d9f7'] // documents are not checked
export const any_split = Object.fromEntries(SAMPLES.map(h => [h || 'empty', async () => {
  const u8 = from_hex(h)
  for (const chunks of splits(u8)) {
    const { got, err } = await outcome(chunks), { bytes, body } = check(got, label(chunks))
    assert.equal(err, undefined, label(chunks))
    assert.bytes(bytes, h)
    assert.equal(body, 0)
  }
}]))

export const pairs = {
  async 'as in the JSDoc example'() {
    assert.equal(show((await outcome([from_hex('830143aa'), from_hex('bbcc6161')])).got), '830143 -aa -bbcc 6161')
  },
  async 'all complete atoms of a chunk together'() {
    assert.equal(show((await outcome([from_hex('8261614101f5'), from_hex('9f01ff')])).got), '8261614101f5 9f01ff')
  },
  async 'a header that is cut waits for the rest'() {
    assert.equal(show((await outcome([from_hex('0119'), from_hex('01'), from_hex('0002')])).got), '01 19010002')
  },
  async 'a string cut right after its header, and one that ends with a chunk'() {
    assert.equal(show((await outcome([from_hex('42'), from_hex('0102'), from_hex('03')])).got), '42 -0102 03')
    assert.equal(show((await outcome([from_hex('5802'), from_hex('01'), from_hex('0205')])).got), '5802 -01 -02 05')
  },
  async 'each as soon as it can be, without asking for more'() {
    const chunks = ['8301', '6361', '6262', '4100'].map(from_hex)
    let asked = 0
    const it = iter_atoms({ [Symbol.iterator]: () => ({ next: () => ({ value: chunks[asked++], done: asked > 4 }) }) })
    for (const [n, want] of [[1, '8301'], [2, '63'], [2, '-61'], [3, '-6262'], [4, '4100']]) {
      assert.equal(show([(await it.next()).value]), want)
      assert.equal(asked, n)
    }
  },
}

export const sources = {
  async 'chunks may be reused, also those of a Node Buffer'() {
    for (const make of [n => new Uint8Array(n), globalThis.Buffer && (n => globalThis.Buffer.alloc(n))].filter(Boolean)) {
      const buf = make(3), u8 = from_hex('8243010203190100')
      async function * reusing() {
        for (let i = 0; i < u8.length; i += 3) {
          const part = u8.subarray(i, i + 3)
          buf.set(part); yield buf.subarray(0, part.length); buf.fill(0xff)
        }
      }
      const { got } = await outcome(reusing())
      assert.bytes(check(got).bytes, '8243010203190100')
      assert.expect(decode(cat(...got.map(z => z[1]))), [U8(1, 2, 3), 256])
    }
  },
  async 'chunks of another type throw TypeError'() {
    for (const source of [U8(1), ['a'], [[1]], [null], [U8(1).buffer], null, 5])
      assert.ok((await outcome(source)).err instanceof TypeError, String(source))
  },
  async 'a break stops the source'() {
    let stopped = false
    async function * source() { try { yield U8(1); yield U8(2) } finally { stopped = true } }
    for await (const _ of iter_atoms(source())) break
    assert.ok(stopped)
  },
  async 'long strings pass through, holding nothing back'() {
    const part = new Uint8Array(1000)
    function * source() { yield U8(0x5b, 0, 0, 0, 1, 0, 0, 0, 0); for (let i = 0; i < 1000; i++) yield part }
    let n = 0
    const it = iter_atoms(source())
    assert.equal((await it.next()).value[1].length, 9)
    for (; n < 1000; n++) assert.equal((await it.next()).value[1].length, 1000)
  },
}

export const errors = {
  async 'malformed headers, after the atoms before them'() {
    for (const [h, i0, i1, why] of [
      ['01021c', 2, 3, 'reserved additional information 28'], ['82015d', 2, 3, 'reserved additional information 29'],
      ['01f81f', 1, 3, 'simple value below 32 in two bytes'], ['4101df', 2, 3, 'indefinite length on a kind that has none'],
    ]) for (const chunks of splits(from_hex(h))) {
      const { got, err } = await outcome(chunks)
      assert.bytes(check(got).bytes, h.slice(0, 2*i0))
      assert.ok(err instanceof SyntaxError)
      assert.equal(`${err.i0},${err.i1}`, `${i0},${i1}`, label(chunks))
      assert.equal(cbor_explain(err, from_hex(h)).why, why)
    }
  },
  async 'a source that ends inside an atom'() {
    for (const [h, i0, i1] of [['19', 0, 3], ['0143aa', 1, 5], ['0142', 1, 4], ['01fb00', 1, 10], ['0158', 1, 3]]) {
      for (const chunks of splits(from_hex(h))) {
        const { err } = await outcome(chunks)
        assert.ok(err instanceof SyntaxError, label(chunks))
        assert.equal(`${err.i0},${err.i1}`, `${i0},${i1}`, label(chunks))
      }
    }
  },
}
