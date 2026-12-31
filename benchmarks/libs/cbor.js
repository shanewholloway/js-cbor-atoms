import cbor from 'cbor'

export const encode = v => cbor.encode(v)
export const decode = u8 => cbor.decode(u8)
