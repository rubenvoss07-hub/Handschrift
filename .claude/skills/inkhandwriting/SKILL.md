---
name: inkhandwriting
description: Turn text into a handwritten A4 document (PNG and/or PDF) using this project's own handwriting engine. Use when the user wants to "write something by hand", generate handwriting, fake a handwritten note/letter/invitation, or export typed text as handwritten PNG/PDF.
argument-hint: <text or @file> [--ink #hex] [--size 26] [--format png|pdf|both] [--seed N] [--lines on|off]
allowed-tools: Bash(node ${CLAUDE_SKILL_DIR}/scripts/generate.js *), Read, Write
---

# inkhandwriting

Render typed text as **handwriting** on a ruled A4 page and export it as **PNG and/or PDF**.

This skill drives the project's existing engine (`index.html`) inside a headless
Chromium via the Chrome DevTools Protocol, so the output is **pixel-identical to
the website** — same built-in font, ink jitter, math glyphs and PDF builder. No
`npm install` is needed (the driver uses Node built-ins and the pre-installed
Chromium).

## When to use

- The user asks to "make this handwritten", "schreib das in Handschrift",
  generate a handwritten note/letter/invitation, or export text as a handwritten
  PNG/PDF.

## How to run it

1. Collect the text to render.
   - **Always prefer a temp file** for anything multi-line or with special
     characters — write the exact text to a file and pass `--text-file`. This
     avoids all shell-escaping issues.
   - For a short single line, `--text "…"` is fine.
2. Run the generator:

```bash
node ${CLAUDE_SKILL_DIR}/scripts/generate.js --text-file <textfile> --out ./inkhandwriting-output [options]
```

3. The script prints a JSON summary with the absolute paths of the files it
   wrote. **Show the result to the user** with the SendUserFile tool (render the
   PNG inline; attach the PDF).

### Text conventions (match the web app)

- A line starting with `# ` becomes a **printed bold heading** (not handwritten).
- A **blank line** inserts a vertical gap (new paragraph).
- Digits and math symbols (`0-9 + = √ ± × ÷ ≤ ≥ …`) render via the math glyph set
  automatically.

### Options

| Flag | Default | Meaning |
|------|---------|---------|
| `--text-file <path>` | – | Read text from a file (preferred). |
| `--text "<str>"` | – | Inline text (single line). Or pipe via stdin. |
| `--out <dir>` | `./inkhandwriting-output` | Output directory. |
| `--name <base>` | `handwriting` | Output base filename. |
| `--format png\|pdf\|both` | `both` | What to write. PNG is one file per page. |
| `--ink <#hex>` | `#e67300` | Ink color. |
| `--size <pt>` | `26` | Font size (16–40). |
| `--size-var <%>` | `4` | Size jitter. |
| `--rot-var <deg>` | `2.5` | Rotation jitter. |
| `--char-spacing <m>` | `0.75` | Letter spacing (0.55–1.05). |
| `--word-space <pt>` | `8` | Word spacing. |
| `--lines on\|off` | `on` | Ruled background lines. |
| `--seed <int>` | from text | RNG seed. Same seed + text ⇒ identical output. |

### Examples

```bash
# Quick one-liner, PNG + PDF
node ${CLAUDE_SKILL_DIR}/scripts/generate.js --text "Liebe Grüße!" --out ./inkhandwriting-output

# A letter from a file, blue ink, PDF only, reproducible
node ${CLAUDE_SKILL_DIR}/scripts/generate.js --text-file letter.txt --ink "#14145a" \
  --format pdf --seed 7 --out ./inkhandwriting-output --name brief
```

## Notes & limits

- Only the **built-in font** ("Skill handwriting") is available headlessly.
  Custom drawn / uploaded `.ttf` fonts live in the browser's localStorage and are
  not reachable from this skill.
- Output dimensions: A4 at 3× (1786×2526 px per page).
- If rendering fails, see [reference.md](reference.md) for troubleshooting
  (Chromium path, engine path, sandbox flags).
