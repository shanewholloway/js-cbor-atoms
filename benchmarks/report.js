// RESULTS.md, from what run.js collected
import { LIBS } from './libs/index.js'
import { ABOUT } from './data.js'

export const table = (head, rows) => {
  let all = [head, ...rows], w = head.map((_, i) => Math.max(...all.map(r => String(r[i] ?? '').length)))
  const line = r => `| ${w.map((n, i) => String(r[i] ?? '')[i ? 'padStart' : 'padEnd'](n)).join(' | ')} |\n`
  return line(head) + `|${w.map((n, i) => i ? '-'.repeat(n+1)+':' : ':'+'-'.repeat(n+1)).join('|')}|\n` + rows.map(line).join('') + '\n'
}

/** The line that says what is wrong, of an error with its stack. */
const first_error = text => (text.split('\n').find(line => /^\s*(\w*Error|error)\b/.test(line)) ?? text.split('\n')[0]).trim()

/** How much slower than the fastest round the slowest was, in %. */
export const apart = ({rounds}) => 100 * (Math.max(...rounds) / Math.min(...rounds) - 1)

export const ms = v => v < 1 ? v.toPrecision(2) : v.toFixed(v < 10 ? 2 : 1)

export function report({date, quick, machine, versions, libs, sets, runtimes, sizes}) {
  let doc = `# Results

${date.slice(0, 10)}, ${quick ? 'in **quick** mode, so only rough' : 'in full mode'}. ${machine.cpu}; ${machine.os}; ` +
`${machine.cpus ? `only on CPUs ${machine.cpus}; ` : ''}load average ${machine.load.toFixed(1)} at the start. Written by \`run.js\`: see README.md for how to read this.

${Object.entries(versions).map(([name, v]) => `${name} ${v}`).join(', ')}.

`
  doc += `- **ms**: median time of one call for the whole data set, in the fastest of ${quick ? 'two' : 'three'} rounds.\n`
  doc += '- **x JSON**: that, as a multiple of `JSON.stringify` or `JSON.parse` of the same data, to or from a string. Less is faster.\n'
  doc += '- **rounds**: how much slower the slowest round was than the fastest. Two results that are closer than that may well be the same.\n\n'
  doc += libs.map(name => `- \`${name}\`: ${LIBS[name]}\n`).join('') + '\n'

  for (let [runtime, {version, libs: rows}] of Object.entries(runtimes)) {
    doc += `## ${runtime} ${version ?? ''}\n\n`
    let native = Object.entries(rows).filter(([, r]) => r.native).map(([name]) => name)
    doc += `Native code: ${native.join(', ') || 'none'}.\n\n`
    for (let [name, {error}] of Object.entries(rows)) if (error) doc += `**${name} failed**: ${first_error(error)}\n\n`
    for (let set of sets) {
      const cells = (name, direction) => {
        let t = rows[name].times?.[`${direction}:${set}`], json = rows.json?.times?.[`${direction}:${set}`]
        return t ? [ms(t.ms), json ? (t.ms / json.ms).toFixed(1) + 'x' : '', `+${apart(t).toFixed(0)}%`]
          : [rows[name].sets?.[set][direction]?.match(/^\w+/)[0] ?? '', '', '']
      }
      doc += `### ${set}\n\n${ABOUT[set][0].toUpperCase() + ABOUT[set].slice(1)}.\n\n`
      let shown = libs.map(name => {
        let {encode, decode, bytes} = rows[name].sets?.[set] ?? {}
        return [name, ...cells(name, 'encode'), ...cells(name, 'decode'), encode?.startsWith('ok') ? bytes : '',
          [encode?.startsWith('ok: ') && `writes ${encode.slice(4)}`, decode?.startsWith('ok: ') && `gives ${decode.slice(4)}`]
            .filter(Boolean).join('; ')]
      }).filter(row => row.slice(1).some(Boolean))
      if (shown.length) doc += table(['', 'encode ms', 'x JSON', 'rounds', 'decode ms', 'x JSON', 'rounds', 'bytes', 'notes'], shown)
      let bad = libs.flatMap(name => ['encode', 'decode'].map(direction => [name, direction, rows[name].sets?.[set][direction]]))
        .filter(([,, why]) => why && !why.startsWith('ok'))
      if (bad.length) doc += `Not timed:\n\n${bad.map(([name, direction, why]) => `- ${name}, ${direction}: ${why}\n`).join('')}\n`
    }
  }

  doc += `## Size\n\nOf \`encode\` plus \`decode\`, bundled by Bun for browsers, in bytes, with its stand-ins for \`Buffer\` and streams where a library needs them. Of atoms-by-hand, those for \`records\`; atoms-keys-unchecked has only that \`decode\`; atoms-untagged has only \`encode\`.\n\n`
  doc += sizes.error ? `**failed**: ${first_error(sizes.error)}\n\n` : table(['', 'minified', 'brotli'],
    Object.entries(sizes).map(([name, s]) => [name, s.minified ?? 'failed', s.brotli]))

  let [runtime, {libs: rows}] = Object.entries(runtimes)[0], names = libs.filter(name => rows[name].supports)
  if (names.length) {
    doc += `## Support\n\nWith default settings, in ${runtime}. **w**: writes it right; **r**: reads it right; -: neither; empty: not for this row. results.json has the reasons.\n\n`
    const cell = ({encode, decode}) =>
      (encode?.startsWith('ok') ? 'w' : '') + (decode?.startsWith('ok') ? 'r' : '') || (encode ?? decode ? '-' : '')
    doc += table(['', ...names], Object.keys(rows[names[0]].supports).map(f =>
      [f, ...names.map(name => cell(rows[name].supports[f]))]))
  }
  return doc
}
