import { U8, _u8, _type_error, _is_plain } from '../codec_common.js'
import { encode_with, w_head, w_int, w_text, w_bytes, w_raw, w_null, w_map, wh_arr } from '../encoder_core.js'
import { cbor_cursor, r_peek, r_tag, r_end, decode_with, r_any_std, Tag } from '../decoder_core.js'

/** @import { CBOR_WCursor, CBOR_Writer } from '../encoder_core.js' */

// What COSE_Mac0, COSE_Sign1, COSE_Encrypt0 and COSE_Key (RFC 9052) share; use those modules,
// not this one. Signing, MACs and encryption are always supplied by the caller, as a `COSE_Alg`
// or `COSE_AEAD`. The library only makes random bytes, for IVs, in `cose_iv`.
//
// Content that was not checked is always called `unverified`. Only `cose_check` gives a
// `verified`, and only after the `verify` of the algorithm resolved to `true`; and
// `cose_decrypt0`, only after `decrypt` succeeded.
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
/**
 * @typedef {{
 *   id: number | string,
 *   iv_length: number,
 *   encrypt: (key: any, data: Uint8Array, params: {iv: Uint8Array, aad: Uint8Array}) => COSE_Bytes | Promise<COSE_Bytes>,
 *   decrypt: (key: any, data: Uint8Array, params: {iv: Uint8Array, aad: Uint8Array}) => COSE_Bytes | Promise<COSE_Bytes>,
 * }} COSE_AEAD
 *   An algorithm for encryption, supplied by the caller. It MUST be authenticated (AEAD): one
 *   such as AES-CTR or AES-CBC, RFC 9459, would give content that anyone could have changed, as
 *   `verified`. `id` is its value in the IANA registry of COSE algorithms, and `iv_length` the
 *   length of its IV, in bytes. `encrypt` gives the ciphertext with its authentication tag at the
 *   end. `decrypt` takes the same, and must throw when `data`, `iv` or `aad` is not authentic.
 */
/** @typedef {Uint8Array | ArrayBuffer} COSE_Bytes */
/**
 * @typedef {COSE_Bytes | ((byte_length: number) => COSE_Bytes | Promise<COSE_Bytes>) | null} COSE_IV
 *   Where the IV of a message comes from: the bytes; or a function that gives new ones for each
 *   message; or null, for random ones. NEVER use the same IV twice with one key.
 */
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
 *   fn?: CBOR_Writer,
 *   kid?: COSE_Bytes,
 * }} COSE_HeaderOptions
 *   `protected` and `unprotected` are headers to write, by label, but not `alg`, which is
 *   always written from the algorithm. ONLY THE `protected` ONES ARE AUTHENTICATED: anyone can
 *   change the others on the way; and neither is secret. `fn` writes their values, by default
 *   only bytes, text and integers; for any value, use `encode.enc` of encoder_core.js. `kid` is a hint for which
 *   key to use, written as an unprotected header.
 */
/**
 * @typedef {COSE_HeaderOptions & {aad?: COSE_Bytes, detached?: boolean}} COSE_SignOptions
 *   `aad` is data that is authenticated but not sent: the other side must give the same. With
 *   `detached`, the message holds null in place of the payload, to be sent separately.
 */
/**
 * @typedef {{aad?: COSE_Bytes, unverified?: COSE_Bytes}} COSE_VerifyOptions
 *   `aad` as for signing. `unverified` is the content of a detached message: required for one,
 *   and refused for any other.
 */

const HDR_ALG = 1, HDR_CRIT = 2, HDR_KID = 4, HDR_IV = 5, HDR_PARTIAL_IV = 6 // header labels, RFC 9052 §3.1

/** @type {(why: string) => never} */
const _refuse = why => { throw new RangeError('cose: ' + why) }

/**
 * For a check that failed. Always the same, so that it says nothing about why.
 * @type {() => never}
 */
function cose_not_authentic() {
  let err = new Error('cose: not authentic')
  err.name = 'COSE_VerifyError'
  throw err
}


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
 * Whether a map has a key twice, anywhere in what a reader gave: also in keys, in a `Tag`, and in
 * the Sets, Maps and plain objects that tags are converted to. Each has `dups` then. A loop, as
 * nesting is not limited. A Set, as a reader with tag functions of the caller may give the same
 * object in several places, or inside itself.
 * @type {(z: any) => boolean}
 */
function has_dups(z) {
  let todo = new Set([z])
  for (let v of todo) { // also visits those that are added
    if (v instanceof Tag) v = [v.body]
    else if (_is_plain(v)) v = Object.values(v) // before `dups`, which may be a key of the data
    if (v instanceof Map || v instanceof Set || Array.isArray(v)) {
      if (/** @type {any} */ (v).dups) return true
      for (let e of v) if ('object' === typeof e) todo.add(e) // for a map, its pairs, as arrays
    }
  }
  return false
}

