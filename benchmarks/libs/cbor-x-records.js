import { Encoder } from 'cbor-x'

// Records are on by default for an Encoder. Without `structures`, which would leave the names
// of the fields out of the bytes, for both sides to know
const codec = new Encoder()
export const own = true
export const encode = v => codec.encode(v)
export const decode = u8 => codec.decode(u8)
