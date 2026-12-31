// RESULTS.html, from what run.js collected: `node report.js results` writes it again from results.json.
// The graphs are HTML and CSS only, without a script, and the page needs nothing from elsewhere.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { BUILT_IN, LIBS, without_paths } from './libs/index.js'
import { ABOUT } from './data.js'

/** The line that says what is wrong, of an error with its stack. */
const first_error = text => (text.split('\n').find(line => /^\s*(\w*Error|error)\b/.test(line)) ?? text.split('\n')[0]).trim()

/** How much slower than the fastest round the slowest was, in %. */
export const apart = ({rounds}) => 100 * (Math.max(...rounds) / Math.min(...rounds) - 1)

export const ms = v => v < 1 ? v.toPrecision(2) : v.toFixed(v < 10 ? 2 : 1)

const esc = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)
/** Text with `code` and **bold**, as LIBS and ABOUT have. */
const rich = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
const upper = s => s[0].toUpperCase() + s.slice(1)
const count = n => n.toLocaleString('en')

const ours = name => name.startsWith('atoms')

/** A graph shows up to this many times the median, or our own longest: far longer bars get a break, or they would flatten the others. */
const LONG = 4

/**
 * One graph: a column of bars from zero, on a scale of its own.
 * Each of `cells`, one for each of `names`, is `{v, to, label, tip}`, with `to` the end of its whisker; or `{none}`, a text
 * in place of the bar. `base` is where the dashed line goes.
 * @returns {string[]} the HTML inside each cell
 */
function bars(names, cells, base) {
  let vs = cells.flatMap(c => c.v ?? []).sort((a, b) => a - b), longest = cells => Math.max(base ?? 0, ...cells.map(c => c.to ?? c.v ?? 0))
  let cap = Math.max(LONG * vs[vs.length >> 1], longest(cells.filter((_, i) => ours(names[i]))))
  let max = longest(cells) > 1.5 * cap ? cap : longest(cells), at = v => (Math.min(v, max) / max).toFixed(4)
  let line = base ? `<s style="--x:${at(base)}"></s>` : ''
  return cells.map(({v, to = v, label, tip, none}) => {
    if (null == v) return `${line}<em>${esc(none ?? '')}</em>`
    let cut = v > max
    return `${line}<i${cut ? ' class="cut"' : ''} style="--x:${at(v)}"></i>` +
      (to > v && !cut ? `<u style="--x:${at(v)};--to:${at(to)}"></u>` : '') +
      `<span style="--x:${at(to)}">${esc(label)}</span><div class="tip">${tip.map(esc).join('<br>')}</div>`
  })
}

/**
 * Rows of a name and its bars; `columns` is `[kind, title, cells of all names, base]` for each graph.
 * The kind is `time`, `code` or `output`, and sets the colors.
 */
function graph(names, columns) {
  let drawn = columns.map(([, , cells, base]) => bars(names, cells, base))
  return `<div class="graph" style="--n:${columns.length}"><div></div>${columns.map(([, title]) => `<div class="head">${title}</div>`).join('')}
${names.map((name, i) => `<div class="name${ours(name) ? ' ours' : ''}">${esc(name)}</div>${drawn.map((cells, c) => `<div class="cell ${columns[c][0]}${ours(name) ? ' ours' : ''}">${cells[i]}</div>`).join('')}`).join('\n')}
</div>\n`
}

const table = (head, rows) => `<div class="wide"><table><tr>${head.map(s => `<th>${esc(s)}</th>`).join('')}</tr>
${rows.map(r => `<tr>${r.map((s, i) => i ? `<td>${esc(s ?? '')}</td>` : `<th>${esc(s)}</th>`).join('')}</tr>`).join('\n')}
</table></div>\n`

const details = (title, html) => `<details><summary>${title}</summary>\n${html}</details>\n`

const list = items => items.length ? `<ul>${items.map(s => `<li>${s}</li>`).join('\n')}</ul>\n` : ''

/** Sizes that size.js gives for code, and the one with a graph for each data set. */
const KINDS = ['minified', 'brotli', 'zstd'], KIND = 'brotli'

/** Why sizes failed, as `[name, error]`, each reason of a library once. */
export const size_failures = (sizes, code = {}) => Object.entries(sizes).flatMap(([name, both]) =>
  [...new Set([both, ...Object.values(code[name] ?? {})].flatMap(size => size.error ?? []))].map(error => [name, error]))

