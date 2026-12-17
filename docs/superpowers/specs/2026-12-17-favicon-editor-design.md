# Favicon editor — design

**Status:** approved
**Date:** 2026-12-17
**Target version:** v3.6.0 (minor — new feature; first release of the favicon integration)
**Branch:** `feature/favicon-editor` (off `main`)
**Scope:** rewrite `pages/favicon.php`; new editor JS/CSS built from `assets-src/`; new save endpoint; extend `lib/Favicon.php` and `lib/Config.php`; remove favicon generation from the Vite plugin, the stubs and `install.php`; tests; docs (README, CLAUDE.md, CHANGELOG); version bump.

## Why

`create-viterex` with the `massif` preset produces a site that crashes on the first request: the preset's `Meta` template calls `Ynamite\ViteRex\Favicon::metaTags()`, which only exists in the unreleased commit `4500883` on `main`. The released addon is 3.5.13.

The favicon integration was held back because its backend page is a flat `rex_config_form` with 23 fields and no preview. To see a result you save, restart the dev server and reload the site. Yves wants a page that is as easy as realfavicongenerator.net (RFG): pick an image, adjust per platform with live previews, done — inside the REDAXO backend.

Releasing 3.6.0 with this editor ends the crash and ships the feature.

## Goals

- An RFG-style editor at ViteRex → Favicon with the same options RFG offers and live previews that update while a control is moved.
- The backend does everything: choose the icon, adjust, **Save & generate**. Files appear in the webroot immediately. No Node, no dev-server restart, no build.
- Previews are exact: they are drawn by the same engine and the same code path that produces the files.
- Works on every structure (modern, classic, classic + theme) and on any host.

## Non-goals

- Open Graph / share image generation. Planned as 3.7.0: one site-wide default image (logo on a background, 1200×630) as a fifth section on this page, with the fallback wired into `massif_settings`. **The page must be built so a fifth section can be added without rework** (sections are independent units; nothing assumes exactly four).
- Per-page Open Graph images with rendered titles. Separate project, not in this addon.
- Automatic injection of favicon `<link>` tags into the page head. Templates keep their static tags plus `Favicon::metaTags()`.
- Media pool integration for the source icon.
- Safari pinned tab, Windows tiles, a favicon checker.
- Changes to `viterex-massif-preset` or `create-viterex`.

## Anti-goals

- A preview that differs from the generated file.
- Any step that needs Node, the dev server or a build to produce favicons.
- Having to save to see the effect of a change.
- A frontend framework dependency for this page.

## Approaches considered

Who produces the files, and where the source icon comes from:

1. **Backend does everything (chosen).** The RFG engine runs in the browser on the backend page. It draws the previews and, on save, generates the files; PHP validates and writes them. Favicon code and both RFG dependencies leave the Vite plugin and the stubs. Cost: the engine is bundled into the addon's own assets, and the generated files are committed like any other file in `public/`.
2. **Editor in the backend, Vite still generates.** Same editor, but save only stores settings; files appear on the next dev start or build. Rejected: the result still depends on a running Node toolchain, and two engines (browser preview, Node output) must stay in sync.
3. **Both.** Rejected: most code, two writers for the same files.

Yves picked 1 because it removes the restart step and the Node dependency, and gives exact previews.

Source icon: **uploaded on the page and stored in the repo** (chosen) over the media pool (source becomes per-environment content an editor can delete) and over not storing it (every later change needs the original again).

Layout: **RFG-style sections** (chosen) — one section per platform, settings left, that platform's preview right — over a sticky all-previews panel and over tabs.

## Decisions made with Yves

- Approach 1, source stored in the repo, layout A (above).
- Full RFG option parity, plus the existing icon-color recolor as an extra.
- Open Graph default image follows as 3.7.0; not in this release.
- Settings stay in `rex_config`, with a single backup file overwritten on each save (see Settings).
- No 3.5.14 hotfix release. The crashing combination is not published and nobody else uses it. The test site `~/Herd/vt-switzerland/` was fixed locally on 2026-12-17 by copying `lib/Favicon.php` from `main` into its installed addon; the front page returns 200 again. Installing the branch build there replaces that copy.

## Calls made by the designer (shown to Yves, not objected to)

- No JS framework. PHP renders the form (labels stay in `lang/`), CSS `:has()` shows and hides conditional controls, JS runs the engine, draws previews and saves.
- One button, **Save & generate**. Disabled until a source icon exists.
- Existing favicon files in the webroot are overwritten without backup (generated artefacts; git has them). This includes the static files the `massif` preset ships.
- The editor works on every deployment stage. On ydeploy staging or production it shows a warning that the next deploy replaces the files unless they are committed.
- The page shows the full HTML markup to copy, like RFG.
- First build step is a short spike that proves the engine in the browser.

