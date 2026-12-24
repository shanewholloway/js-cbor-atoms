// Tree-shaking tests: `bun scripts/test-shake.mjs [filter]`
import { run } from '../test/harness.js'
import * as suite from '../test/all_shake.js'

const { fail } = await run(suite, { filter: process.argv[2] })
if (fail) process.exitCode = 1
