// node:test -- also runs under `deno test` and `bun test` (node:test compat).
import { describe, it } from 'node:test'
import { register } from '../test/harness.js'
import * as suite from '../test/all.js'
register(suite, { describe, it })
