// CBOR Web Token (RFC 8392) signed with Ed25519: claims that anyone with the public key can
// check, until they expire.
//
//     node examples/cwt.js             # or: deno run, bun
import { cwt_payload, cwt_claims } from 'cbor-atoms/cose/tag_61_CWT.js'
import { cose_sign1, cose_verify1 } from 'cbor-atoms/cose/tag_18_COSE_Sign1.js'
import { Ed25519 } from './cose_sign1.js'

/** A token for one hour, from the holder of the private key. */
export function create_token(privateKey, claims) {
  let now = Math.floor(Date.now() / 1000) // seconds, not milliseconds
  return cose_sign1(Ed25519, privateKey, cwt_payload({ iat: now, exp: now + 3600, ...claims }))
}

/** The claims of a token, or throws. The signature is always checked first. */
export async function check_token(publicKey, token, options) {
  let { verified } = await cose_verify1(Ed25519, publicKey, token)
  return cwt_claims(verified, options)
}


if (import.meta.main) {
  let { privateKey, publicKey } = await Ed25519.generateKey()
  let expected = { iss: 'https://login.example', aud: 'my-app' }

  let token = await create_token(privateKey, { ...expected, sub: 'shane' })
  console.log('token      ', token.toHex())
  console.log('claims     ', await check_token(publicKey, token, expected))

  let refused = (what, promise) => promise.then(
    () => { throw new Error(`${what}: token was accepted`) },
    err => console.log(what.padEnd(11), `${err.name}: ${err.message}`))

  let later = Date.now() / 1000 + 3601
  await refused('expired', check_token(publicKey, token, { ...expected, now: later }))
  await refused('another app', check_token(publicKey, token, { ...expected, aud: 'other-app' }))

  token[token.length-1] ^= 1 // flip one bit of the signature
  await refused('tampered', check_token(publicKey, token, expected))
}
