// COSE_Sign1 (RFC 9052 §4.2) with Ed25519: one signer, public-key verifiable.
//
//     node examples/cose_sign1.js      # or: deno run, bun
//
//     COSE_Sign1 = 18([ protected: bstr, unprotected: map, payload: bstr, signature: bstr ])
import { u8_flat, h_arr, bstr, tstr, int, map, map2, tag } from 'cbor-atoms/encoder_core.js'
import decode from 'cbor-atoms/decoder.js'

const { subtle } = globalThis.crypto
const TAG_SIGN1 = 18
const HDR_ALG = 1, HDR_CRIT = 2, HDR_KID = 4 // header labels, RFC 9052 §3.1
const ALG_ED25519 = -19 // RFC 9864 §2.2; replaces the deprecated -8 (EdDSA)

const NO_AAD = new Uint8Array(0)

// The bytes actually signed. Never transmitted: the verifier rebuilds them.
const sig_structure = (protected_hdr, aad, payload) =>
  u8_flat(h_arr({length: 4}),
    tstr('Signature1'), bstr(protected_hdr), bstr(aad), bstr(payload))

export async function cose_sign1(privateKey, kid, payload, aad=NO_AAD) {
  // Serialized once: these exact bytes are both signed and sent.
  let protected_hdr = u8_flat(map([[HDR_ALG, ALG_ED25519]], int))
  let signature = new Uint8Array(await subtle.sign('Ed25519', privateKey,
    sig_structure(protected_hdr, aad, payload)))

  return u8_flat(tag(TAG_SIGN1), h_arr({length: 4}),
    bstr(protected_hdr),
    map2([[HDR_KID, kid]], int, bstr), // a lookup hint, not authenticated
    bstr(payload),
    bstr(signature))
}

// Returns the payload, or throws if it is not authentic.
export async function cose_verify1(publicKey, message, aad=NO_AAD) {
  let [kind, n, body] = decode(message)
  if ('tag' !== kind || TAG_SIGN1 !== n || 4 !== body?.length)
    throw new TypeError('not a tagged COSE_Sign1')
  let [protected_hdr, , payload, signature] = body

  // The verifier chooses the algorithm; the message only gets to agree.
  let hdr = decode(protected_hdr)
  if (ALG_ED25519 !== hdr.get(HDR_ALG)) throw new Error('unexpected algorithm')
  if (hdr.has(HDR_CRIT)) throw new Error('unsupported critical headers')

  // Use the received header bytes: re-encoding them could change them.
  let ok = await subtle.verify('Ed25519', publicKey, signature,
    sig_structure(protected_hdr, aad, payload))
  if (!ok) throw new Error('invalid signature')
  return payload
}


if (import.meta.main) {
  let { privateKey, publicKey } = await subtle.generateKey('Ed25519', false, ['sign', 'verify'])
  let kid = new TextEncoder().encode('example-signing-key')
  let payload = crypto.getRandomValues(new Uint8Array(32))

  let message = await cose_sign1(privateKey, kid, payload)
  console.log('payload    ', payload.toHex())
  console.log('COSE_Sign1 ', message.toHex())

  let verified = await cose_verify1(publicKey, message)
  console.log('verified   ', verified.toHex() === payload.toHex())

  message[message.length-1] ^= 1 // flip one bit of the signature
  await cose_verify1(publicKey, message).then(
    () => { throw new Error('tampered message was accepted') },
    err => console.log('tampered   ', err.message))
}