## What the user sees

```
┌ Source ──────────────────────────────────────────────────────────────┐
│ [icon] favicon.svg · SVG · src/assets/img · generated 2 min ago      │
│                                   Icon color [■ #c8102e]  [Replace…] │
└──────────────────────────────────────────────────────────────────────┘
┌ Desktop browsers & Google ───────────────────────────────────────────┐
│ (Regular | Dark mode)                    │  [tab, light]  [tab, dark]│
│ (None | Background | Brightness | Invert)│  [Google result]          │
│ Background [■ #ffffff]                   │                           │
│ Radius ──────●──   Image size ────●───   │                           │
├ iOS home screen ─────────────────────────┼───────────────────────────┤
│ (None | Background | Brightness | Invert)│  [home-screen tile + title]│
│ Background · Image size · App title      │                           │
│ Own icon for iOS: [Choose…]              │                           │
├ Android & web app manifest ──────────────┼───────────────────────────┤
│ Name · Short name · Theme color          │  [home-screen icon,       │
│ Background color                         │   maskable safe zone]     │
│ (None | Background | Brightness | Invert)│                           │
│ Own icon: [Choose…]                      │                           │
└──────────────────────────────────────────┴───────────────────────────┘
┌ Markup ──────────────────────────────────────────────────────────────┐
│ <link rel="icon" …> … (copy)                                         │
└──────────────────────────────────────────────────────────────────────┘
  favicon.ico · favicon.svg · favicon-96x96.png · …   [Save & generate]
```

The wireframe Yves chose is kept at `.superpowers/brainstorm/44718-1797519127/content/layout.html` (option A).

**First visit, no source icon:** the Source bar is a drop zone / file button ("Choose an image", SVG or PNG). The platform sections are visible but inert, and Save is disabled.

**Choosing or replacing an icon** shows it in the previews at once, read locally in the browser. It is written to disk only on save.

**Conditional controls** (as in RFG): background color, radius and image size only for "Background"; brightness only for "Brightness"; the dark-mode sub-form only when dark icon is not "None"; "Specific icon" for dark mode needs an own dark icon and offers the file button.

**Previews**
- Desktop: a browser tab on a light tab bar and one on a dark tab bar (the dark one shows the dark icon when one is configured), and a Google result row.
- iOS: a home-screen tile with the OS corner rounding and the app title below.
- Android: a home-screen icon inside the maskable safe-zone circle, with the short name below.

**Save & generate** reports success or a specific error inline, then refreshes the "generated … ago" status and the file list (each a link to the live file).

## Settings

Kept from the unreleased commit, all in `rex_config('viterex_addon', …)` and `Config::DEFAULTS`:

| Key | Meaning | Default |
|---|---|---|
| `favicon_fg_color` | recolor the (SVG) source icon; empty = off | `''` |
| `favicon_theme_color` | manifest `theme_color` + `<meta name="theme-color">` | `''` |
| `favicon_short_name` | manifest `short_name` | `''` → server name |
| `favicon_{desktop,dark,touch,manifest}_type` | `none`/`background`/`brightness`/`invert` | `none` |
| `favicon_{…}_bg` | transformation background | `#ffffff` |
| `favicon_{…}_radius` | 0–100 | 70 / 70 / 0 / 0 |
| `favicon_{…}_scale` | 0–100 | 70 |
| `favicon_{…}_brightness` | 0–200 | 100 |
| `favicon_dark_icon` | `none`/`regular`/`specific` | `none` |

New, for RFG parity (keys: `favicon_name`, `favicon_app_title`, `favicon_manifest_bg_color`):

| Setting | Meaning | Default |
|---|---|---|
| manifest name | manifest `name` | `''` → server name |
| iOS app title | `apple-mobile-web-app-title` | `''` → short name |
| manifest background color | manifest `background_color` (today forced equal to theme color) | `#ffffff` |

Whether iOS and the manifest use their own icon is decided by the presence of the file (below); no extra key. "Generated at" is read from the mtime of `favicon.ico`; no extra key.

Validation rules are the ones the current page already enforces (hex colors `^(?:#[0-9a-fA-F]{6})?$`, enumerations, numeric ranges). They move into one pure, unit-tested function used by the save endpoint.

