// COSE_Sign1 and COSE_Mac0 against the published examples of the COSE working group, with
// the cryptography of the runtime. See scripts/fetch-test-vectors.mjs for where they are from.
//
// Every example must be accounted for here, so a refreshed file with new ones fails loudly.
import examples from '../vectors/cose_examples.json' with {type: 'json'}
import * as assert from '../assert.js'
import { from_hex } from '../cbor.js'
import { encode, flat_bytes } from '../../src/encoder_core.js'
import { decode_with, r_any_std, Tag } from '../../src/decoder_core.js'
import { tag_cose_mac0, rtag_cose_mac0, cose_mac0, cose_verify_mac0 } from '../../src/cose/tag_17_COSE_Mac0.js'
import { tag_cose_sign1, rtag_cose_sign1, cose_verify1 } from '../../src/cose/tag_18_COSE_Sign1.js'

// Examples of what is refused on purpose: there, only the unprotected headers have an `alg`
const ALG_UNPROTECTED = [
  'mac0-tests/mac-pass-01.json', 'mac0-tests/mac-pass-02.json', 'mac0-tests/mac-pass-03.json',
  'sign1-tests/sign-pass-01.json',
]
// WebCrypto has no such algorithm everywhere, so the signature itself is not checked; only
// that the right one is, over the right bytes
const NO_CRYPTO = ['eddsa-examples/eddsa-sig-02.json', 'hashsig/hsssig-sig-01.json']

// Examples that must fail: how
const FAILS = {
  'hmac-examples/HMac-enc-04.json': 'COSE_VerifyError',
  'mac0-tests/mac-fail-02.json': 'COSE_VerifyError', // another MAC
  'mac0-tests/mac-fail-06.json': 'COSE_VerifyError', // protected header added
  'mac0-tests/mac-fail-07.json': 'COSE_VerifyError', // protected header removed
  'sign1-tests/sign-fail-02.json': 'COSE_VerifyError',
  'sign1-tests/sign-fail-06.json': 'COSE_VerifyError',
  'sign1-tests/sign-fail-07.json': 'COSE_VerifyError',
  'mac0-tests/mac-fail-03.json': 'RangeError', // another alg
  'mac0-tests/mac-fail-04.json': 'RangeError',
  'sign1-tests/sign-fail-03.json': 'RangeError',
  'sign1-tests/sign-fail-04.json': 'RangeError',
  'mac-tests/mac-fail-01.json': 'TypeError', // a COSE_Mac, with the tag of COSE_Mac0
  'mac0-tests/mac-fail-01.json': 'TypeError', // another tag
  'sign1-tests/sign-fail-01.json': 'TypeError',
}


//////////////////////////////////////////////////////
// Algorithms, by their name in the examples

const { subtle } = globalThis.crypto
const b64url = s => Uint8Array.fromBase64(s, { alphabet: 'base64url' })
const to_b64url = u8 => u8.toBase64({ alphabet: 'base64url', omitPadding: true })
const field = (jwk, k) => jwk[k + '_hex'] ? from_hex(jwk[k + '_hex']) : b64url(jwk[k])

const hmac = (id, bits, size = bits / 8) => ({
  id,
  key: jwk => subtle.importKey('raw', field(jwk, 'k'), { name: 'HMAC', hash: `SHA-${bits}` }, false, ['sign']),
  sign: async (key, data) => new Uint8Array(await subtle.sign('HMAC', key, data)).slice(0, size),
  async verify(key, mac, data) { return assert.hex(mac) === assert.hex(await this.sign(key, data)) }, // for tests only: not in constant time
})
// AES-CBC-MAC, RFC 9053 §3.2: the last block of AES-CBC of the data, padded with zeros. WebCrypto
// adds another block of padding, which is dropped
const cbc_mac = (id, size) => ({
  ...hmac(id, 256),
  key: jwk => subtle.importKey('raw', field(jwk, 'k'), 'AES-CBC', false, ['encrypt']),
  async sign(key, data) {
    const padded = new Uint8Array(Math.ceil(data.length / 16) * 16)
    padded.set(data)
    const all = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv: new Uint8Array(16) }, key, padded))
    return all.slice(padded.length - 16).slice(0, size)
  },
})
const ecdsa = (id, bits) => ({
  id,
  key: jwk => subtle.importKey('jwk',
    { kty: 'EC', crv: jwk.crv, x: to_b64url(field(jwk, 'x')), y: to_b64url(field(jwk, 'y')) },
    { name: 'ECDSA', namedCurve: jwk.crv }, false, ['verify']),
  verify: (key, sig, data) => subtle.verify({ name: 'ECDSA', hash: `SHA-${bits}` }, key, sig, data),
})
const eddsa = {
  id: -8, // deprecated, but it is what the examples have
  key: jwk => subtle.importKey('raw', field(jwk, 'x'), 'Ed25519', false, ['verify']),
  verify: (key, sig, data) => subtle.verify('Ed25519', key, sig, data),
}
const ALGS = {
  'HS256/64': hmac(4, 256, 8), HS256: hmac(5, 256), HS384: hmac(6, 384), HS512: hmac(7, 512),
  'AES-MAC-128/64': cbc_mac(14, 8), 'AES-MAC-256/64': cbc_mac(15, 8),
  'AES-MAC-128/128': cbc_mac(25, 16), 'AES-MAC-256/128': cbc_mac(26, 16),
  ES256: ecdsa(-7, 256), ES384: ecdsa(-35, 384), ES512: ecdsa(-36, 512),
  EdDSA: eddsa, 'HSS-LMS': { id: -46 },
}


