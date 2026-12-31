// Each library is a module with:
// - `encode(v)` and `decode(input)`; or one of them, if the row is only about that
// - `own`: it is the reader of what it writes itself, not of the common bytes
// - `input(u8)`: makes what `decode` takes, if not a Uint8Array; not timed
// - `only`: 'decode', if its `encode` is there only to make its input
// - `keeps_tags`: `decode` is right to give our `Tag` for a tag
// - `native`: whether native code is in use
// - `encode_` or `decode_` with the name of a data set: replaces `encode` or `decode` for that one
//   (atoms-by-hand has only these)
// size.js bundles each of these functions alone, so nothing else here should have side effects.

import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

/** File, and what it is, by the name of its row. */
export const LIBS = {
  'atoms': 'cbor-atoms: `encode` and `decode`, as they come',
  'atoms-core': 'cbor-atoms: `encode` of encoder_core.js, and `r_any_std`, which leaves each tag a `Tag`',
  'atoms-untagged': 'cbor-atoms: `encode` without tag 275, by `[Object, w_untagged]`',
  'atoms-275': 'cbor-atoms: `decode` of what `encode` writes, with tag 275, so that maps become objects',
  'atoms-by-hand': 'cbor-atoms: atoms composed for the shape of each data set, which checks each key',
  'atoms-keys-unchecked': 'the same, but **unsafe**: skips keys without looking at them, to show what they cost',
  'cbor-codec': 'cbor-codec',
  'cbor-x': 'cbor-x, with its native code where the runtime loads it',
  'cbor-x-js': 'cbor-x, without its native code',
  'cbor-x-records': 'cbor-x in records mode: repeated shapes are written once. Decodes its own bytes',
  'cborg': 'cborg',
  'cbor2': 'cbor2',
  'cbor': 'cbor',
  'json-pack': '@jsonjoy.com/json-pack',
  'cbor-js': 'cbor-js',
  'json': '`JSON.stringify` and `JSON.parse`, to and from a string: 1.0x',
  'json-bytes': 'the same, to and from UTF-8 bytes, as CBOR is',
}

/** Environment variables that `load` sets for a library, before it is loaded. */
export const ENV = {
  'cbor-x-js': {CBOR_NATIVE_ACCELERATION_DISABLED: 'true'},
}

/** Built into the runtime, so without code of their own to measure. */
export const BUILT_IN = ['json', 'json-bytes']

const cbor_x = {decode: ['decode', 'cbor-x/decode']} // cbor-x/encode has the decoder too
/**
 * For size.js, `[export, module]` for one direction alone, where a library has a module for that: only
 * those which hold the same code as the row uses. `encode` of cbor2/encoder, for one, writes no Dates.
 */
export const APART = {
  'cbor-x': cbor_x,
  'cbor-x-js': cbor_x,
  'json-pack': {
    encode: ['CborEncoder', '@jsonjoy.com/json-pack/lib/cbor/CborEncoder.js'],
    decode: ['CborDecoder', '@jsonjoy.com/json-pack/lib/cbor/CborDecoder.js'],
  },
}

/** What a quick run compares, unless told otherwise. */
export const QUICK = ['atoms', 'atoms-core', 'atoms-275', 'atoms-by-hand', 'cbor-x', 'json-pack', 'json']

/** Where an error text has the folders of this machine, or of its user: without them. */
const root = fileURLToPath(new URL('../../', import.meta.url)), home = homedir()
export const without_paths = s => s.replaceAll(root, './').replaceAll(home, '~')

export const load = name => {
  Object.assign(process.env, ENV[name])
  return import(`./${name}.js`)
}

/** The name of the library's export for a direction and data set, or undefined where it has none. */
export const export_for = (lib, direction, set) => [`${direction}_${set}`, direction].find(name => lib[name])

/** The library's `encode` and `decode` for a data set. */
export const codec = (lib, set) => ({encode: lib[export_for(lib, 'encode', set)], decode: lib[export_for(lib, 'decode', set)]})
