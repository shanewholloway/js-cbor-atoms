// RESULTS.html, from what run.js collected: `node report.js results` writes it again from results.json, and
// `node report.js results/RESULTS.html` from what is in that page. The page needs nothing from elsewhere.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { HOMEPAGE, LIBS, without_paths } from './libs/index.js'
import { ABOUT } from './data.js'

/** The line that says what is wrong, of an error with its stack. */
const first_error = text => (text.split('\n').find(line => /^\s*(\w*Error|error)\b/.test(line)) ?? text.split('\n')[0]).trim()

/** How much slower than the fastest round the slowest was, in %. */
export const apart = ({rounds}) => 100 * (Math.max(...rounds) / Math.min(...rounds) - 1)

/** Microseconds as text, of a time in milliseconds, as results.json has. */
export const us = ms => {
  let v = ms * 1000
  return v < 1 ? v.toPrecision(2) : v < 100 ? v.toFixed(v < 10 ? 2 : 1) : count(Math.round(v))
}

const esc = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)
/** Text with `code` and **bold**, as LIBS and ABOUT have. */
const rich = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
const upper = s => s[0].toUpperCase() + s.slice(1)
const count = n => n.toLocaleString('en')

const ours = name => name.startsWith('atoms')
/** A row's name, with a link to the homepage that npm lists for it; ours have none. */
const link = name => HOMEPAGE[name] ? `<a href="${esc(HOMEPAGE[name])}">${esc(name)}</a>` : esc(name)

/** Always shown in this order. */
const RUNTIMES = ['node', 'deno', 'bun']

/** A graph shows up to this many times the median, or our own longest: far longer bars get a break, or they would flatten the others. */
const LONG = 4

/**
 * One column of bars from zero, on a scale of its own.
 * Each of `cells`, one for each of `rows`, is `{v, to, label, tip}`, with `to` the end of its whisker; or `{none}`, a
 * text in place of the bar.
 * @returns {{max: number, html: string[]}} `max` is where the scale ends, and `html` is what is inside each cell
 */
function bars(rows, cells) {
  let vs = cells.flatMap(c => c.v ?? []).sort((a, b) => a - b), longest = cells => Math.max(0, ...cells.map(c => c.to ?? c.v ?? 0))
  let cap = Math.max(LONG * vs[vs.length >> 1], longest(cells.filter((_, i) => ours(rows[i].name))))
  let max = longest(cells) > 1.5 * cap ? cap : longest(cells), at = v => (Math.min(v, max) / max).toFixed(4)
  return {max, html: cells.map(({v, to = v, label, tip, none}) => {
    if (null == v) return `<em>${esc(none ?? '')}</em>`
    let cut = v > max
    return `<i${cut ? ' class="cut"' : ''} style="--x:${at(v)}"></i>` +
      (to > v && !cut ? `<u style="--x:${at(v)};--to:${at(to)}"></u>` : '') +
      `<span style="--x:${at(to)}">${esc(label)}</span><div class="tip">${tip.map(esc).join('<br>')}</div>`
  })}
}

/** The title of a column, which sorts by it when it is clicked. */
const sorts = html => `<button type="button" class="sort">${html}</button>`

/**
 * Rows, each `{name, runtime}`, and their bars; `columns` is `{kind, title, unit, cells}` for each. The kind is `time`, `code` or
 * `output`, and sets the colors. `client` makes a row that is clicked 1.0x, by the values in `data-v`.
 * `once` is for what is the same on each runtime: shown in the first row of a library.
 */
function graph(rows, columns) {
  let drawn = columns.map(({cells}) => bars(rows, cells)), per_runtime = rows.some(row => row.runtime)
  return `<p class="base" role="status">${HINT}</p>
<table class="graph"><thead><tr><th class="name"></th><th class="rt"></th>${columns.map(({kind, title, unit}, c) =>
    `<th class="head ${kind}" data-max="${drawn[c].max}">${sorts(`<b>${title}</b> <span data-unit="${unit}">${unit}</span>`)}</th>`).join('')}</tr></thead><tbody>
${rows.map((row, i) => {
    let {name, runtime} = row, again = i && name === rows[i - 1].name
    return `<tr class="${ours(name) ? 'ours' : ''}${again ? ' again' : ''}" data-name="${esc(name)}"${runtime ? ` data-rt="${esc(runtime)}"` : ''}><th class="name" scope="row">${link(name)}</th>` +
      `<td class="rt"><button type="button" aria-pressed="false" aria-label="Compare with ${esc(name)}${runtime ? ` on ${esc(runtime)}` : ''}">${esc(runtime ?? '1x')}</button></td>` +
      columns.map(({kind, cells, once}, c) =>
        `<td class="cell ${kind}${once && per_runtime ? ' once' : ''}"${cells[i].v ? ` data-v="${cells[i].v}"` : ''}>${drawn[c].html[i]}</td>`).join('') + '</tr>'
  }).join('\n')}
</tbody></table>\n`
}

