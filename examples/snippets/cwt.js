// A token that says who made it, for whom, and until when
import { cwt_claims, cwt_payload } from 'cbor-atoms/cose/tag_61_CWT.js'
import { cose_sign1, cose_verify1 } from 'cbor-atoms/cose/tag_18_COSE_Sign1.js'

const { subtle } = globalThis.crypto
const Ed25519 = {
  id: -19,
  sign: (key, data) => subtle.sign('Ed25519', key, data),
  verify: (key, signature, data) => subtle.verify('Ed25519', key, signature, data),
}

const { privateKey, publicKey } = await subtle.generateKey('Ed25519', false, ['sign', 'verify'])

const now = Math.floor(Date.now() / 1000) // in seconds
export const token = await cose_sign1(Ed25519, privateKey, cwt_payload({
  iss: 'https://login.example', aud: 'my-app', sub: 'ada', iat: now, exp: now + 3600,
}))

// Always verify first: anyone can write claims
const { verified } = await cose_verify1(Ed25519, publicKey, token)
export const claims = cwt_claims(verified, { iss: 'https://login.example', aud: 'my-app' })
