// The value of each document in a stream, against decoding the same bytes whole.
import vectors from '../vectors/appendix_a.json' with {type: 'json'}
import * as assert from '../assert.js'
import { slow } from '../harness.js'
import { expect, hex } from '../assert.js'
import { w, cat, from_hex } from '../cbor.js'
import { encode, tag_typed_array } from '../../src/encoder.js'
import { cbor_cursor, iter_decode_with, decode, r_any, r_any_std, as_obj_or_map_lean, by_tag_common, cbor_explain, Tag } from '../../src/decoder.js'
import { rtag_cbor } from '../../src/tags.js'
import { iter_docs } from '../../src/decoder_streams.js'

const U8 = (...b) => Uint8Array.from(b)
const by_byte = u8 => Array.from(u8, b => U8(b))
/** Whole, one byte at a time, with empty chunks, and split in two at every position. */
const splits = u8 => [[u8], by_byte(u8), by_byte(u8).flatMap(z => [U8(), z, U8()]),
  ...Array.from(u8, (_, i) => [u8.subarray(0, i), u8.subarray(i)])]
const label = chunks => chunks.map(hex).join('|')

/** What an iterable yields, sync or not, and what it then throws. */
async function outcome(it) {
  let got = [], err
  try { for await (const v of it) got.push(v) } catch (e) { err = e }
  return { got, err }
}

const docs = source => iter_docs(r_any_std, source)
const same_outcome = (a, b, msg) => {
  assert.ok(assert.same(a.got, b.got), `${msg}: expected ${assert.show(b.got)}, got ${assert.show(a.got)}`)
  for (const k of ['constructor', 'i0', 'i1'])
    assert.equal(a.err?.[k], b.err?.[k], `${msg}: expected ${k} ${b.err?.[k]}, got ${a.err?.[k]} of ${a.err}`)
}

/** Overwrites each chunk once the next is asked for, as a source with one buffer does. */
async function * reusing(chunks) {
  for (const chunk of chunks) {
    const own = chunk.slice()
    yield own
    own.fill(0xff)
  }
}

/** An async source that notes what is called. */
function noting(chunks) {
  const calls = [], it = chunks[Symbol.iterator]()
  return { calls, [Symbol.asyncIterator]: () => ({
    async next() { calls.push('next'); return it.next() },
    async return(value) { calls.push('return'); return { value, done: true } },
  }) }
}

const HANG = 'hangs'
/** Gives the chunks, then never answers. */
async function * hanging(chunks) { yield * chunks; await new Promise(() => {}) }
/** The next value, the error, or HANG. */
const next_of = it => Promise.race([
  it.next().then(({ value }) => value, err => err),
  new Promise(ok => setTimeout(ok, 50, HANG))])

const decode_std = u8 => r_any_std(cbor_cursor(u8))
const VECTORS = vectors.map(v => v.hex).filter(h => 'f818' !== h) // malformed
const MIXED = [
  '', '01', '8201820203', '9f9f01ff9fffff', '81818181f6', '9f9f9f9fffffffff', '9f819f8101ffff',
  'bf61615f4101ff7f6162ff9fffff', 'bf9fffbfffff', 'a19fffbfff', 'c1c29f01ff', '9fc1c19fffff',
  '5f42010243030405ff', '5fff', '7f60ff', '7f62c3bc63e6b0b4ff', '815f4101ff', '9f7f6161ff7fffff', '7f61c361bcff',
  '1903e8fb3ff199999999999af93c00fa47c35000', '1bffffffffffffffff3b0020000000000000',
  '590003010203790002c3bc', '5800580101780161', '63e6b0b4', '61c3', '43010203',
  '0181029f03ff5f4104ff7f6161ffa10102c105f6', 'f820e0f7', 'a0809fffbfff40605fff7fff',
  '9b00000000000000020102', '839f829f01ff02ff0304', 'bb0000000000000001d818410102', '82829f01ff02a19f03ffc104',
]
const BROKEN = [
  // malformed, some after good items
  'ff', '1c', '01ff', '0102fc05', '81ff', 'c1ff', '8201ff', 'bf01ff', '9f01bf01ffff', 'f810', '81f818', '1f', '3f', 'df', '0181df',
  '5f01ff', '5f5f4101ffff', '7f4101ff', '015f41016161ff', '9f7f61617fffff', '5f5cff', '5fc100ff', '9f5c', 'a1015f00ff', '9f8101ffff',
  // truncated
  '19', '1903', '018201', '9f', '9f01', '9f9f01ff', 'bf', 'bf01', 'bf0102', 'a101', 'c1', 'd8', 'f9', 'f93c', 'fb3ff1', 'f8',
  '42', '4201', '590003', '59000301', '62c3', '5f', '5f41', '5f4101', '7f6161', '7f62', '819f80', '9f7f', '9f7fff', '015b0010000000000000',
  // counts that are rounded, around small ones
  '829f9bffffffffffffffff9f01ff', '9bffffffffffffffff9f8101ff01', '9bffffffffffffffff9f81ff', '9fbbffffffffffffffff9f01ffff',
]


