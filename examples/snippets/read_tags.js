// Data of any shape, but only the tags you choose. Any other stays a `Tag`
import { as_obj_or_map_lean, decode_with, r_any_std } from 'cbor-atoms/decoder_core.js'
import { by_tag, rtag_dt_epoch, rtag_uuid } from 'cbor-atoms/tags.js'

const r_mine = r_any_std.with({
  map: as_obj_or_map_lean, // objects for maps with text keys, as `decode` gives
  tag: by_tag([
    [1, rtag_dt_epoch],
    [37, rtag_uuid],
  ]),
})

export const booking = decode_with(r_mine, Uint8Array.fromHex(
  'a3' +
  '626964' + 'd82550f81d4fae7dec11d0a76500a0c91e6bf6' +
  '626174' + 'c11a6b3805c0' +
  '657365617473' + 'd90102820b0c'))
