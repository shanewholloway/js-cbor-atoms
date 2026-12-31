import { U8, _u8, _type_error } from '../codec_common.js'
import { encode_with, w_text, w_bytes, w_map, w_raw, wh_arr } from '../encoder_core.js'
import {
  _refuse, HDR_IV, HDR_PARTIAL_IV, w_cose_parts, cose_parts, w_cose_message, _label, cose_headers,
  cose_open, cose_not_authentic, cose_as_iv, cose_iv,
} from './cose_common.js'

/** @import { CBOR_WCursor, CBOR_Writer } from '../encoder_core.js' */
/** @import { COSE_Bytes, COSE_HeaderOptions, COSE_Headers, COSE_IV, COSE_Verified } from './cose_common.js' */

// Tag 16: COSE_Encrypt0, RFC 9052 §5.2. One key, shared by both sides, so anyone who can
// decrypt can also create messages.
//
//     COSE_Encrypt0 = [ protected: bytes, unprotected: map, ciphertext: bytes / null ]
//
// Encryption is supplied by the caller: `cose_encrypt0` and `cose_decrypt0` are given it, as a
// `COSE_AEAD`. The library only makes a random IV, unless it is given one. The other two only
// convert, and check nothing.

/** @typedef {import('./cose_common.js').COSE_AEAD} COSE_AEAD */
/**
 * @typedef {{protected_bytes: Uint8Array, unprotected: COSE_Headers, ciphertext: Uint8Array | null}} COSE_Encrypt0_Parts
 *   Parts of a message that NOBODY CHECKED. `protected_bytes` are the headers, encoded as received,
 *   and `ciphertext` is null when it is detached.
 */
/**
 * @typedef {COSE_HeaderOptions & {iv?: COSE_IV, aad?: COSE_Bytes}} COSE_EncryptOptions
 *   `iv` is for this message only; by default, it is random. It is written as an unprotected
 *   header, and is not secret. `aad` is data that is authenticated but not sent: the other side
 *   must give the same.
 */
/**
 * @typedef {{aad?: COSE_Bytes, ciphertext?: COSE_Bytes}} COSE_DecryptOptions
 *   `aad` as for encrypting. `ciphertext` is that of a detached message: required for one, and
 *   refused for any other.
 */

/**
 * RFC 9459 §6: an algorithm that is not authenticated must be an error. These are AES-CTR and
 * AES-CBC; one with another `id` can't be noticed.
 * @type {(alg: {id: number | string}) => void}
 */
const _only_aead = ({id}) => {
  if ('number' === typeof id && -65534 <= id && id <= -65529) _refuse('alg is not authenticated')
}

/**
 * The Enc_structure, RFC 9052 §5.3: what is authenticated besides the content.
 * @type {(prot: Uint8Array, aad: COSE_Bytes) => Uint8Array}
 */
const _enc_structure = (prot, aad) => encode_with(c => {
  wh_arr(c, 3)
  w_text(c, 'Encrypt0')
  w_bytes(c, prot)
  w_bytes(c, aad)
})

/**
 * Tag 16 from parts that are already encrypted, such as those that `rtag_cose_encrypt0` gives.
 * `protected_bytes` must be the encoded headers that were authenticated: they are written as is.
 * With `ciphertext` null, it is detached. Nothing is checked but the types.
 * @param {CBOR_WCursor} c
 * @param {{protected_bytes: COSE_Bytes, unprotected: COSE_Headers | [any, any][], ciphertext: COSE_Bytes | null}} z
 * @param {CBOR_Writer} [fn] writer for the values of `unprotected`; the default is
 *   only for bytes, text and integers. For any value, use `encode.enc` of encoder_core.js
 * @throws {TypeError} for a part of the wrong type, and a header value that `fn` does not support
 * @throws {RangeError} for duplicate labels
 */
const tag_cose_encrypt0 = (c, z, fn) => w_cose_parts(c, 16, z, fn, z.ciphertext)

/**
 * The parts of the content of tag 16, WITHOUT DECRYPTING OR CHECKING: anyone could have made
 * them. Use it to look at a message, for example at the `kid` in `unprotected`, to find the
 * key; then give the message itself to `cose_decrypt0`.
 *
 * For content read by `r_any` or `r_any_std`. Duplicate labels are refused in every map in the
 * headers, also in a tag, unless a decoder of your own dropped them, or your reader keeps text in
 * chunks as an array. Nor are they noticed with a `map` option that drops them, such as `{map: as_obj}`,
 * which also makes the label 4 the text '4'. `r_any` converts tags, so a part may have been in tag 64,
 * for bytes, or 259 or 275, for the map.
 * @param {any} v
 * @returns {COSE_Encrypt0_Parts}
 * @throws {TypeError} when `v` is not a COSE_Encrypt0
 * @throws {RangeError} for duplicate labels
 */
function rtag_cose_encrypt0(v) {
  let [protected_bytes, unprotected, ciphertext] = cose_parts(v, 3)
  return {protected_bytes, unprotected, ciphertext}
}