/** `rows` are `[runtime, name, ...cells]`, and `head` has '' for a column that can't be sorted by. */
const table = (head, rows) => `<div class="wide"><table><thead><tr>${head.map(s => `<th>${s && sorts(esc(s))}</th>`).join('')}</tr></thead><tbody>
${rows.map(([runtime, ...r]) => `<tr data-name="${esc(r[0])}" data-rt="${esc(runtime)}">${r.map((s, i) => i ? `<td>${esc(s ?? '')}</td>` : `<th>${esc(s)}</th>`).join('')}</tr>`).join('\n')}
</tbody></table></div>\n`

const details = (title, html) => `<details><summary>${title}</summary>\n${html}</details>\n`

const list = items => items.length ? `<ul>${items.map(s => `<li>${s}</li>`).join('\n')}</ul>\n` : ''

/** Sizes that size.js gives for code, and the one with a graph for each data set. */
const KINDS = ['minified', 'brotli', 'zstd'], KIND = 'brotli'

/** Why sizes failed, as `[name, error]`, each reason of a library once. */
export const size_failures = (sizes, code = {}) => Object.entries(sizes).flatMap(([name, both]) =>
  [...new Set([both, ...Object.values(code[name] ?? {})].flatMap(size => size.error ?? []))].map(error => [name, error]))