function set_section(set, libs, rows, code) {
  const time = (name, direction) => rows[name].times?.[`${direction}:${set}`]
  const json = direction => rows.json?.times?.[`${direction}:${set}`]?.ms
  const ratio = (name, direction) => json(direction) ? (time(name, direction).ms / json(direction)).toFixed(1) + 'x' : ''
  const said = (name, direction) => rows[name].sets?.[set]?.[direction]
  const right = (name, direction) => said(name, direction)?.startsWith('ok')
  const bytes = name => right(name, 'encode') ? rows[name].sets[set].bytes : undefined
  /** Sizes of the code, only for what is right; undefined also in results from before these were measured. */
  const code_of = (name, direction) => right(name, direction)
    ? code?.[name]?.[`${direction}:${set}`] ?? code?.[name]?.[direction] : undefined

  let shown = libs.filter(name => said(name, 'encode') || said(name, 'decode'))
  if (!shown.length) return ''

  let columns = ['encode', 'decode'].flatMap(direction => {
    let base = json(direction), fn = 'encode' === direction ? 'JSON.stringify' : 'JSON.parse'
    let times = ['time', `<b>${direction}</b> ${base ? `x JSON; <code>${fn}</code> takes ${ms(base)} ms` : 'ms; not compared to JSON'}`,
      shown.map(name => {
        let t = time(name, direction)
        if (!t) return {none: said(name, direction)?.match(/^\w+/)[0].replace(/^ok$/, 'failed')}
        return {v: t.ms, to: Math.max(...t.rounds), label: ratio(name, direction) || ms(t.ms), tip: [
          `${name}, ${direction}`, `${ms(t.ms)} ms, median of the fastest round`,
          ...base ? [`${ratio(name, direction)} the time of ${fn}`] : [],
          `slowest round: ${ms(Math.max(...t.rounds))} ms, +${apart(t).toFixed(0)}%`,
        ]}
      }), base]
    return shown.some(name => code_of(name, direction)) ? [times, ['code', `<b>${direction} code</b> bytes, ${KIND}`, shown.map(name => {
      let n = code_of(name, direction)
      if (!n) return {none: right(name, direction) && BUILT_IN.includes(name) ? '0' : ''}
      return n[KIND] ? {v: n[KIND], label: count(n[KIND]), tip: [`${name}, ${direction} code`, ...KINDS.map(kind => `${count(n[kind])} bytes, ${kind}`)]} : {none: 'failed'}
    })]] : [times]
  })
  if (shown.some(name => bytes(name))) columns.push(['output', '<b>output</b> bytes written', shown.map(name => {
    let n = bytes(name)
    return n ? {v: n, label: count(n), tip: [name, `${count(n)} bytes written`]} : {}
  }), bytes('json')])

  let notes = shown.flatMap(name => [['encode', 'writes'], ['decode', 'gives']].flatMap(([direction, verb]) => {
    let why = said(name, direction)
    return !why || 'ok' === why ? [] : why.startsWith('ok: ') ? `${esc(name)} ${verb} ${esc(why.slice(4))}`
      : why.startsWith('ok') ? [] : `${esc(name)}, ${direction}, not timed: ${esc(why)}`
  }))
  let coded = shown.some(name => code_of(name, 'encode') || code_of(name, 'decode'))
  const head = direction => [`${direction} ms`, 'x JSON', 'rounds', ...coded ? KINDS.map(kind => `${direction} code, ${kind}`) : []]
  const cells = (name, direction) => {
    let t = time(name, direction), n = code_of(name, direction)
    return [...t ? [ms(t.ms), ratio(name, direction), `+${apart(t).toFixed(0)}%`] : ['', '', ''],
      ...coded ? KINDS.map(kind => n?.[kind] ?? (n?.error ? 'failed' : right(name, direction) && BUILT_IN.includes(name) ? 0 : '')) : []]
  }
  return `<section><h3>${esc(set)}</h3><p>${rich(upper(ABOUT[set]))}.</p>
${graph(shown, columns)}${list(notes)}${details('Numbers', table(['', ...head('encode'), ...head('decode'), 'output'],
    shown.map(name => [name, ...cells(name, 'encode'), ...cells(name, 'decode'), bytes(name)])))}</section>\n`
}

function size_section(sizes, code) {
  let doc = `<h2>Size</h2><p>Of the code of <code>encode</code> and <code>decode</code> together, bundled by Bun for browsers, in bytes, with its stand-ins for <code>Buffer</code> and streams where a library needs them. Of atoms-by-hand, those for <code>records</code>; atoms-keys-unchecked has only that <code>decode</code>; atoms-untagged has only <code>encode</code>.</p>\n`
  if (sizes.error) return doc + `<p><b>failed</b>: ${esc(first_error(sizes.error))}</p>\n`
  let names = Object.keys(sizes)
  let kinds = KINDS.filter(kind => names.every(name => sizes[name].error || sizes[name][kind])) // older results have no zstd
  return !names.length ? '' : doc + `<section>${graph(names, kinds.map(kind => ['code', `<b>${kind}</b> bytes`, names.map(name => {
    let n = sizes[name][kind]
    return n ? {v: n, label: count(n), tip: [name, `${count(n)} bytes, ${kind}`]} : {none: 'failed'}
  })]))}${list(size_failures(sizes, code).map(([name, error]) => `<b>${esc(name)} failed</b>: ${esc(first_error(error))}`))}</section>\n`
}

