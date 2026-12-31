// COSE_Key to and from JWK: every rule for what is refused, that no secret is given out
// without asking, and that errors have no key material in them. No cryptography here;
// cose_key_crypto.js has real keys.
import * as assert from '../assert.js'
import { w, cat, from_hex, hex_bytes, utf8_text, array, map, tag, DUPS_INSIDE } from '../cbor.js'
import { w_bytes, w_int } from '../../src/encoder_core.js'
import { decode_with, r_any, r_any_std, as_obj, by_tag, lut_basic, lut_typed_array } from '../../src/decoder.js'
import { rtag_bignum } from '../../src/tags.js'
import { jwk_from_cose_key, jwks_from_cose_key_set, cose_key_from_jwk } from '../../src/cose/cose_key.js'

const READERS = { r_any, r_any_std, r_bignums: r_any.with({ tag: by_tag(lut_basic, lut_typed_array, [[2, rtag_bignum], [3, rtag_bignum]]) }) }

/** `size` bytes that start at `n`, so that each field has others, none starting with zero. */
const fill = (n, size) => Uint8Array.from({ length: size }, (_, i) => (n + i * 7) % 255 + 1)
const b64url = u8 => btoa(String.fromCharCode(...u8)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')

// Tables of our own, from RFC 9053 §7, RFC 8230 §4, RFC 7518 §6 and RFC 8037 §2:
// [labels by JWK name], in the order that they are written, public ones first
const OKP = { x: -2, d: -4 }, EC = { x: -2, y: -3, d: -4 }
const RSA = { n: -1, e: -2, d: -3, p: -4, q: -5, dp: -6, dq: -7, qi: -8 }
const curve = (jwk_kty, kty, crv, id, size, labels) => ({ kty, jwk: { kty: jwk_kty, crv }, common: [[-1, id]], labels, size: () => size, secrets: ['d'] })
const KEYS = {
  'P-256': curve('EC', 2, 'P-256', 1, 32, EC),
  'P-384': curve('EC', 2, 'P-384', 2, 48, EC),
  'P-521': curve('EC', 2, 'P-521', 3, 66, EC),
  X25519: curve('OKP', 1, 'X25519', 4, 32, OKP),
  X448: curve('OKP', 1, 'X448', 5, 56, OKP),
  Ed25519: curve('OKP', 1, 'Ed25519', 6, 32, OKP),
  Ed448: curve('OKP', 1, 'Ed448', 7, 57, OKP),
  RSA: { kty: 3, jwk: { kty: 'RSA' }, common: [], labels: RSA, size: k => ({ e: 3, n: 256, d: 256 })[k] ?? 128, secrets: ['d', 'p', 'q', 'dp', 'dq', 'qi'] },
  Symmetric: { kty: 4, jwk: { kty: 'oct' }, common: [], labels: { k: -1 }, size: () => 32, secrets: ['k'] },
}
/** Both forms of a key, made without the library. */
function key(name, is_private) {
  const { kty, jwk, common, labels, size, secrets } = KEYS[name]
  const names = Object.keys(labels).filter(k => is_private || !secrets.includes(k))
  const fields = names.map((k, i) => [k, fill(i * 31 + 1, size(k))])
  return {
    name, fields,
    cose: new Map([[1, kty], ...common, ...fields.map(([k, u8]) => [labels[k], u8])]),
    jwk: { ...jwk, ...Object.fromEntries(fields.map(([k, u8]) => [k, b64url(u8)])) },
    secrets: secrets.filter(k => names.includes(k)), labels,
  }
}
const PUBLIC = Object.keys(KEYS).filter(k => k !== 'Symmetric').map(k => key(k, false))
const PRIVATE = Object.keys(KEYS).map(k => key(k, true))
const ALL = [...PUBLIC, ...PRIVATE]
const pub = name => PUBLIC.find(k => k.name === name), priv = name => PRIVATE.find(k => k.name === name)

const value = v => v instanceof Uint8Array ? w(w_bytes, v) : typeof v === 'string' ? utf8_text(v) : Array.isArray(v) ? array(...v.map(value))
  : v === true ? 0xf5 : v === false ? 0xf4 : v === null ? 0xf6 : v === undefined ? 0xf7 : w(w_int, v)
const encoded = m => map(...[...m].flat().map(value))
const but = (m, ...kv) => new Map([...m, ...kv])
const without = (m, ...labels) => new Map([...m].filter(([k]) => !labels.includes(k)))
const omit = (o, ...names) => Object.fromEntries(Object.entries(o).filter(([k]) => !names.includes(k)))
const SECRET = { secret: true }

// Every message there may be. As all are fixed, none has key material
const FIELD_NAMES = ['x', 'y', 'n', 'e', 'd', 'p', 'q', 'dp', 'dq', 'qi', 'k']
const MESSAGES = new Set(['', ...[
  'key holds a secret', 'kty is missing', 'crv is missing', 'unknown key type', 'unknown curve for this key type',
  'RSA with more than two primes is not supported', 'compressed points are not supported', 'Base IV is not supported',
  'duplicate label', 'duplicate key_ops', 'unknown key_ops for this key type', 'empty key set', 'not valid base64url',
  'use has no equal in COSE: give key_ops instead', 'ext has no equal in COSE',
  'alg of a JWK is not converted: give it as an option',
  ...FIELD_NAMES.flatMap(k => [`${k} is missing`, `${k} has a wrong length`]),
].map(s => `cose: ${s}`)])

function refused(fn, name, message) {
  const err = assert.throws(fn)
  assert.equal(err.name, name, `expected ${name}, got ${err.name}: ${err.message}`)
  assert.ok(MESSAGES.has(err.message), `message that is not known: ${err.message}`)
  assert.equal(err.cause, undefined)
  assert.equal(Object.keys(err).filter(k => !['line', 'column', 'sourceURL'].includes(k)).join(), '') // Bun adds these
  if (message) assert.equal(err.message, `cose: ${message}`)
}
/** Refused also with `secret`, whichever reader was used. */
const refused_cose = (m, name, message) => {
  for (const r of Object.values(READERS)) refused(() => jwk_from_cose_key(decode_with(r, encoded(m)), SECRET), name, message)
}
const refused_jwk = (jwk, name, message, options) => refused(() => cose_key_from_jwk(jwk, { ...SECRET, ...options }), name, message)
const by_name = (keys, fn) => Object.fromEntries(keys.map(k => [`${k.name}${k.secrets.length ? ', secret' : ''}`, () => fn(k)]))


//////////////////////////////////////////////////////
// What converts

export const to_jwk = by_name(ALL, ({ cose, jwk }) => {
  for (const r of Object.values(READERS))
    assert.expect(jwk_from_cose_key(decode_with(r, encoded(cose)), SECRET), { jwk, kid: undefined, alg: undefined })
})
export const from_jwk = by_name(ALL, ({ cose, jwk }) => {
  assert.bytes(cose_key_from_jwk(jwk, SECRET), assert.hex(encoded(cose)))
})
export const public_keys_need_no_options = by_name(PUBLIC, ({ cose, jwk }) => {
  assert.expect(jwk_from_cose_key(cose).jwk, jwk)
  assert.bytes(cose_key_from_jwk(jwk), assert.hex(encoded(cose)))
})

const KID = from_hex('00ff6b')
export const kid_and_alg = {
  'are beside the JWK, not in it'() {
    const { jwk, kid, alg } = jwk_from_cose_key(but(pub('P-256').cose, [2, KID], [3, -7]))
    assert.expect(jwk, pub('P-256').jwk)
    assert.expect(kid, KID)
    assert.equal(alg, -7)
  },
  'are written, after kty'() {
    const { jwk, cose } = pub('P-256')
    const want = [[1, 2], [2, KID], [3, -7], ...without(cose, 1)]
    for (const kid of [KID, KID.slice().buffer])
      assert.bytes(cose_key_from_jwk(jwk, { kid, alg: -7 }), assert.hex(encoded(new Map(want))))
  },
  'alg may be text'() {
    const { jwk } = pub('RSA')
    assert.equal(jwk_from_cose_key(decode_with(r_any, cose_key_from_jwk(jwk, { alg: 'mine' }))).alg, 'mine')
  },
  'a result can be given back as options'() {
    const u8 = encoded(new Map([[1, 2], [2, KID], [3, -7], ...without(pub('P-256').cose, 1)]))
    const res = jwk_from_cose_key(decode_with(r_any, u8))
    assert.bytes(cose_key_from_jwk(res.jwk, res), assert.hex(u8))
  },
  'of the wrong type throw TypeError'() {
    const { cose, jwk } = pub('P-256')
    for (const v of ['11', 11, null, undefined, true, [KID]]) refused_cose(but(cose, [2, v]), 'TypeError')
    for (const v of [KID, null, undefined, true, [-7]]) refused_cose(but(cose, [3, v]), 'TypeError')
    refused(() => jwk_from_cose_key(but(cose, [3, -7.5])), 'TypeError')
    for (const kid of ['11', 11, null, [1]]) refused_jwk(jwk, 'TypeError', '', { kid })
    for (const alg of [KID, 1.5, null, true, NaN]) refused_jwk(jwk, 'TypeError', '', { alg })
  },
}


//////////////////////////////////////////////////////
// Secrets are opt-in

const HOLDS = 'key holds a secret'
const NOT_TRUE = [undefined, {}, { secret: undefined }, { secret: false }, { secret: 1 }, { secret: 'true' }]
export const secrets = {
  'to JWK: throws without secret: true': by_name(PRIVATE, ({ cose }) => {
    for (const options of NOT_TRUE) for (const r of Object.values(READERS))
      refused(() => jwk_from_cose_key(decode_with(r, encoded(cose)), options), 'RangeError', HOLDS)
  }),
  'from JWK: throws without secret: true': by_name(PRIVATE, ({ jwk }) => {
    for (const options of NOT_TRUE) refused(() => cose_key_from_jwk(jwk, options), 'RangeError', HOLDS)
  }),
  'any one private field is enough, whatever its value': by_name(PRIVATE, ({ cose, jwk, secrets, labels }) => {
    for (const k of secrets) {
      const others = secrets.filter(s => s !== k)
      const m = without(cose, ...others.map(s => labels[s])), j = omit(jwk, ...others)
      for (const v of [cose.get(labels[k]), new Uint8Array(0), null, undefined, 0, 'a'])
        for (const r of Object.values(READERS))
          refused(() => jwk_from_cose_key(decode_with(r, encoded(but(m, [labels[k], v])))), 'RangeError', HOLDS)
      for (const v of [jwk[k], '', null, 0, []]) refused(() => cose_key_from_jwk({ ...j, [k]: v }), 'RangeError', HOLDS)
    }
  }),
  'comes before any other reason to refuse a key'() {
    const { cose } = priv('P-256')
    for (const m of [but(cose, [-1, 8]), without(cose, -1), but(cose, [-3, true]), without(cose, -2, -3), but(cose, [5, KID]), but(cose, [4, [99]])])
      refused(() => jwk_from_cose_key(m), 'RangeError', HOLDS)
    const { jwk } = priv('P-256')
    for (const j of [{ ...jwk, kty: 'other' }, { ...jwk, crv: 'secp256k1' }, omit(jwk, 'kty'), { ...jwk, use: 'sig' }])
      refused(() => cose_key_from_jwk(j), 'RangeError', HOLDS)
  },
  'primes of RSA with more than two are a secret too'() {
    for (const label of [-9, -10, -11, -12]) refused(() => jwk_from_cose_key(but(pub('RSA').cose, [label, []])), 'RangeError', HOLDS)
    refused(() => cose_key_from_jwk({ ...pub('RSA').jwk, oth: [] }), 'RangeError', HOLDS)
  },
  'with duplicate labels, any of them counts'() {
    const pairs = [...pub('P-256').cose], k = fill(9, 32)
    for (const z of [
      [...pairs, [-4, k]], [[-4, k], ...pairs], [...pairs, [-4, k], [-4, k]],
      [[1, 4], ...pairs], [...pairs, [1, 4]], // symmetric as well, and then -1 is the key
    ]) {
      refused(() => jwk_from_cose_key(z), 'RangeError', HOLDS)
      const u8 = map(...z.flat().map(value))
      for (const r of Object.values(READERS)) {
        refused(() => jwk_from_cose_key(decode_with(r, u8)), 'RangeError', HOLDS)
        refused(() => jwks_from_cose_key_set([decode_with(r, u8)]), 'RangeError', HOLDS)
      }
    }
  },
  // a label is an integer, not a bignum: a reader that converts it gives -4n for one, which is not the label -4
  'under a label that is a bignum, is not a key'() {
    const { cose, jwk } = pub('P-256'), k = w(w_bytes, fill(9, 32))
    const entries = [...cose].flat().map(value), secret = (...label) => map(...entries, cat(...label), k)
    for (const [name, r] of Object.entries(READERS)) for (const label of ['c34103', 'c3420003', 'd90103c34103']) {
      const u8 = secret(from_hex(label))
      for (const options of [undefined, SECRET]) refused(() => jwk_from_cose_key(decode_with(r, u8), options), 'TypeError')
      assert.expect(jwks_from_cose_key_set(decode_with(r, array(u8, encoded(cose)))).map(z => z.jwk), [jwk], name)
      // with the secret under its own label too, that is noticed first
      const both = map(...entries, from_hex(label), k, value(-4), k)
      refused(() => jwk_from_cose_key(decode_with(r, both)), 'RangeError', HOLDS)
      refused(() => jwks_from_cose_key_set(decode_with(r, array(both))), 'RangeError', HOLDS)
    }
  },
  'a label that is there as a bignum too is refused'() {
    const { cose } = pub('P-256')
    for (const r of Object.values(READERS)) for (const [label, v] of [['c24101', 2], ['c24101', 4], ['c2420002', KID], ['c34100', 1], ['c240', 1]]) {
      const u8 = map(...[...cose].flat().map(value), from_hex(label), value(v))
      refused(() => jwk_from_cose_key(decode_with(r, u8)), 'TypeError')
      assert.expect(jwks_from_cose_key_set(decode_with(r, array(u8))), [])
    }
  },
  'also one that was added to a map with duplicate labels, or deleted from it'() {
    const { cose } = pub('P-256'), k = fill(9, 32)
    for (const r of Object.values(READERS)) {
      const added = decode_with(r, map(...[...cose, [2, KID], [2, KID]].flat().map(value))).set(-4, k)
      const deleted = decode_with(r, map(...[...cose, [-4, k], [-4, k]].flat().map(value)))
      deleted.delete(-4)
      for (const z of [added, deleted]) {
        refused(() => jwk_from_cose_key(z), 'RangeError', HOLDS)
        refused(() => jwks_from_cose_key_set([z]), 'RangeError', HOLDS)
      }
    }
  },
  'a private field of another type is not dropped from a JWK'() {
    for (const k of ['k', 'p', 'oth']) refused(() => cose_key_from_jwk({ ...pub('Ed25519').jwk, [k]: 'AQAB' }), 'RangeError', HOLDS)
  },
  'a member that is undefined is not there'() {
    const { jwk, cose } = pub('P-256')
    assert.bytes(cose_key_from_jwk({ ...jwk, d: undefined, use: undefined, alg: undefined }), assert.hex(encoded(cose)))
  },
}


//////////////////////////////////////////////////////
// What is refused

const wrong_sizes = n => [0, 1, n - 1, n + 1, 2 * n]
export const fields = {
  'missing': by_name(ALL, ({ cose, jwk, labels, fields }) => {
    for (const [k] of fields) {
      // without its only private field, a key is public
      if (k === 'd' && !('n' in labels)) continue
      refused_cose(without(cose, labels[k]), 'RangeError', `${k} is missing`)
      refused_jwk(omit(jwk, k), 'RangeError', `${k} is missing`)
    }
  }),
  'of the wrong type': by_name(ALL, ({ cose, jwk, labels, fields }) => {
    for (const [k, u8] of fields) {
      for (const v of ['a', 1, null, undefined, [u8], ...(k === 'y' ? [] : [true])]) refused_cose(but(cose, [labels[k], v]), 'TypeError')
      for (const v of [1, null, true, u8, [jwk[k]]]) refused_jwk({ ...jwk, [k]: v }, 'TypeError')
    }
  }),
  'of a curve, of another length': by_name(ALL.filter(k => k.jwk.crv), ({ cose, jwk, labels, fields }) => {
    for (const [k, u8] of fields) for (const n of wrong_sizes(u8.length)) {
      refused_cose(but(cose, [labels[k], fill(1, n)]), 'RangeError', `${k} has a wrong length`)
      refused_jwk({ ...jwk, [k]: b64url(fill(1, n)) }, 'RangeError', `${k} has a wrong length`)
    }
  }),
  'of a curve keep leading zeros': by_name(ALL.filter(k => k.jwk.crv), ({ cose, labels, fields }) => {
    for (const [k, u8] of fields) {
      const z = u8.slice()
      z.fill(0, 0, 2)
      const m = but(cose, [labels[k], z]), { jwk } = jwk_from_cose_key(m, SECRET)
      assert.equal(jwk[k], b64url(z))
      assert.bytes(cose_key_from_jwk(jwk, SECRET), assert.hex(encoded(m)))
      refused_cose(but(cose, [labels[k], z.subarray(2)]), 'RangeError', `${k} has a wrong length`)
    }
  }),
  'of RSA: empty, zero, or with leading zeros'() {
    const { cose, jwk, labels, fields } = priv('RSA')
    for (const [k, u8] of fields) for (const bad of [cat(), cat(0), cat(0, u8), cat(0, 0, u8)]) {
      refused_cose(but(cose, [labels[k], bad]), 'RangeError', `${k} has a wrong length`)
      refused_jwk({ ...jwk, [k]: b64url(bad) }, 'RangeError', `${k} has a wrong length`)
    }
  },
  'an empty symmetric key; any other length is kept'() {
    const { cose } = priv('Symmetric')
    refused_cose(but(cose, [-1, cat()]), 'RangeError', 'k has a wrong length')
    refused_jwk({ kty: 'oct', k: '' }, 'RangeError', 'k has a wrong length')
    for (const k of [cat(0), cat(0, 0, 1), fill(3, 100)]) {
      const { jwk } = jwk_from_cose_key(but(cose, [-1, k]), SECRET)
      assert.expect(jwk, { kty: 'oct', k: b64url(k) })
      assert.bytes(cose_key_from_jwk(jwk, SECRET), assert.hex(encoded(but(cose, [-1, k]))))
    }
  },
  'base64url in any but its one form': by_name(ALL, ({ jwk, fields }) => {
    for (const [k, u8] of fields) {
      const s = jwk[k], pad = '='.repeat((4 - s.length % 4) % 4), last = s.at(-1)
      const bad = [' ' + s, s + '\n', s.slice(0, 4) + ' ' + s.slice(4), s + '=', s.slice(0, -1) + '+', s.slice(0, -1) + '/', s + '*', s.slice(0, 1), 'é' + s]
      if (pad) bad.push(s + pad)
      // bits after the last byte, which must be zero
      if (u8.length % 3) {
        const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
        bad.push(s.slice(0, -1) + ABC[ABC.indexOf(last) + 1])
      }
      for (const v of bad) refused_jwk({ ...jwk, [k]: v }, 'RangeError', 'not valid base64url')
    }
  }),
  'compressed points'() {
    for (const name of ['P-256', 'P-384', 'P-521']) for (const y of [true, false])
      for (const k of [pub(name), priv(name)]) refused_cose(but(k.cose, [-3, y]), 'RangeError', 'compressed points are not supported')
  },
  'a private key without its public part'() { // allowed by RFC 9053 §7.1.1, but no JWK
    refused_cose(without(priv('P-256').cose, -2, -3), 'RangeError', 'x is missing')
    refused_cose(without(priv('Ed25519').cose, -2), 'RangeError', 'x is missing')
  },
  'RSA with more than two primes'() {
    const why = ['RangeError', 'RSA with more than two primes is not supported'], { cose, jwk } = priv('RSA')
    for (const label of [-9, -10, -11, -12]) refused_cose(but(cose, [label, []]), ...why)
    for (const oth of [[], null, [{ r: 'AQAB', d: 'AQAB', t: 'AQAB' }]]) refused_jwk({ ...jwk, oth }, ...why)
  },
  'labels and members that are not known are ignored'() {
    const { cose, jwk } = pub('Ed25519')
    assert.expect(jwk_from_cose_key(decode_with(r_any, encoded(but(cose, [6, 1], ['x', 1], [-70000, KID], [-3, KID], [2 ** 60, 1])))).jwk, jwk)
    assert.bytes(cose_key_from_jwk({ ...jwk, kid: 'a', x5u: 'http://a.example', y: 'AQ' }), assert.hex(encoded(cose)))
  },
}

export const types_and_curves = {
  'unknown, or missing'() {
    const { cose, jwk } = pub('P-256')
    for (const kty of [0, 5, 6, 7, -1, 'EC2', 'EC', '2']) refused_cose(but(cose, [1, kty]), 'RangeError', 'unknown key type')
    for (const kty of ['EC2', 'ec', 'AKP', '', 'constructor', '__proto__', 2]) refused_jwk({ ...jwk, kty }, 'RangeError', 'unknown key type')
    for (const crv of [0, 8, 9, 256, -1, 'P-256', '1']) refused_cose(but(cose, [-1, crv]), 'RangeError', 'unknown curve for this key type')
    for (const crv of ['secp256k1', 'p-256', '', 'constructor', '__proto__', 1]) refused_jwk({ ...jwk, crv }, 'RangeError', 'unknown curve for this key type')
    refused_cose(without(cose, 1), 'RangeError', 'kty is missing')
    refused_cose(without(cose, -1), 'RangeError', 'crv is missing')
    refused_jwk(omit(jwk, 'kty'), 'RangeError', 'kty is missing')
    refused_jwk(omit(jwk, 'crv'), 'RangeError', 'crv is missing')
  },
  'of the wrong type'() {
    const { cose, jwk } = pub('P-256')
    for (const v of [KID, true, [2]]) for (const label of [1, -1]) refused_cose(but(cose, [label, v]), 'TypeError')
    for (const v of [true, ['EC'], {}, 1.5]) for (const k of ['kty', 'crv']) refused_jwk({ ...jwk, [k]: v }, 'TypeError')
  },
  'a curve that belongs to another type'() {
    for (const { cose, jwk } of PUBLIC) for (const other of PUBLIC) {
      if (!jwk.crv || !other.jwk.crv || jwk.kty === other.jwk.kty) continue
      refused_cose(but(cose, [-1, other.cose.get(-1)]), 'RangeError', 'unknown curve for this key type')
      refused_jwk({ ...jwk, crv: other.jwk.crv }, 'RangeError', 'unknown curve for this key type')
    }
  },
  'every number of a curve is only that curve'() {
    for (const kty of [1, 2]) for (let id = -3; id < 12; id++) {
      const k = PUBLIC.find(k => k.cose.get(1) === kty && k.cose.get(-1) === id)
      if (k) assert.equal(jwk_from_cose_key(k.cose).jwk.crv, k.name)
      else refused_cose(but(pub(kty === 1 ? 'Ed25519' : 'P-256').cose, [-1, id]), 'RangeError', 'unknown curve for this key type')
    }
  },
}

export const maps = {
  'a key in tag 275 is refused, but not the set that it is in'() {
    const { cose, jwk } = pub('P-256'), entries = array(...[...cose].map(([k, v]) => array(value(k), value(v))))
    for (const [name, r] of Object.entries(READERS)) for (const content of [encoded(cose), entries, map(encoded(cose), 1), array(encoded(cose))]) {
      const u8 = tag(275, content)
      refused(() => jwk_from_cose_key(decode_with(r, u8)), 'TypeError')
      assert.expect(jwks_from_cose_key_set(decode_with(r, array(u8, encoded(cose)))).map(z => z.jwk), [jwk], name)
    }
  },
  'duplicate labels, when the reader keeps them'() {
    const { cose } = pub('P-256')
    for (const [k, v] of [...cose, [2, KID], [99, 1], ['x', 1]]) {
      const u8 = map(...[...cose, [k, v], [k, v]].flat().map(value))
      for (const r of Object.values(READERS)) refused(() => jwk_from_cose_key(decode_with(r, u8)), 'RangeError', 'duplicate label')
    }
    for (const v of DUPS_INSIDE) for (const r of Object.values(READERS))
      refused(() => jwk_from_cose_key(decode_with(r, map(...[...cose].flat().map(value), value(99), v))), 'RangeError', 'duplicate label')
  },
  'anything but a map with labels'() {
    const { cose } = pub('P-256'), u8 = encoded(cose)
    for (const v of [undefined, null, 0, 'a', u8, new Date(0), [1], [[1]], [[1, 2, 3]], new Set([1]), new Map([[KID, 1]]), new Map([[null, 1]]), but(cose, [1.5, 1]),
      decode_with(r_any, tag(18, u8))]) refused(() => jwk_from_cose_key(v), 'TypeError')
    // an object has only labels that are text, which are never those of a key
    for (const v of [new Map(), {}, as_obj(cose), decode_with(r_any, map())]) refused(() => jwk_from_cose_key(v), 'RangeError', 'kty is missing')
    refused(() => jwk_from_cose_key([]), 'RangeError', 'kty is missing')
    for (const v of [undefined, null, 0, '{}', true]) refused(() => cose_key_from_jwk(v), 'TypeError')
    refused(() => cose_key_from_jwk({}), 'RangeError', 'kty is missing')
  },
}


//////////////////////////////////////////////////////
// Restrictions on use

const OPS = ['sign', 'verify', 'encrypt', 'decrypt', 'wrapKey', 'unwrapKey', 'deriveKey', 'deriveBits'] // from 1
const MAC_OPS = [[9, 'sign'], [10, 'verify']]
export const restrictions = {
  'key_ops convert, by the type of key'() {
    for (const { cose, jwk, name } of PRIVATE) {
      const ops = [...OPS.map((op, i) => [i + 1, op]).slice(name === 'Symmetric' ? 2 : 0), ...(name === 'Symmetric' ? MAC_OPS : [])]
      for (const some of [...ops.map(op => [op]), ops, ops.toReversed(), []]) {
        const nums = some.map(op => op[0]), names = some.map(op => op[1])
        const res = jwk_from_cose_key(decode_with(r_any_std, encoded(but(cose, [4, nums]))), SECRET).jwk
        assert.expect(res.key_ops, names)
        assert.expect(omit(res, 'key_ops'), jwk)
        const back = decode_with(r_any, cose_key_from_jwk({ ...jwk, key_ops: names }, SECRET))
        assert.expect(back.get(4), nums)
      }
    }
  },
  'key_ops that do not convert, for this type of key'() {
    const why = ['RangeError', 'unknown key_ops for this key type']
    for (const { cose, jwk, name } of PRIVATE) {
      const other = name === 'Symmetric' ? [1, 2] : [9, 10]
      for (const op of [0, -1, 11, 'sign', '3', 'mine', ...other]) {
        refused_cose(but(cose, [4, [op]]), ...why)
        refused_cose(but(cose, [4, [3, op]]), ...why)
      }
      for (const op of ['MAC create', 'Sign', '', 'encapsulateKey', 'constructor', 1]) refused_jwk({ ...jwk, key_ops: ['encrypt', op] }, ...why)
    }
  },
  'key_ops repeated, or of the wrong type'() {
    const { cose, jwk } = pub('P-256')
    refused_cose(but(cose, [4, [2, 2]]), 'RangeError', 'duplicate key_ops')
    refused_jwk({ ...jwk, key_ops: ['verify', 'verify'] }, 'RangeError', 'duplicate key_ops')
    for (const v of [2, 'verify', null, undefined, KID, [KID], [null], [[2]]]) refused_cose(but(cose, [4, v]), 'TypeError')
    for (const v of ['verify', null, {}, [null], [['verify']]]) refused_jwk({ ...jwk, key_ops: v }, 'TypeError')
  },
  'a Base IV'() { refused_cose(but(priv('Symmetric').cose, [5, KID]), 'RangeError', 'Base IV is not supported') },
  'use, also when it agrees with key_ops'() {
    for (const more of [{ use: 'sig' }, { use: 'enc' }, { use: 'sig', key_ops: ['verify'] }, { use: null }])
      refused_jwk({ ...pub('P-256').jwk, ...more }, 'RangeError', 'use has no equal in COSE: give key_ops instead')
  },
  'ext, unless true'() {
    const { jwk, cose } = pub('P-256')
    assert.bytes(cose_key_from_jwk({ ...jwk, ext: true }), assert.hex(encoded(cose)))
    for (const ext of [false, null, 0, 'true']) refused_jwk({ ...jwk, ext }, 'RangeError', 'ext has no equal in COSE')
  },
  'alg of a JWK, unless one is given, or it is only the curve'() {
    const why = ['RangeError', 'alg of a JWK is not converted: give it as an option']
    for (const [name, alg] of [['P-256', 'ES256'], ['RSA', 'PS256'], ['Ed25519', 'EdDSA'], ['Ed25519', 'Ed448'], ['Ed25519', ''], ['RSA', null]]) {
      const { jwk } = pub(name)
      refused_jwk({ ...jwk, alg }, ...why)
      refused_jwk({ ...jwk, alg }, ...why, { alg: undefined })
      assert.equal(decode_with(r_any, cose_key_from_jwk({ ...jwk, alg }, { alg: -7 })).get(3), -7)
    }
    const { jwk, cose } = pub('Ed25519')
    assert.bytes(cose_key_from_jwk({ ...jwk, alg: 'Ed25519' }), assert.hex(encoded(cose))) // as Node and Bun export it
  },
}


//////////////////////////////////////////////////////
// Key sets

const set_of = (r, ...keys) => decode_with(r, array(...keys.map(k => k instanceof Map ? encoded(k) : k)))
export const key_sets = {
  'gives the same results as each key'() {
    const keys = PRIVATE.map(({ cose }, i) => but(cose, [2, cat(i)], [3, -i - 1]))
    for (const r of Object.values(READERS))
      assert.expect(jwks_from_cose_key_set(set_of(r, ...keys), SECRET), keys.map(k => jwk_from_cose_key(k, SECRET)))
  },
  'skips keys that are malformed or not known'() {
    const { cose, jwk } = pub('P-256')
    const bad = [
      map(), 0, 0xf6, utf8_text('a'), hex_bytes('01'), array(), array(1), tag(18, map()), map(hex_bytes('01'), 1),
      but(cose, [1, 7]), but(cose, [1, 'a']), without(cose, 1), but(cose, [-1, 8]), but(cose, [-3, true]), without(cose, -3),
      but(cose, [-2, KID]), but(cose, [2, 'a']), but(cose, [4, [99]]), but(cose, [5, KID]),
    ]
    for (const r of Object.values(READERS)) {
      assert.expect(jwks_from_cose_key_set(set_of(r, ...bad, cose, ...bad)).map(k => k.jwk), [jwk])
      assert.expect(jwks_from_cose_key_set(set_of(r, ...bad)), [])
    }
    const dup = map(...[...cose, [2, KID], [2, KID]].flat().map(value))
    assert.expect(jwks_from_cose_key_set(set_of(r_any_std, dup, cose)).map(k => k.jwk), [jwk])
  },
  'with a secret in any key throws, without secret: true'() {
    for (const { cose } of PRIVATE) for (const r of Object.values(READERS)) for (const options of NOT_TRUE)
      for (const keys of [[cose], [cose, pub('P-256').cose], [pub('P-256').cose, map(), cose]])
        refused(() => jwks_from_cose_key_set(set_of(r, ...keys), options), 'RangeError', HOLDS)
  },
  'also when that key would be skipped for another reason'() {
    const { cose } = priv('P-256')
    for (const bad of [but(cose, [-1, 8]), without(cose, -2, -3), but(cose, [-3, true]), but(cose, [-4, KID]), but(cose, [4, [99]])]) {
      refused(() => jwks_from_cose_key_set([pub('P-256').cose, bad]), 'RangeError', HOLDS)
      assert.equal(jwks_from_cose_key_set([pub('P-256').cose, bad], SECRET).length, 1)
    }
  },
  'an empty set, or anything but an array'() {
    refused(() => jwks_from_cose_key_set([]), 'RangeError', 'empty key set')
    for (const v of [undefined, null, 0, 'a', {}, KID, pub('P-256').cose, new Set()]) refused(() => jwks_from_cose_key_set(v), 'TypeError')
  },
  'a plain object, as decode gives for only text labels, is no key, and skipped'() {
    const { cose, jwk } = pub('P-256')
    for (const { cose: other } of ALL) assert.expect(jwks_from_cose_key_set([as_obj(other)]), [])
    for (const r of Object.values(READERS)) for (const v of [map(), map(value('x'), 1), map(value('1'), 4, value('-1'), value(KID))])
      assert.expect(jwks_from_cose_key_set(decode_with(r, array(v, encoded(cose)))).map(z => z.jwk), [jwk])
  },
}
