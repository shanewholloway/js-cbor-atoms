// COSE_Key with the cryptography of the runtime: real keys of every type that it supports,
// the keys of the RFCs and of the examples of the COSE working group, and one as WebAuthn
// gives. What a converted key is good for is always checked against the original key.
import examples from '../vectors/cose_examples.json' with {type: 'json'}
import * as assert from '../assert.js'
import { skip } from '../harness.js'
import { cat, from_hex, hex_bytes, array, map } from '../cbor.js'
import { flat_bytes, bytes, int } from '../../src/encoder_core.js'
import { cbor_cursor, decode_with, r_any, r_any_std, r_any_basic } from '../../src/decoder.js'
import { cose_sign1, cose_verify1 } from '../../src/cose/tag_18_COSE_Sign1.js'
import { cose_mac0, cose_verify_mac0 } from '../../src/cose/tag_17_COSE_Mac0.js'
import { jwk_from_cose_key, jwks_from_cose_key_set, cose_key_from_jwk } from '../../src/cose/cose_key.js'

const { subtle } = globalThis.crypto
const utf8 = s => new TextEncoder().encode(s)
const DATA = utf8('what is signed'), SECRET = { secret: true }
const rejects = async promise => {
  try { await promise } catch (err) { return err }
  assert.fail('expected a rejection')
}


//////////////////////////////////////////////////////
// Real keys

/** Signs with the first key, and verifies with the second, as whole messages. */
const signs = (id, params) => async (a, b) => {
  const alg = { id, sign: (key, data) => subtle.sign(params, key, data), verify: (key, sig, data) => subtle.verify(params, key, sig, data) }
  const [create, verify] = a.type === 'secret' ? [cose_mac0, cose_verify_mac0] : [cose_sign1, cose_verify1]
  const u8 = await create(alg, a, DATA)
  assert.expect((await verify(alg, b, u8)).verified, DATA)
  u8[u8.length - 1] ^= 1
  assert.equal((await rejects(verify(alg, b, u8))).name, 'COSE_VerifyError')
}
const encrypts = params => async (a, b) => { // `b` encrypts, as it may be public
  const u8 = await subtle.encrypt(params, b, DATA)
  assert.expect(new Uint8Array(await subtle.decrypt(params, a, u8)), DATA)
}
const derives = name => async (a, b) => { // the same secret, from either side
  const other = await subtle.generateKey(a.algorithm, true, ['deriveBits'])
  const [x, y] = await Promise.all([[a, other.publicKey], [other.privateKey, b]].map(([key, pub]) =>
    subtle.deriveBits({ name, public: pub }, key, 256)))
  assert.bytes(new Uint8Array(x), assert.hex(new Uint8Array(y)))
}
const RSA = { modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1), hash: 'SHA-256' }
const SIGN = ['sign', 'verify'], DERIVE = ['deriveBits'], CRYPT = ['encrypt', 'decrypt']

// [algorithm, usages, COSE alg, how a pair of keys is tried]
const ALGS = {
  Ed25519: ['Ed25519', SIGN, -19, signs(-19, 'Ed25519')],
  Ed448: ['Ed448', SIGN, -53, signs(-53, 'Ed448')],
  X25519: ['X25519', DERIVE, undefined, derives('X25519')],
  X448: ['X448', DERIVE, undefined, derives('X448')],
  ...Object.fromEntries([['P-256', 256, -7], ['P-384', 384, -35], ['P-521', 512, -36]].flatMap(([namedCurve, bits, id]) => [
    [`${namedCurve}, ECDSA`, [{ name: 'ECDSA', namedCurve }, SIGN, id, signs(id, { name: 'ECDSA', hash: `SHA-${bits}` })]],
    [`${namedCurve}, ECDH`, [{ name: 'ECDH', namedCurve }, DERIVE, -25, derives('ECDH')]],
  ])),
  'RSA, PKCS1-v1_5': [{ name: 'RSASSA-PKCS1-v1_5', ...RSA }, SIGN, -257, signs(-257, 'RSASSA-PKCS1-v1_5')],
  'RSA, PSS': [{ name: 'RSA-PSS', ...RSA }, SIGN, -37, signs(-37, { name: 'RSA-PSS', saltLength: 32 })],
  'RSA, OAEP': [{ name: 'RSA-OAEP', ...RSA }, CRYPT, -41, encrypts({ name: 'RSA-OAEP' })],
  'Symmetric, HMAC': [{ name: 'HMAC', hash: 'SHA-256' }, SIGN, 5, signs(5, 'HMAC')],
  'Symmetric, AES-GCM': [{ name: 'AES-GCM', length: 256 }, CRYPT, 3, encrypts({ name: 'AES-GCM', iv: new Uint8Array(12) })],
}

