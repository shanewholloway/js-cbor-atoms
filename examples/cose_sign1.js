// COSE_Sign1 (RFC 9052 §4.2) with Ed25519: one signer, public-key verifiable.
//
//     node examples/cose_sign1.js      # or: deno run, bun
import { cose_sign1, cose_verify1 } from 'cbor-atoms/cose/tag_18_COSE_Sign1.js'

const { subtle } = globalThis.crypto

// The algorithm: the `id`, `sign` and `verify` that the library needs, over WebCrypto.
// WebCrypto throws for a key of another algorithm.
export const Ed25519 = {
  id: -19, // RFC 9864 §2.2; replaces the deprecated -8 (EdDSA)
  generateKey: () => subtle.generateKey('Ed25519', false, ['sign', 'verify']),
  sign: (key, data) => subtle.sign('Ed25519', key, data),
  verify: (key, signature, data) => subtle.verify('Ed25519', key, signature, data),
}


if (import.meta.main) {
  let { privateKey, publicKey } = await Ed25519.generateKey()
  let kid = new TextEncoder().encode('example-signing-key')
  let payload = crypto.getRandomValues(new Uint8Array(32))

  let message = await cose_sign1(Ed25519, privateKey, payload, { kid })
  console.log('payload    ', payload.toHex())
  console.log('COSE_Sign1 ', message.toHex())

  let { verified } = await cose_verify1(Ed25519, publicKey, message)
  console.log('verified   ', verified.toHex() === payload.toHex())

  message[message.length-1] ^= 1 // flip one bit of the signature
  await cose_verify1(Ed25519, publicKey, message).then(
    () => { throw new Error('tampered message was accepted') },
    err => console.log('tampered   ', err.name))
}
