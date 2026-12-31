// Each library is a module with:
// - `encode(v)` and `decode(input)`; or one of them, if the row is only about that
// - `own`: it is the reader of what it writes itself, not of the common bytes
// - `input(u8)`: makes what `decode` takes, if not a Uint8Array; not timed
// - `only`: 'decode', if its `encode` is there only to make its input
// - `keeps_tags`: `decode` is right to give our `Tag` for a tag
// - `native`: whether native code is in use
// - an export named as a data set, `{encode, decode}`, to replace both for that one
//   (atoms-by-hand has only these)
// Only `encode`, `decode` and what they use end up in the bundle that size.js measures.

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

/** What a quick run compares, unless told otherwise. */
export const QUICK = ['atoms', 'atoms-core', 'atoms-275', 'atoms-by-hand', 'cbor-x', 'json-pack', 'json']

/** Where an error text has the folders of this machine, or of its user: without them. */
const root = fileURLToPath(new URL('../../', import.meta.url)), home = homedir()
export const without_paths = s => s.replaceAll(root, './').replaceAll(home, '~')

export const load = name => {
  Object.assign(process.env, ENV[name])
  return import(`./${name}.js`)
}

/** The library's `encode` and `decode` for a data set. */
export const codec = (lib, set) => lib[set] ?? lib