/**
 * `z`, as a reader gave it, unless a map in it has a duplicate label, however deep.
 * @type {(z: any) => any}
 */
const _no_dups = z => has_dups(z) ? _refuse('duplicate label') : z

/**
 * Header map, whose labels must be integers or text, RFC 9052 §1.5. Readers give an integer as a
 * bigint only beyond 54 bits: a smaller one was a bignum, and is not the same label as the number. A
 * larger bignum can't be told from an integer once a reader converted it, so it is accepted as one.
 * @type {(z: any) => COSE_Headers}
 */
function _headers(z) {
  if (!(z instanceof Map)) _type_error()
  for (let k of z.keys())
    if ('bigint' === typeof k ? k === BigInt.asIntN(54, k) : 'string' !== typeof k && !Number.isInteger(k)) _type_error()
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
 * Map by label, from a map that was already read by any reader, or its pairs, as `r_pairs` gives. Also
 * from a plain object, as `decode` gives for only text keys: those stay text, so '1' is not the label 1.
 * Neither it nor any map inside may have duplicates. Not noticed for text keys that a reader keeps
 * in chunks, as an array.
 * @type {(z: any) => COSE_Headers}
 */
const cose_map = z => _headers(_no_dups(
  Array.isArray(z = _is_plain(z) ? Object.entries(z) : z) && z.every(kv => Array.isArray(kv) && 2 === kv.length) ? _unique_map(z) : z))

/** @type {CBOR_Writer} */
const _label = (c, v) => 'string' === typeof v ? w_text(c, v) : Number.isSafeInteger(v) ? w_int(c, v) : _type_error()

/**
 * Writes the values of simple headers: byte strings, text and integers.
 * @type {CBOR_Writer}
 * @throws {TypeError} for anything else
 */
const cose_value = (c, v) => v instanceof U8 ? w_bytes(c, v) : _label(c, v)

/** @type {(z: COSE_Headers, fn: CBOR_Writer) => Uint8Array} */
const _enc_map = (z, fn) => encode_with(c => w_map(c, z, _label, fn))


//////////////////////////////////////////////////////
// Messages

/**
 * The parts of a message: an array of `size`, which is 4, or 3 without a `sig`. Checks only
 * their types.
 * @type {(z: any, size: number, as_headers?: (z: any) => COSE_Headers) =>
 *   [prot: Uint8Array, unprot: COSE_Headers, content: Uint8Array | null, sig: Uint8Array]}
 */
function _parts(z, size, as_headers=_headers) {
  if (!Array.isArray(z) || size !== z.length) _type_error()
  let [prot, unprot, content, sig] = z
  for (let v of [prot, content ?? prot, ...z.slice(3)]) if (!(v instanceof U8)) _type_error()
  if (undefined === content) _type_error() // only null is for detached content
  return [prot, as_headers(unprot), content, sig]
}

/**
 * The parts of content that was already read by any reader, for the `rtag_*`.
 * @type {(z: any, size?: number) => ReturnType<typeof _parts>}
 */
const cose_parts = (z, size=4) => _parts(z, size, cose_map)

/**
 * Writes a tagged message. `unprot` is the header map, already encoded. `sig` is one item, or
 * none.
 * @type {(c: CBOR_WCursor, n: number, prot: COSE_Bytes, unprot: Uint8Array, content: COSE_Bytes | null, ...sig: COSE_Bytes[]) => void}
 */
const w_cose_message = (c, n, prot, unprot, content, ...sig) => {
  w_head(c, 6, n)
  wh_arr(c, 3 + sig.length)
  w_bytes(c, prot)
  w_raw(c, unprot)
  null === content ? w_null(c) : w_bytes(c, content)
  for (let v of sig) w_bytes(c, v)
}

/**
 * Writes a tagged message, from parts that are already signed or encrypted.
 * @type {(c: CBOR_WCursor, n: number, z: {protected_bytes: COSE_Bytes, unprotected: COSE_Headers | [any, any][]},
 *   fn: CBOR_Writer | undefined, content: COSE_Bytes | null, ...sig: COSE_Bytes[]) => void}
 */
const w_cose_parts = (c, n, z, fn=cose_value, content, ...sig) =>
  w_cose_message(c, n, z.protected_bytes, _enc_map(_unique_map([...z.unprotected]), fn), content, ...sig)

/**
 * The headers of a new message, checked and encoded: the protected ones, and the entries of the
 * unprotected ones. Nothing of the caller is used after this.
 * @param {number | string} id of the algorithm
 * @param {COSE_HeaderOptions} options
 * @param {number[]} [reserved] labels that may be in neither map
 * @returns {[prot: Uint8Array, unprot: [Uint8Array, Uint8Array][]]}
 */
function cose_headers(id, {protected: p=[], unprotected: u=[], fn=cose_value, kid}, reserved=[]) {
  encode_with(_label, id) // throws for one that is not valid, which `fn` might take
  p = _unique_map([[HDR_ALG, id], ...p])
  if (undefined !== kid) u = [[HDR_KID, _u8(kid)], ...u]
  u = _unique_map([...u])
  _check_both(p, u)
  for (let k of reserved) if (p.has(k) || u.has(k)) _refuse('iv is an option, not a header')
  return [_enc_map(p, fn), [...u].map(([k,v]) => [encode_with(_label, k), encode_with(fn, v)])]
}

/**
 * What is signed or MACed, RFC 9052 §4.4 and §6.3, as one new buffer; and the content, as a
 * view at its end. So the content given out is the very bytes that were checked, whatever
 * happens to the input while waiting.
 * @type {(context: string, prot: Uint8Array, aad: COSE_Bytes, content: COSE_Bytes) => [data: Uint8Array, content: Uint8Array]}
 */
function _to_sign(context, prot, aad, content) {
  let data = encode_with(c => {
    wh_arr(c, 4)
    w_text(c, context)
    w_bytes(c, prot)
    w_bytes(c, aad)
    w_bytes(c, content)
  })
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
async function cose_create(n, context, alg, key, payload, {aad=new U8(0), detached, ...headers}={}) {
  // Serialized once: these exact bytes are both signed and sent
  let [prot, unprot] = cose_headers(alg.id, headers)
  let [data, content] = _to_sign(context, prot, aad, payload)
  let sig = await alg.sign(key, data)
  return encode_with(c => w_cose_message(c, n, prot, encode_with(c => w_map(c, unprot, w_raw)), detached ? null : content, sig))
}

/**
 * The parts of an encoded message, tagged or not, with the refusals of every kind. Nothing is
 * authenticated yet.
 * @param {number} n tag number
 * @param {number} size as for `_parts`
 * @param {number | string} id of the algorithm that is expected
 * @param {COSE_Bytes} u8
 * @param {string} name of the content, for errors
 * @param {COSE_Bytes} [detached] the content of a detached message
 * @returns {[prot: Uint8Array, headers: COSE_Headers, unprot: COSE_Headers, content: Uint8Array, sig: Uint8Array]}
 *   `prot` is a copy, and `headers` the same decoded. The others are views of the input
 */
function cose_open(n, size, id, u8, name, detached) {
  let c = cbor_cursor(_u8(u8))
  if (6 === r_peek(c)) r_tag(c, n) // else untagged
  let [prot, unprot, content, sig] = _parts(_no_dups(r_any_std(c)), size)
  r_end(c)

  // A copy, as header values are views of it. Its bytes are never encoded again
  prot = new U8(prot)
  let headers = _headers(prot.length ? _no_dups(decode_with(r_any_std, prot)) : new Map)
  _check_both(headers, unprot)

  // The caller chooses the algorithm; the message only gets to agree
  let got = headers.get(HDR_ALG)
  if (null == got || got !== id) _refuse('unexpected alg')

  if (null == content) content = _u8(detached ?? _refuse(name + ' is detached'))
  else if (null != detached) _refuse(name + ' is not detached')
  return [prot, headers, unprot, content, sig]
}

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
  let [prot, headers, unprot, content, sig] = cose_open(n, 4, alg.id, u8, 'content', unverified)
  let [data, verified] = _to_sign(context, prot, aad, content)
  if (true !== await alg.verify(key, sig, data)) cose_not_authentic()
  return {protected: headers, unprotected: unprot, verified}
}


//////////////////////////////////////////////////////
// Encryption

/**
 * A copy of an IV, which must be bytes of exactly the length that the algorithm needs.
 * @type {(iv: any, byte_length: number) => Uint8Array}
 */
function cose_as_iv(iv, byte_length) {
  if (!Number.isInteger(byte_length) || byte_length < 1) _type_error()
  iv = new U8(_u8(iv))
  return byte_length === iv.length ? iv : _refuse('iv of the wrong length')
}

/**
 * The IV of a new message.
 *
 * Not one `await` between calling a function that is not async and the copy: a counter may
 * give the same buffer every time, and two messages that are made at once would share an IV.
 * @type {(iv: COSE_IV | undefined, byte_length: number) => Promise<Uint8Array>}
 */
async function cose_iv(iv, byte_length) {
  /** @type {any} */
  let z = iv ?? crypto.getRandomValues(new U8(byte_length))
  if ('function' === typeof z) {
    z = z(byte_length)
    if ('function' === typeof z?.then) z = await z
  }
  return cose_as_iv(z, byte_length)
}

export {
  _refuse, _label, has_dups, HDR_IV, HDR_PARTIAL_IV,
  cose_map, cose_value, cose_parts, w_cose_message, w_cose_parts, cose_headers, cose_not_authentic,
  cose_create, cose_open, cose_check, cose_as_iv, cose_iv,
}
