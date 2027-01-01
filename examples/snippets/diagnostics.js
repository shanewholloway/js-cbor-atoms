// CBOR as text, for people to read
import { diag, diag_tags } from 'cbor-atoms/decode_diag.js'

const bytes = Uint8Array.fromHex('a2646e616d6563416461' + '64626f726e' + 'c100')

export const text = diag(bytes, { tags: diag_tags, width: 40 })
