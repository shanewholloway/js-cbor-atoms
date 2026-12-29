import { U8, _u8, _type_error, I } from '../codec_common.js'
import { flat_bytes, tag, h_arr4, v_null, int, text, bytes, map } from '../encoder_core.js'
import { cbor_cursor, r_peek, r_tag, r_end, decode_with, rdr_with, as_text, as_bytes } from '../decoder_core.js'

/** @import { CBOR_Atom } from '../encoder_core.js' */

// What COSE_Mac0, COSE_Sign1 and COSE_Key (RFC 9052) share; use those modules, not this one.
// There is no cryptography here: the caller supplies it, as a `COSE_Alg`.
//
// Content that was not checked is always called `unverified`. Only `cose_check` gives a
// `verified`, and only after the `verify` of the algorithm resolved to `true`.
//
// Errors: as everywhere, SyntaxError is for malformed CBOR, TypeError for an item of the wrong
// kind, and RangeError for a value that is not valid; here that includes messages that are
// refused before any key is used. Only a check that failed is an Error named 'COSE_VerifyError'.

/**
 * @typedef {{
 *   id: number | string,
 *   sign: (key: any, data: Uint8Array) => COSE_Bytes | Promise<COSE_Bytes>,
 *   verify: (key: any, signature: Uint8Array, data: Uint8Array) => boolean | Promise<boolean>,
 * }} COSE_Alg
 *   An algorithm, supplied by the caller. `id` is its value in the IANA registry of COSE
 *   algorithms. `sign` makes the signature or MAC of `data`, and `verify` checks one: anything
 *   but `true` is a failure. Neither may change or transfer `data`. A `verify` for a MAC must
 *   compare in constant time, and refuse one of another length.
 */
/** @typedef {Uint8Array | ArrayBuffer} COSE_Bytes */
/** @typedef {Map<number | bigint | string, any>} COSE_Headers  Header parameters, by label. */
/**
 * @typedef {{
 *   protected_bytes: Uint8Array,
 *   unprotected: COSE_Headers,
 *   unverified: Uint8Array | null,
 * }} COSE_Unverified
 *   Parts of a message that NOBODY CHECKED. `protected_bytes` are the headers, encoded as received,
 *   and `unverified` is the content, or null when it is detached.
 */
/**
 * @typedef {{
 *   protected: COSE_Headers,
 *   unprotected: COSE_Headers,
 *   verified: Uint8Array,
 * }} COSE_Verified
 *   A message that was checked: `verified` is its content, and `protected` its protected
 *   headers, decoded. The `unprotected` headers are NOT authenticated, even so: anyone could
 *   have changed them.
 */
/**
 * @typedef {{
 *   protected?: COSE_Headers | [any, any][],
 *   unprotected?: COSE_Headers | [any, any][],
 *   fn?: (v: any) => CBOR_Atom,
 *   kid?: COSE_Bytes, aad?: COSE_Bytes, detached?: boolean,
 * }} COSE_SignOptions
 *   `protected` and `unprotected` are headers to write, by label, but not `alg`, which is
 *   always written from the algorithm. ONLY THE `protected` ONES ARE SIGNED: anyone can change
 *   the others on the way. `fn` encodes their values, by default only bytes, text and
 *   integers; for any value, use `encode.enc`.
 *
 *   `kid` is a hint for which key to use, written as an unprotected header. `aad` is data that
 *   is authenticated but not sent: the other side must give the same. With `detached`, the
 *   message holds null in place of the payload, to be sent separately.
 */
/**
 * @typedef {{aad?: COSE_Bytes, unverified?: COSE_Bytes}} COSE_VerifyOptions
 *   `aad` as for signing. `unverified` is the content of a detached message: required for one,
 *   and refused for any other.
 */

const HDR_ALG = 1, HDR_CRIT = 2, HDR_KID = 4 // header labels, RFC 9052 §3.1

/** @type {(why: string) => never} */
const _refuse = why => { throw new RangeError('cose: ' + why) }


//////////////////////////////////////////////////////
// Headers

/**
 * Map from pairs, which must not have duplicate keys: RFC 9052 §3 has those rejected.
 * @type {(z: [any, any][]) => Map<any, any>}
 */
function _unique_map(z) {
  let m = new Map(z)
  return m.size === z.length ? m : _refuse('duplicate label')
}

/**
 * Header map, whose labels must be integers or text, RFC 9052 §1.5
 * @type {(z: any) => COSE_Headers}
 */
function _headers(z) {
  if (!(z instanceof Map)) _type_error()
  for (let k of z.keys())
    if ('string' !== typeof k && 'bigint' !== typeof k && !Number.isInteger(k)) _type_error()
  return z
}

/**
 * What neither side accepts of the two header maps.
 * @type {(prot: COSE_Headers, unprot: COSE_Headers) => void}
 */
function _check_both(prot, unprot) {
  for (let k of prot.keys()) if (unprot.has(k)) _refuse('label in both header maps')
  if (prot.has(HDR_CRIT) || unprot.has(HDR_CRIT)) _refuse('crit is not supported')
}

/**
 * Map by label, from a map that was already read by any reader: also the pairs that
 * `r_any_basic` gives, which must not have duplicates.
 * @type {(z: any) => COSE_Headers}
 */
const cose_map = z => _headers(
  Array.isArray(z) && z.every(kv => Array.isArray(kv) && 2 === kv.length) ? _unique_map(z) : z)

/** @type {(v: any) => CBOR_Atom} */
const _label = v => 'string' === typeof v ? text(v) : Number.isSafeInteger(v) ? int(v) : _type_error()

/**
 * Encoder for the values of simple headers: byte strings, text and integers.
 * @type {(v: any) => CBOR_Atom}
 * @throws {TypeError} for anything else
 */