/** One data set, on all runtimes. */
function set_section(set, libs, runtimes, code) {
  const said = ({name, runtime}, direction) => runtimes[runtime].libs[name]?.sets?.[set]?.[direction]
  const time = ({name, runtime}, direction) => runtimes[runtime].libs[name]?.times?.[`${direction}:${set}`]
  const right = (row, direction) => said(row, direction)?.startsWith('ok')
  const bytes = row => right(row, 'encode') ? runtimes[row.runtime].libs[row.name].sets[set].bytes : undefined
  /** Sizes of the code, only for what is right; undefined also in results from before these were measured. */
  const code_of = (row, direction) => right(row, direction)
    ? code?.[row.name]?.[`${direction}:${set}`] ?? code?.[row.name]?.[direction] : undefined

  let rows = libs.flatMap(name => Object.keys(runtimes).map(runtime => ({name, runtime})))
    .filter(row => said(row, 'encode') || said(row, 'decode'))
  if (!rows.length) return ''
  const on = ({name, runtime}) => `${name}, ${runtime}`

  let columns = ['encode', 'decode'].flatMap(direction => {
    let times = {kind: 'time', title: direction, unit: 'μs', cells: rows.map(row => {
      let t = time(row, direction)
      if (!t) return {none: said(row, direction)?.match(/^\w+/)[0].replace(/^ok$/, 'failed')}
      let slowest = Math.max(...t.rounds)
      return {v: t.ms, to: slowest, label: us(t.ms), tip: [`${on(row)}, ${direction}`, `${us(t.ms)} μs, median of the fastest round`,
        `slowest round: ${us(slowest)} μs, +${apart(t).toFixed(0)}%`]}
    })}
    return rows.some(row => code_of(row, direction)) ? [times, {kind: 'code', once: true, title: `${direction} code`, unit: `bytes, ${KIND}`, cells: rows.map(row => {
      let n = code_of(row, direction)
      if (!n) return {}
      return n[KIND] ? {v: n[KIND], label: count(n[KIND]), tip: [`${row.name}, ${direction} code`, ...KINDS.map(kind => `${count(n[kind])} bytes, ${kind}`)]} : {none: 'failed'}
    })}] : [times]
  })
  // what is written doesn't depend on the runtime, or else there is a number for each
  let same = rows.every(row => rows.every(other => other.name !== row.name || bytes(other) === bytes(row)))
  if (rows.some(bytes)) columns.push({kind: 'output', once: same, title: 'output', unit: 'bytes', cells: rows.map(row => {
    let n = bytes(row)
    return n ? {v: n, label: count(n), tip: [same ? row.name : on(row), `${count(n)} bytes written`]} : {}
  })})

  // each once, with the runtimes only where they differ
  let notes = new Map
  for (let row of rows) for (let [direction, verb] of [['encode', 'writes'], ['decode', 'gives']]) {
    let why = said(row, direction)
    if (!why || /^ok(?!: )/.test(why)) continue
    let note = why.startsWith('ok: ') ? `${esc(row.name)} ${verb} ${esc(why.slice(4))}` : `${esc(row.name)}, ${direction}, not timed: ${esc(why)}`
    notes.set(note, {name: row.name, on: [...notes.get(note)?.on ?? [], row.runtime]})
  }
  notes = [...notes].map(([note, {name, on}]) => on.length < rows.filter(row => row.name === name).length ? `${note} (${on.join(', ')})` : note)

  let coded = rows.some(row => code_of(row, 'encode') || code_of(row, 'decode'))
  const head = direction => [`${direction} μs`, 'rounds', ...coded ? KINDS.map(kind => `${direction} code, ${kind}`) : []]
  const cells = (row, direction) => {
    let t = time(row, direction), n = code_of(row, direction)
    return [...t ? [us(t.ms), `+${apart(t).toFixed(0)}%`] : ['', ''],
      ...coded ? KINDS.map(kind => n?.[kind] ?? (n?.error ? 'failed' : '')) : []]
  }
  return `<section id="${esc(set)}"><h3>${esc(set)}</h3><p>${rich(upper(ABOUT[set]))}.</p>
${graph(rows, columns)}${list(notes)}${details('Numbers', table(['', '', ...head('encode'), ...head('decode'), 'output'],
    rows.map(row => [row.runtime, row.name, row.runtime, ...cells(row, 'encode'), ...cells(row, 'decode'), bytes(row)])))}</section>\n`
}

function size_section(sizes, code) {
  let doc = `<h2 id="size">Size</h2><p>Of the code of <code>encode</code> and <code>decode</code> together, bundled by Bun for browsers, in bytes, with its stand-ins for <code>Buffer</code> and streams where a library needs them. Of atoms-by-hand, those for <code>records</code>; atoms-keys-unchecked has only that <code>decode</code>.</p>\n`
  if (sizes.error) return doc + `<p><b>failed</b>: ${esc(first_error(sizes.error))}</p>\n`
  let names = Object.keys(sizes)
  let kinds = KINDS.filter(kind => names.every(name => sizes[name].error || sizes[name][kind])) // older results have no zstd
  return !names.length ? '' : doc + `<section>${graph(names.map(name => ({name})), kinds.map(kind => ({kind: 'code', title: kind, unit: 'bytes', cells: names.map(name => {
    let n = sizes[name][kind]
    return n ? {v: n, label: count(n), tip: [name, `${count(n)} bytes, ${kind}`]} : {none: 'failed'}
  })})))}${list(size_failures(sizes, code).map(([name, error]) => `<b>${esc(name)} failed</b>: ${esc(first_error(error))}`))}</section>\n`
}

function support_section(runtime, libs, rows) {
  let names = libs.filter(name => rows[name].supports)
  if (!names.length) return ''
  const cell = ({encode, decode} = {}) => {
    let s = (encode?.startsWith('ok') ? 'w' : '') + (decode?.startsWith('ok') ? 'r' : '') || (encode ?? decode ? '-' : '')
    return `<td class="${'-' === s ? 'no' : s}">${s}</td>`
  }
  return `<h2 id="support">Support</h2><p>With default settings, in ${esc(runtime)}. <b>w</b>: writes it right; <b>r</b>: reads it right; -: neither; empty: not for this row. results.json has the reasons.</p>
<div class="wide"><table class="support"><tr><th></th>${names.map(name => `<th><span>${link(name)}</span></th>`).join('')}</tr>
${Object.keys(rows[names[0]].supports).map(f => `<tr><th>${esc(f)}</th>${names.map(name => cell(rows[name].supports[f])).join('')}</tr>`).join('\n')}
</table></div>\n`
}

