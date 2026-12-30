// Every group under node:test, in one process: `node [--watch] scripts/test-node.mjs [--quick]`
// The test:node, test:deno and test:bun tasks run test-node/*.mjs instead, in parallel.
import process from 'node:process'
import { describe, it } from 'node:test'
import { quick, register } from '../test/harness.js'
import * as suite from '../test/all.js'
register(process.argv.includes('--quick') ? quick(suite) : suite, { describe, it })
