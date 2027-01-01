// Tags say what the content stands for. Each has an atom of its own
import { encode_with, wh_map, w_int, w_text } from 'cbor-atoms/encoder_core.js'
import { tag_dt_epoch, tag_set, tag_uuid } from 'cbor-atoms/tags.js'

const w_booking = (c, { id, at, seats }) => {
  wh_map(c, 3)
  w_text(c, 'id'); tag_uuid(c, id)
  w_text(c, 'at'); tag_dt_epoch(c, at)
  w_text(c, 'seats'); tag_set(c, seats, w_int)
}

export const bytes = encode_with(w_booking, {
  id: 'f81d4fae-7dec-11d0-a765-00a0c91e6bf6',
  at: new Date('2027-01-01T20:00:00Z'),
  seats: new Set([11, 12]),
})