const STYLE = `
:root { color-scheme: light dark; --page: light-dark(#f9f9f9, #0b0b0b); --surface: light-dark(#fff, #191919);
  --ink: light-dark(#191919, #efefef); --soft: light-dark(#666, #9c9c9c); --line: light-dark(#e7e7e7, #303030);
  --axis: light-dark(#c2c2c2, #474747); --ours: light-dark(#257de0, #338ced); --other: light-dark(#98b8e0, #405e81);
  --hover: light-dark(#f3f5f8, #212225); --pick: light-dark(#e2ecf9, #22324a); --bar-fill: light-dark(#e6eaf0, #2b3038) }
/* Each kind of graph has a hue; above, that of times. The pale ones have at least 2:1 to --surface */
.code { --ours: light-dark(#f47230, #e76624); --other: light-dark(#dfaa93, #7f503c) }
.output { --ours: light-dark(#00b894, #00a888); --other: light-dark(#9abdb1, #3b6357) }
body { font: 15px/1.45 system-ui, sans-serif; color: var(--ink); background: var(--page); max-width: 1200px; margin: 0 auto; padding: 24px 16px 64px }
h1, h2, h3 { line-height: 1.2; margin: 0 } h2 { margin-top: 40px } p { margin: 8px 0 }
ul { padding-left: 20px; margin: 8px 0 } section ul, section > p, details, .meta { color: var(--soft); font-size: 13px }
section { background: var(--surface); border: 1px solid var(--line); border-radius: 8px; padding: 16px; margin-block: 16px }
/* As wide as the window, though the text is not. The same on both sides, also beside a scrollbar, which 100vw includes */
section, .bar { margin-inline: calc(50% - 50vw + clamp(16px, 3vw, 48px)) }
section ul { columns: 30em; column-gap: 48px } section li { break-inside: avoid }
li { overflow-wrap: anywhere } summary { cursor: pointer }
a { color: inherit; text-decoration-color: var(--axis); text-underline-offset: 3px } a:hover { text-decoration-color: currentColor }
.bar { position: sticky; top: 0; z-index: 5; background: var(--bar-fill); border: 1px solid var(--axis); border-radius: 8px; box-shadow: 0 2px 8px #0003; padding: 6px 8px; margin-block: 24px 16px; font-size: 13px }
.bar > div { display: flex; align-items: center; gap: 2px; overflow-x: auto; scrollbar-width: none }
.bar a, .bar label { flex: none; padding: 4px 8px; border-radius: 4px; color: var(--soft); text-decoration: none; cursor: pointer }
.bar label { color: var(--ink) } .bar input { margin: 0 6px 0 0; vertical-align: -2px; accent-color: var(--ours) } .bar a:hover { color: var(--ink) }
.bar a[aria-current] { color: var(--ink); background: var(--surface) } .bar span { flex: none; width: 1px; height: 16px; margin: 0 6px; background: var(--axis) }
.bar :focus-visible { outline-offset: -2px }
[tabindex='-1']:focus { outline: none } /* where a link of the bar leads */
[id] { scroll-margin-top: calc(var(--bar, 0px) + 12px) }
.graph { table-layout: fixed; width: 100%; margin: 4px 0 12px }
.graph th, .graph td { border-bottom: 0; text-align: left; padding: 0 } .graph [hidden] { display: none }
.graph th.name { width: 13em; line-height: 22px; white-space: nowrap; color: var(--soft); font-weight: 400 } .graph .ours th.name { color: var(--ink); font-weight: 600 }
.graph th.rt { width: 4em } .graph .head { color: var(--soft); font-weight: 400; padding: 0 0 6px 0; vertical-align: bottom } .head b { color: var(--ink) }
/* matters least; the others share the rest */
.graph .head.output { width: 10% } @media (min-width: 1300px) { .graph .head.output { width: 9em } }
.graph tbody tr { cursor: pointer } .graph tbody tr:not(.again) > * { border-top: 5px solid transparent; background-clip: padding-box }
.graph tbody tr:hover { --row: var(--hover) } .graph tbody tr.picked { --row: var(--pick) } .graph tbody tr > * { background-color: var(--row, transparent) }
.again th.name > *, .again .once > :not(s) { visibility: hidden } .again th.name { font-size: 0 }
.rt button { all: unset; cursor: pointer; color: var(--soft); line-height: 22px; padding: 0 6px 0 0 } .rt button:focus-visible { outline: 2px solid var(--ours); border-radius: 3px }
.picked .rt button { color: var(--ink); font-weight: 600 }
.sort { all: unset; cursor: pointer } .sort:focus-visible { outline: 2px solid var(--ours); border-radius: 3px }
.sort::after { content: ' ↕'; color: var(--axis) } .sort:hover::after { color: inherit } [aria-sort] .sort::after { content: ' ↑'; color: var(--ink) }
/* 4.5em are for the label, after the longest bar */
.graph .cell { position: relative; height: 22px; box-shadow: inset 1px 0 var(--axis); --w: calc(100% - 4.5em) }
.cell > * { position: absolute }
.cell i { left: 0; top: 4px; height: 14px; width: calc(var(--x) * var(--w)); background: var(--other); border-radius: 0 4px 4px 0 }
.ours .cell i { background: var(--ours) }
.cell i.cut { border-radius: 0; clip-path: polygon(0 0, calc(100% - 10px) 0, calc(100% - 14px) 100%, calc(100% - 8px) 100%, calc(100% - 4px) 0, 100% 0, 100% 100%, 0 100%) }
.cell u { left: calc(var(--x) * var(--w)); width: calc((var(--to) - var(--x)) * var(--w)); top: 10px; height: 2px; background: var(--ink) }
.cell s { left: calc(var(--x) * var(--w)); top: 0; bottom: 0; border-left: 1.5px dashed var(--soft); z-index: 1 }
.cell span { z-index: 1; top: 0; background: var(--row, var(--surface)); left: calc(var(--x) * var(--w) + 6px); line-height: 22px; white-space: nowrap; font-variant-numeric: tabular-nums }
.cell em { left: 6px; top: 0; line-height: 22px; color: var(--soft) }
.cell .tip { display: none; z-index: 2; left: 24px; top: 24px; width: max-content; padding: 6px 10px; pointer-events: none;
  background: var(--surface); border: 1px solid var(--axis); border-radius: 6px; box-shadow: 0 2px 8px #0003 }
.cell:hover i { filter: brightness(.85) } .cell:hover .tip { display: block } .graph .cell:last-child .tip { left: auto; right: 0 }
.key { display: flex; flex-wrap: wrap; gap: 4px 20px; font-size: 13px; margin: 12px 0 }
.key i { display: inline-block; width: 14px; height: 10px; border-radius: 0 3px 3px 0; margin: 0 6px; background: var(--other) } .key i.ours { background: var(--ours) }
.key u { display: inline-block; width: 18px; height: 2px; background: var(--ink); margin-right: 6px; vertical-align: middle }
.key s { display: inline-block; height: 14px; border-left: 1.5px dashed var(--soft); margin-right: 8px; vertical-align: middle }
.wide { overflow-x: auto } table { border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; color: var(--ink) }
td, th { padding: 3px 10px; border-bottom: 1px solid var(--line); text-align: right } tr > th:first-child { text-align: left; font-weight: 400; white-space: nowrap }
.about { margin: 16px 0; font-size: 14px } .about td { text-align: left; overflow-wrap: anywhere } .about tr > th { color: var(--soft); vertical-align: top; padding-left: 0 }
@media (min-width: 1100px) { .about { float: right; width: 45%; margin: 0 0 16px 32px } .bar { clear: both } }
.support td { text-align: center } .support th span { writing-mode: vertical-rl; font-weight: 400 }
.support .wr { background: color-mix(in srgb, var(--ours) 40%, transparent) } .support .w, .support .r { background: color-mix(in srgb, var(--ours) 15%, transparent) }
@media (max-width: 700px) { section { overflow-x: auto } .graph { font-size: 11px; min-width: 680px } }
`

