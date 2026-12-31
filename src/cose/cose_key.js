import { U8, _type_error } from '../codec_common.js'
import { encode_with, w_int, w_bytes, w_array, w_map } from '../encoder_core.js'
import { _refuse, _label, cose_map } from './cose_common.js'

/** @import { CBOR_Writer } from '../encoder_core.js' */
/** @import { COSE_Bytes } from './cose_common.js' */

// COSE_Key, RFC 9052 §7, to and from JWK, RFC 7517, which WebCrypto imports and exports. There
// is no cryptography here: that a point is on its curve, for example, is left to the import.
//
// Secrets are opt-in, both ways: without `secret`, a key that holds any is an error, never a
// public key with the rest dropped. No error has any part of a key in it.
//
// What restricts the use of a key is converted or refused, but never dropped.

/**
 * @typedef {{
 *   kty?: string, crv?: string, x?: string, y?: string, n?: string, e?: string,
 *   d?: string, p?: string, q?: string, dp?: string, dq?: string, qi?: string, k?: string,
 *   key_ops?: string[], alg?: string, use?: string, ext?: boolean,
 * }} COSE_JWK  A JSON Web Key, as the `JsonWebKey` of WebCrypto.
 */
/**
 * @typedef {{
 *   jwk: COSE_JWK,
 *   kid: Uint8Array | undefined,
 *   alg: number | string | undefined,
 * }} COSE_KeyResult
 *   `jwk` has the key and its `key_ops`, which WebCrypto enforces. `kid` tells which key it is,
 *   as bytes, and is not unique. `alg`, as in the registry of COSE algorithms, never chooses the
 *   algorithm, you do; but when there is one, RFC 9052 §7.1 forbids to use the key with another.
 */
/**
 * @typedef {{secret?: boolean}} COSE_KeyOptions
 *   `secret: true` accepts private and symmetric keys. The result then is a secret too.
 */

/**
 * Key types: number, name in a JWK, label of the first field, how many are public, and the
 * fields in the order of their labels, each one below the last. RFC 9053 §7, RFC 8230 §4
 * @type {[kty: number, name: string, first: number, n_public: number, fields: string[]][]}
 */
const _TYPES = [
  [1, 'OKP', -2, 2, ['x', '', 'd']],
  [2, 'EC', -2, 2, ['x', 'y', 'd']],
  // -9 to -12 are only for RSA with more than two primes
  [3, 'RSA', -1, 2, ['n', 'e', 'd', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'oth', 'oth', 'oth']],
  [4, 'oct', -1, 0, ['k']],
]

/**
 * Curves, RFC 9053 §7.1: number, name, key type, and bytes of each field
 * @type {[crv: number, name: string, kty: number, size: number][]}
 */
const _CURVES = [
  [1, 'P-256', 2, 32], [2, 'P-384', 2, 48], [3, 'P-521', 2, 66],
  [4, 'X25519', 1, 32], [5, 'X448', 1, 56], [6, 'Ed25519', 1, 32], [7, 'Ed448', 1, 57],
]

// Key operations, RFC 9052 §7.1, by number from 1. The last two are for MACs: a JWK has the
// same names for those as for signatures
const _OPS = ['sign', 'verify', 'encrypt', 'decrypt', 'wrapKey', 'unwrapKey', 'deriveKey', 'deriveBits', 'sign', 'verify']

const _B64 = /** @type {const} */ ({alphabet: 'base64url', omitPadding: true})

/** @type {(v: any) => any} */
const _int_or_text = v => 'string' === typeof v || Number.isInteger(v) ? v : _type_error()

/** @type {(has_secret: boolean, options?: COSE_KeyOptions) => unknown} */
const _guard = (has_secret, {secret}={}) => has_secret && true !== secret && _refuse('key holds a secret')

/**
 * Whether a COSE_Key has any private or symmetric field, whatever else is wrong with it. So this
 * looks at the pairs as they are, of every `kty` when there are duplicates; and at the map too, as
 * the caller may have changed it since.
 * @type {(z: any) => boolean}
 */
function _has_secret(z) {
  let pairs = z instanceof Map || Array.isArray(z) ? [...z, .../** @type {any} */ (z).dups ?? []] : []
  return pairs.some(a => 1 === a?.[0] && _TYPES.some(([kty, , first, n_public, fields]) =>
    kty === a[1] && fields.some((_, i) => i >= n_public && pairs.some(b => first - i === b?.[0]))))
}

