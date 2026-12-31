// COSE_Mac0 and COSE_Sign1, with a fake algorithm: every rule for what is refused, and that
// content which was not checked is never called anything but `unverified`. No cryptography
// here; cose_examples.js has the real algorithms.
import * as assert from '../assert.js'
import { slow } from '../harness.js'
import { w, cat, from_hex, hex_bytes, utf8_text, array, map, tag, bytes_, map_, array_, DUPS_INSIDE, deep_around } from '../cbor.js'
import { encode, w_bytes, w_int } from '../../src/encoder_core.js'
import { decode, decode_with, r_any, r_any_std, by_tag, lut_basic, Tag } from '../../src/decoder.js'
import { rtag_bignum } from '../../src/tags.js'
import { tag_cose_mac0, rtag_cose_mac0, cose_mac0, cose_verify_mac0 } from '../../src/cose/tag_17_COSE_Mac0.js'
import { tag_cose_sign1, rtag_cose_sign1, cose_sign1, cose_verify1 } from '../../src/cose/tag_18_COSE_Sign1.js'

const KINDS = {
  COSE_Mac0: { n: 17, context: 'MAC0', field: 'mac', tag_x: tag_cose_mac0, rtag: rtag_cose_mac0, create: cose_mac0, verify: cose_verify_mac0 },
  COSE_Sign1: { n: 18, context: 'Signature1', field: 'signature', tag_x: tag_cose_sign1, rtag: rtag_cose_sign1, create: cose_sign1, verify: cose_verify1 },
}
/** The tests of `make`, for each kind of message. */
const for_each = make => Object.fromEntries(Object.entries(KINDS).map(([name, kind]) => [name, make(kind)]))

const u8_of = (...v) => Uint8Array.from(v)
const KEY = u8_of(9, 9), KID = u8_of(0x6b, 0x31), AAD = u8_of(0xaa, 0xad), PAYLOAD = u8_of(1, 2, 3, 4, 5)

// The "signature" is the key and the data themselves, so any change is noticed. Counts calls
const fake = (id = -1, checks = (a, b) => a === b) => ({
  id, calls: 0, signed: [],
  async sign(key, data) { this.calls++; this.signed.push(assert.hex(data)); return cat(key, data) },
  async verify(key, sig, data) { this.calls++; return checks(assert.hex(sig), assert.hex(cat(key, data))) },
})

const caught = async promise => {
  try { await promise } catch (err) { return err }
  assert.fail('expected a rejection')
}
const rejects = async (promise, name, message) => {
  const err = await caught(promise)
  assert.equal(err.name, name, `expected ${name}, got ${err.name}: ${err.message}`)
  if (message) assert.equal(err.message, `cose: ${message}`)
}

/** A message composed by hand, correctly signed whatever its headers are. */
function message({ n, context }, { prot = from_hex('a10120'), unprot = map(), content = w(w_bytes, PAYLOAD), sent = content, aad = u8_of() } = {}) {
  const data = array(utf8_text(context), w(w_bytes, prot), w(w_bytes, aad), cat(content))
  return tag(n, array(w(w_bytes, prot), unprot, cat(sent), w(w_bytes, cat(KEY, data))))
}


//////////////////////////////////////////////////////
// Create, and verify

