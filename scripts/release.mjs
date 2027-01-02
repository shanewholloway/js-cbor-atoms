// Releases the library, in two parts with a look at the pages between them. site/README.md says how to use it.
//
// `node scripts/release.mjs prep 0.1.0 [--no-bench]` gets everything ready on this machine, as commits to main.
// `node scripts/release.mjs publish` makes it public: main, then the tag, from which GitHub
// stages the package on npm and deploys the site, and the release on GitHub.
//
// Either can be run again after a failure, and goes on from there: what is done already is skipped.
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'

const SITE = 'https://shanewholloway.github.io/js-cbor-atoms/'
const BOX = 'hsvr-1' // runs the benchmarks; always the same, so that releases can be compared
const PAGE = 'site/benchmarks.html'

const root = resolve(import.meta.dirname, '..')
const read = name => readFileSync(join(root, name), 'utf8')
const write = (name, text) => writeFileSync(join(root, name), text)
const fail = message => { throw new Error(message) }
const step = text => console.log(`\n== ${text}`)

/** What a program prints. Throws if it fails. */
const output = (cmd, ...args) => execFileSync(cmd, args, {cwd: root, encoding: 'utf8', stdio: 'pipe', maxBuffer: 2**28}).trim()
const git = (...args) => output('git', ...args)
/** Whether a program succeeds, without what it prints. */
const succeeds = (cmd, ...args) => 0 === spawnSync(cmd, args, {cwd: root, stdio: 'ignore'}).status
/** Runs a program in this terminal, so that it can ask things, as git may for a key. Throws if it fails. */
function run(cmd, ...args) {
  let {status, error} = spawnSync(cmd, args, {cwd: root, stdio: 'inherit'})
  if (error || status) fail(`failed: ${cmd} ${args.join(' ')}${error ? `: ${error.message}` : ''}`)
}

/** Calls `fn` every few seconds until it gives something, for so many minutes. */
async function until(what, minutes, fn) {
  for (let end = Date.now() + minutes * 60_000; ; await sleep(5000)) {
    let res = await fn()
    if (res) return res
    if (Date.now() > end) fail(`gave up after ${minutes} minutes: ${what}`)
  }
}

const parts = version => /^\d+\.\d+\.\d+$/.test(version) ? version.split('.').map(Number)
  : fail(`not a version such as 1.2.3: ${version}`) // nor a prerelease, which npm must not serve as the latest
function compare(a, b) {
  a = parts(a); b = parts(b)
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
}

const package_version = () => JSON.parse(read('package.json')).version
const npm_versions = () => [JSON.parse(output('npm', 'view', 'cbor-atoms', 'versions', '--json', '--prefer-online'))].flat()
const has_tag = tag => succeeds('git', 'rev-parse', '--verify', '--quiet', `refs/tags/${tag}`)

