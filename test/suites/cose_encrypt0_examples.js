// COSE_Encrypt0 against the published examples of the COSE working group, with the
// cryptography of the runtime. See scripts/fetch-test-vectors.mjs for where they are from.
//
// Every example must be accounted for here, so a refreshed file with new ones fails loudly.
import examples from '../vectors/cose_encrypt0_examples.json' with {type: 'json'}
import * as assert from '../assert.js'
import { cat, from_hex, utf8_text } from '../cbor.js'
import { encode, flat_bytes } from '../../src/encoder_core.js'
import { decode_with, r_any_std } from '../../src/decoder_core.js'
import { tag_cose_encrypt0, rtag_cose_encrypt0, cose_encrypt0, cose_decrypt0 } from '../../src/cose/tag_16_COSE_Encrypt0.js'

// Examples of what is refused on purpose: there, only the unprotected headers have an `alg`
const ALG_UNPROTECTED = ['encrypted-tests/enc-pass-01.json', 'encrypted-tests/enc-pass-03.json']
// and there, only a part of the IV is in the message
const PARTIAL_IV = ['RFC8152/Appendix_C_4_2.json']
// WebCrypto has no such algorithm everywhere, so the message is not decrypted; only that the
// right algorithm is given the right bytes
const NO_CRYPTO = ['chacha-poly-examples/chacha-poly-enc-01.json']

// Examples that must fail: how
const FAILS = {
  'aes-gcm-examples/aes-gcm-enc-04.json': 'COSE_VerifyError', // another authentication tag
  'encrypted-tests/enc-fail-02.json': 'COSE_VerifyError',
  'encrypted-tests/enc-fail-06.json': 'COSE_VerifyError', // protected header added
  'encrypted-tests/enc-fail-07.json': 'COSE_VerifyError', // protected header removed
  'encrypted-tests/enc-fail-03.json': 'RangeError', // another alg
  'encrypted-tests/enc-fail-04.json': 'RangeError',
  'encrypted-tests/enc-fail-01.json': 'TypeError', // another tag
}


//////////////////////////////////////////////////////
// Algorithms, by their name in the examples

const { subtle } = globalThis.crypto
const raw_key = jwk => jwk.k_hex ? from_hex(jwk.k_hex) : Uint8Array.fromBase64(jwk.k, { alphabet: 'base64url' })

const gcm = id => {
  const params = ({ iv, aad }) => ({ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 })
  return {
    id, iv_length: 12,
    key: raw => subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']),
    encrypt: (key, data, z) => subtle.encrypt(params(z), key, data),
    decrypt: (key, data, z) => subtle.decrypt(params(z), key, data),
  }
}
// AES-CCM, RFC 3610, which WebCrypto lacks: a MAC with AES-CBC, then AES-CTR over MAC and data.
// `L` and `M` are the sizes of the length and of the MAC, in bytes
const ccm = (id, L, M) => {
  const zeros = n => new Uint8Array(n), pad = u8 => cat(u8, zeros(-u8.length & 15))
  const ctr = async ([, key], iv, u8) => new Uint8Array(await subtle.encrypt(
    { name: 'AES-CTR', counter: cat(L - 1, iv, zeros(L)), length: 128 }, key, u8))
  async function mac([key], data, { iv, aad }) {
    const len = zeros(L)
    new DataView(len.buffer).setUint16(L - 2, data.length)
    const blocks = cat(64 + 8 * (M - 2) / 2 + L - 1, iv, len, pad(cat(aad.length >> 8, aad.length & 255, aad)), pad(data))
    const all = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv: zeros(16) }, key, blocks))
    return all.slice(blocks.length - 16, blocks.length) // without the block of padding
  }
  return {
    id, iv_length: 15 - L,
    key: raw => Promise.all(['AES-CBC', 'AES-CTR'].map(name => subtle.importKey('raw', raw, name, false, ['encrypt']))),
    async encrypt(keys, data, z) {
      const u8 = await ctr(keys, z.iv, cat(await mac(keys, data, z), data))
      return cat(u8.subarray(16), u8.subarray(0, M))
    },
    async decrypt(keys, u8, z) {
      const got = u8.subarray(-M), all = await ctr(keys, z.iv, cat(got, zeros(16 - M), u8.subarray(0, -M)))
      const data = all.slice(16)
      if (assert.hex(all.slice(0, M)) !== assert.hex((await mac(keys, data, z)).slice(0, M))) throw new Error('mac')
      return data
    },
  }
}
const ALGS = {
  A128GCM: gcm(1), A192GCM: gcm(2), A256GCM: gcm(3),
  'AES-CCM-16-128/64': ccm(10, 2, 8), 'AES-CCM-16-256/64': ccm(11, 2, 8),
  'AES-CCM-64-128/64': ccm(12, 8, 8), 'AES-CCM-64-256/64': ccm(13, 8, 8),
  'AES-CCM-16-128/128': ccm(30, 2, 16), 'AES-CCM-16-256/128': ccm(31, 2, 16),
  'AES-CCM-64-128/128': ccm(32, 8, 16), 'AES-CCM-64-256/128': ccm(33, 8, 16),
  'ChaCha-Poly1305': { id: 24, iv_length: 12 },
}