export const round_trip = for_each(({ n, context, create, verify }) => ({
  async 'the bytes of a message, and what is signed'() {
    const alg = fake()
    const u8 = await create(alg, KEY, PAYLOAD, { kid: KID, aad: AAD })
    const data = array(utf8_text(context), hex_bytes('a10120'), w(w_bytes, AAD), w(w_bytes, PAYLOAD))
    assert.equal(alg.signed.join(), assert.hex(data))
    assert.bytes(u8, assert.hex(
      tag(n, array(hex_bytes('a10120'), map(4, w(w_bytes, KID)), w(w_bytes, PAYLOAD), w(w_bytes, cat(KEY, data))))))
  },
  async 'gives only protected, unprotected and verified'() {
    const alg = fake()
    const res = await verify(alg, KEY, await create(alg, KEY, PAYLOAD, { kid: KID, aad: AAD }), { aad: AAD })
    assert.expect(res, { protected: new Map([[1, -1]]), unprotected: new Map([[4, KID]]), verified: PAYLOAD })
  },
  async 'without options, and an empty payload'() {
    const alg = fake()
    const res = await verify(alg, KEY, await create(alg, KEY, u8_of()))
    assert.expect(res, { protected: new Map([[1, -1]]), unprotected: new Map(), verified: u8_of() })
  },
  async 'ArrayBuffers are accepted'() {
    const alg = { ...fake(), sign: async (key, data) => cat(key, data).buffer }
    const u8 = await create(alg, KEY, PAYLOAD.slice().buffer, { kid: KID.slice().buffer, aad: AAD.slice().buffer })
    assert.expect((await verify(alg, KEY, u8.buffer, { aad: AAD.slice().buffer })).verified, PAYLOAD)
  },
  async 'alg may be synchronous'() {
    const alg = { id: 5, sign: (key, data) => cat(key, data), verify: (key, sig, data) => assert.hex(sig) === assert.hex(cat(key, data)) }
    assert.expect((await verify(alg, KEY, await create(alg, KEY, PAYLOAD))).verified, PAYLOAD)
  },
  async 'alg may be text'() {
    const alg = fake('mine')
    const u8 = await create(alg, KEY, PAYLOAD)
    assert.equal((await verify(alg, KEY, u8)).protected.get(1), 'mine')
    await rejects(verify(fake('other'), KEY, u8), 'RangeError', 'unexpected alg')
  },
  async 'untagged is accepted'() {
    const u8 = message({ n, context })
    assert.expect((await verify(fake(), KEY, u8.subarray(1))).verified, PAYLOAD)
  },
  async 'other valid encodings of the message are accepted'() {
    const alg = fake()
    const sig = cat(KEY, array(utf8_text(context), hex_bytes('a10120'), hex_bytes(''), w(w_bytes, PAYLOAD)))
    const parts = [bytes_(hex_bytes('a1'), hex_bytes('0120')), map_(), bytes_(w(w_bytes, PAYLOAD.subarray(0, 2)), w(w_bytes, PAYLOAD.subarray(2))), w(w_bytes, sig)]
    for (const u8 of [array_(...parts), cat(0xd8, n, array(...parts))])
      assert.expect((await verify(alg, KEY, u8)).verified, PAYLOAD)
  },
  async 'other protected and unprotected headers are given'() {
    const u8 = message({ n, context }, { prot: map(1, w(w_int, -1), 3, 0, 15, map(1, utf8_text('me'))), unprot: map(utf8_text('x'), array(1)) })
    const res = await verify(fake(), KEY, u8)
    assert.expect(res.protected, new Map([[1, -1], [3, 0], [15, new Map([[1, 'me']])]]))
    assert.expect(res.unprotected, new Map([['x', [1]]]))
  },
  async 'what sign and verify throw is passed on'() {
    const own = new Error('own'), alg = { id: -1, sign() { throw own }, async verify() { throw own } }
    assert.equal(await caught(create(alg, KEY, PAYLOAD)), own)
    assert.equal(await caught(verify(alg, KEY, message({ n, context }))), own)
  },
  async 'creating with arguments of the wrong type throws TypeError, before signing'() {
    const alg = fake()
    for (const [a, payload, options] of [
      [alg, 'text', {}], [alg, null, {}], [alg, undefined, {}], [alg, PAYLOAD, { kid: 'k' }], [alg, PAYLOAD, { kid: null }],
      [alg, PAYLOAD, { aad: 'a' }], [alg, PAYLOAD, { aad: null }],
      ...[undefined, null, 1.5, NaN, KID].map(id => [{ id, sign: () => assert.fail('signed') }, PAYLOAD, {}]),
    ]) await rejects(create(a, KEY, payload, options), 'TypeError')
    assert.equal(alg.calls, 0)
  },
}))

