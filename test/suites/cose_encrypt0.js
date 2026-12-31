// COSE_Encrypt0, with a fake algorithm: every rule for what is refused, every way to give an
// IV, and that content is only given once it was decrypted. cose_encrypt0_examples.js has the
// real algorithms.
import * as assert from '../assert.js'
import { w, cat, from_hex, hex_bytes, utf8_text, array, map, tag, bytes_, map_, array_, DUPS_INSIDE } from '../cbor.js'
import { encode, w_bytes, w_int } from '../../src/encoder_core.js'
import { decode_with, r_any, r_any_std, by_tag, lut_basic } from '../../src/decoder.js'
import { tag_cose_encrypt0, rtag_cose_encrypt0, cose_encrypt0, cose_decrypt0 } from '../../src/cose/tag_16_COSE_Encrypt0.js'

const u8_of = (...v) => Uint8Array.from(v)
const KEY = u8_of(9, 9), KID = u8_of(0x6b, 0x31), AAD = u8_of(0xaa, 0xad), PAYLOAD = u8_of(1, 2, 3, 4, 5)
const IV = u8_of(0x10, 0x11, 0x12, 0x13), ALG = from_hex('a10120')

const flip = u8 => u8.map(b => b ^ 0xff)
/** What `fake` gives: the data, disguised, and as its "tag" everything itself, so any change is noticed. */
const seal = (key, data, { iv, aad }) => cat(flip(data), key, iv, aad, data)

// Counts calls, and keeps what they were given
const fake = (id = -1) => ({
  id, iv_length: 4, calls: 0, seen: [],
  async encrypt(key, data, z) {
    this.calls++; this.seen.push({ data, ...z })
    return seal(key, data, z)
  },
  async decrypt(key, data, z) {
    this.calls++; this.seen.push({ data, ...z })
    const size = (data.length - key.length - z.iv.length - z.aad.length) / 2
    if (!Number.isInteger(size) || size < 0) throw new Error('secret reason')
    const plain = flip(data.slice(0, size))
    if (assert.hex(seal(key, plain, z)) !== assert.hex(data)) throw new Error('secret reason')
    return plain
  },
})

const caught = async promise => {
  try { await promise } catch (err) { return err }
  assert.fail('expected a rejection')
}
const rejects = async (promise, name, message) => {
  const err = await caught(promise)
  assert.equal(err.name, name, `expected ${name}, got ${err.name}: ${err.message}`)
  if (message) assert.equal(err.message, `cose: ${message}`)
  return err
}

const enc_structure = (prot, aad = u8_of()) => array(utf8_text('Encrypt0'), w(w_bytes, prot), w(w_bytes, aad))
const IV_HEADER = [5, w(w_bytes, IV)]

/** A message composed by hand, correctly encrypted with `iv` whatever its headers are. */
function message({ prot = ALG, unprot = map(...IV_HEADER), iv = IV, content = PAYLOAD, sent, aad } = {}) {
  const ciphertext = w(w_bytes, seal(KEY, content, { iv, aad: enc_structure(prot, aad) }))
  return tag(16, array(w(w_bytes, prot), unprot, sent ?? ciphertext))
}
const CIPHERTEXT = seal(KEY, PAYLOAD, { iv: IV, aad: enc_structure(ALG) })

/** Refused, though correctly encrypted; and the algorithm was never called. */
const refused = async (u8, name, message, options, alg = fake()) => {
  await rejects(cose_decrypt0(alg, KEY, u8, options), name, message)
  assert.equal(alg.calls, 0, 'the key was used')
}


//////////////////////////////////////////////////////
// Encrypt, and decrypt

