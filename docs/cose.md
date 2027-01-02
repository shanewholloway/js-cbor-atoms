# COSE

COSE ([RFC 9052][]) wraps bytes in a CBOR message that shows who made them, or that only some can
read. There are modules for the simplest kinds. Two of them don't hide the content:

| | `cbor-atoms/cose/tag_18_COSE_Sign1.js` | `cbor-atoms/cose/tag_17_COSE_Mac0.js` |
|---|---|---|
| message | COSE_Sign1, one signature | COSE_Mac0, one MAC |
| keys | private to sign, public to verify | one, shared: who can verify can also create |
| create | `cose_sign1(alg, key, payload, options)` | `cose_mac0(alg, key, payload, options)` |
| verify | `cose_verify1(alg, key, u8, options)` | `cose_verify_mac0(alg, key, u8, options)` |
| look, without checking | `rtag_cose_sign1(content)` | `rtag_cose_mac0(content)` |
| write what is already signed | `tag_cose_sign1(parts, fn)` | `tag_cose_mac0(parts, fn)` |

The third, `cbor-atoms/cose/tag_16_COSE_Encrypt0.js`, is for [encrypted messages](#encryption). Two
more modules go with them: `cbor-atoms/cose/tag_61_CWT.js` is for the claims of [tokens](#tokens), and
`cbor-atoms/cose/cose_key.js` converts [keys](#keys) for WebCrypto.

Signing, MACs and encryption are always supplied by you, as an [algorithm](#algorithms). The library
only makes random bytes, for the [IVs](#ivs) of encrypted messages. A bundle that only verifies has
no code for signing, nor the reverse; the same goes for decrypting and encrypting.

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
[`cose_encrypt0.js`](../examples/cose_encrypt0.js) encrypts, with AES-GCM.

## Verified and unverified

Names tell you what you may trust:

- `verified` is content that was checked. Only `cose_verify1`, `cose_verify_mac0` and
  `cose_decrypt0` give it, and only when the check passed; otherwise they throw.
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
import { encode } from 'cbor-atoms/encoder_core.js'

let key_id = new TextEncoder().encode('key-1')
let u8 = await cose_sign1(Ed25519, privateKey, payload, {
  protected: [[3, 'application/cbor'], ['use', new Map([['test', true]])]], // 3 is the content type
  unprotected: new Map([[4, key_id]]),                                      // the same as kid
  fn: encode.enc,                                                           // for the Map
})
let headers = (await cose_verify1(Ed25519, publicKey, u8)).protected   // Map {1 => -19, 3 => ..}
```

Use `encode` of `encoder_core.js`, as here: it writes maps, plain objects and sets without a tag, as the
other side expects them. That of `encoder.js`, also the one of the package root, writes a `Set` in
[tag 258](./tags.md#sets). If you need its other tags, give an array instead. And don't use an encoder with
`[Map, tag_map]` or `[Object, tag_text_map]`, which add [a tag to each](./encoding.md#objects-and-maps).

Put everything that matters in `protected`. A label may be there only once, in one of the two.

Headers can't be given as a plain object, not even as `{}`: that throws `TypeError`, as all of its labels would be
text, and `{4: key_id}` not a `kid`.

To verify:

| | |
|---|---|
| `aad` | the same bytes as when it was created |
| `unverified` | the content, for a message without it |

```js
let file = new TextEncoder().encode('a large file')

let message = await cose_sign1(Ed25519, privateKey, file, { detached: true })
let { verified } = await cose_verify1(Ed25519, publicKey, message, { unverified: file })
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
const keys = new Map([['key-1', publicKey]])   // yours, by their `kid`

let { unprotected } = decode_with(r_sign1, u8)   // or undefined, for anything but a COSE_Sign1 with its tag
let key = keys.get(new TextDecoder().decode(unprotected.get(4)))   // the label of `kid` is 4
let { verified } = await cose_verify1(Ed25519, key, u8)
```

It gives `{ protected_bytes, unprotected, unverified, signature }`, or `mac` in place of `signature` for a
COSE_Mac0. `protected_bytes` are the headers, still encoded, as they were signed; `unverified` is
null when the content is detached.

`rtag_cose_sign1` works with what `r_any` and `r_any_std` read. It throws `RangeError` for a duplicate label,
also inside a header, and in what a tag there was converted to. It can't notice those that a decoder of
your own dropped, nor text keys from a reader that [keeps chunks](./reading_atoms.md#strings-in-chunks), nor any with a
[`map` option](./decoding.md#objects-and-maps) that drops them, such as `{ map: as_obj }`, which also makes the label 4 the text `'4'`.
It gives the headers as a `Map`, also when [`decode` read them as an object](./decoding.md#objects-and-maps), as it does when all labels
are text, or there are none. Their labels stay text. But a map inside one is as your reader gives it: with `r_any`, it is an object when
all of its keys are text. With `by_tag`, what it throws is the `error` of a [`Tag`](./tags.md#bad-content). For a message in
another tag, such as 61, the parts are the `body` of the `Tag` of that one.

As `r_any` and `decode` convert tags, a byte string that was in tag 64, or a map in tag 259 or 275, is accepted
here, and by `jwk_from_cose_key`. A label that is a bignum, tag 2 or 3, throws `TypeError`, unless your
reader [converts those](./tags.md#bignums), as `r_any` does, and it is of 2^53 or more, or below -2^53. `cose_verify1`
and the others that read the message themselves refuse those.

`tag_cose_sign1` is the reverse: it writes such parts, as an [atom](./atoms.md), with `protected_bytes` as they are. It
supports header values that are bytes, text or integers; for others, pass an encoder such as
`encode.enc` as the last argument: `encode_with(c => tag_cose_sign1(c, parts, encode.enc))`.

## Encryption

A COSE_Encrypt0 message is encrypted with one key, that both sides have. Who can decrypt can also
create messages, so it does not show which of them made one.

| | |
|---|---|
| `cose_encrypt0(alg, key, payload, options)` | gives the encoded message |
| `cose_decrypt0(alg, key, u8, options)` | gives `{ protected, unprotected, verified }`, or throws |
| `rtag_cose_encrypt0(content)` | look, without decrypting: `{ protected_bytes, unprotected, ciphertext }` |
| `tag_cose_encrypt0(parts, fn)` | write what is already encrypted |

```js
import { cose_encrypt0, cose_decrypt0 } from 'cbor-atoms/cose/tag_16_COSE_Encrypt0.js'

const { subtle } = globalThis.crypto
const gcm = ({ iv, aad }) => ({ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 })
const A256GCM = {
  id: 3,
  iv_length: 12,
  encrypt: (key, data, options) => subtle.encrypt(gcm(options), key, data),
  decrypt: (key, data, options) => subtle.decrypt(gcm(options), key, data),
}

let key = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
let u8 = await cose_encrypt0(A256GCM, key, new TextEncoder().encode('hello'))
let { verified } = await cose_decrypt0(A256GCM, key, u8)   // or throws
```

The content is hidden, but not its length, nor any of the headers. "yes" and "no" can be told apart
by their length: pad such content yourself.

### IVs

Each message needs an IV, also called a nonce, which is sent with it. It is not secret, but it must
be new. **Never use the same IV twice with one key.** With AES-GCM, two messages with the same IV
and key are enough ([RFC 5116, section 5.1.1][RFC 5116]) for anyone who sees them:

- to learn the XOR of their contents, from which both can often be worked out;
- to find the internal key that authenticates messages. From then on they can forge messages for
  that key, and `cose_decrypt0` gives them as `verified`.

Nothing can repair this but a new key, and neither side notices it.

The `iv` option says where the IV comes from:

| `iv` | |
|---|---|
| left out, or null | random, from `crypto.getRandomValues`. Use this unless you have a reason not to |
| a function | called for each message with the length in bytes that the algorithm needs; may be async |
| bytes | used as they are, for this one message |

It must be bytes of exactly that length, or it throws before anything is encrypted. Never give bytes
that are constant, or that come from the content, from a clock, or from `Math.random`.

**Random IVs run out.** They are only unlikely to repeat, and less so with every message. For
AES-GCM, with IVs of 96 bits, all senders with the same key together:

- must not encrypt more than 2^32 messages, about 4 billion ([NIST SP 800-38D][], section 8.3, and
  [RFC 9053][], section 4.1.1). The chance of a repeated IV is then about 1 in 2^33;
- should not encrypt more than 2^24.5 messages, about 23 million, as the same section of RFC 9053
  recommends for AES-GCM however the IVs are made.

Then change the key. The library does not count for you.

**Use a counter** when random IVs are not enough: for more messages than that, with an algorithm
whose limit allows it, such as ChaCha20/Poly1305; for an algorithm with a shorter IV, as the AES-CCM
ones with 7 bytes, where random IVs are only good for a few thousand messages; or without a good
source of random bytes. A counter must never go back:

- After a restart, a crash, or a restored backup or virtual machine, it has to go on from where it
  was. So store the next value before you use this one. If you can't be sure of that, make a new key
  each time you start, or use random IVs.
- Two senders with one key, also two tabs or processes, must never give the same IV. Give each its
  own key, or its own number in the first bytes.

```js
// For a key that is made when the program starts, never stored, and used by only this sender
let count = 0n
const next_iv = byte_length => {
  let iv = new Uint8Array(byte_length)   // a new one each time
  new DataView(iv.buffer).setBigUint64(byte_length - 8, count++)   // for an IV of 8 bytes or more
  return iv
}
let u8 = await cose_encrypt0(A256GCM, key, payload, { iv: next_iv })
```

An async function must give a new array each time. If it reuses one, two messages that are made at the
same time can get the same IV.

Don't mix counters and random IVs with one key.

### Algorithms for encryption

**Only use authenticated encryption (AEAD)**: AES-GCM, AES-CCM or ChaCha20/Poly1305, from
[RFC 9053][]. `verified` relies on it, and the library can't tell what your functions do.

**Never use AES-CTR or AES-CBC**, which [RFC 9459][] has for COSE: A128CTR, A192CTR, A256CTR,
A128CBC, A192CBC and A256CBC. They hide content, but check nothing: anyone can change a message, and
you would get the result as `verified`. The library refuses their numbers, -65534 to -65529, but it
can't notice the same algorithm with another `id`.

An algorithm is an object with:

| | |
|---|---|
| `id` | its number, or text, in the [registry of COSE algorithms][registry] |
| `iv_length` | the length of its IV, in bytes: 12 for AES-GCM and ChaCha20/Poly1305, 13 or 7 for AES-CCM |
| `encrypt(key, data, { iv, aad })` | gives the ciphertext, followed by its authentication tag |
| `decrypt(key, data, { iv, aad })` | takes the same, and gives the content; throws when it is not authentic |

Both may be async, and give an `ArrayBuffer` or `Uint8Array`. Only encrypting needs `encrypt`, and
only decrypting needs `decrypt`. When you write one:

- Always authenticate the `aad` that you are given, `additionalData` in WebCrypto. It is never
  empty: it covers the protected headers, so also `alg`, and the `aad` option.
- Never give content that was not authenticated, nor less of the authentication tag than the
  algorithm has.
- Check that the key is for this algorithm. WebCrypto takes the size of an AES key from the key, not
  from the call; the example shows how.

As when verifying, `alg` is the algorithm that you expect for this key, and the message only gets to
agree.

### Options for encryption

To encrypt, `options` may have [`iv`](#ivs), and:

| | |
|---|---|
| `protected` | headers that are authenticated, as a `Map` or pairs, by label. **Not encrypted** |
| `unprotected` | headers that are only sent: anyone can read and change them. Not for the IV |
| `fn` | encoder for the values of those headers, as for [signing](#options) |
| `kid` | bytes that tell the other side which key to use, as an unprotected header. Not secret |
| `aad` | bytes that are authenticated too, but not sent: the other side has to know them |
| `detached` | `true` to leave the ciphertext out of the message, to send it separately |

To decrypt:

| | |
|---|---|
| `aad` | the same bytes as when it was encrypted |
| `ciphertext` | the ciphertext, for a message without it |

With `detached`, the result has both parts:

```js
let { message, ciphertext } = await cose_encrypt0(A256GCM, key, file, { detached: true })
let { verified } = await cose_decrypt0(A256GCM, key, message, { ciphertext })
```

### When decrypting fails

Whatever `decrypt` throws, and when it gives anything but bytes, `cose_decrypt0` throws the same
[`'COSE_VerifyError'`](#errors), with nothing about why: such details can help to break the
encryption. That also hides mistakes in your algorithm, or a key of the wrong kind. While you write
one, catch and log errors inside your `decrypt`; don't show them to the sender.

Many failed messages are a reason to change the key too: at the latest after 2^36 of them for
AES-GCM and ChaCha20/Poly1305 ([RFC 9053][]). AES-CCM allows far fewer.

## Tokens

A CBOR Web Token, or CWT ([RFC 8392][]), is a COSE message whose content is a map of claims: who made
it, for whom, and until when. It is what a JWT ([RFC 7519][]) is, in CBOR.
`cbor-atoms/cose/tag_61_CWT.js` writes and checks the claims; the message itself is for the modules
above, so a token can be signed, have a MAC, or be encrypted:

| | |
|---|---|
| `cwt_payload(claims, fn)` | the claims as bytes, to sign or encrypt |
| `cwt_claims(verified, options)` | the claims, checked, from content that was verified |
| `tag_cwt(token)`, `untag_cwt(u8)` | add the optional [tag 61](#tag-61), and take it off |

```js
import { cwt_payload, cwt_claims } from 'cbor-atoms/cose/tag_61_CWT.js'
import { cose_sign1, cose_verify1 } from 'cbor-atoms/cose/tag_18_COSE_Sign1.js'

const { subtle } = globalThis.crypto
const Ed25519 = {
  id: -19,
  sign: (key, data) => subtle.sign('Ed25519', key, data),
  verify: (key, signature, data) => subtle.verify('Ed25519', key, signature, data),
}
let { privateKey, publicKey } = await subtle.generateKey('Ed25519', false, ['sign', 'verify'])

let payload = cwt_payload({ iss: 'me', sub: 'shane', aud: 'my-app', exp: Date.now()/1000 + 3600 })
let token = await cose_sign1(Ed25519, privateKey, payload)

let { verified } = await cose_verify1(Ed25519, publicKey, token)
let claims = cwt_claims(verified, { iss: 'me', aud: 'my-app' })   // or throws
claims.sub   // 'shane'
```

[`cwt.js`](../examples/cwt.js) is this as a program, with tokens that are refused.

**Only give `cwt_claims` the `verified` content of a message.** It can't tell where bytes are from, and
anyone can write claims that pass. There is no way to read the claims of a token that was not
checked; to find its key, look at its [headers](#looking-before-verifying).

### Claims

| claim | type | |
|---|---|---|
| `iss` | text | who made the token |
| `sub` | text | who or what it is about |
| `aud` | text, or an array of text | who it is for |
| `exp` | number | when it expires |
| `nbf` | number | when it starts to be valid |
| `iat` | number | when it was made |
| `cti` | bytes | its own id |
| `others` | `Map` | every other claim, by its label |

Times are in **seconds** since 1970, not milliseconds, and may have a fraction. Claims that a token does
not have are not in the result, but `others` always is.

In a token these claims have a number, 1 to 7, and only those numbers count: one that has the text
`'exp'` as a label is in `others`, and does not expire by it. To write other claims, give `others` as a
`Map` or an array of pairs, with integers or text as labels; the
[registry of claims][claims registry] has their numbers. Values other than bytes, text and integers
need an encoder as the second argument:

```js
import { encode } from 'cbor-atoms/encoder_core.js'

let exp = Date.now()/1000 + 3600   // in an hour
cwt_payload({ iss: 'me', exp, others: [[9, 'read write'], ['my-app/roles', ['admin']]] }, encode.enc)
```

A claim that is a map may be a `Map` or a plain object. Don't use an encoder that adds
[a tag to each](./encoding.md#objects-and-maps).

`cwt_payload` throws for a name that it does not know, for a wrong type, and for a claim that is there
but undefined.

### What is checked

| option | |
|---|---|
| `iss` | the issuer that the token must be from. Without it, any will do: then look at `claims.iss` |
| `aud` | who you are: the token must be for you, maybe among others |
| `exp: null` | accept tokens without `exp` too |
| `now` | the time, in seconds; by default the current time |
| `leeway` | how far clocks may differ, in seconds; by default 0. Keep it to a few minutes |

- A token is valid from its `nbf` on, and until just before its `exp`: not at that second itself.
- `exp` is required, though the RFC makes it optional, as a token that never expires is good for as long
  as its key is. For one without it, say `exp: null` both when creating and when checking. An `exp`
  that is there is always checked.
- A token with an `aud` is refused unless you give one that is in it. The reverse too: with the option
  `aud`, a token that names no audience is refused.
- `iss` and `aud` options that are there but undefined throw, as a check would be skipped. So leave
  them out instead.

Give `iss` when several issuers have keys that you trust, and take the key from those of that issuer.
Otherwise one could make tokens in the name of another.

These are up to you:

- **Replay.** A token can be used by whoever has it, any number of times until it expires. If each may
  be used only once, give it a `cti`, and remember those that you have seen until their `exp`.
- **Revocation.** A token stays valid until its `exp`, whatever happens. Keep that short, or keep a
  list of what was revoked.
- What `sub` and `others` allow, and how old a token may be by its `iat`, which is not compared with
  the time.

### Why a token is refused

Test the `name` of the error:

| error | meaning |
|---|---|
| `'CWT_ExpiredError'` | expired, and nothing else is wrong: ask for a new one |
| `'CWT_ClaimsError'` | the claims don't fit: another issuer or audience, not valid yet, or no `exp` |
| `'COSE_VerifyError'` | from verifying, before the claims are read: [not authentic](#errors) |
| `SyntaxError` | malformed CBOR |
| `TypeError` | not a map of claims, or a claim or option of the wrong type, such as a time with tag 1 |
| `RangeError` | a claim that is there twice, bytes after the map, or a time or option that is not valid |

### Tag 61

A token may have tag 61 around it, to mark it as a CWT where that is not known otherwise. `tag_cwt`
writes it, and then the token, as an [atom](./atoms.md). As verifying takes only the tag of the message itself, take it off
first:

```js
import { encode_with } from 'cbor-atoms/encoder_core.js'
import { tag_cwt, untag_cwt } from 'cbor-atoms/cose/tag_61_CWT.js'

let u8 = encode_with(tag_cwt, token)
let { verified } = await cose_verify1(Ed25519, publicKey, untag_cwt(u8))
```

`untag_cwt` gives a view, not a copy, and has checked nothing but the tags. It throws a `TypeError`
for a token without tag 61, and when what is inside does not have the tag of a COSE message.

### Encrypted tokens

Anyone who has a signed token can read its claims. To hide them, give the payload to `cose_encrypt0`,
and the `verified` content of `cose_decrypt0` to `cwt_claims`. That shows only that the token is from
someone with the secret key, which includes every reader. To know who made it, sign it first and
encrypt the whole signed token: a nested token. To read one, decrypt it, verify what was inside, and
only then check the claims:

```js
let secret_key = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
let nested = await cose_encrypt0(A256GCM, secret_key, token)

let { verified: signed } = await cose_decrypt0(A256GCM, secret_key, nested)
let { verified } = await cose_verify1(Ed25519, publicKey, signed)
let claims = cwt_claims(verified, { iss: 'me', aud: 'my-app' })
```

### Not supported in tokens

- Proof that the sender holds a key, with the claim `cnf`: it is in `others`, unchecked.
- Claims in the headers of a message.
- Checking that an `iss`, `sub` or `aud` with a colon is a URI, as the RFC asks. They are compared
  exactly, as text.

## Keys

A COSE_Key is a key as a CBOR map. WebCrypto can't import one, but does import and export JWK, so
`cbor-atoms/cose/cose_key.js` converts between the two:

| | |
|---|---|
| `jwk_from_cose_key(map, options)` | gives `{ jwk, kid, alg }`, from a map that you read |
| `jwks_from_cose_key_set(array, options)` | an array of the same, from a COSE_KeySet |
| `cose_key_from_jwk(jwk, { kid, alg })` | the COSE_Key, as bytes |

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
import { cose_key_from_jwk } from 'cbor-atoms/cose/cose_key.js'

let kid = new TextEncoder().encode('key-1')
let jwk = await subtle.exportKey('jwk', publicKey)
let cose_key = cose_key_from_jwk(jwk, { kid, alg: Ed25519.id })
```

For a COSE_KeySet, write several as they are, in an array: `encode_with(c => w_array(c, cose_keys, w_raw))`.

`jwk_from_cose_key` takes what `decode` and `r_any_std` read. The labels of a key are integers, so an object, as
`decode` gives for a map with only text keys, has no `kty`, and throws `RangeError`; `jwks_from_cose_key_set` skips it.
It also throws that for a duplicate label, also in a
map inside, with the same exceptions as [above](#looking-before-verifying).

### Secret keys

Private and symmetric keys throw, in every direction, unless you ask for them with `secret: true`:

```js
let pair = await subtle.generateKey('Ed25519', true, ['sign', 'verify'])
let private_jwk = await subtle.exportKey('jwk', pair.privateKey)

cose_key_from_jwk(private_jwk, { alg: Ed25519.id })   // throws RangeError
let cose_key = cose_key_from_jwk(private_jwk, { alg: Ed25519.id, secret: true })
let { jwk } = jwk_from_cose_key(decode(cose_key), { secret: true })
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
supported, so such a key is skipped whatever it holds. Nor of a plain object, as all of its labels are text: `decode`
gives one for a map with only text keys. With `{ map: as_obj }`, or typed by hand, a real key is one too, and is skipped.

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

| error | when verifying or decrypting |
|---|---|
| `Error`, with the `name` `'COSE_VerifyError'` | the check, or decrypting, failed: the message was changed, or the key, `aad` or detached content is another |
| `SyntaxError` | malformed or truncated CBOR |
| `TypeError` | not this kind of message, or another tag |
| `RangeError` | refused, before the key is used |

What `sign`, `verify` or `encrypt` of your algorithm throws is passed on, but
[not what `decrypt` throws](#when-decrypting-fails). The other error classes above are subclasses of
`Error`, so test the `name`, not `instanceof Error`.

For keys, a `TypeError` is for anything but a key, or a field of the wrong type; and a `RangeError`
for a key that is [not valid or not supported](#what-is-checked), or [holds a secret](#secret-keys).

These messages are refused with a `RangeError`, even when correctly signed or encrypted:

- an `alg` that is not the one you expect, or not in the protected headers;
- a `crit` header, which lists headers that must be understood;
- a label that is in both header maps, or twice in one map, or a duplicate key inside a header;
- bytes after the message;
- [content that is detached](#options) when you did not expect it, or the reverse;
- when encrypted, no IV, one of another length than the algorithm has, or a Partial IV. An IV may be
  in either header map.

## Not supported

- Messages with several signatures or recipients: tags 96, 97 and 98.
- Partial IVs, where the rest of the IV comes with the key.
- Countersignatures. Those in `unprotected` headers are not checked.
- Some [keys](#what-is-checked).
- Checking the types of headers other than `alg` and the IV.
- Tags around the message. Read those first, and verify what is inside; for tag 61, of a CWT, use
  [`untag_cwt`](#tag-61).
- Streaming: a message is in memory as a whole, and so is a copy of its content.

 [RFC 7519]: https://www.rfc-editor.org/info/rfc7519/
 [RFC 8392]: https://www.rfc-editor.org/info/rfc8392/
 [RFC 9052]: https://www.rfc-editor.org/info/rfc9052/
 [RFC 9053]: https://www.rfc-editor.org/info/rfc9053/
 [RFC 9459]: https://www.rfc-editor.org/info/rfc9459/
 [RFC 5116]: https://www.rfc-editor.org/rfc/rfc5116#section-5.1.1
 [NIST SP 800-38D]: https://doi.org/10.6028/NIST.SP.800-38D
 [RFC 9864]: https://www.rfc-editor.org/info/rfc9864/
 [headers]: https://www.iana.org/assignments/cose/cose.xhtml#header-parameters
 [claims registry]: https://www.iana.org/assignments/cwt/cwt.xhtml
 [registry]: https://www.iana.org/assignments/cose/cose.xhtml#algorithms
