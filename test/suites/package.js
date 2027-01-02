// The package entry point loads and exposes both halves of the library.
import * as assert from '../assert.js'

// Each full module re-exports its parts as-is, apart from what it replaces
const supersets = [
  ['encoder', 'encoder_core', ['obj_types', 'by_typenames', 'encode', 'default']],
  ['decoder', 'decoder_core', []],
]
export const parts = Object.fromEntries(supersets.map(([name, part_name, replaced]) =>
  [`${name}.js includes all of ${part_name}.js`, async () => {
    const part = await import(`../../src/${part_name}.js`)
    const full = await import(`../../src/${name}.js`)
    for (const k of Object.keys(part))
      assert.equal(full[k] === part[k], !replaced.includes(k), k)
  }]))

export const separate = {
  async 'decoder_streams.js is only on its own'() {
    const names = Object.keys(await import('../../src/decoder_streams.js'))
    assert.equal(names.sort().join(), 'iter_atoms,iter_docs')
    const { encoder, decoder } = await import('../../src/index.js')
    for (const m of [encoder, decoder, await import('../../src/decoder_core.js')])
      for (const k of names) assert.ok(!(k in m), k)
  },
}

export const separate_encoder = {
  async 'encoder_streams.js is only on its own'() {
    const names = Object.keys(await import('../../src/encoder_streams.js'))
    assert.equal(names.sort().join(), 'WRopeCursor,aiter_encode_items,default,encode_rope,encode_rope_with')
    const { encoder } = await import('../../src/index.js')
    for (const k of names) if (k !== 'default') assert.ok(!(k in encoder), k)
  },
}

export const entry_point = {
  async 'index.js loads'() { await import('../../src/index.js') },
  async 'index.js exports encode and decode, and each module but COSE as a namespace'() {
    const m = await import('../../src/index.js')
    const modules = {
      encoder: await import('../../src/encoder.js'),
      encoder_streams: await import('../../src/encoder_streams.js'),
      decoder: await import('../../src/decoder.js'),
      decoder_streams: await import('../../src/decoder_streams.js'),
      diag: await import('../../src/decode_diag.js'),
      tags: await import('../../src/tags.js'),
    }
    assert.equal(Object.keys(m).sort().join(), ['encode', 'decode', ...Object.keys(modules)].sort().join())
    for (const [name, ns] of Object.entries(modules)) assert.ok(m[name] === ns, name)
    assert.ok(m.encode === modules.encoder.encode, 'encode should be of encoder.js')
    assert.ok(m.decode === modules.decoder.decode, 'decode should be of decoder.js')
  },
}

// They are tested in a browser, by ../elements.js
export const elements = {
  async 'the elements load without a page, as on a server, and define no tag'() {
    const classes = {}
    for (const name of ['details', 'diag', 'diag_core', 'edit', 'hex', 'hex_core', 'input', 'input_core', 'link', 'linker', 'near', 'scan', 'table', 'table_core', 'with'])
      Object.assign(classes, await import(`../../src/elements/${name}.js`))
    assert.equal(Object.keys(classes).filter(name => /^[A-Z][a-z]/.test(name)).sort().join(), 'Details,Diag,DiagCore,Edit,Hex,HexCore,Input,InputCore,Link,Linker,Scan,Table,TableCore')
    const { elements_with, Hex, Scan } = classes, my = elements_with({ Hex, Scan })
    assert.ok(my.Hex.prototype instanceof Hex && my.Scan.parts.Hex === my.Hex && Scan.parts.Hex === Hex)
    if (globalThis.customElements) assert.ok(!customElements.getName(Hex))
    else await import('../../src/elements/define.js') // in a page, it throws without names
  },
}