export const headers_given = for_each(({ n, context, create, verify }) => ({
  async 'both maps are written, and only the protected one is signed'() {
    const alg = fake(), u8 = await create(alg, KEY, PAYLOAD, { protected: [[3, 'a/b'], ['x', -7]], unprotected: new Map([[5, KID]]), kid: KID })
    const prot = map(1, w(w_int, -1), 3, utf8_text('a/b'), utf8_text('x'), w(w_int, -7))
    assert.equal(alg.signed.join(), assert.hex(array(utf8_text(context), w(w_bytes, prot), w(w_bytes, u8_of()), w(w_bytes, PAYLOAD))))
    const res = await verify(alg, KEY, u8)
    assert.expect(res.protected, new Map([[1, -1], [3, 'a/b'], ['x', -7]]))
    assert.expect(res.unprotected, new Map([[4, KID], [5, KID]]))
  },
  async 'a change of a protected header is noticed, and of an unprotected one not'() {
    const alg = fake(), u8 = await create(alg, KEY, PAYLOAD, { protected: [[3, 'AAAA']], unprotected: [[5, 'BBBB']] })
    const changed = letter => { const z = u8.slice(); z[z.indexOf(letter.charCodeAt(0))]++; return z }
    await rejects(verify(alg, KEY, changed('A')), 'COSE_VerifyError')
    assert.equal((await verify(alg, KEY, changed('B'))).unprotected.get(5), 'CBBB')
  },
  async 'values that are not simple need fn'() {
    const alg = fake(), opts = { protected: [['o', { a: [1, true] }]], unprotected: [[33, [KID, KID]]] }
    await rejects(create(alg, KEY, PAYLOAD, opts), 'TypeError')
    const res = await verify(alg, KEY, await create(alg, KEY, PAYLOAD, { ...opts, fn: encode.enc }))
    assert.expect(res.protected.get('o'), new Map([['a', [1, true]]])) // no tag for the object
    assert.expect(res.unprotected.get(33), [KID, KID])
  },
  async 'what verifying refuses is not created, and nothing is signed'() {
    for (const [opts, why] of [
      [{ protected: [[1, -1]] }, 'duplicate label'], [{ unprotected: [[1, -1]] }, 'label in both header maps'],
      [{ protected: [[3, 0], [3, 1]] }, 'duplicate label'], [{ unprotected: [[4, KID]], kid: KID }, 'duplicate label'],
      [{ protected: [[4, KID]], kid: KID }, 'label in both header maps'], [{ protected: [['x', 1]], unprotected: [['x', 1]] }, 'label in both header maps'],
      [{ protected: [[2, 1]] }, 'crit is not supported'], [{ unprotected: [[2, 1]] }, 'crit is not supported'],
    ]) for (const fn of [undefined, encode.enc]) {
      const alg = fake()
      await rejects(create(alg, KEY, PAYLOAD, { ...opts, fn }), 'RangeError', why)
      assert.equal(alg.calls, 0)
    }
  },
  async 'maps and labels of the wrong type'() {
    for (const h of [{}, { 3: 'a/b' }, { 4: KID }, { 1: -8 }, { x: 1 }, decode(map()), decode(map(utf8_text('x'), 1)), new Date(0), new Set([3]), null, 5, 'ab', [3], [[1.5, 1]], [[null, 1]], [[{}, 1]]]) for (const k of ['protected', 'unprotected']) {
      const alg = fake()
      await rejects(create(alg, KEY, PAYLOAD, { [k]: h }), 'TypeError')
      assert.equal(alg.calls, 0)
    }
  },
  async 'the id of the algorithm is checked, also with fn'() {
    for (const id of [null, undefined, 1.5, KID, {}]) await rejects(create({ ...fake(), id }, KEY, PAYLOAD, { fn: encode.enc }), 'TypeError')
  },
  async 'the maps given are not changed'() {
    const m = new Map([[3, 0]]), alg = fake()
    await create(alg, KEY, PAYLOAD, { protected: m, unprotected: [], kid: KID })
    assert.equal([...m].join(), '3,0')
  },
}))


//////////////////////////////////////////////////////
// Checks that fail

