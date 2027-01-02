// Serves _site/ with Caddy, and builds the pages again when something in site/, docs/ or src/ changes.
// `mise run site:serve`, or on another port: `PORT=8081 mise run site:serve`
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

/** Starts Caddy for the folder `dir`, and gives its process. */
export const caddy = (dir, port) => spawn('caddy', ['run', '--adapter', 'caddyfile', '--config', resolve(import.meta.dirname, 'Caddyfile')], {
  env: {...process.env, PORT: port, SITE_DIR: dir, SITE_TMP: resolve(tmpdir(), 'cbor-atoms-site-caddy')},
  stdio: 'inherit',
})

/** Whether nothing listens there. Caddy itself doesn't say: with another Caddy there, they would share the port, and take turns. */
const is_free = port => new Promise(ok => {
  let server = createServer().once('error', () => ok(false)).listen({port, host: '127.0.0.1', exclusive: true}, () => server.close(() => ok(true)))
})

if (import.meta.main) {
  const { build, watch, OUT } = await import('./build.mjs') // needs bun, unlike the above
  let port = process.env.PORT ?? '8080'
  if (!await is_free(port)) {
    console.error(`Port ${port} is taken. Choose another: PORT=8081 mise run site:serve`)
    process.exit(1)
  }
  await build()
  watch()
  let server = caddy(OUT, port)
  server.on('exit', code => process.exit(code ?? 0))
  for (let signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill())
  console.log(`http://localhost:${port}/js-cbor-atoms/`)
}
