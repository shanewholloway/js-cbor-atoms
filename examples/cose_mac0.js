// COSE_Mac0 (RFC 9052 §6.2) with a choice of HMAC: one key, shared by both sides.
// Anyone who can verify can also create messages; for signatures that a third party can
// verify, see cose_sign1.js.
//
//     node examples/cose_mac0.js       # or: deno run, bun
import { cose_mac0, cose_verify_mac0, rtag_cose_mac0 } from 'cbor-atoms/cose/tag_17_COSE_Mac0.js'
import { decode_with, r_any_std } from 'cbor-atoms/decoder_core.js'
import { by_tag } from 'cbor-atoms/tags.js'

const { subtle } = globalThis.crypto


//////////////////////////////////////////////////////
// Algorithms: the `id`, `sign` and `verify` that the library needs, over WebCrypto

function hmac(id, name, hash, hash_size, mac_size=hash_size) {
  // WebCrypto takes the hash from the key, so a mismatched key would silently
  // compute a different algorithm than the one named in the header.
  let check = key => {
    if ('HMAC' !== key.algorithm.name || hash !== key.algorithm.hash.name)
      throw new TypeError(`${name} needs an HMAC ${hash} key`)
  }

  return {
    id, name,

    // As long as the hash output; WebCrypto defaults to the hash's block size.
    generateKey: () => subtle.generateKey(
      {name: 'HMAC', hash, length: 8*hash_size}, false, ['sign', 'verify']),

    async sign(key, data) {
      check(key)
      return new Uint8Array(await subtle.sign('HMAC', key, data)).slice(0, mac_size)
    },

    async verify(key, mac, data) {
      check(key)
      if (mac_size === hash_size)
        return subtle.verify('HMAC', key, mac, data)

      // WebCrypto only verifies full-length MACs. For a truncated one, compare
      // HMACs of the two values, so that WebCrypto still does the comparing; a
      // hand-written loop can leak timing.
      let expected = await this.sign(key, data)
      return subtle.verify('HMAC', key, await subtle.sign('HMAC', key, mac), expected)
    },
  }
}

// Every MAC with both an IANA COSE id and direct WebCrypto support, RFC 9053 §3.1.
// https://www.iana.org/assignments/cose/cose.xhtml#algorithms
export const
  HMAC_256_64 = hmac(4, 'HMAC 256/64', 'SHA-256', 32, 8), // short tag, for constrained links
  HMAC_256 = hmac(5, 'HMAC 256/256', 'SHA-256', 32),
  HMAC_384 = hmac(6, 'HMAC 384/384', 'SHA-384', 48),
  HMAC_512 = hmac(7, 'HMAC 512/512', 'SHA-512', 64)


//////////////////////////////////////////////////////
// Demo

if (import.meta.main) {
  let kid = new TextEncoder().encode('example-shared-key')
  let payload = crypto.getRandomValues(new Uint8Array(32))
  console.log('payload    ', payload.toHex())

  for (let alg of [HMAC_256_64, HMAC_256, HMAC_384, HMAC_512]) {
    let key = await alg.generateKey()

    let message = await cose_mac0(alg, key, payload, { kid })
    console.log(`\n${alg.name} (alg ${alg.id})`)
    console.log('COSE_Mac0  ', message.toHex())

    // Not checked yet: look only for which key to use
    let r_mac0 = r_any_std.with({ tag: by_tag([[17, rtag_cose_mac0]]) })
    let { unprotected } = decode_with(r_mac0, message).decode_tag()
    console.log('kid        ', new TextDecoder().decode(unprotected.get(4)))

    let { verified } = await cose_verify_mac0(alg, key, message)
    console.log('verified   ', verified.toHex() === payload.toHex())

    message[message.length-1] ^= 1 // flip one bit of the MAC
    await cose_verify_mac0(alg, key, message).then(
      () => { throw new Error('tampered message was accepted') },
      err => console.log('tampered   ', err.name))
  }
}
