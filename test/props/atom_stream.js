// Properties of regrouping chunks into atoms, for any input split anywhere.
import * as fc from 'fast-check'
import * as assert from '../assert.js'
import { cat } from '../cbor.js'
import { cbor_cursor, r_head } from '../../src/decoder.js'
import { iter_atoms } from '../../src/decoder_streams.js'
import { wire, malformed } from './arbitraries.js'

const prop = (...args) => async () => fc.assert(fc.asyncProperty(...args))
const docs = fc.array(wire, { maxLength: 5 }).map(z => z.flatMap(e => e.bytes))
const input = fc.oneof(docs, fc.tuple(docs, malformed, docs).map(z => z.flat()), fc.array(fc.nat({ max: 255 }), { maxLength: 60 }))
  .map(z => Uint8Array.from(z))
const sizes = fc.array(fc.nat({ max: 20 }), { minLength: 1 }).filter(z => z.some(n => n))

/** Chunks of these sizes, repeated, in one buffer that is overwritten after each. */
function * source(u8, sizes) {
  const buf = new Uint8Array(Math.max(...sizes))
  for (let i = 0, k = 0; i < u8.length; k++) {
    const part = u8.subarray(i, i += sizes[k % sizes.length])
    buf.set(part)
    yield buf.subarray(0, part.length)
    buf.fill(0xff)
  }
}

/** Where each atom starts, up to the first that is malformed or cut, which is `bad`. */
function atoms_of(u8) {
  const c = cbor_cursor(u8), starts = []
  while (c.i < u8.length) {
    const i = c.i, b = u8[i]
    if (0xff === b || [0x5f, 0x7f, 0x9f, 0xbf].includes(b)) c.i++
    else {
      try {
        const [m, n] = r_head(c)
        if (2 === m || 3 === m) c.i += n
      } catch { return { starts, bad: i } }
      if (c.i > u8.length) return { starts, bad: i, cut_body: true }
    }
    starts.push(i)
  }
  return { starts }
}

export const any_split = {
  'gives the same bytes, cut only between atoms and in strings': prop(input, sizes, async (u8, sizes) => {
    const got = [], { starts, bad, cut_body } = atoms_of(u8)
    let err
    try { for await (const z of iter_atoms(source(u8, sizes))) got.push(z) } catch (e) { err = e }

    const ok = undefined === bad
    assert.equal(!err, ok)
    if (!ok) assert.ok(err instanceof SyntaxError && err.i0 === bad, `${err}, at ${err.i0}, not ${bad}`)
    assert.bytes(cat(...got.map(z => z[1])), assert.hex(ok || cut_body ? u8 : u8.subarray(0, bad)))

    let i = 0
    for (const [is_cbor, part] of got) {
      if (is_cbor) assert.ok(starts.includes(i) || cut_body && i === bad, `${i} is not the start of an atom`)
      i += part.length
    }
  }),
}