//////////////////////////////////////////////////////
// The same as decoding the whole

const as_whole = (h, r_fn = r_any_std) => async () => {
  const u8 = from_hex(h), want = await outcome(iter_decode_with(r_fn, u8))
  for (const chunks of splits(u8))
    same_outcome(await outcome(iter_docs(r_fn, reusing(chunks))), want, label(chunks))
}

export const appendix_a = Object.fromEntries(VECTORS.map(h => [h, as_whole(h)]))
export const mixed = Object.fromEntries(MIXED.map(h => [h || 'empty', as_whole(h)]))
export const malformed_or_truncated = {
  ...Object.fromEntries(BROKEN.map(h => [h, as_whole(h)])),
  async 'every sample is an error'() {
    for (const h of BROKEN) assert.ok((await outcome(docs([from_hex(h)]))).err instanceof SyntaxError, h)
  },
  async 'every truncation of a sequence, in every split'() {
    const h = '019f5f4101ff7f6162ffa1186400ffc1190102'
    for (let n = 0; n < h.length; n += 2) await as_whole(h.slice(0, n))()
  },
  async 'positions count from the start of the stream, for cbor_explain with all of it'() {
    for (const [h, i0, i1, why] of [
      ['0182ff', 2, 3, 'break where an item should start'],
      ['015f01ff', 2, 2, 'chunk that is not a definite-length string of the same kind'],
      ['01018219', 3, 6, 'truncated: at least 2 more bytes needed'],
      ['0143aa', 1, 5, 'truncated: at least 2 more bytes needed'],
    ]) for (const chunks of splits(from_hex(h))) {
      const { err } = await outcome(docs(chunks))
      assert.equal(`${err.i0},${err.i1}`, `${i0},${i1}`, label(chunks))
      assert.equal(cbor_explain(err, from_hex(h)).why, why)
    }
  },
}


//////////////////////////////////////////////////////
// Readers

