// decode(encode(v)), against the `decoded` oracle for what JavaScript types
// become: objects are Maps, Sets are arrays, small BigInts are numbers...
import * as fc from 'fast-check'
import { expect, equal, hex } from '../assert.js'
import { encode, tag_self_describe, tag_cbor, flat_bytes, ind_bytes, ind_text } from '../../src/encoder.js'
import { decode, decode_with, r_any_obj, r_one, res_basic, as_map, r_ind_bytes, r_ind_text } from '../../src/decoder.js'
import { prop, decoded, js_value, wire, text } from './arbitraries.js'

// strings of indefinite length as arrays of chunks
const r_chunks = c => r_one(c, { ...res_basic, map: as_map })

export const values = {
  'any JavaScript value': prop(js_value, v => expect(decode(encode(v)), decoded(v))),
  'JSON values, with r_any_obj': prop(fc.jsonValue(), v =>
    expect(decode_with(r_any_obj, encode(v)), decoded(v, Object.fromEntries))),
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
  'a decoded value encodes and decodes to the same value': prop(wire, ({ bytes }) => {
    const v = decode_with(r_chunks, Uint8Array.from(bytes))
    expect(decode(encode(v)), decoded(v))
  }),
  'encoding is stable after one pass': prop(js_value, v => {
    const once = encode(decode(encode(v)))
    equal(hex(encode(decode(once))), hex(once))
  }),
}
