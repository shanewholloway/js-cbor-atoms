// Teach `encode` about classes of your own, at any depth
import { encode as encode_plain, w_array, w_int, w_tag } from 'cbor-atoms/encoder_core.js'

class Point {
  constructor(x, y) { this.x = x; this.y = y }
}

const encode = encode_plain.with([
  // an unassigned number; IANA registers those from 32768 up, first come first served
  [Point, (c, p) => { w_tag(c, 33333); w_array(c, [p.x, p.y], w_int) }],
])

export const bytes = encode({ path: [new Point(0, 0), new Point(3, 4)] })
