# Documentation

`cbor-atoms` has two ways to work with CBOR. Use either one, or mix them, for writing and for reading:

| | any value | data of a known shape |
|---|---|---|
| **write** | [Encoding](./encoding.md): `encode`, much like `JSON.stringify` | [Atoms](./atoms.md): compose an encoder from the pieces you need |
| **read** | [Decoding](./decoding.md): `decode`, much like `JSON.parse` | [Reading atoms](./reading_atoms.md): read item by item, and check as you go |
| **bundle** | larger, as it has to be ready for anything | only the atoms you import |

Start with `encode` and `decode`. Change to atoms where the size of your bundle matters, or where you want
to refuse input of any other shape. Both write standard CBOR, so each can read what the other wrote.

```js
import { encode, decode } from 'cbor-atoms'
import { encode_with, w_array, w_int } from 'cbor-atoms/encoder_core.js'

encode([1, 2, 3])                                       // 83 01 02 03
encode_with((c, v) => w_array(c, v, w_int), [1, 2, 3])  // 83 01 02 03
decode(encode([1, 2, 3]))                               // [1, 2, 3]
```

## Guides

- [Encoding](./encoding.md): what each value becomes, maps, tags, streams, and your own types
- [Decoding](./decoding.md): what you get back, duplicate keys, several documents, streams, and limits for
  input you don't trust
- [Atoms](./atoms.md): write numbers, text, bytes, arrays and maps at a cursor
- [Reading atoms](./reading_atoms.md): the reverse, and how to skip or scan what you don't know
- [Tags](./tags.md): dates, bignums, sets, maps, URLs, UUIDs, base64, typed arrays and embedded CBOR
- [COSE](./cose.md): messages that are signed, have a MAC, or are encrypted; tokens (CWT); and keys
- [Diagnostics](./diagnostics.md): print CBOR for people to read
- [Elements](./elements.md): web components that show CBOR in a page
- [Module size](./compressed.md): bytes of each module, compressed and not

## Find your way

| to | see |
|---|---|
| encode your own classes | [Your own types](./encoding.md#your-own-types) |
| send or receive a stream | [writing](./encoding.md#streams), [reading](./decoding.md#streams) |
| read several documents, one after the other | [Several documents](./decoding.md#several-documents) |
| know when you get an object, and when a `Map` | [Objects and maps](./decoding.md#objects-and-maps) |
| keep a tag, or give it a meaning | [Tags](./decoding.md#tags) in decoding |
| limit what input can cost you | [Limits](./decoding.md#limits), and [for reading atoms](./reading_atoms.md#errors-and-limits) |
| know when byte strings share memory with the input | [Views of the input](./reading_atoms.md#views-of-the-input) |
| find out why some bytes don't decode | [Broken input](./diagnostics.md#broken-input) |
| sign or check a token | [Tokens](./cose.md#tokens) |

To install it, and for the runtimes it supports and a list of its modules, see the [main README](../README.md).
