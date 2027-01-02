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
import * as encoder_streams from '../src/encoder_streams.js'
import * as decoder_streams from '../src/decoder_streams.js'
import * as decoder from '../src/decoder.js'
import * as tags from '../src/tags.js'
import * as tag_16_COSE_Encrypt0 from '../src/cose/tag_16_COSE_Encrypt0.js'
import * as tag_17_COSE_Mac0 from '../src/cose/tag_17_COSE_Mac0.js'
import * as tag_18_COSE_Sign1 from '../src/cose/tag_18_COSE_Sign1.js'
import * as tag_61_CWT from '../src/cose/tag_61_CWT.js'
import * as cose_key from '../src/cose/cose_key.js'
import * as decode_diag from '../src/decode_diag.js'
import { readdir, readFile } from 'node:fs/promises'
import { minify } from 'terser'

const MODULES = { encoder_core, encoder, encoder_streams, decoder_core, decoder_streams, decoder, tags, tag_16_COSE_Encrypt0, tag_17_COSE_Mac0, tag_18_COSE_Sign1, tag_61_CWT, cose_key, decode_diag }

const path_of = module => `./src/${/COSE|CWT|^cose_/.test(module) ? 'cose/' : ''}${module}.js`

const entry = fileURLToPath(new URL('../__shake_entry.js', import.meta.url)) // in memory only

