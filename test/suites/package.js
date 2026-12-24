// The package entry point loads and exposes both halves of the library.
import * as assert from '../assert.js'

// Each full module re-exports its parts as-is, apart from what it replaces
const supersets = [
  ['encoder', 'encoder_core', ['obj_types', 'by_typenames', 'encode', 'default']],
  ['decoder', 'decoder_core', []],
  ['decoder', 'decoder_coll', []],
]
export const parts = Object.fromEntries(supersets.map(([name, part_name, replaced]) =>
  [`${name}.js includes all of ${part_name}.js`, async () => {
    const part = await import(`../../src/${part_name}.js`)
    const full = await import(`../../src/${name}.js`)
    for (const k of Object.keys(part))
      assert.equal(full[k] === part[k], !replaced.includes(k), k)
  }]))

export const entry_point = {
  async 'index.js loads'() { await import('../../src/index.js') },
  async 'index.js exports encode and decode namespaces'() {
    const m = await import('../../src/index.js')
    assert.ok(m.encode && typeof m.encode.int === 'function', 'missing encode namespace')
    assert.equal(m.encode.encode, (await import('../../src/encoder.js')).encode,
      'encode should be encoder.js')
    assert.ok(m.decode && typeof m.decode === 'object', 'missing decode namespace')
  },
}
