# Ink-Handwriting im Handschriftgenerator — Feasibility & Plan

**Branch:** `claude/ink-handwriting-feasibility-88hvuo` · **Datum:** 2026-07-02

## 1. Ausgangslage

Die Website ist ein Browser-Port des *handwriting*-Skills: Text wird Zeichen für
Zeichen mit den persönlichen Calligraphr-Fonts (`HW`, `HWMath`) auf ein liniertes
A4-Blatt gezeichnet (Canvas, 3× Auflösung, Größen-/Rotations-Jitter) und als
**Bild-PDF** (JPEG pro Seite) exportiert.

Ziel des */inkhandwriting*-Skills: Die Ausgabe soll **echte Vektor-Tinte** sein
statt eines Rasterbilds — gestochen scharf bei jedem Zoom (z. B. in GoodNotes),
kleine Dateien, und zusätzlich ein SVG-Export, dessen Pfade sich als Ink-Strokes
weiterverarbeiten lassen.

> Hinweis: Die Skill-Datei selbst ist aus dieser Session nicht erreichbar
> (nicht im Repo, nicht in `~/.claude/skills`). Die Interpretation oben ist aus
> dem Namen, der bestehenden Website und dem GoodNotes-Workflow abgeleitet und
> wird vor der Implementierung vom Nutzer bestätigt.

## 2. Feasibility-Test — Ergebnis: ✅ machbar, ohne Abhängigkeiten

Proof-of-Concept (Node, aber ausschließlich browser-kompatibles JS: `DataView`,
Strings — kein npm-Paket):

| Prüfpunkt | Ergebnis |
|---|---|
| TTF-Outline-Parser (`glyf`/`loca`/`cmap` 4+12/`hmtx`, Composite-Glyphen) | ✅ ~150 Zeilen JS, beide eingebetteten Fonts geparst (`unitsPerEm` 1000) |
| Glyphen-Abdeckung Testsatz (Deutsch + Umlaute + Mathe `42 ≈ √9 ≤ 10 –`) | ✅ keine fehlenden Glyphen |
| Vektor-SVG-Ausgabe (gefüllte Pfade + Jitter) | ✅ Chromium-Render = Handschrift, identisch zur Canvas-Optik |
| Vektor-PDF-Ausgabe (handgebauter Builder, quadratisch→kubisch) | ✅ valide (PyMuPDF), Render identisch zum SVG |
| „Drawn“-Fonts (im Browser gezeichnete Strokes) als echte Ink-Strokes | ✅ round-cap Stroke-Pfade in SVG und PDF |
| Performance | ✅ 2 080 Glyph-Outlines in 24 ms — Echtzeit möglich |
| Dateigröße (dichte A4-Seite) | ~800 KB naiv+deflate; mit Glyph-Wiederverwendung (XObject/`<use>`) « 100 KB |

Getestete Risiken, die sich als unkritisch erwiesen:

- **Kein PDF-Quadratik-Operator:** Quadratische Bézier → kubisch konvertiert
  (exakt, verlustfrei).
- **Kompression ohne Bibliothek:** Browser-natives
  `CompressionStream('deflate')` liefert zlib-Streams, die PDF `FlateDecode`
  direkt akzeptiert (mit Fallback auf unkomprimiert).
- **Composite-Glyphen** (z. B. Umlaute als Basis+Akzent): Parser unterstützt
  sie; die aktuellen Calligraphr-Fonts nutzen ohnehin nur simple Glyphen.

Einzige echte Einschränkung: **CFF-basierte `.otf`-Uploads** haben keine
`glyf`-Tabelle → für solche Fonts bleibt der bisherige Bild-PDF-Export als
Fallback (Calligraphr liefert `.ttf`, der Hauptanwendungsfall ist abgedeckt).

## 3. Implementierungsplan

Alles bleibt **eine einzige `index.html` ohne externe Abhängigkeiten**; die
bestehende Canvas-Vorschau und das Layout (Seeded-RNG-Jitter) bleiben
unverändert — Export und Vorschau bleiben dadurch deckungsgleich.

1. **Outline-Engine** (~150 Zeilen): PoC-Parser einbauen; Outlines werden beim
   Registrieren eines Fonts einmal geparst und pro Glyphe gecacht
   (builtin `HW`/`HWMath` + hochgeladene `.ttf`).
2. **Vektor-Seitenmodell:** `renderPage()` in zwei Schritte teilen —
   (a) Display-Liste der Seite erzeugen (Linien, Glyph-Instanzen mit
   Transformationsmatrix, Stroke-Pfade, Überschriften), (b) Backends:
   Canvas (Vorschau, wie bisher), PDF, SVG. Gleicher Seed ⇒ identisches Bild.
3. **Vektor-PDF-Export:** Bestehenden PDF-Builder erweitern: Inhaltsströme mit
   Pfad-Operatoren; jede *einzigartige* Glyphe als Form XObject, Instanzen per
   `cm`-Matrix (Größe+Rotation-Jitter); Überschriften über die eingebaute
   Helvetica (`WinAnsiEncoding` für Umlaute); Linien optional; Deflate via
   `CompressionStream`, sonst unkomprimiert. Bild-PDF bleibt Fallback für
   CFF-Fonts.
4. **SVG-Export (neuer Button):** eine SVG-Datei pro Seite, Glyphen als
   `<defs>`+`<use transform>`, Drawn-Strokes als `stroke-linecap="round"`-Pfade
   — geeignet als Ink-Quelle (z. B. GoodNotes-Workflows).
5. **UI:** „PDF“ exportiert jetzt Vektor (Tooltip/Hinweis), neuer Button „SVG“,
   „PNG“ unverändert.
6. **Verifikation:** Site headless in Chromium fahren (Playwright): Text setzen,
   Exporte auslösen, Downloads rastern und mit der Canvas-Vorschau vergleichen;
   PDF-Validität mit PyMuPDF prüfen.

**Aufwand:** ein fokussierter Umbau von `index.html` (~+400 Zeilen, keine neuen
Dateien). **Risiko:** gering — alle kritischen Bausteine sind im PoC belegt.
