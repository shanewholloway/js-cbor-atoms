// Generate types/*.d.ts from the JSDoc in the plain-JS sources, using bun.
// Type errors fail the build and leave types/ empty.
//
// Bun.build also bundles the JS; without an `outdir` that stays in memory, so
// only the declarations are written.
import { rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))

// Bun reads existing types/*.d.ts as inputs; stale ones corrupt the new output
await rm('types', { recursive: true, force: true })

const { outputs } = await Bun.build({
  entrypoints: ['./src/index.js', './src/encoder_core.js', './src/encoder.js', './src/encoder_streams.js', './src/decoder_core.js', './src/decoder_streams.js', './src/decoder.js', './src/decode_diag.js', './src/tags.js', './src/cose/tag_16_COSE_Encrypt0.js', './src/cose/tag_17_COSE_Mac0.js', './src/cose/tag_18_COSE_Sign1.js', './src/cose/tag_61_CWT.js', './src/cose/cose_key.js', './src/elements/diag.js', './src/elements/diag_core.js', './src/elements/hex.js', './src/elements/hex_core.js', './src/elements/table.js', './src/elements/table_core.js', './src/elements/edit.js', './src/elements/details.js', './src/elements/input.js', './src/elements/input_core.js', './src/elements/scan.js', './src/elements/with.js', './src/elements/define.js', './src/elements/link.js', './src/elements/linker.js', './src/elements/near.js'],
  root: './src', // else bun may choose the parent, and write types/src/
  dts: true,
})

const decls = outputs.filter(o => o.kind === 'declaration')
if (!decls.length) throw new Error('bun generated no declarations')
for (const o of decls) {
  await Bun.write(`types/${o.path}`, o)
  console.log(`types/${o.path}`)
}
