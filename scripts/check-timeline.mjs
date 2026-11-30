/**
 * `npm run check:timeline` — headless proof that the ?perf=1 event timeline
 * actually records what the flicker investigation needs, and that it is
 * genuinely absent when the harness is off.
 *
 * Runs the PRODUCTION build (`npm run build` first) through `vite preview`
 * and system Chrome via puppeteer-core, exactly like `npm run posters`.
 *
 * Three things are asserted, in this order:
 *
 *   1. COVERAGE — with ?perf=1, every event family the investigation depends
 *      on is present, named label by label. A silent gap here is the failure
 *      mode that matters: a logger that looks fine and records nothing.
 *   2. DROPOUT — both detectors fire. The "not-opaque" one is driven for
 *      REAL (the canvas is forced to opacity 0.5 and the 4Hz DOM sampler has
 *      to notice), then recovery is confirmed; the marker is then injected
 *      through the audit hook to check it carries the preceding 10 events.
 *   3. ABSENCE — without ?perf=1 the overlay chunk is never REQUESTED, the
 *      audit hooks do not exist, and the HUD leaves no element behind. That
 *      is what "zero cost when off" has to mean in a built artifact.
 *
 * Exits non-zero on the first failed assertion, so it is CI-shaped.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

import puppeteer from "puppeteer-core";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const PORT = 4324; // not dev (4321), preview (4322) or posters (4323)
const BASE = `http://localhost:${PORT}`;
const OUT_DIR = join(ROOT, "build", "timeline");

const problems = [];
function ok(msg) {
  console.log(`  ok    ${msg}`);
}
function fail(msg) {
  problems.push(msg);
  console.log(`  FAIL  ${msg}`);
}
function check(condition, msg, detail = "") {
  if (condition) ok(msg);
  else fail(`${msg}${detail === "" ? "" : ` — ${detail}`}`);
}

function findChrome() {
  const envPath = process.env.CHROME_PATH;
  if (envPath !== undefined && envPath !== "" && existsSync(envPath)) return envPath;
  const candidates =
    process.platform === "win32"
      ? [
          "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
          `${process.env.LOCALAPPDATA ?? ""}\\Google\\Chrome\\Application\\chrome.exe`,
          "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
        ]
      : process.platform === "darwin"
        ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
        : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  const hit = candidates.find((c) => c !== "" && existsSync(c));
  if (hit === undefined) {
    throw new Error("No Chrome/Edge found. Set CHROME_PATH to your browser executable.");
  }
  return hit;
}

function startPreview() {
  if (!existsSync(join(ROOT, "dist", "index.html"))) {
    throw new Error("dist/ missing — run `npm run build` before `npm run check:timeline`.");
  }
  const viteBin = join(ROOT, "node_modules", "vite", "bin", "vite.js");
  const child = spawn(process.execPath, [viteBin, "preview", "--port", String(PORT), "--strictPort"], {
    cwd: ROOT,
    stdio: "pipe",
  });
  child.stderr.on("data", (d) => process.stderr.write(String(d)));
  return child;
}

async function waitForServer(timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(BASE + "/");
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("vite preview did not come up on " + BASE);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const preview = startPreview();
let browser;
try {
  await waitForServer();
  browser = await puppeteer.launch({
    executablePath: findChrome(),
    headless: true,
    args: [
      "--headless=new",
      // Headless Chrome has no GPU: SwiftShader is what makes WebGL (and so
      // the render loop this measures) exist at all here.
      "--enable-unsafe-swiftshader",
      "--use-gl=angle",
      "--hide-scrollbars",
    ],
  });

  /* ════ 1 + 2. With the harness ON ═══════════════════════════════════════ */
  console.log(`\n[1] coverage  (?perf=1)`);
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  const consoleErrors = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });

  // Query BEFORE the hash — the app is a hash router (see src/perf/probe.ts).
  await page.goto(`${BASE}/?perf=1#/`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction("window.__timeline !== undefined", { timeout: 30000 });
  // Let the canvas mount, the GLB land and a few 250ms samples happen.
  await wait(4000);
  // Visit a second route so route/product transitions are on the timeline.
  await page.evaluate("location.hash = '#/products'");
  await wait(2500);
  await page.evaluate("location.hash = '#/support'");
  await wait(1200);
  await page.evaluate("location.hash = '#/'");
  await wait(1500);


  /* R3F sizes the canvas BEFORE Canvas.onCreated runs, so the wrapper cannot
     see the first setSize - it is there to catch the ones that happen later,
     mid-session, which are the expensive ones. Force one. */
  await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 2 });
  await wait(1200);
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await wait(1200);

  const log = await page.evaluate("window.__timeline.log_text()");
  const stats = await page.evaluate("window.__timeline.stats()");

  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(join(OUT_DIR, "timeline-perf-on.txt"), log);

  check(stats.events > 20, `timeline recorded events`, `only ${String(stats.events)}`);

  /* Two FALSE-POSITIVE regressions this check found and now guards, stated as
     patterns rather than as a dropout count - a genuine stall (a GLB decode
     under SwiftShader really does freeze the stage for ~400ms) must still be
     free to report itself, so counting dropouts would be flaky by design. */
  check(
    !/no-frames\s+render\.frame stuck at 0 /.test(log),
    `no dropout is reported before the first frame is rendered`,
  );
  const logLines = log.split("\n");
  const rearmPhantoms = logLines.filter((line, i) => {
    if (!/loop\s+frameloop\s+always/.test(line)) return false;
    // A phantom shows up as the very next dropout line, within a tick or two.
    const next = logLines.slice(i + 1, i + 4).join(" ");
    return /dropout\s+no-frames/.test(next);
  });
  check(
    rearmPhantoms.length === 0,
    `returning from a parked route does not report a phantom dropout`,
    `${String(rearmPhantoms.length)} occurrence(s)`,
  );
  check(stats.dropped === 0, `ring did not overflow in a short run`, `${String(stats.dropped)} overwritten`);

  // Label by label — this is the coverage table, asserted rather than claimed.
  const REQUIRED = [
    ["canvas", "renderer:created"],
    ["canvas", "setSize"],
    ["canvas", "cssResize"],
    ["canvas", "css"],
    ["canvas", "Stage:mount"],
    ["gl", "setClearColor"],
    ["gl", "compositing"],
    ["loop", "frameloop"],
    ["scene", "shape"],
    ["route", "enter"],
    ["route", "leave"],
    ["video", "state"],
  ];
  for (const [cat, label] of REQUIRED) {
    check(
      new RegExp(`\\s${cat}\\s+${label.replace(/[:.]/g, "\\$&")}`).test(log),
      `logs ${cat}/${label}`,
    );
  }
  check(/ctxAlpha=(true|false)/.test(log), `compositing line carries the context alpha`);
  check(/clearAlpha=\d\.\d{3}/.test(log), `compositing line carries the clear alpha`);
  check(/dpr=\d/.test(log), `canvas lines carry the device pixel ratio`);
  check(/plate=(none|css|poster|video)/.test(log), `video line carries the plate state`);
  check(/rendered|render\.frame|frameloop/.test(log), `loop state is represented`);
  check(
    /canvas\s+setSize\s+\d+x\d+/.test(log),
    `setSize is captured WITH its new dimensions (R3F's own call, not ours)`,
  );

  /* ════ 2. Dropout detection ════════════════════════════════════════════ */
  console.log(`\n[2] dropout marker`);

  // REAL detection: force the canvas translucent and let the 4Hz DOM sampler
  // find it. Nothing is injected here — this exercises sampleDom end to end.
  await page.evaluate(
    "document.querySelector('.stage:not(.stage-flat) canvas').style.opacity = '0.5'",
  );
  await wait(900);
  const afterOpacity = await page.evaluate("window.__timeline.stats()");
  check(afterOpacity.dropouts >= 1, `a translucent canvas is detected as a dropout`);
  check(
    typeof afterOpacity.lastDropout === "string" && afterOpacity.lastDropout.includes("not-opaque"),
    `the marker names the not-opaque cause`,
    String(afterOpacity.lastDropout).slice(0, 120),
  );
  check(
    String(afterOpacity.lastDropout).includes("canvasOpacity=0.50"),
    `the marker records the measured opacity`,
  );

  await page.evaluate(
    "document.querySelector('.stage:not(.stage-flat) canvas').style.opacity = ''",
  );
  await wait(900);
  const recovered = await page.evaluate("window.__timeline.log_text()");
  check(/dropout\s+recovered/.test(recovered), `recovery is logged when the canvas is opaque again`);

  // INJECTED: confirms the marker captures the PRECEDING 10 events.
  const before = await page.evaluate("window.__timeline.stats()");
  await page.evaluate("window.__timeline.inject('synthetic', 'injected by check-timeline')");
  const injected = await page.evaluate("window.__timeline.stats()");
  check(
    injected.dropouts === before.dropouts + 1,
    `an injected dropout increments the counter`,
    `${String(before.dropouts)} -> ${String(injected.dropouts)}`,
  );
  const contextLines = String(injected.lastDropout).split("\n").length - 1;
  check(
    contextLines === 10,
    `the injected marker carries exactly 10 preceding events`,
    `carried ${String(contextLines)}`,
  );
  await writeFile(join(OUT_DIR, "dropout-context.txt"), String(injected.lastDropout));

  // The HUD has to exist and start COLLAPSED at 390px.
  const hud = await page.evaluate(
    "JSON.stringify({ hud: !!document.querySelector('.perf-hud'), hidden: document.querySelector('.perf-hud')?.hidden, chip: !!document.querySelector('.perf-chip'), chipW: document.querySelector('.perf-chip')?.getBoundingClientRect().width })",
  );
  const h = JSON.parse(hud);
  check(h.hud === true, `the HUD mounts`);
  check(h.hidden === true, `the HUD starts COLLAPSED at 390px`);
  check(h.chip === true && h.chipW > 0 && h.chipW < 40, `the collapse chip is present and narrow`, `width ${String(h.chipW)}`);
  await page.evaluate("document.querySelector('.perf-chip').click()");
  await wait(400);
  const expanded = await page.evaluate(
    "JSON.stringify({ hidden: document.querySelector('.perf-hud').hidden, w: document.querySelector('.perf-hud').getBoundingClientRect().width, overflowsX: document.querySelector('.perf-hud').getBoundingClientRect().right > window.innerWidth })",
  );
  const x = JSON.parse(expanded);
  check(x.hidden === false, `the chip expands the HUD`);
  check(x.overflowsX === false, `the expanded HUD fits inside 390px`, `width ${String(x.w)}`);
  await page.screenshot({ path: join(OUT_DIR, "hud-390.png") });

  check(consoleErrors.length === 0, `no console errors with the harness on`, consoleErrors.join(" | ").slice(0, 200));

  /* ════ 3. With the harness OFF ═════════════════════════════════════════ */
  console.log(`\n[3] absence  (no ?perf)`);
  const clean = await browser.newPage();
  await clean.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  const requested = [];
  clean.on("request", (r) => requested.push(r.url()));
  const cleanErrors = [];
  clean.on("console", (m) => {
    if (m.type() === "error") cleanErrors.push(m.text());
  });

  await clean.goto(`${BASE}/#/`, { waitUntil: "domcontentloaded" });
  await wait(4000);
  await clean.evaluate("location.hash = '#/products'");
  await wait(2500);

  const absent = await clean.evaluate(
    "JSON.stringify({ timeline: typeof window.__timeline, measure: typeof window.__measure, hud: document.querySelectorAll('.perf-hud').length, chip: document.querySelectorAll('.perf-chip').length, fallback: document.querySelectorAll('.perf-fallback').length })",
  );
  const a = JSON.parse(absent);
  check(a.timeline === "undefined", `window.__timeline does not exist`);
  check(a.measure === "undefined", `window.__measure does not exist`);
  check(a.hud === 0 && a.chip === 0 && a.fallback === 0, `no harness element is in the DOM`);

  const overlayFetched = requested.filter((u) => /overlay|GlProbe|measure/i.test(u));
  check(
    overlayFetched.length === 0,
    `the overlay chunk is never requested`,
    overlayFetched.join(", "),
  );

  /* Listener census via CDP (getEventListeners is a DevTools-only helper, so
     it is reached through the protocol rather than page.evaluate).

     Counting TYPES is not enough: the app registers its own `keydown` in
     ProductsPage and ShowroomPage, so the harness's panel-toggle keydown is
     indistinguishable by name. The honest test is the DELTA between the two
     pages - the harness must account for every listener it adds, and for
     none when it is off. */
  async function census(target) {
    const cdp = await target.createCDPSession();
    const out = {};
    for (const expression of ["window", "document"]) {
      const { result } = await cdp.send("Runtime.evaluate", { expression });
      const { listeners: ls } = await cdp.send("DOMDebugger.getEventListeners", {
        objectId: result.objectId,
      });
      const counts = {};
      for (const l of ls) counts[l.type] = (counts[l.type] ?? 0) + 1;
      out[expression] = counts;
    }
    await cdp.detach();
    return out;
  }
  /* Both pages must be on the SAME route before counting: the home route
     attaches a scroll listener and ProductsPage attaches a keydown, so
     comparing a home page against a products page reports a route
     difference as if it were a harness difference (it first showed up here
     as a phantom +1 scroll). */
  await clean.evaluate("location.hash = '#/'");
  await wait(1500);
  const offCensus = await census(clean);
  const onCensus = await census(page);
  await writeFile(
    join(OUT_DIR, "listeners.json"),
    JSON.stringify({ perfOff: offCensus, perfOn: onCensus }, null, 2),
  );

  const types = [...new Set([...Object.keys(onCensus.window), ...Object.keys(offCensus.window)])];
  const delta = types
    .map((t) => [t, (onCensus.window[t] ?? 0) - (offCensus.window[t] ?? 0)])
    .filter(([, d]) => d !== 0);
  // mountUi adds exactly one listener to window: the "p" panel toggle.
  check(
    JSON.stringify(delta) === JSON.stringify([["keydown", 1]]),
    `the harness accounts for every window listener it adds (expected +1 keydown)`,
    `delta ${JSON.stringify(delta)}`,
  );
  ok(`window listeners OFF: ${JSON.stringify(offCensus.window)}`);
  ok(`window listeners ON : ${JSON.stringify(onCensus.window)}`);
  ok(`document listeners OFF: ${JSON.stringify(offCensus.document)}`);

  check(cleanErrors.length === 0, `no console errors with the harness off`, cleanErrors.join(" | ").slice(0, 200));

  /* PIXEL STABILITY with the harness off.

     The stage is clock-driven (idle breathing, sway, the camera's damped
     glide), so two captures taken at different wall-clock offsets differ by
     design - an early version of this check failed on exactly that, which is
     a property of the scene, not a regression. Reduced motion is emulated so
     the composition is static, and it is emulated on a FRESH page because
     the scenes read motionState when they mount. Byte-identity then means
     the normal render path is deterministic, i.e. nothing the harness added
     leaks into it. */
  const frozen = await browser.newPage();
  await frozen.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await frozen.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);

  async function freezeShot(name) {
    await frozen.goto(`${BASE}/#/products`, { waitUntil: "domcontentloaded" });
    await wait(5000);
    return frozen.screenshot({ path: join(OUT_DIR, name) });
  }
  const shotA = await freezeShot("perf-off-a.png");
  const shotB = await freezeShot("perf-off-b.png");
  check(
    Buffer.compare(Buffer.from(shotA), Buffer.from(shotB)) === 0,
    `the normal page renders byte-identically across a reload (reduced motion)`,
    `${String(shotA.length)} vs ${String(shotB.length)} bytes`,
  );

} finally {
  await browser?.close();
  preview.kill();
}

console.log(`\n=== Summary ===`);
console.log(`  artifacts in build/timeline/`);
if (problems.length === 0) {
  console.log(`  PASS — the timeline records what it claims and vanishes when off`);
  process.exit(0);
}
console.log(`  ${String(problems.length)} problem${problems.length === 1 ? "" : "s"}:`);
problems.forEach((p, i) => {
  console.log(`   ${String(i + 1)}. ${p}`);
});
process.exit(1);
