import { _u8, _type_error } from '../codec_common.js'
import { encode_with, w_head, w_array, w_map, w_text, w_bytes, w_number, w_raw } from '../encoder_core.js'
import { cbor_cursor, r_tag, decode_with, r_any_std } from '../decoder_core.js'
import { _label, cose_value, has_dups } from './cose_common.js'

/** @import { CBOR_WCursor, CBOR_Writer } from '../encoder_core.js' */
/** @import { COSE_Bytes } from './cose_common.js' */

// CBOR Web Tokens, RFC 8392: a map of claims, as the content of a COSE_Sign1, COSE_Mac0 or
// COSE_Encrypt0. This is only about the claims: the message is for the modules of those.
//
//     await cose_sign1(alg, key, cwt_payload({iss: 'me', exp: Date.now()/1000 + 3600}))
//     cwt_claims((await cose_verify1(alg, key, token)).verified, {iss: 'me'})
//
// The seven claims that the RFC defines are known by name here, and all others only by label, in
// `others`. So a label that is text, such as 'exp', is never taken for the claim of that name.
//
// Errors: as everywhere, SyntaxError is for malformed CBOR, TypeError for an item of the wrong
// kind, and RangeError for a value that is not valid. A token that is well made, but refused
// for what it claims, is an Error named 'CWT_ExpiredError' or 'CWT_ClaimsError'.

/**
 * @typedef {{
 *   iss?: string, sub?: string, aud?: string | string[],
 *   exp?: number, nbf?: number, iat?: number,
 *   cti?: Uint8Array,
 *   others: Map<number | bigint | string, any>,
 * }} CWT_Claims
 *   Claims of a token; those that it does not have are not there. `exp`, `nbf` and `iat` are in
 *   seconds since 1970, maybe with a fraction. `others` has every other claim, by its label.
 */
/**
 * @typedef {Omit<CWT_Claims, 'exp' | 'cti' | 'others'> & {
 *   exp: number | null,
 *   cti?: COSE_Bytes,
 *   others?: Map<number | string, any> | [any, any][],
 * }} CWT_NewClaims
 *   Claims to write. `exp` is required: null is for a token that never expires. Labels in `others`
 *   are text or safe integers, not bigint.
 */
/**
 * @typedef {{iss?: string, aud?: string, exp?: null, now?: number, leeway?: number}} CWT_Options
 *   What to accept. `iss` is the only issuer, and `aud` is who you are: a token must have both,
 *   when given. `exp: null` accepts tokens without `exp` too. `now` is the time, by default the
 *   current one, and `leeway` how far clocks may differ, by default 0; both are in seconds.
 */

// Claims by name, in the order of their labels, from 1. RFC 8392 §4
const _NAMES = ['iss', 'sub', 'aud', 'exp', 'nbf', 'iat', 'cti']

/** @type {(why: string) => never} */
const _refuse = why => { throw new RangeError('cwt: ' + why) }

/** @type {(why: string, name?: string) => never} */
function _reject(why, name='CWT_ClaimsError') {
  let err = new Error('cwt: ' + why)
  err.name = name
  throw err
}

/** @type {(v: any) => string} */
const _text = v => 'string' === typeof v ? v : _type_error()

/** @type {(name: string, v: any) => number} */
const _seconds = (name, v) => 'number' !== typeof v ? _type_error()
  : Number.isFinite(v) ? v : _refuse(name + ' is not finite')

/**
 * Checks the type of a claim, and gives its value. An `aud` may be an array, RFC 8392 §3.1.3
 * @type {(name: string, v: any) => any}
 */
const _value = (name, v) =>
  'cti' === name ? _u8(v)
  : 'aud' === name && Array.isArray(v) ? Array.from(v, _text)
  : _NAMES.indexOf(name) < 3 ? _text(v)
  : _seconds(name, v)

/** @type {CBOR_Writer<string[]>} */
const _w_texts = (c, v) => w_array(c, v, w_text)

/** @type {(z: [any, any][]) => Map<any, any>} */
function _unique(z) {
  let m = new Map(z)
  return m.size === z.length ? m : _refuse('duplicate label')
}

/**
 * Encodes claims, as the payload for `cose_sign1`, `cose_mac0` or `cose_encrypt0`. Types
 * are checked as `cwt_claims` does, but not whether the values make sense.
 * @param {CWT_NewClaims} claims `others` must not have the labels of claims with a name, 1 to 7
 * @param {CBOR_Writer} [fn] writer for the values of `others`; the default is only for
 *   bytes, text and integers. For any value, use `encode.enc` of encoder_core.js
 * @returns {Uint8Array}
 * @throws {TypeError} for a claim or label of the wrong type, undefined included, and for `others` in
 *   a plain object
 * @throws {RangeError} without `exp`, unless it is null; for a time that is not finite, a name
 *   that is not known, and a label in `others` that is there twice or has a name
 */
