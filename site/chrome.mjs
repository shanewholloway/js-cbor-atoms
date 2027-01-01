// Drives headless Chrome by its DevTools protocol, for check.mjs, without a dependency.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

export const sleep = ms => new Promise(ok => setTimeout(ok, ms))

/** Starts Chrome, or the program in CHROME, with a profile of its own that `close` removes. */
export async function chrome() {
  let profile = mkdtempSync(resolve(tmpdir(), 'cbor-atoms-chrome-')), port_file = resolve(profile, 'DevToolsActivePort')
  let process_ = spawn(process.env.CHROME ?? 'google-chrome',
    ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], {stdio: 'ignore'})
  let gone = new Promise(ok => { process_.once('exit', ok); process_.once('error', ok) }), failed = false
  gone.then(() => failed = true)
  for (let i = 0; !existsSync(port_file) || !readFileSync(port_file, 'utf8').includes('\n'); i++) {
    if (failed || i > 150) throw new Error('Chrome did not start: give its path in CHROME')
    await sleep(100)
  }
  let base = `http://127.0.0.1:${readFileSync(port_file, 'utf8').split('\n')[0]}`

  /** A new tab: `send` a command, `on` an event, `run` an expression in the page. */
  async function tab() {
    let {webSocketDebuggerUrl, id} = await (await fetch(`${base}/json/new?about:blank`, {method: 'PUT'})).json()
    let socket = new WebSocket(webSocketDebuggerUrl), last = 0, waiting = new Map, listeners = []
    await new Promise((ok, no) => { socket.onopen = ok; socket.onerror = no })
    socket.onmessage = ({data}) => {
      let {id, method, params, result, error} = JSON.parse(data)
      if (method) for (let [name, fn] of listeners) { if (name === method) fn(params) }
      if (id) waiting.get(id)(error ? Promise.reject(new Error(error.message)) : result), waiting.delete(id)
    }
    const send = (method, params={}) => new Promise(ok => {
      waiting.set(++last, ok)
      socket.send(JSON.stringify({id: last, method, params}))
    })
    return {
      send,
      on: (name, fn) => listeners.push([name, fn]),
      async run(expression) {
        let {result, exceptionDetails: bad} = await send('Runtime.evaluate', {expression, replMode: true, awaitPromise: true, returnByValue: true})
        if (bad) throw new Error(bad.exception?.description ?? bad.text)
        return result.value
      },
      close: () => fetch(`${base}/json/close/${id}`),
    }
  }
  return {tab, async close() {
    process_.kill()
    await gone
    rmSync(profile, {recursive: true, force: true, maxRetries: 5})
  }}
}