/** The sections of CHANGELOG.md, one for each version, and what is above them. */
function changelog() {
  let [intro, ...sections] = (existsSync(join(root, 'CHANGELOG.md')) ? read('CHANGELOG.md') : '').split(/^(?=## )/m)
  return {intro, sections: sections.map(text => ({text, version: text.match(/^## (\S+)/)?.[1]}))}
}

/** Markdown with `<cbor-edit>` and the like as code, as GitHub leaves them out otherwise. What is code already stays as it is. */
const tags_as_code = text => text.replace(/`[^`\n]*`|<\/?[a-z][\w-]*>/g, it => '`' === it[0] ? it : `\`${it}\``)

/** The notes of a release of a commit: from CHANGELOG.md, but for 0.0.x the subjects of its commits. */
function notes_of(version, sha) {
  if (version.startsWith('0.0.')) {
    let before = git('describe', '--tags', '--abbrev=0', '--match=v*', `${sha}^`)
    return tags_as_code(git('log', '--reverse', '--format=- %s', `${before}..${sha}`).split('\n')
      .filter(line => !/^- (Benchmarks of )?\d+\.\d+\.\d+$/.test(line)).join('\n')) || fail(`no commits since ${before}`)
  }
  let text = changelog().sections.find(it => version === it.version)?.text.replace(/^.*\n/, '').trim()
  return text || fail(`CHANGELOG.md has no notes for this version: write them below a line "## ${version}", and commit that`)
}

/** Whether src/ is as it was for the benchmarks on the site, by the commit that the page names. They don't use src/elements/. */
function bench_is_current() {
  let commit = read(PAGE).match(/cbor-atoms \d+\.\d+\.\d+ \(([0-9a-f]+)\)/)?.[1] // none if it had changes
  return !!commit && succeeds('git', 'diff', '--quiet', commit, 'HEAD', '--', 'src', ':!src/elements')
}

function check_checkout() {
  if ('main' !== git('branch', '--show-current')) fail('not on main')
  if (git('status', '--porcelain')) fail('there are changes that are not committed')
  git('fetch', '--tags', 'origin', 'main')
  if (!succeeds('git', 'merge-base', '--is-ancestor', 'FETCH_HEAD', 'HEAD')) fail('main on GitHub has commits that are not here')
}

function check_github_login() {
  if (!succeeds('gh', 'auth', 'status', '--hostname', 'github.com')) fail('not logged in to GitHub: run `gh auth login`')
}

function prep(version, no_bench) {
  step(`Checks for ${version}`)
  let before = package_version(), latest = npm_versions().sort(compare_loosely).at(-1)
  if (compare(version, latest) <= 0) fail(`npm has ${latest} already`)
  if (compare(version, before) < 0) fail(`package.json has ${before} already`)
  check_checkout()
  if (has_tag(`v${version}`)) fail(`the tag v${version} exists already`)
  notes_of(version, 'HEAD')
  check_github_login()

  step('Version and sizes')
  if (before !== version) write('package.json', read('package.json').replace(`"version": "${before}"`, `"version": "${version}"`))
  if (parts(version)[0] > parts(before)[0]) { // keep only the notes of this major version
    let {intro, sections} = changelog()
    write('CHANGELOG.md', intro + sections.filter(it => version === it.version).map(it => it.text).join(''))
  }
  run('mise', 'run', 'build:min')
  commit(version, 'package.json', 'docs/compressed.md', ...version.startsWith('0.0.') ? [] : ['CHANGELOG.md'])

  step('Tests')
  for (let task of ['test:all', 'test:pack', 'test:browser', 'site:check']) run('mise', 'run', task)

  let compare_with = ''
  if (no_bench) step('Benchmarks: skipped, by --no-bench')
  else if (bench_is_current()) step('Benchmarks: skipped, as src/ is the same as for those on the site, but for src/elements/ at most')
  else {
    step(`Benchmarks on ${BOX}: some 35 minutes, in which nothing else should run there`)
    run('mise', 'run', 'bench:docker', `--box=${BOX}`, '--runtime=node,deno,bun', `--out=results/${version}`)
    copyFileSync(join(root, `benchmarks/results/${version}/${BOX}/RESULTS.html`), join(root, PAGE))
    run('mise', 'run', 'site:check') // it refuses a page with private names
    commit(`Benchmarks of ${version}`, PAGE)
    compare_with = `
- See what changed in the benchmarks: \`mise run bench:compare results/<before>/${BOX} results/${version}/${BOX}\``
  }

  console.log(`
${version} is ready, and nothing is public yet. Before you go on:
- Look at each page in \`mise run site:serve\`, light and dark, and try Firefox.${compare_with}
Then publish it: \`mise run release\``)
}

/** Commits the files, if they have changed. */
function commit(message, ...files) {
  if (git('status', '--porcelain', '--', ...files)) run('git', 'commit', '--quiet', '-m', message, '--', ...files)
}

/** Waits for a run of a workflow on GitHub for a commit, and throws if it fails. */
async function workflow(file, sha, branch) {
  let run_id = await until(`GitHub has no run of ${file} for ${sha}`, 3, () =>
    JSON.parse(output('gh', 'run', 'list', `--workflow=${file}`, `--commit=${sha}`, '--json=databaseId,headBranch'))
      .find(it => branch === it.headBranch)?.databaseId)
  run('gh', 'run', 'watch', `${run_id}`, '--exit-status', '--compact')
}

async function publish() {
  if (!process.stdin.isTTY) fail('this asks before it goes on, so run it in a terminal of its own: nothing was done')
  let version = package_version(), tag = `v${version}`, tagged = has_tag(tag)
  step(`Checks for ${version}`)
  check_checkout()
  check_github_login()
  // once there is a tag, that is what we release, also if main has moved on
  tagged ||= has_tag(tag) // from GitHub
  let sha = git('rev-parse', `${tagged ? tag : 'HEAD'}^{commit}`), notes = notes_of(version, sha), versions = npm_versions()
  let on_npm = versions.includes(version), on_github = !!git('ls-remote', '--tags', 'origin', `refs/tags/${tag}`)
  if (succeeds('gh', 'release', 'view', tag)) return console.log(`${version} is released already`)
  if (on_npm && !tagged) fail(`npm has ${version}, but there is no tag ${tag}: make it, on the commit that was published`)
  if (!on_npm) {
    let latest = versions.sort(compare_loosely).at(-1)
    if (compare(version, latest) <= 0) fail(`npm has ${latest} already`)
  }

  console.log(`
${git('log', '-1', '--format=%h %s', sha)}

${notes}

To do: ${[!on_github && `push ${on_npm ? '' : 'main and '}${tag}, which deploys the site`, !on_npm && 'publish to npm, which you approve there', 'make the release on GitHub'].filter(Boolean).join('; ')}`)
  if (!on_npm && !bench_is_current()) console.log('Note: src/ has changed since the benchmarks on the site')
  let ask = createInterface({input: process.stdin, output: process.stdout})
  let answer = await ask.question(`\nRelease ${version}? It can't be undone. [y/N] `)
  ask.close()
  if ('y' !== answer.trim().toLowerCase()) return console.log('Nothing was done')

  if (!on_github) {
    if (!on_npm) {
      step('Push main, and wait for its tests on GitHub')
      if (!succeeds('git', 'merge-base', '--is-ancestor', sha, 'FETCH_HEAD')) run('git', 'push', 'origin', `${sha}:refs/heads/main`)
      await workflow('test.yml', sha, 'main')
    }
    step(`Push ${tag}`)
    if (!tagged) run('git', 'tag', '-a', tag, '-m', version, sha)
    run('git', 'push', 'origin', `refs/tags/${tag}`)
  }

  if (!on_npm) {
    step('Wait until GitHub has staged the package on npm')
    await workflow('publish.yml', sha, tag)
    console.log(`\nNow approve ${version}, under Staged Packages: https://www.npmjs.com/package/cbor-atoms
Or in another terminal: \`npm stage list cbor-atoms\`, and then \`npm stage approve <stage-id>\`. Either asks for your 2FA.
This goes on by itself once it is public. You can also stop here, and run \`mise run release\` again later.`)
    await until(`npm does not show ${version}`, 60, () => npm_versions().includes(version))
  }

  step('Wait for the site')
  await workflow('pages.yml', sha, tag)
  await until(`${SITE} does not show ${version}`, 10, async () => {
    let res = await fetch(`${SITE}?${Date.now()}`).catch(() => null) // the query is for caches
    return res?.ok && (await res.text()).includes(`cbor-atoms ${version},`)
  })

  step('Release on GitHub, with the package as npm has it')
  let tmp = mkdtempSync(join(tmpdir(), 'cbor-atoms-release-'))
  try {
    output('npm', 'pack', `cbor-atoms@${version}`, '--prefer-online', '--pack-destination', tmp)
    execFileSync('gh', ['release', 'create', tag, join(tmp, `cbor-atoms-${version}.tgz`), '--verify-tag', `--title=${tag}`, '--notes-file=-'],
      {cwd: root, input: notes, stdio: ['pipe', 'inherit', 'inherit']})
  } finally { rmSync(tmp, {recursive: true}) }
  console.log(`
${version} is released. Try Run in an example, and Bundled size: ${SITE}examples/`)
}

/** For what npm has, where a prerelease such as 0.0.0-stage counts as its version. */
function compare_loosely(a, b) { return compare(a.split('-')[0], b.split('-')[0]) }

try {
  let {positionals: [cmd, ...rest], values} = parseArgs({allowPositionals: true, options: {'no-bench': {type: 'boolean'}}})
  if ('prep' === cmd && 1 === rest.length) prep(rest[0], values['no-bench'])
  else if ('publish' === cmd && !rest.length && !values['no-bench']) await publish()
  else fail('usage: mise run release:prep 1.2.3 [--no-bench], and then: mise run release')
} catch (err) {
  console.error(`\n${err.message}`)
  process.exitCode = 1
}