**Where settings live (Yves's decision).** `rex_config` stays the source of truth, like every other ViteRex setting; `Favicon::metaTags()` reads it at runtime. The reviewer raised that `rex_config` is per environment while the source icon and the generated files are in the repo, so another environment can show different settings beside the same icon. Yves chose to keep `rex_config`, warn outside dev, and add **a single settings backup file, overwritten on every save**.

Designer's reading of that backup: every successful save also writes the settings as `favicon.json` beside the source icons (same fallback folder rule). It is versioned with the project. When the page opens and that file differs from `rex_config`, it shows a notice with a **Load settings from file** button that fills the form; nothing is stored until Save & generate. The file is never read at runtime.

`Favicon::metaTags()` stays public and keeps its contract; it now takes the app title from the iOS app title setting (falling back to short name, then server name).

## Source icons

Fixed names in `<assets_source_dir>/img/`, each `.svg` or `.png` (SVG wins if both exist):

- `favicon.*` — master icon (required)
- `favicon-dark.*` — dark-mode icon (used when dark icon is "Specific")
- `favicon-touch.*` — own iOS icon (optional)
- `favicon-manifest.*` — own manifest icon (optional)

The wildcard detection of the unreleased commit (`favicon-<anything>.svg` as master source) is dropped: with an upload control it only adds ambiguity.

A file that is already in the folder is picked up; dropping one in by hand still works. Removing an optional icon on the page deletes the file on save.

If the folder cannot be created or written (typical on a live host where the source tree is not deployed), sources are stored in `rex_path::addonData('viterex_addon', 'favicon/')` instead. Reading checks the source folder first, then that fallback.

The source folder is not web-accessible in the modern structure, so the page hands the current sources to the browser inline (data URLs in a JSON block). Upload limit: 1 MB per file.

## Generated files

The same seven the unreleased commit produced:

`favicon.ico`, `favicon.svg`, `favicon-96x96.png`, `apple-touch-icon.png`, `web-app-manifest-192x192.png`, `web-app-manifest-512x512.png`, `site.webmanifest`

They are written to the **webroot**, `rex_path::frontend()`, not to the `public_dir` setting (designer's call). Browsers request `/favicon.ico` unasked, and the manifest and markup use root-relative paths (`/`). The two directories are the same on modern (`public/`) and classic (project root) sites; on a classic + theme site `public_dir` is `theme/public`, which is served at `/theme/public/` and would break every one of those paths. The unreleased Vite plugin wrote to `public_dir` and had this bug.

## How it works

**Engine in the browser.** `@realfavicongenerator/generate-favicon` (0.9.x) is platform-neutral except for two things: it expects a global `Buffer`, and it needs an `ImageAdapter` (four functions: `createSvg`, `convertSvgToPng`, `getImageSize`, `getImageData`). It already uses `FileReader` and `Blob` internally. The addon ships a canvas-based adapter and a `Buffer` polyfill, bundled together with the engine and svg.js by the addon's own build. The Node adapter (`@realfavicongenerator/image-adapter-node/dist/adapter.js`) is the reference for the adapter's exact semantics, including `whitenFullyTransparentPixels` before PNG encoding.

**Previews** call the engine's `transformSvg()` (and `getAppliedDarkIcon()` for the dark tab) with the current form values and place the resulting SVG in the preview. File generation calls `generateFaviconFiles()` with the same settings object, so preview and output cannot drift. The markup box is filled from `generateFaviconHtml()`.

**Icon color** is the svg.js filter from the unreleased Vite plugin (`feFlood` + `feComposite` over the source alpha), moved to the browser. It applies to an SVG master icon only; for a PNG master the control is disabled with a hint.

**Settings → engine mapping** lives in the browser only (a pure, unit-tested JS function). The form renders the stored values and the script maps the form to engine settings, so `Favicon::iconSettings()` from the unreleased commit is deleted (changed while planning: a second PHP mapping would be dead code).

**Save** is one multipart request to a backend-only `rex_api_function`: the settings, any newly chosen or removed source icons, and the seven generated files. PHP validates everything first and writes only if all of it passes — sources, generated files, then `rex_config`. The response is JSON.

**Build.** The editor's JS/CSS live in `assets-src/` and build to a committed folder under `assets/` (so REDAXO's asset auto-copy ships it), like the badge. The badge build uses `emptyOutDir` on `assets/badge`, so the editor needs its own output folder; how the two builds are wired is the builder's call. The engine, svg.js and the polyfill are devDependencies of the addon, not of user projects. The page loads the bundle only on the Favicon page.

## Safety

The page and the endpoint are admin-only (as the current page is) and CSRF-protected with `rex_csrf_token`. REDAXO admins are fully trusted (they can edit PHP templates), so the checks below are defence in depth and protection against a broken upload, not a trust boundary:

- Source uploads: SVG or PNG only, decided by content, not by extension or the browser's MIME type; 1 MB limit; stored only under the four fixed names. SVG sources go through the existing `Svg\PhpOptimizer` (strips `<script>` and `on*` handlers).
- Generated files: accepted only under the seven fixed names; each must match its type (PNG and ICO signatures, `site.webmanifest` parses as JSON, `favicon.svg` is well-formed SVG without `<script>` or `on*` attributes). `favicon.svg` is **not** run through `PhpOptimizer`, because it carries the `<style>` with the dark-mode media query.
- Nothing is written when any part fails validation.

Before preview, generation and upload, `engine.js` sanitizes SVG text with `DOMParser` (removing scripts, `foreignObject`, non-SVG elements, `on*` attributes and `javascript:` links) before the engine's `innerHTML`-based `stringToSvg()` sees it; the server also refuses generated `favicon.svg` containing `foreignObject`, HTML elements or `javascript:` links (RDF metadata, which the engine itself writes, stays allowed).

## Removed

Nothing here was ever released, so there is no migration.

- `assets/viterex-vite-plugin.js`: `loadFaviconGenerator`, `selectFaviconSource`, `selectFaviconDarkSource`, `FAVICON_FILES`, `faviconPlugin` and its registration.
- `tests/js/favicon.test.mjs`.
- `stubs/package.json` and `install.php`: `@realfavicongenerator/generate-favicon` and `@realfavicongenerator/image-adapter-node` (`svgo` stays).
- `Config::syncStructureJson()`: `site_name`, `favicon_theme_color`, `favicon_fg_color`, `favicon_short_name`, `favicon_icon`. The trailing `Config::syncStructureJson()` call in `pages/favicon.php` goes too.
- `todo.md`: the favicon entry (delete the file if nothing else is left).

## Constraints

- REDAXO `^5.13`, PHP `>=8.3`. Backend markup uses the core backend look (Bootstrap 3 panels, `core/page/section.php`), and must be readable in the backend's dark theme.
- Every user-visible string in `lang/de_de.lang` and `lang/en_gb.lang`.
- CLAUDE.md rule "new config key → `DEFAULTS` + `syncStructureJson()` + settings form + lang" changes for favicon keys: they are not mirrored to `structure.json` any more. Update CLAUDE.md accordingly.
- Yves's standing preference: use prop-for-that (https://prop-for-that.netlify.app/) where runtime state can drive presentation from CSS instead of JS handlers. Apply it where it replaces handler code on this page; do not add it just to have it.
- Feature branch, no commits on `main`. Release tag is the bare version (`3.6.0`); tagging and publishing is Yves's step.

## Verification

- **Spike first:** in a throwaway page, run the bundled engine with the canvas adapter on the MASSIF logo mark (`~/Herd/vt-switzerland/src/assets/img/massif-logo-mark.svg`) and on a PNG, and compare the seven files against the output of the Node adapter for the same settings. Visually identical is the bar; if the browser route cannot reach it, stop and come back to Yves before building the UI.
- **Unit tests (PHPUnit, pure seams):** settings validation; generated-file acceptance (names, signatures, rejection cases); source-file acceptance; `Favicon::buildMetaTags()` and the app-title fallback; the JS settings mapping (`node --test`).
- **End to end in `~/Herd/vt-switzerland/`** with the branch build of the addon installed: the front page still returns 200; choose an icon, change settings in each section, save; the seven files exist in `public/` (the webroot there) and match the previews. Screenshots via a headless browser, in light and dark backend theme. The dev server is assumed running; do not start it.
- No tests for layout geometry.

## Left to the builder

- Exact key names for the three new settings; file and class names; how the two asset builds are wired.
- Markup and CSS details of the sections and previews, within layout A and the backend look.
- Preview update strategy (per input event, throttled as needed).
- How to reach the engine's `getAppliedDarkIcon` (present in `dist/icon/desktop`, not exported from the package index): deep import or a few lines of own code.
- Icon color applies to the master icon only, not to the own dark, iOS or manifest icons (as in the unreleased commit).
- Whether the save endpoint is one class or split into validator + writer, as long as validation stays a pure, tested function.
- How to get a logged-in backend session for headless screenshots on the test site (ask Yves for credentials or create a throwaway admin via `bin/console`).

## Docs to update

README (favicon section rewritten for the editor; German, like the rest), CHANGELOG (3.6.0), CLAUDE.md (architecture note on the browser engine, the save endpoint, and the changed config-key rule), `package.yml` version + `npm run version:sync`.