function support_section(runtime, libs, rows) {
  let names = libs.filter(name => rows[name].supports)
  if (!names.length) return ''
  const cell = ({encode, decode} = {}) => {
    let s = (encode?.startsWith('ok') ? 'w' : '') + (decode?.startsWith('ok') ? 'r' : '') || (encode ?? decode ? '-' : '')
    return `<td class="${'-' === s ? 'no' : s}">${s}</td>`
  }
  return `<h2>Support</h2><p>With default settings, in ${esc(runtime)}. <b>w</b>: writes it right; <b>r</b>: reads it right; -: neither; empty: not for this row. results.json has the reasons.</p>
<div class="wide"><table class="support"><tr><th></th>${names.map(name => `<th><span>${esc(name)}</span></th>`).join('')}</tr>
${Object.keys(rows[names[0]].supports).map(f => `<tr><th>${esc(f)}</th>${names.map(name => cell(rows[name].supports[f])).join('')}</tr>`).join('\n')}
</table></div>\n`
}

const STYLE = `
:root { color-scheme: light dark; --page: light-dark(#f9f9f9, #0b0b0b); --surface: light-dark(#fff, #191919);
  --ink: light-dark(#191919, #efefef); --soft: light-dark(#666, #9c9c9c); --line: light-dark(#e7e7e7, #303030);
  --axis: light-dark(#c2c2c2, #474747); --ours: light-dark(#257de0, #338ced); --other: light-dark(#98b8e0, #405e81) }
/* Each kind of graph has a hue; above, that of times. The pale ones have at least 2:1 to --surface */
.code { --ours: light-dark(#f47230, #e76624); --other: light-dark(#dfaa93, #7f503c) }
.output { --ours: light-dark(#00b894, #00a888); --other: light-dark(#9abdb1, #3b6357) }
body { font: 15px/1.45 system-ui, sans-serif; color: var(--ink); background: var(--page); max-width: 1200px; margin: 0 auto; padding: 24px 16px 64px }
h1, h2, h3 { line-height: 1.2; margin: 0 } h2 { margin-top: 40px } p { margin: 8px 0 }
ul { padding-left: 20px; margin: 8px 0 } section ul, section > p, details, .meta { color: var(--soft); font-size: 13px }
section { background: var(--surface); border: 1px solid var(--line); border-radius: 8px; padding: 16px; margin: 16px 0 }
li { overflow-wrap: anywhere } summary { cursor: pointer }
.graph { display: grid; grid-template-columns: max-content repeat(var(--n), minmax(0, 1fr)); column-gap: 20px; margin: 12px 0; font-size: 13px }
.head { color: var(--soft); padding-bottom: 6px; align-self: end } .head b { color: var(--ink) }
.name { line-height: 22px; color: var(--soft) } .name.ours { color: var(--ink); font-weight: 600 }
/* 4.5em are for the label, after the longest bar */
.cell { position: relative; height: 22px; border-left: 1px solid var(--axis); --w: calc(100% - 4.5em) }
.cell > * { position: absolute }
.cell i { left: 0; top: 4px; height: 14px; width: calc(var(--x) * var(--w)); background: var(--other); border-radius: 0 4px 4px 0 }
.cell.ours i { background: var(--ours) }
.cell i.cut { border-radius: 0; clip-path: polygon(0 0, calc(100% - 10px) 0, calc(100% - 14px) 100%, calc(100% - 8px) 100%, calc(100% - 4px) 0, 100% 0, 100% 100%, 0 100%) }
.cell u { left: calc(var(--x) * var(--w)); width: calc((var(--to) - var(--x)) * var(--w)); top: 10px; height: 2px; background: var(--ink) }
.cell s { left: calc(var(--x) * var(--w)); top: 0; bottom: 0; border-left: 1.5px dashed var(--soft); z-index: 1 }
.cell span { z-index: 1; background: var(--surface); left: calc(var(--x) * var(--w) + 6px); line-height: 22px; white-space: nowrap; font-variant-numeric: tabular-nums }
.cell em { left: 6px; line-height: 22px; color: var(--soft) }
.cell .tip { display: none; z-index: 2; left: 24px; top: 24px; width: max-content; padding: 6px 10px; pointer-events: none;
  background: var(--surface); border: 1px solid var(--axis); border-radius: 6px; box-shadow: 0 2px 8px #0003 }
.cell:hover i { filter: brightness(.85) } .cell:hover .tip { display: block } .cell:last-child .tip { left: auto; right: 0 }
.key { display: flex; flex-wrap: wrap; gap: 4px 20px; font-size: 13px; margin: 12px 0 }
.key i { display: inline-block; width: 14px; height: 10px; border-radius: 0 3px 3px 0; margin: 0 6px; background: var(--other) } .key i.ours { background: var(--ours) }
.key u { display: inline-block; width: 18px; height: 2px; background: var(--ink); margin-right: 6px; vertical-align: middle }
.key s { display: inline-block; height: 14px; border-left: 1.5px dashed var(--soft); margin-right: 8px; vertical-align: middle }
.wide { overflow-x: auto } table { border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; color: var(--ink) }
td, th { padding: 3px 10px; border-bottom: 1px solid var(--line); text-align: right } tr > th:first-child { text-align: left; font-weight: 400; white-space: nowrap }
.support td { text-align: center } .support th span { writing-mode: vertical-rl; font-weight: 400 }
.support .wr { background: color-mix(in srgb, var(--ours) 40%, transparent) } .support .w, .support .r { background: color-mix(in srgb, var(--ours) 15%, transparent) }
@media (max-width: 700px) { section { overflow-x: auto } .graph { column-gap: 10px; font-size: 11px; min-width: 640px } }
`

