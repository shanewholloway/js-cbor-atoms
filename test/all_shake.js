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

const MODULES = { encoder_core, encoder, decoder_core, decoder }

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
  array: 365, map: 410, tstr: 425, bstr: 500, u8_concat: 425, u8_flat: 460,
  mbig: 475, bigint: 515, number: 660,
  obj_entries: 575, obj: 900, obj_types: 765, by_typenames: 2000,
  bind_encoder: 840, encode: 2700, default: 2700,
}
const DECODER = {
  cbor_cursor: 50, r_end: 80, r_peek: 50,
  r_head: 240, rh_arr: 360, rh_map: 365, r_tag: 365,
  r_int: 365, r_bstr: 450, r_tstr: 520, r_bool: 235, r_float: 395,
  r_array: 435, r_map: 460, r_pairs: 455, r_skip: 420, r_raw: 480,
  bind_any: 1660, r_any_basic: 1675, r_any_obj: 1710, r_any_map: 1695, r_any: 1695,
  any1: 1500, res_basic: 90, scan: 1990,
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
    decode_with: 155, iter_decode_with: 155, decode: 1840, iter_decode: 1840, default: 1840 },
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
  'UTF-8 encoding': ['TextEncoder', ['tstr', 'tag_dt_str', 'tag_uri', 'obj', 'obj_entries', 'obj_types', ...ENCODES]],
  'typed array tags': ['BigUint64Array', ['tag_typed_array', 'obj_types', ...ENCODES]],
  'date strings': ['toISOString', ['tag_dt_str', 'obj_types', ...ENCODES]],
  'epoch dates': ['getTime', ['tag_dt_epoch']],
  'bignums': ['fromHex', ['bignum', ...ENCODES]],
  'half floats': ['setFloat16', ['f16']],
  'encoding by typeof': ['symbol:', ENCODES],
  'object traversal': ['Object.entries', ['obj', 'obj_entries', ...ENCODES]],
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
    const size = await size_of('encoder_core', 'int', 'tstr', 'bstr', 'map', 'u8_flat')
    under(size, await size_of('encoder_core', 'encode') / 2, 'int, tstr, bstr, map and u8_flat')
  },
  async 'reading a known shape is under half of decode'() {
    const size = await size_of('decoder_core', 'cbor_cursor', 'r_tag', 'rh_arr', 'r_map', 'r_int', 'r_bstr', 'r_skip', 'r_end')
    under(size, await size_of('decoder', 'default') / 2, 'reading atoms for a COSE message')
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
  async 'tstr'() {
    const [tstr] = run(await bundle_of('encoder_core', 'tstr'))
    assert.bytes(tstr('ü'), '62c3bc')
  },
  async 'encode, from both encoders'() {
    for (const module of ['encoder_core', 'encoder']) {
      const [encode] = run(await bundle_of(module, 'encode'))
      assert.bytes(encode(VALUE), assert.hex(encoder_core.encode(VALUE)), module)
    }
  },
  async 'decode'() {
    const u8 = encoder_core.encode(VALUE)
    const [decode_map] = run(await bundle_of('decoder', 'default'))
    assert.expect(decode_map(u8), decoder.default(u8))
    const [decode_with, r_any_obj] = run(await bundle_of('decoder', 'decode_with', 'r_any_obj'))
    assert.expect(decode_with(r_any_obj, u8), decoder.decode_with(decoder.r_any_obj, u8))
  },
}
