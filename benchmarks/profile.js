// Where the time of one library goes, in node: `node profile.js`, or with --lib, --data and --direction.
// Prints the functions with the most time of their own, and those that allocate the most. Also
// writes results/*.cpuprofile, to open in the DevTools of Chrome.
import { Session } from 'node:inspector/promises'
import { mkdirSync, writeFileSync } from 'node:fs'
import { isAbsolute, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { LIBS, load } from './libs/index.js'
import { us } from './report.js'
import { task } from './common.js'
import { SETS } from './data.js'

const {values: opt} = parseArgs({options: {
  lib: {type: 'string', default: 'atoms'},
  data: {type: 'string', default: 'records'},
  direction: {type: 'string', default: 'encode,decode'},
  top: {type: 'string', default: '12'},
  time: {type: 'string', default: '2000'}, // ms
}})

for (let [name, known] of [[opt.lib, Object.keys(LIBS)], [opt.data, SETS], ...opt.direction.split(',').map(d => [d, ['encode', 'decode']])])
  if (!known.includes(name)) {
    console.error(`unknown: ${name}; use any of ${known.join(', ')}`)
    process.exit(1)
  }

const lib = await load(opt.lib)
const session = new Session()
session.connect()
await session.post('Profiler.enable')
await session.post('Profiler.setSamplingInterval', {interval: 200}) // µs

/** Calls `fn(v)` for `ms`, and returns how often. */
function loop(fn, v, ms) {
  let n = 0
  for (let end = performance.now() + ms; performance.now() < end; n++) globalThis.sink = fn(v)
  return n
}

/** Where a function is, as path:line. Built-ins have no place, so the function that called them is added. */
const place = ({url, lineNumber}) => {
  if (url.startsWith('file:')) url = fileURLToPath(url)
  if (isAbsolute(url)) url = relative(process.cwd(), url) // CommonJS modules have a path
  return url && `${url}:${lineNumber + 1}`
}
const label = (f, parent) => `${f.functionName || '(anonymous)'}  ` + (place(f)
  || (parent && place(parent) ? `built-in, in ${parent.functionName || '(anonymous)'} ${place(parent)}` : ''))

function print(title, self, total, unit) {
  console.log(`\n${title}`)
  for (let [name, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, +opt.top))
    console.log(`${(100*v/total).toFixed(1).padStart(6)}%  ${unit(v).padStart(10)}  ${name}`)
}
/** The calls of the profiler itself, at the start and end of each profile. */
const is_own = ({url}) => url.startsWith('node:inspector')
const add = (map, key, v) => v && map.set(key, (map.get(key) ?? 0) + v)

for (let direction of opt.direction.split(',')) {
  let fn, v
  try {
    ({fn, v} = task(lib, direction, opt.data))
    if (fn) fn(v)
  } catch (err) {
    console.error(`${opt.lib} can't ${direction} ${opt.data}: ${err}`)
    process.exitCode = 1
    continue
  }
  if (!fn) {
    console.log(`\n# ${opt.lib} has no ${direction} for ${opt.data}`)
    continue
  }
  loop(fn, v, 1000) // warm-up: without the time before it is optimized

  await session.post('Profiler.start')
  let n = loop(fn, v, +opt.time)
  let {profile} = await session.post('Profiler.stop')

  let nodes = new Map(profile.nodes.map(node => [node.id, node])), parents = new Map()
  for (let {id, children=[]} of profile.nodes) for (let child of children) parents.set(child, nodes.get(id))
  let self = new Map(), lines = new Map(), total = 0
  profile.samples.forEach((id, i) => {
    let dt = profile.timeDeltas[i], {callFrame: f} = nodes.get(id)
    for (let node = nodes.get(id); node; node = parents.get(node.id)) if (is_own(node.callFrame)) return
    total += dt
    add(self, label(f, parents.get(id)?.callFrame), dt)
  })
  for (let {callFrame: f, positionTicks=[]} of profile.nodes) if (f.url.startsWith('file:'))
    for (let {line, ticks} of positionTicks) add(lines, place({...f, lineNumber: line - 1}), ticks)

  console.log(`\n# ${opt.lib} ${direction} ${opt.data}: ${us(total/1000/n)} μs a call, while profiled`)
  print('Self time, by function, for each call', self, total, v => `${us(v/1000/n)} μs`)
  print('and by line', lines, profile.samples.length, () => '')

  // Sampled too: each 16 kB on average, with what was collected since
  await session.post('HeapProfiler.startSampling',
    {samplingInterval: 2**14, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true})
  let calls = loop(fn, v, 500)
  let {profile: {head}} = await session.post('HeapProfiler.stopSampling')
  let heap = new Map(), bytes = 0
  const walk = (node, parent) => {
    if (is_own(node.callFrame)) return
    bytes += node.selfSize
    add(heap, label(node.callFrame, parent?.callFrame), node.selfSize)
    for (let child of node.children) walk(child, node)
  }
  walk(head)
  print(`Allocated on the heap, for each call: ${(bytes/calls/1024).toFixed(0)} kB`, heap, bytes, v => `${(v/calls/1024).toFixed(1)} kB`)

  mkdirSync(new URL('./results/', import.meta.url), {recursive: true})
  writeFileSync(new URL(`./results/${opt.lib}-${direction}-${opt.data}.cpuprofile`, import.meta.url), JSON.stringify(profile))
}
session.disconnect()
