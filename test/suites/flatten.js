// flat_bytes (any atom -> Uint8Array) and as_bytes (the same, of an array).
import * as assert from '../assert.js'
import { U8, mval, int, f16, v_true, v_null, v_undefined, array, flat_bytes, as_bytes } from '../../src/encoder_core.js'

// null and undefined are not atoms: dropping them would emit malformed CBOR.
export const rejects_nullish = {
  ...Object.fromEntries([null, undefined].flatMap(v => [
    [`flat_bytes([1, [${v}]]) throws TypeError`, () => assert.throws(() => flat_bytes([1, [v]]), TypeError)],
    [`flat_bytes(${v}) throws TypeError`, () => assert.throws(() => flat_bytes(v), TypeError)],
  ])),
  'an item encoder that forgets to return throws TypeError': () =>
    assert.throws(() => flat_bytes(array([1, 2], v => { int(v) })), TypeError),
  'v_null and v_undefined are atoms': () => u8(flat_bytes([v_null, v_undefined]), 'f6f7'),
}

// flat_bytes must return a real Uint8Array; assert.bytes alone accepts any atom.
const u8 = (r, hex) => {
  assert.ok(r instanceof Uint8Array, `expected Uint8Array, got ${typeof r} ${r}`)
  assert.bytes(r, hex)
}

export const flat_bytes_ = {
  'single byte atom': () => u8(flat_bytes(v_true), 'f5'),
  'zero byte atom': () => u8(flat_bytes(0), '00'),
  'Uint8Array atom': () => u8(flat_bytes(U8.of(1, 2)), '0102'),
  'empty atoms give an empty Uint8Array'() {
    u8(flat_bytes([]), '')
    u8(flat_bytes(U8.of()), '')
    u8(flat_bytes([[], U8.of()]), '')
  },
  'nested arrays flatten depth-first, in order': () =>
    u8(flat_bytes([1, U8.of(2, 3), [4, [U8.of(5), []], 6]]), '010203040506'),
  'the zero byte is kept': () => u8(flat_bytes([0, [0]]), '0000'),
  'flat list of bytes': () => u8(flat_bytes([0x83, 1, 2, 3]), '83010203'),
  'mixed bytes and Uint8Arrays': () =>
    u8(flat_bytes([1, U8.of(2, 3), 4, U8.of(), U8.of(5, 6)]), '010203040506'),
  'respects Uint8Array views (byteOffset/byteLength)': () =>
    u8(flat_bytes([U8.of(9, 1, 2, 9).subarray(1, 3), 3]), '010203'),
  'returns a fresh buffer, even for a lone Uint8Array'() {
    const u = U8.of(1, 2)
    const z = flat_bytes(u)
    assert.ok(z !== u, 'expected a copy')
    z[0] = 0xff
    assert.equal(u[0], 1)
  },
  'composed library atoms': () =>
    u8(flat_bytes([mval(0x80, 3), int(1), [f16(1.5), [v_true]]]), '8301f93e00f5'),
  'deep nesting'() {
    let atom = int(0)
    for (let i = 0; i < 1000; i++) atom = [mval(0x80, 1), atom]
    const buf = flat_bytes(atom)
    assert.equal(buf.length, 1001)
    assert.equal(buf[0], 0x81)
    assert.equal(buf[1000], 0x00)
  },
  'lone byte inside an array': () => u8(flat_bytes([v_true]), 'f5'),
  'lone zero byte, nested': () => u8(flat_bytes([[0]]), '00'),
  'single-byte Uint8Array': () => u8(flat_bytes(U8.of(7)), '07'),
  'single-byte library atom (mval inline)': () => u8(flat_bytes(mval(0x80, 2)), '82'),
  'argument list, as in the JSDoc example': () =>
    u8(flat_bytes(mval(0x80, 2), int(1), int(2)), '820102'),
}

export const as_bytes_ = {
  'no parts': () => u8(as_bytes([]), ''),
  'bytes and Uint8Arrays, in order': () => u8(as_bytes([1, U8.of(2, 3), U8.of(), 4]), '01020304'),
  'nested atoms, as flat_bytes': () => u8(as_bytes([1, [2, [U8.of(3), []]], 4]), '01020304'),
  'an ArrayBuffer adds its bytes': () => u8(as_bytes([1, U8.of(2, 3).buffer]), '010203'),
  'a DataView adds only the viewed bytes': () =>
    u8(as_bytes([new DataView(U8.of(9, 1, 2, 9).buffer, 1, 2), 3]), '010203'),
  ...Object.fromEntries([null, undefined, 'abc', Uint16Array.of(1, 258)].map(v => [
    `${v?.constructor.name ?? v} part throws TypeError`,
    () => assert.throws(() => as_bytes([1, v]), TypeError)])),
}

const N = 65536 // size of the shared buffer
const filled = (n, v) => new U8(n).fill(v)
export const shared_buffer = {
  ...Object.fromEntries([N-1, N, N+1, 3*N].flatMap(n => [
    [`${n} single bytes`, () => assert.ok(assert.same(as_bytes(Array(n).fill(7)), filled(n, 7)))],
    [`${n} bytes, the last in a Uint8Array`, () => {
      let z = as_bytes([1, [filled(n-2, 5)], 2]), want = filled(n, 5)
      want[0] = 1; want[n-1] = 2
      assert.ok(assert.same(z, want))
    }],
  ])),
  'results do not share memory': () => {
    let a = flat_bytes(1, 2), b = flat_bytes(3, 4)
    u8(a, '0102'); u8(b, '0304')
    assert.ok(a.buffer !== b.buffer)
  },
  'a large Uint8Array is copied': () => {
    let z = filled(2*N, 5)
    assert.ok(flat_bytes(z).buffer !== z.buffer)
  },
  'zeroed in a microtask, also after a throw': async () => {
    let shared, {slice} = U8.prototype
    U8.prototype.slice = function (...args) { shared ??= this; return slice.apply(this, args) }
    try { flat_bytes(1, 2, 3) } finally { U8.prototype.slice = slice }
    assert.equal(shared.length, N)
    assert.throws(() => flat_bytes(4, 5, 6, 7, null), TypeError)
    assert.equal(shared[3], 7)
    await null
    assert.ok(shared.every(b => 0 === b))
  },
}
