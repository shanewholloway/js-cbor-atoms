// Editors and code in colors, by CodeMirror, which the import map gets from a CDN. All of its packages have to share one
// copy of @codemirror/state and the like, so the import map has each of them, with its version.
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { javascript, javascriptLanguage } from '@codemirror/lang-javascript'
import { HighlightStyle, LRLanguage, bracketMatching, indentOnInput, indentService, syntaxHighlighting } from '@codemirror/language'
import { EditorView, keymap, lineNumbers } from '@codemirror/view'
import { parseMixed } from '@lezer/common'
import { highlightCode, tags } from '@lezer/highlight'
import { parser as html } from '@lezer/html'
import { StyleModule } from 'style-mod'

// the colors of CBOR, for what becomes that kind
const colors = HighlightStyle.define([
  { tag: [tags.keyword, tags.tagName], color: 'var(--cbor-container)' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp, tags.attributeValue], color: 'var(--cbor-text)' },
  { tag: [tags.number, tags.attributeName], color: 'var(--cbor-number)' },
  { tag: [tags.bool, tags.null, tags.atom], color: 'var(--cbor-simple)' },
  { tag: [tags.comment, tags.documentMeta], color: 'var(--cbor-dim)', fontStyle: 'italic' },
])
const look = EditorView.theme({
  '&': { background: 'var(--cbor-panel)', color: 'inherit' },
  '&.cm-focused': { outline: '2px solid var(--cbor-number)', outlineOffset: '-2px' },
  '.cm-scroller': { font: 'inherit', lineHeight: 'inherit' },
  '.cm-content': { padding: '.6rem 0', caretColor: 'currentColor' },
  '.cm-line': { padding: '0 .6rem' },
  '.cm-gutters': { background: 'none', border: 0, color: 'var(--cbor-dim)' },
  '&.cm-focused .cm-matchingBracket': { background: 'var(--cbor-line)' },
  '&.cm-focused .cm-nonmatchingBracket': { background: 'none', color: 'var(--cbor-error)' },
})

/**
 * An editor for JavaScript or HTML, at the end of `parent`, which may be in a shadow root.
 * Tab indents; Escape, then Tab, leaves it.
 * @param {HTMLElement} parent
 * @param {object} options
 * @param {string} options.code   what to begin with
 * @param {string} options.label   for screen readers
 * @param {(code: string) => void} options.on_change   also after `code` is set
 * @param {() => void} [options.on_run]   for Ctrl or ⌘ + Enter
 * @param {'module' | 'value' | 'html'} [options.kind]   a value is only that, as `{a: 1}`; html is a whole page
 */
export function create_editor(parent, { code, label, on_change, on_run, kind='module' }) {
  let view = new EditorView({
    parent, root: parent.getRootNode(), doc: code,
    extensions: [
      keymap.of([...on_run ? [{ key: 'Mod-Enter', run() { on_run(); return true } }] : [],
        ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
      KINDS[kind],
      history(), indentOnInput(), bracketMatching(), closeBrackets(), syntaxHighlighting(colors), look,
      EditorView.contentAttributes.of({ 'aria-label': `${label}. Escape, then Tab, leaves it` }),
      EditorView.updateListener.of(ev => { if (ev.docChanged) on_change(ev.state.doc.toString()) }),
    ],
  })
  return {
    get code() { return view.state.doc.toString() },
    set code(text) {
      if (text !== this.code) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
    },
    /** Selects a line, counted from 1. */
    go_to(n) {
      let { from, to } = view.state.doc.line(Math.min(n, view.state.doc.lines))
      view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true })
      view.focus()
    },
  }
}

const js = javascriptLanguage.parser
const PARSERS = { js, html: html.configure({ wrap: parseMixed(node => 'ScriptText' === node.name ? { parser: js } : null) }) }

const KINDS = {
  module: [javascript(), lineNumbers()],
  value: javascriptLanguage.configure({ top: 'SingleExpression' }),
  // the parser knows nothing of indentation, so a new line starts as the one before it
  html: [LRLanguage.define({ name: 'html', parser: PARSERS.html }), indentService.of(() => null), lineNumbers(), EditorView.lineWrapping],
}

/** Colors the text in each `el`, whose `data-lang` is `js` or `html`. */
export function color_code(elements) {
  StyleModule.mount(document, colors.module)
  for (let el of elements) {
    let text = el.textContent, parts = []
    highlightCode(text, PARSERS[el.dataset.lang].parse(text), colors, (part, classes) => parts.push(!classes ? part
      : Object.assign(document.createElement('span'), { className: classes, textContent: part })), () => parts.push('\n'))
    el.replaceChildren(...parts)
  }
}
