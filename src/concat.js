/** @import { CBOR_Part } from './encoder_core.js' */

/**
 * Concatenate bytes and Uint8Arrays, in order, into one new Uint8Array.
 * Internal: used by `u8_flat` (encoder_core.js).
 * @param {readonly CBOR_Part[]} parts
 * @returns {Uint8Array}
 */
export function u8_concat(parts) {
  let len=0, i=0, p
  for (p of parts)
    len += 'number' === typeof p ? 1 : p.length

  let z = new Uint8Array(len)
  for (p of parts) {
    if ('number' === typeof p) {
      z[i++] = p
    } else {
      z.set(p, i)
      i += p.length
    }
  }
  return z
}
