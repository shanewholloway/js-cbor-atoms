// What check.js, bench.js and profile.js share: the bytes that all libraries decode, and the reader
// of what they write.
import { bind_encoder, encode_with, by_typenames, obj_types, w_untagged } from '../src/encoder.js'
import { decode } from '../src/decoder.js'
import { codec } from './libs/index.js'
import { data } from './data.js'

export const write = bind_encoder({
  __proto__: by_typenames, obj_types: [...obj_types, [Object, w_untagged]],
}, encode_with)

export const read = u8 => decode(u8)

export const as_u8 = v => ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : new Uint8Array(v)

/**
 * The function of a library for a direction and data set, and what to call it with, newly made.
 * `fn` is undefined where the library has none.
 */
export function task(lib, direction, set) {
  let codecs = codec(lib, set), fn = codecs[direction], v = data(set)
  if (fn && 'decode' === direction) {
    v = lib.own ? codecs.encode(v) : write(v)
    if ('string' !== typeof v) v = as_u8(v).slice() // apart from a buffer that the library reuses
    if (lib.input) v = lib.input(v)
  }
  return {fn, v}
}