export const round_trip = {
  async 'the bytes of a message, and what is authenticated'() {
    const alg = fake(), u8 = await cose_encrypt0(alg, KEY, PAYLOAD, { iv: IV, kid: KID, aad: AAD })
    assert.expect(alg.seen, [{ data: PAYLOAD, iv: IV, aad: enc_structure(ALG, AAD) }])
    assert.bytes(u8, assert.hex(message({ unprot: map(4, w(w_bytes, KID), ...IV_HEADER), aad: AAD })))
  },
  async 'gives only protected, unprotected and verified'() {
    const alg = fake(), u8 = await cose_encrypt0(alg, KEY, PAYLOAD, { iv: IV, kid: KID, aad: AAD })
    const res = await cose_decrypt0(alg, KEY, u8, { aad: AAD })
    assert.expect(res, { protected: new Map([[1, -1]]), unprotected: new Map([[4, KID], [5, IV]]), verified: PAYLOAD })
    assert.expect(alg.seen[1], { data: seal(KEY, PAYLOAD, alg.seen[0]), iv: IV, aad: enc_structure(ALG, AAD) })
  },
  async 'without options, and an empty payload'() {
    const alg = fake(), res = await cose_decrypt0(alg, KEY, await cose_encrypt0(alg, KEY, u8_of()))
    assert.expect(res.verified, u8_of())
  },
  async 'ArrayBuffers are accepted'() {
    const buf = u8 => u8.slice().buffer
    const alg = { ...fake(), encrypt: (...z) => buf(seal(...z)), decrypt: async () => buf(PAYLOAD) }
    const u8 = await cose_encrypt0(alg, KEY, buf(PAYLOAD), { iv: buf(IV), kid: buf(KID), aad: buf(AAD) })
    assert.expect((await cose_decrypt0(alg, KEY, buf(u8), { aad: buf(AAD) })).verified, PAYLOAD)
  },
  async 'alg may be synchronous'() {
    const alg = { id: 5, iv_length: 4, encrypt: seal, decrypt: () => PAYLOAD }
    assert.expect((await cose_decrypt0(alg, KEY, await cose_encrypt0(alg, KEY, PAYLOAD))).verified, PAYLOAD)
  },
  async 'alg may be text'() {
    const alg = fake('mine'), u8 = await cose_encrypt0(alg, KEY, PAYLOAD)
    assert.equal((await cose_decrypt0(alg, KEY, u8)).protected.get(1), 'mine')
    await refused(u8, 'RangeError', 'unexpected alg', {}, fake('other'))
  },
  async 'untagged is accepted'() {
    assert.expect((await cose_decrypt0(fake(), KEY, message().subarray(1))).verified, PAYLOAD)
  },
  async 'other valid encodings of the message are accepted'() {
    const parts = [bytes_(hex_bytes('a1'), hex_bytes('0120')), map_(5, bytes_(w(w_bytes, IV))),
      bytes_(w(w_bytes, CIPHERTEXT.subarray(0, 2)), w(w_bytes, CIPHERTEXT.subarray(2)))]
    for (const u8 of [array_(...parts), cat(0xd8, 16, array(...parts))])
      assert.expect((await cose_decrypt0(fake(), KEY, u8)).verified, PAYLOAD)
  },
  async 'other protected and unprotected headers are given'() {
    const u8 = message({ prot: map(1, w(w_int, -1), 3, 0), unprot: map(...IV_HEADER, utf8_text('x'), array(1)) })
    const res = await cose_decrypt0(fake(), KEY, u8)
    assert.expect(res.protected, new Map([[1, -1], [3, 0]]))
    assert.expect(res.unprotected, new Map([[5, IV], ['x', [1]]]))
  },
  async 'what encrypt throws is passed on'() {
    const own = new Error('own')
    assert.equal(await caught(cose_encrypt0({ ...fake(), encrypt() { throw own } }, KEY, PAYLOAD)), own)
    assert.equal(await caught(cose_encrypt0({ ...fake(), async encrypt() { throw own } }, KEY, PAYLOAD)), own)
  },
  async 'encrypt that gives anything but bytes throws TypeError'() {
    for (const v of [undefined, null, 'text', [1], {}])
      await rejects(cose_encrypt0({ ...fake(), encrypt: () => v }, KEY, PAYLOAD), 'TypeError')
  },
  async 'arguments of the wrong type throw TypeError, before the IV and encrypting'() {
    const iv = () => assert.fail('asked for an IV')
    const alg = fake()
    for (const [a, payload, options] of [
      [alg, 'text', {}], [alg, null, {}], [alg, undefined, {}], [alg, PAYLOAD, { kid: 'k' }], [alg, PAYLOAD, { kid: null }],
      [alg, PAYLOAD, { aad: 'a' }], [alg, PAYLOAD, { aad: null }],
      ...[undefined, null, 1.5, NaN, KID].map(id => [{ ...fake(), id, encrypt: () => assert.fail('encrypted') }, PAYLOAD, {}]),
    ]) await rejects(cose_encrypt0(a, KEY, payload, { iv, ...options }), 'TypeError')
    assert.equal(alg.calls, 0)
  },
  // RFC 9459 §6
  async 'AES-CTR and AES-CBC are refused, in both directions'() {
    for (let id = -65534; id <= -65529; id++) {
      const alg = fake(id), why = ['RangeError', 'alg is not authenticated']
      await rejects(cose_encrypt0(alg, KEY, PAYLOAD), ...why)
      await refused(message({ prot: map(1, w(w_int, id)) }), ...why, {}, alg)
      assert.equal(alg.calls, 0)
    }
    for (const id of [-65535, -65528, '-65530']) await cose_encrypt0(fake(id), KEY, PAYLOAD)
  },
}


