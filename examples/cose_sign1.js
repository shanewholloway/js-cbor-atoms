// COSE_Sign1 (RFC 9052 §4.2) with Ed25519: one signer, public-key verifiable.
//
//     node examples/cose_sign1.js      # or: deno run, bun
//
//     COSE_Sign1 = 18([ protected: bytes, unprotected: map, payload: bytes, signature: bytes ])
import { flat_bytes, h_arr4, bytes, text, int, map, tag } from 'cbor-atoms/encoder_core.js'
import {
  cbor_cursor, r_end, r_tag, rh_arr, r_map, r_int, r_bytes, r_skip,
} from 'cbor-atoms/decoder_core.js'

const { subtle } = globalThis.crypto
const TAG_SIGN1 = 18
const HDR_ALG = 1, HDR_CRIT = 2, HDR_KID = 4 // header labels, RFC 9052 §3.1
const ALG_ED25519 = -19 // RFC 9864 §2.2; replaces the deprecated -8 (EdDSA)

const NO_AAD = new Uint8Array(0)

// The bytes actually signed. Never transmitted: the verifier rebuilds them.
const sig_structure = (protected_hdr, aad, payload) =>
  flat_bytes(h_arr4,
    text('Signature1'), bytes(protected_hdr), bytes(aad), bytes(payload))

export async function cose_sign1(privateKey, kid, payload, aad=NO_AAD) {
  // Serialized once: these exact bytes are both signed and sent.
  let protected_hdr = flat_bytes(map([[HDR_ALG, ALG_ED25519]], int))
  let signature = new Uint8Array(await subtle.sign('Ed25519', privateKey,
    sig_structure(protected_hdr, aad, payload)))

  return flat_bytes(tag(TAG_SIGN1), h_arr4,
    bytes(protected_hdr),
    map([[HDR_KID, kid]], int, bytes), // a lookup hint, not authenticated
    bytes(payload),
    bytes(signature))
}

// Returns the payload, as a view of `message`, or throws if it is not authentic.
export async function cose_verify1(publicKey, message, aad=NO_AAD) {
  // Each of these throws if the message has anything else there.
  let c = cbor_cursor(message)
  r_tag(c, TAG_SIGN1)
  rh_arr(c, 4)
  let protected_hdr = r_bytes(c)
  r_skip(c) // unprotected headers
  let payload = r_bytes(c), signature = r_bytes(c)
  r_end(c)

  // The verifier chooses the algorithm; the message only gets to agree.
  let h = cbor_cursor(protected_hdr)
  let hdr = r_map(h, r_int, (c, label) => HDR_ALG === label ? r_int(c) : r_skip(c))
  r_end(h)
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