const EVERY_KIND = 'bf61619f01c102ff6162a0ff80c340f05f41014102ff7f6161ff5fff7fff8101a10102f6f7'
const is_same_for = r_fn => as_whole(EVERY_KIND, r_fn)
const r_lean = r_any_std.with({ tag: by_tag_common, map: as_obj_or_map_lean })
export const readers = {
  async 'a reader with as_obj_or_map_lean gives the same as r_any'() {
    for (const h of [...VECTORS, ...MIXED, ...BROKEN, 'a2616101616202a0', 'a36162016131026161a1616103', 'a2616101616102', 'a1695f5f70726f746f5f5f01', 'd90103a1616101', 'c6a16161a1616202', 'a268746f537472696e67016161c100', 'c16161'])
      for (const chunks of [[from_hex(h)], by_byte(from_hex(h))]) {
        const [got, want] = [await outcome(iter_docs(r_lean, chunks)), await outcome(iter_docs(r_any, chunks))]
        same_outcome(got, want, h)
        assert.equal(assert.show(got.got), assert.show(want.got)) // with the order of keys
      }
  },
  'strings in chunks as arrays of them': is_same_for(r_any_std.with({text: z => z, bytes: z => z})),
  'functions that give null, undefined and false': is_same_for(
    r_any_std.with({ tag: () => false, text: () => null, bytes: () => undefined })),
  'without text and bytes, strings in chunks are refused': is_same_for(r_any_std.with({ text: null, bytes: null })),
  async 'typed arrays, also views, stay as they were while the stream goes on'() {
    const list = [Uint8Array.of(1, 2), Float32Array.of(1.5, -2), Int8Array.of(-1), Float64Array.of(0.1), Uint16Array.of(1, 0xfffe, 3)]
    const u8 = cat(...[1, 2, 3].flatMap(() => list).map(v => w(tag_typed_array, v))), got = []
    for (let size = 1; size < 24; size++) {
      function * source() { // uses its chunk again
        const chunk = new Uint8Array(size)
        for (let i = 0; i < u8.length; i += size) {
          const part = u8.subarray(i, i + size)
          chunk.set(part)
          yield chunk.subarray(0, part.length)
          chunk.fill(0xff)
        }
      }
      got.length = 0
      for await (const v of iter_docs(r_any, source())) got.push(v)
      expect(got, [...list, ...list, ...list])
    }
  },
  async 'floats and large integers, in chunks of any size, also of one buffer'() {
    const want = Array.from({ length: 40 }, (_, i) => [i + 0.1, { a: i + 0.5 }, 2n ** 60n + BigInt(i)])
    const u8 = cat(...want.map(v => encode(v)))
    for (let size = 1; size < 60; size++) {
      const chunks = []
      for (let i = 0; i < u8.length; i += size) chunks.push(u8.slice(i, i + size))
      const { got, err } = await outcome(iter_docs(r_any, reusing(chunks)))
      expect(got, want)
      assert.ok(!err)
    }
  },
  async 'r_any, with tags converted, and a Tag for bad content'() {
    const u8 = from_hex('c100' + '82c161610a' + 'c601' + '05'), want = [new Date(0), [new Tag(1, 'a'), 10], new Tag(6, 1), 5]
    want[1][0].error = new TypeError
    for (const chunks of splits(u8)) {
      const { got, err } = await outcome(iter_docs(r_any, chunks))
      expect(got, want)
      assert.ok(got[1][0].error instanceof TypeError && !err)
    }
  },
  async 'only the innermost of nested tags is converted, wherever the stream is split'() {
    const h = 'd9d9f7d90113a16161c1c105' + '82c105d820c26161' + 'd840d8405f4101ff' + 'c19fc105ff' + 'd8208101'
    const want = [...iter_decode_with(r_any, from_hex(h))]
    expect(want[0], new Tag(55799, { a: new Tag(1, new Date(5000)) }))
    expect(want[2], new Tag(64, U8(1)))
    for (const chunks of splits(from_hex(h))) {
      const { got, err } = await outcome(iter_docs(r_any, chunks))
      expect(got, want)
      assert.ok(!err)
      assert.ok(got[0].tag_decode() === got[0])
      expect(got[2].tag_decode(), U8(1))
    }
  },
  async 'with tag headers of every length, split anywhere'() {
    for (const [outer, n] of [['c0', 0], ['c1', 1], ['d801', 1], ['d90001', 1], ['da00000001', 1], ['db0000000000000001', 1]])
      for (const [inner, nested] of [['c205', true], ['d80205', true], ['db000000000000000205', true], ['05', false], ['81c205', false], ['9fc205ff', false], ['5f4101ff', false]]) {
        const u8 = from_hex(outer + inner + 'c300'), got = []
        const r_told = r_any_std.with({ tag: (z, _, nested) => { if (n === z.tag) got.push(nested); return z } })
        for (const chunks of splits(u8)) {
          const { got: docs, err } = await outcome(iter_docs(r_told, chunks))
          assert.ok(2 === docs.length && !err)
          assert.equal(got.splice(0).join(), `${nested}`, label(chunks))
        }
      }
  },
  async 'a map directly in a tag is a CBORMap, and others are not, wherever the stream is split'() {
    const h = 'a0' + 'c6a1616101' + 'c6c7bf616101ff' + 'd80681a0' + 'd90006b900016161a0' + 'd9d9f7b8016161c6a0' + 'd90103a1616101' + 'd90113a1616101' + 'a1616101' + '82c6a0a0'
    const want = [...iter_decode_with(r_any, from_hex(h))]
    expect(want, [{}, new Tag(6, new Map([['a', 1]])), new Tag(6, new Tag(7, new Map([['a', 1]]))), new Tag(6, [{}]), new Tag(6, new Map([['a', {}]])),
      new Tag(55799, new Map([['a', new Tag(6, new Map())]])), new Map([['a', 1]]), { a: 1 }, { a: 1 }, [new Tag(6, new Map()), {}]])
    for (const chunks of splits(from_hex(h))) {
      const { got, err } = await outcome(iter_docs(r_any, chunks))
      expect(got, want)
      assert.ok(!err)
    }
    const byte_by_byte = Array.from(from_hex(h), b => U8(b))
    expect((await outcome(iter_docs(r_any, byte_by_byte))).got, want)
  },
  async 'a tag header that is malformed is an error at once'() {
    for (const h of ['dc', 'dd', 'de', 'df']) {
      const err = await next_of(iter_docs(r_any, hanging([from_hex(h)])))
      assert.ok(err instanceof SyntaxError, h)
    }
  },
  async 'tag_error, which may throw'() {
    const u8 = from_hex('c100' + '82c161610a' + '05'), mine = new Error('mine')
    for (const chunks of splits(u8)) {
      expect((await outcome(iter_docs(r_any.with({ tag_error: (err, z) => z.body }), chunks))).got, [new Date(0), ['a', 10], 5])
      const { got, err } = await outcome(iter_docs(r_any.with({ tag_error() { throw mine } }), chunks))
      expect(got, [new Date(0)])
      assert.ok(err === mine)
    }
  },
  async 'open is called once for each header'() {
    const u8 = from_hex('9f8201a10203c1045f4101ff80ff'), calls = []
    const r_open = r_any_std.with({ open: (z, i1, m, n) => { calls.push(`${m}:${n}`) } })
    r_open(cbor_cursor(u8))
    const want = calls.splice(0).join()
    for (const chunks of splits(u8)) {
      await outcome(iter_docs(r_open, chunks))
      assert.equal(calls.splice(0).join(), want, label(chunks))
    }
  },
  async 'what their functions throw is passed on unchanged, also errors of CBOR'() {
    const cbor_error = h => Object.freeze(assert.throws(() => decode(from_hex(h)), SyntaxError))
    for (const mine of [new Error('mine'), cbor_error('1903'), cbor_error('5a00ffffff'), cbor_error('81ff'), new RangeError(), null, undefined])
      for (const [k, h] of [['open', '80'], ['open', '9fff'], ['open', '8101'], ['open', '9f01ff'], ['open', 'a10102'], ['open', 'bfff'],
        ['tag', 'c101'], ['tag', '9fc1420102ff'], ['bytes', '5f4101ff'], ['text', 'a17f6161ff01']])
        for (const chunks of splits(from_hex('01' + h + '02'))) {
          const it = iter_docs(r_any_std.with({ [k]: () => { throw mine } }), chunks)
          assert.equal((await it.next()).value, 1)
          let got = HANG
          try { await it.next() } catch (err) { got = err }
          assert.ok(got === mine, `${k} ${label(chunks)}: got ${String(got)}`)
        }
  },
  async 'embedded CBOR that is truncated is not taken for a stream that is cut'() {
    const r_embedded = r_any_std.with({ tag: z => 24 === z.tag ? rtag_cbor(z.body) : z })
    for (const chunks of splits(from_hex('d818428101' + 'd8184182' + '03'))) {
      const { got, err } = await outcome(iter_docs(r_embedded, chunks))
      expect(got, [[1]])
      assert.ok(err instanceof SyntaxError)
      assert.equal(`${err.i0},${err.i1}`, '1,2') // of the embedded bytes
    }
  },
}


