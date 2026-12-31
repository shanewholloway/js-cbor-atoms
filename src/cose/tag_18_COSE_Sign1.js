import { w_cose_parts, cose_parts, cose_create, cose_check } from './cose_common.js'

/** @import { CBOR_WCursor, CBOR_Writer } from '../encoder_core.js' */
/** @import { COSE_Bytes, COSE_Headers, COSE_SignOptions, COSE_Unverified, COSE_VerifyOptions, COSE_Verified } from './cose_common.js' */

// Tag 18: COSE_Sign1, RFC 9052 §4.2. One signer, and anyone with the public
// key can verify.
//
//     COSE_Sign1 = [ protected: bytes, unprotected: map, payload: bytes / null, signature: bytes ]
//
// Signing is supplied by the caller: `cose_sign1` and `cose_verify1` are given it, as a
// `COSE_Alg`. The other two only convert, and check nothing.

/** @typedef {import('./cose_common.js').COSE_Alg} COSE_Alg */
/** @typedef {COSE_Unverified & {signature: Uint8Array}} COSE_Sign1_Unverified */

/**
 * Tag 18 from parts that are already signed, such as those that `rtag_cose_sign1` gives.
 * `protected_bytes` must be the encoded headers that were signed: they are written as they are. With
 * `unverified` null, the content is detached. Nothing is checked but the types.
 * @param {CBOR_WCursor} c
 * @param {{protected_bytes: COSE_Bytes, unprotected: COSE_Headers | [any, any][], unverified: COSE_Bytes | null, signature: COSE_Bytes}} z
 * @param {CBOR_Writer} [fn] writer for the values of `unprotected`; the default is
 *   only for bytes, text and integers. For any value, use `encode.enc` of encoder_core.js
 * @throws {TypeError} for a part of the wrong type, and a header value that `fn` does not support
 * @throws {RangeError} for duplicate labels
 */
const tag_cose_sign1 = (c, z, fn) => w_cose_parts(c, 18, z, fn, z.unverified, z.signature)

/**
 * The parts of the content of tag 18, WITHOUT CHECKING THE SIGNATURE: anyone could have made
 * them. Use it to look at a message, for example at the `kid` in `unprotected`, to find the
 * key; then give the message itself to `cose_verify1`.
 *
 * For content read by `r_any` or `r_any_std`. Duplicate labels are refused in every map in the
 * headers, also in a tag, unless a decoder of your own dropped them, or your reader keeps text in
 * chunks as an array. Nor are they noticed with a `map` option that drops them, such as `{map: as_obj}`,
 * which also makes the label 4 the text '4'. `r_any` converts tags, so a part may have been in tag 64,
 * for bytes, or 259 or 275, for the map.
 * @param {any} v
 * @returns {COSE_Sign1_Unverified}
 * @throws {TypeError} when `v` is not a COSE_Sign1
 * @throws {RangeError} for duplicate labels
 */
function rtag_cose_sign1(v) {
  let [protected_bytes, unprotected, unverified, signature] = cose_parts(v)
  return {protected_bytes, unprotected, unverified, signature}
}

/**
 * Creates a COSE_Sign1 message: signs `payload` with `alg`.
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
const cose_sign1 = (alg, key, payload, options) => cose_create(18, 'Signature1', alg, key, payload, options)

/**
 * Checks a COSE_Sign1, tagged or not, and gives its content as `verified`; else throws.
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
 * @throws {TypeError} for anything but a COSE_Sign1, and another tag
 * @throws {RangeError} for a message that is refused before `key` is used: bytes after it,
 *   another `alg` or none in the protected headers, a `crit` header, a label that is there
 *   twice, and content that is detached without `unverified`, or not detached with it
 */
const cose_verify1 = (alg, key, u8, options) => cose_check(18, 'Signature1', alg, key, u8, options)

export { tag_cose_sign1, rtag_cose_sign1, cose_sign1, cose_verify1 }