const HINT = 'Click a row to compare the others with it, or the title of a column to sort by it.'

/**
 * The script of the page. The report may be in the page itself, or in a shadow root of `.report`, as on the site, where
 * links don't reach. It uses nothing from outside this function but `HINT`, as only its text gets there.
 */
function client(HINT) {
  const root = document.querySelector('.report')?.shadowRoot ?? document
  const bar = root.querySelector('.bar'), all = (selector, el = root) => [...el.querySelectorAll(selector)]

  // A row that is clicked is 1.0x in its table, until it is clicked again. Bars stay as they are

  const times = r => `${r < .095 ? r.toFixed(2) : r < 99.95 ? r.toFixed(1) : Math.round(r).toLocaleString('en')}x`
  function pick(graph, row) {
    let old = graph.querySelector('.picked')
    if (old === row) row = null
    old?.classList.remove('picked')
    old?.querySelector('button').setAttribute('aria-pressed', 'false')
    row?.classList.add('picked')
    row?.querySelector('button').setAttribute('aria-pressed', 'true')
    graph.previousElementSibling.textContent = !row ? HINT
      : `1.0x is ${row.dataset.name}${row.dataset.rt ? ` on ${row.dataset.rt}` : ''}. Click it again for the numbers themselves.`

    let rows = all('tbody tr', graph)
    all('.head', graph).forEach((head, i) => {
      const cell = row => row.children[i + 2]
      let base = row && +cell(row).dataset.v // none where that row has no number: then the others keep theirs
      let unit = head.querySelector('[data-unit]')
      unit.textContent = base ? 'x' : unit.dataset.unit
      for (let td of rows.map(cell)) {
        td.querySelector('s')?.remove()
        if (base) {
          let line = document.createElement('s')
          line.style.setProperty('--x', Math.min(1, base / head.dataset.max))
          td.prepend(line)
        }
        let label = td.querySelector('span')
        if (!label) continue
        label.dataset.own ??= label.textContent
        label.textContent = base ? times(td.dataset.v / base) : label.dataset.own
      }
    })
  }
  for (let graph of all('.graph')) graph.tBodies[0].addEventListener('click', ev => {
    if (!ev.target.closest('a') && !getSelection().toString()) pick(graph, ev.target.closest('tr'))
  })

  // The title of a column sorts by it, until it is clicked again. A library counts by the best of its runtimes that are
  // shown, and its rows stay together, in their own order. Those without a number come last

  const sorted = all('thead').map(thead => {
    let body = thead.parentElement.tBodies[0], rows = [...body.rows]
    function sort() {
      let i = thead.querySelector('[aria-sort]')?.cellIndex
      const value = ({cells: {[i]: td}}) => {
        let v = parseFloat(td.dataset.v ?? td.textContent.replace(/[,+]/g, ''))
        return v >= 0 ? v : Infinity
      }
      let libs = [...Map.groupBy(rows, row => row.dataset.name).values()]
      if (i) {
        let best = new Map(libs.map(lib => [lib, Math.min(...lib.filter(row => !row.hidden).map(value))]))
        libs.sort((a, b) => best.get(a) - best.get(b))
      }
      body.append(...libs.flat())
    }
    thead.addEventListener('click', ev => {
      let th = ev.target.closest('.sort')?.parentElement
      if (!th) return
      let is_back = th.hasAttribute('aria-sort')
      thead.querySelector('[aria-sort]')?.removeAttribute('aria-sort')
      if (!is_back) th.setAttribute('aria-sort', 'ascending')
      sort()
    })
    return sort
  })

  // Runtimes to show. The name of a library is in the first row that is left of it

  const KEY = 'cbor-atoms-benchmarks-off', boxes = all('input', bar)
  function show_runtimes() {
    let off = boxes.filter(box => !box.checked).map(box => box.value)
    for (let row of all('tr[data-rt]')) row.hidden = off.includes(row.dataset.rt)
    for (let sort of sorted) sort()
    for (let graph of all('.graph')) {
      let last
      for (let row of all('tbody tr:not([hidden])', graph)) {
        row.classList.toggle('again', last === row.dataset.name)
        last = row.dataset.name
      }
    }
    return off
  }
  try { // throws where storage is blocked
    let off = JSON.parse(localStorage.getItem(KEY)) ?? []
    if (!boxes.every(box => off.includes(box.value))) for (let box of boxes) box.checked = !off.includes(box.value)
  } catch {}
  if (boxes.length) show_runtimes()
  for (let box of boxes) box.onchange = () => {
    let off = show_runtimes()
    try { localStorage.setItem(KEY, JSON.stringify(off)) } catch {}
  }

  // The bar: goes to each part, and marks the one at the top

  let links = all('a', bar), parts = links.map(a => root.getElementById(a.hash.slice(1)))
  function go(hash) {
    let el = hash.length > 1 && root.getElementById(hash.slice(1))
    if (!el) return
    el.scrollIntoView()
    el.tabIndex = -1 // so that Tab goes on from there
    el.focus({preventScroll: true})
  }
  root.addEventListener('click', ev => {
    let a = ev.target.closest('a[href^="#"]')
    if (!a || ev.button || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey) return
    ev.preventDefault()
    if (a.hash !== location.hash) history.pushState(null, '', a.hash)
    go(a.hash)
  })
  addEventListener('popstate', () => go(location.hash))

  let is_waiting = false
  function show_place() {
    is_waiting = false
    let edge = bar.getBoundingClientRect().bottom + 48, tops = parts.map(el => el.getBoundingClientRect().top)
    let top = Math.max(...tops.filter(y => y < edge)), at = tops.indexOf(top)
    links.forEach((a, i) => {
      if (i !== at) return a.removeAttribute('aria-current')
      if (a.hasAttribute('aria-current')) return
      a.setAttribute('aria-current', 'true')
      let row = a.parentElement, {left, right} = a.getBoundingClientRect(), box = row.getBoundingClientRect()
      if (left < box.left || right > box.right) row.scrollLeft += left - box.left - 40 // on a phone
    })
  }
  addEventListener('scroll', () => {
    if (!is_waiting) requestAnimationFrame(show_place)
    is_waiting = true
  }, {passive: true})
  const measure = () => {
    bar.parentElement.style.setProperty('--bar', `${bar.offsetHeight}px`)
    show_place()
  }
  new ResizeObserver(measure).observe(bar)
  measure()
  go(location.hash)
}

