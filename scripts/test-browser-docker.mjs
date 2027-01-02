// Tests of the elements in Chromium, Firefox and WebKitGTK, by the image of ../test/Dockerfile: `node scripts/test-browser-docker.mjs
// [filter]` takes the first box that answers, has no benchmark, and isn't busy. If there is none, or with --local, it runs
// test-browser.mjs on this machine, without the image. With --box=…, such as --box=default for Docker on this machine, it is there or nowhere.
// With --browser=chrome, firefox or webkit, it is only in that one, by an image with no other.
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { BENCH, BOXES, BUSY, LOAD, TESTS, busy_of, docker, docker_ok, has_container, root, stopped, version_of } from './docker.mjs'

// ms for a box to answer in, to measure its load, to build the image, which may be the first time, and to run the tests
const ANSWER = 5000, MEASURE = 60_000, BUILD = 900_000, TEST = 600_000
const {values: {box, browser, local}, positionals: filter} = parseArgs({allowPositionals: true, options: {
  box: {type: 'string'}, // as of bench:docker
  browser: {type: 'string'},
  local: {type: 'boolean'},
}})
const BROWSERS = ['chrome', 'firefox', 'webkit'], browsers = BROWSERS.filter(name => name === (browser ?? name))
if (!browsers.length) throw new Error(`--browser is one of ${BROWSERS.join(', ')}`)
const IMAGE = browser ? `${TESTS}-${browser}` : TESTS
const args = browser ? [`--browser=${browser}`, ...filter] : filter // of test-browser.mjs

// Another run, as from another worktree, may be on the same box: neither touches the container of the other.
// Without a network, and it removes itself at its end, also when the connection is lost
const RUN = ['run', '--rm', '--init', '--network', 'none', '--name', `${TESTS}-${randomBytes(4).toString('hex')}`]
const MY_IMAGE = ['--pull', 'never'] // not one of that name from elsewhere

/** What the tests need, as git knows it, with what isn't committed yet. */
function files() {
  let names = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', 'src', 'test', 'examples', 'scripts/test-browser.mjs'], {cwd: root, encoding: 'utf8'})
  // one that ends with a / is another repository, of which git knows no more
  let found = [...new Set(names.split('\0'))].filter(name => name && !name.endsWith('/') && existsSync(join(root, name)))
  return execFileSync('tar', ['-c', '--owner=0', '--group=0', '--numeric-owner', '--null', '--files-from=-'], {cwd: root, input: found.join('\0'), maxBuffer: 2**28})
}

/** Why a box can't be used, or empty. @type {(box: string) => Promise<string>} */
const why_not = box => has_container(box, BENCH, ANSWER).then(has => has ? 'a benchmark runs there' : '', () => 'does not answer')
const no_bench = async box => { let why = await why_not(box); if (why) throw new Error(why) }

/** Throws if a benchmark runs on a box, or anything else. Also before the build, which is work too. */
async function check(box) {
  let busy = busy_of(await docker_ok(box, [...RUN, 'busybox', 'sh', '-c', LOAD], {limit: MEASURE}))
  if (busy > BUSY) throw new Error(`busy: ${busy.toFixed()}% of its CPUs are in use`)
  await no_bench(box)
}

/** Runs the tests there. Throws if it can't, which is not when they fail. */
async function test(box) {
  let is_shared = 'default' !== box
  if (is_shared) await check(box)
  console.log(`${box}: build`)
  await docker_ok(box, ['build', '--progress=plain', '--provenance=false', '--tag', IMAGE, '--build-arg', `BROWSER=${browser ?? ''}`, '--build-arg', `NODE=${version_of('node')}`,
    '--build-arg', `MONTH=${new Date().toISOString().slice(0, 7)}`, '-'], {input: readFileSync(join(root, 'test/Dockerfile')), limit: BUILD})
  if (is_shared) await no_bench(box) // the first build takes a while
  console.log(`${box}: test`)
  // all through stderr, which comes line by line
  let reports = [], is_pass = line => /: [1-9]\d* passed, 0 failed/.test(line), log = line => { console.log(line); if (/^(chrome|firefox|webkit): /.test(line)) reports.push(line) }
  let {status} = await docker(box, [...RUN, ...MY_IMAGE, '--interactive', '--shm-size', '1g', IMAGE, 'sh', '-c',
    'tar -x && exec node scripts/test-browser.mjs "$@" >&2', 'sh', ...args], {input: files(), log, limit: TEST}).catch(err => {
    if (reports.every(is_pass)) throw err
    console.log(`${box}: ${err.message}`) // but a browser has failed already, so another box must not hide that
    return {status: null}
  })
  if (!reports.length) throw new Error('no results')
  let passed = new Set(reports.filter(is_pass).map(line => line.split(':')[0]))
  if (0 === status && browsers.length === passed.size) return
  console.log(`${box}: failed`)
  process.exitCode = 1
}

let is_done = false, names = local ? [] : (box ?? BOXES).split(',')
// All at once, as each may take a while not to answer; then the first that is free
let answers = names.map(name => 'default' === name ? '' : why_not(name))
for (let [i, name] of names.entries()) {
  try {
    let why = await answers[i]
    if (why) throw new Error(why)
    await test(name)
    is_done = true
  }
  catch (err) { if (!stopped) console.log(`${name}: ${err.message}`) }
  if (is_done || stopped) break
}
if (!is_done && !stopped) {
  if (box) process.exitCode = 1
  else {
    console.log('On this machine')
    let child = spawn(process.execPath, [join(import.meta.dirname, 'test-browser.mjs'), ...args], {stdio: 'inherit'})
    for (let signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal)) // it cleans up, and then ends
    process.exitCode = await new Promise(ok => child.on('close', ok)) ?? 1
  }
}
