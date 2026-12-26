// u8_flat (any atom -> Uint8Array) and u8_concat (flat parts -> Uint8Array).
import * as assert from '../assert.js'
import { U8, mval, int, f16, v_true, v_null, v_undefined, array, u8_flat, u8_concat } from '../../src/encoder_core.js'

// null and undefined are not atoms: dropping them would emit malformed CBOR.
export const rejects_nullish = {
  ...Object.fromEntries([null, undefined].flatMap(v => [
    [`u8_flat([1, [${v}]]) throws TypeError`, () => assert.throws(() => u8_flat([1, [v]]), TypeError)],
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
  'nested arrays flatten depth-first, in order': () =>
    u8(u8_flat([1, U8.of(2, 3), [4, [U8.of(5), []], 6]]), '010203040506'),
  'the zero byte is kept': () => u8(u8_flat([0, [0]]), '0000'),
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

export const u8_concat_ = {
  'no parts': () => u8(u8_concat([]), ''),
  'bytes and Uint8Arrays, in order': () => u8(u8_concat([1, U8.of(2, 3), U8.of(), 4]), '01020304'),
  'an ArrayBuffer adds its bytes': () => u8(u8_concat([1, U8.of(2, 3).buffer]), '010203'),
  'a DataView adds only the viewed bytes': () =>
    u8(u8_concat([new DataView(U8.of(9, 1, 2, 9).buffer, 1, 2), 3]), '010203'),
  ...Object.fromEntries([null, undefined, 'abc', [1], Uint16Array.of(1, 258)].map(v => [
    `${v?.constructor.name ?? v} part throws TypeError`,
    () => assert.throws(() => u8_concat([1, v]), TypeError)])),
}
