// CWT claims: every rule for what is refused, how each refusal can be told apart, and the exact
// boundaries of the times. No cryptography here; cwt_examples.js has whole tokens.
import * as assert from '../assert.js'
import { slow } from '../harness.js'
import { w, cat, from_hex, hex_bytes, utf8_text, array, map, tag, map_, text_, DUPS_INSIDE, deep_around } from '../cbor.js'
import { encode } from '../../src/encoder.js'
import { encode as core_encode, w_int, w_f16, w_f64, w_bytes } from '../../src/encoder_core.js'
import { decode, decode_with, r_pairs, r_any_std, as_map, Tag } from '../../src/decoder.js'
import { cwt_payload, cwt_claims, tag_cwt, untag_cwt } from '../../src/cose/tag_61_CWT.js'

const NOW = 1_700_000_000, CTI = from_hex('0b71')
const LABELS = { iss: 1, sub: 2, aud: 3, exp: 4, nbf: 5, iat: 6, cti: 7 }
const t = s => utf8_text(s), i = n => w(w_int, n), none = new Map

function refused(fn, name, message) {
  const err = assert.throws(fn)
  assert.equal(err.name, name, `expected ${name}, got ${err.name}: ${err.message}`)
  if (message) assert.equal(err.message, `cwt: ${message}`)
  return err
}
/** Claims from a map composed by hand, of labels and values that are already encoded. */
const read = (kv, options) => cwt_claims(map(...kv), { now: NOW, ...options })
const EXP = [4, i(NOW + 1)] // for tokens about something else


//////////////////////////////////////////////////////
// Writing

export const payload = {
  'every claim, by its label, in the order of the labels'() {
    const want = map(1, t('me'), 2, t('you'), 3, t('app'), 4, i(NOW), 5, i(1), 6, w(w_f64, 1.1), 7, hex_bytes('0b71'))
    const claims = { cti: CTI, iat: 1.1, nbf: 1, exp: NOW, aud: 'app', sub: 'you', iss: 'me' }
    assert.bytes(cwt_payload(claims), assert.hex(want))
    assert.bytes(cwt_payload({ ...claims, cti: CTI.slice().buffer }), assert.hex(want))
  },
  'an array for aud'() {
    assert.bytes(cwt_payload({ exp: 1, aud: ['a', 'b'] }), assert.hex(map(3, array(t('a'), t('b')), 4, 1)))
  },
  'others keep their label, after those with a name'() {
    const pairs = [[8, 'x'], [-70000, CTI], ['8', 9], ['exp', 5], [0, 1]]
    const want = map(4, 1, 8, t('x'), i(-70000), hex_bytes('0b71'), t('8'), 9, t('exp'), 5, 0, 1)
    for (const others of [pairs, new Map(pairs)])
      assert.bytes(cwt_payload({ exp: 1, others }), assert.hex(want))
  },
  'others of any type, with an encoder'() {
    const others = [[8, new Map([['a', [true]]])]]
    refused(() => cwt_payload({ exp: 1, others }), 'TypeError')
    assert.bytes(cwt_payload({ exp: 1, others }, encode.enc), assert.hex(map(4, 1, 8, map(t('a'), array(0xf5)))))
    for (const { enc } of [encode, core_encode]) assert.bytes(cwt_payload({ exp: 1, others: [[8, { a: [true] }]] }, enc), 'a2040108a1616181f5')
  },
  'exp is required, unless it is null'() {
    const message = 'exp is missing: use null for a token that never expires'
    refused(() => cwt_payload({}), 'RangeError', message)
    refused(() => cwt_payload({ iss: 'me', exp: undefined }), 'RangeError', message)
    assert.bytes(cwt_payload({ exp: null }), 'a0')
    assert.bytes(cwt_payload({ exp: null, iss: 'me' }), assert.hex(map(1, t('me'))))
  },
  'claims of the wrong type, undefined too'() {
    const text = [undefined, null, 1, CTI, {}, new String('a')], time = [undefined, null, '1', 1n, new Date, [1], true]
    const wrong = {
      iss: [...text, ['a']], sub: [...text, ['a']], aud: [...text, [1], ['a', null], [['a']], [, 'a']],
      exp: time.slice(2), nbf: time, iat: time, cti: [undefined, null, '0b71', 1, [1], Uint16Array.of(1)],
    }
    for (const [name, values] of Object.entries(wrong))
      for (const v of values) refused(() => cwt_payload({ exp: 1, [name]: v }), 'TypeError')
    refused(() => cwt_payload({ exp: 1, iss: '\ud800' }), 'TypeError')
  },
  'times that are not finite'() {
    for (const name of ['exp', 'nbf', 'iat'])
      for (const v of [NaN, Infinity, -Infinity]) refused(() => cwt_payload({ exp: 1, [name]: v }), 'RangeError', `${name} is not finite`)
  },
  'names that are not known, also labels as a property'() {
    for (const name of ['epx', 'jti', 'scope', '4', '8', 'toString'])
      refused(() => cwt_payload({ exp: 1, [name]: 1 }), 'RangeError', 'unknown name: use its label, in others')
  },
  'others with the label of a claim that has a name, twice the same, or of another type'() {
    for (const k of [1, 2, 3, 4, 5, 6, 7])
      refused(() => cwt_payload({ exp: null, others: [[k, 1]] }), 'RangeError', 'label of a claim that has a name')
    refused(() => cwt_payload({ exp: 1, others: [[8, 1], [8, 1]] }), 'RangeError', 'duplicate label')
    for (const k of [1.5, NaN, null, undefined, true, 8n, 4n, CTI]) {
      const err = refused(() => cwt_payload({ exp: 1, others: [[k, 1]] }), 'TypeError')
      assert.ok(!/BigInt/.test(err.message), 'refused by the engine, not on purpose')
    }
    for (const others of [null, 1, {}, { a: 1 }, { 4: 1 }, decode(map()), decode(map(t('a'), 1)), new Date(0), ['ab']]) refused(() => cwt_payload({ exp: 1, others }), 'TypeError')
  },
  'anything but an object'() {
    for (const v of [undefined, null, 'a', 1]) refused(() => cwt_payload(v), 'TypeError')
  },
}


