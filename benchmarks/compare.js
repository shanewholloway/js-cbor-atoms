// What changed between two runs of run.js: `node compare.js results/before results/after`.
// A change counts only if it is larger than how far the rounds of either run were apart, and than 5%, as
// few rounds may agree by chance. A machine that was busier for all of one run still looks like a change.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { table, ms, apart } from './report.js'

const FLOOR = 5 // %

const dirs = process.argv.slice(2)
if (2 !== dirs.length) {
  console.error('usage: compare.js BEFORE AFTER, both folders given to run.js as --out')
  process.exit(1)
}
const [a, b] = dirs.map(dir => JSON.parse(readFileSync(resolve(import.meta.dirname, dir, 'results.json'), 'utf8')))

const warn = (what, x, y) => x === y || console.log(`Not the same ${what}: ${x} and ${y}. Changes may come from that.`)
warn('mode', a.quick ? 'quick' : 'full', b.quick ? 'quick' : 'full')
warn('CPU', a.machine.cpu, b.machine.cpu)
warn('--cpus', a.machine.cpus, b.machine.cpus)
for (let name of Object.keys(a.versions)) if ('cbor-atoms' !== name) warn(name, a.versions[name], b.versions[name])
console.log(`cbor-atoms: ${a.versions['cbor-atoms']} to ${b.versions['cbor-atoms']}; load average ${[a, b].map(r => r.machine.load.toFixed(1)).join(' and ')}`)

for (let [runtime, {version, libs}] of Object.entries(a.runtimes)) {
  let other = b.runtimes[runtime], rows = [], same = 0
  if (!other) continue
  warn(runtime, version, other.version)
  for (let [name, {times={}}] of Object.entries(libs)) for (let [task, x] of Object.entries(times)) {
    let y = other.libs[name]?.times?.[task]
    if (!y) continue
    // how many times as slow, or as fast, so that both ways count the same
    let by = 100 * (Math.max(x.ms, y.ms) / Math.min(x.ms, y.ms) - 1), within = Math.max(apart(x), apart(y), FLOOR)
    let changed = by > within
    if (!changed) same++
    rows.push([`${name} ${task.replace(':', ' ')}`, ms(x.ms), ms(y.ms), `${(y.ms / x.ms).toFixed(2)}x`, `${within.toFixed(0)}%`,
      !changed ? 'no change' : y.ms < x.ms ? 'faster' : 'slower'])
  }
  console.log(`\n## ${runtime}: ${same} of ${rows.length} without a change\n`)
  if (rows.length) console.log(table(['', 'before ms', 'after ms', 'time', 'rounds within', ''], rows))
}
