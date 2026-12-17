# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository identity

`viterex_addon` is a standalone Redaxo CMS addon (`>=5.13`, PHP `>=8.3` since v3.3.0; was `>=8.1` in v3.2.x) that bridges Redaxo and Vite (8.x). It is installable in **any** Redaxo setup — `classic`, `modern` (ydeploy), or with the `theme` addon — without runtime auto-detection: paths are configured per project via the backend Settings form.

PSR-4 autoload: `Ynamite\ViteRex\` → `lib/`.

## Common commands

This repo plays two roles, so it has two unrelated build chains. Don't confuse them.

**Building the addon's own badge assets** (committed to `assets/badge/`, shipped to users):

```bash
npm install
npm run build       # → outputs assets/badge/{viterex-badge.js,viterex-badge.css}
npm run watch       # rebuild on change to assets-src/*
```

**Building the favicon editor bundle** (committed to `assets/favicon/`, shipped to users; second config because the badge build empties `assets/badge`):

```bash
npx vite build --config vite.favicon.config.js   # → assets/favicon/viterex-favicon.{js,css}
npm run watch:favicon
```

`npm run build` runs both builds. The badge build can rewrite `assets/badge/*` without source changes; when you only touched `assets-src/favicon/`, run the favicon build alone (or `git checkout -- assets/badge` afterwards).

**`package.yml` is the single source of truth for the addon version** — never bump `package.json` directly. After bumping `package.yml`, run `npm run version:sync` to mirror the value into `package.json`. (`npm run build` also runs this via its `prebuild` hook, so a build covers it implicitly — but you don't need a full build just to sync the version.)

**Running the PHP tests** (PHPUnit 10, no Redaxo runtime needed — tests target pure seams):

```bash
composer install
composer test                                  # full suite
vendor/bin/phpunit tests/OutputFilterTest.php  # one file
vendor/bin/phpunit --filter testMethodName     # one test
```

**The user-project Vite chain** lives in `stubs/` — those files are copied into a Redaxo project root by `StubsInstaller`. The user runs `npm install && npm run dev` _in their project_, not here. Don't run `vite dev` in this repo; the local `vite.config.js` is wired to build the badge to `../assets/badge`, not to serve a dev server.

The stub toolchain requires Node.js `^22.12.0 || >=24.0.0`: `vite-plugin-static-copy` 4.1 requires Node 22 or >=24, and Vite 8 requires >=22.12 on the Node 22 line.

## Architecture: the PHP ↔ Node bridge

The hardest thing to grok is how state flows between Redaxo (PHP runtime) and Vite (Node build). Three persistence layers tie them together:

1. **`rex_config('viterex_addon', ...)`** — backend form writes here. Authoritative for all user-configurable paths. Keys are defined in `lib/Config.php::DEFAULTS` plus `refresh_globs`.
2. **`structure.json`** at `var/data/addons/viterex_addon/` (modern) or `redaxo/data/addons/viterex_addon/` (classic+theme) — JSON cache mirrored from `rex_config` by `Config::syncStructureJson()`. **Read by the Vite plugin on the Node side.** Both candidate paths are tried in `assets/viterex-vite-plugin.js::loadStructureJson`. Re-written on every form save and at the bottom of `pages/settings.php`.
3. **`.vite-hot`** at project root — written by `viterex-vite-plugin.js`'s `hotFilePlugin` when the dev server binds, deleted on exit — but only by its owner: a second dev server of the same project (detected via the `/@viterex/hot-id` middleware, sha1 of the hot-file path; probe ignores TLS trust) exits with code 1 without touching it, and exit only removes the file if it still holds the URL this process wrote last. From Vite 8.4 on, Vite's command lock usually fires first; ViteRex's check remains the guard for older Vite versions and for `--bypass-lock`. Test: `VITEREX_NODE_MODULES=<project>/node_modules node --test tests/js/hot-file.test.mjs`. PHP reads it (`Server::resolveDevState()`) to decide between dev URLs and built `manifest.json` URLs. **No HTTP probe fallback** — it was a 200ms-per-request perf trap; hot-file presence is the sole signal.

Paths in `structure.json` are always **relative to project root**. The Vite plugin resolves them with `path.resolve(cwd, ...)`; PHP uses `rex_path::base()`.

## Architecture: REX_VITE placeholder

The pipeline is `boot.php` → `OutputFilter::register` → `OutputFilter::rewriteHtml` → `Assets::renderBlock` → `Preload::renderForEntries`. Three things are easy to break:

- **Backend bail-out**: `OutputFilter::register` returns early on `rex::isBackend()` because the slice editor and other admin UIs render the literal string `REX_VITE`. Don't remove this guard.
- **block_peek preview**: rendered inside a backend response, so the OUTPUT_FILTER guard skips it. `boot.php` registers a separate `BLOCK_PEEK_OUTPUT` handler with `rex_extension::LATE` that calls `OutputFilter::rewriteHtml` directly. Conditional on `block_peek` being installed; no hard dependency.
- **Head-scoped, first-occurrence-only**: `rewriteHtml` finds the first `<head>...</head>` block and replaces only the first `REX_VITE` (or `REX_VITE[src="…"]`) inside it. Subsequent placeholders in `<head>` and any `REX_VITE` text in `<body>` (docs pages, slice content, `<code>` / `<pre>` blocks) are left as literal text. The transformation is split into a thin public `rewriteHtml()` shim that delegates to `@internal rewriteHtmlWithBlock(string, callable)` — tests target the latter with a stub block renderer (see `tests/OutputFilterTest.php`).
- **Auto-insert**: if `<head>` exists but contains no `REX_VITE` placeholder, the asset block is injected before the closing `</head>`. Skipped if the rendered block is empty (e.g., dev with hot-file gone but no manifest yet) or if the response has no `<head>` at all.

Placeholder forms: `REX_VITE` (default entries), `REX_VITE[src="x.js"]` (one), `REX_VITE[src="a.css|b.js"]` (pipe-separated). Regex uses `(?<!\w)` so `REX_VITES` etc. don't match. Multiple placeholders in `<head>` are not supported — use the pipe-separated form for multiple entries.

## Architecture: CSP nonces (v3.5.0)

Every tag ViteRex emits carries `Csp::attr()` (` nonce="<rex_response::getNonce()>"`), stamped at build time in `Assets::renderBlock` (via the `scriptTag`/`styleTag` helpers), `Preload` (modulepreload + `as="style"` only), and `Badge` — never via a post-pass regex over the document. `lib/Csp.php` is the only seam to core's nonce and is the single place that falls back to a local hex nonce when `rex_response::getNonce()` is absent (core <5.15.0). The nonce flows through `OutputFilter::rewriteHtml`, so the block_peek backend preview inherits the correct nonce automatically. ViteRex owns no `Content-Security-Policy` header — that's the project's, and it's deliberately out of scope (see the design spec `docs/superpowers/specs/2026-06-16-csp-nonce-support-design.md`).

## Architecture: favicon editor (v3.6.0)

ViteRex → Favicon is an RFG-style editor. **Nothing about favicons runs in Node or in the Vite plugin.** The pieces:

- **Engine in the browser.** `assets-src/favicon/engine.js` bundles `@realfavicongenerator/generate-favicon` (CommonJS, expects a global `Buffer` → `buffer-global.js` polyfill, imported first) with a canvas `ImageAdapter` (`createBrowserAdapter()`, the counterpart of `@realfavicongenerator/image-adapter-node`). `previews()` and `generate()` call the same engine functions with the same settings object, so a preview cannot drift from the generated file. `transformSvg` and `getAppliedDarkIcon` are deep imports (`…/dist/icon/helper.js`, `…/dist/icon/desktop.js`) because the package index does not export them — check them when bumping the engine.
- **Settings mapping** lives only in JS: `assets-src/favicon/settings.js::toFaviconSettings()` (pure, tested with `node --test tests/js/favicon-settings.test.mjs`). There is no PHP mapping.
- **Dark icon isolation**: `loadIcon(dataUrl, adapter, prefix)` sanitizes SVG first, then `isolateSvg()` prefixes every id and class, the class/id selectors in `<style>` and the references (`url(#…)`, `href="#…"`) before the engine merges both icons into one `favicon.svg`; `editor.js` passes `DARK_PREFIX` (`vrd`, deliberately not `dark`: the engine's wrapper is `#dark-icon`) on both load paths, only for `favicon-dark`; stored sources remain unprefixed. Not scoped: type and universal selectors, attribute selectors, SMIL `begin`/`end` id references, `@keyframes` names.
- **Page** `pages/favicon.php` renders a plain form (labels from `lang/`), a JSON state block (source icons as data URLs, backup, save URL, JS messages) and its own asset tags with `Csp::attr()`. Conditional controls are CSS `:has()` on checked radios — no JS. Slider read-outs come from prop-for-that's `range` source (`--live-value` on `.vf-range`) plus a CSS counter. Each platform is a self-contained `.vf-section[data-section]` so further sections (planned: default Open Graph image) can be added without touching the others.
- **Previews are `<img>` data URLs, never inline SVG**, so a freshly chosen, not yet cleaned icon cannot run script in the backend.
- **Save** is one multipart POST to `rex_api_viterex_favicon` (`lib/rex_api_viterex_favicon.php`, global class, admin-only, CSRF via `rex_api_function`): `settings[…]`, `source[<slot>]`, `remove[]`, `generated[]` (client filename = target name). Order: validate settings → read and validate uploads → cross checks → writability pre-flight → only then write sources, removals, the seven files, `rex_config`, `favicon.json`. Responses from `execute()` are JSON (`{ok:true,generatedAt}` / 422 `{ok:false,errors:[plain text]}`); CSRF and session failures are answered by core with non-JSON, which `editor.js` reports as "session expired".
- **Validation** is the pure `FaviconValidator` (settings rules, `sourceType()` = type detection only, with PNGs requiring `getimagesizefromstring()` to succeed as `IMAGETYPE_PNG`, `svgError()` = well-formed + no DOCTYPE/script/`on*`/`foreignObject`, a non-SVG root, HTML-namespace elements (other namespaces such as the engine's own RDF `<metadata>` are allowed), `javascript:` in `href`/`xlink:href`, or `xml-stylesheet` processing instructions anywhere in the document; `generatedError()` = fixed names + PNG type and exact square dimensions (96/180/192/512 pixels), ICO header + non-zero image count + directory data bounds, and a non-empty manifest `icons` list of arrays with string `src` values). Before preview, generation and upload, `engine.js` sanitizes SVG text with `DOMParser`, refusing nesting deeper than 100 elements below the root and removing scripts, `foreignObject`, non-SVG elements, href-targeting animations, `on*` attributes and any attribute containing `<` or `>`; `href`/`src` links are allowed only for `#` fragments, plus `data:image/` URLs on `image`/`feImage` elements. CSS `url()`/`@import` inside `<style>` is not filtered: it loads nothing in the backend or in a favicon (static image mode), only when `/favicon.svg` is opened directly as a document. This runs before the engine's `stringToSvg()` sees it: that function uses `innerHTML`, so unsafe content must never reach it. On the server, SVG **sources** are cleaned by `PhpOptimizer` and then refused if `svgError()` still finds them unsafe, because `PhpOptimizer::optimize()` fails open. The generated `favicon.svg` is checked but **not** optimized — it carries the dark-mode `<style>`.
- **Media pool uploads** are checked only when the EP's detected type is `image/svg+xml`. Do not widen that gate to the file name without care: `MEDIA_UPDATED` also fires for metadata-only edits (type `null`), and a name rule then rewrites or blanks files that were never uploaded through the hook (tried in 3.6.0 development, reverted). Known gap, left to REDAXO core's own SVG filter (5.18+): libmagic types an XML declaration + long comment, or a prefixed root (`<x:svg>`), as `text/xml`, so such an upload is not checked. `FaviconValidator::parseSvg()` accepts only UTF-8, UTF-16 (also the explicit `UTF-16LE`/`UTF-16BE` labels), ISO-8859-1 and US-ASCII: libxml decodes more encodings (UTF-7) than browsers do, which would hide markup from the check. The hook does nothing when `svg_optimize_enabled` is off or on a confirmed dev stage. Uploads retry optimization after resolving plain-string Illustrator entities and removing their DOCTYPE; uploads that are not well-formed or still unsafe after cleaning are replaced with an empty SVG and logged. Entity resolution never substitutes external or parameter entities.
- **Files** go through `FaviconStore` (native PHP, directories injected for tests): `write()` = temp file + byte-count check + `rename()`, so a failed write never truncates an existing file; there is no cross-file rollback. Generated files land in the **webroot** `rex_path::frontend()`, not in the `public_dir` setting (theme sites serve `public_dir` under `/theme/public/`). Source icons use fixed names (`favicon`, `favicon-dark`, `favicon-touch`, `favicon-manifest`; `.svg` wins over `.png`) in `<assets_source_dir>/img/`, falling back to `rex_path::addonData('viterex_addon', 'favicon/')` when that folder is not writable. A save is refused when an uploaded slot would stay shadowed by an unremovable copy in the other directory.
- **Licences.** The bundle redistributes the engine (ISC), svg.js, buffer, base64-js, prop-for-that (MIT) and ieee754 (BSD-3-Clause). Their licence texts ship in `THIRD-PARTY-NOTICES.md` at the addon root; regenerate it from `node_modules/<pkg>/LICENSE*` when one of them is bumped or a package is added to the bundle.
- **Settings** stay in `rex_config` (`favicon_*` keys in `Config::DEFAULTS`) and are read at runtime only by `Favicon::metaTags()`. That helper is the single template call: it emits the icon/manifest `<link>` tags for the generated files that exist in the webroot (root-absolute installation URLs via `baseUrl(rex_url::frontend(), $_SERVER['SCRIPT_NAME'])`, or the configured absolute URL, each with a `?v=<mtime>` query), then `theme-color` and the app title; the pure seam is `buildMetaTags($themeColor, $appTitle, $files, $base)`. Every save also writes `favicon.json` beside the sources (single backup, overwritten); the page offers to load the newest readable, valid copy across source and fallback directories when it differs (ties prefer the earlier directory). The backup is never read at runtime.

## Architecture: live-reload signal

Default Vite live-reload globs (in `Config::DEFAULT_REFRESH_GLOBS`) include `.vite-reload-trigger` — a single signal file at the project root. `boot.php` registers a handler on **~30 content-save extension points** (`ART_*`, `CAT_*`, `SLICE_*`, `MEDIA_*`, `CLANG_*`, `TEMPLATE_*`, `MODULE_*`; conditional `YFORM_DATA_*`) that `touch()`s the signal file. This is intentional vs. watching `var/cache/addons/...` directly — those paths are written on lazy cache regen during normal frontend navigation and caused spurious reloads.

**Critical**: the EP callback must return `void`, not the bool from `touch()`. `rex_extension::registerPoint` treats any non-null return as the new EP subject, which clobbers downstream success messages and `block_peek` iframe HTML. See the comment above `$viterexReloadSignal` in `boot.php`.

## Architecture: dev/staging/prod stage

`Server::isProductionDeployment()` and `Server::isStagingDeployment()` rely on `rex_ydeploy::factory()->getStage()` (prefix-match). **Without ydeploy installed, both return `false`** and `getDeploymentStage()` falls through to `'dev'`. The `noindex` `YREWRITE_SEO_TAGS` handler in `boot.php` is conditional on ydeploy availability for this reason.

`Server::checkDebugMode()` writes `debug.enabled` to `core/data/config.yml` so the developer addon and other consumers that read the file directly see the right value. Idempotent: skips disk write when the file already matches.

## Architecture: stubs and the auto-copied plugin

There are **two distinct asset-distribution mechanisms**:

1. **`assets/`** (top-level): Redaxo auto-copies an addon's `assets/` tree to `<frontend>/assets/addons/<addon>/` on every (re)install. This is how `viterex-vite-plugin.js` and `dev-server-index.html` end up where the user's `vite.config.js` imports them. Anything committed under `assets/` ships to user projects automatically — that's why `assets/badge/` build output is committed.
2. **`stubs/`**: copied to the project root **on demand** when the user clicks "Install stubs". Config files that tools discover by tree-scanning or per-file lookup must ship with a `.stub` suffix (currently `biome.jsonc.stub` and `stylelint.config.js.stub`, mapped back to their real names in `resolveStubs()`) — biome's config discovery in the *user's project* otherwise finds the shipped copy under `src/addons/viterex_addon/stubs/` as a second root config and aborts the whole check, and stylelint's upward config lookup picks the stub config up for stub files. The `package.json` stub carries a `__VITEREX_ASSETS_SOURCE_DIR__` token (replaced at scaffold time, like the vite.config.js one) so the lint/format script globs stay scoped to the user's source dir and never touch core/addon/vendored files. `StubsInstaller::resolveStubs()` is the source of truth for what gets copied where. The `vite.config.js` stub has a `__VITEREX_PLUGIN_IMPORT_PATH__` token replaced at scaffold time with the structure-aware path (e.g., `./public/assets/addons/viterex_addon/...` for modern, `./assets/addons/viterex_addon/...` for classic with empty public_dir). Backups (`*.bak.YYYYmmdd-HHiiss`) are written before any overwrite.

The stub's `format` script runs Biome, then Prettier, then `stylelint --fix`. Prettier formats CSS and sorts Tailwind classes; Stylelint sorts CSS properties via `stylelint-config-recess-order` and `stylelint-order`. CSS sort plugins do not belong in `.prettierrc`.

The `package.yml` `installer_ignore` list excludes `stubs/`'s ancestors and dev-tooling configs from the Redaxo Installer zip — but **`stubs/` itself ships** (the installer needs them).

## Extension points exposed by this addon

- `VITEREX_BADGE` — array of HTML strings; each is rendered as an extra panel inside the dev badge. `redaxo-massif` uses this for the Tailwind breakpoint indicator.
- `VITEREX_PRELOAD` — array of `<link>` strings; appended to the preload block. Params: `entries`, `dev`. Use this for dev-mode webfont preloads (the previous hardcoded `src/assets/fonts` autoprobe was removed in v3.0).

## Plugin extension model (downstream addons)

Other addons extend the Vite plugin by **wrapping** `viterex()`, not by editing it. Convention: ship a `<name>-vite-plugin.js` under `<addon>/assets/`. See the README's `redaxo-massif` example. The user changes one import + one call in their `vite.config.js`. The escape hatch `viterex({ injectConfig: false })` keeps only the hot-file plugin and lets the user write their own config from scratch.

## Release workflow

Tagging a GitHub release triggers `.github/workflows/publish-to-redaxo.yml`:

1. Composer install (no-dev), npm ci, `npm run build` (badge and favicon editor bundle).
2. Zip the addon, excluding dev-only files (mirrors `installer_ignore` plus build chain).
3. Upload zip to the GitHub release via `softprops/action-gh-release`.
4. Publish to MyREDAXO via `FriendsOfREDAXO/installer-action` using `MYREDAXO_USERNAME` / `MYREDAXO_API_KEY` secrets.

The release body becomes the addon description. Bump `package.yml` first, then commit, then tag.

### Important — release checklist

Before tagging a release:

1. Update `CLAUDE.md`, `CHANGELOG.md`, `README.md`.
2. Bump `package.yml` and run `npm run version:sync` to mirror the new version into `package.json`. The `package.yml` version must match the GitHub release tag.
3. Run a build **only when asset sources changed**: `assets-src/viterex-badge.*` → `npm run build`; `assets-src/favicon/*` or a bump of the favicon engine → `npx vite build --config vite.favicon.config.js`. When no asset sources changed in the release, skip the build — rebuilding without source changes just churns committed artifacts.
4. Commit, then create the tag and release.

## Things to be careful about

- **`PhpOptimizer::optimize()` fails open**: callers must check `FaviconValidator::svgError()` after optimization before accepting SVG content as safe. A media pool upload that is not well-formed or still unsafe after cleaning is replaced with an empty SVG.
- **Don't add a new config key without updating `Config::DEFAULTS` _and_ `Config::syncStructureJson()` _and_ the `pages/settings.php` form _and_ the `lang/` files.** All four must agree. Exception: the `favicon_*` keys are **not** mirrored to `structure.json` and are edited on `pages/favicon.php` — for those it is `Config::DEFAULTS` + `FaviconValidator::settings()` rules + the favicon form + `settings.js` + `lang/`.
- **Default-ON checkbox keys must read via `Config::isEnabled($key)`, not `Config::get` + `isCheckboxChecked`.** `rex_form_checkbox_element` saves "unchecked" as `null` in `rex_config`; `Config::get`'s `?? defaultFor($key)` fallback then resurrects the default value, silently flipping the user's "off" save back to "on" on every read. `isEnabled` uses `array_key_exists` against the namespace array — the only way to distinguish "explicitly set to null" from "never written" (`isset(null) === false` so `rex_config::has()` is no help). For default-OFF checkboxes the bug is invisible (both null and `'0'` resolve to off), which is why it lurked in the codebase until v3.3 added a default-ON toggle.
- **New lib classes referenced by late-firing EP closures must be eagerly required in `install.php`.** During a package update, the OLD boot.php has already registered the badge OUTPUT_FILTER closure; it lazy-loads `Badge` at request end, after files were swapped — the NEW `Badge.php` then references classes the stale rex_autoload classmap can't resolve → one-request fatal (`Class "…\Csp" not found`). The new version's `install.php` runs in the same request before OUTPUT_FILTER fires, so a guarded `require_once` there fixes it (see the `Csp` require in `install.php`).
- **The `Server` class is a singleton** (`self::factory()`). It reads `.vite-hot` and the manifest in its constructor. If you mutate hot-file or manifest state mid-request and need fresh reads, you'd need to reset `self::$instance` — currently not done anywhere.
- **`Preload` is also a singleton** with the same caveat.
- **CSP nonces are stamped on every emitted tag** via `Csp::attr()` (`lib/Csp.php`), which wraps `rex_response::getNonce()` (core ≥5.15.0; falls back to a static `bin2hex(random_bytes(16))` on older cores so the `^5.13` floor holds). Always-on — a stray `nonce` is inert without a CSP, mirroring core's unconditional stamping. ViteRex never sends a CSP header; the policy is the project's. Dev/HMR is best-effort (Vite injects its own untouchable runtime tags) and inline-SVG `<style>` under strict `style-src` is unhandled — both documented in README. Placement is unit-tested via the pure seams `Csp::buildAttr`, `Assets::scriptTag`/`styleTag`, and `Preload::buildLinesForManifest($manifest, $base, $entries, $nonceAttr)`. Font/image/media preloads are intentionally **not** nonced (those directives don't honor nonces).
- **SVGO config has one canonical source: `assets/svgo-config.mjs`.** Both runtimes consume it directly — the Vite plugin via `import VITEREX_SVGO_CONFIG from "./svgo-config.mjs"`, `SvgoCli` via `npx svgo --config <abs-path>`. Never define a parallel plugin list in PHP or JS — they will silently drift (this happened in 3.3.0 development). If per-file extensions are ever needed, splice into the canonical config at the call site (both runtimes can read the file and extend it).
- **`IdPrefixer` runs at `Assets::inline()` time only — not at the source-mutation pass.** Reason: the prefix is filename-derived, so baking it onto disk would commit a Viterex-specific class-name scheme into the source SVG and prevent the file's reuse as `<img src>` / `background-image`. Inline-time application keeps disk files generic; the cache (`rex_path::addonCache('viterex_addon', 'inline-svg/')`) absorbs the rewrite cost so subsequent inlines are pure file reads. Per-file opt-out: `<!-- viterex:no-prefix -->` magic comment anywhere in the SVG.
- **`host_url` in `structure.json` is resolved by `Config::getHostUrl()` reading the `rex_yrewrite_domain` DB table directly — never via `rex_yrewrite::getDomains()`.** The static domain state is built at boot from yrewrite's cached `config.php`, which is one boot behind when the DB was seeded after that cache was generated (installer flows) — that stale path produced the `http://.` / `http://localhost` bugs fixed in v3.5.1–3.5.3. Row filtering/normalization lives in the pure seam `Config::hostUrlFromDomainRows()` (tested in `tests/HostUrlTest.php`); falls back to `$_SERVER` when yrewrite is absent or has no usable domain.
- **`IdPrefixer` only scopes locally-`<style>`-defined classes (since v3.4.0).** Class tokens in `class="..."` are prefixed only when a matching class selector appears in the SVG's own `<style>` block. External classes (Tailwind utilities, project CSS, BEM) pass through unchanged so host-page CSS keeps targeting them. To scope a class, define it in the SVG's `<style>`. The cache key at `Assets::inline()` is versioned by `IdPrefixer::VERSION` — bump that constant when changing the prefixer's behavior so old cache entries get bypassed on upgrade.

## Roadmap

- **3.6.0 (shipped)**: favicon editor — RFG-style backend page with live previews; generation moved from the Vite plugin into the browser (engine bundled into `assets/favicon/`), PHP validates and writes. First release of the favicon integration; the Node-side generation of the unreleased commit `4500883` and both `@realfavicongenerator/*` project dependencies were removed before shipping. Design spec: `docs/superpowers/specs/2026-12-17-favicon-editor-design.md`. Planned next (3.7.0): one site-wide default Open Graph image as a fifth section on the same page.

- **3.3.0 (shipped)**: automatic SVG cleanup & optimization across three surfaces, with engine selection driven by deployment stage rather than per-feature toggles. **Dev** (`Server::getDeploymentStage() === 'dev'`) → SVGO (Node) everywhere: the Vite plugin walks `<assets_source_dir>/**/*.svg` on `configureServer`/`buildStart` and rewrites files 1:1 in place; `viteStaticCopy`'s per-target `transform` callback is extended to optimize SVGs en route; the media-pool MEDIA_ADDED/UPDATED hook shells out to `npx --no-install svgo` with a graceful PHP fallback when `exec` is disabled or svgo isn't installed. **Staging / prod** (stage ≠ `'dev'`) → `mathiasreker/php-svg-optimizer ^8.5` for the media-pool runtime path only; other SVGs are assumed already optimized in the deploy artifact. **Bumped PHP minimum to 8.3** (was 8.1) for the new runtime dep — flagged in CHANGELOG. Single `svg_optimize_enabled` toggle (default ON) added to Config::DEFAULTS, mirrored to `structure.json`, surfaced in Settings under a new "SVG optimization" fieldset. PhpOptimizer/SvgoCli/OptimizerFactory live under `lib/Svg/`; the MEDIA_* handler in `lib/Media/SvgHook.php` (returns void per the EP gotcha — same rule as the reload-signal handler in `boot.php`). 27 new PHPUnit cases under `tests/Svg/`. SVGO ships via `install.php` calling the newly-public `StubsInstaller::syncPackageDeps()` (was `private mergePackageDeps`) — additive, version-compare merge into the user's `package.json`, idempotent; existing v3.2.x installs auto-receive `svgo: ^4.0.0` on upgrade and just need `npm install`. Security side-effect for the media pool: `<script>` and `on*` handlers are stripped from uploads, closing an XSS path that exists by default in any Redaxo accepting SVG uploads. SVGO config centralized to `assets/svgo-config.mjs` — single source of truth consumed directly by both runtimes (Vite plugin imports it; `SvgoCli` passes via `--config`), so the JS↔PHP drift that surfaced during 3.3.0 testing can't recur. Inline-SVG class/id collisions (typical Figma `.cls-1` exports cross-bleeding into other inlined SVGs because their `<style>` blocks have document-level scope) are fixed by `lib/Svg/IdPrefixer.php`, applied at `Assets::inline()` runtime with caching at `rex_path::addonCache('viterex_addon', 'inline-svg/')`; opt-out per file via `<!-- viterex:no-prefix -->` magic comment.

  v3.3.0 simplification follow-up (2026-05-05): dev-stage MEDIA_*-on-upload optimization removed (devs don't want shell-out per test upload), media-pool optimization moved to `npm run build`'s `buildStart` walk + the new `bin/console viterex:optimize-svgs` command, `OptimizerFactory` deleted in favor of inline engine selection. Shared sha1 cache at `<cache_dir>/svg-optimized.json` lets Vite-build and console-command runs skip already-optimal files. Production `MEDIA_*` path unchanged — `PhpOptimizer` still strips `<script>`/on* handlers on every upload. **3.5.11**: the `buildStart` media-pool walk was removed again (it rewrote client files behind `rex_media`'s back); the console command is the only bulk media-pool path. SVGO `preset-default` runs with `cleanupIds`/`collapseGroups`/`mergePaths` off so authored ids/groups survive — `IdPrefixer` handles collisions.

- **3.2.6 (shipped)**: ydeploy helper — backend subpage (ViteRex → Deploy) for editing deployment hosts via a `deploy.config.php` sidecar that the user's `deploy.php` reads at deployer runtime. Token-based parser extracts hosts from existing `deploy.php` on first visit; Activate rewrites `deploy.php` to require the sidecar inside a marker region (`// >>> VITEREX:DEPLOY_CONFIG ... >>>`). Multi-host supported. Custom user code outside the markers is preserved verbatim; redundant `set('repository', ...)` calls elsewhere in `deploy.php` are detected and commented out so the marker block's value wins (Deployer last-write-wins). Conditional on `rex_addon::get('ydeploy')->isAvailable()`. See `lib/Deploy/{Sidecar,DeployFile,Page}.php`, `pages/deploy.php`, and the design spec at `docs/superpowers/specs/2026-05-02-ydeploy-helper-design.md`.