/** Bundle and minify `code`, a module at the repository root, with any `others` there that are not on disk either. */
async function bundle(code, minify = true, others = {}) {
  const files = Object.fromEntries(Object.entries(others).map(([name, code]) => [fileURLToPath(new URL(`../${name}`, import.meta.url)), code]))
  const { outputs } = await Bun.build({
    entrypoints: [entry], files: { ...files, [entry]: code }, target: 'browser', minify,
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
// can tell; mark the call or `new` with /* @__PURE__ */, and nothing else: Rollup
// warns about it anywhere else.
export const unused_imports = Object.fromEntries(
  [...Object.keys(MODULES), 'index'].map(module => [
    `${module}.js leaves nothing behind`, async () =>
      assert.equal(await bundle(`import * as unused from '${path_of(module)}'`), ''),
  ]))


//////////////////////////////////////////////////////
// Other minifiers

// Terser refuses some valid code, such as an arrow function without parentheses
// around its parameter, in some places after a line break.
const src = new URL('../src/', import.meta.url)
const files = (await readdir(src, {recursive: true})).filter(f => f.endsWith('.js')).sort()
export const terser_parses = Object.fromEntries(files.map(f => [
  f, async () => { await minify(await readFile(new URL(f, src), 'utf8'), {module: true}) },
]))


//////////////////////////////////////////////////////
// Byte budgets, for each export on its own

const ENCODER = {
  U8: 40, AB: 40, DV: 35, as_bytes: 345,
  WCursor: 505, encode_with: 660, w_byte: 60, w_raw: 240, w_bool: 90, w_null: 85, w_undefined: 85, w_simple: 285,
  w_head: 230, w_bighead: 370, w_int: 275, w_bigint: 410, w_tag: 275, wh_arr: 255, wh_map: 255,
  w_f16: 205, w_f32: 205, w_f64: 200, w_float: 310, w_number: 635,
  w_text: 580, w_bytes: 480, w_ind_bytes: 620, w_ind_text: 730,
  w_array: 465, w_array_list: 510, w_map: 630, w_map_list: 725, w_untagged: 1480,
  Tag: 285, Simple: 60, tag_any: 1735, w_obj: 1280, obj_types: 2270, by_typenames: 3215, wtr_with: 780, encode: 4445,
  default: 4445,
}
const DECODER = {
  cbor_cursor: 170, r_end: 80, r_peek: 50,
  r_head: 280, rh_arr: 400, rh_map: 405, r_tag: 405,
  r_int: 400, r_bytes: 510, r_text: 570, r_ind_bytes: 745, r_ind_text: 805, r_bool: 275, r_float: 435,
  r_array: 470, r_map: 590, r_pairs: 495, r_skip: 460, r_raw: 520,
  r_next: 2180, rdr_with: 2855, r_any_std: 3185, decode_with: 315, iter_decode_with: 270,
  CBORMap: 170, Tag: 285, Simple: 65, as_map: 185, as_obj: 65, as_obj_or_map: 1385, as_obj_or_map_lean: 315, as_text: 60, as_blob: 60, as_bytes: 345,
  scan: 580, cbor_explain: 550,
}
// the common tags are exported by encoder.js and decoder.js too
const TAG_ENCODER = {
  tag_self_describe: 375, tag_uri: 615, tag_cbor: 515, tag_dt_str: 710, tag_date_str: 795, tag_date_epoch: 450,
  tag_cbor_seq: 515, tag_set: 500, tag_map: 670, tag_text_map: 985, tag_uuid: 685, tag_base64url: 515, tag_base64: 515,
  tag_base16: 515, tag_base64url_text: 610, tag_base64_text: 610, tag_dt_epoch: 770, tag_typed_array: 880, tag_bignum: 815,
}
const TAG_DECODER = {
  Tag: 285, by_tag: 210, by_tag_common: 1730, rtag_dt_str: 360, rtag_dt_epoch: 255, rtag_bignum: 230, rtag_cbor: 3530,
  rtag_uri: 120, rtag_typed_array: 675, rtag_date_str: 205, rtag_date_epoch: 225, rtag_cbor_seq: 3485, rtag_set: 100, rtag_map: 90, rtag_text_map: 215, rtag_uuid: 240,
  rtag_base64url: 180, rtag_base64: 135, rtag_base16: 150, rtag_base64url_text: 120, rtag_base64_text: 70,
  lut_basic: 940, lut_date: 375, lut_byte_encodings: 355, lut_typed_array: 900, rtag_self_describe: 40,
}
const TAGS = { ...TAG_ENCODER, ...TAG_DECODER }
const pick = (o, ...names) => Object.fromEntries(names.map(k => [k, o[k]]))
const COMMON_ENCODER = pick(TAG_ENCODER, 'tag_dt_str', 'tag_dt_epoch', 'tag_bignum', 'tag_uri', 'tag_set', 'tag_map', 'tag_text_map', 'tag_typed_array')
const COMMON_DECODER = pick(TAG_DECODER, 'rtag_dt_str', 'rtag_dt_epoch', 'rtag_bignum', 'rtag_uri', 'rtag_set', 'rtag_map', 'rtag_text_map', 'rtag_typed_array',
  'lut_basic', 'lut_typed_array', 'by_tag', 'by_tag_common', 'Tag')
const BUDGETS = {
  encoder_core: ENCODER,
  encoder: {
    ...ENCODER,
    ...COMMON_ENCODER,
    obj_types: 2960, by_typenames: 4105,
    encode: 5340, default: 5340,
  },
  decoder_core: DECODER,
  encoder_streams: { WRopeCursor: 975, aiter_encode_items: 1175, encode_rope_with: 1155, encode_rope: 5845, default: 5845 },
  decoder_streams: { iter_atoms: 1035, iter_docs: 1115 },
  decoder: { ...DECODER, 
    decode_with: 315, iter_decode_with: 270, r_any: 5565, decode: 5875, iter_decode: 5835, default: 5875,
    ...COMMON_DECODER },
  tags: TAGS,
  tag_16_COSE_Encrypt0: { tag_cose_encrypt0: 2345, rtag_cose_encrypt0: 1415, cose_encrypt0: 3415, cose_decrypt0: 6770 },
  tag_17_COSE_Mac0: { tag_cose_mac0: 2355, rtag_cose_mac0: 1420, cose_mac0: 3000, cose_verify_mac0: 6460 },
  tag_18_COSE_Sign1: { tag_cose_sign1: 2360, rtag_cose_sign1: 1425, cose_sign1: 3005, cose_verify1: 6465 },
  tag_61_CWT: { cwt_payload: 3310, cwt_claims: 4945, tag_cwt: 480, untag_cwt: 760 },
  cose_key: { jwk_from_cose_key: 3130, jwks_from_cose_key_set: 3330, cose_key_from_jwk: 4430 },
  decode_diag: { iter_diag: 8005, diag: 8075, diag_ansi: 8235, diag_console: 8465, diag_log: 8905, diag_tags: 1580 },
}
const CONSTANT_BUDGET = 35 // h_brk...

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

const ENCODES = ['by_typenames', 'encode', 'default']
// feature -> [text in the bundle, the only encoder.js exports with it]
const FEATURES = {
  'UTF-8 encoding': ['TextEncoder', ['w_text', 'w_ind_text', 'tag_dt_str', 'tag_uri', 'tag_text_map', 'w_untagged', 'tag_any', 'w_obj', 'obj_types', ...ENCODES]],
  'simple values of decode': ['.simple)', ['obj_types', ...ENCODES]],
  'typed array tags': ['BigUint64Array', ['tag_typed_array', 'obj_types', ...ENCODES]],
  'date strings': ['toISOString', ['tag_dt_str', 'obj_types', ...ENCODES]],
  'epoch dates': ['getTime', ['tag_dt_epoch']],
  'dates without a time': ['Temporal', []],
  'bignums': ['fromHex', ['tag_bignum', ...ENCODES]],
  'half floats': ['setFloat16', ['w_f16']],
  'encoding by typeof': ['obj_types:', ENCODES],
  'object traversal': ['Object.keys', ['w_map', 'w_map_list', 'tag_map', 'tag_text_map', 'w_untagged', 'tag_any', 'w_obj', 'obj_types', ...ENCODES]],
}
// the same, for tags.js: encoders, then decoders, which are never in one another; but
// `Temporal` is in both
const TAG_FEATURES = {
  'UTF-8 encoding': ['TextEncoder', ['tag_dt_str', 'tag_date_str', 'tag_uri', 'tag_base64url_text', 'tag_base64_text', 'tag_text_map']],
  'object traversal': ['Object.keys', ['tag_map', 'tag_text_map']],
  'epoch dates': ['getTime', ['tag_dt_epoch']],
  'dates without a time': ['Temporal', ['tag_date_str', 'tag_date_epoch', 'rtag_date_str', 'rtag_date_epoch', 'lut_date']],
  'bignums and UUIDs': ['fromHex', ['tag_bignum', 'tag_uuid']],
  'typed array tags': ['BigUint64Array:', ['tag_typed_array']],
}
const RTAG_FEATURES = {
  'reading date strings': ['padEnd', ['rtag_dt_str', 'lut_basic', 'by_tag_common']],
  'reading epoch dates': ['Math.round', ['rtag_dt_epoch', 'lut_basic', 'by_tag_common']],
  'reading bignums, UUIDs and base16': ['toHex', ['rtag_bignum', 'rtag_uuid', 'rtag_base16', 'lut_basic', 'lut_byte_encodings', 'by_tag_common']],
  'giving base64': ['toBase64', ['rtag_base64url', 'rtag_base64', 'lut_byte_encodings']],
  'reading base64': ['fromBase64', ['rtag_base64url_text', 'rtag_base64_text', 'lut_byte_encodings']],
  'reading sets': ['new Set(', ['rtag_set', 'lut_basic', 'by_tag_common']],
  'reading maps with text keys': ['Object.fromEntries', ['rtag_text_map', 'rtag_cbor', 'rtag_cbor_seq', 'lut_basic', 'by_tag_common']],
  'reading URIs': ['new URL(', ['rtag_uri', 'lut_basic', 'by_tag_common']],
  'reading typed arrays': ['globalThis.Float16Array', ['rtag_typed_array', 'lut_typed_array', 'by_tag_common']],
  'reading any item': ['MAX_SAFE_INTEGER', ['rtag_cbor', 'rtag_cbor_seq']],
  'UTF-8 decoding': ['TextDecoder', ['rtag_cbor', 'rtag_cbor_seq']],
}
// the same, for decode_diag.js
const DIAG_FEATURES = {
  'ANSI colors': ['\x1b', ['diag_ansi', 'diag_log']],
  'CSS colors': ['color:#', ['diag_console', 'diag_log']],
  'terminal detection': ['isTTY', ['diag_log']],
  'tag descriptions': ['COSE_', ['diag_tags']],
}
// the same, for all of COSE_MODULES
const COSE_MODULES = ['tag_16_COSE_Encrypt0', 'tag_17_COSE_Mac0', 'tag_18_COSE_Sign1']
const COSE_FEATURES = {
  'signing': ['.sign(', ['cose_mac0', 'cose_sign1']],
  'verifying': ['.verify(', ['cose_verify_mac0', 'cose_verify1']],
  'encrypting': ['.encrypt(', ['cose_encrypt0']],
  'decrypting': ['.decrypt(', ['cose_decrypt0']],
  'random IVs': ['getRandomValues', ['cose_encrypt0']],
  'errors of checks': ['COSE_VerifyError', ['cose_decrypt0', 'cose_verify_mac0', 'cose_verify1']],
  'reading any item': ['MAX_SAFE_INTEGER', ['cose_decrypt0', 'cose_verify_mac0', 'cose_verify1']],
  'UTF-8 decoding': ['TextDecoder', ['cose_decrypt0', 'cose_verify_mac0', 'cose_verify1']],
  'UTF-8 encoding': ['TextEncoder', ['tag_cose_encrypt0', 'cose_encrypt0', 'cose_decrypt0', 'tag_cose_mac0', 'tag_cose_sign1', 'cose_mac0', 'cose_sign1', 'cose_verify_mac0', 'cose_verify1']],
  'writing maps': ['Object.keys', ['tag_cose_encrypt0', 'cose_encrypt0', 'tag_cose_mac0', 'tag_cose_sign1', 'cose_mac0', 'cose_sign1']],
}
// the same, for cose_key.js, which has nothing of messages: `[]` is for in none
const COSE_KEY_FEATURES = {
  'signing': ['.sign(', []],
  'verifying': ['.verify(', []],
  'encrypting': ['.encrypt(', []],
  'random bytes': ['getRandomValues', []],
  'errors of messages': ['COSE_VerifyError', []],
  'reading any item': ['MAX_SAFE_INTEGER', []],
  'UTF-8 decoding': ['TextDecoder', []],
  'UTF-8 encoding': ['TextEncoder', ['cose_key_from_jwk']],
  'writing base64url': ['toBase64', ['jwk_from_cose_key', 'jwks_from_cose_key_set', 'cose_key_from_jwk']],
  'reading base64url': ['fromBase64', ['cose_key_from_jwk']],
}
// the same, for tag_61_CWT.js, which is only about claims
const CWT_FEATURES = {
  'signing': ['.sign(', []],
  'verifying': ['.verify(', []],
  'errors of messages': ['COSE_VerifyError', []],
  'contexts of messages': ['Signature1', []],
  'errors of claims': ['CWT_ClaimsError', ['cwt_claims']],
  'the time': ['Date.now', ['cwt_claims']],
  'reading any item': ['MAX_SAFE_INTEGER', ['cwt_claims']],
  'UTF-8 decoding': ['TextDecoder', ['cwt_claims']],
  'UTF-8 encoding': ['TextEncoder', ['cwt_payload']],
}
const exports_with = async (module, text) => {
  const names = Object.keys(MODULES[module])
  const has = await Promise.all(names.map(async n => (await bundle_of(module, n)).includes(text)))
  return names.filter((_, i) => has[i]).sort().join()
}

// what builds objects directly
const FAST = ['as_obj_or_map', 'decode', 'default', 'iter_decode', 'r_any']
// the reader that docs/decoding.md has for a smaller bundle
const LEAN = `import { decode_with, r_any_std, by_tag_common, as_obj_or_map_lean } from './src/decoder.js'
  const r_lean = r_any_std.with({ tag: by_tag_common, map: as_obj_or_map_lean })
  globalThis.x = u8 => decode_with(r_lean, u8)`

export const features = {
  ...Object.fromEntries(Object.entries(FEATURES).map(([feature, [text, names]]) =>
    [`${feature}: ${names.length ? `only in ${names.join(', ')}` : 'never'}`, async () =>
      assert.equal(await exports_with('encoder', text), [...names].sort().join())])),
  ...Object.fromEntries(Object.entries({ ...TAG_FEATURES, ...RTAG_FEATURES }).map(([feature, [text, names]]) =>
    [`tags.js, ${feature}: only in ${names.join(', ')}`, async () =>
      assert.equal(await exports_with('tags', text), [...names].sort().join())])),
  async 'decode never needs Temporal'() {
    assert.equal(await exports_with('decoder', 'Temporal'), '')
  },
  async 'choosing an object or a Map is only in what decode uses'() {
    assert.equal(await exports_with('decoder', 'Object.keys'), ['as_obj_or_map_lean', ...FAST].sort().join())
    assert.equal(await exports_with('decoder_core', 'Object.keys'), 'as_obj_or_map,as_obj_or_map_lean')
  },
  async 'building objects directly, and using keys again, is only in what decode uses'() {
    for (const text of ['Object.entries', 'charCodeAt', 'Object.assign']) {
      assert.equal(await exports_with('decoder', text), FAST.join(), text)
      assert.equal(await exports_with('decoder_core', text), 'as_obj_or_map', text)
    }
    for (const module of Object.keys(MODULES)) if (!/^decoder(_core)?$/.test(module))
      assert.equal(await exports_with(module, 'Object.assign'), '', module)
  },
  async 'the lean reader gives what decode does, without that, in 5265 B'() {
    const code = await bundle(LEAN)
    for (const text of ['Object.entries', 'charCodeAt', 'Object.assign']) assert.ok(!code.includes(text), text)
    under(code.length, 5265, 'the lean reader')
    const u8 = encoder.encode(VALUE)
    assert.expect(run(code)(u8), decoder.decode(u8))
  },
  async 'decoder.js never includes what writes tags'() {
    for (const text of ['TextEncoder', 'Symbol.iterator', 'getTime', 'fromHex', 'BigUint64Array:'])
      assert.equal(await exports_with('decoder', text), '', text)
  },
  async 'encoder.js never includes what reads tags'() {
    for (const [text] of Object.values(RTAG_FEATURES))
      assert.equal(await exports_with('encoder', text), '', text)
  },
  ...Object.fromEntries(Object.entries(DIAG_FEATURES).map(([feature, [text, names]]) =>
    [`${feature}: only in ${names.join(', ')}`, async () => {
      // an escape character may be minified either way
      const found = await Promise.all((text === '\x1b' ? [text, '\\x1B', '\\x1b'] : [text])
        .map(t => exports_with('decode_diag', t)))
      assert.equal(found.filter(Boolean).join(), [...names].sort().join())
    }])),
  ...Object.fromEntries(Object.entries(COSE_FEATURES).map(([feature, [text, names]]) =>
    [`COSE, ${feature}: only in ${names.join(', ')}`, async () => {
      const found = await Promise.all(COSE_MODULES.map(m => exports_with(m, text)))
      assert.equal(found.filter(Boolean).flatMap(s => s.split(',')).sort().join(), [...names].sort().join())
    }])),
  ...Object.fromEntries(Object.entries(COSE_KEY_FEATURES).map(([feature, [text, names]]) =>
    [`cose_key.js, ${feature}: ${names.length ? `only in ${names.join(', ')}` : 'never'}`, async () =>
      assert.equal(await exports_with('cose_key', text), [...names].sort().join())])),
  ...Object.fromEntries(Object.entries(CWT_FEATURES).map(([feature, [text, names]]) =>
    [`tag_61_CWT.js, ${feature}: ${names.length ? `only in ${names.join(', ')}` : 'never'}`, async () =>
      assert.equal(await exports_with('tag_61_CWT', text), [...names].sort().join())])),
  async 'COSE messages and keys never include claims'() {
    for (const module of [...COSE_MODULES, 'cose_key'])
      assert.equal(await exports_with(module, 'cwt: '), '', module)
  },
  async 'COSE messages never include keys'() {
    for (const module of COSE_MODULES)
      assert.equal(await exports_with(module, 'Base64') + await exports_with(module, 'key holds a secret'), '', module)
  },
  async 'no other module includes COSE'() {
    for (const module of ['encoder', 'decoder', 'tags', 'index'])
      assert.ok(!/cose: /.test(await bundle(`import * as m from '${path_of(module)}'; globalThis.x=m`)), module)
  },
  // Signing, MACs and encryption are always the caller's; the library only makes random bytes
  async 'src never mentions subtle, nor crypto but for getRandomValues'() {
    const src = new URL('../src/', import.meta.url), names = (await readdir(src, { recursive: true })).filter(name => name.endsWith('.js'))
    assert.ok(names.includes('cose/cose_common.js'))
    for (const name of names) {
      const text = await readFile(new URL(name, src), 'utf8')
      assert.ok(!/subtle/i.test(text), name)
      assert.ok(!/\bcrypto\b(?!\.getRandomValues\()/i.test(text), name)
    }
  },
  async 'encoder_core.js never includes typed array tags, dates, bignums or UUIDs'() {
    for (const text of ['BigUint64Array', 'toISOString', 'getTime', 'Temporal', 'fromHex'])
      assert.equal(await exports_with('encoder_core', text), '', text)
  },
}


//////////////////////////////////////////////////////
// Elements: only define.js defines tags, so a class costs nothing unless it is used, and nothing else has any of them

const element_only = name => bundle(`import { ${name} } from './src/elements/${MODULE_OF[name]}.js'; globalThis.x=[${name}]`)
const element_bundle = (...names) => bundle(names.map(name =>
  `import { ${name} } from './src/elements/${MODULE_OF[name]}.js'; customElements.define('my-${name.toLowerCase()}', ${name})`).join('\n'))
const MODULE_OF = {
  HexCore: 'hex_core', DiagCore: 'diag_core', TableCore: 'table_core', InputCore: 'input_core',
  Hex: 'hex', Diag: 'diag', Table: 'table', Edit: 'edit', Input: 'input', Details: 'details', Scan: 'scan',
  Link: 'link', Linker: 'linker', find_near: 'near', elements_with: 'with',
}
const ELEMENTS = {
  HexCore: 11600, DiagCore: 14900, TableCore: 14200, InputCore: 7150,
  Hex: 32400, Diag: 30000, Table: 33800, Edit: 52500, Input: 25200, Details: 24400, Scan: 51600,
  Link: 25000, Linker: 16800, find_near: 260, elements_with: 645,
}
const CORES = Object.keys(ELEMENTS).filter(name => name.endsWith('Core'))
// feature -> [text in the bundle, the only elements with it]
const ELEMENT_FEATURES = {
  'links': ['cbor-select', ['Hex', 'Diag', 'Table', 'Edit', 'Input', 'Details', 'Scan', 'Link', 'Linker']],
  'names of tags': ['COSE_', ['Hex', 'Diag', 'Table', 'Edit', 'Input', 'Details', 'Scan', 'Link', 'Linker']],
  'loading URLs': ['fetch(', ['Hex', 'Diag', 'Table', 'Edit', 'Input', 'Details', 'Scan', 'Link', 'Linker']],
  'arrow keys': ['Arrow', ['Hex', 'Diag', 'Table', 'Edit', 'Input', 'Details', 'Scan', 'Link']],
  'a tooltip or help': ['showPopover', ['Hex', 'Table', 'Edit', 'Scan']],
  'saving a file': ['createObjectURL', ['Hex', 'Table', 'Edit', 'Scan']],
  'samples': ['"samples"', ['Input', 'Scan']],
  'following link:': ['.querySelectorAll(', ['Hex', 'Diag', 'Table', 'Edit', 'Input', 'Details', 'Scan', 'Link', 'Linker', 'find_near']],
  'encoding': ['TextEncoder', ['Edit']],
  'reading values': ['surrogate', ['Edit']],
  'defining tags': ['customElements.define(', ['elements_with']],
}
export const elements = {
  ...Object.fromEntries(Object.entries(ELEMENTS).map(([name, budget]) => [
    `${name} <= ${budget} B`, async () => under((await element_only(name)).length, budget, name)])),
  async 'two elements share what they have in common'() {
    under((await element_bundle('HexCore', 'DiagCore')).length, 18300, 'HexCore and DiagCore')
    under((await element_bundle('Hex', 'Diag')).length, 39800, 'Hex and Diag')
  },
  ...Object.fromEntries(Object.entries(ELEMENT_FEATURES).map(([feature, [text, names]]) =>
    [`${feature}: ${names.length ? `only in ${names.join(', ')}` : 'never'}`, async () => {
      const has = await Promise.all(Object.keys(ELEMENTS).map(async name => (await element_only(name)).replaceAll('\\u2026', '…').includes(text) ? [name] : []))
      assert.equal(has.flat().sort().join(), [...names].sort().join())
    }])),
  async 'importing one -core element from a module that exports them all brings in only that one'() {
    const all = CORES.map(name => `export { ${name} } from './src/elements/${MODULE_OF[name]}.js'`).join('\n')
    for (const name of CORES) {
      const code = await bundle(`import { ${name} } from './all_cores.js'; globalThis.x=[${name}]`, true, { './all_cores.js': all })
      under(code.length, (await element_only(name)).length + 5, name) // minified names may differ a little
    }
  },
  async 'every module is exported, and only define.js has side effects'() {
    const { exports, sideEffects, dependencies, peerDependencies } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
    const inner = ['bytes_text', 'core', 'edit_ops', 'help', 'linked', 'save', 'scan_rows'], names = files.filter(f => f.startsWith('elements/'))
    assert.equal(names.join(), [...Object.values(MODULE_OF), 'define', ...inner].map(name => `elements/${name}.js`).sort().join())
    for (const name of names) assert.equal(exports[`./${name}`]?.default, inner.includes(name.slice(9, -3)) ? undefined : `./src/${name}`)
    assert.equal(sideEffects.join(), './src/elements/define.js')
    assert.equal(Object.keys({ ...dependencies, ...peerDependencies }).length, 0)
  },
  async 'nothing outside src/elements imports an element, and no module a package'() {
    for (const f of files) for (const [, name] of (await readFile(new URL(f, src), 'utf8')).matchAll(/^(?:import|export)\b[^'"(=]*['"]([^'"]*)['"]/gm)) {
      assert.ok(name.startsWith('.'), `${f}: ${name}`)
      assert.ok(f.startsWith('elements/') || !name.includes('elements/'), `${f}: ${name}`)
    }
  },
  async 'an import that is not used leaves nothing behind'() {
    for (const f of files) if (f.startsWith('elements/') && !f.endsWith('/define.js'))
      assert.equal(await bundle(`import * as unused from './src/${f}'`), '', f)
  },
  async 'define.js is kept, as it has side effects'() {
    const code = await bundle(`import './src/elements/define.js'`)
    assert.ok(code.includes('customElements.define('))
  },
}


//////////////////////////////////////////////////////
// Pointed imports against the whole

export const comparisons = {
  async 'w_int is under a quarter of encode, also with encode_with'() {
    for (const module of ['encoder_core', 'encoder'])
      under(await size_of(module, 'w_int', 'encode_with'), await size_of(module, 'encode') / 4, `${module} w_int`)
  },
  async 'a hand-composed message is under half of encode'() {
    const size = await size_of('encoder_core', 'w_int', 'w_text', 'w_bytes', 'w_map', 'encode_with')
    under(size, await size_of('encoder_core', 'encode') / 2, 'w_int, w_text, w_bytes, w_map and encode_with')
  },
  async 'reading a known shape is under 1110 B'() {
    const size = await size_of('decoder_core', 'cbor_cursor', 'r_tag', 'rh_arr', 'r_map', 'r_int', 'r_bytes', 'r_skip', 'r_end')
    under(size, 1110, 'reading atoms for a COSE message')
  },
  async 'shared atoms cost the same from either encoder'() {
    for (const name of Object.keys(encoder_core))
      if (encoder_core[name] === encoder[name])
        assert.equal(await size_of('encoder', name), await size_of('encoder_core', name), name)
  },
  async 'tag encoders cost the same from encoder.js and tags.js'() {
    for (const name of Object.keys(COMMON_ENCODER))
      assert.equal(await size_of('encoder', name), await size_of('tags', name), name)
  },
  async 'reading atoms cost the same from either decoder'() {
    for (const name of Object.keys(decoder_core))
      assert.equal(await size_of('decoder', name), await size_of('decoder_core', name), name)
  },
  async 'through index.js costs the same as from each module'() {
    for (const [used, module, name] of [
      ['encode', 'encoder', 'encode'], ['decode', 'decoder', 'decode'],
      ['encoder.w_int', 'encoder_core', 'w_int'], ['decoder.r_int', 'decoder_core', 'r_int'],
      ['tags.rtag_uri', 'tags', 'rtag_uri'], ['diag.diag', 'decode_diag', 'diag'],
      ['encoder_streams.aiter_encode_items', 'encoder_streams', 'aiter_encode_items'],
      ['decoder_streams.iter_docs', 'decoder_streams', 'iter_docs'],
    ]) {
      const code = await bundle(`import { ${used.split('.')[0]} } from './src/index.js'; globalThis.x=[${used}]`)
      under(code.length, await size_of(module, name) + 5, used) // minified names may differ a little
    }
  },
}


//////////////////////////////////////////////////////
// Bundles still work: nothing that is needed was marked as pure and dropped

const run = code => new Function('globalThis', `${code}\nreturn globalThis.x`)({})
const VALUE = { a: [1, -1.5, 'ü', null], b: new Map([[Uint8Array.of(1), 2n]]) }
export const still_works = {
  async 'w_int'() {
    const [encode_with, w_int] = run(await bundle_of('encoder_core', 'encode_with', 'w_int'))
    assert.bytes(encode_with(w_int, 1000), '1903e8')
  },
  async 'w_text, at a cursor of its own'() {
    const [w_text, WCursor] = run(await bundle_of('encoder_core', 'w_text', 'WCursor')), c = new WCursor(new Uint8Array())
    w_text(c, 'ü'); w_text(c, 'abc')
    assert.bytes(c.u8.subarray(0, c.i), '62c3bc63616263')
  },
  async 'w_float'() {
    const [encode_with, w_float] = run(await bundle_of('encoder_core', 'encode_with', 'w_float'))
    assert.bytes(encode_with(w_float, 1.1), 'fb3ff199999999999a')
  },
  async 'encode, from both encoders'() {
    for (const module of ['encoder_core', 'encoder']) {
      const [encode] = run(await bundle_of(module, 'encode'))
      assert.bytes(encode(VALUE), assert.hex(MODULES[module].encode(VALUE)), module)
    }
  },
  // `this` of a plain call is then the global object, which has an `open` in browsers
  async 'readers in a classic script do not call window.open'() {
    const code = await bundle(`import { cbor_cursor, r_any, r_any_std } from './src/decoder.js'
      globalThis.x = [r_any, r_any_std].map(fn => u8 => fn(cbor_cursor(u8)))`)
    const own = Object.getOwnPropertyDescriptor(globalThis, 'open')
    Object.defineProperty(globalThis, 'open', { value: () => assert.fail('called'), configurable: true, writable: true })
    try { for (const fn of run(code)) assert.expect(fn(Uint8Array.of(0x81, 0x81, 1)), [[1]]) }
    finally { own ? Object.defineProperty(globalThis, 'open', own) : delete globalThis.open }
  },
  // in a process of its own, as freezing can't be undone
  'decode, when Object.prototype is frozen'() {
    const code = `Object.freeze(Object.prototype)
      const { decode, encode } = await import(${JSON.stringify(new URL('../src/index.js', import.meta.url).href)})
      const names = Object.getOwnPropertyNames(Object.prototype).filter(k => '__proto__' !== k)
      const o = decode(encode([Object.fromEntries(names.map((k, i) => [k, i]))]))[0]
      if (names.some((k, i) => !Object.hasOwn(o, k) || i !== o[k])) throw new Error('other values')
      console.log(names.length)`
    const { exitCode, stdout, stderr } = Bun.spawnSync([process.execPath, '-e', code])
    assert.equal(exitCode, 0, `${stderr}`)
    assert.ok(+`${stdout}` > 5)
  },
  // the same, as by `node --disable-proto=delete`: then '__proto__' is not in every object
  'decode, when Object.prototype has no __proto__'() {
    const code = `delete Object.prototype.__proto__
      const { decode } = await import(${JSON.stringify(new URL('../src/index.js', import.meta.url).href)})
      console.log(decode(Uint8Array.fromHex('a1695f5f70726f746f5f5fa0')) instanceof Map)`
    const { exitCode, stdout, stderr } = Bun.spawnSync([process.execPath, '-e', code])
    assert.equal(exitCode, 0, `${stderr}`)
    assert.equal(`${stdout}`.trim(), 'true')
  },
  async 'by_tag with both tables, through r_any_std'() {
    const [read] = run(await bundle(`
      import { cbor_cursor, r_any_std } from './src/decoder_core.js'
      import { by_tag, lut_basic, lut_typed_array } from './src/tags.js'
      globalThis.x = [u8 => r_any_std.with({ tag: by_tag(lut_basic, lut_typed_array) })(cbor_cursor(u8))]`))
    const [date, url, set, floats] = read(encoder.encode(
      [new Date(1500), new URL('http://a.example/'), new Set([1]), Float32Array.of(1.5, -2)]))
    assert.equal(+date, 1500)
    assert.equal(url.href, 'http://a.example/')
    assert.ok(set instanceof Set && set.has(1))
    assert.equal(floats.join(), '1.5,-2')
  },
  async 'COSE messages, from separate bundles'() {
    const alg = { id: -1, sign: (key, data) => data, verify: (key, sig, data) => assert.hex(sig) === assert.hex(data) }
    for (const [module, create, verify] of [
      ['tag_17_COSE_Mac0', 'cose_mac0', 'cose_verify_mac0'], ['tag_18_COSE_Sign1', 'cose_sign1', 'cose_verify1']]) {
      const [make] = run(await bundle_of(module, create)), [check] = run(await bundle_of(module, verify))
      const { verified } = await check(alg, null, await make(alg, null, Uint8Array.of(1, 2)))
      assert.expect(verified, Uint8Array.of(1, 2))
    }
  },
  async 'COSE_Encrypt0, from separate bundles'() {
    const alg = { id: 1, iv_length: 12, encrypt: (key, data) => data, decrypt: (key, data) => data }
    const [make] = run(await bundle_of('tag_16_COSE_Encrypt0', 'cose_encrypt0')), [open] = run(await bundle_of('tag_16_COSE_Encrypt0', 'cose_decrypt0'))
    const { verified, unprotected } = await open(alg, null, await make(alg, null, Uint8Array.of(1, 2)))
    assert.expect(verified, Uint8Array.of(1, 2))
    assert.equal(unprotected.get(5).length, 12)
  },
  async 'CWT claims, from separate bundles'() {
    const [write] = run(await bundle_of('tag_61_CWT', 'cwt_payload')), [read] = run(await bundle_of('tag_61_CWT', 'cwt_claims'))
    const u8 = write({ iss: 'me', exp: 2, others: [['a', 1]] })
    assert.expect(read(u8, { now: 1 }), { iss: 'me', exp: 2, others: new Map([['a', 1]]) })
    assert.equal(assert.throws(() => read(u8, { now: 2 })).name, 'CWT_ExpiredError')
  },
  async 'COSE_Key, from separate bundles'() {
    const jwk = { kty: 'oct', k: 'AQID' }, options = { secret: true }
    const [write] = run(await bundle_of('cose_key', 'cose_key_from_jwk'))
    const u8 = write(jwk, options)
    for (const name of ['jwk_from_cose_key', 'jwks_from_cose_key_set']) {
      const [read] = run(await bundle_of('cose_key', name)), z = decoder.default(u8), is_set = name.includes('jwks')
      assert.expect([read(is_set ? [z] : z, options)].flat()[0].jwk, jwk)
      assert.throws(() => read(is_set ? [z] : z))
    }
  },
  async 'diag'() {
    const u8 = encoder_core.encode(VALUE)
    const [diag] = run(await bundle_of('decode_diag', 'diag'))
    assert.equal(diag(u8), decode_diag.diag(u8))
  },
  async 'decode'() {
    const u8 = encoder.encode(VALUE)
    const [decode_map] = run(await bundle_of('decoder', 'default'))
    assert.expect(decode_map(u8), decoder.default(u8))
    const [decode_with, r_any] = run(await bundle_of('decoder', 'decode_with', 'r_any'))
    assert.expect(decode_with(r_any, u8), decoder.default(u8))
  },
}