//////////////////////////////////////////////////////
// Reading

export const claims = {
  'every claim, by name; those that are not there are not in the result'() {
    const all = { iss: 'me', sub: 'you', aud: 'app', exp: NOW + 1, nbf: NOW, iat: 1.5, cti: CTI }
    assert.expect(cwt_claims(cwt_payload(all), { now: NOW, aud: 'app' }), { ...all, others: none })
    assert.expect(read(EXP), { exp: NOW + 1, others: none })
    assert.expect(read([], { exp: null }), { others: none })
  },
  'an ArrayBuffer, and other valid encodings'() {
    assert.expect(cwt_claims(map(...EXP).buffer, { now: NOW }), { exp: NOW + 1, others: none })
    const u8 = map_(from_hex('1b0000000000000001'), text_(t('m'), t('e')), from_hex('1804'), w(w_f64, NOW + 1))
    assert.expect(cwt_claims(u8, { now: NOW, iss: 'me' }), { iss: 'me', exp: NOW + 1, others: none })
  },
  'a label that is text never passes for the claim of that name'() {
    const kv = Object.keys(LABELS).flatMap(k => [t(k), k === 'cti' ? hex_bytes('01') : k < 'f' || k === 'nbf' || k === 'iat' ? i(1) : t('me')])
    const others = as_map(decode_with(c => r_pairs(c, r_any_std), map(...kv)))
    assert.expect(read([...EXP, ...kv]), { exp: NOW + 1, others })
    refused(() => read([t('exp'), i(NOW + 1)]), 'CWT_ClaimsError', 'exp is missing')
    refused(() => read([...EXP, t('iss'), t('me')], { iss: 'me' }), 'CWT_ClaimsError', 'unexpected iss')
    refused(() => read([...EXP, t('aud'), t('app')], { aud: 'app' }), 'CWT_ClaimsError', 'unexpected aud')
    // nor numbers as text
    assert.expect(read([...EXP, t('1'), t('me'), t('4'), 0]).others, new Map([['1', 'me'], ['4', 0]]))
    // nor the reverse: a numbered claim is there only by its name
    assert.equal(read([...EXP, 1, t('me')]).others.size, 0)
  },
  'others by their own label, of any type'() {
    const big = from_hex('1bffffffffffffffff')
    const { others } = read([...EXP, 0, 1, 8, map(1, array(0xf5, 0xf6)), i(-1), tag(1, 5), t('__proto__'), t('x'), t('others'), 2, big, 3])
    assert.expect(others, new Map([[0, 1], [8, new Map([[1, [true, null]]])], [-1, new Tag(1, 5)], ['__proto__', 'x'], ['others', 2], [2n ** 64n - 1n, 3]]))
  },
  'claims of the wrong type'() {
    const text = [1, hex_bytes('61'), 0xf6, 0xf7, 0xf5, map(), tag(32, t('a:b'))]
    const time = [t('1'), hex_bytes('01'), 0xf6, 0xf7, 0xf5, array(1), map(), tag(1, i(NOW + 1)), tag(2, hex_bytes('01')), from_hex('1bffffffffffffffff')]
    const wrong = {
      iss: [...text, array(t('a'))], sub: [...text, array(t('a'))], aud: [...text, array(1), array(t('app'), 0xf6), array(array(t('app')))],
      exp: time, nbf: time, iat: time, cti: [1, t('a'), 0xf6, 0xf7, array(1), tag(24, hex_bytes('01'))],
    }
    for (const [name, values] of Object.entries(wrong))
      for (const v of values)
        for (const exp of [undefined, null]) {
          const kv = name === 'exp' ? [4, v] : [...EXP, LABELS[name], v]
          refused(() => read(kv, { exp, aud: 'app' }), 'TypeError')
        }
  },
  'times that are not finite'() {
    for (const name of ['exp', 'nbf', 'iat'])
      for (const v of [NaN, Infinity, -Infinity])
        for (const exp of [undefined, null])
          refused(() => read([...(name === 'exp' ? [] : EXP), LABELS[name], w(w_f16, v)], { exp }), 'RangeError', `${name} is not finite`)
  },
  'duplicate claims, also in another encoding, and inside a claim'() {
    for (const kv of [[...EXP, ...EXP], [...EXP, from_hex('1804'), i(NOW + 9)], [...EXP, t('a'), 1, t('a'), 1], [...EXP, 8, map(1, 1, 1, 2)]])
      refused(() => read(kv), 'RangeError', 'duplicate label')
    for (const v of DUPS_INSIDE) {
      refused(() => read([...EXP, 8, v]), 'RangeError', 'duplicate label')
      refused(() => read([...EXP, 8, v, 9, 0]), 'RangeError', 'duplicate label')
      refused(() => cwt_claims(v, { now: NOW, exp: null }), 'RangeError', 'duplicate label')
    }
  },
  'nesting does not use the call stack': slow(() => {
    assert.equal(read([...EXP, 8, array(...deep_around(map(1, 1)))]).others.size, 1)
    for (const v of deep_around(DUPS_INSIDE[0])) refused(() => read([...EXP, 8, v]), 'RangeError', 'duplicate label')
  }),
  'labels of another type'() {
    for (const k of [w(w_f64, 1.5), hex_bytes('01'), 0xf6, array(4), tag(1, 4)]) refused(() => read([...EXP, k, 1]), 'TypeError')
  },
  'anything but the bytes of one map'() {
    const u8 = map(...EXP)
    for (const v of [undefined, null, 'a', {}, { verified: u8 }, [...u8]]) refused(() => cwt_claims(v), 'TypeError')
    // pairs are not a map, and neither is a token itself
    for (const v of [array(), array(array(1, t('me')), array(4, i(NOW + 1))), i(1), tag(18, array(1, 1, 1, 1)), tag(61, u8), hex_bytes('a0')])
      refused(() => cwt_claims(v, { now: NOW, exp: null }), 'TypeError')
    refused(() => cwt_claims(cat(u8, 0), { now: NOW }), 'RangeError')
    for (let n = 0; n < u8.length; n++) refused(() => cwt_claims(u8.subarray(0, n), { now: NOW }), 'SyntaxError')
  },
}


