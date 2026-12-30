// decode(encode(v)), against the `decoded` oracle for what JavaScript types
// become: objects are Maps, Sets are arrays, small BigInts are numbers...
import * as fc from 'fast-check'
import { expect, equal, hex } from '../assert.js'
import { encode, tag_self_describe, tag_cbor, flat_bytes, ind_bytes, ind_text } from '../../src/encoder.js'
import { decode as decode_tags, decode_with, r_any_std, r_any_basic, as_obj, as_map, r_ind_bytes, r_ind_text, Tag } from '../../src/decoder.js'
import { prop, decoded, js_value, wire, text } from './arbitraries.js'

// strings of indefinite length as arrays of chunks
// with tags as they are
const decode = u8 => decode_with(r_any_std, u8), r_obj = r_any_std.with({ map: as_obj })
const r_chunks = r_any_basic.with({ map: as_map })

/** Lists of what `encode` writes with a tag, and byte strings. */
const tagged = fc.array(fc.oneof(
  fc.date({ min: new Date(-62167219200000), max: new Date(253402300799999), noInvalidDate: true }), fc.bigInt({ min: 2n ** 65n }), fc.bigInt({ max: -(2n ** 65n) }),
  fc.float32Array(), fc.int16Array(), fc.bigInt64Array(), fc.uint8Array()))

export const values = {
  'any JavaScript value': prop(js_value, v => expect(decode(encode(v)), decoded(v))),
  'dates, big integers and typed arrays come back by tval': prop(tagged, z =>
    expect(decode_tags(encode(z)).map(v => v instanceof Tag ? v.tval : v), z)),
  'JSON values, with maps as objects': prop(fc.jsonValue(), v =>
    expect(decode_with(r_obj, encode(v)), decoded(v, Object.fromEntries))),
  'tag_self_describe and tag_cbor keep the item': prop(js_value, v => {
    expect(decode(flat_bytes(tag_self_describe(encode.enc(v)))), ['tag', 55799, decoded(v)])
    const [, n, item] = decode(flat_bytes(tag_cbor(encode(v))))
    equal(n, 24)
    expect(decode(item), decoded(v))
  }),
  'ind_bytes: bytes in any chunks': prop(fc.array(fc.uint8Array(), { maxLength: 8 }), chunks => {
    const u8 = flat_bytes(...ind_bytes(chunks))
    expect(decode_with(r_chunks, u8), chunks)
    expect(decode_with(c => [...r_ind_bytes(c)], u8), chunks)
  }),
  'ind_text: text in any chunks': prop(fc.array(text, { maxLength: 8 }), chunks => {
    const u8 = flat_bytes(...ind_text(chunks))
    expect(decode_with(r_chunks, u8), chunks)
    expect(decode_with(c => [...r_ind_text(c)], u8), chunks)
  }),
}

export const reencoding = {
  'tags are written again as they were': prop(tagged, z => {
    const u8 = encode(z)
    equal(hex(encode(decode_tags(u8))), hex(u8))
  }),
  'a decoded value encodes and decodes to the same value': prop(wire, ({ bytes }) => {
    const v = decode_with(r_chunks, Uint8Array.from(bytes))
    expect(decode(encode(v)), decoded(v))
  }),
  'encoding is stable after one pass': prop(js_value, v => {
    const once = encode(decode(encode(v)))
    equal(hex(encode(decode(once))), hex(once))
  }),
}
