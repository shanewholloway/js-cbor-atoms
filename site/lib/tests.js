// tests.html: runs test/all.js when asked to, in a worker or in the page, by test_runner.js, and shows how it goes.
// `?filter=text` runs only the tests whose name has that text. Results are also at `test_results`.
const $ = id => document.getElementById(id)
const el = (tag, props, ...children) => {
  let z = Object.assign(document.createElement(tag), props)
  z.append(...children)
  return z
}

let tests, suites, counts, stop, vectors, shown = $('filter').value = new URLSearchParams(location.search).get('filter') ?? ''
const VECTORS = 'https://raw.githubusercontent.com/cbor/test-vectors/master/appendix_a.json'
const OUTCOMES = {pass: 'passed', fail: 'failed', skip: 'skipped'}
const matches = ({name}) => name.toLowerCase().includes(shown.toLowerCase())

function show_counts(state) {
  $('counts').replaceChildren(...state ? [`${state} `] : [], ...['pass', 'fail', 'skip'].flatMap((kind, i) =>
    [i ? ', ' : '', el('span', {className: counts[kind] ? kind : ''}, `${counts[kind]} ${OUTCOMES[kind]}`)]))
}

function problem(...text) {
  $('problem').replaceChildren(...text)
  $('problem').hidden = false
}

/** A row for each suite, with a square for each test, and their names once it is opened. */
function begin(list) {
  tests = list
  suites = new Map
  for (let test of tests) {
    test.name = test.path.join(' › ')
    let suite = suites.get(test.path[0])
    if (!suite) {
      suite = {tests: [], cells: el('span', {className: 'cells'}), n: el('span', {className: 'n'})}
      suite.row = el('details', {className: 'suite', ontoggle: () => show_names(suite)},
        el('summary', {}, el('span', {}, test.path[0]), suite.cells, suite.n), suite.names = el('ul'))
      suites.set(test.path[0], suite)
    }
    test.cell = el('i', {title: test.name})
    test.suite = suite
    suite.tests.push(test)
    suite.cells.append(test.cell)
  }
  $('suites').replaceChildren(...Array.from(suites.values(), suite => suite.row))
  show_matches()
}

function done(test, outcome, err) {
  test.cell.className = test.outcome = outcome
  show_outcome(test)
  counts[outcome]++
  if (err) {
    let why = [err, err.cause].filter(e => null != e).map(e => `${e.name ?? 'Error'}: ${e.message ?? e}`).join('\ncause: ')
    $('failures').append(el('article', {}, el('h3', {}, test.name), el('pre', {}, err.stack && !err.stack.includes(why) ? `${why}\n${err.stack}` : err.stack ?? why)))
    test_results.failures.push({name: test.name, err})
  }
  show_counts(test.slow ? 'Running the slow ones:' : 'Running:')
}

/** The same square beside the name of a test, while its suite is open. */
function show_outcome({line, outcome}) {
  if (!line) return
  line.className = line.firstChild.className = outcome ?? ''
  line.firstChild.ariaLabel = OUTCOMES[outcome] ?? 'not run'
}

function show_names({row, names, tests}) {
  if (!row.open) return
  for (let test of tests) {
    if (!test.line) {
      test.line = el('li', {}, el('i', {role: 'img'}), ` ${test.path.slice(1).join(' › ')}${'string' === typeof test.skip ? ` (${test.skip})` : ''}`)
      names.append(test.line)
      show_outcome(test)
    }
    test.line.hidden = !matches(test)
  }
}

function show_matches() {
  let n = 0
  for (let suite of suites?.values() ?? []) {
    let some = suite.tests.filter(test => !(test.cell.hidden = !matches(test))).length
    n += some
    suite.row.hidden = !some
    suite.n.textContent = `${some} test${1 === some ? '' : 's'}`
    show_names(suite)
  }
  $('only').textContent = shown && suites ? `${n} match. Only these run the next time.` : ''
}

/** The vectors of Appendix A, which GitHub serves as plain text. Kept for the next run. */
async function get_vectors() {
  let response = await fetch(VECTORS, {signal: AbortSignal.timeout(15e3)})
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  let text = await response.text()
  if (!Array.isArray(JSON.parse(text))) throw new Error('not a list')
  return text
}

/** Starts test_runner.js, and gives a function that stops it. `on_message` gets what it posts. */
function start(where, options, on_message) {
  if ('worker' === where) {
    let worker = new Worker(new URL('./test_runner.js', import.meta.url), {type: 'module'})
    worker.onmessage = ({data}) => on_message(data)
    worker.onerror = ev => on_message({failed: {name: 'Error', message: ev.message || 'the worker could not start'}})
    worker.postMessage(options)
    return () => worker.terminate()
  }
  let abort = new AbortController
  import('./test_runner.js').then(({run_tests}) => run_tests(options, on_message, abort.signal))
    .catch(err => on_message({failed: err}))
  return () => abort.abort()
}

async function run(where) {
  for (let id of ['in-worker', 'in-page']) $(id).disabled = true
  $('problem').hidden = true
  $('failures').replaceChildren()
  $('counts').textContent = 'Loading…'
  counts = {pass: 0, fail: 0, skip: 0}
  let results = globalThis.test_results = {...counts, where, failures: []}
  let {promise, resolve: ended} = Promise.withResolvers(), chosen = shown.toLowerCase() // as it was when the run began
  $('stop').disabled = false
  $('stop').onclick = () => ended({stopped: true})

  try { vectors ??= await get_vectors() }
  catch (err) { problem(`Could not get the examples of Appendix A from GitHub (${err.message}), so their tests are skipped, and a few others try less. Everything else runs.`) }

  let is_over = false
  let halt = start(where, {vectors: vectors ?? '', chosen}, z => {
    if (is_over) return
    if (z.tests) begin(z.tests)
    else if (z.outcome) done(tests[z.i], z.outcome, z.err)
    else ended(z)
  })
  let {failed, stopped} = await promise
  is_over = true
  halt()
  if (failed) {
    $('counts').textContent = 'The tests could not start'
    problem(...why_not(failed))
  } else show_counts(stopped ? 'Stopped:' : '')
  Object.assign(results, counts, {done: true, stopped: !!stopped})
  for (let id of ['in-worker', 'in-page']) $(id).disabled = false
  $('stop').disabled = true
}

/** Why the modules of the tests don't load: mostly, that the browser is too old for them. */
function why_not(err) {
  let old = !Uint8Array.fromHex || !DataView.prototype.getFloat16 || !HTMLScriptElement.supports?.('importmap')
  return [old ? 'This browser is too old for the library, which needs Chrome 140, Firefox 133 or Safari 18.2.'
    : 'Either something could not be loaded, or this browser can\'t import JSON, which the tests need, but the library doesn\'t: Firefox has that from 138.',
    el('br'), el('code', {}, `${err.name}: ${err.message}`)]
}

$('filter').oninput = ev => { shown = ev.target.value.trim(); show_matches() }
$('in-worker').onclick = () => run('worker')
$('in-page').onclick = () => run('page')
for (let id of ['in-worker', 'in-page']) $(id).disabled = false
