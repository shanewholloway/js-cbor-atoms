// Tests of the elements in the browsers of this machine: `node scripts/test-browser.mjs [filter]` runs
// /test/elements.html in Chrome (or Chromium), Firefox and WebKitGTK, side by side, and never in a window that anyone sees.
// With --browser=chrome, firefox or webkit, it is only in that one.
// The page sends its results back to the server here, so this needs nothing to drive a browser with. One that is missing
// counts as a failure. `mise run test:browser` runs this on another machine, if it can: see test-browser-docker.mjs.
//
// For another browser: `--serve` only prints the address, waits for one report, and gives its result.
import { spawn } from 'node:child_process'
import { globSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'

const TIMEOUT = 480_000 // WebKitGTK 2.54 takes 3 minutes: it is slow to edit in a long table
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' }
const root = realpathSync(resolve(import.meta.dirname, '..'))
const { values: { browser, serve }, positionals: [filter] } = parseArgs({ allowPositionals: true, options: { browser: { type: 'string' }, serve: { type: 'boolean' } } })

/** By name, the programs to try, and their arguments for a profile in `dir`. */
const BROWSERS = {
  chrome: { programs: ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'],
    args_of: dir => ['--headless=new', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--window-size=1400,1000'] },
  firefox: { programs: ['firefox', 'firefox-esr'], args_of: dir => ['--headless', '--no-remote', '--profile', dir] },
  // The small browser that comes with WebKitGTK. It can't do without a display, so it gets one that nobody sees
  webkit: { programs: globSync('/usr/lib/*/webkit2gtk-4.1/MiniBrowser'), args_of: () => ['--private', '--geometry=1400x1000'],
    needs_display: true, install: 'it is in the package libwebkit2gtk-4.1-0 of Debian and Ubuntu' },
}
const names = Object.keys(BROWSERS).filter(name => name === (browser ?? name))
if (!names.length) throw new Error(`--browser is one of ${Object.keys(BROWSERS).join(', ')}`)

// Not `once`: a second Ctrl-C would then end this before all is cleaned up
const signals = new Promise((_, fail) => { for (let signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => fail(new Error('stopped'))) })
signals.catch(() => {}) // for whoever waits for it
const late = (ms, why) => new Promise((_, fail) => setTimeout(() => fail(new Error(why)), ms).unref())

const reports = new Map // by the name of a browser, what takes its results
const server = createServer(async (req, res) => {
  if ('POST' === req.method && req.url.startsWith('/results/')) {
    // A browser may end while it sends them: that is a failure of this browser, as `results` then rejects
    let body = Array.fromAsync(req).then(parts => JSON.parse(parts.join(''))).catch(err => { throw new Error(`its results are cut off or malformed: ${err.message}`) })
    reports.get(req.url.slice(9))?.(body)
    await body.catch(() => {})
    return res.end()
  }
  try {
    let path = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname))
    if (!path.startsWith(root + sep)) throw new Error('outside of the repository')
    let body = readFileSync(path)
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(body)
  } catch { res.writeHead(404).end() }
})
await new Promise(ok => server.listen(0, serve ? '0.0.0.0' : '127.0.0.1', ok))
const url_for = name => `http://127.0.0.1:${server.address().port}/test/elements.html?report=${name}${filter ? `&filter=${encodeURIComponent(filter)}` : ''}`
const results = name => new Promise(ok => reports.set(name, ok))

/** Starts a program in a process group of its own, or gives nothing if it isn't installed. */
async function start(program, args, options) {
  let child = spawn(program, args, { stdio: 'ignore', detached: true, ...options })
  child.ended = new Promise(ok => child.once('exit', ok))
  return await new Promise(ok => child.once('spawn', () => ok(true)).once('error', () => ok(false))) ? child : undefined
}

/** Stops it and the processes it started, and waits until all are gone. */
async function stop(child) {
  for (let i = 0; i < 100; i++) {
    try { process.kill(-child.pid, 0 === i ? 'SIGTERM' : 50 === i ? 'SIGKILL' : 0) } catch { break } // none are left
    await new Promise(ok => setTimeout(ok, 100))
  }
  await child.ended
}

/** What a program says its version is. */
async function version_of(program, env) {
  let child = await start(program, ['--version'], { env, stdio: ['ignore', 'pipe', 'ignore'] }), text = ''
  if (!child) return
  child.stdout.setEncoding('utf8').on('data', s => { text += s })
  await Promise.race([new Promise(ok => child.once('close', ok)), signals, late(20_000, 'does not say its version')]).finally(() => stop(child))
  return text.trim()
}

/** A display that only exists in memory, and its number. */
async function virtual_display() {
  let child = await start('Xvfb', ['-displayfd', '3', '-screen', '0', '1400x1000x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] })
  if (!child) throw new Error('needs Xvfb, which is not installed')
  let number = new Promise(ok => child.stdio[3].once('data', ok).once('close', () => ok('')))
  number = `${await Promise.race([number, signals, late(20_000, '')]).catch(() => '')}`.trim()
  if (number) return { child, number }
  await stop(child)
  throw new Error('Xvfb does not start')
}

async function run_in(name) {
  let { programs, args_of, needs_display, install } = BROWSERS[name], dir = mkdtempSync(join(tmpdir(), `cbor-atoms-${name}-`)), display, child
  try {
    // No way to the desktop of who runs this, also for what a browser starts when it crashes: not by X11, nor by Wayland, whose
    // default is a socket in XDG_RUNTIME_DIR, nor by D-Bus to a browser that is open there. And none of its files
    let { DISPLAY, WAYLAND_DISPLAY, WAYLAND_SOCKET, ...env } = process.env
    Object.assign(env, { DBUS_SESSION_BUS_ADDRESS: 'disabled:', NO_AT_BRIDGE: '1', MOZ_CRASHREPORTER_DISABLE: '1',
      XDG_RUNTIME_DIR: dir, XDG_CONFIG_HOME: dir, XDG_CACHE_HOME: dir, XDG_DATA_HOME: dir })
    if (needs_display) {
      display = await virtual_display()
      Object.assign(env, { DISPLAY: `:${display.number}`, GDK_BACKEND: 'x11' })
    }
    let program, version
    for (program of programs) if (undefined !== (version = await version_of(program, env))) break
    if (undefined === version) throw new Error(`not installed; ${install ?? `tried ${programs.join(', ')}`}`)

    let res = results(name), t0 = performance.now()
    child = await start(program, [...args_of(dir), url_for(name)], { env })
    let ended = child.ended.then(() => { throw new Error('it ended before its tests did') })
    return { version, ...await Promise.race([res, ended, signals, late(TIMEOUT, 'no results in time')]), seconds: (performance.now() - t0) / 1000 }
  } finally {
    if (child) await stop(child)
    if (display) await stop(display.child)
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
  }
}

async function report(name, running) {
  try {
    let { pass, fail, log, version, seconds } = await running
    if (fail || !pass) {
      console.log(log.split('\n').filter(line => !/^(✓|$)/.test(line)).join('\n')) // only what failed, and how many
      process.exitCode = 1
    }
    console.log(`${name}: ${pass} passed, ${fail} failed${version ? `, in ${seconds.toFixed()} s, by ${version}` : ''}`)
  } catch (err) {
    console.error(`${name}: ${err.message}`)
    process.exitCode = 1
  }
}

if (serve) {
  console.log(url_for(''))
  await report('browser', Promise.race([results(''), signals, late(TIMEOUT, 'no results in time')]))
} else await Promise.all(names.map(name => report(name, run_in(name))))
server.close()
server.closeAllConnections()
