// A signed message. The cryptography is WebCrypto, and the library only makes what is signed
import { cose_sign1, cose_verify1 } from 'cbor-atoms/cose/tag_18_COSE_Sign1.js'

const { subtle } = globalThis.crypto
const Ed25519 = {
  id: -19, // its number in the registry of COSE algorithms
  sign: (key, data) => subtle.sign('Ed25519', key, data),
  verify: (key, signature, data) => subtle.verify('Ed25519', key, signature, data),
}

const { privateKey, publicKey } = await subtle.generateKey('Ed25519', false, ['sign', 'verify'])

export const message = await cose_sign1(Ed25519, privateKey, new TextEncoder().encode('hello'))

const { verified } = await cose_verify1(Ed25519, publicKey, message) // or throws
export const text = new TextDecoder().decode(verified)
