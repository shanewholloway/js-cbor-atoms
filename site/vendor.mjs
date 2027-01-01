// Fills _site/vendor/ with what the pages need from others, from site/node_modules. Only CodeMirror comes from a CDN.
import * as fs from 'node:fs'
import { dirname, resolve } from 'node:path'

const HERE = import.meta.dirname, NM = resolve(HERE, 'node_modules')

/** Bundles, and gives the files that went in. */
async function bundle(options) {
  let res = await Bun.build({target: 'browser', format: 'esm', minify: true, metafile: true, ...options})
  if (!res.success) throw new AggregateError(res.logs, 'vendor')
  return Object.keys(res.metafile.inputs).map(file => resolve(file))
}

/** An entry that isn't on disk, for `bundle`. */
const virtual = code => ({entrypoints: [resolve(HERE, 'entry.js')], files: {[resolve(HERE, 'entry.js')]: code}})

/** The folder of the package that has `file`, or undefined for a file of ours. */
const package_of = file => /^.*\/node_modules\/(?:@[^/]+\/)?[^/]+/.exec(fs.existsSync(file) ? fs.realpathSync(file) : file)?.[0]

/** The license of every package that is in vendor/, if only in part. */
function licenses(files) {
  return [...new Set(files.map(package_of).filter(dir => dir))].map(dir => {
    let {name, version, license} = JSON.parse(fs.readFileSync(resolve(dir, 'package.json'), 'utf8'))
    let texts = fs.readdirSync(dir).filter(file => /^(licen[sc]e|notice)/i.test(file)).map(file => fs.readFileSync(resolve(dir, file), 'utf8').trim())
    return `${name} ${version}, ${license}\n\n${texts.join('\n\n')}`
  }).sort().join(`\n\n${'-'.repeat(80)}\n\n`) + '\n'
}

/**
 * @param {string} out
 * @param {string[]} components of Web Awesome, by their tags without `wa-`
 */
export async function vendor(out, components) {
  // skipped when nothing it depends on has changed
  let now = Bun.hash([components.join(), ...['pnpm-lock.yaml', 'vendor.mjs'].map(file => fs.readFileSync(resolve(HERE, file), 'utf8'))].join('\n')).toString(16)
  let stamp = resolve(out, 'stamp.txt')
  if (fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === now) return
  fs.rmSync(out, {recursive: true, force: true})
  fs.mkdirSync(out, {recursive: true})

  // lit, with every entry it has, as `lit/` in the import map; what these share is in chunks
  let lit = resolve(NM, 'lit'), wa = resolve(NM, '@awesome.me/webawesome/dist')
  let entries = Object.keys(JSON.parse(fs.readFileSync(resolve(lit, 'package.json'), 'utf8')).exports)
    .filter(name => !name.includes('polyfill')).map(name => resolve(lit, '.' === name ? 'index.js' : name))
  let used = await Promise.all([
    bundle({entrypoints: entries, root: lit, splitting: true, outdir: resolve(out, 'lit'), naming: {entry: '[dir]/[name].[ext]', chunk: 'chunks/[name]-[hash].[ext]'}}),
    bundle({entrypoints: [resolve(wa, 'styles/webawesome.css')], outdir: out}),
    // with that same lit, by the import map
    bundle({...virtual(components.map(name => `import ${JSON.stringify(resolve(wa, `components/${name}/${name}.js`))}`).join('\n')),
      external: ['lit', 'lit/*'], outdir: out, naming: 'webawesome.js'}),
    bundle({...virtual(`export { minify } from ${JSON.stringify(resolve(NM, 'terser/main.js'))}`), outdir: out, naming: 'terser.js'}),
  ])

  let rollup = resolve(NM, '@rollup/browser/dist/es'), lexer = resolve(NM, 'es-module-lexer'), font = resolve(NM, '@fontsource-variable/martian-mono/files/martian-mono-latin-wdth-normal.woff2')
  for (let [from, to] of [
    [resolve(rollup, 'rollup.browser.js'), 'rollup/rollup.browser.js'],
    [resolve(rollup, 'bindings_wasm_bg.wasm'), 'rollup/bindings_wasm_bg.wasm'], // beside the .js, which looks for it there
    [resolve(lexer, 'dist/lexer.minimal.js'), 'es-module-lexer.js'],
    [font, 'martian-mono.woff2'],
  ]) {
    fs.mkdirSync(dirname(resolve(out, to)), {recursive: true})
    fs.copyFileSync(from, resolve(out, to))
  }
  fs.writeFileSync(resolve(out, 'LICENSES.txt'), licenses([...used.flat(), rollup, lexer, font]))
  fs.writeFileSync(stamp, now)
}