/** When, on what and with what it ran. Older results don't have all of it: a row without a value is left out. */
function about_table({date, ended, quick, machine, release, versions, runtimes}) {
  let {cpu, cores, threads, max_mhz, l3, memory, free, os, cpus, load} = machine
  const time = iso => `${iso.slice(0, 16).replace('T', ' ')} UTC`, gib = n => `${(n / 2**30).toFixed(1)} GiB`
  const some = (...parts) => parts.filter(Boolean).join(', ')
  if (release) versions = {...versions, 'cbor-atoms': `${release} (${versions['cbor-atoms']})`} // older results have only the commit
  let rows = {
    Started: time(date),
    Ended: ended && `${time(ended)}, after ${Math.round((Date.parse(ended) - Date.parse(date)) / 60_000) || 'less than 1'} min`,
    Mode: quick ? 'quick, so only rough' : 'full',
    CPU: cpu,
    Cores: some(cores && `${cores} cores`, threads && `${threads} threads`, max_mhz && `up to ${(max_mhz / 1000).toFixed(1)} GHz`, l3 && `${l3} of L3 cache`),
    'Ran on': cpus && `only CPUs ${cpus}`,
    Memory: memory && `${gib(memory)}, with ${gib(free)} free at the start`,
    System: os,
    'Load average': `${load.toFixed(1)} at the start`,
    Runtimes: Object.entries(runtimes).map(([name, {version, libs}]) => {
      let native = Object.keys(libs).filter(lib => libs[lib].native)
      return `${name} ${version ?? ''}${native.length ? `, with native code in ${native.join(', ')}` : ''}`
    }).join('; '),
    // scripts/release.mjs finds the commit of cbor-atoms in this text
    Libraries: Object.entries(versions).map(([name, v]) => `${name} ${v}`).join(', '),
  }
  return `<table class="about">
${Object.entries(rows).filter(([, v]) => v).map(([name, v]) => `<tr><th scope="row">${name}</th><td>${esc(v)}</td></tr>`).join('\n')}
</table>
<p class="meta">Written by <code>run.js</code>: see README.md for how to read this.</p>`
}