//////////////////////////////////////////////////////
// Times

const step = 2 ** -20 // exact in a double, also when added to NOW
export const times = {
  'exp: valid until before it, not at it'() {
    for (const exp of [undefined, null]) {
      const at = (now, leeway) => read([4, i(NOW)], { now, leeway, exp }).exp
      assert.equal(at(NOW - 1), NOW)
      assert.equal(at(NOW - step), NOW)
      for (const now of [NOW, NOW + step, NOW + 1]) refused(() => at(now), 'CWT_ExpiredError', 'expired')
      assert.equal(at(NOW + 60 - step, 60), NOW)
      for (const now of [NOW + 60, NOW + 60 + step]) refused(() => at(now, 60), 'CWT_ExpiredError', 'expired')
    }
  },
  'nbf: valid from it on'() {
    const at = (now, leeway) => read([4, i(NOW + 1000), 5, i(NOW)], { now, leeway }).nbf
    assert.equal(at(NOW), NOW)
    assert.equal(at(NOW + step), NOW)
    for (const now of [NOW - step, NOW - 1]) refused(() => at(now), 'CWT_ClaimsError', 'not valid yet')
    assert.equal(at(NOW - 60, 60), NOW)
    refused(() => at(NOW - 60 - step, 60), 'CWT_ClaimsError', 'not valid yet')
  },
  'fractions'() {
    const at = now => read([4, w(w_f64, NOW + 0.5), 5, w(w_f64, NOW + 0.25)], { now })
    assert.expect(at(NOW + 0.25), { exp: NOW + 0.5, nbf: NOW + 0.25, others: none })
    refused(() => at(NOW + 0.25 - step), 'CWT_ClaimsError', 'not valid yet')
    refused(() => at(NOW + 0.5), 'CWT_ExpiredError')
  },
  'iat is not compared'() {
    assert.equal(read([...EXP, 6, i(NOW + 999)]).iat, NOW + 999)
  },
  'now is the current time by default'() {
    const now = Date.now() / 1000
    for (const options of [undefined, {}, { now: undefined }]) {
      assert.equal(cwt_claims(cwt_payload({ exp: now + 60 }), options).exp, now + 60)
      refused(() => cwt_claims(cwt_payload({ exp: now }), options), 'CWT_ExpiredError')
      refused(() => cwt_claims(cwt_payload({ exp: now + 90, nbf: now + 60 }), options), 'CWT_ClaimsError')
    }
  },
  'now and leeway must be finite numbers, and leeway not negative, whatever the token has'() {
    for (const kv of [EXP, [4, 0], []])
      for (const k of ['now', 'leeway']) {
        for (const v of [NaN, Infinity, -Infinity]) refused(() => read(kv, { exp: null, [k]: v }), 'RangeError', `${k} is not finite`)
        for (const v of [null, '1', 1n, new Date, true]) refused(() => read(kv, { exp: null, [k]: v }), 'TypeError')
      }
    refused(() => read(EXP, { leeway: -1 }), 'RangeError', 'leeway is negative')
  },
}

