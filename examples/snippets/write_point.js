// An encoder for one shape of data, from atoms: each writes one thing at the cursor `c`
import { encode_with, wh_map, w_int, w_text } from 'cbor-atoms/encoder_core.js'

const w_point = (c, { x, y }) => {
  wh_map(c, 2) // a map of 2 pairs, which follow
  w_text(c, 'x'); w_int(c, x)
  w_text(c, 'y'); w_int(c, y)
}

export const bytes = encode_with(w_point, { x: 3, y: -4 })