//////////////////////////////////////////////////////
// Never waiting for more than is needed

export const waiting = {
  async 'each document is yielded without reading past its last byte'() {
    for (const h of [...VECTORS, '9f819f8101ffff', '81818180', 'c1a1019fff', '815f4101ff', 'bf8101c102ff', '40', '60', '5fff']) {
      const u8 = from_hex(h)
      for (const chunks of splits(u8).map(z => z.filter(c => c.length))) {
        let asked = 0
        const source = { [Symbol.iterator]: () => ({
          next: () => asked < chunks.length ? { value: chunks[asked++], done: false } : assert.fail(`${h}: asked for more`) }) }
        expect((await docs(source).next()).value, decode_std(u8))
      }
    }
  },
  'also from a source that then hangs, for each kind of container': slow(async () => {
    for (const h of ['01', '420102', '8101', '80', 'a10102', 'a0', 'c101', '9f01ff', '9fff', 'bf0102ff', 'bfff', '5f4101ff', '5fff',
      '7f6161ff', '82019f01ff', '9f8101ff', 'c15fff', 'a1019f80ff']) {
      const u8 = from_hex(h), it = docs(hanging(by_byte(u8)))
      expect(await next_of(it), decode_std(u8))
      assert.equal(await next_of(it), HANG)
    }
  }),
  'documents in one chunk are yielded before asking for the next': slow(async () => {
    const it = docs(hanging([from_hex('018102039f')]))
    for (const want of [1, [2], 3, HANG]) expect(await next_of(it), want)
  }),
  async 'malformed input is an error at once'() {
    for (const h of ['ff', '81ff', '9f1c', '9f81ff', '9f8201ff', '5f01', '7f41', 'bf01ff', '1f', 'df'])
      assert.ok(await next_of(docs(hanging(by_byte(from_hex(h))))) instanceof SyntaxError, h)
  },
}


