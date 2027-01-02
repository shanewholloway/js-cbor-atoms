// The pages of docs/: runs their examples, one after another, and marks each result that is as written. Run makes an example an
// editor; then it runs soon after each edit, and shows what it gives, without marks.
import { block_of } from '../test/doctest.js'
import { run_examples } from './run.js'

const WAIT = 500 // ms after the last key
const FIRST = 30_000 // ms for each example of the page, as the library has to load too

const $ = id => document.getElementById(id)
const el = (tag, props, ...children) => {
  let z = Object.assign(document.createElement(tag), props)
  z.append(...children)
  return z
}

/** Tells a screen reader; what it shows is elsewhere. */
const announce = text => { $('announced').textContent = text }

// The colors and the editors need the CDN. What runs doesn't
const editors = document.querySelector('.example, code[data-lang]') ? import('./editor.js') : undefined
editors?.then(({ color_code }) => color_code(document.querySelectorAll('code[data-lang]')), err => console.warn(err))
const NO_EDITOR = "Editing isn't available, as the editor did not load", PATIENCE = 5000 // ms
let has_editor = true // until it is known that it has not; it may still come after that
Promise.race([editors, new Promise((_, no) => setTimeout(no, PATIENCE))]).catch(() => show_editor(false))
editors?.then(() => show_editor(true), () => {})

/** Says at each example where someone asked for an editor, and above them, if there can be none. */
function show_editor(has) {
  if (has === has_editor || !examples.length) return
  has_editor = has
  for (let z of examples) if (z.is_asked) show_no_editor(z)
  if (globalThis.docs_results) show_about()
}
function show_no_editor(z) {
  z.box.querySelector('.no-editor').textContent = has_editor ? '' : NO_EDITOR
  if (!has_editor) announce(NO_EDITOR)
}

//////////////////////////////////////////////////////
// An example

const examples = Array.from(document.querySelectorAll('.example'), (box, i) => {
  let [state, reset, run] = box.querySelectorAll('.state, button')
  return { i, box, state, reset, run, code: box.dataset.code, list: box.querySelector('.results'), is_edited: false }
})
for (let z of examples) {
  z.block = block_of(z.code, 1, false, examples.slice(0, z.i).map(z => z.block))
  z.original = z.shown = z.block.shown.trimEnd()
  z.reset.onclick = () => {
    if (z.editor) z.editor.code = z.original
    run_one(z)
  }
  z.run.onclick = async () => {
    run_one(z)
    await edit(z)
  }
  z.reset.disabled = z.run.disabled = false
}

/** What to run of the page, up to the example `last`: as it is written, or as it was edited. */
function blocks_to(last) {
  let blocks = []
  for (let z of examples.slice(0, last + 1)) blocks.push(block_of(z.is_edited ? `${z.shown}\n` : z.code, 1, false, blocks, z.is_edited))
  return blocks
}

async function edit(z) {
  let source = z.box.querySelector('.source'), editor
  z.is_asked = true
  show_no_editor(z)
  try { editor = await editors }
  catch { return } // it still runs
  if (z.editor) return
  source.replaceChildren()
  source.classList.add('editor')
  z.editor = editor.create_editor(source, { code: z.shown, label: `Example ${z.i + 1}`, on_run: () => run_one(z), on_change(code) {
    z.shown = code
    z.is_edited = code.trimEnd() !== z.original
    clearTimeout(z.timer)
    z.timer = setTimeout(run_one, WAIT, z)
  } })
}

/** In a worker of its own, after all before it, as those may change what it uses. */
async function run_one(z) {
  clearTimeout(z.timer)
  z.stop?.abort()
  let { signal } = z.stop = new AbortController, { is_edited } = z, run = new_run()
  z.is_own = true // no longer for the run of the page
  show_state(z, '', 'Running…') // the results stay until the first new one
  await run_examples(blocks_to(z.i), { signal, on_result(data) {
    if (data.i !== z.i) {
      if (!data.error?.startsWith('Stopped')) return
      data = { error: `Example ${(data.i ?? 0) + 1} has to run before this one. ${data.error}` }
    }
    take(run, data, is_edited)
    if (!data.start) show_rows(z, run, is_edited)
  } })
  if (!signal.aborted) finish(z, run, is_edited)
}

//////////////////////////////////////////////////////
// Results

const new_run = () => ({ rows: [], failed: false, is_started: false, is_ended: false })

/** Adds what run.js tells of an example. */
function take(run, { start, end, line, ok, got, log, more, error, why }, is_edited) {
  let { rows } = run
  if (start) run.is_started = true
  else if (end) run.is_ended = true
  else if (undefined !== error) {
    run.failed = true
    rows.push({ line, error, why })
  } else if (undefined !== log) rows.push({ line, log: more ? `${log}\n… later lines are not shown` : log })
  else if (undefined !== got) {
    // nothing to see for a function that is made, or for what only logs
    if (is_edited && (got.startsWith('Function ') || 'undefined' === got && rows.some(row => row.log && row.line === line))) return
    rows.push({ line, ok, got })
  }
}

/** Whether it ran as written: all of it, and then each of its results. One that did not come is a failure. */
const outcomes = ({ block }, { rows, failed, is_ended }) => [!failed && is_ended, ...block.results.map(({ at }) => !!rows.find(row => at === row.line && row.ok))]

function finish(z, run, is_edited) {
  let ok = is_edited ? !run.failed : !outcomes(z, run).includes(false)
  show_rows(z, run, is_edited, true)
  if (is_edited) show_state(z, null, ok ? 'Edited' : 'Edited, and fails')
  else show_state(z, ok ? 'pass' : 'fail', ok ? 'Runs' : 'Fails')
}