export const tampering = for_each(({ n, context, field, create, verify, tag_x, rtag }) => ({
  async 'any changed bit throws, or is in the unprotected headers'() {
    const alg = fake(), u8 = await create(alg, KEY, PAYLOAD, { kid: KID, aad: AAD })
    const start = 1 + 1 + 4, end = start + 1 + 1 + 1 + KID.length // tag, array, protected: then unprotected
    let passed = 0
    for (let i = 0; i < u8.length * 8; i++) {
      const bad = u8.slice(), at = i >> 3
      bad[at] ^= 1 << (i & 7)
      let res
      try { res = await verify(alg, KEY, bad, { aad: AAD }) } catch { continue }
      assert.ok(at >= start && at < end, `bit ${i & 7} of byte ${at} was not noticed`)
      assert.expect(res.verified, PAYLOAD)
      assert.expect(res.protected, new Map([[1, -1]]))
      passed++
    }
    assert.ok(passed >= KID.length * 8, 'kid is not authenticated')
  },
  async 'each changed part, key or aad is a COSE_VerifyError'() {
    const alg = fake(), u8 = await create(alg, KEY, PAYLOAD, { aad: AAD })
    const parts = rtag(decode_with(r_any_std, u8).body)
    const other = change => w(tag_x, { ...parts, ...change })
    assert.expect((await verify(alg, KEY, other({}), { aad: AAD })).verified, PAYLOAD)
    for (const change of [
      { protected_bytes: from_hex('a201200300') }, // another header
      { protected_bytes: from_hex('a1180120') }, { protected_bytes: from_hex('a1013800') }, { protected_bytes: from_hex('bf0120ff') }, // the same header, in other bytes
      { unverified: u8_of() }, { unverified: u8_of(1, 2, 3, 4, 6) }, { unverified: u8_of(1, 2, 3, 4) },
      { [field]: u8_of() }, { [field]: parts[field].slice(0, -1) }, { [field]: cat(parts[field], 0) },
    ]) await rejects(verify(alg, KEY, other(change), { aad: AAD }), 'COSE_VerifyError')
    await rejects(verify(alg, u8_of(9, 8), u8, { aad: AAD }), 'COSE_VerifyError')
    await rejects(verify(alg, KEY, u8, { aad: u8_of(0xaa) }), 'COSE_VerifyError')
    await rejects(verify(alg, KEY, u8), 'COSE_VerifyError')
  },
  async 'a failed check is a plain Error, with nothing of the message'() {
    const err = await caught(verify(fake(-1, () => false), KEY, message({ n, context })))
    assert.ok(err instanceof Error && ![SyntaxError, TypeError, RangeError].some(T => err instanceof T))
    assert.equal(Object.keys(err).join(), 'name')
  },
  async 'only exactly true passes'() {
    const u8 = message({ n, context })
    for (const v of [false, undefined, null, 0, 1, 'true', '', {}, [], [true], new Boolean(true), PAYLOAD, () => true, 1n])
      for (const res of [v, Promise.resolve(v)])
        await rejects(verify({ id: -1, verify: () => res }, KEY, u8), 'COSE_VerifyError')
    await verify({ id: -1, verify: () => true }, KEY, u8)
  },
  async 'a message for the other kind fails, also untagged'() {
    const other = Object.values(KINDS).find(k => k.n !== n), alg = fake()
    const u8 = await other.create(alg, KEY, PAYLOAD)
    await rejects(verify(alg, KEY, u8), 'TypeError')
    await rejects(verify(alg, KEY, u8.subarray(1)), 'COSE_VerifyError') // by the context that is signed
  },
}))


//////////////////////////////////////////////////////
// Refused before a key is used

/** Refused by `verify`, though correctly signed; and the algorithm was never called. */
const refused = async (kind, u8, name, message, options, alg = fake()) => {
  await rejects(kind.verify(alg, KEY, u8, options), name, message)
  assert.equal(alg.calls, 0, 'the key was used')
}

