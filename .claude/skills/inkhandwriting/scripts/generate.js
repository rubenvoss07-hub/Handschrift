#!/usr/bin/env node
"use strict";
/*
 * inkhandwriting — headless renderer
 *
 * Drives the project's own engine (index.html) inside a headless Chromium via
 * the Chrome DevTools Protocol. Uses ONLY Node 22 built-ins (child_process,
 * global fetch, global WebSocket, fs) — no npm install required.
 *
 * The web app exposes everything we need as page globals (classic script):
 *   state           -> { text, selected, settings:{ink,fontSize,...} }
 *   currentSeed      (let)        -> seed for the deterministic RNG
 *   render()         (function)   -> repopulates `pageCanvases`
 *   pageCanvases     (let array)  -> one <canvas> per A4 page
 *   buildPDF(canvs)  (function)   -> Blob (pure-JS, image-based PDF)
 *
 * We set state + seed, call render(), then read the canvases out as PNG data
 * URLs and the PDF as base64. Pixel-identical to the website.
 *
 * Usage:
 *   node generate.js --text-file in.txt --out ./out [options]
 *   echo "Hallo" | node generate.js --out ./out
 *
 * Options (all optional; defaults mirror the web app):
 *   --text <str>          inline text (alternatively --text-file or stdin)
 *   --text-file <path>    read text from a file (preferred for multi-line)
 *   --out <dir>           output directory (default ./inkhandwriting-output)
 *   --name <base>         output base name (default "handwriting")
 *   --format png|pdf|both default "both"
 *   --ink <#hex>          ink color (default #e67300)
 *   --size <pt>           font size 16..40 (default 26)
 *   --size-var <%>        size jitter (default 4)
 *   --rot-var <deg>       rotation jitter (default 2.5)
 *   --char-spacing <m>    letter spacing 0.55..1.05 (default 0.75)
 *   --word-space <pt>     word spacing (default 8)
 *   --lines on|off        ruled background lines (default on)
 *   --seed <int>          RNG seed for reproducible output (default random*)
 *   --index-html <path>   override path to the engine (index.html)
 *   --chromium <path>     override Chromium executable
 *   --timeout <ms>        overall timeout (default 30000)
 *
 *  *random: a default seed is derived from the text so repeated runs on the
 *   same text are stable; pass --seed to control it explicitly.
 */

const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");

/* ----------------------------- arg parsing ----------------------------- */
function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) { o[key] = true; }
      else { o[key] = next; i++; }
    }
  }
  return o;
}
const args = parseArgs(process.argv.slice(2));

function fail(msg, code = 1) {
  console.error("inkhandwriting: " + msg);
  process.exit(code);
}

/* ------------------------------- inputs -------------------------------- */
function readStdin() {
  try {
    if (process.stdin.isTTY) return "";
    return fs.readFileSync(0, "utf8");
  } catch (e) { return ""; }
}

let text;
if (typeof args["text-file"] === "string") {
  try { text = fs.readFileSync(args["text-file"], "utf8"); }
  catch (e) { fail("cannot read --text-file: " + e.message); }
} else if (typeof args.text === "string") {
  text = args.text;
} else {
  text = readStdin();
}
if (!text || !text.trim()) {
  fail('no text provided. Use --text "…", --text-file <path>, or pipe via stdin.');
}

// Deterministic default seed from the text (stable across runs).
function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

const settings = {
  ink: typeof args.ink === "string" ? args.ink : "#e67300",
  fontSize: args.size != null ? +args.size : 26,
  sizeVar: args["size-var"] != null ? +args["size-var"] : 4,
  rotVar: args["rot-var"] != null ? +args["rot-var"] : 2.5,
  charSpacing: args["char-spacing"] != null ? +args["char-spacing"] : 0.75,
  wordSpace: args["word-space"] != null ? +args["word-space"] : 8,
  showLines: args.lines === undefined ? true : String(args.lines).toLowerCase() !== "off",
};
const seed = args.seed != null ? (+args.seed | 0) : hashSeed(text);
const format = (typeof args.format === "string" ? args.format : "both").toLowerCase();
if (!["png", "pdf", "both"].includes(format)) fail('--format must be png, pdf, or both');

const outDir = typeof args.out === "string" ? args.out : "./inkhandwriting-output";
const baseName = typeof args.name === "string" ? args.name : "handwriting";
const timeout = args.timeout != null ? +args.timeout : 30000;

/* --------------------------- locate engine ----------------------------- */
function resolveIndexHtml() {
  if (typeof args["index-html"] === "string") return path.resolve(args["index-html"]);
  const candidates = [];
  if (process.env.CLAUDE_PROJECT_DIR) candidates.push(path.join(process.env.CLAUDE_PROJECT_DIR, "index.html"));
  // scripts/ -> inkhandwriting/ -> skills/ -> .claude/ -> project root
  candidates.push(path.resolve(__dirname, "../../../../index.html"));
  candidates.push(path.resolve(process.cwd(), "index.html"));
  for (const c of candidates) { if (fs.existsSync(c)) return c; }
  fail("could not locate index.html (the engine). Pass --index-html <path>.");
}
const indexHtml = resolveIndexHtml();
const fileUrl = "file://" + indexHtml;

