// Items one by one, as chunks of bytes, and back as each arrives
import { encode } from 'cbor-atoms/encoder_core.js'
import { aiter_encode_items } from 'cbor-atoms/encoder_streams.js'
import { r_any_std } from 'cbor-atoms/decoder_core.js'
import { iter_docs } from 'cbor-atoms/decoder_streams.js'

async function * readings() {
  for (let id = 1; id <= 3; id++)
    yield [id, 20 + id / 2]
}

// An async iterable of Uint8Array, as the body of a response is too
const chunks = aiter_encode_items(encode.enc, readings())

export const docs = []
for await (let doc of iter_docs(r_any_std, chunks))
  docs.push(doc)