//////////////////////////////////////////////////////
// Sources

/**
 * A bug of Firefox, seen in 162: when an error ends `for await`, and `return()` of the source then
 * rejects, that replaces the error. By the spec it doesn't. One that `return()` throws itself is fine.
 */
async function rejected_return_wins() {
  const source = { [Symbol.asyncIterator]: () => ({
    next: async () => ({ done: false }), return: async () => { throw 'return' } }) }
  try { for await (const _ of source) throw 'body' }
  catch (err) { return 'return' === err }
}

export const sources = {
  async 'sync iterables, async generators and async iterables'() {
    const chunks = [U8(0x82, 1), U8(2)]
    for (const source of [chunks, new Set(chunks), chunks.values(), hanging(chunks), noting(chunks)])
      expect((await docs(source).next()).value, [1, 2])
  },
  async 'a ReadableStream, as the body of a Response'() {
    const { got } = await outcome(docs(new Response(from_hex('01820203')).body))
    expect(got, [1, [2, 3]])
  },
  async 'views into larger buffers, and subclasses'() {
    class Sub extends Uint8Array {}
    const u8 = from_hex('ff8201420102ff')
    for (const chunk of [u8.subarray(1, -1), Sub.from(u8).subarray(1, -1)]) {
      const { value } = await docs([chunk]).next()
      expect(value, [1, U8(1, 2)])
      assert.equal(value[1].constructor, Uint8Array)
    }
  },
  async 'byte strings are not of the chunks, and stay as they are while more is read'() {
    const h = '4201028243030405065f41074108ff' + '58' + '64' + 'aa'.repeat(100) + '4109'
    const u8 = from_hex(h), want = [...iter_decode_with(r_any_std, u8)]
    for (const chunks of splits(u8)) {
      const own = chunks.map(z => z.slice()), { got } = await outcome(docs(reusing(own)))
      for (const z of own) z.fill(0)
      expect(got, want)
    }
  },
  async 'a break stops the source'() {
    for (const [h, n] of [['010203', 1], ['9f01ff02', 3]]) {
      const source = noting(by_byte(from_hex(h)))
      for await (const _ of docs(source)) break
      assert.equal(source.calls.join(), 'next,'.repeat(n) + 'return')
    }
  },
  async 'an error stops the source'() {
    for (const chunks of [[U8(1, 0xff)], [U8(0x1c)], [5]]) {
      const source = noting(chunks)
      assert.ok((await outcome(docs(source))).err)
      assert.equal(source.calls.join(), 'next,return')
    }
  },
  async 'an error of the source is passed on, without stopping it'() {
    for (const mine of [new Error('mine'), null, undefined]) {
      const source = noting(function * () { yield U8(1, 0x82); throw mine }()), it = docs(source)
      assert.equal((await it.next()).value, 1)
      let got = HANG
      try { await it.next() } catch (err) { got = err }
      assert.ok(got === mine, `got ${String(got)}`)
      assert.equal(source.calls.join(), 'next,next')
    }
  },
  async 'an error is not replaced by one of stopping the source'() {
    const mine = new Error('mine'), other = new Error('other')
    const stop = await rejected_return_wins() ? () => { throw other } : async () => { throw other }
    const r_mine = r_any_std.with({ open: () => { throw mine } })
    for (const [h, is] of [['80', err => err === mine], ['ff', err => err instanceof SyntaxError]]) {
      const source = { [Symbol.asyncIterator]: () => ({
        next: async () => ({ value: from_hex(h), done: false }), return: stop }) }
      const { err } = await outcome(iter_docs(r_mine, source))
      assert.ok(is(err), `${h}: ${err}`)
    }
  },
  async 'chunks of another type throw TypeError'() {
    for (const source of [U8(1), ['a'], [[1]], [null], [U8(1).buffer], null, undefined, 5])
      assert.ok((await outcome(docs(source))).err instanceof TypeError, String(source))
  },
}


