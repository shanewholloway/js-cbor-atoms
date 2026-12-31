import { CborEncoder } from '@jsonjoy.com/json-pack/lib/cbor/CborEncoder.js'
import { CborDecoder } from '@jsonjoy.com/json-pack/lib/cbor/CborDecoder.js'

const encoder = new CborEncoder(), decoder = new CborDecoder()
export const encode = v => encoder.encode(v)
export const decode = u8 => decoder.decode(u8)
