# COSE

COSE ([RFC 9052][]) wraps bytes in a CBOR message that shows who made them. There are modules
for the two simplest kinds:

| | `cbor-atoms/cose/tag_18_COSE_Sign1.js` | `cbor-atoms/cose/tag_17_COSE_Mac0.js` |
|---|---|---|
| message | COSE_Sign1, one signature | COSE_Mac0, one MAC |
| keys | private to sign, public to verify | one, shared: who can verify can also create |
| create | `cose_sign1(alg, key, payload, options)` | `cose_mac0(alg, key, payload, options)` |
| verify | `cose_verify1(alg, key, u8, options)` | `cose_verify_mac0(alg, key, u8, options)` |
| look, without checking | `rtag_cose_sign1(content)` | `rtag_cose_mac0(content)` |
| write what is already signed | `tag_cose_sign1(parts, fn)` | `tag_cose_mac0(parts, fn)` |

They have no cryptography: you supply it, as an [algorithm](#algorithms). A bundle that only
verifies has no code for signing, nor the reverse.

## Example

```js
import { cose_sign1, cose_verify1 } from 'cbor-atoms/cose/tag_18_COSE_Sign1.js'

const { subtle } = globalThis.crypto
const Ed25519 = {
  id: -19,
  sign: (key, data) => subtle.sign('Ed25519', key, data),
  verify: (key, signature, data) => subtle.verify('Ed25519', key, signature, data),
}

let { privateKey, publicKey } = await subtle.generateKey('Ed25519', false, ['sign', 'verify'])
let payload = new TextEncoder().encode('hello')

let u8 = await cose_sign1(Ed25519, privateKey, payload)    // the encoded message
let { verified } = await cose_verify1(Ed25519, publicKey, u8)   // or throws
new TextDecoder().decode(verified)                         // 'hello'
```

[`cose_sign1.js`](../examples/cose_sign1.js) is this as a program, and
[`cose_mac0.js`](../examples/cose_mac0.js) has every HMAC that COSE defines.

## Verified and unverified

Names tell you what you may trust:

- `verified` is content that was checked. Only `cose_verify1` and `cose_verify_mac0` give it,
  and only when the check passed; otherwise they throw.
- `unverified` is content that nobody checked. This is what `rtag_cose_sign1` and
  `rtag_cose_mac0` give.

Verifying gives `{ protected, unprotected, verified }`. The first two are a `Map` of headers, by
label. **The `unprotected` headers are never authenticated**, even when the check passed: anyone
could have changed them on the way. Use them only as hints.

A valid signature tells you that the holder of the key made it, not that they may do what the
content asks, nor that the message is new: an old one can be sent again.

## Algorithms

An algorithm is an object with an `id`, and functions with the arguments of WebCrypto's own, after
the first:

| | |
|---|---|
| `id` | its number, or text, in the [registry of COSE algorithms][registry] |
| `sign(key, data)` | gives the signature or MAC, as an `ArrayBuffer` or `Uint8Array` |
| `verify(key, signature, data)` | gives `true` if it is valid |

Both may be async. Only signing needs `sign`, and only verifying needs `verify`. The library does
not look at `key`.

When you write one:

- Give `true` only when the check passed. Anything else is a failure, also values such as `1`.
- Check that the key is for this algorithm. WebCrypto takes the hash of an HMAC from the key, not
  from the call.
- Compare MACs in constant time, and refuse one that is shorter. `subtle.verify` does both.
  For HMAC 256/64, which is truncated, it can't be used directly; the example shows how.
- Don't change `data`, nor transfer its buffer: `verified` is a view of it.

When you verify, `alg` is the algorithm that you expect for this key. The message has to agree, in
its protected headers, but it never chooses: otherwise the sender could pick a weaker one. Use
each key with one algorithm only.

Ed25519 is -19, from [RFC 9864][]. Older messages may have -8, for EdDSA, which is deprecated as it
does not name the curve. To accept those too, make another algorithm with that `id`.

## Options

To create, `options` may have:

| | |
|---|---|
| `protected` | headers that are signed, as a `Map` or pairs, by label |
| `unprotected` | headers that are sent, but **not signed**: anyone can change them |
| `fn` | encoder for the values of those headers; by default only for bytes, text and integers |
| `kid` | bytes that tell the other side which key to use, as an unprotected header |
| `aad` | bytes that are signed too, but not sent: the other side has to know them |
| `detached` | `true` to leave the payload out of the message, to send it separately |

`alg` is always written for you, as a protected header. Labels are the numbers of the
[registry of COSE headers][headers]:

```js
import { encode } from 'cbor-atoms/encoder.js'

let u8 = await cose_sign1(Ed25519, privateKey, payload, {
  protected: [[3, 'application/cbor'], ['purpose', { test: true }]],   // 3 is the content type
  unprotected: new Map([[4, key_id]]),                                 // the same as kid
  fn: encode.enc,                                                      // for the object
})
let headers = (await cose_verify1(Ed25519, publicKey, u8)).protected   // Map {1 => -19, 3 => ..}
```

Put everything that matters in `protected`. A label may be there only once, in one of the two.

To verify:

| | |
|---|---|
| `aad` | the same bytes as when it was created |
| `unverified` | the content, for a message without it |

```js
let u8 = await cose_sign1(Ed25519, privateKey, file, { detached: true })
let { verified } = await cose_verify1(Ed25519, publicKey, u8, { unverified: file })
```

A detached message without `unverified` throws, and so does any other message with it.

## Looking before verifying

To find the key you may have to look at a message first. Use `rtag_cose_sign1` with
[`by_tag`](./tags.md#data-of-any-shape), then verify the message itself:

```js
import { decode_with, r_any_std } from 'cbor-atoms/decoder_core.js'
import { by_tag } from 'cbor-atoms/tags.js'
import { rtag_cose_sign1, cose_verify1 } from 'cbor-atoms/cose/tag_18_COSE_Sign1.js'

const r_sign1 = r_any_std.with({ tag: by_tag([[18, rtag_cose_sign1]]) })

let { unprotected } = decode_with(r_sign1, u8).decode_tag()
let key = find_key(unprotected.get(4))   // yours; 4 is the label of `kid`
let { verified } = await cose_verify1(Ed25519, key, u8)
```

It gives `{ protected_bytes, unprotected, unverified, signature }`, or `mac` in place of `signature` for a
COSE_Mac0. `protected_bytes` are the headers, still encoded, as they were signed; `unverified` is
null when the content is detached. It works with what `r_any`, `r_any_std` and `r_any_basic` read,
but not `r_any_obj`, as objects can't have integer keys. Only `r_any_basic` keeps duplicate labels,
for which it then throws.

`tag_cose_sign1` is the reverse: it writes such parts as atoms, with `protected_bytes` as they are. It
supports header values that are bytes, text or integers; for others, pass an encoder such as
`encode.enc` as the second argument.

## Errors

Every error means that you have nothing to trust. They differ in why:

| error | when verifying |
|---|---|
| `Error`, with the `name` `'COSE_VerifyError'` | the check failed: the message was changed, or the key, `aad` or detached content is another |
| `SyntaxError` | malformed or truncated CBOR |
| `TypeError` | not this kind of message, or another tag |
| `RangeError` | refused, before the key is used |

What `sign` or `verify` of your algorithm throws is passed on. The other error classes above are
subclasses of `Error`, so test the `name`, not `instanceof Error`.

These are refused with a `RangeError`, even when correctly signed:

- an `alg` that is not the one you expect, or not in the protected headers;
- a `crit` header, which lists headers that must be understood;
- a label that is in both header maps, or twice in one map, or a duplicate key inside a header;
- bytes after the message;
- [content that is detached](#options) when you did not expect it, or the reverse.

## Not supported

- Messages with several signatures or recipients, and encrypted ones: tags 16, 96, 97 and 98.
- Countersignatures. Those in `unprotected` headers are not checked.
- Keys as COSE_Key.
- Checking the types of headers other than `alg`.
- Tags around the message, such as 61 for a CWT. Read those first, and verify what is inside.
- Streaming: a message is in memory as a whole, and so is a copy of its content.

 [RFC 9052]: https://www.rfc-editor.org/info/rfc9052/
 [RFC 9864]: https://www.rfc-editor.org/info/rfc9864/
 [headers]: https://www.iana.org/assignments/cose/cose.xhtml#header-parameters
 [registry]: https://www.iana.org/assignments/cose/cose.xhtml#algorithms
