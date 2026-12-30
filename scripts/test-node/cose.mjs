import { describe, it } from 'node:test'
import { register } from '../../test/harness.js'
import * as suite from '../../test/groups/cose.js'
register(suite, { describe, it })