//////////////////////////////////////////////////////
// The examples

const KINDS = {
  sign0: { verify: cose_verify1, rtag: rtag_cose_sign1, tag: tag_cose_sign1, n: 18 },
  mac0: { verify: cose_verify_mac0, rtag: rtag_cose_mac0, tag: tag_cose_mac0, n: 17 },
}
function parse({ input, intermediates, output }) {
  const kind = input.sign0 ? KINDS.sign0 : KINDS.mac0, msg = input.sign0 ?? input.mac0 ?? input.mac
  return {
    ...kind,
    u8: from_hex(output.cbor),
    alg: ALGS[msg.alg ?? msg.protected?.alg],
    jwk: msg.key ?? msg.recipients[0].key,
    aad: msg.external === undefined ? undefined : from_hex(msg.external),
    payload: input.plaintext_hex ? from_hex(input.plaintext_hex) : new TextEncoder().encode(input.plaintext),
    signed: (intermediates.ToBeSign_hex ?? intermediates.ToMac_hex)?.toLowerCase(),
  }
}
const rejects = async (promise, name) => {
  let err
  try { await promise } catch (e) { err = e }
  assert.equal(err?.name, name)
  return err
}

const tests_for = fn => paths => Object.fromEntries(paths.map(p => [p, () => fn(parse(examples[p]), p)]))

const fails = Object.keys(FAILS)
const passes = Object.keys(examples).filter(p => ![...fails, ...ALG_UNPROTECTED, ...NO_CRYPTO].includes(p))

/** Checks over the bytes in the example, as well as by `alg`. */
const spy = (alg, signed, checked = alg.verify && ((...args) => alg.verify(...args))) => ({
  id: alg.id,
  async verify(key, sig, data) {
    assert.equal(assert.hex(data), signed)
    return !checked || await checked(key, sig, data)
  },
})

export const verified = tests_for(async ({ verify, u8, alg, jwk, aad, payload, signed }) => {
  const res = await verify(spy(alg, signed), await alg.key(jwk), u8, { aad })
  assert.expect(res.verified, payload)
  assert.equal(res.protected.get(1), alg.id)
})(passes)

export const structure_verified_but_not_the_signature = tests_for(async ({ verify, u8, alg, payload, signed }) => {
  const res = await verify(spy(alg, signed, () => true), null, u8)
  assert.expect(res.verified, payload)
})(NO_CRYPTO)

export const rejected = tests_for(async ({ verify, u8, alg, jwk, aad }, p) => {
  await rejects(verify(alg, await alg.key(jwk), u8, { aad }), FAILS[p])
})(fails)

export const refused_as_alg_is_not_protected = tests_for(async ({ verify, u8, alg, jwk, aad }) => {
  const err = await rejects(verify(alg, await alg.key(jwk), u8, { aad }), 'RangeError')
  assert.equal(err.message, 'cose: unexpected alg')
})(ALG_UNPROTECTED)

// Those with only the headers that `cose_mac0` writes; signatures of ECDSA are never the same twice
export const created_the_same = tests_for(async ({ u8, alg, jwk, payload }) => {
  assert.bytes(await cose_mac0(alg, await alg.key(jwk), payload), assert.hex(u8))
})(passes.filter(p => { const m = examples[p].input.mac0; return m && !m.unprotected && !m.countersign && !m.countersign0 }))

export const written_back_the_same = tests_for(({ u8, rtag, tag, n }) => {
  const z = decode_with(r_any_std, u8), untagged = !(z instanceof Tag)
  if (!untagged) assert.equal(z.tag, n)
  const again = flat_bytes(tag(rtag(untagged ? z : z.body), encode.enc))
  assert.bytes(untagged ? again.subarray(1) : again, assert.hex(u8))
})(passes)

export const coverage = {
  'every example is accounted for'() {
    assert.equal(Object.keys(examples).length, 47)
    for (const p of [...fails, ...ALG_UNPROTECTED, ...NO_CRYPTO]) assert.ok(examples[p], p)
    assert.equal(passes.length, 47 - 14 - 4 - 2)
  },
}
