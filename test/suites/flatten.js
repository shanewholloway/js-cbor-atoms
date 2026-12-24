// flat (.flatMap callback) and u8_flat (any atom -> Uint8Array).
import * as assert from '../assert.js'
import { U8, mval, int, f16, v_true, v_null, v_undefined, array, flat, u8_flat } from '../../src/encoder_core.js'

export const flat_ = {
  'a single byte stays a number'() {
    const parts = [v_true].flatMap(flat)
    assert.equal(parts.length, 1)
    assert.equal(parts[0], 0xf5)
  },
  'a Uint8Array passes through by reference (not iterated or copied)'() {
    const u = U8.of(1, 2, 3)
    const parts = [u].flatMap(flat)
    assert.equal(parts.length, 1)
    assert.equal(parts[0], u)
  },
  'nested arrays flatten depth-first, in order'() {
    const a = U8.of(2, 3), b = U8.of(5)
    const parts = flat([1, a, [4, [b, []], 6]])
    assert.equal(parts.length, 5)
    ;[1, a, 4, b, 6].forEach((p, i) => assert.equal(parts[i], p, `part ${i}`))
  },
  'empty arrays contribute nothing': () =>
    assert.equal(flat([[], [[]], [[], [[]]]]).length, 0),
  'zero-width Uint8Arrays are dropped'() {
    const parts = flat([U8.of(), 1, [U8.of(), U8.of(2)], new U8(0)])
    assert.equal(parts.length, 2)
    assert.equal(parts[0], 1)
    assert.bytes(parts[1], '02')
  },
  'the zero byte is kept (only zero-width arrays drop)'() {
    const parts = flat([0, [0]])
    assert.equal(parts.length, 2)
    assert.equal(parts[0], 0)
  },
  'direct call on a lone part returns the part': () => assert.equal(flat(7), 7),
}

// null and undefined are not atoms: dropping them would emit malformed CBOR.
export const rejects_nullish = {
  ...Object.fromEntries([null, undefined].flatMap(v => [
    [`flat(${v}) throws TypeError`, () => assert.throws(() => flat(v), TypeError)],
    [`flat([1, [${v}]]) throws TypeError`, () => assert.throws(() => flat([1, [v]]), TypeError)],
    [`u8_flat(${v}) throws TypeError`, () => assert.throws(() => u8_flat(v), TypeError)],
  ])),
  'an item encoder that forgets to return throws TypeError': () =>
    assert.throws(() => u8_flat(array([1, 2], v => { int(v) })), TypeError),
  'v_null and v_undefined are atoms': () => u8(u8_flat([v_null, v_undefined]), 'f6f7'),
}

// u8_flat must return a real Uint8Array; assert.bytes alone accepts any atom.
const u8 = (r, hex) => {
  assert.ok(r instanceof Uint8Array, `expected Uint8Array, got ${typeof r} ${r}`)
  assert.bytes(r, hex)
}

export const u8_flat_ = {
  'single byte atom': () => u8(u8_flat(v_true), 'f5'),
  'zero byte atom': () => u8(u8_flat(0), '00'),
  'Uint8Array atom': () => u8(u8_flat(U8.of(1, 2)), '0102'),
  'empty atoms give an empty Uint8Array'() {
    u8(u8_flat([]), '')
    u8(u8_flat(U8.of()), '')
    u8(u8_flat([[], U8.of()]), '')
  },
  'flat list of bytes': () => u8(u8_flat([0x83, 1, 2, 3]), '83010203'),
  'mixed bytes and Uint8Arrays': () =>
    u8(u8_flat([1, U8.of(2, 3), 4, U8.of(), U8.of(5, 6)]), '010203040506'),
  'respects Uint8Array views (byteOffset/byteLength)': () =>
    u8(u8_flat([U8.of(9, 1, 2, 9).subarray(1, 3), 3]), '010203'),
  'returns a fresh buffer, even for a lone Uint8Array'() {
    const u = U8.of(1, 2)
    const z = u8_flat(u)
    assert.ok(z !== u, 'expected a copy')
    z[0] = 0xff
    assert.equal(u[0], 1)
  },
  'composed library atoms': () =>
    u8(u8_flat([mval(0x80, 3), int(1), [f16(1.5), [v_true]]]), '8301f93e00f5'),
  'deep nesting'() {
    let atom = int(0)
    for (let i = 0; i < 1000; i++) atom = [mval(0x80, 1), atom]
    const buf = u8_flat(atom)
    assert.equal(buf.length, 1001)
    assert.equal(buf[0], 0x81)
    assert.equal(buf[1000], 0x00)
  },
  'lone byte inside an array': () => u8(u8_flat([v_true]), 'f5'),
  'lone zero byte, nested': () => u8(u8_flat([[0]]), '00'),
  'single-byte Uint8Array': () => u8(u8_flat(U8.of(7)), '07'),
  'single-byte library atom (mval inline)': () => u8(u8_flat(mval(0x80, 2)), '82'),
  'argument list, as in the JSDoc example': () =>
    u8(u8_flat(mval(0x80, 2), int(1), int(2)), '820102'),
}
