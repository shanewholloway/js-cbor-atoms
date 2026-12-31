// Runs run.js on other machines, each a context of Docker, all at once: `node docker.js --quick`.
// Packs the library, builds the image of ./Dockerfile on each, which tries the package first, and writes what
// run.js gives to results/<box>/. See README.md for the options.
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pack } from '../scripts/test-pack.mjs'

const NAME = 'cbor-atoms-bench' // of the image, and of the container: so there is one run at a time on a box
// removes itself at its end, whatever happens here; and never pulls an image of that name from elsewhere
const RUN = ['run', '--rm', '--init', '--pull', 'never', '--network', 'none', '--name', NAME]
const BUSY = 10 // % of all CPUs of a box in use by others

const {values: {box, ref, out, cpus, ...rest}} = parseArgs({options: {
  box: {type: 'string', default: 'hsvr-1,hsvr-2,hsvr-3'}, // names from `docker context ls`
  ref: {type: 'string'}, // of git, for the library; the checkout by default
  out: {type: 'string', default: 'results'},
  cpus: {type: 'string'}, // two that are on different cores by default
  // for run.js
  quick: {type: 'boolean'}, lib: {type: 'string'}, data: {type: 'string'}, runtime: {type: 'string'},
}})
const args = Object.entries(rest).map(([name, v]) => true === v ? `--${name}` : `--${name}=${v}`)

const root = resolve(import.meta.dirname, '..')
const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8', stdio: 'pipe'}).trim()

// A box keeps a history of builds: without this it has the URL of the repository and the commit, and with full
// paths as arguments of the build, those too
const HERE = {cwd: root, env: {...process.env, BUILDX_GIT_INFO: 'false'}}

let stopped = false
const running = new Set() // functions that stop what runs on a box

/**
 * Runs docker for a box to its end, and returns what it prints. `log` gets each line of stderr as it comes.
 * Detached, as else Ctrl-C would stop it before we can remove the container.
 */
function docker(box, args, log) {
  if (stopped) throw new Error('stopped')
  let child = spawn('docker', ['--context', box, ...args], {...HERE, stdio: ['ignore', 'pipe', 'pipe'], detached: true})
  let stdout = [], stderr = '', line = ''
  child.stdout.on('data', u8 => stdout.push(u8))
  child.stderr.setEncoding('utf8').on('data', s => {
    stderr += s
    let lines = (line + s).split('\n')
    line = lines.pop()
    if (log) lines.forEach(log)
  })
  const halt = () => 'run' === args[0] ? remove(box, child) : child.kill()
  running.add(halt)
  return new Promise((ok, fail) => child.on('error', fail).on('close', status => {
    running.delete(halt)
    ok({status, stdout: Buffer.concat(stdout), stderr})
  }))
}

/** The same, for what has to work: throws the end of what it printed, if it doesn't. */
async function docker_ok(box, ...args) {
  let {status, stdout, stderr} = await docker(box, args)
  if (0 !== status) throw new Error(stderr.trim().split('\n').slice(-20).join('\n'))
  return stdout.toString().trim()
}

/**
 * Stops `docker run`, and removes its container. More than once, as a box may still be making it; and
 * without waiting for `docker run`, which can hang when its container goes away before it started.
 */
async function remove(box, child) {
  child.kill('SIGKILL')
  let status
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise(ok => setTimeout(ok, 1000))
    status = await new Promise(ok => spawn('docker', ['--context', box, 'rm', '--force', NAME], {stdio: 'ignore', detached: true}).on('close', ok))
  }
  if (status) console.error(`${box}: could not remove its container ${NAME}`)
}

for (let signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => {
  if (!stopped) console.error('stopping, and removing the containers')
  stopped = true
  process.exitCode = 130
  for (let halt of running) halt()
  running.clear()
})

/** The last two cores, by one CPU of each, as `2,3`; and how busy all CPUs are, in %, over two seconds. */
async function look(box, image) {
  let text = await docker_ok(box, ...RUN, image, 'sh', '-c',
    'lscpu -p=CPU,CORE,SOCKET; head -1 /proc/stat; sleep 2; head -1 /proc/stat')
  let cores = new Map(), stat = []
  for (let line of text.split('\n'))
    if (/^\d/.test(line)) {
      let [cpu, ...core] = line.split(',')
      if (!cores.has(core.join())) cores.set(core.join(), cpu)
    } else if (line.startsWith('cpu')) stat.push(line.split(/\s+/).slice(1).map(Number))
  let d = stat[1].map((n, i) => n - stat[0][i]), total = d.reduce((a, b) => a + b)
  return {cpus: [...cores.values()].slice(-2).join(), busy: 100 * (1 - (d[3] + d[4]) / total)} // idle, and waiting for a disk
}

async function bench(box, to, lib, version, builds) {
  const log = s => console.error(`${box}: ${s}`)
  if (await docker_ok(box, 'ps', '--all', '--quiet', '--filter', `name=^${NAME}$`))
    throw new Error(`busy: it has a container ${NAME}, of another run`)

  log('build, and try the package')
  let id = join(lib, `${box}.id`)
  await docker_ok(box, 'build', '--iidfile', id, '--progress=plain', '--provenance=false', '--tag', NAME, '--file', 'benchmarks/Dockerfile',
    '--build-context', `lib=${lib}`, ...builds, '.')

  // By its id from here on, not by its tag: if another run builds in between, that fails rather than time its code
  let image = readFileSync(id, 'utf8')
  let found = await look(box, image)
  if (found.busy > BUSY) throw new Error(`busy: ${found.busy.toFixed()}% of its CPUs are in use`)

  let on = cpus ?? found.cpus
  // Its files come through stdout, so that the container can always remove itself
  let {status, stdout} = await docker(box, [...RUN, '--cpuset-cpus', on, '--env', `CBOR_ATOMS_VERSION=${version}`, image, 'sh', '-c',
    'node run.js "$@" >/dev/null; status=$?; [ -d results ] && tar -C results -c results.json RESULTS.html; exit $status', 'sh', `--cpus=${on}`, ...args],
    log)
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
  let tools = readFileSync(join(root, 'mise.toml'), 'utf8')
  let builds = ['node', 'bun', 'deno', 'pnpm'].flatMap(name =>
    ['--build-arg', `${name.toUpperCase()}=${tools.match(new RegExp(`^${name} = "(.+)"`, 'm'))[1]}`])
  pack(tmp, ref)
  await Promise.all([...new Set(box.split(','))].map(box => {
    let to = resolve(import.meta.dirname, out, box)
    return bench(box, to, tmp, version, builds).catch(err => failed(err, box, to))
  }))
} catch (err) { failed(err) }
finally { rmSync(tmp, {recursive: true}) }