export const headers_given = {
  async 'both maps are written, the IV last, and only the protected one is authenticated'() {
    const alg = fake(), u8 = await cose_encrypt0(alg, KEY, PAYLOAD, { iv: IV, kid: KID, protected: [[3, 'qqqq']], unprotected: new Map([['x', 'uuuu']]) })
    const res = await cose_decrypt0(alg, KEY, u8)
    assert.expect(res.protected, new Map([[1, -1], [3, 'qqqq']]))
    assert.expect([...res.unprotected], [[4, KID], ['x', 'uuuu'], [5, IV]])
    const changed = letter => { const z = u8.slice(); z[z.indexOf(letter.charCodeAt(0))]++; return z }
    await rejects(cose_decrypt0(alg, KEY, changed('q')), 'COSE_VerifyError')
    assert.equal((await cose_decrypt0(alg, KEY, changed('u'))).unprotected.get('x'), 'vuuu')
  },
  async 'values that are not simple need fn'() {
    const alg = fake(), opts = { protected: [['o', new Map([['a', [1, true]]])]], unprotected: [[33, [KID, KID]]] }
    await rejects(cose_encrypt0(alg, KEY, PAYLOAD, opts), 'TypeError')
    const res = await cose_decrypt0(alg, KEY, await cose_encrypt0(alg, KEY, PAYLOAD, { ...opts, fn: encode.enc }))
    assert.expect(res.protected.get('o'), new Map([['a', [1, true]]]))
    assert.expect(res.unprotected.get(33), [KID, KID])
  },
  async 'what decrypting refuses, and an IV as a header, throw before an IV is asked for'() {
    let asked = 0
    const iv = () => { asked++; return IV }
    for (const [opts, name] of [
      [{ protected: [[1, -1]] }, 'RangeError'], [{ unprotected: [[1, -1]] }, 'RangeError'], [{ protected: [[2, 1]] }, 'RangeError'],
      [{ unprotected: [[4, KID]], kid: KID }, 'RangeError'], [{ protected: [['x', 1]], unprotected: [['x', 1]] }, 'RangeError'],
      ...[5, 6].flatMap(k => [[{ protected: [[k, IV]] }, 'RangeError'], [{ unprotected: [[k, IV]] }, 'RangeError']]),
      ...[{}, { 3: 0 }, { 4: KID }, { 1: -8 }, { x: 1 }, new Date(0)].flatMap(h => [[{ protected: h }, 'TypeError'], [{ unprotected: h }, 'TypeError']]), [{ unprotected: null }, 'TypeError'], [{ unprotected: [['x', {}]] }, 'TypeError'],
    ]) await rejects(cose_encrypt0(fake(), KEY, PAYLOAD, { iv, ...opts }), name)
    assert.equal(asked, 0)
  },
  async 'changing the headers while waiting for the IV changes nothing'() {
    const alg = fake(), value = u8_of(1, 2), kid = KID.slice(), unprotected = new Map([['x', value]])
    const u8 = await cose_encrypt0(alg, KEY, PAYLOAD, { kid, unprotected, iv: async () => { value.fill(0); kid.fill(0); unprotected.clear(); return IV } })
    assert.expect([...(await cose_decrypt0(alg, KEY, u8)).unprotected], [[4, KID], ['x', u8_of(1, 2)], [5, IV]])
  },
}


//////////////////////////////////////////////////////
// The IV of a new message

const sent_iv = u8 => rtag_cose_encrypt0(decode_with(r_any_std, u8).body).unprotected.get(5)

