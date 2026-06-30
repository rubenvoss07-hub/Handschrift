# inkhandwriting — reference

Technical details and troubleshooting for the `/inkhandwriting` skill.

## How it works

`scripts/generate.js` is a self-contained Chrome DevTools Protocol (CDP) driver
written against **Node 22 built-ins only** (`child_process`, global `fetch`,
global `WebSocket`, `fs`). It does **not** require `npm install`, `playwright`,
or `node-canvas`.

Pipeline:

1. Launch the pre-installed Chromium headless with a dynamic debugging port and
   parse the `ws://…/devtools/browser/…` endpoint from stderr.
2. Connect to it via the built-in `WebSocket`; create + attach a page target
   (`Target.createTarget` / `Target.attachToTarget` with `flatten:true`).
3. `Page.navigate` to `file://…/index.html`.
4. `Runtime.evaluate` a small async script that:
   - waits until the app has booted (`render` defined, `pageCanvases` populated,
     `document.fonts.ready`),
   - sets `state.text`, `state.settings.*`, `state.selected='builtin'`,
     `currentSeed`,
   - calls `render()`,
   - returns the page canvases as PNG data URLs and the PDF (`buildPDF`) as
     base64.
5. Node decodes and writes the files, then prints a JSON summary.

Because it reuses the app's own `render()` / `buildPDF()` and embedded fonts, the
output is identical to clicking **PNG** / **PDF** in the web UI.

## Engine bindings it depends on

These are stable top-level globals in `index.html`. If the app is refactored,
keep them reachable (or update `pageScript()` in `generate.js`):

| Binding | Role |
|---------|------|
| `state` (`state.text`, `state.settings`, `state.selected`) | input model |
| `currentSeed` | deterministic RNG seed |
| `render()` | (re)renders into `pageCanvases` |
| `pageCanvases` | array of `<canvas>`, one per A4 page |
| `buildPDF(canvases)` | returns a PDF `Blob` |

## Resolution / paths

- **Engine (`index.html`)** is resolved in this order: `--index-html`,
  `$CLAUDE_PROJECT_DIR/index.html`, four levels up from `scripts/`, then
  `./index.html`.
- **Chromium** is resolved from `$PLAYWRIGHT_BROWSERS_PATH` (default
  `/opt/pw-browsers`), preferring the `chromium` symlink, then any
  `chromium*/chrome-linux/chrome` or `headless_shell`, then common system paths.
  Override with `--chromium <path>`.

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| `could not locate index.html` | Pass `--index-html /path/to/index.html`. |
| `could not locate a Chromium executable` | Pass `--chromium /opt/pw-browsers/chromium`. |
| `Chromium exited early` | Usually sandbox; the driver already passes `--no-sandbox --disable-setuid-sandbox --disable-dev-shm-usage`. Check the binary is executable. |
| `engine did not initialise` | Fonts/boot took too long; raise `--timeout` (ms). |
| Output looks wrong / clipped | Confirm A4 output is 1786×2526 px; check `--size` is within 16–40. |

## Determinism

`--seed` controls the jitter RNG (`mulberry32`). The same `seed` + identical
text + identical settings produce **byte-identical** PNG/PDF. With no `--seed`,
the seed is derived (FNV-1a hash) from the text, so repeated runs on the same
text are stable by default.
