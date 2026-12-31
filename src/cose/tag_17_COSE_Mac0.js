import { cose_atoms, cose_parts, cose_create, cose_check } from './cose_common.js'

/** @import { CBOR_Atom } from '../encoder_core.js' */
/** @import { COSE_Bytes, COSE_Headers, COSE_SignOptions, COSE_Unverified, COSE_VerifyOptions, COSE_Verified } from './cose_common.js' */

// Tag 17: COSE_Mac0, RFC 9052 §6.2. One key, shared by both sides, so anyone who
// can verify can also create messages. The MAC, which the RFC calls `tag`, is `mac` here.
//
//     COSE_Mac0 = [ protected: bytes, unprotected: map, payload: bytes / null, tag: bytes ]
//
// The MAC is supplied by the caller: `cose_mac0` and `cose_verify_mac0` are given it, as a
// `COSE_Alg`. The other two only convert, and check nothing.

/** @typedef {import('./cose_common.js').COSE_Alg} COSE_Alg */
/** @typedef {COSE_Unverified & {mac: Uint8Array}} COSE_Mac0_Unverified */

/**
 * Tag 17 from parts that are already MACed, such as those that `rtag_cose_mac0` gives.
 * `protected_bytes` must be the encoded headers that were MACed: they are written as they are. With
 * `unverified` null, the content is detached. Nothing is checked but the types.
 * @param {{protected_bytes: COSE_Bytes, unprotected: COSE_Headers | [any, any][], unverified: COSE_Bytes | null, mac: COSE_Bytes}} z
 * @param {(v: any) => CBOR_Atom} [fn] encoder for the values of `unprotected`; the default is
 *   only for bytes, text and integers. For any value, use `encode.enc`
 * @returns {CBOR_Atom}
 * @throws {TypeError} for a part of the wrong type, and a header value that `fn` does not support
 * @throws {RangeError} for duplicate labels
 */
const tag_cose_mac0 = (z, fn) => cose_atoms(17, z, fn, z.unverified, z.mac)

/**
 * The parts of the content of tag 17, WITHOUT CHECKING THE MAC: anyone could have made
 * them. Use it to look at a message, for example at the `kid` in `unprotected`, to find the
 * key; then give the message itself to `cose_verify_mac0`.
 *
 * For content read by `r_any`, `r_any_std` or `r_any_basic`. Duplicate labels are refused in
 * every map in the headers, also in a tag, unless a decoder of your own dropped them; but not for
 * text in chunks from `r_any_basic`, which gives it as an array. `r_any` converts tags, so a part may
 * have been in tag 64, for bytes, or 259, for the map.
 * @param {any} v
 * @returns {COSE_Mac0_Unverified}
 * @throws {TypeError} when `v` is not a COSE_Mac0
 * @throws {RangeError} for duplicate labels
 */
function rtag_cose_mac0(v) {
  let [protected_bytes, unprotected, unverified, mac] = cose_parts(v)
  return {protected_bytes, unprotected, unverified, mac}
}

/**
 * Creates a COSE_Mac0 message: makes the MAC of `payload` with `alg`.
 * @param {Pick<COSE_Alg, 'id' | 'sign'>} alg its `id` is written as the protected `alg` header
 * @param {any} key as `alg.sign` takes
 * @param {COSE_Bytes} payload
 * @param {COSE_SignOptions} [options]
 * @returns {Promise<Uint8Array>} the encoded message, tagged
 * @throws {TypeError} for an argument of the wrong type, a header value that `fn` does not
 *   support, and headers that are a plain object, which cannot hold integer labels
 * @throws {RangeError} for `alg` or `crit` in the headers given, and a label that is there twice
 * @throws whatever `alg.sign` throws
 */
const cose_mac0 = (alg, key, payload, options) => cose_create(17, 'MAC0', alg, key, payload, options)

/**
 * Checks a COSE_Mac0, tagged or not, and gives its content as `verified`; else throws.
 * `alg` is what you expect for `key`, never what the message asks for: otherwise the sender
 * could choose a weaker one. Use each key with one algorithm only.
 *
 * The `unprotected` headers of the result are NOT authenticated: anyone could have changed them.
 * @param {Pick<COSE_Alg, 'id' | 'verify'>} alg
 * @param {any} key as `alg.verify` takes
 * @param {COSE_Bytes} u8 the encoded message
 * @param {COSE_VerifyOptions} [options]
 * @returns {Promise<COSE_Verified>}
 * @throws {Error} named 'COSE_VerifyError', when `alg.verify` gives anything but `true`
 * @throws {SyntaxError} for malformed CBOR
 * @throws {TypeError} for anything but a COSE_Mac0, and another tag
 * @throws {RangeError} for a message that is refused before `key` is used: bytes after it,
 *   another `alg` or none in the protected headers, a `crit` header, a label that is there
 *   twice, and content that is detached without `unverified`, or not detached with it
 */
const cose_verify_mac0 = (alg, key, u8, options) => cose_check(17, 'MAC0', alg, key, u8, options)

export { tag_cose_mac0, rtag_cose_mac0, cose_mac0, cose_verify_mac0 }
