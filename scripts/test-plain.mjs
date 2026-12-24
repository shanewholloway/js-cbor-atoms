// Framework-free runner: `node|deno run|bun scripts/test-plain.mjs [filter]`
import { run } from '../test/harness.js'
import * as suite from '../test/all.js'

const args = globalThis.Deno?.args ?? globalThis.process?.argv.slice(2) ?? []
const { fail } = await run(suite, { filter: args[0] })
if (fail) {
  if (globalThis.Deno) Deno.exit(1)
  else globalThis.process.exitCode = 1
}