/**
 * Creates a COSE_Encrypt0 message: encrypts `payload` with `alg`.
 *
 * NEVER use the same IV twice with one key: with AES-GCM, that reveals content, and lets anyone
 * forge messages from then on. Without the `iv` option it is random, which for AES-GCM is good
 * for at most 2^32 messages with one key, RFC 9053 §4.1.1.
 * @template {boolean} [D=false]
 * @param {Pick<COSE_AEAD, 'id' | 'iv_length' | 'encrypt'>} alg its `id` is written as the
 *   protected `alg` header. It must be authenticated encryption
 * @param {any} key as `alg.encrypt` takes
 * @param {COSE_Bytes} payload
 * @param {COSE_EncryptOptions & {detached?: D}} [options] with `detached`, the message holds
 *   null in place of the ciphertext, which is given beside it, to be sent separately
 * @returns {Promise<D extends true ? {message: Uint8Array, ciphertext: Uint8Array} : Uint8Array>}
 *   the encoded message, tagged; with `detached`, also the ciphertext
 * @throws {TypeError} for an argument of the wrong type, also headers in a plain object, before
 *   encrypting; and whatever `iv` and `alg.encrypt` throw
 * @throws {RangeError} for an IV of the wrong length, an `alg` that is known not to be
 *   authenticated, `alg`, `crit` or an IV in the headers given, and a label that is there twice;
 *   all before encrypting
 */
async function cose_encrypt0(alg, key, payload, {iv, aad=new U8(0), detached, ...headers}={}) {
  _only_aead(alg)
  // All that is given is checked and copied before the IV: a function may count, or take time
  let [prot, unprot] = cose_headers(alg.id, headers, [HDR_IV, HDR_PARTIAL_IV])
  let enc = _enc_structure(prot, aad), data = new U8(_u8(payload))
  let nonce = await cose_iv(iv, alg.iv_length)

  // Encoded before `encrypt` has it, so that the IV that is sent is the one that was given
  let sent = encode_with(c => w_map(c, [...unprot, [encode_with(_label, HDR_IV), encode_with(w_bytes, nonce)]], w_raw))
  let ciphertext = _u8(await alg.encrypt(key, data, {iv: nonce, aad: enc}))
  let message = encode_with(c => w_cose_message(c, 16, prot, sent, detached ? null : ciphertext))
  return /** @type {any} */ (detached ? {message, ciphertext} : message)
}

/**
 * Decrypts a COSE_Encrypt0, tagged or not, and gives its content as `verified`; else throws.
 * `alg` is what you expect for `key`, never what the message asks for: otherwise the sender
 * could choose a weaker one. Use each key with one algorithm only.
 *
 * The `unprotected` headers of the result are NOT authenticated: anyone could have changed them,
 * apart from the IV.
 * @param {Pick<COSE_AEAD, 'id' | 'iv_length' | 'decrypt'>} alg it must be authenticated encryption
 * @param {any} key as `alg.decrypt` takes
 * @param {COSE_Bytes} u8 the encoded message
 * @param {COSE_DecryptOptions} [options]
 * @returns {Promise<COSE_Verified>}
 * @throws {Error} named 'COSE_VerifyError', when `alg.decrypt` throws anything at all, or gives
 *   anything but bytes. It never says why, nor has what was thrown
 * @throws {SyntaxError} for malformed CBOR
 * @throws {TypeError} for anything but a COSE_Encrypt0, another tag, and an IV that is not bytes
 * @throws {RangeError} for a message that is refused before `key` is used: bytes after it,
 *   another `alg` or none in the protected headers, a `crit` header, a label that is there
 *   twice, no IV or one of the wrong length, a Partial IV, and ciphertext that is detached
 *   without `ciphertext`, or not detached with it
 */
async function cose_decrypt0(alg, key, u8, {aad=new U8(0), ciphertext}={}) {
  _only_aead(alg)
  if ('function' !== typeof alg.decrypt) _type_error() // else it would look like a failed check
  let [prot, headers, unprot, content] = cose_open(16, 3, alg.id, u8, 'ciphertext', ciphertext)
  if (headers.has(HDR_PARTIAL_IV) || unprot.has(HDR_PARTIAL_IV)) _refuse('Partial IV is not supported')

  // Either map may have it, RFC 9052 §3.1, but not both: that was refused already
  let iv = cose_as_iv(headers.get(HDR_IV) ?? unprot.get(HDR_IV) ?? _refuse('no iv'), alg.iv_length)
  let data = new U8(content), enc = _enc_structure(prot, aad), verified
  try { verified = _u8(await alg.decrypt(key, data, {iv, aad: enc})) }
  catch { cose_not_authentic() }
  return {protected: headers, unprotected: unprot, verified}
}

export { tag_cose_encrypt0, rtag_cose_encrypt0, cose_encrypt0, cose_decrypt0 }
