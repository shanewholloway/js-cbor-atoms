// Property-based tests: `node|deno run|bun scripts/test-props.mjs [filter]`
// FC_SEED replays a failure; FC_RUNS sets the number of runs per property.
import process from 'node:process'
import * as fc from 'fast-check'
import { run } from '../test/harness.js'
import * as suite from '../test/all_props.js'

const { FC_SEED, FC_RUNS } = process.env
fc.configureGlobal({
  numRuns: FC_RUNS ? Number(FC_RUNS) : 300,
  ...(FC_SEED && { seed: Number(FC_SEED) }),
})

const { fail } = await run(suite, { filter: process.argv[2] })
if (fail) process.exitCode = 1
