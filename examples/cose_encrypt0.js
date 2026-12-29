// COSE_Encrypt0 (RFC 9052 §5.2) with AES-GCM: one key, shared by both sides. Only who has
// the key can read a message, or create one.
//
//     node examples/cose_encrypt0.js      # or: deno run, bun
import { cose_encrypt0, cose_decrypt0, rtag_cose_encrypt0 } from 'cbor-atoms/cose/tag_16_COSE_Encrypt0.js'
import { decode_with, r_any_std } from 'cbor-atoms/decoder_core.js'
import { by_tag } from 'cbor-atoms/tags.js'

const { subtle } = globalThis.crypto


//////////////////////////////////////////////////////
// Algorithms: the `id`, `iv_length`, `encrypt` and `decrypt` that the library needs, over
// WebCrypto. Only authenticated encryption may be used: never AES-CTR nor AES-CBC.

function aes_gcm(id, name, length) {
  // WebCrypto takes the size from the key, so a mismatched key would silently
  // use a different algorithm than the one named in the header.
  let check = key => {
    if ('AES-GCM' !== key.algorithm.name || length !== key.algorithm.length)
      throw new TypeError(`${name} needs an AES-GCM key of ${length} bits`)
  }

  // Both sizes are fixed by RFC 9053 §4.1: an IV of 96 bits, and a tag of 128 bits
  let params = ({ iv, aad }) => ({name: 'AES-GCM', iv, additionalData: aad, tagLength: 128})

  return {
    id, name,
    iv_length: 12, // bytes

    generateKey: () => subtle.generateKey({name: 'AES-GCM', length}, false, ['encrypt', 'decrypt']),

    async encrypt(key, data, options) {
      check(key)
      return subtle.encrypt(params(options), key, data)
    },

    // Whatever this throws, also for the wrong kind of key, `cose_decrypt0` only says
    // that the message is not authentic
    async decrypt(key, data, options) {
      check(key)
      return subtle.decrypt(params(options), key, data)
    },
  }
}

// RFC 9053 §4.1. Chromium browsers have no AES with 192 bits.
// https://www.iana.org/assignments/cose/cose.xhtml#algorithms
export const
  A128GCM = aes_gcm(1, 'A128GCM', 128),
  A192GCM = aes_gcm(2, 'A192GCM', 192),
  A256GCM = aes_gcm(3, 'A256GCM', 256)


//////////////////////////////////////////////////////
// Demo

if (import.meta.main) {
  let kid = new TextEncoder().encode('example-shared-key')
  let payload = new TextEncoder().encode('This is the content.')

  for (let alg of [A128GCM, A192GCM, A256GCM]) {
    let key = await alg.generateKey()

    // The IV is random, a new one for each message
    let message = await cose_encrypt0(alg, key, payload, { kid })
    console.log(`\n${alg.name} (alg ${alg.id})`)
    console.log('COSE_Encrypt0 ', message.toHex())

    // Not checked yet: look only for which key to use
    let r_encrypt0 = r_any_std.with({ tag: by_tag([[16, rtag_cose_encrypt0]]) })
    let { unprotected } = decode_with(r_encrypt0, message).decode_tag()
    console.log('kid           ', new TextDecoder().decode(unprotected.get(4)))
    console.log('iv            ', unprotected.get(5).toHex())

    let { verified } = await cose_decrypt0(alg, key, message)
    console.log('verified      ', new TextDecoder().decode(verified))

    message[message.length-1] ^= 1 // flip one bit of the authentication tag
    await cose_decrypt0(alg, key, message).then(
      () => { throw new Error('tampered message was accepted') },
      err => console.log('tampered      ', err.name))
  }
}