export const exp_is_required = {
  'without it, a token is refused'() {
    for (const options of [{}, { exp: undefined }]) refused(() => read([1, t('me')], options), 'CWT_ClaimsError', 'exp is missing')
  },
  'unless exp: null'() {
    assert.expect(read([1, t('me')], { exp: null }), { iss: 'me', others: none })
  },
  'other options are an error, not consent'() {
    for (const exp of [false, 0, NOW, '', 'null']) refused(() => read([], { exp }), 'TypeError')
  },
}


//////////////////////////////////////////////////////
// Issuer and audience

export const iss = {
  'must be the same, when given'() {
    assert.equal(read([1, t('me'), ...EXP], { iss: 'me' }).iss, 'me')
    assert.equal(read([1, t('me'), ...EXP]).iss, 'me')
    for (const other of ['', 'Me', 'me ', 'm']) refused(() => read([1, t('me'), ...EXP], { iss: other }), 'CWT_ClaimsError', 'unexpected iss')
    refused(() => read(EXP, { iss: 'me' }), 'CWT_ClaimsError', 'unexpected iss')
    refused(() => read(EXP, { iss: '' }), 'CWT_ClaimsError', 'unexpected iss')
  },
}
export const aud = {
  'must be the one, or in the array'() {
    assert.equal(read([3, t('app'), ...EXP], { aud: 'app' }).aud, 'app')
    assert.expect(read([3, array(t('x'), t('app')), ...EXP], { aud: 'app' }).aud, ['x', 'app'])
    for (const v of [t('App'), t('my-app'), t(''), array(), array(t('x')), array(t('x,app'))])
      refused(() => read([3, v, ...EXP], { aud: 'app' }), 'CWT_ClaimsError', 'unexpected aud')
  },
  'a token with an audience is refused when none is given'() {
    for (const v of [t('app'), t(''), array(), array(t('app'))])
      refused(() => read([3, v, ...EXP]), 'CWT_ClaimsError', 'unexpected aud')
  },
  'a token without an audience is refused when one is given'() {
    for (const v of ['app', '']) refused(() => read(EXP, { aud: v }), 'CWT_ClaimsError', 'unexpected aud')
  },
}
export const iss_and_aud_options = {
  'must be text, and never undefined, which would skip the check'() {
    for (const k of ['iss', 'aud'])
      for (const v of [undefined, null, 1, ['app'], /a/]) refused(() => read(EXP, { [k]: v }), 'TypeError')
  },
}