//////////////////////////////////////////////////////
// A limit on each document, as a recipe

// docs/decoding.md has the same
async function * iter_docs_max(r_any, source, max) {
  let n = 0 // bytes received since the last document
  async function * counted() {
    for await (let u8 of source) {
      n += u8.length
      yield u8
      if (n > max) throw new RangeError() // and still not complete
    }
  }
  for await (let doc of iter_docs(r_any, counted())) { n = 0; yield doc }
}

/** `u8` in chunks of 1 to `size` bytes. */
const randomly = (u8, size) => {
  const chunks = []
  for (let i = 0; i < u8.length;) chunks.push(u8.subarray(i, i += 1 + Math.floor(Math.random()*size)))
  return chunks
}
/** `head`, then `byte` without end, in chunks of `size`; notes the bytes given, and the end. */
function endless(head, byte, size, noted) {
  return function * () {
    try {
      for (let u8 = Uint8Array.from({ length: size }, (_, i) => head[i] ?? byte);; u8 = new Uint8Array(size).fill(byte)) {
        noted.given += size
        yield u8
      }
    } finally { noted.stopped++ }
  }()
}

export const recipe_for_a_limit = {
  'never refuses documents of exactly max': slow(async () => {
    for (const h of ['8101', '9f819f8101ffff', '58' + '3c' + 'aa'.repeat(60), '9f' + '01'.repeat(40) + 'ff', 'bf8101c102ff']) {
      const u8 = from_hex(h.repeat(20)), want = [...iter_decode_with(r_any_std, u8)]
      for (let k = 0; k < 50; k++) {
        const chunks = randomly(u8, 1 + k * 3)
        expect(await outcome(iter_docs_max(r_any_std, chunks, h.length/2)), { got: want, err: undefined })
      }
    }
  }),
  async 'stops an array, and a string, that never ends'() {
    for (const [head, byte] of [[[0x9f], 1], [[0x81], 0x81], [[0x5b, 0, 0x1f, 255, 255, 255, 255, 255, 255], 7], [[0x5f], 0x41]])
      for (const size of [10, 64, 1000]) for (const max of [0, 9, 100, 1024]) {
        const noted = { given: 0, stopped: 0 }
        const { got, err } = await outcome(iter_docs_max(r_any_std, endless(head, byte, size, noted), max))
        assert.ok(err instanceof RangeError, String(err))
        assert.equal(got.length, 0)
        assert.equal(noted.stopped, 1)
        assert.ok(noted.given > max && noted.given <= max + size, `given ${noted.given} for ${max}, in chunks of ${size}`)
      }
  },
  async 'goes over max by less than two chunks'() {
    const size = 10, max = 25 // the document starts at the second byte of a chunk
    const of_length = n => [1, 0x58, n - 2, ...new Uint8Array(n - 2)]
    const cut = n => { const u8 = U8(...of_length(n)); return Array.from({ length: Math.ceil(u8.length/size) }, (_, i) => u8.subarray(i*size, (i + 1)*size)) }
    const most = size - 1 + 3*size // the rest of the first chunk, and 3 until over 25
    assert.ok(most < max + 2*size)
    assert.equal((await outcome(iter_docs_max(r_any_std, cut(most), max))).got.length, 2)
    const { got, err } = await outcome(iter_docs_max(r_any_std, cut(most + 1), max))
    expect(got, [1])
    assert.ok(err instanceof RangeError)
  },
  async 'a break stops the source'() {
    const source = noting([U8(1, 2), U8(3)])
    for await (const _ of iter_docs_max(r_any_std, source, 9)) break
    assert.equal(source.calls.join(), 'next,return')
  },
}