const cose_value = v => v instanceof U8 ? bytes(v) : _label(v)


//////////////////////////////////////////////////////
// Messages

/**
 * The parts of a message: the array of four that both kinds are. Checks only their types.
 * @type {(z: any, as_headers?: (z: any) => COSE_Headers) =>
 *   [prot: Uint8Array, unprot: COSE_Headers, content: Uint8Array | null, sig: Uint8Array]}
 */
function _parts(z, as_headers=_headers) {
  if (!Array.isArray(z) || 4 !== z.length) _type_error()
  let [prot, unprot, content, sig] = z
  for (let v of [prot, content ?? prot, sig]) if (!(v instanceof U8)) _type_error()
  if (undefined === content) _type_error() // only null is for detached content
  return [prot, as_headers(unprot), content, sig]
}

/**
 * The parts of content that was already read by any reader, for the `rtag_*`.
 * @type {(z: any) => ReturnType<typeof _parts>}
 */
const cose_parts = z => _parts(z, cose_map)

/**
 * Atoms of a tagged message. `unprot` is the header map, already encoded.
 * @type {(n: number, prot: COSE_Bytes, unprot: CBOR_Atom, content: COSE_Bytes | null, sig: COSE_Bytes) => CBOR_Atom}
 */
const _message = (n, prot, unprot, content, sig) =>
  [tag(n), h_arr4, bytes(prot), unprot, null === content ? v_null : bytes(content), bytes(sig)]

/**
 * Atoms of a tagged message, from parts that are already signed.
 * @type {(n: number, z: {protected_bytes: COSE_Bytes, unprotected: COSE_Headers | [any, any][], unverified: COSE_Bytes | null},
 *   sig: COSE_Bytes, fn?: (v: any) => CBOR_Atom) => CBOR_Atom}
 */
const cose_atoms = (n, z, sig, fn=cose_value) =>
  _message(n, z.protected_bytes, map(_unique_map([...z.unprotected]), _label, fn), z.unverified, sig)

/**
 * What is signed or MACed, RFC 9052 §4.4 and §6.3, as one new buffer; and the content, as a
 * view at its end. So the content given out is the very bytes that were checked, whatever
 * happens to the input while waiting.
 * @type {(context: string, prot: Uint8Array, aad: COSE_Bytes, content: COSE_Bytes) => [data: Uint8Array, content: Uint8Array]}
 */
function _to_sign(context, prot, aad, content) {
  let data = flat_bytes(h_arr4, text(context), bytes(prot), bytes(aad), bytes(content))
  return [data, data.subarray(data.length - content.byteLength)]
}

/**
 * Signs or MACs, and gives the encoded message.
 * @param {number} n tag number
 * @param {string} context
 * @param {Pick<COSE_Alg, 'id' | 'sign'>} alg
 * @param {any} key
 * @param {COSE_Bytes} payload
 * @param {COSE_SignOptions} [options]
 * @returns {Promise<Uint8Array>}
 */
async function cose_create(n, context, alg, key, payload,
  {protected: p=[], unprotected: u=[], fn=cose_value, kid, aad=new U8(0), detached}={}) {

  _label(alg.id) // throws for one that is not valid, which `fn` might take
  p = _unique_map([[HDR_ALG, alg.id], ...p])
  if (undefined !== kid) u = [[HDR_KID, _u8(kid)], ...u]
  u = _unique_map([...u])
  _check_both(p, u)

  // Serialized once: these exact bytes are both signed and sent
  let prot = flat_bytes(map(p, _label, fn)), unprot = flat_bytes(map(u, _label, fn))
  let [data, content] = _to_sign(context, prot, aad, payload)
  let sig = await alg.sign(key, data)
  return flat_bytes(_message(n, prot, unprot, detached ? null : content, sig))
}

// Any one item, as `r_any_std`, but refusing duplicate keys in every map, however deep
const _r_unique = /* @__PURE__ */ rdr_with({tag: I, array: I, map: _unique_map, text: as_text, bytes: as_bytes})

/**
 * Checks a message, and only then gives its content.
 * @param {number} n tag number
 * @param {string} context
 * @param {Pick<COSE_Alg, 'id' | 'verify'>} alg
 * @param {any} key
 * @param {COSE_Bytes} u8 the message, tagged or not
 * @param {COSE_VerifyOptions} [options]
 * @returns {Promise<COSE_Verified>}
 */
async function cose_check(n, context, alg, key, u8, {aad=new U8(0), unverified}={}) {
  let c = cbor_cursor(_u8(u8))
  if (6 === r_peek(c)) r_tag(c, n) // else untagged
  let [prot, unprot, content, sig] = _parts(_r_unique(c))
  r_end(c)

  // A copy, as header values are views of it. Its bytes are never encoded again
  prot = new U8(prot)
  let headers = _headers(prot.length ? decode_with(_r_unique, prot) : new Map)
  _check_both(headers, unprot)

  // The caller chooses the algorithm; the message only gets to agree
  let id = headers.get(HDR_ALG)
  if (null == id || id !== alg.id) _refuse('unexpected alg')

  if (null == content) content = _u8(unverified ?? _refuse('content is detached'))
  else if (null != unverified) _refuse('content is not detached')

  let [data, verified] = _to_sign(context, prot, aad, content)
  if (true !== await alg.verify(key, sig, data)) {
    let err = new Error('cose: not authentic')
    err.name = 'COSE_VerifyError'
    throw err
  }
  return {protected: headers, unprotected: unprot, verified}
}

export { _refuse, _label, cose_map, cose_value, cose_parts, cose_atoms, cose_create, cose_check }
