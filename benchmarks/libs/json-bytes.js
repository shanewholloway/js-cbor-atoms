const utf8enc = new TextEncoder(), utf8dec = new TextDecoder()
export const own = true
export const encode = v => utf8enc.encode(JSON.stringify(v))
export const decode = u8 => JSON.parse(utf8dec.decode(u8))
