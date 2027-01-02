// Runs things on other machines, each a context of Docker, for bench:docker and test:browser. These share the boxes:
// benchmarks come first, so tests go elsewhere, and a benchmark that finds tests waits until they are done.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const BOXES = 'hsvr-1,hsvr-2,hsvr-3' // names from `docker context ls`
export const BENCH = 'cbor-atoms-bench' // the image, and its container: so there is one run at a time on a box
export const TESTS = 'cbor-atoms-browser' // the image; each container has a name of its own, which begins with this
export const BUSY = 10 // % of all CPUs of a box in use by others

export const root = resolve(import.meta.dirname, '..')

/** The version of a tool in mise.toml. @param {string} name */
export const version_of = name => readFileSync(resolve(root, 'mise.toml'), 'utf8').match(new RegExp(`^${name} = "(.+)"`, 'm'))[1]

// A box keeps a history of builds: without this it has the URL of the repository and the commit, and with full
// paths as arguments of the build, those too
const HERE = {cwd: root, env: {...process.env, BUILDX_GIT_INFO: 'false'}}

export let stopped = false
const running = new Set() // functions that stop what runs on a box

/**
 * Runs docker for a box to its end, and returns what it prints. `log` gets each line of stderr as it comes, `input` is for
 * its stdin, and after `limit` ms it is given up, without leaving a container.
 * Detached, as else Ctrl-C would stop it before we can remove the container.
 */
export function docker(box, args, {log, input, limit} = {}) {
  if (stopped) throw new Error('stopped')
  let child = spawn('docker', ['--context', box, ...args], {...HERE, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'], detached: true})
  let stdout = [], stderr = '', line = ''
  child.stdout.on('data', u8 => stdout.push(u8))
  child.stderr.setEncoding('utf8').on('data', s => {
    stderr += s
    let lines = (line + s).split('\n')
    line = lines.pop()
    if (log) for (let it of lines) log(it)
  })
  child.stdin?.on('error', () => {}).end(input) // when it ends early, its status says so
  const halt = () => 'run' === args[0] ? remove(box, child, args[args.indexOf('--name') + 1]) : child.kill()
  running.add(halt)
  return new Promise((ok, fail) => {
    let is_late = false
    let timer = limit && setTimeout(async () => {
      is_late = true
      running.delete(halt)
      await halt()
      fail(new Error(`docker ${args[0]} took more than ${limit / 1000} s`))
    }, limit)
    child.on('error', fail).on('close', async status => {
      if (is_late) return
      clearTimeout(timer)
      // without a status, someone stopped docker, but not the container
      if (running.delete(halt) && null === status) await halt()
      ok({status, stdout: Buffer.concat(stdout), stderr})
    })
  })
}

/** The same, for what has to work: throws the end of what it printed, if it doesn't. */
export async function docker_ok(box, args, options) {
  let {status, stdout, stderr} = await docker(box, args, options)
  if (0 !== status) throw new Error(stderr.trim().split('\n').slice(-20).join('\n'))
  return stdout.toString().trim()
}

/**
 * Stops `docker run`, and removes its container. More than once, as a box may still be making it; and
 * without waiting for `docker run`, which can hang when its container goes away before it started.
 */
async function remove(box, child, name) {
  child.kill('SIGKILL')
  let status
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise(ok => setTimeout(ok, 1000))
    status = await new Promise(ok => spawn('docker', ['--context', box, 'rm', '--force', name], {stdio: 'ignore', detached: true, timeout: 10_000}).on('close', ok))
  }
  if (0 !== status) console.error(`${box}: could not remove its container ${name}`)
}

for (let signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => {
  if (!stopped) console.error('stopping, and removing the containers')
  stopped = true
  process.exitCode = 130
  for (let halt of running) halt()
  running.clear()
})

/** Whether a box has containers with this name, or for `TESTS`, with one that begins with it. */
export const has_container = async (box, name, limit) =>
  !!await docker_ok(box, ['ps', '--all', '--quiet', '--filter', `name=^${name}${TESTS === name ? '-' : '$'}`], {limit})

/** What a container runs to measure how busy a box is, for `busy_of`. */
export const LOAD = 'head -1 /proc/stat; sleep 2; head -1 /proc/stat'
/** How busy all CPUs are, in %, by what `LOAD` printed. @param {string} text */
export function busy_of(text) {
  let [a, b] = text.split('\n').filter(line => line.startsWith('cpu')).map(line => line.split(/\s+/).slice(1).map(Number))
  let d = b.map((n, i) => n - a[i]), total = d.reduce((a, b) => a + b)
  return 100 * (1 - (d[3] + d[4]) / total) // idle, and waiting for a disk
}