const CONVERTED = ['kty', 'crv', 'x', 'y', 'n', 'e', 'd', 'p', 'q', 'dp', 'dq', 'qi', 'k', 'key_ops']

/** To a COSE_Key and back, as bytes, with each reader; then imported. */
async function convert(key, id) {
  const exported = await subtle.exportKey('jwk', key), is_secret = key.type !== 'public'
  const kid = utf8('k1'), { alg: _, ...jwk } = exported
  const write = options => flat_bytes(cose_key_from_jwk(jwk, { kid, alg: id, ...options }))
  if (is_secret) assert.equal(assert.throws(write).message, 'cose: key holds a secret')
  const u8 = write(is_secret ? SECRET : {})

  let res
  for (const r of [r_any, r_any_std, r_any_basic]) {
    const z = decode_with(r, u8)
    if (is_secret) assert.equal(assert.throws(() => jwk_from_cose_key(z)).message, 'cose: key holds a secret')
    res = jwk_from_cose_key(z, is_secret ? SECRET : {})
    assert.expect(res.kid, kid)
    assert.equal(res.alg, id)
    const want = CONVERTED.filter(k => k in exported)
    assert.equal(Object.keys(res.jwk).sort().join(), [...want].sort().join())
    for (const k of want) assert.expect(res.jwk[k], exported[k])
  }
  return subtle.importKey('jwk', res.jwk, key.algorithm, true, key.usages)
}

/** Keys of each algorithm, or null where the runtime does not support it. */
const generated = Object.fromEntries(await Promise.all(Object.entries(ALGS).map(async ([name, [alg, usages]]) => {
  try {
    const key = await subtle.generateKey(alg, true, usages)
    return [name, key.publicKey ? [key.privateKey, key.publicKey] : [key, key]]
  } catch (err) {
    if (err.name !== 'NotSupportedError') throw err
    return [name, null]
  }
})))

export const real_keys = Object.fromEntries(Object.entries(ALGS).map(([name, [, , id, attempt]]) => {
  if (!generated[name]) return [name, skip('not supported by this runtime')]
  return [name, async () => {
    const [a, b] = generated[name], a2 = await convert(a, id), b2 = await convert(b, id)
    await attempt(a, b)
    await attempt(a2, b)
    await attempt(a, b2)
    await attempt(a2, b2)
  }]
}))

export const key_ops_are_enforced_by_the_import = {
  async 'for a public key'() {
    const jwk = await subtle.exportKey('jwk', generated['P-256, ECDSA'][1]), alg = { name: 'ECDSA', namedCurve: 'P-256' }
    const of_ops = ops => jwk_from_cose_key(decode_with(r_any, flat_bytes(cose_key_from_jwk({ ...jwk, alg: undefined, key_ops: ops })))).jwk
    await subtle.importKey('jwk', of_ops(['verify']), alg, false, ['verify'])
    await rejects(subtle.importKey('jwk', of_ops(['encrypt']), alg, false, ['verify']))
    await rejects(subtle.importKey('jwk', of_ops([]), alg, false, ['verify']))
  },
  async 'for a MAC key that may only verify'() {
    const { jwk } = jwk_from_cose_key(new Map([[1, 4], [4, [10]], [-1, new Uint8Array(32).fill(7)]]), SECRET)
    const load = ops => subtle.importKey('jwk', jwk, { name: 'HMAC', hash: 'SHA-256' }, false, ops)
    await load(['verify'])
    await rejects(load(['sign']))
  },
}


//////////////////////////////////////////////////////
// The key sets of RFC 9052 Appendix C.7, which are the same in RFC 8152

