// Its reader, from the reverse of those atoms. Anything but a point throws
import { decode_with, rh_map, r_int, r_text } from 'cbor-atoms/decoder_core.js'

const r_key = (c, key) => {
  if (key !== r_text(c)) throw new TypeError(`expected ${key}`)
}

const r_point = c => {
  rh_map(c, 2) // exactly 2 pairs
  r_key(c, 'x'); let x = r_int(c)
  r_key(c, 'y'); let y = r_int(c)
  return { x, y }
}

export const point = decode_with(r_point, Uint8Array.fromHex('a2617803617923'))
