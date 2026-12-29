// Tree-shaking tests: what a bundler keeps when only some exports are imported.
// Separate from all.js because these need bun, as the bundler (Bun.build).
//
// Sizes are minified, uncompressed bytes, including about 20 for the
// `globalThis.x=` that keeps the import in use. Budgets leave some 10% of
// headroom: raise one when a feature is worth its bytes, not to quiet a jump.
import { fileURLToPath } from 'node:url'
import * as assert from './assert.js'
import * as encoder_core from '../src/encoder_core.js'
import * as encoder from '../src/encoder.js'
import * as decoder_core from '../src/decoder_core.js'
import * as decoder from '../src/decoder.js'
import * as decode_diag from '../src/decode_diag.js'

const MODULES = { encoder_core, encoder, decoder_core, decoder, decode_diag }

const path_of = module => `./src/${module}.js`

const entry = fileURLToPath(new URL('../__shake_entry.js', import.meta.url)) // in memory only

/** Bundle and minify `code`, a module at the repository root. */
async function bundle(code, minify = true) {
  const { outputs } = await Bun.build({
    entrypoints: [entry], files: { [entry]: code }, target: 'browser', minify,
  })
  return (await outputs[0].text()).trim()
}

const cache = new Map()
/** The bundle of a program that uses only `names` from `module`. */
function bundle_of(module, ...names) {
  const list = names.map((n, i) => `${n} as x${i}`)
  const code = `import {${list}} from '${path_of(module)}'; globalThis.x=[${names.map((_, i) => `x${i}`)}]`
  if (!cache.has(code)) cache.set(code, bundle(code))
  return cache.get(code)
}
const size_of = async (...args) => (await bundle_of(...args)).length

const under = (size, budget, what) =>
  assert.ok(size <= budget, `${what} takes ${size} B, over its budget of ${budget} B`)


//////////////////////////////////////////////////////
// Nothing used, nothing kept

// Fails when a top-level expression may have side effects, as far as a bundler
// can tell; mark the call or `new` with /* @__PURE__ */.
export const unused_imports = Object.fromEntries(
  [...Object.keys(MODULES), 'index'].map(module => [
    `${module}.js leaves nothing behind`, async () =>
      assert.equal(await bundle(`import * as unused from '${path_of(module)}'`), ''),
  ]))


//////////////////////////////////////////////////////
// Byte budgets, for each export on its own

const ENCODER = {
  U8: 40, AB: 40, DV: 40, bool: 60, neg_zero: 75, inf: 75, pos_inf: 80, neg_inf: 75, nan: 75,
  f16: 130, f32: 135, f64: 135, float: 280,
  mval: 285, tag: 305, int: 320, h_arr: 325, h_map: 325, simple: 370,
  array: 365, map: 410, text: 425, bytes: 500, as_bytes: 425, flat_bytes: 460,
  ind_bytes: 750, ind_text: 670,
  mbig: 475, bigint: 515, number: 660,
  obj_entries: 575, obj: 900, obj_types: 765, by_typenames: 2000,
  bind_encoder: 840, encode: 2700, default: 2700,
}
const DECODER = {
  cbor_cursor: 135, r_end: 80, r_peek: 50,
  r_head: 280, rh_arr: 400, rh_map: 405, r_tag: 405,
  r_int: 400, r_bytes: 510, r_text: 570, r_ind_bytes: 745, r_ind_text: 805, r_bool: 275, r_float: 435,
  r_array: 470, r_map: 495, r_pairs: 495, r_skip: 460, r_raw: 520,
  r_next: 1540, r_one: 1740, r_any_basic: 1800, r_any_obj: 2270, r_any: 2220,
  res_basic: 90, as_map: 55, as_obj: 65, as_text: 60, as_blob: 60, as_bytes: 425,
  res_full: 520, scan: 2095, iter_atoms: 1035, cbor_explain: 550,
}
const BUDGETS = {
  encoder_core: ENCODER,
  encoder: {
    ...ENCODER,
    tag_self_describe: 55, tag_uri: 455, tag_cbor: 510, tag_dt_str: 540,
    tag_dt_epoch: 715, tag_typed_array: 735, bigtag: 495, bignum: 710,
    obj_types: 1590, by_typenames: 3050,
    encode: 3750, encode_tagged: 3750, default: 3750,
  },
  decoder_core: DECODER,
  decoder: { ...DECODER, 
    decode_with: 240, iter_decode_with: 195, decode: 2395, iter_decode: 2395, default: 2395,
    is_tag_cbor: 135 },
  decode_diag: { iter_diag: 6025, diag: 6100, diag_ansi: 6265, diag_console: 6510, diag_log: 6970, diag_tags: 1580 },
}
const CONSTANT_BUDGET = 35 // p1, v_true, h_brk...

const is_constant = v => typeof v === 'number'

export const budgets = Object.fromEntries(Object.entries(MODULES).map(([module, ns]) => [module, {
  ...Object.fromEntries(Object.entries(BUDGETS[module]).map(([name, budget]) =>
    [`${name} <= ${budget} B`, async () => under(await size_of(module, name), budget, name)])),
  ...Object.values(ns).some(is_constant) && {
    async [`each constant <= ${CONSTANT_BUDGET} B`]() {
      for (const [name, v] of Object.entries(ns))
        if (is_constant(v)) under(await size_of(module, name), CONSTANT_BUDGET, name)
    },
  },
  'every other export has a budget, and every budget an export'() {
    const names = Object.keys(ns).filter(k => !is_constant(ns[k]))
    assert.equal(Object.keys(BUDGETS[module]).sort().join(), names.sort().join())
  },
}]))


//////////////////////////////////////////////////////
// What is kept: property names and globals survive minifying, so they show
// which features are in a bundle, whatever its size.

