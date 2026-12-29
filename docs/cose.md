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

A third module, `cbor-atoms/cose/cose_key.js`, converts [keys](#keys) for WebCrypto.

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

## Keys

A COSE_Key is a key as a CBOR map. WebCrypto can't import one, but does import and export JWK, so
`cbor-atoms/cose/cose_key.js` converts between the two:

| | |
|---|---|
| `jwk_from_cose_key(map, options)` | gives `{ jwk, kid, alg }`, from a map that you read |
| `jwks_from_cose_key_set(array, options)` | an array of the same, from a COSE_KeySet |
| `cose_key_from_jwk(jwk, { kid, alg })` | the COSE_Key, as an [atom](./atoms.md) |

This verifies a COSE_Sign1 with a public key that was received as a COSE_Key:

```js
import decode from 'cbor-atoms/decoder.js'
import { jwk_from_cose_key } from 'cbor-atoms/cose/cose_key.js'
import { cose_verify1 } from 'cbor-atoms/cose/tag_18_COSE_Sign1.js'

const { subtle } = globalThis.crypto
const Ed25519 = {
  id: -19,
  verify: (key, signature, data) => subtle.verify('Ed25519', key, signature, data),
}

async function verify_with(cose_key, message) {   // both are bytes
  let { jwk, alg } = jwk_from_cose_key(decode(cose_key))
  if (alg !== undefined && alg !== Ed25519.id) throw new Error('key is for another algorithm')
  let key = await subtle.importKey('jwk', jwk, 'Ed25519', false, ['verify'])
  let { verified } = await cose_verify1(Ed25519, key, message)
  return verified
}
```

It shows that the holder of that key made the message. Whether to trust the key is up to you: get it
over a channel that you trust, never from the message that it verifies.

And this writes the key that the other side needs:

```js
import { flat_bytes } from 'cbor-atoms/encoder_core.js'
import { cose_key_from_jwk } from 'cbor-atoms/cose/cose_key.js'

let jwk = await subtle.exportKey('jwk', publicKey)
let cose_key = flat_bytes(cose_key_from_jwk(jwk, { kid, alg: Ed25519.id }))
```

`jwk_from_cose_key` takes what `decode`, `r_any_std` and `r_any_basic` read, but not `r_any_obj`, as
objects can't have integer keys. Only `r_any_basic` keeps duplicate labels, for which it then
throws.

### Secret keys

Private and symmetric keys throw, in every direction, unless you ask for them with `secret: true`:

```js
let { jwk } = jwk_from_cose_key(map, { secret: true })
let atom = cose_key_from_jwk(jwk, { kid, alg, secret: true })
```

So a private key can't go out where you meant to send a public one. It is an error, and not a public
key with the rest dropped, as it means that something is wrong. With the option, what you get is as
secret as the key. Errors never have any part of a key in them.

### `kid` and `alg`

These are beside the JWK and not in it, as they are not the same there: the `kid` of a COSE_Key is
bytes, and that of a JWK is text; and algorithms have other names. Both are undefined when the key
has none.

- `kid` helps to find the key for a message. It is not unique, and proves nothing.
- `alg` never chooses the algorithm: you do. But it does restrict the key: when there is one, it
  must be the algorithm that you use, as in the example. The library can't check that for you.

`cose_key_from_jwk` writes only the `kid` and `alg` that you give it, and ignores a `kid` in the
JWK. If the JWK has an `alg`, it throws unless you give yours, as that restriction would be lost.
Some runtimes export an `alg` where others don't, so always give it, or remove it from the JWK.

### Restrictions

`key_ops`, the operations that a key is for, are converted both ways, and WebCrypto enforces them on
import. Other restrictions have no equal on the other side, so they throw rather than get lost:

- in a JWK, `use`, and `ext` when it is not `true`. If the key may go without, remove them first,
  and give `key_ops` in place of `use`;
- `key_ops` that are not known, or not for that type of key: those for MACs are only for symmetric
  keys;
- in a COSE_Key, a Base IV.

Other labels and members that the library does not know are ignored.

### Key sets

As the RFC asks, `jwks_from_cose_key_set` skips keys that are malformed, or not supported, so the
result may be shorter than the set, or empty. A key that holds a secret is not skipped: without
`secret: true`, the whole set throws. This can't be known of a key whose type is missing or not
supported, so such a key is skipped whatever it holds.

### What is checked

Supported are OKP keys (Ed25519, Ed448, X25519 and X448), EC2 keys (P-256, P-384 and P-521), RSA and
symmetric keys. Your runtime may support fewer.

Fields must be there, be of the right type, and have exactly the length for their curve; RSA
integers may not have leading zeros, and base64url has only one valid form. Not checked is what
takes cryptography: that a point is on its curve, or that a private key belongs to its public key.
Nor is the size of an RSA or symmetric key: refuse RSA below 2048 bits yourself, and very large keys
if you don't trust the sender.

Not supported:

- compressed EC2 points, with a boolean as `y`;
- private keys without their public part, which COSE allows but JWK does not;
- RSA with more than two primes, and RSA private keys as a JWK with only `d`;
- other curves, such as secp256k1, and other key types, such as AKP for ML-DSA.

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

For keys, a `TypeError` is for anything but a key, or a field of the wrong type; and a `RangeError`
for a key that is [not valid or not supported](#what-is-checked), or [holds a secret](#secret-keys).

These messages are refused with a `RangeError`, even when correctly signed:

- an `alg` that is not the one you expect, or not in the protected headers;
- a `crit` header, which lists headers that must be understood;
- a label that is in both header maps, or twice in one map, or a duplicate key inside a header;
- bytes after the message;
- [content that is detached](#options) when you did not expect it, or the reverse.

## Not supported

- Messages with several signatures or recipients, and encrypted ones: tags 16, 96, 97 and 98.
- Countersignatures. Those in `unprotected` headers are not checked.
- Some [keys](#what-is-checked).
- Checking the types of headers other than `alg`.
- Tags around the message, such as 61 for a CWT. Read those first, and verify what is inside.
- Streaming: a message is in memory as a whole, and so is a copy of its content.

 [RFC 9052]: https://www.rfc-editor.org/info/rfc9052/
 [RFC 9864]: https://www.rfc-editor.org/info/rfc9864/
 [headers]: https://www.iana.org/assignments/cose/cose.xhtml#header-parameters
 [registry]: https://www.iana.org/assignments/cose/cose.xhtml#algorithms