function cwt_payload(claims, fn=cose_value) {
  if (!claims || 'object' !== typeof claims) _type_error()
  let {others=[], ...named} = /** @type {any} */ (claims)
  if (undefined === named.exp) _refuse('exp is missing: use null for a token that never expires')
  if (null === named.exp) delete named.exp
  for (let name in named) if (!_NAMES.includes(name)) _refuse('unknown name: use its label, in others')

  let /** @type {[number | string, [CBOR_Writer, any]][]} */ z = []
  _NAMES.forEach((name, i) => {
    if (!(name in named)) return
    let v = _value(name, named[name])
    z.push([i+1, ['cti' === name ? w_bytes : Array.isArray(v) ? _w_texts : 'string' === typeof v ? w_text : w_number, v]])
  })
  for (let [k, v] of _unique([...others])) {
    if ('number' === typeof k && _NAMES[k-1]) _refuse('label of a claim that has a name')
    z.push([k, [fn, v]])
  }
  return encode_with(c => w_map(c, z, _label, (c, [fn, v]) => fn(c, v)))
}

/**
 * Reads the claims of a token, and checks them: that it is not expired, is valid already, and is
 * from `iss` and for `aud`.
 *
 * ONLY GIVE THIS CONTENT THAT WAS CHECKED: the `verified` of `cose_verify1`,
 * `cose_verify_mac0` or `cose_decrypt0`. It cannot tell, and anyone can write claims that pass here.
 *
 * Not checked: whether the token was used before, for which there is `cti`, or was revoked; what
 * `sub`, `iat` and `others` mean to you; nor who may use which `iss`, when you give none.
 * @param {COSE_Bytes} verified
 * @param {CWT_Options} [options]
 * @returns {CWT_Claims} its byte strings are views of `verified`
 * @throws {Error} named 'CWT_ExpiredError' for a token that is expired, but otherwise accepted
 * @throws {Error} named 'CWT_ClaimsError' for a token without `exp`, unless `exp: null`; before its
 *   `nbf`; with another `iss` than given, or none; with an `aud` that does not have the one given,
 *   or when none is given; and without `aud` when one is given
 * @throws {SyntaxError} for malformed CBOR
 * @throws {TypeError} for anything but a map of claims, and a claim or option of the wrong type;
 *   so also for a time with a tag, and an `iss` or `aud` option that is there but undefined
 * @throws {RangeError} for duplicate labels, also inside a claim, bytes after the map, a time or
 *   option that is not finite, and a negative `leeway`
 */
function cwt_claims(verified, options={}) {
  let {iss, aud, exp, now=Date.now()/1000, leeway=0} = options
  // undefined would skip a check that the caller asked for
  if ('iss' in options) _text(iss)
  if ('aud' in options) _text(aud)
  if (null != exp) _type_error()
  _seconds('now', now)
  if (_seconds('leeway', leeway) < 0) _refuse('leeway is negative')

  let m = decode_with(r_any_std, _u8(verified))
  if (has_dups(m)) _refuse('duplicate label')
  if (!(m instanceof Map)) _type_error()
  let /** @type {any} */ z = {}, others = new Map
  for (let [k, v] of m) {
    let name = 'number' === typeof k && _NAMES[k-1]
    if (name) z[name] = _value(name, v)
    else if ('string' === typeof k || 'bigint' === typeof k || Number.isInteger(k)) others.set(k, v)
    else _type_error()
  }

  if (undefined !== iss && iss !== z.iss) _reject('unexpected iss')
  // both undefined is a match, the only one without an audience
  if (![z.aud].flat().includes(aud)) _reject('unexpected aud')
  if (undefined === z.exp && null !== exp) _reject('exp is missing')
  // RFC 7519 §4.1.5 and §4.1.4: valid from `nbf` on, and until before `exp`
  if (undefined !== z.nbf && !(now >= z.nbf - leeway)) _reject('not valid yet')
  // last, so that this error means that nothing else is wrong
  if (undefined !== z.exp && !(now < z.exp + leeway)) _reject('expired', 'CWT_ExpiredError')
  return {...z, others}
}

/**
 * Tag 61 around a token, which marks it as a CWT where that is not known otherwise. The token must
 * have its own tag, as RFC 8392 §6 requires: `cose_sign1`, `cose_mac0` and
 * `cose_encrypt0` write it.
 * @param {CBOR_WCursor} c
 * @param {COSE_Bytes} token
 * @throws {TypeError} when `token` is not bytes
 */
const tag_cwt = (c, token) => {
  w_head(c, 6, 61)
  w_raw(c, token)
}

/**
 * The token inside tag 61, as a view of `u8`, for `cose_verify1`, `cose_verify_mac0` or
 * `cose_decrypt0`. NOTHING IS CHECKED but that the tag of a COSE message follows, as RFC 8392 §7.2 requires.
 * @param {COSE_Bytes} u8
 * @returns {Uint8Array}
 * @throws {TypeError} for any other tag, or none
 * @throws {SyntaxError} for malformed or truncated tags
 */
function untag_cwt(u8) {
  let c = cbor_cursor(_u8(u8))
  r_tag(c, 61)
  let i = c.i
  return [16, 17, 18, 96, 97, 98].includes(r_tag(c)) ? c.u8.subarray(i) : _type_error()
}

export { cwt_payload, cwt_claims, tag_cwt, untag_cwt }
