import { encode } from 'cbor-atoms/encoder_core.js'
import { decode_with, r_any_std } from 'cbor-atoms/decoder_core.js'

export { encode }
export const decode = u8 => decode_with(r_any_std, u8)
export const keeps_tags = true