export const refusals = for_each(kind => ({
  async 'truncated at every byte'() {
    const u8 = message(kind, { unprot: map(4, w(w_bytes, KID)) })
    for (let i = 0; i < u8.length; i++) await refused(kind, u8.subarray(0, i), 'SyntaxError')
    await kind.verify(fake(), KEY, u8)
  },
  async 'protected headers truncated at every byte'() {
    const prot = map(1, w(w_int, -1), 3, cat(utf8_text('text/plain')))
    for (let i = 1; i < prot.length; i++) await refused(kind, message(kind, { prot: prot.subarray(0, i) }), 'SyntaxError')
    await kind.verify(fake(), KEY, message(kind, { prot }))
  },
  async 'bytes after the message, or after the protected headers'() {
    const u8 = message(kind)
    for (const more of [[0], [0xf6], [...u8]]) {
      await refused(kind, cat(u8, u8_of(...more)), 'RangeError')
      await refused(kind, cat(u8.subarray(1), u8_of(...more)), 'RangeError')
    }
    await refused(kind, message(kind, { prot: from_hex('a1012000') }), 'RangeError')
  },
  async 'any other tag, or two'() {
    const u8 = message(kind).subarray(1)
    for (const n of [0, 16, 17, 18, 19, 61, 96, 97, 98, 998, 55799]) if (n !== kind.n) {
      await refused(kind, tag(n, u8), 'TypeError')
      await refused(kind, tag(n, tag(kind.n, u8)), 'TypeError')
      await refused(kind, tag(kind.n, tag(n, u8)), 'TypeError')
    }
    await refused(kind, tag(kind.n, tag(kind.n, u8)), 'TypeError')
    await refused(kind, array(utf8_text('tag'), kind.n, u8), 'TypeError') // as a reader shows a tag
  },
  async 'anything but an array of four, each of its type'() {
    const good = [hex_bytes('a10120'), map(), hex_bytes('01'), hex_bytes('01')]
    const but = (i, v) => good.map((g, k) => k === i ? v : g)
    for (const items of [
      [], good.slice(0, 3), [...good, 0],
      but(0, map(1, w(w_int, -1))), but(0, 0xf6), but(0, utf8_text('a')),
      but(1, 0xf6), but(1, array()), but(1, array(array(4, 1))), but(1, hex_bytes('a0')), but(1, map(hex_bytes('01'), 1)), but(1, map(0xf5, 1)),
      but(2, 0xf7), but(2, 0xf4), but(2, 0), but(2, utf8_text('a')), but(2, array(hex_bytes('01'))),
      but(3, 0xf6), but(3, 0xf7), but(3, utf8_text('a')),
    ]) await refused(kind, tag(kind.n, array(...items)), 'TypeError')
    for (const u8 of [u8_of(0), map(1, 2, 3, 4, 5, 6, 7, 8), hex_bytes('01')]) await refused(kind, u8, 'TypeError')
    for (const v of [undefined, null, 'd2', [...message(kind)], new Uint16Array(4)]) await refused(kind, v, 'TypeError')
    for (const prot of ['80', '01', 'f6', '818101', 'a1f520']) await refused(kind, message(kind, { prot: from_hex(prot) }), 'TypeError')
  },
  async 'alg that is missing, unprotected, or not the one expected'() {
    const why = ['RangeError', 'unexpected alg']
    for (const prot of ['', 'a0', 'a10300', 'a10121', 'a10101', 'a101f6', 'a101f7', 'a101622d31', 'a1014120'])
      for (const unprot of [map(), ...(['', 'a0', 'a10300'].includes(prot) ? [map(1, w(w_int, -1))] : [])])
        await refused(kind, message(kind, { prot: from_hex(prot), unprot }), ...why)
    for (const id of [undefined, null, NaN, '-1', 1, -1n]) {
      await refused(kind, message(kind), ...why, {}, Object.assign(fake(), { id }))
      await refused(kind, message(kind, { prot: u8_of() }), ...why, {}, Object.assign(fake(), { id }))
      await refused(kind, message(kind, { prot: from_hex('a101f7') }), ...why, {}, Object.assign(fake(), { id }))
    }
  },
  async 'crit, in either map'() {
    const why = ['RangeError', 'crit is not supported']
    await refused(kind, message(kind, { prot: map(1, w(w_int, -1), 2, array(3), 3, 0) }), ...why)
    await refused(kind, message(kind, { prot: map(1, w(w_int, -1), 2, array()) }), ...why)
    await refused(kind, message(kind, { prot: map(1, w(w_int, -1), 2, 0xf6) }), ...why)
    await refused(kind, message(kind, { unprot: map(2, array(1)) }), ...why)
  },
  async 'the same label in both maps'() {
    for (const [prot, unprot] of [
      [map(1, w(w_int, -1)), map(1, w(w_int, -1))],
      [map(1, w(w_int, -1)), map(1, w(w_int, -2))],
      [map(1, w(w_int, -1), 4, hex_bytes('01')), map(4, hex_bytes('02'))],
      [map(1, w(w_int, -1), utf8_text('x'), 1), map(5, hex_bytes('01'), utf8_text('x'), 1)],
    ]) await refused(kind, message(kind, { prot, unprot }), 'RangeError', 'label in both header maps')
  },
  async 'duplicate labels in one map, however they are encoded'() {
    for (const dup of [
      map(1, w(w_int, -1), 1, w(w_int, -1)), map(1, w(w_int, -2), 1, w(w_int, -1)), map(1, w(w_int, -1), 3, 0, 3, 0),
      from_hex('a201201801' + '20'), from_hex('bf01200120ff'), map(1, w(w_int, -1), utf8_text('x'), 1, utf8_text('x'), 2),
      map(1, w(w_int, -1), 15, map(1, 1, 1, 2)), // also inside a value
    ]) await refused(kind, message(kind, { prot: dup }), 'RangeError', 'duplicate label')
    for (const dup of [map(4, 1, 4, 2), map(4, 1, from_hex('1804'), 2), map(15, map(1, 1, 1, 2))])
      await refused(kind, message(kind, { unprot: dup }), 'RangeError', 'duplicate label')
  },
  async 'a duplicate label anywhere inside either header map'() {
    for (const v of DUPS_INSIDE) {
      await refused(kind, message(kind, { prot: map(1, w(w_int, -1), 15, v) }), 'RangeError', 'duplicate label')
      await refused(kind, message(kind, { unprot: map(15, v, 16, 0) }), 'RangeError', 'duplicate label')
    }
    // also when a later value replaces the one that has it
    await refused(kind, message(kind, { unprot: map(15, map(1, DUPS_INSIDE[0], 1, 0)) }), 'RangeError', 'duplicate label')
  },
  'nesting does not use the call stack': slow(async () => {
    const good = array(...deep_around(map(1, 1)))
    assert.expect((await kind.verify(fake(), KEY, message(kind, { prot: map(1, w(w_int, -1), 15, good) }))).verified, PAYLOAD)
    for (const v of deep_around(DUPS_INSIDE[0]))
      await refused(kind, message(kind, { unprot: map(15, v) }), 'RangeError', 'duplicate label')
  }),
}))


