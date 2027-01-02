# Site

The pages at https://shanewholloway.github.io/js-cbor-atoms/, which show the latest published version. Plain HTML,
CSS and ES modules, with [Web Awesome](https://webawesome.com) for the theme and a few components.

```sh
mise run site          # builds _site/, with links to src/, examples/, test/ and site/lib/
mise run site:serve    # serves that at http://localhost:8080/js-cbor-atoms/, for this machine only
mise run site:check    # opens every page in headless Chrome; needs google-chrome, or its path in CHROME
```

With `site:serve` running, save and refresh: the pages are built again after each change in `site/`, `docs/` and `src/`. If
8080 is taken, use `PORT=8081 mise run site:serve`. Its Caddy has no admin endpoint and saves no configuration, so
it doesn't disturb another one.

The folder has its own `package.json` and lockfile. The library and its tests need nothing from here.

## Pages

A page is `site/<name>.html`: only what goes in `<main>`, after an optional `<title>` and
`<meta name="description" content="…">`. `build.mjs` puts it in `layout/page.html`, which has the head, the navigation, the
import map and the footer, and fills in each `{{part}}`, as listed under `PARTS`. A new page also goes in `NAV`.

It is built as `<name>/index.html`, so its URL is `<name>/`, and its links start from there: `../scan/`, `../docs/tags.html`. Only `index.html` stays at the top.

- URLs are relative, as the site is below `/js-cbor-atoms/`.
- Each `h1` and `h2` gets an `id`, unless it has one, and its text as CBOR, in hex, above it, hidden from screen readers. With `{{contents}}`, each
  `h3` gets an `id` too.
- `{{contents}}`, below the `h1`, becomes links to each `h2` and `h3` of the page, made from them by the build: a list beside the page, or a bar that stays at the
  top in a window narrower than 98rem, and always on `components.html`, whose examples are as wide as the window. Its style and script, `lib/contents.css` and `.js`, are only on pages that use it.
- The import map has `cbor-atoms`, `lit`, `@rollup/browser`, `terser` and `es-module-lexer/minimal`. Load the last three only
  when asked to, as the first two of them are large: `await import('terser')`.
- To use a component of Web Awesome, write its tag, in a page or a module of `lib/`. The build finds it, and adds it to
  `vendor/webawesome.js`. The icons that need its CDN won't load: only the built-in ones do.
- The editors, and the colors of code, are by CodeMirror, from the CDN [esm.sh](https://esm.sh): see `lib/editor.js`. Without it, the examples,
  the web components and the box on the home page don't work, and the docs run but can't be edited. Nothing else comes from a CDN. Its packages must share one copy of each other, so the import map
  has all of them, with their versions: to update, change those together.
- In the console, `await cbor_atoms` is the library.

`components.html` has the web components. Each of its examples is a whole page in `examples/elements/`, linked in a `.try`: `lib/elements.js`
makes that an editor, and runs the page in an iframe, which loads once it is near the window. In the files, the address of the library is `../../src/`, so that each also works by
itself, here and on the site. The editor shows that of jsDelivr instead, with the version, and changes it back to run it. So `site:check` tests
all of them, and nothing is asked of jsDelivr.

`lib/social.png` is the picture that others show with a link to any of the pages, by the `og:` tags in `layout/page.html`, and is at the top of the
main README. The repository on GitHub has a copy of its own: after a change, upload it there too, in Settings, General, Social preview.

`lib/site.css` has the look. The `--cbor-*` variables are those of the elements, set from the theme of Web Awesome; the
`-fill` ones are only for the site.

## Docs

The pages at `docs/` are `docs/*.md` of the repository, made by `docs.mjs` with [marked](https://marked.js.org): `docs/README.md` is `docs/`, and
`decoding.md` is `docs/decoding.html`. Nothing in the Markdown is for the site.

- Headings have the anchors of GitHub. A link to another page of the docs leads to that page here, and one to any other file, such as `../README.md`, to GitHub.
  The build stops for a link that it doesn't know.
- The links above the title are in the order of "Guides" in `docs/README.md`.
- Each block that starts with ` ```js ` is an example that runs, by the rules in [test/README.md](../test/README.md#examples-in-the-docs): `test/doctest.js`
  finds the results in its comments, and they go beside the code, level with their lines; one that long output pushes down has the number of its line.
  In a narrow window they go below the code, all with numbers. `js static` is only shown. `elements.md` is static as a whole, by `STATIC` in `docs.mjs`, which has the note for its readers.
- After the page has loaded, `lib/docs.js` runs all examples, in order, in one worker, and marks what is as written. Examples may share objects, so what one does
  to them shows in a later one.
- A rejection that nothing handles counts as a failure of the example that made it. What a timer does after an example has ended can escape. If an example
  doesn't end, those after it are "not run", which is neither passed nor failed.
- **Run** makes an example an editor. After an edit, each line that can have a result shows it, without a mark, and no comment is needed. An example
  runs in a new worker, after all those before it, as they were edited.

`site:check` fails unless all of them pass in Chrome, and are as many as in the Markdown. The examples of the main README aren't on the site: `test:docs` has them.

## Benchmarks

`benchmarks.html` is a `RESULTS.html` of [benchmarks/](../benchmarks/README.md), as it is. `mise run release:prep` puts new
results there. To do that by hand, copy it:

```sh
cp benchmarks/results/RESULTS.html site/benchmarks.html
```

The build puts it in `layout/benchmarks.html`, with our header and the notes of the README there. The file is public, and has all of
`results.json` inside. So the build stops if it has a path in a home folder, or the name of your user or machine; it can't know those of other machines.
After a change to `report.js`, write the page again from what is inside: `mise run bench:html ../site/benchmarks.html`

## Tests

`tests.html` runs `test/all.js` by `lib/test_runner.js`, in a worker or on the main thread, and only when asked to. Tests
marked `slow()` run last. The file with the examples of RFC 8949,
`appendix_a.json`, isn't redistributed with the site: the browser gets it from its own repository on GitHub. Without it,
those tests are skipped, and the page says so.

## Deployment

`.github/workflows/pages.yml` does this for each `v*` tag, or by hand: `mise run site --deploy` makes copies instead of
links, of what git tracks, and of the vectors of COSE. `mise run site:check _site` checks just those files, and then they are
published. Set this once, in the settings of the repository on GitHub:

1. Pages, Build and deployment, Source: **GitHub Actions**.
2. Environments, `github-pages`, or make it by that name. Deployment branches and tags: **Selected branches and tags**, and add a rule of
   the type **tag** for `v*`, and of the type **branch** for `main` and `site/*`. By default only the main branch may deploy, and a tag is refused.

A push to `main` changes nothing on the site. To deploy a version again, such as after a fault of esm.sh, run the workflow by
hand under Actions, Pages, Run workflow, and choose its tag under "Use workflow from".

### Between releases

To change the site without a release, such as for new benchmarks, commit that to `main`. This deploys all of `main`, so do it only if `src/` is
still the same as in the last release, as else the demos, sizes and tests are of code that isn't released:

```sh
git diff --stat v0.0.5 main -- src     # prints nothing if it is the same
git push origin main
mise x -- gh workflow run pages.yml --ref main
```

Otherwise, make the same change on a branch of the release too, and deploy that:

```sh
git switch -c site/0.0.5 v0.0.5        # then change the page, and commit
git push origin site/0.0.5
mise x -- gh workflow run pages.yml --ref site/0.0.5
```

`_site/vendor/LICENSES.txt` has the licenses of all that is in `vendor/`.

## For each release

Made by the build, so nothing to do: the version in the footer, in the recipe with the CDN and in the web components, the docs, the sizes on the
home page and of the examples, the tests, and the bytes above the headings.

First, by hand, and committed:

- [ ] **Notes**, the text of the release on GitHub. For 0.0.x, these are the subjects of the commits since the last tag, so there is nothing to
      write, and names such as `<cbor-edit>` in them become code. From 0.1.0, write them in `CHANGELOG.md`, below a line `## 0.1.0`, with what breaks first.
- [ ] **Text of `examples.html`, `components.html`, `setup.html` and `index.html`**, if the API changed. `test:all` runs the examples in `examples/snippets/`, but
      nothing checks what the pages say about them, nor the `main.js` of the recipes.
- [ ] **Oldest browsers and runtimes**, if they changed. They are written in the README, `setup.html`, `lib/site.js` and `lib/tests.js`:
      `git grep -n "Chrome 140"`.
- [ ] **A new element or page**: docs/elements.md; `NAV` in `build.mjs`. A new example: `examples.html`, and `test/suites/snippets.js`; or `components.html`, for a
      page in `examples/elements/`.

Then get it ready, which commits to `main` on this machine, and makes nothing public:

```sh
gh auth login                    # unless you are logged in
mise run release:prep 0.0.6
```

That sets the version, writes `docs/compressed.md` again, and runs `test:all`, `test:pack`, `test:browser`, on a box if one is free, and `site:check`. If `src/` has changed, other than `src/elements/`, since the
benchmarks on the site, it runs them again, in some 35 minutes, with `hsvr-1` left alone; `--no-bench` is for a change that can't matter to
them. For a new major version, it removes the notes of earlier ones from `CHANGELOG.md`.

- [ ] Look at each page in `mise run site:serve`, light and dark, and try Firefox. See what changed in the benchmarks, by `bench:compare`.

Merge nothing more into `main` until it is released, as `release` takes the latest commit there. If something was merged, run `release:prep` again.

Then make it public. This asks first, so run it in a terminal of its own, not with `!` in Claude Code:

```sh
mise run release
```

In this order, it:

1. Pushes `main`, and waits for its tests on GitHub, as a version on npm can't be replaced. Links to files on GitHub go to `main` too.
2. Pushes the tag. That deploys the site, and `.github/workflows/publish.yml` tests, packs and stages the package on npm.
3. Asks you to approve the version, with 2FA, and waits until it is public. Do that on npmjs.com, under Staged Packages, or by
   `npm stage list cbor-atoms` and `npm stage approve <stage-id>` in another terminal. Until then, the recipe with the CDN fails, and
   so do copies of the web components, as they load that version. All else on the site uses its own copy of the library.
4. Waits until the footer of the site has the new version.
5. Makes the release on GitHub, with the package attached, so that it can be installed by its URL too.

If something fails, run the failed jobs again on GitHub, or fix what is wrong here, and then run the same command again: both skip what is done.
Once there is a tag, `release` always goes on with its commit. If that commit is at fault, and not on npm yet, reject it there if it
was staged, delete the tag here and on GitHub, and start again: `git tag -d v0.0.6; git push origin :v0.0.6`.

- [ ] Open the site. Try **Run** in an example, and **Bundled size**.

This was set up once, before 0.0.6, the first release by `publish.yml`. It is needed again only if that file, the environment or the repository gets another name:

1. On GitHub, Settings, Environments: make `npm`, and allow only `v*`, by a rule of the type **tag**. One of the type branch looks the same, but refuses the tag.
2. On npm, let that workflow stage versions, but not publish them. If it isn't used within 2 days, this expires, so do it just before a release:

   ```sh
   npm trust github cbor-atoms --file publish.yml --repo shanewholloway/js-cbor-atoms --env npm --allow-stage-publish
   ```

3. After the first release that works, on npmjs.com, in the settings of the package, Publishing access: **Require two-factor authentication
   and disallow tokens**.

Now and then, not for each release:

- `site/package.json`: Web Awesome, lit, marked, Rollup, terser, es-module-lexer and the font. `pnpm outdated` in `site/`. New versions of Rollup or terser change all
  sizes. Keep terser at the version of the root `package.json`.
- CodeMirror, in the import map of `layout/page.html`: all of its packages together, as they share one copy of each other.
- The actions in `.github/workflows/`, and the libraries in `benchmarks/package.json`, with the links in `HOMEPAGE` of `benchmarks/libs/index.js`.