const ENCODES = ['by_typenames', 'encode', 'encode_tagged', 'default']
// feature -> [text in the bundle, the only encoder.js exports with it]
const FEATURES = {
  'UTF-8 encoding': ['TextEncoder', ['text', 'ind_text', 'tag_dt_str', 'tag_uri', 'obj', 'obj_entries', 'obj_types', ...ENCODES]],
  'typed array tags': ['BigUint64Array', ['tag_typed_array', 'obj_types', ...ENCODES]],
  'date strings': ['toISOString', ['tag_dt_str', 'obj_types', ...ENCODES]],
  'epoch dates': ['getTime', ['tag_dt_epoch']],
  'bignums': ['fromHex', ['bignum', ...ENCODES]],
  'half floats': ['setFloat16', ['f16']],
  'encoding by typeof': ['symbol:', ENCODES],
  'object traversal': ['Object.entries', ['obj', 'obj_entries', ...ENCODES]],
}
// the same, for decode_diag.js
const DIAG_FEATURES = {
  'ANSI colors': ['\x1b', ['diag_ansi', 'diag_log']],
  'CSS colors': ['color:#', ['diag_console', 'diag_log']],
  'terminal detection': ['isTTY', ['diag_log']],
  'tag descriptions': ['COSE_', ['diag_tags']],
}
const exports_with = async (module, text) => {
  const names = Object.keys(MODULES[module])
  const has = await Promise.all(names.map(async n => (await bundle_of(module, n)).includes(text)))
  return names.filter((_, i) => has[i]).sort().join()
}

export const features = {
  ...Object.fromEntries(Object.entries(FEATURES).map(([feature, [text, names]]) =>
    [`${feature}: only in ${names.join(', ')}`, async () =>
      assert.equal(await exports_with('encoder', text), [...names].sort().join())])),
  ...Object.fromEntries(Object.entries(DIAG_FEATURES).map(([feature, [text, names]]) =>
    [`${feature}: only in ${names.join(', ')}`, async () => {
      // an escape character may be minified either way
      const found = await Promise.all((text === '\x1b' ? [text, '\\x1B', '\\x1b'] : [text])
        .map(t => exports_with('decode_diag', t)))
      assert.equal(found.filter(Boolean).join(), [...names].sort().join())
    }])),
  async 'encoder_core.js never includes typed array tags, dates or bignums'() {
    for (const text of ['BigUint64Array', 'toISOString', 'getTime', 'fromHex'])
      assert.equal(await exports_with('encoder_core', text), '', text)
  },
}


//////////////////////////////////////////////////////
// Pointed imports against the whole

export const comparisons = {
  async 'int is under a fifth of encode'() {
    for (const module of ['encoder_core', 'encoder'])
      under(await size_of(module, 'int'), await size_of(module, 'encode') / 5, `${module} int`)
  },
  async 'a hand-composed message is under half of encode'() {
    const size = await size_of('encoder_core', 'int', 'text', 'bytes', 'map', 'flat_bytes')
    under(size, await size_of('encoder_core', 'encode') / 2, 'int, text, bytes, map and flat_bytes')
  },
  async 'reading a known shape is under 950 B'() {
    const size = await size_of('decoder_core', 'cbor_cursor', 'r_tag', 'rh_arr', 'r_map', 'r_int', 'r_bytes', 'r_skip', 'r_end')
    under(size, 950, 'reading atoms for a COSE message')
  },
  async 'shared atoms cost the same from either encoder'() {
    for (const name of Object.keys(encoder_core))
      if (encoder_core[name] === encoder[name])
        assert.equal(await size_of('encoder', name), await size_of('encoder_core', name), name)
  },
  async 'reading atoms cost the same from either decoder'() {
    for (const name of Object.keys(decoder_core))
      assert.equal(await size_of('decoder', name), await size_of('decoder_core', name), name)
  },
  async 'encode.int through index.js costs the same as int'() {
    const code = await bundle(`import { encode } from './src/index.js'; globalThis.x=[encode.int]`)
    assert.equal(code.length, await size_of('encoder_core', 'int'))
  },
}


//////////////////////////////////////////////////////
// Bundles still work: nothing that is needed was marked as pure and dropped

const run = code => new Function('globalThis', `${code}\nreturn globalThis.x`)({})
const VALUE = { a: [1, -1.5, 'ü', null], b: new Map([[Uint8Array.of(1), 2n]]) }
export const still_works = {
  async 'int'() {
    const [int] = run(await bundle_of('encoder_core', 'int'))
    assert.bytes(int(1000), '1903e8')
  },
  async 'text'() {
    const [text] = run(await bundle_of('encoder_core', 'text'))
    assert.bytes(text('ü'), '62c3bc')
  },
  async 'encode, from both encoders'() {
    for (const module of ['encoder_core', 'encoder']) {
      const [encode] = run(await bundle_of(module, 'encode'))
      assert.bytes(encode(VALUE), assert.hex(encoder_core.encode(VALUE)), module)
    }
  },
  async 'diag'() {
    const u8 = encoder_core.encode(VALUE)
    const [diag] = run(await bundle_of('decode_diag', 'diag'))
    assert.equal(diag(u8), decode_diag.diag(u8))
  },
  async 'decode'() {
    const u8 = encoder_core.encode(VALUE)
    const [decode_map] = run(await bundle_of('decoder', 'default'))
    assert.expect(decode_map(u8), decoder.default(u8))
    const [decode_with, r_any_obj] = run(await bundle_of('decoder', 'decode_with', 'r_any_obj'))
    assert.expect(decode_with(r_any_obj, u8), decoder.decode_with(decoder.r_any_obj, u8))
  },
}