/** Only the rows that libs/index.js has, as older results have others, and the runtimes in order. */
function current(results) {
  const known = o => o && Object.fromEntries(Object.entries(o).filter(([name]) => LIBS[name]))
  let {libs, sizes, code, runtimes} = results
  const place = name => (RUNTIMES.indexOf(name) + 1) || Infinity
  return {...results, libs: Object.keys(LIBS).filter(name => libs.includes(name)), sizes: sizes.error ? sizes : known(sizes), code: known(code),
    runtimes: Object.fromEntries(Object.entries(runtimes).sort(([a], [b]) => place(a) - place(b) || 0).map(([name, r]) => [name, {...r, libs: known(r.libs)}]))}
}

/**
 * RESULTS.html, which needs no other file. It has all of results.json inside, so that it can be written again from itself.
 * The site takes it apart by its `<style>`, `<main>` and `<script>`s: see `benchmarks` in site/build.mjs.
 */
export function report(results) {
  results = current(results)
  let {quick, libs, sets, runtimes, sizes, code} = results, names = Object.keys(runtimes)
  let sections = sets.map(set => [set, set_section(set, libs, runtimes, code)]).filter(([, html]) => html)
  let size = size_section(sizes, code), support = support_section(names[0], libs, runtimes[names[0]].libs)
  const links = ids => ids.map(id => `<a href="#${esc(id)}">${esc(id)}</a>`).join('')

  let doc = `<h1>cbor-atoms benchmarks</h1>
${about_table(results)}
<div class="key">${[['time', 'time'], ['code', 'size of code'], ['output', 'size of output']].map(([kind, title]) =>
  `<span class="${kind}"><b>${title}</b> <i class="ours"></i>cbor-atoms <i></i>others</span>`).join('\n')}
<span><s></s>the row that you clicked</span>
<span><u></u>from the fastest to the slowest of ${quick ? 'two' : 'three'} rounds</span></div>
<p>Shorter is better. Bars are the median time of one call for the whole data set, in the fastest round. When the line of one bar
reaches the end of another, the two may well be the same. Each column has a scale of its own; a bar with a break is longer than it could show.
Click a row to make it 1.0x, and the others multiples of it. Point at a bar for more.
Click the title of a column to sort by it, each library by its best runtime, and again for the order from before.</p>
<p><b>Code</b> is what a bundler keeps of a library to encode, or to decode, that data set, minified and compressed with brotli.
<b>Output</b> is what <code>encode</code> writes. Both are the same on each runtime, so they are shown once.</p>
${details('What each row is', list(libs.map(name => `${link(name)}: ${rich(LIBS[name])}`)))}`
  for (let [runtime, {libs}] of Object.entries(runtimes)) for (let [name, {error}] of Object.entries(libs))
    if (error) doc += `<p><b>${esc(name)} failed on ${esc(runtime)}</b>: ${esc(first_error(error))}</p>\n`
  doc += `<div class="bar" role="navigation" aria-label="Results">
<div>${names.length > 1 ? `${names.map(name => `<label><input type="checkbox" value="${esc(name)}" autocomplete="off" checked>${esc(name)}</label>`).join('')}<span></span>` : ''}${links([size && 'size', support && 'support'].filter(Boolean))}</div>
<div>${links(sections.map(([set]) => set))}</div>
</div>
${sections.map(([, html]) => html).join('')}${size}${support}`

  return without_paths(`<!DOCTYPE html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>cbor-atoms benchmarks</title><style>${STYLE}</style>
<main>${doc}</main>
<script type="application/json" id="results">${JSON.stringify(results).replaceAll('<', '\\u003c')}</script>
<script>(${client})(${JSON.stringify(HINT)})</script>
</html>
`)
}

/** What `report` was given, from the page that it wrote. */
export const results_of = html => JSON.parse(/<script type="application\/json" id="results">([^<]*)</.exec(html)[1])

if (import.meta.main) {
  let path = resolve(import.meta.dirname, process.argv[2] ?? 'results'), is_page = path.endsWith('.html')
  let to = is_page ? path : resolve(path, 'RESULTS.html')
  writeFileSync(to, report(is_page ? results_of(readFileSync(path, 'utf8')) : JSON.parse(readFileSync(resolve(path, 'results.json'), 'utf8'))))
  console.log(`wrote ${without_paths(to)}`)
}
