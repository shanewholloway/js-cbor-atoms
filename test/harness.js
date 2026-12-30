// Portable test harness -- zero dependencies, plain ES modules.
//
// A *suite* is any object whose own enumerable entries are tests:
//   - function value  -> a test (sync or async, takes no arguments)
//   - object value    -> a nested suite (module namespaces work too)
//   - anything else   -> ignored
// (So suite modules should export only tests; keep helpers unexported.)
// A test function carrying a truthy `.skip` (use `skip(reason, fn)`) is skipped.
//
// That shape maps directly onto every describe/it style framework:
//   register(suite, { describe, it })   // node:test, bun:test
// or can be run with no framework at all:
//   await run(suite)                     // node, deno, bun, browsers


/** Mark a test as skipped, keeping it visible in reports. */
export function skip(reason, fn = () => {}) {
  const t = () => fn()
  t.skip = reason || true
  return t
}

/** Mark a test as slow, so that `quick()` skips it. */
export function slow(fn) {
  const t = () => fn()
  t.slow = true
  return t
}

/** The same suite tree, with the slow tests skipped. */
export const quick = suite => Object.fromEntries(Object.entries(suite).map(([name, v]) =>
  [name, v?.slow ? skip('slow', v) : v && typeof v === 'object' ? quick(v) : v]))

/** Register a suite tree with any describe/it style framework. */
export function register(suite, { describe, it }) {
  for (const [name, v] of Object.entries(suite)) {
    if (typeof v === 'function') {
      // wrap so frameworks never see arity (node:test treats arity 2 as `done`)
      v.skip ? it.skip(name, () => {}) : it(name, () => v())
    } else if (v && typeof v === 'object') {
      describe(name, () => register(v, { describe, it }))
    }
  }
}

/** Walk a suite tree, yielding [path, fn] for every test. */
export function * walk(suite, path = []) {
  for (const [name, v] of Object.entries(suite)) {
    if (typeof v === 'function') yield [[...path, name], v]
    else if (v && typeof v === 'object') yield * walk(v, [...path, name])
  }
}

/**
 * Framework-free runner. Runs tests sequentially and reports via `log`.
 * Returns { pass, fail, skip, failures }.
 */
export async function run(suite, { log = console.log, filter } = {}) {
  const res = { pass: 0, fail: 0, skip: 0, failures: [] }
  for (const [path, fn] of walk(suite)) {
    const name = path.join(' › ')
    if (filter && !name.includes(filter)) continue
    if (fn.skip) {
      res.skip++
      log(`- skip  ${name}${typeof fn.skip === 'string' ? `  (${fn.skip})` : ''}`)
      continue
    }
    try {
      await fn()
      res.pass++
      log(`✓ pass  ${name}`)
    } catch (err) {
      res.fail++
      res.failures.push({ name, err })
      const why = [err, err?.cause].filter(e => e != null).map(e => e.message ?? e).join('\ncause: ')
      log(`✗ FAIL  ${name}\n        ${why.replace(/\n/g, '\n        ')}`)
    }
  }
  log(`\n${res.pass} passed, ${res.fail} failed, ${res.skip} skipped`)
  return res
}
