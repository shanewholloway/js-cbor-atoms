// Runs the `js` blocks of README.md and docs/*.md, and checks the results in their comments: `node scripts/test-docs.mjs [--unchecked] [page]`
// --unchecked lists the comments that are not checked, to see that none was meant as a result
// See test/README.md for the notation.
import { readdirSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { blocks_of, check, module_of } from '../test/doctest.js'

const root = new URL('../', import.meta.url)
const NO_CODE = ['docs/compressed.md'] // any other page without blocks is a failure

// The modules of the blocks have the URL of their page, so what they import is found from there
const sources = new Map()
registerHooks({
  load: (url, context, next) => sources.has(url)
    ? { format: 'module', source: sources.get(url), shortCircuit: true } : next(url, context),
})

// The blocks log too, which nobody needs to see here
const { log, error } = console
for (let kind of ['log', 'warn', 'error']) console[kind] = () => {}

let failures = 0, blocks_run = 0, checked = 0, unchecked = 0
function fail(page, line, ...text) {
  failures++
  error([`FAIL ${page}:${line}`, ...text].join('\n  '))
}
const clip = text => text.length > 400 ? `${text.slice(0, 400)}…` : text

async function run(page) {
  let blocks
  try { blocks = blocks_of(readFileSync(new URL(page, root), 'utf8')) }
  catch (err) { return fail(page, /^line (\d+)/.exec(err.message)?.[1] ?? 1, err.message) }
  if (!blocks.length && !NO_CODE.includes(page)) return fail(page, 1, 'no blocks of js found')

  const url_of = block => `${new URL(page, root)}?block=${block.line}`
  let failed = new Map(), count = 0, run = blocks.filter(z => !z.is_static), others = run.flatMap(z => z.unchecked)
  for (let block of run) {
    let url = url_of(block), left = new Map(block.results.map(({ line, want }) => [line, want]))
    sources.set(url, module_of(block, url_of))
    globalThis.$result = async (line, fn) => {
      let want = left.get(line), { ok, got } = await check(fn, want)
      left.delete(line)
      count++
      if (!ok) fail(page, line, `expected ${want}`, `got      ${clip(got)}`)
    }
    try {
      await import(url)
      for (let [line, want] of left) fail(page, line, `expected ${want}`, 'got      nothing, as the line did not run')
    } catch (err) {
      let first = failed.get(err) // the same error, when it is of a block that this one imports
      if (!first) failed.set(err, block)
      let line = String(err?.stack).split(`${url}:`)[1]?.match(/^\d+/)?.[0]
      fail(page, line ?? block.line, first ? `needs the block at line ${first.line}, which failed`
        : `expected the block to run`, ...first ? [] : [`got      ${err?.name}: ${err?.message}`])
    }
  }
  log(`${page}: ${run.length} blocks run, ${blocks.length - run.length} static, ${count} results checked, ${others.length} comments not`)
  if (args.includes('--unchecked')) for (let { line, text } of others) log(`  ${page}:${line}  ${text}`)
  unchecked += others.length
  blocks_run += run.length
  checked += count
}

const args = process.argv.slice(2), filter = args.find(z => !z.startsWith('--')) ?? ''
const pages = ['README.md', ...readdirSync(new URL('docs/', root)).map(z => `docs/${z}`)].filter(z => z.endsWith('.md') && z.includes(filter))
if (!pages.length) fail('', 0, 'no such page')
for (let page of pages) await run(page)
log(`${blocks_run} blocks run, ${checked} results checked, ${unchecked} comments not, ${failures} failures`)
if (failures) process.exitCode = 1
