// Checks, then times each library in a process of its own, one after the other, and writes
// results/results.json and results/RESULTS.html. See README.md for the options.
import { spawnSync, execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import os from 'node:os'
import { LIBS, QUICK, without_paths } from './libs/index.js'
import { SETS, QUICK_SETS } from './data.js'
import { report, size_failures } from './report.js'

const date = new Date().toISOString() // before the sizes, which take a while

const RUNTIMES = {
  node: ['node'],
  bun: ['bun'],
  // allow-ffi, for the native code of cbor-x
  deno: ['deno', 'run', '--no-prompt', '--allow-read', '--allow-env', '--allow-sys', '--allow-ffi'],
}

const {values: opt} = parseArgs({options: {
  quick: {type: 'boolean', default: false},
  lib: {type: 'string'}, // all, or in quick mode a few
  data: {type: 'string'},
  runtime: {type: 'string', default: 'node'},
  cpus: {type: 'string'}, // as for `taskset -c`, on Linux
  out: {type: 'string', default: 'results'},
}})
/** The names in a list with commas, all of which must be in `known`. */
const names = (s, known) => s.split(',').map(name => {
  if (known.includes(name)) return name
  console.error(`unknown: ${name}; use any of ${known.join(', ')}`)
  process.exit(1)
})
const all = Object.keys(LIBS)
const libs = names(opt.lib ?? (opt.quick ? QUICK : all).join(), all)
const sets = names(opt.data ?? (opt.quick ? QUICK_SETS : SETS).join(), SETS)
const runtimes = names(opt.runtime, Object.keys(RUNTIMES))

const cwd = import.meta.dirname

/** Runs a script to its end, and returns the JSON that it prints. */
function run(cmd, script, args) {
  if (opt.cpus) cmd = ['taskset', '-c', opt.cpus, ...cmd]
  let {status, signal, error, stdout, stderr} = spawnSync(cmd[0], [...cmd.slice(1), script, ...args],
    {cwd, encoding: 'utf8', maxBuffer: 2**26, timeout: 600_000})
  if (0 !== status) throw new Error(`${script} ${args[0]}: ${error ?? signal ?? stderr}`)
  return JSON.parse(stdout)
}

const git = (...args) => execFileSync('git', args, {cwd, encoding: 'utf8'}).trim()
const version_of = lib => JSON.parse(readFileSync(new URL(`./node_modules/${lib}/package.json`, import.meta.url))).version
const {dependencies} = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)))

// Only the sizes need bun: without it, the rest goes on
let sizes = {}, code = {}
try { ({sizes, code} = run(['bun'], 'size.js', [`--data=${sets}`, ...libs])) }
catch (err) { sizes = {error: err.message}; console.error(without_paths(err.message)); process.exitCode = 1 }
for (let [name, error] of size_failures(sizes, code)) {
  console.error(`size of ${name}: ${error}`)
  process.exitCode = 1
}

/** More about the CPU than node knows, from `lscpu`: nothing where there is none, as on a Mac. */
function cpu_details() {
  const lscpu = (...args) => execFileSync('lscpu', args, {encoding: 'utf8', env: {...process.env, LC_ALL: 'C'}})
  try {
    let text = lscpu(), cores = lscpu('-p=CORE,SOCKET').split('\n').filter(line => /^\d/.test(line))
    return {cores: new Set(cores).size, max_mhz: +/^CPU max MHz: +([\d.]+)/m.exec(text)?.[1] || undefined, l3: /^L3 cache: +([^(\n]*\w)/m.exec(text)?.[1]}
  } catch { return {} }
}

const results = {
  date, quick: opt.quick,
  machine: {cpu: os.cpus()[0].model, threads: os.cpus().length, ...cpu_details(), memory: os.totalmem(), free: os.freemem(),
    os: `${os.type()} ${os.release()} ${os.arch()}`, load: os.loadavg()[0], cpus: opt.cpus},
  release: version_of('cbor-atoms'), // that the commit in `versions` is of, or comes after
  versions: {
    'cbor-atoms': process.env.CBOR_ATOMS_VERSION // from docker.js, as its image has no git
      ?? git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain', '--untracked-files=all', '../src', '../package.json') && ', with changes'),
    ...Object.fromEntries(Object.keys(dependencies).filter(name => 'cbor-atoms' !== name).map(name => [name, version_of(name)])),
  },
  libs, sets, runtimes: {},
  sizes, code,
}

for (let runtime of runtimes) {
  let cmd = RUNTIMES[runtime], at = results.runtimes[runtime] = {libs: {}}, todo = {}
  const failed = (name, err) => {
    at.libs[name] = {error: err.message}
    console.error(err.message)
    process.exitCode = 1
  }
  try { at.version = execFileSync(cmd[0], ['--version'], {encoding: 'utf8'}).match(/\d+\.\d+\.\d+/)[0] }
  catch (err) {
    for (let name of libs) at.libs[name] = {error: `no ${runtime}: ${err.message}`}
    console.error(err.message)
    process.exitCode = 1
    continue
  }
  for (let name of libs) {
    console.error(`${runtime} ${name}, check`)
    try {
      let checked = at.libs[name] = run(cmd, 'check.js', [name, ...sets])
      let tasks = sets.flatMap(set => ['encode', 'decode'].filter(
        direction => checked.sets[set][direction]?.startsWith('ok')).map(direction => `${direction}:${set}`))
      if (tasks.length) todo[name] = tasks
      checked.times = {}
    } catch (err) { failed(name, err) }
  }

  // In rounds, not all of a library at once: what else the machine does comes and goes. That only
  // ever makes it slower, so the fastest round counts. `rounds` has the median of each.
  for (let round = 1, last = opt.quick ? 2 : 3; round <= last; round++)
    for (let [name, tasks] of Object.entries(todo)) {
      console.error(`${runtime} ${name}, round ${round} of ${last}`)
      try {
        let times = run(cmd, 'bench.js', [...opt.quick ? ['--quick'] : [], name, ...tasks])
        for (let [task, t] of Object.entries(times)) {
          let best = at.libs[name].times[task], rounds = [...best?.rounds ?? [], t.ms]
          at.libs[name].times[task] = {...best?.ms <= t.ms ? best : t, rounds}
        }
      } catch (err) {
        failed(name, err)
        delete todo[name]
      }
    }
}

results.ended = new Date().toISOString()

const out = new URL(`${opt.out}/`, import.meta.url)
mkdirSync(out, {recursive: true})
writeFileSync(new URL('results.json', out), without_paths(JSON.stringify(results, null, 1)))
writeFileSync(new URL('RESULTS.html', out), report(results))
console.log(`wrote ${opt.out}/RESULTS.html and results.json`)
