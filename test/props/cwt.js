// Properties of tag_61_CWT.js: round trips of any claims, and that what is accepted follows from
// the rules of RFC 7519 §4.1, by an oracle here.
import { cat, w } from '../cbor.js'
import * as fc from 'fast-check'
import * as assert from '../assert.js'
import { w_map, w_array, w_int, w_text, w_bytes, w_number } from '../../src/encoder_core.js'
import { encode } from '../../src/encoder.js'
import { cwt_payload, cwt_claims, tag_cwt, untag_cwt } from '../../src/cose/tag_61_CWT.js'
import { prop } from './arbitraries.js'

const NAMES = ['iss', 'sub', 'aud', 'exp', 'nbf', 'iat', 'cti']
const str = fc.oneof(fc.constantFrom('', 'a', 'b', 'iss', '1'), fc.string({ unit: 'grapheme' }))
const seconds = fc.oneof(fc.integer(), fc.maxSafeInteger(), fc.double({ noNaN: true, noDefaultInfinity: true }))
const cti = fc.uint8Array({ maxLength: 40 })
const aud = fc.oneof(str, fc.array(str, { maxLength: 4 }))
const label = fc.oneof(fc.constantFrom(...NAMES, '1', '4', '__proto__', 'others', 0, 8, -1), fc.maxSafeInteger(), str)
  .filter(k => !(k >= 1 && k <= 7 && typeof k === 'number'))
const others = fc.uniqueArray(fc.tuple(label, fc.oneof(str, fc.maxSafeInteger(), cti)), { selector: z => z[0], comparator: 'SameValueZero' })
  .map(z => new Map(z))
const claims = fc.record({ iss: str, sub: str, aud, exp: seconds, nbf: seconds, iat: seconds, cti, others }, { requiredKeys: ['others'] })

const caught = fn => { try { fn() } catch (err) { return err } }
/** Options with which a token must pass, if the times allow. */
const accepts = z => ({ ...('exp' in z ? {} : { exp: null }), ...('aud' in z && { aud: [z.aud].flat()[0] }) })
const by_label = (a, b) => NAMES.indexOf(a[0]) - NAMES.indexOf(b[0])
const ordered = ({ others, ...z }) => ({ ...Object.fromEntries(Object.entries(z).sort(by_label)), others })

export const round_trips = {
  'any claims, through bytes': prop(claims, z => {
    fc.pre(z.aud?.length !== 0 || z.aud === '')
    const u8 = cwt_payload({ exp: null, ...z })
    const now = z.nbf ?? -Number.MAX_VALUE
    fc.pre(!('exp' in z) || now < z.exp)
    const got = cwt_claims(u8, { ...accepts(z), now })
    assert.expect(got, ordered(z))
    assert.bytes(cwt_payload({ exp: null, ...got }), assert.hex(u8))
  }),
  'to the labels of the RFC': prop(claims, ({ others, ...z }) => {
    const value = (c, v) => typeof v === 'string' ? w_text(c, v) : typeof v === 'number' ? w_number(c, v) : Array.isArray(v) ? w_array(c, v, w_text) : w_bytes(c, v)
    const want = w(w_map, Object.entries(z).sort(by_label).map(([k, v]) => [NAMES.indexOf(k) + 1, v]), w_int, value)
    assert.bytes(cwt_payload({ exp: null, ...z }), assert.hex(want))
  }),
  'tag 61': prop(cti, u8 => {
    const token = cat(0xd2, w(w_bytes, u8))
    assert.expect(untag_cwt(w(tag_cwt, token)), token)
  }),
}

// Close together, so that all outcomes are common
const near = fc.integer({ min: -4, max: 4 }).map(n => n / 2), name = fc.constantFrom('a', 'b', 'c')
const opt = arb => fc.option(arb, { nil: undefined })
const drop = z => Object.fromEntries(Object.entries(z).filter(([, v]) => v !== undefined))
export const what_is_accepted = {
  'follows from the rules': prop(
    fc.record({ iss: opt(name), aud: opt(fc.oneof(name, fc.array(name, { maxLength: 3 }))), exp: opt(near), nbf: opt(near) }),
    fc.record({ iss: opt(name), aud: opt(name), now: near, leeway: opt(near.map(Math.abs)) }), fc.boolean(), (token, options, no_exp) => {
      const { iss, aud, now, leeway = 0 } = options
      const others_ok = (iss === undefined || token.iss === iss)
        && (token.aud === undefined ? aud === undefined : aud !== undefined && (token.aud === aud || Array.isArray(token.aud) && token.aud.includes(aud)))
        && (token.exp !== undefined || no_exp) && (token.nbf === undefined || now + leeway >= token.nbf)
      const expired = token.exp !== undefined && now - leeway >= token.exp
      const err = caught(() => cwt_claims(cwt_payload({ exp: null, ...drop(token) }), { ...drop(options), ...(no_exp && { exp: null }) }))
      assert.equal(err?.name, !others_ok ? 'CWT_ClaimsError' : expired ? 'CWT_ExpiredError' : undefined)
    }),
}

const item = fc.oneof(fc.integer({ min: -2, max: 9 }), str, cti, fc.boolean(), fc.constant(null), fc.array(str, { maxLength: 2 }))
const finite = v => typeof v === 'number', is_text = v => typeof v === 'string'
const TYPES = [is_text, is_text, v => is_text(v) || Array.isArray(v), finite, finite, finite, v => v instanceof Uint8Array]
export const any_map = {
  'gives claims of the right types, or a known error': prop(fc.array(fc.tuple(fc.oneof(fc.integer({ min: 0, max: 9 }), str), item), { maxLength: 5 }), pairs => {
    let z
    const err = caught(() => { z = cwt_claims(w(w_map, pairs, encode.enc), { exp: null, now: 0 }) })
    if (err) return assert.ok(['TypeError', 'RangeError', 'CWT_ClaimsError', 'CWT_ExpiredError'].includes(err.name), err.name)
    const m = new Map(pairs)
    assert.equal(m.size, pairs.length)
    NAMES.forEach((name, i) => {
      assert.equal(name in z, m.has(i + 1))
      if (name in z) assert.ok(TYPES[i](z[name]), name)
    })
    assert.equal(Object.keys(z).length - 1 + z.others.size, m.size)
  }),
}
