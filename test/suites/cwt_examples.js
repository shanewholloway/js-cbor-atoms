// The examples of RFC 8392 Appendix A, with the cryptography of the runtime.
import * as assert from '../assert.js'
import { from_hex } from '../cbor.js'
import { ccm } from '../aes_ccm.js'
import { flat_bytes } from '../../src/encoder_core.js'
import { decode } from '../../src/decoder.js'
import { jwk_from_cose_key } from '../../src/cose/cose_key.js'
import { cose_encrypt0, cose_decrypt0 } from '../../src/cose/tag_16_COSE_Encrypt0.js'
import { cose_mac0, cose_verify_mac0 } from '../../src/cose/tag_17_COSE_Mac0.js'
import { cose_sign1, cose_verify1 } from '../../src/cose/tag_18_COSE_Sign1.js'
import { cwt_payload, cwt_claims, tag_cwt, untag_cwt } from '../../src/cose/tag_61_CWT.js'

const { subtle } = globalThis.crypto
const h = (...lines) => from_hex(lines.join(''))

// A.1, and A.2.1 to A.2.3
const CLAIMS_SET = h(
  'a70175636f61703a2f2f61732e6578616d706c652e636f6d02656572696b7703',
  '7818636f61703a2f2f6c696768742e6578616d706c652e636f6d041a5612aeb0',
  '051a5610d9f0061a5610d9f007420b71')
const KEY_128 = h(
  'a42050231f4c4d4d3051fdc2ec0a3851d5b3830104024c53796d6d6574726963',
  '313238030a')
const KEY_256 = h(
  'a4205820403697de87af64611c1d32a05dab0fe1fcb715a86ab435f1ec99192d',
  '795693880104024c53796d6d6574726963323536030a')
const KEY_ECDSA = h(
  'a72358206c1382765aec5358f117733d281c1c7bdc39884d04a45a1e6c67c858',
  'bc206c1922582060f7f1a780d8a783bfb7a2dd6b2796e8128dbbcef9d3d168db',
  '9529971a36e7b9215820143329cce7868e416927599cf65a34f3ce2ffda55a7e',
  'ca69ed8919a394d42f0f2001010202524173796d6d6574726963454344534132',
  '35360326')
// A.3 to A.7
const SIGNED = h(
  'd28443a10126a104524173796d6d657472696345434453413235365850a701756',
  '36f61703a2f2f61732e6578616d706c652e636f6d02656572696b77037818636f',
  '61703a2f2f6c696768742e6578616d706c652e636f6d041a5612aeb0051a5610d',
  '9f0061a5610d9f007420b7158405427c1ff28d23fbad1f29c4c7c6a555e601d6f',
  'a29f9179bc3d7438bacaca5acd08c8d4d4f96131680c429a01f85951ecee743a5',
  '2b9b63632c57209120e1c9e30')
const MACED = h(
  'd83dd18443a10104a1044c53796d6d65747269633235365850a70175636f6170',
  '3a2f2f61732e6578616d706c652e636f6d02656572696b77037818636f61703a',
  '2f2f6c696768742e6578616d706c652e636f6d041a5612aeb0051a5610d9f006',
  '1a5610d9f007420b7148093101ef6d789200')
const ENCRYPTED = h(
  'd08343a1010aa2044c53796d6d6574726963313238054d99a0d7846e762c49ff',
  'e8a63e0b5858b918a11fd81e438b7f973d9e2e119bcb22424ba0f38a80f27562',
  'f400ee1d0d6c0fdb559c02421fd384fc2ebe22d7071378b0ea7428fff157444d',
  '45f7e6afcda1aae5f6495830c58627087fc5b4974f319a8707a635dd643b')
const NESTED = h(
  'd08343a1010aa2044c53796d6d6574726963313238054d4a0694c0e69ee6b595',
  '6655c7b258b7f6b0914f993de822cc47e5e57a188d7960b528a747446fe12f0e',
  '7de05650dec74724366763f167a29c002dfd15b34d8993391cf49bc91127f545',
  'dba8703d66f5b7f1ae91237503d371e6333df9708d78c4fb8a8386c8ff09dc49',
  'af768b23179deab78d96490a66d5724fb33900c60799d9872fac6da3bdb89043',
  'd67c2a05414ce331b5b8f1ed8ff7138f45905db2c4d5bc8045ab372bff142631',
  '610a7e0f677b7e9b0bc73adefdcee16d9d5d284c616abeab5d8c291ce0')
const MACED_FLOAT = h(
  'd18443a10104a1044c53796d6d65747269633235364ba106fb41d584367c2000',
  '0048b8816f34c0542892')

const CLAIMS = {
  iss: 'coap://as.example.com', sub: 'erikw', aud: 'coap://light.example.com',
  exp: 1444064944, nbf: 1443944944, iat: 1443944944, cti: h('0b71'),
}
const EXPECTED = { iss: CLAIMS.iss, aud: CLAIMS.aud, now: 1444000000 }
const others = new Map