export const iv = {
  async 'bytes are used as they are'() {
    const alg = fake()
    for (const iv of [IV, IV.slice().buffer, cat(0, IV, 0).subarray(1, 5)])
      assert.expect(sent_iv(await cose_encrypt0(alg, KEY, PAYLOAD, { iv })), IV)
    for (const seen of alg.seen) assert.expect(seen.iv, IV)
  },
  async 'a function is called once, with the length required; it may be async'() {
    for (const fn of [() => IV, async () => IV, () => IV.slice().buffer, () => ({ then: ok => ok(IV) })]) {
      const args = [], alg = fake()
      const u8 = await cose_encrypt0(alg, KEY, PAYLOAD, { iv: (...z) => { args.push(z); return fn() } })
      assert.expect(args, [[4]])
      assert.expect(sent_iv(u8), IV)
      assert.expect(alg.seen[0].iv, IV)
    }
  },
  async 'null, or left out, is random, and never the same'() {
    const alg = { ...fake(), iv_length: 12 }, seen = new Set()
    for (const options of [undefined, {}, { iv: null }, { iv: undefined }]) for (let i = 0; i < 25; i++) {
      const u8 = sent_iv(await cose_encrypt0(alg, KEY, PAYLOAD, options))
      assert.equal(u8.length, 12)
      seen.add(assert.hex(u8))
    }
    assert.equal(seen.size, 100)
    assert.equal(alg.seen.map(z => assert.hex(z.iv)).join(), [...seen].join())
  },
  async 'the wrong length throws, before encrypting'() {
    const alg = fake()
    for (const bad of [u8_of(), IV.slice(1), cat(IV, 0), new ArrayBuffer(12)])
      for (const iv of [bad, () => bad, async () => bad])
        await rejects(cose_encrypt0(alg, KEY, PAYLOAD, { iv }), 'RangeError', 'iv of the wrong length')
    assert.equal(alg.calls, 0)
  },
  async 'anything but bytes throws, before encrypting; also null from a function'() {
    const alg = fake()
    for (const bad of [0, '', 'text', false, [1, 2, 3, 4], {}, new Uint16Array(2), Promise.resolve(IV)])
      await rejects(cose_encrypt0(alg, KEY, PAYLOAD, { iv: bad }), 'TypeError')
    for (const bad of [undefined, null, 4, 'text', [1, 2, 3, 4], () => IV])
      for (const iv of [() => bad, async () => bad])
        await rejects(cose_encrypt0(alg, KEY, PAYLOAD, { iv }), 'TypeError')
    assert.equal(alg.calls, 0)
  },
  async 'what a function throws is passed on, before encrypting'() {
    const alg = fake(), own = new Error('own')
    for (const iv of [() => { throw own }, async () => { throw own }])
      assert.equal(await caught(cose_encrypt0(alg, KEY, PAYLOAD, { iv })), own)
    assert.equal(alg.calls, 0)
  },
  async 'an algorithm without a valid iv_length throws, in both directions'() {
    for (const iv_length of [undefined, null, 0, -1, 1.5, NaN, '4', 4n]) {
      const alg = Object.assign(fake(), { iv_length })
      for (const iv of [undefined, IV, u8_of(), () => IV]) {
        const err = await caught(cose_encrypt0(alg, KEY, PAYLOAD, { iv }))
        assert.ok(err instanceof TypeError || err instanceof RangeError, err.name)
      }
      await refused(message(), 'TypeError', undefined, {}, alg)
    }
  },
  // A counter may well count in place
  async 'messages made at once, with a counter that gives the same buffer, have different IVs'() {
    const counter = u8_of(0, 0, 0, 0), alg = fake()
    const iv = () => { counter[3]++; return counter }
    const all = await Promise.all([1, 2, 3].map(() => cose_encrypt0(alg, KEY, PAYLOAD, { iv })))
    assert.equal(all.map(u8 => sent_iv(u8)[3]).join(), '1,2,3')
    assert.equal(alg.seen.map(z => z.iv[3]).join(), '1,2,3')
  },
}


//////////////////////////////////////////////////////
// Decryption that fails

const NOT_AUTHENTIC = ['COSE_VerifyError', 'not authentic']

