# TODO

## Favicon backend page: RFG-style editor

The current page (`pages/favicon.php`) is a flat `rex_config_form`: theme color, short name, icon color, then four fieldsets of five fields each. It works, but you have to save, restart `bun run dev` (or run a build) and reload the site to see the result. Aim for an editor in the spirit of realfavicongenerator.net, but smaller.

### Goals

- **Live previews** next to the settings, updating as values change, without saving or running a build:
  - browser tab (light + dark tab bar) with the desktop icon at 16/32 px
  - iOS home screen tile (apple-touch-icon, 180 px, rounded by the OS) with the short name below
  - Android / web app manifest icon (maskable: show the safe zone circle)
- **Per-platform cards** (Desktop, Desktop dark mode, Apple touch icon, Web app manifest) instead of four long fieldsets. Each card shows only what applies to it:
  - transformation as a segmented control (None / Background / Brightness / Invert)
  - background color, corner radius, image size only when "Background" is selected
  - brightness only when "Brightness" is selected
  - dark mode: None / Regular / Specific icon; transformation controls only when not "None"
- **Color pickers** (`<input type="color">` paired with the hex text field) for theme color, icon color, backgrounds.
- **Sliders** (`<input type="range">` + number) for radius, size, brightness.
- **Source status** at the top: which source file was detected (`favicon.svg` / `favicon-*.svg|png`, dark variant), its size/type, and when files were last generated. Clear hint when no source exists.
- **Generated files** list with thumbnails and links (`/favicon.ico`, `/favicon.svg`, `/favicon-96x96.png`, `/apple-touch-icon.png`, `/web-app-manifest-*.png`, `/site.webmanifest`).

### Non-goals

- No upload UI for the source icon (it lives in the repo, in `<assets_source_dir>/img/`).
- No per-platform source overrides beyond the existing dark icon.
- No HTML markup generator (templates keep the static `<link>` tags + `Favicon::metaTags()`).

### Open questions

- **Preview rendering.** Option A: a small `rex_api_function` that renders previews server-side (needs Node → shell out to a tiny script using the same RFG engine; only works in dev). Option B: client-side CSS/SVG approximation (inline the source SVG, apply background/radius/scale/filter in CSS). B is instant and works on staging; it's an approximation, but RFG's transformations are simple enough that it should match closely. Leaning B.
- **Regenerate button.** Generation currently runs only in the Vite plugin (dev start / build). A "Generate now" button would need Node from PHP (`exec`), which isn't available on every host. Maybe dev-only, hidden otherwise.
- **Dev server reload.** The plugin reads `structure.json` once at startup. Watching `structure.json` in dev and regenerating on change would remove the restart step.
- **JS/CSS for the page.** Badge assets are built from `assets-src/` → `assets/`. The editor could follow the same pattern (vanilla JS, no framework) or stay inline in the page if it remains small.