//////////////////////////////////////////////////////
// Size

export const large = {
  'deep nesting': slow(async () => {
    const n = 2e4
    for (const [open, close] of [[0x81], [0xc1], [0x9f, 0xff]]) {
      const u8 = new Uint8Array(close ? 2*n + 1 : n + 1).fill(open, 0, n)
      if (close) u8.fill(close, n + 1)
      for (const size of [1, 1000]) {
        const chunks = []
        for (let i = 0; i < u8.length; i += size) chunks.push(u8.subarray(i, i + size))
        let { value: v } = await docs(chunks).next(), depth = 0
        for (; Array.isArray(v) || v instanceof Tag; depth++) v = v instanceof Tag ? v.body : v.at(-1)
        assert.equal(`${depth} ${v}`, `${n} 0`)
      }
    }
  }),
  // copying what is held for each chunk would take longer than the 5 s that bun allows
  'long strings in tiny chunks': slow(async () => {
    const n = 4e5, chunk = U8(0x61)
    function * source() { yield U8(0x5a, 0, 6, 26, 128); for (let i = 0; i < n; i++) yield chunk }
    const { value } = await docs(source()).next()
    assert.equal(value.length, n)
    assert.ok(value.every(b => 0x61 === b))
  }),
  async 'a declared length allocates nothing'() {
    for (const h of ['5bffffffffffffffff01', '5b001fffffffffffff01', '9bffffffffffffffff01', 'bb001fffffffffffff01'])
      for (const chunks of [[from_hex(h)], by_byte(from_hex(h))])
        assert.ok((await outcome(docs(chunks))).err instanceof SyntaxError, h)
  },
}
