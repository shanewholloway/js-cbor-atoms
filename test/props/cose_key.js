// Properties of cose_key.js: round trips of keys with random bytes, which need not be valid
// ones, and that nothing but a valid key gets through. The JWKs come from an oracle here.
import * as fc from 'fast-check'
import * as assert from '../assert.js'
import { flat_bytes } from '../../src/encoder_core.js'
import { decode_with, r_any, r_any_std, r_any_basic } from '../../src/decoder.js'
import { jwk_from_cose_key, jwks_from_cose_key_set, cose_key_from_jwk } from '../../src/cose/cose_key.js'
import { prop } from './arbitraries.js'

const SECRET = { secret: true }
const b64url = u8 => btoa(String.fromCharCode(...u8)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
const u8_of = (minLength, maxLength = minLength) => fc.uint8Array({ minLength, maxLength })
const uint = max => u8_of(1, max).filter(u8 => u8[0]) // big-endian, with no leading zeros

// Labels and fields, by type: RFC 9053 §7, RFC 8230 §4. `null` for what a public key is without
const CURVES = [[1, 'EC', 'P-256', 32], [2, 'EC', 'P-384', 48], [3, 'EC', 'P-521', 66], [4, 'OKP', 'X25519', 32], [5, 'OKP', 'X448', 56], [6, 'OKP', 'Ed25519', 32], [7, 'OKP', 'Ed448', 57]]
const on_curve = fc.constantFrom(...CURVES).chain(([id, kty, crv, size]) =>
  fc.tuple(u8_of(size), u8_of(size), fc.option(u8_of(size))).map(([x, y, d]) => ({
    head: { kty, crv }, is_secret: !!d, map: [[1, kty === 'EC' ? 2 : 1], [-1, id]],
    fields: [['x', -2, x], ...(kty === 'EC' ? [['y', -3, y]] : []), ...(d ? [['d', -4, d]] : [])],
  })))
const rsa = fc.tuple(uint(300), uint(5), fc.option(fc.array(uint(150), { minLength: 6, maxLength: 6 }))).map(([n, e, rest]) => ({
  head: { kty: 'RSA' }, is_secret: !!rest, map: [[1, 3]],
  fields: [['n', -1, n], ['e', -2, e], ...(rest ?? []).map((v, i) => [['d', 'p', 'q', 'dp', 'dq', 'qi'][i], -3 - i, v])],
}))
const oct = u8_of(1, 100).map(k => ({ head: { kty: 'oct' }, is_secret: true, map: [[1, 4]], fields: [['k', -1, k]] }))
const any_key = fc.oneof(on_curve, rsa, oct).map(k => ({
  ...k,
  jwk: { ...k.head, ...Object.fromEntries(k.fields.map(([name, , u8]) => [name, b64url(u8)])) },
  cose: new Map([...k.map, ...k.fields.map(([, label, u8]) => [label, u8])]),
}))
const kid = fc.option(u8_of(0, 40), { nil: undefined })
const alg = fc.option(fc.oneof(fc.maxSafeInteger(), fc.string({ unit: 'grapheme' })), { nil: undefined })
const ops = fc.option(fc.uniqueArray(fc.constantFrom('encrypt', 'decrypt', 'wrapKey', 'unwrapKey', 'deriveKey', 'deriveBits', 'sign', 'verify')), { nil: undefined })
const reader = fc.constantFrom(r_any, r_any_std, r_any_basic)

const caught = fn => { try { fn() } catch (err) { return err } }

export const round_trips = {
  'any key, with kid, alg and key_ops, through bytes': prop(any_key, kid, alg, ops, reader, ({ jwk }, kid, alg, key_ops, r) => {
    const all = key_ops ? { ...jwk, key_ops } : jwk
    const z = decode_with(r, flat_bytes(cose_key_from_jwk(all, { kid, alg, ...SECRET })))
    assert.expect(jwk_from_cose_key(z, SECRET), { jwk: all, kid, alg })
    assert.expect(jwks_from_cose_key_set([z, z], SECRET)[1], { jwk: all, kid, alg })
  }),
  'to the labels of the RFCs': prop(any_key, ({ jwk, cose }) => {
    const got = decode_with(r_any_std, flat_bytes(cose_key_from_jwk(jwk, SECRET)))
    assert.expect(got, cose)
    assert.expect(jwk_from_cose_key(cose, SECRET).jwk, jwk)
  }),
}

export const secrets = {
  'throws for a secret, and only for one, without the option': prop(any_key, ({ jwk, cose, is_secret }) => {
    for (const fn of [() => jwk_from_cose_key(cose), () => jwk_from_cose_key([...cose]), () => jwks_from_cose_key_set([cose]), () => cose_key_from_jwk(jwk)])
      assert.equal(caught(fn)?.message, is_secret ? 'cose: key holds a secret' : undefined)
  }),
}

// Labels and values that are often nearly right
const label = fc.oneof(fc.integer({ min: -13, max: 6 }), fc.string({ maxLength: 2 }))
const item = fc.oneof(fc.integer({ min: -9, max: 12 }), u8_of(32), u8_of(0, 4), fc.string({ maxLength: 3 }), fc.boolean(), fc.constant(null), fc.array(fc.integer({ min: 0, max: 11 }), { maxLength: 3 }))
const near = fc.tuple(any_key, fc.array(fc.tuple(label, item), { maxLength: 3 }), fc.nat(20)).map(([{ cose }, more, drop]) => {
  const pairs = [...cose, ...more]
  pairs.splice(drop, 1)
  return pairs
})
const private_labels = { 1: [-4], 2: [-4], 3: [-3, -4, -5, -6, -7, -8, -9, -10, -11, -12], 4: [-1] }
export const anything_else = {
  'near keys: valid and public, or an error that says nothing of the key': prop(near, fc.boolean(), (pairs, as_map) => {
    let res
    const err = caught(() => { res = jwk_from_cose_key(as_map ? new Map(pairs) : pairs) })
    if (err) {
      assert.ok(err instanceof TypeError || err instanceof RangeError, err.name)
      return assert.ok(/^(|cose: [\w ,-]+)$/.test(err.message), err.message)
    }
    const m = new Map(pairs)
    assert.ok(!private_labels[m.get(1)].some(k => m.has(k)))
    assert.ok(!['d', 'p', 'q', 'dp', 'dq', 'qi', 'k', 'oth'].some(k => k in res.jwk))
    const back = decode_with(r_any_std, flat_bytes(cose_key_from_jwk(res.jwk, res)))
    for (const [k, v] of back) assert.expect(v, m.get(k))
  }),
  'a set never drops a secret': prop(fc.array(near, { minLength: 1, maxLength: 4 }), keys => {
    // only a number is a key type: as a property name, '3' and [3] would be taken for 3
    const has_secret = keys.some(k => k.some(([l, kty]) => l === 1 && typeof kty === 'number' && k.some(([l]) => private_labels[kty]?.includes(l))))
    const err = caught(() => jwks_from_cose_key_set(keys))
    assert.equal(err?.message, has_secret ? 'cose: key holds a secret' : undefined)
  }),
}