export const tampering = {
  async 'any changed bit throws, or is in the kid'() {
    const alg = fake(), u8 = await cose_encrypt0(alg, KEY, PAYLOAD, { iv: IV, kid: KID, aad: AAD })
    const start = 1 + 1 + 4 + 1, end = start + 1 + 1 + KID.length // tag, array, protected, map: then the kid
    let passed = 0
    for (let i = 0; i < u8.length * 8; i++) {
      const bad = u8.slice(), at = i >> 3
      bad[at] ^= 1 << (i & 7)
      let res
      try { res = await cose_decrypt0(alg, KEY, bad, { aad: AAD }) } catch { continue }
      assert.ok(at >= start && at < end, `bit ${i & 7} of byte ${at} was not noticed`)
      assert.expect(res.verified, PAYLOAD)
      passed++
    }
    assert.ok(passed >= KID.length * 8, 'kid is not authenticated')
  },
  async 'each changed part, key or aad is a COSE_VerifyError'() {
    const alg = fake(), u8 = await cose_encrypt0(alg, KEY, PAYLOAD, { iv: IV, aad: AAD })
    const parts = rtag_cose_encrypt0(decode_with(r_any_std, u8).body), { ciphertext } = parts
    const other = change => w(tag_cose_encrypt0, { ...parts, ...change })
    assert.expect((await cose_decrypt0(alg, KEY, other({}), { aad: AAD })).verified, PAYLOAD)
    for (const change of [
      { protected_bytes: from_hex('a201200300') }, // another header
      { protected_bytes: from_hex('a1180120') }, { protected_bytes: from_hex('a1013800') }, { protected_bytes: from_hex('bf0120ff') }, // the same header, in other bytes
      { unprotected: new Map([[5, u8_of(0x10, 0x11, 0x12, 0x14)]]) },
      { ciphertext: u8_of() }, { ciphertext: ciphertext.slice(1) }, { ciphertext: ciphertext.slice(0, -1) }, { ciphertext: cat(ciphertext, 0) },
    ]) await rejects(cose_decrypt0(alg, KEY, other(change), { aad: AAD }), ...NOT_AUTHENTIC)
    await rejects(cose_decrypt0(alg, u8_of(9, 8), u8, { aad: AAD }), ...NOT_AUTHENTIC)
    await rejects(cose_decrypt0(alg, KEY, u8, { aad: u8_of(0xaa) }), ...NOT_AUTHENTIC)
    await rejects(cose_decrypt0(alg, KEY, u8), ...NOT_AUTHENTIC)
  },
  async 'whatever decrypt throws or gives, the error is the same, and says nothing'() {
    const throws = v => [() => { throw v }, async () => { throw v }]
    const gives = v => [() => v, async () => v]
    for (const decrypt of [
      ...[new Error('secret reason'), new TypeError('secret reason'), new RangeError(), new ReferenceError(), 'secret reason', undefined, null].flatMap(throws),
      ...[undefined, null, false, true, 0, 'text', [1], {}, new Uint16Array(4)].flatMap(gives),
    ]) {
      const err = await rejects(cose_decrypt0({ ...fake(), decrypt }, KEY, message()), ...NOT_AUTHENTIC)
      assert.ok(![SyntaxError, TypeError, RangeError].some(T => err instanceof T))
      assert.equal(Object.keys(err).join(), 'name')
      assert.ok(!('cause' in err) && !String(err.stack).includes('secret'))
    }
  },
  async 'an algorithm that has no decrypt throws TypeError'() {
    await refused(message(), 'TypeError', undefined, {}, { ...fake(), decrypt: undefined })
  },
}


//////////////////////////////////////////////////////
// Refused before a key is used

