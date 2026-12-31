// Properties of tag_16_COSE_Encrypt0.js, with the AES-GCM of the runtime: round trips, that any
// change is noticed, and that nothing but a message gets through.
import * as fc from 'fast-check'
import * as assert from '../assert.js'
import { decode_with, r_any_std } from '../../src/decoder.js'
import { rtag_cose_encrypt0, cose_encrypt0, cose_decrypt0 } from '../../src/cose/tag_16_COSE_Encrypt0.js'

const prop = (...args) => async () => fc.assert(fc.asyncProperty(...args))

const { subtle } = globalThis.crypto
const params = ({ iv, aad }) => ({ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 })
const alg_of = id => ({
  id, iv_length: 12,
  encrypt: (key, data, z) => subtle.encrypt(params(z), key, data),
  decrypt: (key, data, z) => subtle.decrypt(params(z), key, data),
})
const key = await subtle.generateKey({ name: 'AES-GCM', length: 128 }, false, ['encrypt', 'decrypt'])

const u8_of = (minLength, maxLength = minLength) => fc.uint8Array({ minLength, maxLength })
const maybe = arb => fc.option(arb, { nil: undefined })
const alg = fc.oneof(fc.integer({ min: -65528 }), fc.string({ unit: 'grapheme' })).map(alg_of)
const options = fc.record({ kid: maybe(u8_of(0, 40)), aad: maybe(u8_of(0, 300)) })
const iv = fc.option(fc.oneof(u8_of(12), u8_of(12).map(u8 => () => u8), u8_of(12).map(u8 => async () => u8)))

const name_of_error = async promise => { try { await promise } catch (err) { return err.name } }

export const round_trips = {
  'any content, alg, iv, kid and aad': prop(alg, u8_of(0, 300), iv, options, fc.boolean(), async (alg, payload, iv, { kid, aad }, untagged) => {
    const u8 = await cose_encrypt0(alg, key, payload, { iv, kid, aad })
    const res = await cose_decrypt0(alg, key, untagged ? u8.subarray(1) : u8, { aad })
    assert.expect(res.verified, payload)
    assert.expect([...res.protected], [[1, alg.id]])
    const sent = res.unprotected.get(5)
    if (iv) assert.expect(sent, typeof iv === 'function' ? await iv() : iv)
    assert.expect([...res.unprotected], [...(kid ? [[4, kid]] : []), [5, sent]])
  }),
  'detached': prop(alg, u8_of(0, 300), options, async (alg, payload, { kid, aad }) => {
    const { message, ciphertext } = await cose_encrypt0(alg, key, payload, { kid, aad, detached: true })
    assert.equal(rtag_cose_encrypt0(decode_with(r_any_std, message).body).ciphertext, null)
    assert.expect((await cose_decrypt0(alg, key, message, { aad, ciphertext })).verified, payload)
  }),
}

const ERRORS = ['COSE_VerifyError', 'SyntaxError', 'TypeError', 'RangeError']
export const anything_else = {
  'any changed byte throws': prop(u8_of(0, 60), u8_of(0, 20), fc.nat(), fc.integer({ min: 1, max: 255 }), async (payload, aad, at, change) => {
    const alg = alg_of(1), u8 = await cose_encrypt0(alg, key, payload, { aad })
    u8[at % u8.length] ^= change
    assert.ok(ERRORS.includes(await name_of_error(cose_decrypt0(alg, key, u8, { aad }))))
  }),
  'any bytes throw one of the errors': prop(u8_of(0, 60), async u8 => {
    assert.ok(ERRORS.includes(await name_of_error(cose_decrypt0(alg_of(1), key, u8))))
  }),
}