/**
 * The type and curve of a key, by number or name, as is `i`; `crv` is only read for types that
 * have one. Gives the `size` of its fields too, or undefined.
 * @type {(i: 0 | 1, kty: any, get_crv: () => any) => [type: typeof _TYPES[0], crv?: typeof _CURVES[0]]}
 */
function _kind(i, kty, get_crv) {
  let type = _TYPES.find(t => _int_or_text(kty ?? _refuse('kty is missing')) === t[i]) ?? _refuse('unknown key type')
  if (type[0] > 2) return [type]
  let id = _int_or_text(get_crv() ?? _refuse('crv is missing'))
  let crv = _CURVES.find(c => id === c[i] && type[0] === c[2]) ?? _refuse('unknown curve for this key type')
  return [type, crv]
}

/**
 * Reads each field of a key with `get`, by its label and name, and checks its length. All are
 * required, but for the private ones when there are none of them.
 * @type {(type: typeof _TYPES[0], size: number | undefined, get: (label: number, name: string) => any) =>
 *   [label: number, name: string, u8: Uint8Array][]}
 */
function _fields([, , first, n_public, names], size, get) {
  let z = names.map((name, i) => /** @type {[number, string, any]} */ ([first - i, name, name ? get(first - i, name) : undefined]))
  let is_public = z.every(([, , v], i) => i < n_public || undefined === v)
  return z.filter(([, name, v], i) => {
    if (!name || is_public && n_public && i >= n_public) return false
    if ('oth' === name) return undefined !== v && _refuse('RSA with more than two primes is not supported')
    if (undefined === v) _refuse(name + ' is missing')
    if ('y' === name && 'boolean' === typeof v) _refuse('compressed points are not supported')
    if (!(v instanceof U8)) _type_error()
    // the integers of RSA are never zero, and have no leading zeros: RFC 8230 §4, RFC 7518 §2
    if (size ? size !== v.length : !v.length || 'k' !== name && !v[0]) _refuse(name + ' has a wrong length')
    return true
  })
}

/**
 * Converts each of the operations, which must be known, for this type of key, and not repeated.
 * @type {<T>(ops: any, fn: (op: any) => T | undefined | false) => T[]}
 */
function _key_ops(ops, fn) {
  if (!Array.isArray(ops)) _type_error()
  if (new Set(ops).size !== ops.length) _refuse('duplicate key_ops')
  return ops.map((/** @type {any} */ op) => fn(_int_or_text(op)) || _refuse('unknown key_ops for this key type'))
}

/**
 * JWK from a COSE_Key that was already read, for `importKey('jwk', jwk, ...)`. For a map as
 * `decode` and `r_any_std` give, or its pairs. A plain object, as `decode` gives for a map with only text
 * keys, has no integer labels, so `kty` is missing.
 *
 * Labels that are not known are ignored. `decode` converts tags, so the key may have been in tag
 * 259, and its byte strings in tag 64.
 * @param {any} z
 * @param {COSE_KeyOptions} [options]
 * @returns {COSE_KeyResult}
 * @throws {TypeError} when `z` is not a map with such labels, and for a field of the wrong type
 * @throws {RangeError} for a key that holds a secret, without `secret`; and for one that is not
 *   valid or not supported: an unknown type or curve, a field that is missing or of the wrong
 *   length, a compressed point, RSA with more than two primes, `key_ops` that do not convert, a
 *   Base IV, and duplicate labels, also in a map inside, but for text that a reader
 *   keeps in chunks
 */
function jwk_from_cose_key(z, options) {
  _guard(_has_secret(z), options)
  let m = cose_map(z), kid = m.get(2), alg = m.get(3), ops = m.get(4)
  let [type, crv] = _kind(0, m.get(1), () => m.get(-1))

  if (m.has(2) && !(kid instanceof U8)) _type_error()
  if (m.has(3)) _int_or_text(alg)
  if (m.has(5)) _refuse('Base IV is not supported')

  let /** @type {COSE_JWK} */ jwk = {kty: type[1]}
  if (crv) jwk.crv = crv[1]
  // null in place of a value of undefined, which is not the same as no such field
  for (let [, name, u8] of _fields(type, crv?.[3], label => m.has(label) ? m.get(label) ?? null : undefined))
    /** @type {any} */ (jwk)[name] = u8.toBase64(_B64)
  if (m.has(4)) jwk.key_ops = _key_ops(ops, op => _OPS.find((_, i) => op === i+1 && (4 === type[0] ? op > 2 : op < 9)))
  return {jwk, kid, alg}
}