export function report({date, quick, machine, versions, libs, sets, runtimes, sizes, code}) {
  let rounds = quick ? 'two' : 'three', doc = `<!DOCTYPE html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>cbor-atoms benchmarks</title><style>${STYLE}</style>
<h1>cbor-atoms benchmarks</h1>
<p>${date.slice(0, 10)}, ${quick ? 'in <b>quick</b> mode, so only rough' : 'in full mode'}. ${esc(machine.cpu)}; ${esc(machine.os)}; ` +
`${machine.cpus ? `only on CPUs ${esc(machine.cpus)}; ` : ''}load average ${machine.load.toFixed(1)} at the start.</p>
<p class="meta">${Object.entries(versions).map(([name, v]) => esc(`${name} ${v}`)).join(', ')}. Written by <code>run.js</code>: see README.md for how to read this.</p>
<div class="key">${[['time', 'time'], ['code', 'size of code'], ['output', 'size of output']].map(([kind, title]) =>
  `<span class="${kind}"><b>${title}</b> <i class="ours"></i>cbor-atoms <i></i>others</span>`).join('\n')}
<span><s></s>JSON</span>
<span><u></u>from the fastest to the slowest of ${rounds} rounds</span></div>
<p>Shorter is better. Bars are the median time of one call for the whole data set, in the fastest round. When the line of one bar
reaches the end of another, the two may well be the same. Each graph has a scale of its own; a bar with a break is longer than it could show.
Point at a bar for more.</p>
<p><b>Code</b> is what a bundler keeps of a library to encode, or to decode, that data set, minified and compressed with brotli.
JSON is built in, so 0. <b>Output</b> is what <code>encode</code> writes.</p>
${details('What each row is', list(libs.map(name => `<code>${esc(name)}</code>: ${rich(LIBS[name])}`)))}`

  for (let [runtime, {version, libs: rows}] of Object.entries(runtimes)) {
    let native = Object.entries(rows).filter(([, r]) => r.native).map(([name]) => name)
    doc += `<h2>${esc(runtime)} ${esc(version ?? '')}</h2><p>Native code: ${esc(native.join(', ') || 'none')}.</p>\n`
    for (let [name, {error}] of Object.entries(rows)) if (error) doc += `<p><b>${esc(name)} failed</b>: ${esc(first_error(error))}</p>\n`
    for (let set of sets) doc += set_section(set, libs, rows, code)
  }
  let [runtime, {libs: rows}] = Object.entries(runtimes)[0]
  return without_paths(doc + size_section(sizes, code) + support_section(runtime, libs, rows) + '</html>\n')
}

if (import.meta.main) {
  let dir = resolve(import.meta.dirname, process.argv[2] ?? 'results')
  writeFileSync(resolve(dir, 'RESULTS.html'), report(JSON.parse(readFileSync(resolve(dir, 'results.json'), 'utf8'))))
  console.log(`wrote ${without_paths(dir + '/')}RESULTS.html`)
}
