// Checks the package as npm would install it: `node scripts/test-pack.mjs` packs this checkout, installs the
// tarball in an empty project, imports every entry of its `exports` in node, bun and deno, and type-checks that.
//
// In the image of benchmarks/Dockerfile, with a tarball and a new folder that keeps the project:
// `node test-pack.mjs cbor-atoms.tgz project`. It needs no network, as the library has no dependencies.
//
// The elements need lit, an optional peer. First every other entry is tried without it, as most people have it. Then
// all of them with the lit of this checkout, if that is there; in the image it is not.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')

/** Runs a program to its end; what it prints is shown only if it fails. */
function run(cwd, cmd, ...args) {
  try { return execFileSync(cmd, args, {cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 2**28}) }
  catch (err) { throw new Error(`${cmd} ${args.join(' ')}: ${`${err.stderr ?? ''}${err.stdout ?? ''}` || err.message}`) }
}

/** Lit, as `mise run deps` installs it. A link to it finds its own dependencies too. */
const LIT = join(root, 'node_modules/lit')
function link_lit(dir) {
  mkdirSync(join(dir, 'node_modules'), {recursive: true})
  symlinkSync(realpathSync(LIT), join(dir, 'node_modules/lit'), 'dir')
}

/** What `npm pack` reads, and `prepack`, which writes types/. */
const PACKED = ['package.json', 'README.md', 'LICENSE', '.gitignore', 'tsconfig.json', 'docs', 'src', 'scripts']

/**
 * Packs this checkout, or a git ref of it, as `cbor-atoms.tgz` in the folder `dir`. From a copy, so
 * that the checkout stays as it is.
 */
export function pack(dir, ref) {
  let copy = join(dir, 'copy'), tar = join(dir, 'copy.tar')
  mkdirSync(copy)
  if (ref) {
    run(root, 'git', 'archive', '-o', tar, ref)
    run(copy, 'tar', '-xf', tar)
  } else for (let name of PACKED) cpSync(join(root, name), join(copy, name), {recursive: true})
  if (existsSync(LIT)) link_lit(copy) // for the types of the elements; npm does not pack it
  run(copy, 'npm', 'pack', '--pack-destination', dir)
  rmSync(copy, {recursive: true})
  rmSync(tar, {force: true})
  let tgz = join(dir, 'cbor-atoms.tgz')
  renameSync(join(dir, readdirSync(dir).find(name => name.endsWith('.tgz'))), tgz)
  return tgz
}

/** Installs the tarball in a new project in the folder `dir`, and tries it. Throws if anything is wrong. */
export function smoke(tgz, dir) {
  mkdirSync(dir, {recursive: true})
  writeFileSync(join(dir, 'package.json'), '{"private": true, "type": "module"}')
  run(dir, 'npm', 'install', '--offline', '--no-audit', '--no-fund', resolve(tgz))

  let {exports} = JSON.parse(readFileSync(join(dir, 'node_modules/cbor-atoms/package.json'), 'utf8'))
  let entries = Object.keys(exports).map(name => 'cbor-atoms' + name.slice(1))
  let others = entries.filter(name => !name.includes('/elements/'))
  if (existsSync(join(dir, 'node_modules/lit'))) throw new Error('lit was installed, though it is optional')
  try_entries(dir, others)
  if (others.length === entries.length || !existsSync(LIT)) return others.length
  link_lit(dir)
  try_entries(dir, entries)
  return entries.length
}

/** Imports the entries in each runtime, and checks their types. */
function try_entries(dir, entries) {
  // The same file for the types and for every runtime. Each module is used, or a runtime may leave out its import.
  writeFileSync(join(dir, 'smoke.ts'), `import { encode, decode } from 'cbor-atoms'
${entries.map((name, i) => `import * as m${i} from '${name}'${name.endsWith('.json') ? " with { type: 'json' }" : ''}`).join('\n')}

for (let m of [${entries.map((_, i) => `m${i}`)}]) if (!Object.keys(m).length) throw new Error('an empty module')
const u8: Uint8Array = encode({a: [1, true]}), hex: string = u8.toHex(), json = JSON.stringify(decode(u8))
if (!hex.endsWith('a161618201f5') || '{"a":[1,true]}' !== json) throw new Error(\`\${hex} \${json}\`)
`)
  // all that is shipped, not only what smoke.ts uses: by default, errors inside a package are left out
  run(dir, 'bun', 'check', '--strict', '--skipLibCheck', 'false', '--module', 'nodenext', '--moduleResolution', 'nodenext', '--lib', 'esnext,dom,dom.iterable', 'smoke.ts')
  run(dir, 'node', 'smoke.ts')
  run(dir, 'bun', 'smoke.ts')
  run(dir, 'deno', 'run', '--no-prompt', '--no-check', 'smoke.ts')
}

if (import.meta.main) {
  // Ctrl-C ends the program that runs, and then the folder is removed as after any failure
  for (let signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exitCode = 130)
  let [tgz, dir] = process.argv.slice(2), tmp = mkdtempSync(join(tmpdir(), 'cbor-atoms-pack-'))
  try {
    if (!tgz && !existsSync(LIT)) throw new Error('lit is missing: `mise run deps` installs it')
    let n = smoke(tgz ?? pack(tmp), dir ?? join(tmp, 'project'))
    console.log(`ok: the package installs, and its ${n} entries work in node, bun and deno, with their types${existsSync(LIT) ? '' : '; without lit, so not the elements'}`)
  } catch (err) {
    console.error(err.message)
    process.exitCode = 1
  } finally { rmSync(tmp, {recursive: true}) }
}
