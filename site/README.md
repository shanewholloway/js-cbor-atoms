# Site

The pages at https://shanewholloway.github.io/js-cbor-atoms/, which show the latest published version. Plain HTML,
CSS and ES modules, with [Web Awesome](https://webawesome.com) for the theme and a few components.

```sh
mise run site          # builds _site/, with links to src/, examples/, test/ and site/lib/
mise run site:serve    # serves that at http://localhost:8080/js-cbor-atoms/, for this machine only
mise run site:check    # opens every page in headless Chrome; needs google-chrome, or its path in CHROME
```

With `site:serve` running, save and refresh: the pages are built again after each change in `site/` and `src/`. If
8080 is taken, use `PORT=8081 mise run site:serve`. Its Caddy has no admin endpoint and saves no configuration, so
it doesn't disturb another one.

The folder has its own `package.json` and lockfile. The library and its tests need nothing from here.

## Pages

A page is `site/<name>.html`: only what goes in `<main>`, after an optional `<title>` and
`<meta name="description" content="…">`. `build.mjs` puts it in `layout/page.html`, which has the head, the navigation, the
import map and the footer, and fills in each `{{part}}`, as listed under `PARTS`. A new page also goes in `NAV`.

- URLs are relative, as the site is below `/js-cbor-atoms/`.
- Each `h1` and `h2` gets an `id`, unless it has one, and its text as CBOR, in hex, above it, hidden from screen readers.
- The import map has `cbor-atoms`, `lit`, `@rollup/browser`, `terser` and `es-module-lexer/minimal`. Load the last three only
  when asked to, as the first two of them are large: `await import('terser')`.
- To use a component of Web Awesome, write its tag, in a page or a module of `lib/`. The build finds it, and adds it to
  `vendor/webawesome.js`. The icons that need its CDN won't load: only the built-in ones do.
- The editors, and the colors of code, are by CodeMirror, from the CDN [esm.sh](https://esm.sh): see `lib/editor.js`. Without it, the examples
  and the box on the home page don't work. Nothing else comes from a CDN. Its packages must share one copy of each other, so the import map
  has all of them, with their versions: to update, change those together.
- In the console, `await cbor_atoms` is the library.

`lib/site.css` has the look. The `--cbor-*` variables are those of the elements, set from the theme of Web Awesome; the
`-fill` ones are only for the site.

## Benchmarks

`benchmarks.html` is a `RESULTS.html` of [benchmarks/](../benchmarks/README.md), as it is. To show new results, copy it:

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
   the type **tag** for `v*`. By default only the main branch may deploy, and a tag is refused.

A push to `main` changes nothing on the site. To deploy a version again, such as after a fault of esm.sh, run the workflow by
hand under Actions, Pages, Run workflow, and choose its tag under "Use workflow from".

`_site/vendor/LICENSES.txt` has the licenses of all that is in `vendor/`.

## For each release

Made by the build, so nothing to do: the version in the footer and in the recipe with the CDN, the sizes on the home page and of the
examples, the tests, and the bytes above the headings.

Before the version tag:

- [ ] **Benchmarks**, if `src/` changed in what it does or how fast. After the version in `package.json` is set, as the page shows that.
      Takes some 35 minutes for all runtimes, with `hsvr-1` left alone:

      ```sh
      mise run bench:docker --box=hsvr-1 --runtime=node,deno,bun --out=results/0.0.5
      cp benchmarks/results/0.0.5/hsvr-1/RESULTS.html site/benchmarks.html
      ```

- [ ] **Text of `examples.html`, `setup.html` and `index.html`**, if the API changed. `test:all` runs the examples in `examples/snippets/`, but
      nothing checks what the pages say about them, nor the `main.js` of the recipes.
- [ ] **Oldest browsers and runtimes**, if they changed. They are written in the README, `setup.html`, `lib/site.js` and `lib/tests.js`:
      `git grep -n "Chrome 140"`.
- [ ] **A new element or page**: docs/elements.md; `NAV` in `build.mjs`. A new example: `examples.html`, and `test/suites/snippets.js`.
- [ ] `mise run test:all`, `test:pack`, `test:browser` and `site:check`. Then look at each page in `site:serve`, light and dark, and try Firefox.

Then, in this order:

1. Publish to npm. The recipe with the CDN loads that version, and fails until it is there.
2. Push `main`, and then the tag: that deploys the site. Links to the docs go to `main`, so they must be there too.
3. When the workflow has finished, open the site: the footer has the new version. Try **Run** in an example, and **Bundled size**.

Now and then, not for each release:

- `site/package.json`: Web Awesome, lit, Rollup, terser, es-module-lexer and the font. `pnpm outdated` in `site/`. New versions of Rollup or terser change all
  sizes. Keep lit and terser at the versions of the root `package.json`.
- CodeMirror, in the import map of `layout/page.html`: all of its packages together, as they share one copy of each other.
- The actions in `.github/workflows/`, and the libraries in `benchmarks/package.json`, with the links in `HOMEPAGE` of `benchmarks/libs/index.js`.
