// The `js` blocks of a page in Markdown as modules that run, and the results in their comments. The notation is in
// README.md. Runs anywhere, as the caller makes the URLs and imports them: scripts/test-docs.mjs does in Node, and
// site/lib/runner.js in a browser.

/**
 * @typedef {object} Block
 * @property {number} line of its first line of code, in the page, from 1
 * @property {string} code as in the page
 * @property {boolean} is_static marked as `js static`, so it can't run
 * @property {Set<string>} names that it has at the top level
 * @property {Map<Block, string[]>} from the names it takes from earlier blocks
 * @property {Result[]} results in its comments, to check
 * @property {{line: number, text: string}[]} unchecked its other comments
 * @property {string} checked the code, which gives each result to `$result`
 * @property {string} shown the code without the comments of its results, each line in its place
 *
 * @typedef {object} Result
 * @property {number} line of the comment
 * @property {number} at the line of the statement, which is the one before when the comment is by itself
 * @property {string} want what the value has to be
 * @property {string} text all of the comment, also any prose after the result
 */

/** The `js` blocks of a page. Throws for one that looks like it would be checked, but would not be.
 * @param {string} md @returns {Block[]} */
export function blocks_of(md) {
  let blocks = [], open, info, line = 0, code = ''
  for (let text of md.split(/\r?\n/)) {
    line++
    let fence = /^\s*(```+|~~~+)\s*(.*?)\s*$/.exec(text)
    // also in a quote, a list or another block, where it would not be found
    if (/^(?:[\s>*+-]|\d+[.)])*(?:```+|~~~+)\s*(?:js|javascript|mjs)\b/i.test(text) && (open || !/^```js( static)?$/.test(text)))
      throw new SyntaxError(`line ${line}: ${open ? 'the block before this one has no end'
        : 'a block of code starts with ```js or ```js static, and nothing before it'}`)
    if (!open) {
      if (!fence) continue
      ;[, open, info] = fence
      code = ''
    } else if (fence && !fence[2] && fence[1].startsWith(open)) {
      if (/^js\b/.test(info)) blocks.push(block_of(code, line - code.split('\n').length + 1, 'js' !== info, blocks))
      open = undefined
    } else code += `${text}\n`
  }
  if (open) throw new SyntaxError(`line ${line}: a block of code has no end`)
  return blocks
}

/** The module of a block, whose lines have the numbers of the page. It calls `await $result(line, fn)`, a global of
 * the caller, for each of its `results`; `check` takes that `fn`.
 * @param {Block} block @param {(block: Block) => string} url_of the module of an earlier block */
export const module_of = ({ line, from, checked, names }, url_of) =>
  [...from].map(([block, names]) => `import {${names}} from ${JSON.stringify(url_of(block))};`).join('')
    + '\n'.repeat(line - 1) + checked + `\nexport {${[...names]}}\n`

/** Runs blocks one after another, as they may share objects. `load` imports the module of one. A block that takes names
 * from one that failed is not run, and `needs` is that one.
 * @param {Block[]} blocks @param {(block: Block) => Promise<any>} load
 * @param {object} on
 * @param {(block: Block) => void} [on.start]
 * @param {(block: Block, result: Result, outcome: {ok: boolean, got: string}) => void} on.result
 * @param {(block: Block, end: {failed: boolean, err?: any, needs?: Block, left: Result[]}) => void | Promise<void>} on.end with the
 * results that it did not get to. The next block waits for it */
export async function run_blocks(blocks, load, on) {
  let bad = new Set()
  for (let block of blocks) {
    let left = new Map(block.results.map(z => [z.line, z])), needs = [...block.from.keys()].find(z => bad.has(z)), failed = !!needs, err
    on.start?.(block)
    globalThis.$result = async (line, fn) => {
      let result = left.get(line)
      left.delete(line)
      on.result(block, result, await check(fn, result.want))
    }
    if (!needs) try { await load(block) } catch (z) { failed = true; err = z }
    if (failed) bad.add(block)
    await on.end(block, { failed, err, needs, left: [...left.values()] })
  }
}

//////////////////////////////////////////////////////
// Names and lines, by regular expressions: what these get wrong is an error when the module runs

// Strings, templates and comments. A regular expression with a quote in it would confuse this.
const QUOTED = /'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`|\/\*[^]*?\*\/|\/\/.*/g

// `let a, b` has both, but of `let a = 1, b = 2` only the first is found
const DECLARE = /(?:(?:let|const|var)\s+(\{[^}]*\}|\[[^\]]*\]|[\w$]+(?:\s*,\s*[\w$]+)*)|(?:async\s+)?function\s*\*?\s*([\w$]+)|class\s+([\w$]+)|import\s+([^'"]*?)\s+from\b)/.source
const DECLARED = new RegExp(`^${DECLARE}`, 'gm') // at the top level
const DECLARED_INSIDE = new RegExp(`(?<![\\w$.])${DECLARE}`, 'g')
const PARAMETERS = /(?<!\b(?:if|for|await|while|switch)\s*)\(([^()]*)\)\s*(?:=>|\{)|(?<![\w$.])([\w$]+)\s*=>/g

const KEYS = /([{,]\s*)[\w$]+\s*:/g // of an object
// not after a dot, but after three
const USED = /(?<![\w$]|(?<!\.\.)\.)[a-z_$][\w$]*/gi

// These start no expression, or one that JavaScript would join to the line before
const NO_EXPRESSION = /^(?:[^\w$'"!~]|!=|(?:let|const|var|if|else|for|while|do|switch|try|return|throw|import|export|function|class|async\s+function)\b)/

// The ends and starts of lines that JavaScript joins to the next, or the one before
const JOINS_NEXT = /(?:[-+*/%=<>&|^?:,.([{!~]|(?<![\w$.])(?:in|of|instanceof|typeof|void|delete|new|await|async|yield|return|extends))$/
const JOINS_LAST = /^(?:[-+*/%=<>&|^?:,.([`]|!=|in(?:stanceof)?\b)/

/** The code with one _ for each template and for each pair of brackets, with all in it. What is not closed stays. */
function flat(code) {
  let last
  code = code.replace(/`(?:\\.|[^`\\])*`/g, '_')
  do { last = code; code = code.replace(/[([{][^()[\]{}]*[)\]}]/g, '_') } while (last !== code)
  return code
}
const BRACKETS = /[()[\]{}`]/

/** The names in a list of them, as after `let` or `import`, or the parameters of a function. */
const names_in = text => text.replace(/[{}[\]]|\.\.\./g, ' ').split(',')
  .map(z => z.split('=')[0].split(/\bas\b|:/).pop().trim()).filter(z => /^[\w$]+$/.test(z))

const names_of = (code, pattern) => new Set(Array.from(code.matchAll(pattern), z => names_in(z.slice(1).find(z => z) ?? '')).flat())

/** Why a line can't have a result, if so. `name` is that of a declaration. */
function unfit(plain, name, before, after) {
  let outer = flat(plain).replace(/;$/, '')
  if (BRACKETS.test(outer) || !name && NO_EXPRESSION.test(plain)) return 'only an expression, or a declaration of one name, all on one line, can have a result'
  if (outer.includes(';') || name && outer.includes(',')) return 'only one statement on a line can have a result'
  if (JOINS_NEXT.test(before) || JOINS_LAST.test(after)) return 'this line is one statement with its neighbor, so it can have no result'
}

/** One block, after the `earlier` ones of its page. With `is_edited`, its comments don't matter: each line that can have a result
 * has one, and `want` is empty.
 * @param {string} code @param {number} line @param {boolean} is_static @param {Block[]} earlier @returns {Block} */
export function block_of(code, line, is_static, earlier, is_edited = false) {
  let comments = [] // where each starts
  let bare = code.replace(QUOTED, (z, at) => {
    if ('`' === z[0]) return z // may use names, and one too many does no harm
    if (z.startsWith('//')) comments.push(at)
    return z.replace(/[^\n]/g, '/' === z[0] ? ' ' : '_').replace(/^_|_$/g, "'")
  })

  let names = names_of(bare, DECLARED), from = new Map()
  let used = new Set(bare.replace(KEYS, '$1').match(USED)).difference(names)
    .difference(names_of(bare, DECLARED_INSIDE)).difference(names_of(bare, PARAMETERS))
  if (!is_static) for (let block of earlier.toReversed()) {
    let some = [...used.intersection(block.names)]
    if (!some.length) continue
    if (block.is_static) throw new SyntaxError(`line ${line}: ${some} would come from the static block at line ${block.line}`)
    from.set(block, some)
    for (let name of some) used.delete(name)
  }

  let results = [], unchecked = [], start = 0, used_row, shown = code.split('\n')
  let checked = is_static ? code : code.split('\n').map((text, i) => {
    let begin = start, row = i, at = comments.find(at => at >= begin && at <= begin + text.length)
    start += text.length + 1
    if (i === used_row) return text
    let plain = bare.slice(begin, begin + text.length).trimEnd(), [, name] = /^(?:let|const|var)\s+([\w$]+)\s*=/.exec(plain) ?? []
    const why_unfit = () => unfit(plain, name, bare.slice(0, begin).trimEnd(), bare.slice(start).trimStart())
    const with_result = line => {
      // in an array, as an async function would wait for a promise that lacks its `await`
      let statement = text.slice(0, plain.length)
      return name ? `${statement}; await $result(${line}, async () => [${name}])`
        : `await $result(${line}, async () => [(${statement.replace(/;$/, '')})])`
    }
    if (is_edited) {
      if (!plain || /^\s/.test(plain) || BRACKETS.test(flat(bare.slice(0, begin))) || why_unfit()) return text
      results.push({ line: line + i, at: line + i, want: '', text: '' })
      return with_result(line + i)
    }

    if (undefined === at) { // the line below may be only a comment, with the result
      if (!comments.includes(start)) return text
      at = start
      row++
    }

    let comment = code.slice(at + 2).split('\n', 1)[0].trim(), want = want_of(comment)
    if (!want || !plain || /^\s/.test(plain)) {
      if (row === i) unchecked.push({ line: line + i, text: comment }) // else when it is at that line
      return text
    }
    let why = why_unfit()
      ?? (/^throws\b(?! [A-Z]\w*$)/.test(want) ? 'name the class of what it throws' : undefined)
    if (why) throw new SyntaxError(`line ${line + row}: ${why}: ${want}`)

    used_row = row
    results.push({ line: line + row, at: line + i, want, text: comment })
    if (row !== i) shown[row] = ''
    shown[i] = text.slice(0, plain.length)
    return with_result(line + row)
  }).join('\n')
  return { line, code, is_static, names, from, results, unchecked, checked, shown: shown.join('\n') }
}

/** The result in a comment, up to any `;`. None when it starts with a word in lowercase, other than these. */
function want_of(comment) {
  let want = /^(?:(['"`])(?:\\.|(?!\1)[^\\])*\1|[^;])*/.exec(comment)[0].trim()
  return /^(?!(?:true|false|null|undefined|throws|(?:[\da-f]{2})+)(?![\w$]))\p{Ll}/u.test(want) ? '' : want
}

//////////////////////////////////////////////////////
// Values

/** Whether `fn`, which a module gave to `$result`, has the result `want`; and what it has, as text.
 * @param {() => Promise<[any]>} fn @param {string} want @returns {Promise<{ok: boolean, got: string}>} */
export async function check(fn, want) {
  let value
  try { [value] = await fn() }
  catch (err) {
    let got = `throws ${err?.name ?? show(err)}`
    // a TypeError may also be of a mistake in the example, such as 'x is not a function': only its message would tell
    return { ok: got === want, got: err?.message ? `${got}: ${err.message}` : got }
  }
  let got = show(value), bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : value
  if (!(bytes instanceof Uint8Array)) return { ok: is_like(got, want), got }
  let hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(' ')
  return { ok: is_like(got, want) || is_like(hex, want), got: /^[A-Z]/.test(want) ? got : hex }
}

const STRING = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/.source

const is_like = (got, want) => new RegExp(`^${
  // a string, which has to be the same; anything; and what has a meaning in a regular expression
  plain(want).replace(new RegExp(`${STRING}|\\.{2,}|…|[\\\\^$.*+?()[\\]{}|]`, 'g'), z =>
    /^(?:\.\.|…)/.test(z) ? '.*' : z.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'))}$`, 's').test(plain(got))

/** With one style of quotes, none for a key that needs none, and spaces only in strings and between words. */
const plain = text => text.replace(new RegExp(`${STRING}(\\s*:)?|\\s+`, 'g'), (z, quote, inner, key, at) => {
  if (!quote) return /[\w$]/.test(text[at - 1]) && /[\w$]/.test(text[at + z.length]) ? ' ' : ''
  if (key && /^[\w$]+$/.test(inner)) return `${inner}:`
  if ('"' !== quote) inner = inner.replace(/\\(['`])|"/g, (z, other) => other ?? '\\"')
  return `"${inner}"${key ? ':' : ''}`
})

function show(v) {
  if ('string' === typeof v) return JSON.stringify(v)
  if ('bigint' === typeof v) return `${v}n`
  if ('function' === typeof v) return `Function ${v.name}`
  if (Object.is(v, -0)) return '-0'
  if (null === v || 'object' !== typeof v) return String(v)
  if (v instanceof Error) return v.name // messages differ between engines
  if (v instanceof Date) return isNaN(+v) ? 'Invalid Date' : v.toISOString()
  if (v instanceof URL) return `URL ${v.href}`

  let kind = Object.prototype.toString.call(v).slice(8, -1) // `Map` for a CBORMap too
  if (kind.startsWith('Temporal.')) return `${kind} ${v}`
  if (Array.isArray(v)) return `[${v.map(show).join(', ')}]`
  if (ArrayBuffer.isView(v) && 'DataView' !== kind) return `${kind} [${Array.from(v, show).join(', ')}]`
  if (v instanceof Set) return `${kind} {${Array.from(v, show).join(', ')}}`
  if (v instanceof Map) return `${kind} {${Array.from(v, z => z.map(show).join(' => ')).join(', ')}}`

  // not by v.constructor, which may be a key of the data
  let name = Object.getPrototypeOf(v)?.constructor?.name || 'Object'
  return `${'Object' === name ? '' : `${name} `}{${Object.keys(v).map(k => `${/^[\w$]+$/.test(k) ? k : JSON.stringify(k)}: ${show(v[k])}`).join(', ')}}`
}