/** `mark` is null for none at all. */
function show_state({ state }, mark, text) {
  let box = state.querySelector('i')
  box.className = mark ?? ''
  box.hidden = null === mark
  state.querySelector('span').textContent = text
}

const mark = (outcome = '') => el('i', { className: outcome, role: 'img', ariaLabel: { pass: 'as written', fail: 'not as written' }[outcome] ?? 'not run' })

/** A row for each line that has something to show. As long as it isn't edited, also the results that are still to come. */
function show_rows({ block, shown, list }, { rows }, is_edited, is_over = false) {
  let by_line = new Map(), last = shown.trimEnd().split('\n').length
  const add = (line, ...content) => {
    line = Math.min(line ?? last, last)
    by_line.set(line, [...by_line.get(line) ?? [], el('div', {}, ...content)])
  }
  if (!is_edited) for (let { at, want, text } of block.results) {
    let row = rows.find(row => at === row.line && undefined !== row.got)
    add(at, mark(row ? row.ok ? 'pass' : 'fail' : is_over ? 'fail' : ''), text)
    if (row && !row.ok) add(at, el('span', { className: 'error' }, `gives ${row.got}, not ${want}`))
  }
  for (let { line, got, log, error, why } of rows) {
    if (undefined !== error) add(line, el('span', { className: 'error' }, error), ...why ? [el('code', {}, why)] : [])
    else if (undefined !== log) add(line, el('span', { className: 'log' }, log))
    else if (is_edited) add(line, got)
  }
  let lines = [...by_line.keys()].sort((a, b) => a - b)
  list.replaceChildren(...lines.map((line, i) => {
    let item = el('li', {}, el('span', { className: 'n' }, line), ...by_line.get(line))
    item.style.cssText = `--at:${line};--to:${lines[i + 1] ?? 'auto'}`
    return item
  }))
  mark_pushed(list)
}

/** Those that long results above them push below their line, where results are beside the code. In order, as the number takes room, so that more may wrap. */
function mark_pushed(list) {
  let { paddingTop, lineHeight } = getComputedStyle(list), top = list.getBoundingClientRect().top + parseFloat(paddingTop), lh = parseFloat(lineHeight)
  for (let item of list.children)
    item.classList.toggle('pushed', item.getBoundingClientRect().top - top > (item.style.getPropertyValue('--at') - .5) * lh)
}
const on_resize = new ResizeObserver(all => requestAnimationFrame(() => all.forEach(z => mark_pushed(z.target))))
for (let { list } of examples) on_resize.observe(list)

//////////////////////////////////////////////////////
// The whole page

/** Runs all of it as it is written, whatever is edited meanwhile, and counts: one for each example, and for each of its results. */
async function run_page() {
  let counts = { pass: 0, fail: 0, skip: 0 }, runs = examples.map(new_run), n = examples.reduce((n, z) => n + z.block.results.length, 0)
  let cells = examples.map(({ i, block }) => [`Example ${i + 1} runs`, ...block.results.map(z => z.text)].map(title => el('i', { title })))
  $('cells').replaceChildren(...cells.flat())
  const show_counts = state => $('counts').replaceChildren(...state ? [`${state} `] : [], ...Object.entries({ pass: 'passed', fail: 'failed', ...counts.skip ? { skip: 'not run' } : {} }).flatMap(([kind, text], i) =>
    [i ? ', ' : '', el('span', { className: counts[kind] ? kind : '' }, `${counts[kind]} ${text}`)]))

  const last = () => Math.max(0, runs.findLastIndex(z => z.is_started)) // if that one has no end, those after it don't run

  function close(z) {
    let run = runs[z.i]
    if (run.is_closed) return
    run.is_closed = true
    let is_skipped = z.i > last()
    if (!z.is_own) is_skipped ? show_state(z, 'skip', `Did not run, as example ${last() + 1} was stopped`) : finish(z, run, false)
    outcomes(z, run).forEach((ok, n) => {
      let kind = cells[z.i][n].className = is_skipped ? 'skip' : ok ? 'pass' : 'fail'
      counts[kind]++
    })
    show_counts('Running:')
  }

  show_counts('Running:')
  await run_examples(examples.map(z => z.block), { timeout: FIRST, on_result(data) {
    let z = examples[data.i ?? 0], run = runs[z.i]
    take(run, data, false)
    if (data.end) close(z)
    else if (z.is_own) return
    else if (data.start) show_state(z, '', 'Running…')
    else show_rows(z, run, false)
  } })
  examples.forEach(close) // those that it did not get to
  show_counts()
  announce($('counts').textContent)
  globalThis.docs_results = { ...counts, examples: examples.length, results: n, stopped_at: counts.skip ? last() + 1 : undefined }
  show_about()
}

function show_about() {
  let { examples: n, results, stopped_at } = docs_results
  $('about').textContent = `${stopped_at ? `Of the ${n} examples on this page, those after example ${stopped_at} did not run, as that one was stopped`
    : `The ${1 === n ? 'example' : `${n} examples`} on this page ran just now, in your browser${results ? `, and the results were compared with the ${results} written here` : ''}`}. ${
    has_editor ? 'Run makes one an editor' : NO_EDITOR}.`
}

if (examples.length) {
  if ('complete' !== document.readyState) await new Promise(ok => addEventListener('load', ok, { once: true }))
  await run_page()
}
