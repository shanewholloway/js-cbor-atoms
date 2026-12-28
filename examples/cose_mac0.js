// COSE_Mac0 (RFC 9052 §6.2) with a choice of HMAC: one key, shared by both sides.
// Anyone who can verify can also create messages; for third-party verifiable
// signatures see cose_sign1.js.
//
//     node examples/cose_mac0.js       # or: deno run, bun
//
//     COSE_Mac0 = 17([ protected: bytes, unprotected: map, payload: bytes, tag: bytes ])
import { flat_bytes, h_arr4, bytes, text, int, map, tag } from 'cbor-atoms/encoder_core.js'
import {
  cbor_cursor, r_end, r_tag, rh_arr, r_map, r_int, r_bytes, r_skip,
} from 'cbor-atoms/decoder_core.js'

const { subtle } = globalThis.crypto
const TAG_MAC0 = 17
const HDR_ALG = 1, HDR_CRIT = 2, HDR_KID = 4 // header labels, RFC 9052 §3.1

const NO_AAD = new Uint8Array(0)


//////////////////////////////////////////////////////
// Algorithms
//
// Each is a plain object; pass your own to plug in another:
//
//     { id,                       // IANA COSE algorithm number
//       name,                     // for people
//       generateKey(),            // resolves to a key for the next two
//       mac(key, data),           // resolves to the MAC, a Uint8Array
//       verify(key, data, mac) }  // resolves to a boolean, in constant time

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

    async mac(key, data) {
      check(key)
      return new Uint8Array(await subtle.sign('HMAC', key, data)).slice(0, mac_size)
    },

    async verify(key, data, mac) {
      check(key)
      if (mac_size === hash_size)
        return subtle.verify('HMAC', key, mac, data)

      // WebCrypto only verifies full-length MACs. For a truncated one, compare
      // HMACs of the two values, so that WebCrypto still does the comparing; a
      // hand-written loop can leak timing.
      let expected = await this.mac(key, data)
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
// COSE_Mac0

// The bytes actually MACed. Never transmitted: the verifier rebuilds them.
const mac_structure = (protected_hdr, aad, payload) =>
  flat_bytes(h_arr4,
    text('MAC0'), bytes(protected_hdr), bytes(aad), bytes(payload))

export async function cose_mac0(alg, key, kid, payload, aad=NO_AAD) {
  // Serialized once: these exact bytes are both MACed and sent.
  let protected_hdr = flat_bytes(map([[HDR_ALG, alg.id]], int))
  let mac = await alg.mac(key, mac_structure(protected_hdr, aad, payload))

  return flat_bytes(tag(TAG_MAC0), h_arr4,
    bytes(protected_hdr),
    map([[HDR_KID, kid]], int, bytes), // a lookup hint, not authenticated
    bytes(payload),
    bytes(mac))
}

// Returns the payload, as a view of `message`, or throws if it is not authentic.
// `alg` is what you expect for `key`, never what the message asks for: otherwise
// a sender could pick a weaker one. Use each key with one algorithm only.
export async function cose_verify_mac0(alg, key, message, aad=NO_AAD) {
  // Each of these throws if the message has anything else there.
  let c = cbor_cursor(message)
  r_tag(c, TAG_MAC0)
  rh_arr(c, 4)
  let protected_hdr = r_bytes(c)
  r_skip(c) // unprotected headers
  let payload = r_bytes(c), mac = r_bytes(c)
  r_end(c)

  let h = cbor_cursor(protected_hdr)
  let hdr = r_map(h, r_int, (c, label) => HDR_ALG === label ? r_int(c) : r_skip(c))
  r_end(h)
  if (alg.id !== hdr.get(HDR_ALG)) throw new Error('unexpected algorithm')
  if (hdr.has(HDR_CRIT)) throw new Error('unsupported critical headers')

  // Use the received header bytes: re-encoding them could change them.
  let ok = await alg.verify(key, mac_structure(protected_hdr, aad, payload), mac)
  if (!ok) throw new Error('invalid MAC')
  return payload
}


if (import.meta.main) {
  let kid = new TextEncoder().encode('example-shared-key')
  let payload = crypto.getRandomValues(new Uint8Array(32))
  console.log('payload    ', payload.toHex())

  for (let alg of [HMAC_256_64, HMAC_256, HMAC_384, HMAC_512]) {
    let key = await alg.generateKey()

    let message = await cose_mac0(alg, key, kid, payload)
    console.log(`\n${alg.name} (alg ${alg.id})`)
    console.log('COSE_Mac0  ', message.toHex())

    let verified = await cose_verify_mac0(alg, key, message)
    console.log('verified   ', verified.toHex() === payload.toHex())

    message[message.length-1] ^= 1 // flip one bit of the MAC
    await cose_verify_mac0(alg, key, message).then(
      () => { throw new Error('tampered message was accepted') },
      err => console.log('tampered   ', err.message))
  }
}