const h = from_hex
const MERIADOC = [[-1, 1], [-2, h('65eda5a12577c2bae829437fe338701a10aaa375e1bb5b5de108de439c08551d')], [-3, h('1e52ed75701163f7f9e40ddf9f341b3dc9ba860af7e0ca7ca7e9eecd0084d19c')]]
const ELEVEN = [[-1, 1], [-2, h('bac5b11cad8f99f9c72b05cf4b9e26d244dc189f745228255a219a86d6a09eff')], [-3, h('20138bf82dc1b6d562be0fa54ab7804a3a64b6d72ccfed6b6fb6ed28bbfc117e')]]
const BILBO = [
  [-1, 3],
  [-2, h('0072992cb3ac08ecf3e5c63dedec0d51a8c1f79ef2f82f94f3c737bf5de7986671eac625fe8257bbd0394644caaa3aaf8f27a4585fbbcad0f2457620085e5c8f42ad')],
  [-3, h('01dca6947bce88bc5790485ac97427342bc35f887d86d65a089377e247e60baa55e4e8501e2ada5724ac51d6909008033ebc10ac999b9d7f5cc2519f3fe1ea1d9475')],
]
const PEREGRIN = [[-1, 1], [-2, h('98f50a4ff6c05861c8860d13a638ea56c3f5ad7590bbfbf054e1c7b4d91d6280')], [-3, h('f01400b089867804b8e9fc96c3932161f1934f4223069170d924b7e03bf822bb')]]
const kid = s => [2, utf8(s)]
const named = { meriadoc: kid('meriadoc.brandybuck@buckland.example'), eleven: kid('11'), bilbo: kid('bilbo.baggins@hobbiton.example'), peregrin: kid('peregrin.took@tuckborough.example') }
const PUBLIC_SET = [ // C.7.1
  [...MERIADOC, [1, 2], named.meriadoc], [...ELEVEN, [1, 2], named.eleven], [...BILBO, [1, 2], named.bilbo], [...PEREGRIN, [1, 2], named.peregrin],
]
const OUR_SECRET = '849b57219dae48de646d07dbb533566e976686457c1491be3a76dcea6c427188'
const PRIVATE_SET = [ // C.7.2
  [[1, 2], named.meriadoc, ...MERIADOC, [-4, h('aff907c99f9ad3aae6c4cdf21122bce2bd68b5283e6907154ad911840fa208cf')]],
  [[1, 2], named.eleven, ...ELEVEN, [-4, h('57c92077664146e876760c9520d054aa93c3afb04e306705db6090308507b4d3')]],
  [[1, 2], named.bilbo, ...BILBO, [-4, h('00085138ddabf5ca975f5860f91a08e91d6d5f9a76ad4018766a476680b55cd339e8ab6c72b5facdb2a2a50ac25bd086647dd3e2e6e99e84ca2c3609fdf177feb26d')]],
  [[1, 4], kid('our-secret'), [-1, h(OUR_SECRET)]],
  [[1, 2], [-1, 1], named.peregrin, ...PEREGRIN.slice(1), [-4, h('02d1f7e6f26c43d4868d87ceb2353161740aacf1f7163647984b522a848df1c3')]],
  [[1, 4], kid('our-secret2'), [-1, h('849b5786457c1491be3a76dcea6c4271')]],
  [[1, 4], kid('018c0ae5-4d9b-471b-bfd6-eef314bc7037'), [-1, h(OUR_SECRET)]],
]
const encoded = pairs => map(...pairs.flat().map(v => cat(typeof v === 'number' ? int(v) : bytes(v))))
const same_key = (got, pairs) => // written in another order, so compared by label
  assert.expect([...decode_with(r_any_basic, got)].sort((a, b) => a[0] - b[0]), [...pairs].sort((a, b) => a[0] - b[0]))
const ec = jwk => ({ name: 'ECDSA', namedCurve: jwk.crv })

export const keys_of_RFC_9052 = {
  async 'public keys'() {
    const u8 = array(...PUBLIC_SET.map(encoded))
    assert.equal(u8.length, 481) // as the RFC says
    const keys = jwks_from_cose_key_set(decode_with(r_any, u8))
    assert.equal(keys.length, 4)
    for (const [i, { jwk, kid }] of keys.entries()) {
      await subtle.importKey('jwk', jwk, ec(jwk), false, ['verify'])
      same_key(flat_bytes(cose_key_from_jwk(jwk, { kid })), PUBLIC_SET[i])
    }
  },
  async 'private keys'() {
    const u8 = array(...PRIVATE_SET.map(encoded))
    assert.equal(u8.length, 816)
    for (const r of [r_any, r_any_std, r_any_basic]) assert.throws(() => jwks_from_cose_key_set(decode_with(r, u8)), RangeError)
    const keys = jwks_from_cose_key_set(decode_with(r_any, u8), SECRET)
    assert.equal(keys.length, 7)
    for (const [i, { jwk, kid }] of keys.entries()) {
      await (jwk.k ? subtle.importKey('jwk', jwk, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
        : subtle.importKey('jwk', jwk, ec(jwk), false, ['sign']))
      same_key(flat_bytes(cose_key_from_jwk(jwk, { kid, ...SECRET })), PRIVATE_SET[i])
    }
  },
  async 'key "11" verifies the message of C.2.1, found by its kid'() {
    const u8 = from_hex(examples['RFC8152/Appendix_C_2_1.json'].output.cbor)
    const { jwk } = jwks_from_cose_key_set(decode_with(r_any, array(...PUBLIC_SET.map(encoded)))).find(k => assert.hex(k.kid) === '3131')
    const key = await subtle.importKey('jwk', jwk, ec(jwk), false, ['verify'])
    const ES256 = { id: -7, verify: (key, sig, data) => subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, data) }
    assert.expect((await cose_verify1(ES256, key, u8)).verified, utf8('This is the content.'))
  },
}