export const refusals = {
  async 'truncated at every byte'() {
    const u8 = message()
    for (let i = 0; i < u8.length; i++) await refused(u8.subarray(0, i), 'SyntaxError')
    await cose_decrypt0(fake(), KEY, u8)
  },
  async 'protected headers truncated at every byte'() {
    const prot = map(1, w(w_int, -1), 3, cat(utf8_text('text/plain')))
    for (let i = 1; i < prot.length; i++) await refused(message({ prot: prot.subarray(0, i) }), 'SyntaxError')
    await cose_decrypt0(fake(), KEY, message({ prot }))
  },
  async 'bytes after the message, or after the protected headers'() {
    const u8 = message()
    for (const more of [[0], [0xf6], [...u8]]) {
      await refused(cat(u8, u8_of(...more)), 'RangeError')
      await refused(cat(u8.subarray(1), u8_of(...more)), 'RangeError')
    }
    await refused(message({ prot: from_hex('a1012000') }), 'RangeError')
  },
  async 'any other tag, or two'() {
    const u8 = message().subarray(1)
    for (const n of [0, 17, 18, 19, 61, 96, 97, 98, 995, 55799]) {
      await refused(tag(n, u8), 'TypeError')
      await refused(tag(n, tag(16, u8)), 'TypeError')
      await refused(tag(16, tag(n, u8)), 'TypeError')
    }
    await refused(tag(16, tag(16, u8)), 'TypeError')
  },
  async 'anything but an array of three, each of its type'() {
    const good = [hex_bytes('a10120'), map(...IV_HEADER), hex_bytes('01')]
    const but = (i, v) => good.map((g, k) => k === i ? v : g)
    for (const items of [
      [], good.slice(0, 2), [...good, 0], [...good, hex_bytes('01')], [...good, array()],
      but(0, map(1, w(w_int, -1))), but(0, 0xf6), but(0, utf8_text('a')),
      but(1, 0xf6), but(1, array()), but(1, array(array(...IV_HEADER))), but(1, hex_bytes('a0')), but(1, map(...IV_HEADER, 0xf5, 1)),
      but(2, 0xf7), but(2, 0xf4), but(2, 0), but(2, utf8_text('a')), but(2, array(hex_bytes('01'))),
    ]) await refused(tag(16, array(...items)), 'TypeError')
    for (const v of [u8_of(0), map(1, 2, 3, 4, 5, 6), hex_bytes('01'), undefined, null, 'd0', new Uint16Array(4)]) await refused(v, 'TypeError')
    for (const prot of ['80', '01', 'f6', '818101', 'a1f520']) await refused(message({ prot: from_hex(prot) }), 'TypeError')
    await refused(message(), 'TypeError', undefined, { aad: 'text' })
  },
  async 'alg that is missing, unprotected, or not the one expected'() {
    const why = ['RangeError', 'unexpected alg']
    for (const prot of ['', 'a0', 'a10300', 'a10121', 'a10101', 'a101f6', 'a101f7', 'a101622d31', 'a1014120'])
      for (const unprot of [map(...IV_HEADER), ...(['', 'a0', 'a10300'].includes(prot) ? [map(1, w(w_int, -1), ...IV_HEADER)] : [])])
        await refused(message({ prot: from_hex(prot), unprot }), ...why)
    for (const id of [undefined, null, NaN, '-1', 1, -1n])
      for (const prot of [ALG, u8_of(), from_hex('a101f7')])
        await refused(message({ prot }), ...why, {}, Object.assign(fake(), { id }))
  },
  async 'crit, in either map'() {
    const why = ['RangeError', 'crit is not supported']
    await refused(message({ prot: map(1, w(w_int, -1), 2, array(3), 3, 0) }), ...why)
    await refused(message({ unprot: map(2, array(1), ...IV_HEADER) }), ...why)
  },
  async 'the same label in both maps, also the IV'() {
    for (const [prot, unprot] of [
      [ALG, map(1, w(w_int, -1), ...IV_HEADER)],
      [map(1, w(w_int, -1), ...IV_HEADER), map(...IV_HEADER)],
      [map(1, w(w_int, -1), 5, 0xf6), map(...IV_HEADER)],
    ]) await refused(message({ prot, unprot }), 'RangeError', 'label in both header maps')
  },
  async 'duplicate labels in one map, also the IV'() {
    const why = ['RangeError', 'duplicate label']
    await refused(message({ prot: map(1, w(w_int, -1), 1, w(w_int, -1)) }), ...why)
    await refused(message({ prot: map(1, w(w_int, -1), ...IV_HEADER, ...IV_HEADER) }), ...why)
    await refused(message({ unprot: map(...IV_HEADER, ...IV_HEADER) }), ...why)
    await refused(message({ unprot: map(5, hex_bytes('00'), from_hex('1805'), IV_HEADER[1]) }), ...why)
    await refused(message({ unprot: map(...IV_HEADER, 15, map(1, 1, 1, 2)) }), ...why)
    for (const v of DUPS_INSIDE) {
      await refused(message({ unprot: map(...IV_HEADER, 15, v) }), ...why)
      await refused(message({ prot: map(1, 1, 15, v) }), ...why)
    }
  },
}

export const received_iv = {
  async 'in the protected headers, it is accepted'() {
    const prot = map(1, w(w_int, -1), ...IV_HEADER), alg = fake()
    const res = await cose_decrypt0(alg, KEY, message({ prot, unprot: map() }))
    assert.expect(res, { protected: new Map([[1, -1], [5, IV]]), unprotected: new Map(), verified: PAYLOAD })
    assert.expect(alg.seen[0].iv, IV)
  },
  async 'missing, or null'() {
    for (const unprot of [map(), map(4, w(w_bytes, KID)), map(utf8_text('5'), IV_HEADER[1]), map(5, 0xf6), map(5, 0xf7)])
      await refused(message({ unprot }), 'RangeError', 'no iv')
    await refused(message({ prot: map(1, w(w_int, -1), 5, 0xf6), unprot: map() }), 'RangeError', 'no iv')
  },
  async 'of the wrong length'() {
    for (const iv of [u8_of(), IV.slice(1), cat(IV, 0), new Uint8Array(12)]) {
      const header = [5, w(w_bytes, iv)], why = ['RangeError', 'iv of the wrong length']
      await refused(message({ iv, unprot: map(...header) }), ...why)
      await refused(message({ iv, prot: map(1, w(w_int, -1), ...header), unprot: map() }), ...why)
    }
  },
  async 'of the wrong type'() {
    for (const v of [0, 4, 0xf4, utf8_text('text'), array(1, 2, 3, 4), array(IV_HEADER[1]), map()]) {
      await refused(message({ unprot: map(5, v) }), 'TypeError')
      await refused(message({ prot: map(1, w(w_int, -1), 5, v), unprot: map() }), 'TypeError')
    }
  },
  async 'a Partial IV, in either map, with an IV or without'() {
    const why = ['RangeError', 'Partial IV is not supported'], partial = [6, hex_bytes('01')]
    for (const unprot of [map(...partial), map(...IV_HEADER, ...partial), map(...IV_HEADER, 6, 0xf6)]) await refused(message({ unprot }), ...why)
    for (const unprot of [map(), map(...IV_HEADER)]) await refused(message({ prot: map(1, w(w_int, -1), ...partial), unprot }), ...why)
  },
}


