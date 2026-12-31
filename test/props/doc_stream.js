// Properties of decoding a stream: however the input is split, as decoding it whole.
import * as fc from 'fast-check'
import * as assert from '../assert.js'
import { expect } from '../assert.js'
import { cbor_cursor, iter_decode_with, r_any_std, Tag } from '../../src/decoder.js'
import { iter_docs } from '../../src/decoder_streams.js'
import { wire, malformed } from './arbitraries.js'

const prop = (...args) => async () => fc.assert(fc.asyncProperty(...args))

const docs = fc.array(wire, { maxLength: 5 }).map(z => z.flatMap(e => e.bytes))
/** Well-formed, truncated, malformed, and with a few bytes overwritten. */
const input = fc.oneof(
  docs,
  fc.tuple(docs, fc.nat()).map(([z, n]) => z.slice(0, n % (z.length + 1))),
  fc.tuple(docs, malformed, docs).map(z => z.flat()),
  fc.tuple(docs, fc.array(fc.tuple(fc.nat(), fc.nat({ max: 255 })), { minLength: 1, maxLength: 3 })).map(([z, edits]) => {
    z = [...z]
    for (const [i, b] of edits) if (z.length) z[i % z.length] = b
    return z
  })).map(z => Uint8Array.from(z))

/** Sizes of chunks, repeated for as long as there is input; some empty. */
const sizes = fc.oneof(fc.constant([1]), fc.array(fc.nat({ max: 3 }), { minLength: 1 }), fc.array(fc.nat({ max: 40 }), { minLength: 1 }))
  .filter(z => z.some(n => n))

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

async function outcome(it) {
  const got = []
  let err
  try { for await (const v of it) got.push(v) } catch (e) { err = e }
  // beyond 2**53, the end of a string that can't exist, i1 is rounded; not always the same way
  return { got, name: err?.constructor.name, i0: err?.i0, i1: err?.i1 && Math.min(err.i1, 2 ** 53) }
}

export const any_split = {
  'a tag function is told when the content is directly a tag': prop(input, sizes, async (u8, sizes) => {
    const r_told = r_any_std.with({ tag(z, _, nested) { assert.equal(nested, z.body instanceof Tag); return z } })
    const got = await outcome(iter_docs(r_told, source(u8, sizes)))
    expect(got, await outcome(iter_decode_with(r_told, u8)))
    assert.ok('AssertionError' !== got.name)
  }),
  'gives the values and error of iter_decode_with': prop(input, sizes, async (u8, sizes) =>
    expect(await outcome(iter_docs(r_any_std, source(u8, sizes))), await outcome(iter_decode_with(r_any_std, u8)))),
  'yields each document before asking for a chunk after it': prop(docs, sizes, async (z, sizes) => {
    const u8 = Uint8Array.from(z), c = cbor_cursor(u8)
    let given = 0, last = 0
    function * counting() { for (const part of source(u8, sizes)) { given += last = part.length; yield part } }
    for await (const _ of iter_docs(r_any_std, counting())) {
      r_any_std(c)
      assert.ok(given - last < c.i, `given ${given}, the last ${last}, for a document that ends at ${c.i}`)
    }
    assert.equal(c.i, u8.length)
  }),
}
