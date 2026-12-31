import cbor from 'cbor-js'

export const encode = v => cbor.encode(v) // an ArrayBuffer
export const input = u8 => u8.slice().buffer // it takes nothing else
export const decode = ab => cbor.decode(ab)