/* -------------------------- locate Chromium ---------------------------- */
function resolveChromium() {
  if (typeof args.chromium === "string") return args.chromium;
  const cands = [];
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH || "/opt/pw-browsers";
  cands.push(path.join(root, "chromium"));
  try {
    for (const d of fs.readdirSync(root)) {
      if (d.startsWith("chromium")) {
        cands.push(path.join(root, d, "chrome-linux", "chrome"));
        cands.push(path.join(root, d, "chrome-linux", "headless_shell"));
      }
    }
  } catch (e) {}
  cands.push("/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome");
  for (let c of cands) {
    try {
      const st = fs.lstatSync(c);
      if (st.isSymbolicLink()) c = fs.realpathSync(c);
      if (fs.existsSync(c)) return c;
    } catch (e) {}
  }
  fail("could not locate a Chromium executable. Pass --chromium <path>.");
}
const chromiumPath = resolveChromium();

/* ----------------------------- CDP client ------------------------------ */
function launchChromium() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "inkhw-"));
  const child = spawn(chromiumPath, [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--disable-setuid-sandbox",
    "--disable-dev-shm-usage",
    "--hide-scrollbars",
    "--remote-debugging-port=0",
    "--user-data-dir=" + userDataDir,
    "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });

  const wsUrl = new Promise((resolve, reject) => {
    let buf = "";
    const onData = (d) => {
      buf += d.toString();
      const m = buf.match(/ws:\/\/[^\s]+\/devtools\/browser\/[0-9a-f-]+/);
      if (m) { child.stderr.off("data", onData); resolve(m[0]); }
    };
    child.stderr.on("data", onData);
    child.on("exit", (code) => reject(new Error("Chromium exited early (code " + code + ")")));
    setTimeout(() => reject(new Error("timed out waiting for Chromium DevTools endpoint")), 10000);
  });

  return { child, userDataDir, wsUrl };
}

function cdpConnect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener("open", () => resolve());
    ws.addEventListener("error", (e) => reject(new Error("WebSocket error")));
  });
  ws.addEventListener("message", (ev) => {
    let msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.method + ": " + msg.error.message));
      else resolve(msg.result);
    }
  });
  function send(method, params, sessionId) {
    const id = nextId++;
    const payload = { id, method, params: params || {} };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify(payload));
    });
  }
  return { ws, ready, send };
}

/* The script evaluated inside the page to produce outputs. */
function pageScript(stateText, stateSettings, seedVal, fmt) {
  return `(async () => {
    // Wait until the app has booted (fonts loaded + first render done).
    const deadline = Date.now() + 15000;
    while (typeof render !== 'function' || typeof pageCanvases === 'undefined' || !pageCanvases.length) {
      if (Date.now() > deadline) throw new Error('engine did not initialise');
      await new Promise(r => setTimeout(r, 50));
    }
    try { await document.fonts.ready; } catch (e) {}

    state.text = ${JSON.stringify(stateText)};
    state.selected = 'builtin';
    Object.assign(state.settings, ${JSON.stringify(stateSettings)});
    currentSeed = ${seedVal | 0};
    render();

    const out = { pages: pageCanvases.length, png: [], pdf: null };
    if (${fmt === "png" || fmt === "both"}) {
      out.png = pageCanvases.map(c => c.toDataURL('image/png'));
    }
    if (${fmt === "pdf" || fmt === "both"}) {
      const blob = buildPDF(pageCanvases);
      const buf = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
      out.pdf = btoa(bin);
    }
    return JSON.stringify(out);
  })()`;
}

/* ------------------------------- driver -------------------------------- */
async function main() {
  const { child, userDataDir, wsUrl } = launchChromium();
  let cdp;
  const cleanup = () => {
    try { if (cdp && cdp.ws) cdp.ws.close(); } catch (e) {}
    try { child.kill("SIGKILL"); } catch (e) {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) {}
  };
  const guard = setTimeout(() => { cleanup(); fail("overall timeout exceeded"); }, timeout);

  try {
    const url = await wsUrl;
    cdp = cdpConnect(url);
    await cdp.ready;

    // Create a page target and attach (flatten => sessionId-routed messages).
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });

    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Runtime.enable", {}, sessionId);
    await cdp.send("Page.navigate", { url: fileUrl }, sessionId);

    // Give navigation a moment; the in-page poll loop handles boot timing.
    const evalRes = await cdp.send("Runtime.evaluate", {
      expression: pageScript(text, settings, seed, format),
      awaitPromise: true,
      returnByValue: true,
    }, sessionId);

    if (evalRes.exceptionDetails) {
      const ex = evalRes.exceptionDetails;
      throw new Error("page error: " + (ex.exception && ex.exception.description || ex.text));
    }
    const result = JSON.parse(evalRes.result.value);

    fs.mkdirSync(outDir, { recursive: true });
    const written = [];

    if (result.png && result.png.length) {
      result.png.forEach((dataUrl, i) => {
        const b64 = dataUrl.split(",")[1];
        const name = result.png.length > 1
          ? `${baseName}-page${i + 1}.png`
          : `${baseName}.png`;
        const p = path.join(outDir, name);
        fs.writeFileSync(p, Buffer.from(b64, "base64"));
        written.push(p);
      });
    }
    if (result.pdf) {
      const p = path.join(outDir, `${baseName}.pdf`);
      fs.writeFileSync(p, Buffer.from(result.pdf, "base64"));
      written.push(p);
    }

    clearTimeout(guard);
    cleanup();

    console.log(JSON.stringify({
      ok: true,
      pages: result.pages,
      seed,
      engine: indexHtml,
      files: written.map(p => path.resolve(p)),
    }, null, 2));
  } catch (err) {
    clearTimeout(guard);
    cleanup();
    fail(err.message);
  }
}

main();