// Chromium has no AES with 192 bits
const has_aes_192 = await gcm(2).key(new Uint8Array(24)).then(() => true, () => false)


//////////////////////////////////////////////////////
// The examples

function parse({ input, intermediates, output }) {
  const msg = input.encrypted
  return {
    u8: from_hex(output.cbor),
    alg: ALGS[msg.protected?.alg ?? msg.unprotected.alg],
    raw: raw_key(msg.recipients[0].key),
    aad: msg.external === undefined ? undefined : from_hex(msg.external),
    iv: input.rng_stream && from_hex(input.rng_stream[0]),
    payload: input.plaintext_hex ? from_hex(input.plaintext_hex) : new TextEncoder().encode(input.plaintext),
    // One has the context 'Encrypt1' there, of an old draft; its message was made with 'Encrypt0'
    enc_structure: intermediates.AAD_hex.toLowerCase().replace(assert.hex(utf8_text('Encrypt1')), assert.hex(utf8_text('Encrypt0'))),
  }
}
const rejects = async (promise, name, message) => {
  let err
  try { await promise } catch (e) { err = e }
  assert.equal(err?.name, name)
  if (message) assert.equal(err.message, message)
}
const tests_for = fn => paths => Object.fromEntries(paths.map(p => [p, () => fn(parse(examples[p]), p)]))

const fails = Object.keys(FAILS)
const passes = Object.keys(examples).filter(p => ![...fails, ...ALG_UNPROTECTED, ...PARTIAL_IV, ...NO_CRYPTO].includes(p))
const needs_192 = p => examples[p].input.encrypted.protected?.alg === 'A192GCM'
const with_crypto = passes.filter(p => has_aes_192 || !needs_192(p))
const without = [...NO_CRYPTO, ...passes.filter(p => !with_crypto.includes(p))]

/** Checks what `decrypt` is given; and decrypts with it, or else gives `payload`. */
const spy = ({ alg, iv, enc_structure, payload }, decrypts) => ({
  id: alg.id, iv_length: alg.iv_length, calls: 0,
  async decrypt(key, data, z) {
    this.calls++
    this.seen = [z.iv, z.aad].map(assert.hex).join()
    this.expected = [assert.hex(iv), enc_structure].join()
    return decrypts ? alg.decrypt(key, data, z) : payload
  },
})

export const verified = tests_for(async z => {
  const alg = spy(z, true), res = await cose_decrypt0(alg, await z.alg.key(z.raw), z.u8, { aad: z.aad })
  assert.equal(alg.seen, alg.expected)
  assert.expect(res.verified, z.payload)
  assert.equal(res.protected.get(1), alg.id)
})(with_crypto)

export const structure_read_but_not_decrypted = tests_for(async z => {
  const alg = spy(z, false), res = await cose_decrypt0(alg, null, z.u8)
  assert.equal(alg.seen, alg.expected)
  assert.expect(res.verified, z.payload)
})(without)

export const rejected = tests_for(async ({ u8, alg, raw, aad }, p) => {
  await rejects(cose_decrypt0(alg, await alg.key(raw), u8, { aad }), FAILS[p])
})(fails)

export const refused_as_alg_is_not_protected = tests_for(async ({ u8, alg, raw, aad }) => {
  await rejects(cose_decrypt0(alg, await alg.key(raw), u8, { aad }), 'RangeError', 'cose: unexpected alg')
})(ALG_UNPROTECTED)

export const refused_as_the_iv_is_partial = tests_for(async ({ u8, alg, raw, aad }) => {
  await rejects(cose_decrypt0(alg, await alg.key(raw), u8, { aad }), 'RangeError', 'cose: Partial IV is not supported')
})(PARTIAL_IV)

// Those with only the headers that `cose_encrypt0` writes
export const created_the_same = tests_for(async ({ u8, alg, raw, iv, aad, payload }) => {
  assert.bytes(await cose_encrypt0(alg, await alg.key(raw), payload, { iv, aad }), assert.hex(u8))
})(with_crypto.filter(p => !p.startsWith('countersign')))

export const written_back_the_same = tests_for(({ u8 }) => {
  const z = decode_with(r_any_std, u8)
  assert.equal(z[1], 16)
  assert.bytes(flat_bytes(tag_cose_encrypt0(rtag_cose_encrypt0(z[2]), encode.enc)), assert.hex(u8))
})([...passes, ...PARTIAL_IV, ...NO_CRYPTO])

export const coverage = {
  'every example is accounted for'() {
    assert.equal(Object.keys(examples).length, 30)
    for (const p of [...fails, ...ALG_UNPROTECTED, ...PARTIAL_IV, ...NO_CRYPTO]) assert.ok(examples[p], p)
    assert.equal(passes.length, 30 - 7 - 2 - 1 - 1)
  },
}
