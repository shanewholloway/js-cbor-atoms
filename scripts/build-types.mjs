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
  entrypoints: ['./src/index.js', './src/encoder_core.js', './src/encoder.js', './src/decoder_atoms.js', './src/decoder_core.js', './src/decoder_coll.js', './src/decoder.js'],
  dts: true,
})

const decls = outputs.filter(o => o.kind === 'declaration')
if (!decls.length) throw new Error('bun generated no declarations')
for (const o of decls) {
  await Bun.write(`types/${o.path}`, o)
  console.log(`types/${o.path}`)
}
