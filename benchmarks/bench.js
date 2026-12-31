// Times one library, in the runtime that runs this: `node bench.js atoms encode:records decode:records`,
// or `--quick` first. Checks nothing: run.js gives it only what check.js found to be right.
// Prints JSON: `{[task]: {ms, spread, samples}}`, the median, and the median deviation from it in %.
import { Bench } from 'tinybench'
import { load } from './libs/index.js'
import { task } from './common.js'

let args = process.argv.slice(2), quick = '--quick' === args[0]
if (quick) args.shift()
const [row, ...tasks] = args, lib = await load(row)

globalThis.sink = undefined // every result goes here, so that none can be optimized away

const res = {}
for (let name of tasks) {
  let {fn, v} = task(lib, ...name.split(':'))
  const repeat = n => { while (n--) globalThis.sink = fn(v) }

  // A sample is as many calls as take 0.2 ms, or one, as timers are too coarse for less
  let n = 1, t, end = performance.now() + 20
  while (performance.now() < end) repeat(1)
  for (;; n *= 2) {
    t = performance.now()
    repeat(n)
    if (performance.now() - t >= 0.2) break
  }

  // The warm-up is by time and by samples, whichever takes longer: V8 needs some 250 ms until our
  // `encode` of the records is as fast as it gets
  const bench = new Bench({
    ...quick ? {time: 60, warmupTime: 300, iterations: 10, warmupIterations: 20}
      : {time: 300, warmupTime: 500, iterations: 30, warmupIterations: 50},
    throws: true,
  })
  bench.add(name, () => repeat(n))
  bench.runSync()
  let {p50, mad, samplesCount} = bench.tasks[0].result.latency
  res[name] = {ms: p50 / n, spread: 100 * mad / p50, samples: samplesCount}
}
console.log(JSON.stringify(res))