//////////////////////////////////////////////////////
// Errors, and the tag

export const errors = {
  'are plain, and have nothing of the token'() {
    for (const [kv, options] of [[[4, 1]], [[]], [EXP, { aud: 'a' }], [[...EXP, 1, t('secret')], { iss: 'a' }]]) {
      const err = assert.throws(() => read(kv, options))
      assert.ok(err instanceof Error && ![SyntaxError, TypeError, RangeError].some(T => err instanceof T))
      assert.equal(Object.keys(err).filter(k => !['line', 'column', 'sourceURL'].includes(k)).join(), 'name')
      assert.ok(!err.message.includes('secret'))
    }
  },
  'expired means that nothing else is wrong'() {
    const kv = [1, t('me'), 3, t('app'), 4, i(NOW - 1)], options = { iss: 'me', aud: 'app' }
    refused(() => read(kv, options), 'CWT_ExpiredError')
    refused(() => read(kv, { ...options, iss: 'x' }), 'CWT_ClaimsError')
    refused(() => read(kv, { ...options, aud: 'x' }), 'CWT_ClaimsError')
    refused(() => read([...kv, 5, i(NOW + 1)], options), 'CWT_ClaimsError')
    refused(() => read([...kv, 7, 1], options), 'TypeError')
  },
}

export const tag_61 = {
  'is added, and taken off without copying'() {
    const token = tag(18, array(hex_bytes(''), map(), hex_bytes('a0'), hex_bytes('00')))
    const u8 = w(tag_cwt, token)
    assert.bytes(u8, 'd83d' + assert.hex(token))
    const inner = untag_cwt(u8)
    assert.bytes(inner, assert.hex(token))
    assert.ok(inner.buffer === u8.buffer && inner.byteOffset === u8.byteOffset + 2)
    assert.bytes(u8, 'd83d' + assert.hex(token))
    assert.bytes(untag_cwt(u8.buffer), assert.hex(token))
    assert.bytes(untag_cwt(cat(from_hex('d9003d'), token)), assert.hex(token))
  },
  'any other tag, or none, throws'() {
    const inner = array(1, 1, 1, 1)
    for (const u8 of [tag(18, inner), tag(17, inner), tag(60, tag(18, inner)), tag(55799, tag(61, tag(18, inner))), inner, i(61), map()])
      refused(() => untag_cwt(u8), 'TypeError')
    for (const v of [undefined, null, 'a', [0xd8, 61, 0xd2]]) refused(() => untag_cwt(v), 'TypeError')
  },
  'must be around the tag of a COSE message'() {
    for (const n of [16, 17, 18, 96, 97, 98]) assert.bytes(untag_cwt(tag(61, tag(n, 1))), assert.hex(tag(n, 1)))
    for (const item of [array(1, 1, 1, 1), hex_bytes('00'), map(), tag(61, tag(18, 1)), tag(1, 1), tag(19, 1)])
      refused(() => untag_cwt(cat(0xd8, 61, item)), 'TypeError')
  },
  'truncated'() {
    for (const h of ['', 'd8', 'd83d', 'd83dd8']) refused(() => untag_cwt(from_hex(h)), 'SyntaxError')
  },
}
