// Tests of the elements in browsers: `node scripts/test-browser.mjs [filter]` runs /test/elements.html in Chrome (or
// Chromium) and Firefox, headless, one after the other. The page sends its results back to the server here, so
// this needs nothing to drive a browser with.
//
// For another browser: `--serve` only prints the address, waits for one report, and gives its result.
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'

const TIMEOUT = 120_000
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' }
const root = realpathSync(resolve(import.meta.dirname, '..'))
const args = process.argv.slice(2), filter = args.find(a => !a.startsWith('--'))

/** By name, the programs to try, and their arguments for a profile in `dir`. */
const BROWSERS = {
  chrome: [['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'],
    dir => ['--headless=new', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--window-size=1400,1000']],
  firefox: [['firefox'], dir => ['--headless', '--no-remote', '--profile', dir]],
}

let on_results = _res => {}
const server = createServer(async (req, res) => {
  if ('POST' === req.method && '/results' === req.url) {
    on_results(JSON.parse((await Array.fromAsync(req)).join('')))
    return res.end()
  }
  try {
    let path = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname))
    if (!path.startsWith(root + sep)) throw new Error('outside of the repository')
    let body = readFileSync(path)
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(body)
  } catch { res.writeHead(404).end() }
})
await new Promise(ok => server.listen(0, args.includes('--serve') ? '0.0.0.0' : '127.0.0.1', ok))
const url = `http://127.0.0.1:${server.address().port}/test/elements.html?report${filter ? `&filter=${encodeURIComponent(filter)}` : ''}`

const results = () => Promise.race([
  new Promise(ok => { on_results = ok }),
  new Promise((_, fail) => setTimeout(fail, TIMEOUT, new Error('no results in time')).unref()),
])

async function run_in(name) {
  let [programs, args_of] = BROWSERS[name], dir = mkdtempSync(join(tmpdir(), `cbor-atoms-${name}-`)), child
  try {
    let res = results()
    res.catch(() => {}) // handled below, unless no program starts
    for (let program of programs) {
      let started = spawn(program, [...args_of(dir), url], { stdio: 'ignore', detached: true })
      if (await new Promise(ok => started.once('spawn', () => ok(true)).once('error', () => ok(false)))) { child = started; break }
    }
    if (!child) throw new Error(`not installed; tried ${programs.join(', ')}`)
    return await res
  } finally {
    if (child) {
      let gone = new Promise(ok => child.once('exit', ok))
      try { process.kill(-child.pid) } catch {} // it and the processes it started
      await gone
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
  }
}

if (args.includes('--serve')) console.log(url)
for (let name of args.includes('--serve') ? [''] : Object.keys(BROWSERS)) {
  try {
    let { pass, fail, log } = name ? await run_in(name) : await results()
    if (fail || !pass) {
      console.log(log)
      process.exitCode = 1
    }
    console.log(`${name || 'browser'}: ${pass} passed, ${fail} failed`)
  } catch (err) {
    console.error(`${name || 'browser'}: ${err.message}`)
    process.exitCode = 1
  }
}
server.close()
server.closeAllConnections()