const ES256 = {
  id: -7,
  sign: (key, data) => subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, data),
  verify: (key, sig, data) => subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, data),
}
const HS256_64 = {
  id: 4,
  sign: async (key, data) => new Uint8Array(await subtle.sign('HMAC', key, data)).slice(0, 8),
  async verify(key, mac, data) { return assert.hex(mac) === assert.hex(await this.sign(key, data)) }, // for tests only: not in constant time
}
async function ecdsa_keys() {
  const { jwk: { d, ...jwk }, alg, kid } = jwk_from_cose_key(decode(KEY_ECDSA), { secret: true })
  assert.equal(alg, ES256.id)
  const load = (jwk, use) => subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, [use])
  return { kid, privateKey: await load({ ...jwk, d }, 'sign'), publicKey: await load(jwk, 'verify') }
}
async function hmac_key() {
  // its `alg` is 10, AES-CCM, by mistake: errata 8655 has 4, HMAC 256/64, as the text says
  const { jwk, kid } = jwk_from_cose_key(decode(KEY_256), { secret: true })
  return { kid, key: await subtle.importKey('jwk', jwk, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']) }
}
async function rejects(promise, name) {
  let err
  try { await promise } catch (e) { err = e }
  assert.equal(err?.name, name)
}

/** AES-CCM-16-64-128, for tests only: WebCrypto does not have it. */
const CCM = ccm(10, 2, 8)
async function ccm_key() {
  const { jwk, alg, kid } = jwk_from_cose_key(decode(KEY_128), { secret: true })
  assert.equal(alg, CCM.id)
  return { kid, key: await CCM.key(Uint8Array.fromBase64(jwk.k, { alphabet: 'base64url' })) }
}

export const appendix_A = {
  'A.1 claims set'() {
    assert.expect(cwt_claims(CLAIMS_SET, EXPECTED), { ...CLAIMS, others })
    assert.bytes(cwt_payload(CLAIMS), assert.hex(CLAIMS_SET))
    assert.equal(assert.throws(() => cwt_claims(CLAIMS_SET, { ...EXPECTED, now: undefined })).name, 'CWT_ExpiredError')
  },
  async 'A.3 signed'() {
    const { publicKey, privateKey, kid } = await ecdsa_keys()
    const res = await cose_verify1(ES256, publicKey, SIGNED)
    assert.expect(res.unprotected.get(4), kid)
    assert.expect(cwt_claims(res.verified, EXPECTED), { ...CLAIMS, others })
    // the same, but for a signature of our own, as those of ECDSA are never the same twice
    const again = await cose_sign1(ES256, privateKey, cwt_payload(CLAIMS), { kid })
    assert.bytes(again.subarray(0, -64), assert.hex(SIGNED.subarray(0, -64)))
    assert.bytes((await cose_verify1(ES256, publicKey, again)).verified, assert.hex(CLAIMS_SET))
  },
  async 'A.4 MACed, with tag 61'() {
    const { key, kid } = await hmac_key()
    const { verified } = await cose_verify_mac0(HS256_64, key, untag_cwt(MACED))
    assert.expect(cwt_claims(verified, EXPECTED), { ...CLAIMS, others })
    assert.bytes(tag_cwt(await cose_mac0(HS256_64, key, cwt_payload(CLAIMS), { kid })), assert.hex(MACED))
    await rejects(cose_verify_mac0(HS256_64, key, MACED), 'TypeError')
  },
  async 'A.5 encrypted'() {
    const { key, kid } = await ccm_key()
    const res = await cose_decrypt0(CCM, key, ENCRYPTED)
    assert.expect(cwt_claims(res.verified, EXPECTED), { ...CLAIMS, others })
    const iv = res.unprotected.get(5)
    assert.bytes(await cose_encrypt0(CCM, key, cwt_payload(CLAIMS), { kid, iv }), assert.hex(ENCRYPTED))
  },
  async 'A.6 nested: signed, then encrypted'() {
    const { key } = await ccm_key(), { publicKey } = await ecdsa_keys()
    const inner = (await cose_decrypt0(CCM, key, NESTED)).verified
    assert.expect(cwt_claims((await cose_verify1(ES256, publicKey, inner)).verified, EXPECTED), { ...CLAIMS, others })
    assert.throws(() => cwt_claims(inner), TypeError) // a message, not claims
  },
  async 'A.7 MACed, with a floating-point value'() {
    const { key, kid } = await hmac_key(), iat = 1443944944.5
    const { verified } = await cose_verify_mac0(HS256_64, key, MACED_FLOAT)
    assert.expect(cwt_claims(verified, { exp: null }), { iat, others })
    assert.equal(assert.throws(() => cwt_claims(verified)).message, 'cwt: exp is missing')
    assert.bytes(await cose_mac0(HS256_64, key, cwt_payload({ iat, exp: null }), { kid }), assert.hex(MACED_FLOAT))
  },
}

export const a_failed_signature_is_another_error = {
  async 'COSE_VerifyError, also for a token that is expired'() {
    const { publicKey } = await ecdsa_keys(), bad = SIGNED.slice()
    bad[bad.length - 1] ^= 1
    await rejects(cose_verify1(ES256, publicKey, bad).then(z => cwt_claims(z.verified)), 'COSE_VerifyError')
    await rejects(cose_verify1(ES256, publicKey, SIGNED).then(z => cwt_claims(z.verified, { aud: CLAIMS.aud })), 'CWT_ExpiredError')
  },
}