/**
 * JWKs from a COSE_KeySet that was already read: an array of keys, each as `jwk_from_cose_key`
 * takes. As RFC 9052 §7 asks, those that are not valid or not supported are skipped, so there
 * may be none left. But a key that holds a secret is never skipped for that: without `secret`,
 * the whole set is refused. This can only be known for types that are supported, and of a map with
 * integer labels. A plain object is always skipped, whatever it holds, as all its labels are text: what
 * `decode` gives for a map with only text keys, but also what `{map: as_obj}` gives for a key, or `{1: 4}`.
 * @param {any} z
 * @param {COSE_KeyOptions} [options]
 * @returns {COSE_KeyResult[]}
 * @throws {TypeError} when `z` is not an array
 * @throws {RangeError} when a key holds a secret, without `secret`; and for an empty set
 */
function jwks_from_cose_key_set(z, options) {
  if (!Array.isArray(z)) _type_error()
  if (!z.length) _refuse('empty key set')
  return z.flatMap((/** @type {any} */ k) => {
    _guard(_has_secret(k), options)
    try { return [jwk_from_cose_key(k, options)] }
    catch { return [] }
  })
}

/** @type {CBOR_Writer<number[]>} */
const _w_ints = (c, v) => w_array(c, v, w_int)

/** Bytes from base64url in its only valid form, RFC 7515 §2: also no padding or spaces. */
function _from_b64(/** @type {any} */ v) {
  if ('string' !== typeof v) _type_error()
  let u8
  try { u8 = U8.fromBase64(v, _B64) } catch {} // its error could have a part of the key
  return u8 && v === u8.toBase64(_B64) ? u8 : _refuse('not valid base64url')
}

/**
 * COSE_Key from a JWK, such as `exportKey('jwk', key)` gives. Its `key_ops` are converted, and
 * `ext: true` is dropped, as is any member that is not known. Refused, as COSE has nothing the
 * same and dropping it would lift a restriction: `use`, `ext: false`, and an `alg` that says
 * more than the curve, unless you give yours. A `kid` in the JWK is ignored, as it is text.
 * @param {COSE_JWK} jwk
 * @param {COSE_KeyOptions & {kid?: COSE_Bytes, alg?: number | string}} [options] `kid` and `alg` to
 *   write in the key; `alg` as in the registry of COSE algorithms, in place of the one in `jwk`
 * @returns {Uint8Array} the encoded key. For a COSE_KeySet, write an array of them by `w_raw`
 * @throws {TypeError} for anything but an object, and a member or option of the wrong type
 * @throws {RangeError} for a key that holds a secret, without `secret`; and for one that is not
 *   valid or not supported, as `jwk_from_cose_key`, or has a restriction that would be lost
 */
function cose_key_from_jwk(jwk, options={}) {
  if (!jwk || 'object' !== typeof jwk) _type_error()
  let get = (/** @type {string} */ name) => /** @type {any} */ (jwk)[name], {kid, alg} = options
  // a private field of any type, even another, as it would be dropped
  _guard(_TYPES.some(([, , , n_public, fields]) => fields.slice(n_public).some(name => undefined !== get(name))), options)
  let [type, crv] = _kind(1, get('kty'), () => get('crv'))

  if (undefined !== jwk.use) _refuse('use has no equal in COSE: give key_ops instead')
  if (undefined !== jwk.ext && true !== jwk.ext) _refuse('ext has no equal in COSE')
  if (undefined === alg && undefined !== jwk.alg && jwk.alg !== crv?.[1]) _refuse('alg of a JWK is not converted: give it as an option')

  let /** @type {[number, [CBOR_Writer, any]][]} */ z = [[1, [w_int, type[0]]]]
  if (undefined !== kid) z.push([2, [w_bytes, kid]])
  if (undefined !== alg) z.push([3, [_label, alg]])
  if (undefined !== jwk.key_ops) z.push([4, [_w_ints, _key_ops(jwk.key_ops, op => {
    let n = 1 + _OPS.indexOf(op)
    return 4 === type[0] && n && n < 3 ? n + 8 : n
  })]])
  if (crv) z.push([-1, [w_int, crv[0]]])
  for (let [label, , u8] of _fields(type, crv?.[3], (_, name) => undefined === get(name) ? undefined : 'oth' === name || _from_b64(get(name))))
    z.push([label, [w_bytes, u8]])
  return encode_with(c => w_map(c, z, w_int, (c, [fn, v]) => fn(c, v)))
}

export { jwk_from_cose_key, jwks_from_cose_key_set, cose_key_from_jwk }
