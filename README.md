# CBOR Atoms

This library is meant to provide a zero-dependency, small, tree-shakeable
library of atomic CBOR primitives. This allows for minimal footprint when
creating CBOR encoders and decoders for specific data structures.

```sh
npm install cbor-atoms
```

## Encode and decode

Start with `encode` and `decode`, much like `JSON.stringify` and `JSON.parse`:

```js
import { encode, decode } from 'cbor-atoms'

let u8 = encode({a: [1, true]})   // d9 01 13 a1 61 61 82 01 f5
decode(u8).tval                   // {a: [1, true]}
```

Plain objects, dates, URLs, typed arrays and large BigInts are written with a
[tag](./docs/tags.md), and come back as a `Tag`, with the value as its `tval`, also
inside other values. Maps without a tag decode to `Map`.
[Decoding](./docs/decoding.md#objects-as-they-were) shows how to get plain values instead.

## Atoms

When you know the shape of your data, compose just the pieces it needs. Each atom
encodes one thing, `flat_bytes` joins them into bytes, and a bundler drops the rest:

```js
import { flat_bytes, map, int, text } from 'cbor-atoms/encoder_core.js'

flat_bytes(map([[1, 'a'], [2, 'b']], int, text))   // a2 01 61 61 02 61 62
```

## Modules

| import | for |
|---|---|
| `cbor-atoms` | `encode` and `decode`, and the modules below, except COSE, as `encoder`, `decoder`, `decoder_streams`, `tags` and `diag` |
| `cbor-atoms/encoder.js` | `encode` for any value, with dates, URLs, typed arrays and large BigInts |
| `cbor-atoms/encoder_core.js` | atoms, and a smaller `encode` without specific tags, but that of plain objects |
| `cbor-atoms/decoder.js` | `decode` and `iter_decode` for any document, with tags for dates, URLs, typed arrays, large BigInts, sets, maps and objects that convert to those; and all of `decoder_core.js` and `tags.js` |
| `cbor-atoms/decoder_core.js` | atoms for reading data of a known shape, parts of any shape, and whole documents with a reader you choose |
| `cbor-atoms/decoder_streams.js` | `iter_docs` decodes the documents in a [stream](./docs/decoding.md#streams) of bytes; `iter_atoms` regroups it into whole atoms |
| `cbor-atoms/tags.js` | the encoder and the decoder of each [common tag](./docs/tags.md): dates, bignums, embedded CBOR, URLs, UUIDs, base64, sets, maps, maps with text keys, typed arrays |
| `cbor-atoms/cose/tag_18_COSE_Sign1.js` | create and verify [signed messages](./docs/cose.md), with cryptography that you supply |
| `cbor-atoms/cose/tag_17_COSE_Mac0.js` | the same, for messages with a MAC |
| `cbor-atoms/cose/cose_key.js` | convert [COSE keys](./docs/cose.md#keys) to and from JWK, for WebCrypto |
| `cbor-atoms/cose/tag_16_COSE_Encrypt0.js` | encrypt and decrypt [messages](./docs/cose.md#encryption), with encryption that you supply |
| `cbor-atoms/cose/tag_61_CWT.js` | write and check the claims of [CBOR Web Tokens](./docs/cose.md#tokens) |
| `cbor-atoms/decode_diag.js` | `diag`: CBOR as readable [diagnostic notation](./docs/diagnostics.md), with optional colors |

Bundlers keep only what you use, also from `cbor-atoms`: `encoder.int` costs the same as `int` from
its own module.

Sizes are listed in [Module Size](./docs/compressed.md). TypeScript declarations
are included.

## Runtime support

| runtime | version |
|---|---|
| Node.js | 26 |
| Deno | 2.9 |
| Bun | 1.5 |
| Chrome, Edge and other Chromium browsers | 140 |
| Firefox | 133 |
| Safari, on macOS and iOS | 18.2 |

Or later. Node.js, Deno and Bun are tested at these versions. Browser versions are
the first with every built-in the library uses; the newest are
`fromHex` and `toHex` of `Uint8Array`, for BigInts beyond 64 bits, UUIDs and tag 23, its `fromBase64` and `toBase64`, for
COSE keys and the tags of base64, and `getFloat16` and `setFloat16` of `DataView`, for 16-bit floats.

Only dates without a time, tags 100 and 1004, need more: `Temporal`, which Chrome has from 144, Firefox
from 139 and Safari from 27.3.

## Documentation

- [Atoms](./docs/atoms.md): compose an encoder for your own data structure
- [Encoding](./docs/encoding.md): `encode` any value, use tags, support your own types
- [Decoding](./docs/decoding.md): decode documents, sequences and streams
- [Reading atoms](./docs/reading_atoms.md): read your own data structure, item by item,
  or choose what decoding builds
- [Tags](./docs/tags.md): write and read dates, bignums, URLs, UUIDs, base64, sets, maps, maps with text keys, typed arrays and embedded CBOR
- [COSE](./docs/cose.md): signed messages, messages with a MAC, encrypted messages, tokens, and keys
- [Diagnostics](./docs/diagnostics.md): print CBOR for people to read, in a terminal or browser

For complete programs, see the COSE examples, which use WebCrypto:
[`cose_sign1.js`](./examples/cose_sign1.js) for signatures,
[`cose_mac0.js`](./examples/cose_mac0.js) for MACs,
[`cose_encrypt0.js`](./examples/cose_encrypt0.js) for encryption and
[`cwt.js`](./examples/cwt.js) for tokens.
[`generic_object.js`](./examples/generic_object.js) writes and reads your own classes, with tag 27.
To inspect CBOR in a browser,
serve the repository over HTTP and open [`cbor_scan.html`](./examples/cbor_scan.html).

## Testing

Encodings are validated against the [RFC 8949][] [Appendix A][] test vectors, and COSE
messages against the [examples][COSE examples] of the COSE working group. The
suite is portable across Node, Deno, Bun and browsers; see
[test/README.md](./test/README.md).

```sh
mise install && mise run test:all
```

## License and Attribution

[BSD-2 License](./LICENSE)

Test vectors are downloaded from [cbor/test-vectors][Appendix A], maintained by
the CBOR community (Carsten Bormann et al.), and derive from Appendix A of
[RFC 8949][], *Concise Binary Object Representation (CBOR)*, by C. Bormann and
P. Hoffman. They are fetched on demand by `scripts/fetch-test-vectors.mjs` and
are not redistributed with this library.

Examples of COSE messages are downloaded the same way, from
[cose-wg/Examples][COSE examples], by the COSE working group of the IETF, who
dedicated them to the public domain ([Unlicense](https://unlicense.org)).

 [RFC 8949]: https://www.rfc-editor.org/info/rfc8949/
 [Appendix A]: https://github.com/cbor/test-vectors/
 [COSE examples]: https://github.com/cose-wg/Examples