//////////////////////////////////////////////////////
// Detached ciphertext

export const detached = {
  async 'the message holds null, and the ciphertext is beside it'() {
    const alg = fake(), res = await cose_encrypt0(alg, KEY, PAYLOAD, { iv: IV, detached: true })
    assert.equal(Object.keys(res).join(), 'message,ciphertext')
    assert.bytes(res.message, assert.hex(message({ sent: 0xf6 })))
    assert.expect(res.ciphertext, CIPHERTEXT)
    const { verified } = await cose_decrypt0(alg, KEY, res.message, { ciphertext: res.ciphertext })
    assert.expect(verified, PAYLOAD)
    await rejects(cose_decrypt0(alg, KEY, res.message, { ciphertext: u8_of(1) }), ...NOT_AUTHENTIC)
  },
  async 'mixing them up throws'() {
    const sent = 0xf6
    await refused(message(), 'RangeError', 'ciphertext is not detached', { ciphertext: CIPHERTEXT })
    await refused(message({ sent: 0x40 }), 'RangeError', 'ciphertext is not detached', { ciphertext: u8_of() })
    await refused(message({ sent }), 'RangeError', 'ciphertext is detached')
    await refused(message({ sent }), 'RangeError', 'ciphertext is detached', { ciphertext: null })
    await refused(message({ sent }), 'TypeError', undefined, { ciphertext: 'text' })
  },
}


//////////////////////////////////////////////////////
// What is changed while waiting

export const while_waiting = {
  async 'changing the input changes nothing for decrypt, nor what is protected'() {
    const u8 = message({ prot: map(1, w(w_int, -1), 4, w(w_bytes, KID)), aad: AAD }), aad = AAD.slice(), alg = fake()
    const res = await cose_decrypt0({ ...alg, async decrypt(...z) {
      u8.fill(0); aad.fill(0)
      await null
      return alg.decrypt(...z)
    } }, KEY, u8, { aad })
    assert.expect(res.verified, PAYLOAD)
    assert.expect(res.protected.get(4), KID)
  },
  async 'the same for detached ciphertext, and an IV that is protected'() {
    const u8 = message({ prot: map(1, w(w_int, -1), ...IV_HEADER), unprot: map(), sent: 0xf6 }), alg = fake()
    const ciphertext = seal(KEY, PAYLOAD, { iv: IV, aad: enc_structure(map(1, w(w_int, -1), ...IV_HEADER)) })
    const res = await cose_decrypt0({ ...alg, async decrypt(key, data, z) {
      u8.fill(0); ciphertext.fill(0)
      const plain = await alg.decrypt(key, data, z)
      z.iv.fill(0) // theirs to change: it is a copy
      return plain
    } }, KEY, u8, { ciphertext })
    assert.expect(res.verified, PAYLOAD)
    assert.expect(res.protected.get(5), IV)
  },
  async 'what is sent is what was encrypted, whatever changes while waiting for the IV or encrypt'() {
    const payload = PAYLOAD.slice(), kid = KID.slice(), aad = AAD.slice(), iv = IV.slice(), alg = fake()
    const spoil = () => { for (const u8 of [payload, kid, aad]) u8.fill(0) }
    const u8 = await cose_encrypt0({ ...alg, async encrypt(key, data, z) {
      iv.fill(0)
      const sealed = seal(key, data, z)
      z.iv.fill(0); data.fill(0)
      return sealed
    } }, KEY, payload, { kid, aad, async iv() { spoil(); return iv } })
    assert.bytes(u8, assert.hex(message({ unprot: map(4, w(w_bytes, KID), ...IV_HEADER), aad: AAD })))
  },
  async 'the input is not changed, even when alg changes what it is given'() {
    const spoils = fn => async (key, data, z) => { const out = await fn(key, data, z); for (const u8 of [data, z.iv, z.aad]) u8.fill(0); return out }
    const inputs = [PAYLOAD, IV, KID, AAD].map(u8 => u8.slice()), [payload, iv, kid, aad] = inputs, alg = fake()
    const u8 = await cose_encrypt0({ ...alg, encrypt: spoils(seal) }, KEY, payload, { iv, kid, aad }), before = u8.slice()
    assert.expect((await cose_decrypt0({ ...alg, decrypt: spoils((...z) => alg.decrypt(...z)) }, KEY, u8, { aad })).verified, PAYLOAD)
    assert.expect([...inputs, u8], [PAYLOAD, IV, KID, AAD, before])
  },
}


