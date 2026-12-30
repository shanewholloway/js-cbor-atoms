// Framework-free runner: `node|deno run|bun scripts/test-plain.mjs [--quick] [--group=name] [filter]`
// --quick skips the slow tests; --group runs one of test/groups/*.js
import { quick, run } from '../test/harness.js'

const args = globalThis.Deno?.args ?? globalThis.process?.argv.slice(2) ?? []
const group = args.find(a => a.startsWith('--group='))?.slice(8)
const suite = await import(group ? `../test/groups/${group}.js` : '../test/all.js')
const { fail } = await run(args.includes('--quick') ? quick(suite) : suite, { filter: args.find(a => !a.startsWith('--')) })
if (fail) {
  if (globalThis.Deno) Deno.exit(1)
  else globalThis.process.exitCode = 1
}