//////////////////////////////////////////////////////
// Detached content

export const detached = for_each(kind => ({
  async 'the message holds null, and the signature is over the content'() {
    const alg = fake(), u8 = await kind.create(alg, KEY, PAYLOAD, { detached: true })
    assert.bytes(u8, assert.hex(message(kind, { sent: 0xf6 })))
    const res = await kind.verify(alg, KEY, u8, { unverified: PAYLOAD })
    assert.expect(res, { protected: new Map([[1, -1]]), unprotected: new Map(), verified: PAYLOAD })
    await rejects(kind.verify(alg, KEY, u8, { unverified: u8_of(1) }), 'COSE_VerifyError')
  },
  async 'empty content, detached or not'() {
    const alg = fake()
    assert.expect((await kind.verify(alg, KEY, await kind.create(alg, KEY, u8_of(), { detached: true }), { unverified: u8_of() })).verified, u8_of())
    await refused(kind, message(kind, { content: 0x40 }), 'RangeError', 'content is not detached', { unverified: u8_of() })
  },
  async 'mixing them up throws'() {
    await refused(kind, message(kind), 'RangeError', 'content is not detached', { unverified: PAYLOAD })
    await refused(kind, message(kind, { sent: 0xf6 }), 'RangeError', 'content is detached')
    await refused(kind, message(kind, { sent: 0xf6 }), 'RangeError', 'content is detached', { unverified: null })
    await refused(kind, message(kind, { sent: 0xf6 }), 'TypeError', undefined, { unverified: 'text' })
  },
}))


//////////////////////////////////////////////////////
// What is changed while waiting

export const while_waiting = for_each(kind => ({
  async 'verified is what was checked, even if the input changes'() {
    const u8 = message(kind, { prot: map(1, w(w_int, -1), 4, w(w_bytes, KID)) })
    const res = await kind.verify({ ...fake(), async verify(key, sig, data) {
      const ok = await fake().verify(key, sig, data)
      u8.fill(0)
      return ok
    } }, KEY, u8)
    assert.expect(res.verified, PAYLOAD)
    assert.expect(res.protected.get(4), KID)
  },
  async 'the same for detached content'() {
    const content = PAYLOAD.slice()
    const res = await kind.verify({ id: -1, async verify() { content.fill(0); return true } }, KEY, message(kind, { sent: 0xf6 }), { unverified: content })
    assert.expect(res.verified, PAYLOAD)
  },
  async 'what is sent is what was signed'() {
    const payload = PAYLOAD.slice(), kid = KID.slice()
    const u8 = await kind.create({ ...fake(), async sign(key, data) {
      const sig = cat(key, data)
      payload.fill(0); kid.fill(0)
      return sig
    } }, KEY, payload, { kid })
    assert.bytes(u8, assert.hex(message(kind, { unprot: map(4, w(w_bytes, KID)) })))
  },
}))


//////////////////////////////////////////////////////
// tag_cose_* and rtag_cose_*

/** Every key at any depth of `v`, with its value; not those of Maps, which are the data. */
const entries_of = v => v && typeof v === 'object' && !(v instanceof Uint8Array) && !(v instanceof Map)
  ? Object.entries(v).flatMap(([k, x]) => [[k, x], ...entries_of(x)]) : []