//////////////////////////////////////////////////////
// The keys in the examples of the COSE working group

const b64url = u8 => u8.toBase64({ alphabet: 'base64url', omitPadding: true })
/** A real JWK from one of theirs, which may have fields in hex, and other members. */
function jwk_of(key) {
  const jwk = {}
  for (const k of ['kty', 'crv', 'x', 'y', 'd', 'k'])
    if (key[k + '_hex'] || key[k]) jwk[k] = key[k + '_hex'] ? b64url(from_hex(key[k + '_hex'])) : key[k]
  return jwk
}
const example_keys = new Map(Object.entries(examples).flatMap(([p, { input }]) => {
  const msg = input.sign0 ?? input.mac0 ?? input.mac, key = msg.key ?? msg.recipients[0].key
  return key.kty === 'HSS-LMS' ? [] : [[JSON.stringify(jwk_of(key)), p]]
}).reverse()) // each key once, by the first example with it

const ECDSA = { 'P-256': [-7, 256], 'P-384': [-35, 384], 'P-521': [-36, 512] }
export const keys_of_the_examples = {
  ...Object.fromEntries([...example_keys].map(([json, p]) => [p, () => {
    const jwk = JSON.parse(json), z = decode_with(r_any, flat_bytes(cose_key_from_jwk(jwk, SECRET)))
    assert.throws(() => cose_key_from_jwk(jwk), RangeError)
    assert.throws(() => jwk_from_cose_key(z), RangeError)
    assert.expect(jwk_from_cose_key(z, SECRET), { jwk, kid: undefined, alg: undefined })
  }])),
  'are all of these kinds'() {
    const kinds = [...example_keys.keys()].map(s => JSON.parse(s)).map(k => k.crv ?? k.kty)
    assert.equal([...new Set(kinds)].sort().join(), 'Ed25519,Ed448,P-256,P-384,P-521,oct')
  },
  async 'verify their messages, once converted'() {
    let count = 0
    for (const p of Object.keys(examples).filter(p => /ecdsa-sig-0[1-3]|eddsa-sig-01|sign-pass-0[23]|CWT.A_3/.test(p))) {
      const { input, output } = examples[p], { d, ...jwk } = jwk_of(input.sign0.key)
      const back = jwk_from_cose_key(decode_with(r_any, flat_bytes(cose_key_from_jwk(jwk)))).jwk
      const [id, bits] = ECDSA[jwk.crv] ?? [-8]
      const params = bits ? { name: 'ECDSA', hash: `SHA-${input.sign0.alg === 'ES512' ? 512 : bits}` } : 'Ed25519'
      const key = await subtle.importKey('jwk', back, bits ? ec(back) : 'Ed25519', false, ['verify'])
      const aad = input.sign0.external && from_hex(input.sign0.external)
      const { verified } = await cose_verify1({ id, verify: (key, sig, data) => subtle.verify(params, key, sig, data) }, key, from_hex(output.cbor), { aad })
      assert.ok(verified.length)
      count++
    }
    assert.equal(count, 7)
  },
}


//////////////////////////////////////////////////////
// WebAuthn: a COSE_Key inside the authenticator data, with more after it

export const webauthn = {
  async 'an ES256 credential, followed by extensions'() {
    const [privateKey, publicKey] = generated['P-256, ECDSA']
    const raw = new Uint8Array(await subtle.exportKey('raw', publicKey)) // 04, x, y
    const cose = cat(0xa5, 1, 2, 3, 0x26, 0x20, 1, 0x21, hex_bytes(assert.hex(raw.subarray(1, 33))), 0x22, hex_bytes(assert.hex(raw.subarray(33))))
    const id = new Uint8Array(16).fill(5), rp_hash = new Uint8Array(32).fill(6)
    // hash, flags with AT and ED, counter, AAGUID, length of the id, the id; then CBOR
    const auth_data = cat(rp_hash, 0xc5, 0, 0, 0, 1, new Uint8Array(16), 0, id.length, id, cose, map(cat(0x61, 0x61), 0xf5))

    const c = cbor_cursor(auth_data, 55 + id.length)
    const { jwk, kid, alg } = jwk_from_cose_key(r_any_std(c))
    assert.expect(r_any_std(c), new Map([['a', true]]))
    assert.equal(alg, -7)
    assert.equal(kid, undefined)
    const key = await subtle.importKey('jwk', jwk, ec(jwk), false, ['verify'])

    const params = { name: 'ECDSA', hash: 'SHA-256' }, signed = cat(auth_data, new Uint8Array(32).fill(8))
    assert.ok(await subtle.verify(params, key, await subtle.sign(params, privateKey, signed), signed))
    assert.bytes(cose_key_from_jwk(jwk, { alg }), assert.hex(cose))
  },
}