//////////////////////////////////////////////////////
// tag_cose_encrypt0 and rtag_cose_encrypt0

export const converters = {
  'the same from r_any and r_any_std, by by_tag'() {
    const u8 = message({ unprot: map(...IV_HEADER, utf8_text('x'), 1) })
    for (const r of [r_any, r_any_std]) {
      const parts = decode_with(r.with({ tag: by_tag(lut_basic, [[16, rtag_cose_encrypt0]]) }), u8)
      assert.expect(parts, { protected_bytes: ALG, unprotected: new Map([[5, IV], ['x', 1]]), ciphertext: CIPHERTEXT })
      assert.bytes(w(tag_cose_encrypt0, parts), assert.hex(u8))
    }
  },
  'an empty map, and detached ciphertext'() {
    for (const prot of [u8_of(), u8_of(0xa0)]) for (const r of [r_any, r_any_std]) {
      const u8 = message({ prot, unprot: map(), sent: 0xf6 }), z = decode_with(r, u8), parts = rtag_cose_encrypt0(z.body)
      assert.expect(parts, { protected_bytes: prot, unprotected: new Map(), ciphertext: null })
      assert.bytes(w(tag_cose_encrypt0, parts), assert.hex(u8))
    }
  },
  'duplicate labels throw RangeError, where the reader kept them'() {
    const u8 = message({ unprot: map(4, 1, 4, 2) })
    assert.throws(() => rtag_cose_encrypt0(decode_with(r_any_std, u8).body), RangeError)
    assert.throws(() => rtag_cose_encrypt0(decode_with(r_any, u8).body), RangeError)
    for (const v of DUPS_INSIDE) assert.throws(() => rtag_cose_encrypt0(decode_with(r_any, message({ unprot: map(15, v) })).body), RangeError)
    assert.throws(() => w(tag_cose_encrypt0, { protected_bytes: u8_of(), unprotected: [[4, 1], [4, 2]], ciphertext: null }), RangeError)
  },
  'anything else throws TypeError'() {
    const good = decode_with(r_any_std, message()).body
    for (const v of [undefined, null, 0, 'a', {}, PAYLOAD, new Map(), [], good.slice(1), [...good, 0], [...good, PAYLOAD], decode_with(r_any_std, message()), [16, good],
      ...[null, undefined, 1, 'a', [], new ArrayBuffer(1)].map(x => [x, good[1], good[2]]),
      ...[null, undefined, 1, new Date(0), [1], [[1]], [[1.5, 1]], new Map([[null, 1]])].map(x => [good[0], x, good[2]]),
      ...[undefined, false, 0, 'a', [PAYLOAD]].map(x => [good[0], good[1], x]),
    ]) assert.throws(() => rtag_cose_encrypt0(v), TypeError, `${assert.show(v)} should throw TypeError`)
    assert.expect(rtag_cose_encrypt0(good.with(1, { 5: IV })).unprotected, new Map([['5', IV]])) // text, so no IV
  },
  'other header values need an encoder, and parts of the wrong type throw'() {
    const parts = { protected_bytes: ALG, unprotected: new Map([[33, [KID]]]), ciphertext: PAYLOAD }
    assert.throws(() => w(tag_cose_encrypt0, parts), TypeError)
    for (const unprotected of [{}, { 4: KID }]) assert.throws(() => w(tag_cose_encrypt0, { ...parts, unprotected }), TypeError)
    assert.bytes(w(tag_cose_encrypt0, parts, encode.enc), assert.hex(
      tag(16, array(hex_bytes('a10120'), map(from_hex('1821'), array(w(w_bytes, KID))), w(w_bytes, PAYLOAD)))))
    for (const bad of [{ protected_bytes: new Map([[1, -1]]) }, { unprotected: undefined }, { unprotected: new Map([[1.5, 1]]) }, { ciphertext: undefined }])
      assert.throws(() => w(tag_cose_encrypt0, { ...parts, unprotected: new Map(), ...bad }), TypeError)
  },
}