export const converters = for_each(kind => ({
  async 'the same from r_any and r_any_std, by by_tag'() {
    const u8 = message(kind, { unprot: map(4, w(w_bytes, KID), utf8_text('x'), 1) })
    for (const [name, r] of Object.entries({ r_any, r_any_std })) {
      const parts = decode_with(r.with({ tag: by_tag(lut_basic, [[kind.n, kind.rtag]]) }), u8)
      assert.equal(Object.keys(parts).join(), `protected_bytes,unprotected,unverified,${kind.field}`, name)
      assert.expect(parts.protected_bytes, from_hex('a10120'))
      assert.expect(parts.unprotected, new Map([[4, KID], ['x', 1]]))
      assert.expect(parts.unverified, PAYLOAD)
      assert.bytes(w(kind.tag_x, parts), assert.hex(u8))
    }
  },
  'unchecked content is only ever called unverified'() {
    const parts = kind.rtag(decode_with(r_any_std, message(kind)).body)
    const entries = entries_of(parts)
    assert.ok(!entries.some(([k]) => k === 'verified'), 'verified, without a check')
    assert.equal(entries.filter(([, v]) => v instanceof Uint8Array && assert.hex(v) === assert.hex(PAYLOAD)).map(([k]) => k).join(), 'unverified')
  },
  async 'checked content is only ever called verified'() {
    const res = await kind.verify(fake(), KEY, message(kind))
    assert.equal(Object.keys(res).join(), 'protected,unprotected,verified')
  },
  'an empty map, and detached content'() {
    const u8 = message(kind, { sent: 0xf6, prot: u8_of() })
    for (const r of [r_any, r_any_std]) {
      const parts = kind.rtag(decode_with(r, u8).body)
      assert.expect(parts.unprotected, new Map())
      assert.equal(parts.unverified, null)
      assert.equal(parts.protected_bytes.length, 0)
      assert.bytes(w(kind.tag_x, parts), assert.hex(u8))
    }
  },
  'both forms of empty protected headers are read, and written as they are'() {
    for (const prot of [u8_of(), u8_of(0xa0)]) {
      const u8 = message(kind, { prot })
      assert.bytes(w(kind.tag_x, kind.rtag(decode_with(r_any_std, u8).body)), assert.hex(u8))
    }
  },
  'a duplicate label in tag 275, which decode leaves as it is, is refused'() {
    for (const content of ['81a209010902', 'a1a20901090201', 'a20901' + '0902']) {
      const unprot = map(99, tag(275, from_hex(content)))
      assert.equal(assert.throws(() => kind.rtag(decode(message(kind, { unprot })).body), RangeError).message, 'cose: duplicate label')
    }
  },
  'a header map in tag 275 is accepted from decode, with labels that are text, as one in tag 259'() {
    const pairs = map(utf8_text('x'), 1)
    for (const n of [259, 275])
      assert.expect(kind.rtag(decode(message(kind, { unprot: tag(n, pairs) })).body).unprotected, new Map([['x', 1]]))
  },
  'duplicate labels throw RangeError from every reader, however deep'() {
    for (const r of [r_any, r_any_std]) for (const unprot of [map(4, 1, 4, 2), ...DUPS_INSIDE.map(v => map(15, v))]) {
      const z = decode_with(r, message(kind, { unprot })), err = assert.throws(() => kind.rtag(z.body), RangeError)
      assert.equal(err.message, 'cose: duplicate label')
      const kept = decode_with(r.with({ tag: by_tag(lut_basic, [[kind.n, kind.rtag]]) }), message(kind, { unprot }))
      assert.ok(kept instanceof Tag && kept.error.message === err.message)
    }
  },
  'a label that is a bignum of up to 54 bits throws TypeError, but not a large integer'() {
    const r_bignums = r_any.with({ tag: by_tag(lut_basic, [[2, rtag_bignum], [3, rtag_bignum]]) })
    const range = ['c24101', 'c24104', 'c240', 'c34103', 'c2471fffffffffffff', 'c3471fffffffffffff']
    for (const r of [r_any, r_any_std, r_bignums]) {
      for (const h of range) for (const more of [[], [4, 1]])
        assert.throws(() => kind.rtag(decode_with(r, message(kind, { unprot: map(...more, from_hex(h), 1) })).body), TypeError, h)
      const unprot = map(from_hex('1b0020000000000000'), 1, from_hex('3b0020000000000000'), 2, from_hex('3b001fffffffffffff'), 3, from_hex('1b001fffffffffffff'), 4)
      assert.equal([...kind.rtag(decode_with(r, message(kind, { unprot })).body).unprotected.keys()].join(), '9007199254740992,-9007199254740993,-9007199254740992,9007199254740991')
    }
    // a larger bignum is the same as that integer from a reader that converts it, but else a tag
    const u8 = message(kind, { unprot: map(from_hex('c24720000000000000'), 1) })
    assert.equal([...kind.rtag(decode_with(r_bignums, u8).body).unprotected.keys()].join(), '9007199254740992')
    for (const r of [r_any, r_any_std]) assert.throws(() => kind.rtag(decode_with(r, u8).body), TypeError)
  },
  'a value that contains itself is taken as it is'() {
    const loop = [new Map()], good = decode_with(r_any_std, message(kind)).body
    loop[0].set(1, loop)
    assert.equal(kind.rtag(good.with(1, new Map([[15, loop]]))).unprotected.get(15), loop)
  },
  'duplicate labels throw RangeError, where the reader kept them'() {
    const u8 = message(kind, { unprot: map(4, 1, 4, 2) })
    assert.throws(() => kind.rtag(decode_with(r_any_std, u8).body), RangeError)
    assert.throws(() => w(kind.tag_x, { protected_bytes: u8_of(), unprotected: [[4, 1], [4, 2]], unverified: null, [kind.field]: u8_of() }), RangeError)
  },
  'anything else throws TypeError'() {
    const good = decode_with(r_any_std, message(kind)).body
    for (const v of [undefined, null, 0, 'a', {}, PAYLOAD, new Map(), [], good.slice(1), [...good, 0], decode_with(r_any_std, message(kind)),
      ...[null, undefined, 1, 'a', [], new ArrayBuffer(1)].flatMap(x => [[x, ...good.slice(1)], [...good.slice(0, 3), x]]),
      ...[null, undefined, 1, new Date(0), new Set(), [1], [[1]], [[1, 2, 3]], [[1.5, 1]], [[KID, 1]], new Map([[null, 1]])].map(x => [good[0], x, good[2], good[3]]),
      ...[undefined, false, 0, 'a', [PAYLOAD]].map(x => [good[0], good[1], x, good[3]]),
    ]) assert.throws(() => kind.rtag(v), TypeError, `${assert.show(v)} should throw TypeError`)
    assert.throws(() => kind.rtag(good.with(1, decode_with(r_any_std, from_hex('81e5')))), TypeError) // a simple value is no pair
  },
  'headers that decode gives as an object are a Map, with labels that stay text'() {
    for (const [unprot, want] of [[map(), []], [map(utf8_text('4'), 1, utf8_text('x'), 2), [['4', 1], ['x', 2]]]]) for (const r of [r_any, r_any_std]) {
      const u8 = message(kind, { unprot }), z = decode_with(r, u8).body, parts = kind.rtag(z)
      assert.equal(z[1] instanceof Map, r === r_any_std)
      assert.ok(parts.unprotected instanceof Map && undefined === parts.unprotected.get(4))
      assert.expect([...parts.unprotected], want)
      assert.bytes(w(kind.tag_x, parts), assert.hex(u8))
      // but not the object itself, which writing refuses
      const as_read = () => w(kind.tag_x, { ...parts, unprotected: z[1] })
      r === r_any ? assert.throws(as_read, TypeError) : assert.bytes(as_read(), assert.hex(u8))
    }
  },
  'duplicate text labels are seen from every reader, and so is one inside an object'() {
    const twice = map(utf8_text('x'), 1, utf8_text('x'), 2)
    for (const r of [r_any, r_any_std]) for (const unprot of [twice, map(utf8_text('a'), twice), map(utf8_text('a'), array(map(utf8_text('b'), twice)))])
      assert.equal(assert.throws(() => kind.rtag(decode_with(r, message(kind, { unprot })).body), RangeError).message, 'cose: duplicate label')
  },
  'a label __proto__ is text as any other'() {
    for (const r of [r_any, r_any_std]) {
      const u8 = message(kind, { unprot: map(utf8_text('__proto__'), 1) }), parts = kind.rtag(decode_with(r, u8).body)
      assert.expect([...parts.unprotected], [['__proto__', 1]])
      assert.bytes(w(kind.tag_x, parts), assert.hex(u8))
    }
  },
  'tag_cose_* takes other header values with an encoder, and else throws'() {
    const parts = { protected_bytes: from_hex('a10120'), unprotected: new Map([[33, [KID, KID]]]), unverified: PAYLOAD, [kind.field]: KEY }
    assert.throws(() => w(kind.tag_x, parts), TypeError)
    assert.bytes(w(kind.tag_x, parts, encode.enc), assert.hex(
      tag(kind.n, array(hex_bytes('a10120'), map(from_hex('1821'), array(w(w_bytes, KID), w(w_bytes, KID))), w(w_bytes, PAYLOAD), w(w_bytes, KEY)))))
    for (const bad of [{ protected_bytes: new Map([[1, -1]]) }, { protected_bytes: undefined }, { unprotected: undefined }, { unprotected: new Map([[1.5, 1]]) }, { unverified: undefined }, { [kind.field]: undefined }])
      assert.throws(() => w(kind.tag_x, { ...parts, unprotected: new Map(), ...bad }), TypeError)
  },
}))
