// The smaller `encode`: any plain data, but no tags for dates, sets or URLs
import { encode } from 'cbor-atoms/encoder_core.js'

export const bytes = encode({
  name: 'Ada',
  scores: [1, 2.5, 2n ** 60n],
  raw: Uint8Array.of(1, 2, 3),
})
