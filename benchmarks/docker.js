// Runs run.js on other machines, each a context of Docker, all at once: `node docker.js --quick`.
// Packs the library, builds the image of ./Dockerfile on each, which tries the package first, and writes what
// run.js gives to results/<box>/. See README.md for the options.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { BENCH as NAME, BOXES, BUSY, LOAD, TESTS, busy_of, docker, docker_ok, has_container, root, stopped, version_of } from '../scripts/docker.mjs'
import { pack } from '../scripts/test-pack.mjs'

// removes itself at its end, whatever happens here; and never pulls an image of that name from elsewhere
const RUN = ['run', '--rm', '--init', '--pull', 'never', '--network', 'none', '--name', NAME]

const {values: {box, ref, out, cpus, ...rest}} = parseArgs({options: {
  box: {type: 'string', default: BOXES},
  ref: {type: 'string'}, // of git, for the library; the checkout by default
  out: {type: 'string', default: 'results'},
  cpus: {type: 'string'}, // two that are on different cores by default
  // for run.js
  quick: {type: 'boolean'}, lib: {type: 'string'}, data: {type: 'string'}, runtime: {type: 'string'},
}})
const args = Object.entries(rest).map(([name, v]) => true === v ? `--${name}` : `--${name}=${v}`)

const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8', stdio: 'pipe'}).trim()

/** Waits while tests run on a box, as they take a few minutes, but not after `end`. They leave a box alone that has our container. */
async function no_tests(box, log, end = Date.now() + 300_000) {
  for (let i = 0; await has_container(box, TESTS); i++) {
    if (!i) log('wait for the tests that run there')
    if (Date.now() > end) throw new Error('busy: tests still run on it after 5 minutes')
    await new Promise(ok => setTimeout(ok, 5000))
  }
}

/** The last two cores, by one CPU of each, as `2,3`; and how busy all CPUs are, in %, over two seconds. */
async function look(box, image) {
  let text = await docker_ok(box, [...RUN, image, 'sh', '-c', `lscpu -p=CPU,CORE,SOCKET; ${LOAD}`])
  let cores = new Map
  for (let line of text.split('\n'))
    if (/^\d/.test(line)) {
      let [cpu, ...core] = line.split(',')
      if (!cores.has(core.join())) cores.set(core.join(), cpu)
    }
  return {cpus: [...cores.values()].slice(-2).join(), busy: busy_of(text)}
}

async function bench(box, to, lib, version, builds) {
  const log = s => console.error(`${box}: ${s}`)
  if (await has_container(box, NAME))
    throw new Error(`busy: it has a container ${NAME}, of another run`)
  await no_tests(box, log)

  log('build, and try the package')
  let id = join(lib, `${box}.id`)
  await docker_ok(box, ['build', '--iidfile', id, '--progress=plain', '--provenance=false', '--tag', NAME, '--file', 'benchmarks/Dockerfile',
    '--build-context', `lib=${lib}`, ...builds, '.'])

  // By its id from here on, not by its tag: if another run builds in between, that fails rather than time its code
  let image = readFileSync(id, 'utf8')
  let found, end = Date.now() + 300_000
  do {
    await no_tests(box, log, end)
    found = await look(box, image)
  } while (await has_container(box, TESTS)) // Since then. Tests could still begin before our container does, in less than a second
  if (found.busy > BUSY) throw new Error(`busy: ${found.busy.toFixed()}% of its CPUs are in use`)

  let on = cpus ?? found.cpus
  // Its files come through stdout, so that the container can always remove itself
  let {status, stdout} = await docker(box, [...RUN, '--cpuset-cpus', on, '--env', `CBOR_ATOMS_VERSION=${version}`, image, 'sh', '-c',
    'node run.js "$@" >/dev/null; status=$?; [ -d results ] && tar -C results -c results.json RESULTS.html; exit $status', 'sh', `--cpus=${on}`, ...args],
    {log})
  if (stopped) throw new Error('stopped')
  if (!stdout.length) throw new Error('no results')
  mkdirSync(to, {recursive: true})
  execFileSync('tar', ['-x', '-C', to, 'results.json', 'RESULTS.html'], {input: stdout})
  log(`wrote ${out}/${box}/${status ? ', with errors, see above' : ''}`)
  if (status) process.exitCode = 1
}

const tmp = mkdtempSync(join(tmpdir(), `${NAME}-`))
const failed = (err, box, to) => {
  if (stopped) return
  let other = /^docker: .*(Conflict|No such image)/.test(err.message) // docker's own words are longer
  console.error((box ? `${box}: ` : '') + (other ? 'busy: another run began on it' : err.message))
  if (to && existsSync(join(to, 'results.json'))) console.error(`${box}: ${out}/${box}/ still has the results of an earlier run`)
  process.exitCode = 1
}
try {
  let version = git('rev-parse', '--short', '--verify', `${ref ?? 'HEAD'}^{commit}`)
    + (!ref && git('status', '--porcelain', '--untracked-files=all', 'src', 'package.json') ? ', with changes' : '')
  let builds = ['node', 'bun', 'deno', 'pnpm'].flatMap(name =>
    ['--build-arg', `${name.toUpperCase()}=${version_of(name)}`])
  pack(tmp, ref)
  await Promise.all([...new Set(box.split(','))].map(box => {
    let to = resolve(import.meta.dirname, out, box)
    return bench(box, to, tmp, version, builds).catch(err => failed(err, box, to))
  }))
} catch (err) { failed(err) }
finally { rmSync(tmp, {recursive: true}) }
