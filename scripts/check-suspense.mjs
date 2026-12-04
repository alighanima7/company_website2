/**
 * `npm run check:suspense` — scripted reproduction for the phantom re-suspend
 * and the showroom scrollbar flip.
 *
 * Runs the PRODUCTION build under ?perf=1 through headless Chrome and drives
 * the showroom the way a person does: dwell on one product, switch products,
 * toggle explode, toggle the theme, and round-trip to a detail view. Then it
 * reads the annotated timeline back and reports, as counters:
 *
 *   · real suspends, from SuspenseProbe inside each boundary's own fallback
 *     (not inferred from a mesh count);
 *   · re-suspends of a product that had ALREADY resolved — the bug;
 *   · visibility events split from unmount events, with the hiding ancestor;
 *   · every loader-cache clear, and whether it hit the displayed model;
 *   · warm/evict decisions with the selection each run was created under;
 *   · canvas CSS width flips (drawing-buffer reallocations).
 *
 * This is DIAGNOSTIC first: it prints what happened and writes the full log to
 * build/timeline/. The assertions at the end are the acceptance criteria, and
 * they are expected to FAIL until the root causes are fixed — a failing run
 * here is the evidence, not a broken script.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import puppeteer from "puppeteer-core";
import sharp from "sharp";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const PORT = 4325;
const BASE = `http://localhost:${PORT}`;
const OUT_DIR = join(ROOT, "build", "timeline");

/** Detail pages that carry an explode RUNWAY. ProductsPage gates it on
 *  `trackOn = isFmc && !reduced && !glFailed`, so only the FMC family has one;
 *  tracker and galileosky10 render a static detail page. Scrolling the runway
 *  is what drives `explode` through 0.5, which flips FmcModel's `chipsLive`
 *  state — the scroll-driven re-render at the heart of the reported loop. */
const RUNWAY_DETAILS = ["fmc920", "galileosky10", "fmc130", "galileosky"];
/** Detail pages without a runway — scrolled anyway, as a control (the V1
 *  process documents mount no scene at all). */
const STATIC_DETAILS = ["tracker", "city"];

/** Products the showroom lists, in order — must match content.ts VISIBLE. */
const SWITCH_TARGETS = [
  "tracker",
  "city",
  "fmc130",
  "fmc920",
  "galileosky",
  "galileosky10",
];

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
  if (hit === undefined) throw new Error("No Chrome/Edge found. Set CHROME_PATH.");
  return hit;
}

function startPreview() {
  if (!existsSync(join(ROOT, "dist", "index.html"))) {
    throw new Error("dist/ missing — run `npm run build` first.");
  }
  const viteBin = join(ROOT, "node_modules", "vite", "bin", "vite.js");
  const child = spawn(
    process.execPath,
    [viteBin, "preview", "--port", String(PORT), "--strictPort"],
    { cwd: ROOT, stdio: "pipe" },
  );
  child.stderr.on("data", (d) => process.stderr.write(String(d)));
  return child;
}

async function waitForServer(timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if ((await fetch(BASE + "/")).ok) return;
    } catch {
      /* not up */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("vite preview did not start");
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const problems = [];
const ok = (m) => console.log(`  ok    ${m}`);
const fail = (m) => {
  problems.push(m);
  console.log(`  FAIL  ${m}`);
};
const check = (c, m, d = "") => (c ? ok(m) : fail(`${m}${d === "" ? "" : ` — ${d}`}`));

const preview = startPreview();
let browser;
try {
  await waitForServer();
  browser = await puppeteer.launch({
    executablePath: findChrome(),
    headless: true,
    // NO --hide-scrollbars: the bug under test IS a scrollbar appearing and
    // disappearing. Suppressing them would make it unreproducible by
    // construction (check-timeline keeps the flag, because its pixel
    // comparison needs the determinism).
    args: ["--headless=new", "--enable-unsafe-swiftshader", "--use-gl=angle"],
  });

  const page = await browser.newPage();
  // 1440x900 with scrollbars NOT hidden, so a page scrollbar really does
  // change the viewport width the way it does on the laptop.
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });

  const glbRequests = [];
  page.on("request", (r) => {
    if (/\/models\/.*\.glb/.test(r.url())) glbRequests.push(r.url().split("/").pop());
  });
  const consoleErrors = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });

  console.log(`\n[1] scripted session`);
  await page.goto(`${BASE}/?perf=1#/products?p=fmc130`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction("window.__timeline !== undefined", { timeout: 30000 });
  await wait(6000); // first load settles, poster -> model

  // ── A. Dwell: 30s on ONE already-loaded product, nothing touched ───────
  console.log(`      A. dwell 30s on fmc130 (already loaded, no input)`);
  const beforeDwell = await page.evaluate("window.__timeline.count('suspense:enter')");
  await wait(30000);
  const afterDwell = await page.evaluate("window.__timeline.count('suspense:enter')");
  console.log(`         suspense:enter during dwell: ${String(afterDwell - beforeDwell)}`);

  // ── B. 20 explode toggles on the same product ──────────────────────────
  console.log(`      B. 20 explode toggles`);
  for (let i = 0; i < 20; i += 1) {
    await page.evaluate("document.querySelector('.sr-explode')?.click()");
    await wait(450);
  }

  // ── C. 20 product switches ─────────────────────────────────────────────
  console.log(`      C. 20 product switches`);
  for (let i = 0; i < 20; i += 1) {
    const id = SWITCH_TARGETS[i % SWITCH_TARGETS.length];
    await page.evaluate(`document.querySelector('#sr-tab-${id}')?.click()`);
    await wait(1400);
  }

  // ── D. theme toggles + a detail round-trip ─────────────────────────────
  console.log(`      D. theme toggles and a detail round-trip`);
  await page.evaluate("document.querySelector('.theme-toggle')?.click()");
  await wait(1200);
  await page.evaluate("document.querySelector('.theme-toggle')?.click()");
  await wait(1200);
  await page.evaluate("location.hash = '#/products/fmc130'");
  await wait(3000);
  await page.evaluate("location.hash = '#/products?p=fmc130'");
  await wait(3000);

  // ── E. showroom enter/leave x5 — the exact path fix B addresses ───────
  console.log(`      E. 5 showroom enter/leave cycles (scrollbar check)`);
  const flipsBeforeE = (await page.evaluate("window.__timeline.stats()")).scrollbarFlips;
  for (let i = 0; i < 5; i += 1) {
    await page.evaluate("location.hash = '#/support'");
    await wait(900);
    await page.evaluate("location.hash = '#/products?p=fmc130'");
    await wait(1600);
  }
  const flipsAfterE = (await page.evaluate("window.__timeline.stats()")).scrollbarFlips;
  console.log(`         width flips across 5 showroom round-trips: ${String(flipsAfterE - flipsBeforeE)}`);

  // ── F. Slow runway scroll on every detail page ────────────────────────
  // THE reported reproduction: scrolling the runway drives `explode` past the
  // chips threshold, re-rendering FmcModel. If the loader cache entry has
  // been cleared, that re-render re-suspends.
  console.log(`      F. slow runway scroll on each detail page`);
  const perProduct = {};
  for (const id of [...RUNWAY_DETAILS, ...STATIC_DETAILS]) {
    await page.evaluate(`location.hash = '#/products/${id}'`);
    await wait(3500); // first load + poster -> model
    const before = {
      enters: await page.evaluate("window.__timeline.count('suspense:enter')"),
      displayed: await page.evaluate("window.__timeline.count('MATCHES-DISPLAYED')"),
      hidden: await page.evaluate("window.__timeline.count('visible:hidden')"),
      armed: await page.evaluate("window.__timeline.count('teardown:armed')"),
    };
    // Slow, stepwise, all the way down and back — every chips/explode state.
    const maxY = await page.evaluate(
      "Math.max(0, (document.scrollingElement?.scrollHeight ?? 0) - window.innerHeight)",
    );
    const STEPS = 16;
    for (let i = 1; i <= STEPS; i += 1) {
      await page.evaluate(`window.scrollTo(0, ${String(Math.round((maxY * i) / STEPS))})`);
      await wait(260);
    }
    for (let i = STEPS - 1; i >= 0; i -= 1) {
      await page.evaluate(`window.scrollTo(0, ${String(Math.round((maxY * i) / STEPS))})`);
      await wait(260);
    }
    await wait(600);
    perProduct[id] = {
      enters: (await page.evaluate("window.__timeline.count('suspense:enter')")) - before.enters,
      displayed:
        (await page.evaluate("window.__timeline.count('MATCHES-DISPLAYED')")) - before.displayed,
      hidden: (await page.evaluate("window.__timeline.count('visible:hidden')")) - before.hidden,
      armed: (await page.evaluate("window.__timeline.count('teardown:armed')")) - before.armed,
      runway: RUNWAY_DETAILS.includes(id),
      scrollable: maxY,
    };
    const r = perProduct[id];
    console.log(
      `         ${id.padEnd(14)} runway=${String(r.runway).padEnd(5)} scrollable=${String(r.scrollable).padStart(5)}px  ` +
        `suspends=${String(r.enters)} displayedClears=${String(r.displayed)} hidden=${String(r.hidden)} rearmed=${String(r.armed)}`,
    );
  }

  // ── G. 10 showroom <-> detail <-> support round trips ──────────────────
  console.log(`      G. 10 showroom <-> detail <-> support round trips`);
  for (let i = 0; i < 10; i += 1) {
    await page.evaluate("location.hash = '#/products?p=fmc130'");
    await wait(1500);
    await page.evaluate("location.hash = '#/products/fmc130'");
    await wait(1500);
    await page.evaluate("location.hash = '#/support'");
    await wait(900);
  }
  await page.evaluate("location.hash = '#/products?p=fmc130'");
  await wait(2000);

  // ── H. Logo cache across Home <-> Products round trips x10 ────────────
  // The logo is evicted at ROUTE level (Stage, on leaving the 3D routes), so
  // a home <-> products round trip must never refetch it.
  console.log(`      H. 10 home <-> products round trips (logo cache)`);
  // Warm the logo first: an earlier phase visited support/requests, which
  // evicts it at route level, so the first home visit legitimately reloads.
  // The assertion is about the ROUND TRIPS, not that first load.
  await page.evaluate("location.hash = '#/'");
  await wait(2500);
  const logoBefore = glbRequests.filter((f) => f === "logo.glb").length;
  for (let i = 0; i < 10; i += 1) {
    await page.evaluate("location.hash = '#/'");
    await wait(1200);
    await page.evaluate("location.hash = '#/products?p=fmc130'");
    await wait(1200);
  }
  const logoAfter = glbRequests.filter((f) => f === "logo.glb").length;
  console.log(`         logo.glb fetches during round trips: ${String(logoAfter - logoBefore)}`);

  // ── I. Eviction + revisit RENDER check ────────────────────────────────
  // After a product has been evicted and reloaded, the canvas must look the
  // same — a blank model or a texture black-out would both pass every counter
  // assertion while being completely broken on screen.
  console.log(`      I. evict + revisit render check (fmc130, fmc920)`);
  /* The canvas is created with preserveDrawingBuffer: false, so reading it
     with drawImage() outside the render frame yields a cleared buffer — an
     earlier version of this check reported mean 0.0 for a perfectly healthy
     model. Puppeteer's element screenshot captures what the COMPOSITOR
     presented, which is what we actually want to assert about. */
  async function canvasStats(id) {
    await page.evaluate(`location.hash = '#/products?p=${id}'`);
    await wait(4500);
    const el = await page.$(".stage canvas");
    const shot = await el.screenshot({ type: "png" });
    const { data, info } = await sharp(shot)
      .removeAlpha()
      .resize(240, 150, { fit: "fill" })
      .raw()
      .toBuffer({ resolveWithObject: true });
    let sum = 0;
    let sumSq = 0;
    const n = info.width * info.height;
    for (let i = 0; i < data.length; i += 3) {
      const l = (data[i] + data[i + 1] + data[i + 2]) / 3;
      sum += l;
      sumSq += l * l;
    }
    const mean = sum / n;
    return { mean, sd: Math.sqrt(Math.max(0, sumSq / n - mean * mean)) };
  }

  const renderCheck = {};
  for (const id of ["fmc130", "fmc920"]) {
    const first = await canvasStats(id);
    // Force an eviction: cycle far enough that the keep set drops it.
    for (const other of SWITCH_TARGETS) {
      await page.evaluate(`document.querySelector('#sr-tab-${other}')?.click()`);
      await wait(900);
    }
    const evicted = (await page.evaluate("window.__glb.ids()")).includes(id) === false;
    const again = await canvasStats(id);
    renderCheck[id] = { first, again, evicted };
    console.log(
      `         ${id.padEnd(12)} evicted=${String(evicted)}  ` +
        `mean ${first.mean.toFixed(1)} -> ${again.mean.toFixed(1)}  ` +
        `sd ${first.sd.toFixed(1)} -> ${again.sd.toFixed(1)}`,
    );
  }

  // ── J. 100-step fuzz ──────────────────────────────────────────────────
  console.log(`      J. 100-step fuzz`);
  const FUZZ = [
    "location.hash = '#/'",
    "location.hash = '#/products'",
    "location.hash = '#/support'",
    "location.hash = '#/requests'",
    "location.hash = '#/products/fmc130'",
    "location.hash = '#/products/fmc920'",
    "location.hash = '#/products?p=tracker'",
    "location.hash = '#/products?p=galileosky'",
    "document.querySelector('.sr-explode')?.click()",
    "document.querySelector('.theme-toggle')?.click()",
    "document.querySelector('.lang-toggle')?.click()",
    "window.scrollTo(0, Math.round(document.body.scrollHeight / 2))",
    "window.scrollTo(0, 0)",
  ];
  // Deterministic pseudo-random walk — a fixed seed, so a failure is
  // reproducible rather than a story about one unlucky run.
  let seed = 20261201;
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  for (let i = 0; i < 100; i += 1) {
    const step = FUZZ[Math.floor(next() * FUZZ.length)];
    await page.evaluate(step);
    await wait(260);
  }
  await page.evaluate("location.hash = '#/products?p=fmc130'");
  await wait(2500);

  const memStats = await page.evaluate("window.__timeline.stats()");
  const memory = { geometries: memStats.glGeometries, textures: memStats.glTextures };
  const registry = await page.evaluate("window.__glb.stats()");

  const log = await page.evaluate("window.__timeline.log_text()");
  const stats = await page.evaluate("window.__timeline.stats()");
  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(join(OUT_DIR, "suspense-repro.txt"), log);

  /* ── 2. What the timeline says ───────────────────────────────────────── */
  console.log(`\n[2] findings  (build ${String(stats.build)})`);

  const lines = log.split("\n");
  const match = (re) => lines.filter((l) => re.test(l));

  const enters = match(/scene\s+suspense:enter/);
  const hiddenEvents = match(/scene\s+visible:hidden/);
  const unmountEvents = match(/scene\s+visible:unmounted/);
  const fmcUnmounts = match(/scene\s+FmcModel:unmount/);
  const teardownArmed = match(/glb\s+teardown:armed/);
  const clears = match(/glb\s+clear/);
  const displayedClears = match(/MATCHES-DISPLAYED/);
  const warmDecisions = match(/warm\s+decide/);
  const widthFlips = match(/canvas\s+widthFlip/);

  console.log(`    real suspends (SuspenseProbe)      : ${String(enters.length)}`);
  console.log(`    visibility-only events (mounted>0) : ${String(hiddenEvents.length)}`);
  console.log(`    unmount events (nothing mounted)   : ${String(unmountEvents.length)}`);
  console.log(`    FmcModel unmounts                  : ${String(fmcUnmounts.length)}`);
  console.log(`    teardown effect re-armed (dep move): ${String(teardownArmed.length)}`);
  console.log(`    loader clears                      : ${String(clears.length)}`);
  console.log(`    clears hitting the DISPLAYED model : ${String(displayedClears.length)}`);
  console.log(`    warm/evict decisions               : ${String(warmDecisions.length)}`);
  console.log(`    canvas width flips                 : ${String(widthFlips.length)}`);
  console.log(`    GLB network requests               : ${String(glbRequests.length)} [${[...new Set(glbRequests)].join(", ")}]`);

  console.log(`    per detail page (runway scroll only):`);
  for (const [id, r] of Object.entries(perProduct)) {
    const verdict = r.enters > 0 || r.displayed > 0 ? "REPRODUCED" : "clean";
    console.log(
      `      ${id.padEnd(14)} suspends=${String(r.enters).padStart(3)} ` +
        `displayedClears=${String(r.displayed).padStart(3)} hidden=${String(r.hidden).padStart(3)} ` +
        `rearmed=${String(r.armed).padStart(3)}  ${verdict}`,
    );
  }
  for (const l of displayedClears.slice(0, 6)) console.log(`      ! ${l.trim()}`);
  for (const l of hiddenEvents.slice(0, 4)) console.log(`      h ${l.trim()}`);
  for (const l of teardownArmed.slice(0, 4)) console.log(`      t ${l.trim()}`);
  for (const l of widthFlips.slice(0, 4)) console.log(`      w ${l.trim()}`);

  /* ── 3. Acceptance ───────────────────────────────────────────────────── */
  console.log(`\n[3] acceptance`);

  check(
    afterDwell - beforeDwell === 0,
    `no suspend during a 30s dwell on an already-loaded product`,
    `${String(afterDwell - beforeDwell)} suspends`,
  );
  check(
    displayedClears.length === 0,
    `no loader clear lands on the displayed model`,
    `${String(displayedClears.length)} did`,
  );
  check(
    flipsAfterE - flipsBeforeE === 0,
    `zero canvas width flips across 5 showroom enter/leave cycles`,
    `${String(flipsAfterE - flipsBeforeE)} flips`,
  );
  check(
    stats.scrollbarFlips === 0,
    `zero scrollbar flips for the whole session`,
    `${String(stats.scrollbarFlips)} flips`,
  );

  const counts = {};
  for (const f of glbRequests) counts[f] = (counts[f] ?? 0) + 1;
  const refetched = Object.entries(counts).filter(([, c]) => c > 1);
  // Not an assertion: cycling through more products than the keep set holds
  // MUST evict and refetch — that is the memory bound doing its job. What
  // would be a bug is a refetch of the model currently on stage, which the
  // two assertions above (displayed-clear and dwell-suspend) already cover.
  console.log(
    `    note: refetched after eviction (expected, keep set is 3 of ${String(SWITCH_TARGETS.length)}): ` +
      `${refetched.map(([f, c]) => `${f}x${String(c)}`).join(", ")}`,
  );
  /* ── Condition 2: refcount invariants ─────────────────────────────────
     Parsed from the acquire/release lines the registry emits. A negative
     count, or a count above one for a single path, is the failure mode that
     would let eviction dispose live resources. React's development
     double-invoke (acquire -> release -> acquire) settles back to one
     BECAUSE the pair lives in a single effect; see the note below on what
     this does and does not exercise. */
  const refLines = lines.filter((l) => /glb\s+(acquire|release)\s/.test(l));
  const refCounts = refLines
    .map((l) => Number(/refs=(\d+)/.exec(l)?.[1] ?? "-1"))
    .filter((n) => !Number.isNaN(n));
  check(
    refCounts.every((n) => n >= 0),
    `refcount never goes negative`,
    `min ${String(Math.min(...refCounts))}`,
  );
  check(
    refCounts.every((n) => n <= 1),
    `no path is ever held by more than one mount`,
    `max ${String(Math.max(...refCounts))}`,
  );
  check(
    Object.values(registry.paths).every((n) => n <= 1 && n >= 0),
    `registry settles with every refcount in {0,1}`,
    JSON.stringify(registry.paths),
  );

  /* ── Condition 3: nothing live is ever disposed ───────────────────────
     Every actual disposal logs its refcount and the displayed product at
     that moment. Both must be clear of it. */
  const disposals = lines.filter((l) => /glb\s+dispose\s/.test(l));
  const unsafe = disposals.filter((l) => {
    const refs = Number(/refs=(\d+)/.exec(l)?.[1] ?? "0");
    const id = /id=([\w-]+)/.exec(l)?.[1];
    const displayed = /displayed=([\w-]+)/.exec(l)?.[1];
    return refs > 0 || (id !== undefined && id === displayed);
  });
  check(
    unsafe.length === 0,
    `no disposal touches a mounted or displayed path (${String(disposals.length)} disposals audited)`,
    unsafe.map((l) => l.trim().slice(0, 100)).join(" | "),
  );
  const refusals = lines.filter((l) => /evict:refused/.test(l));
  console.log(`    evictions refused (with reason): ${String(refusals.length)}`);
  for (const l of refusals.slice(0, 3)) console.log(`      r ${l.trim()}`);

  /* ── Condition 3b: the render survives an evict + revisit ─────────────── */
  for (const [id, r] of Object.entries(renderCheck)) {
    check(r.evicted, `${id} was genuinely evicted before the revisit`);
    check(
      Math.abs(r.again.mean - r.first.mean) < 6 && r.again.sd > r.first.sd * 0.6,
      `${id} renders the same after evict + revisit (no blank, no texture black-out)`,
      `mean ${r.first.mean.toFixed(1)}->${r.again.mean.toFixed(1)} sd ${r.first.sd.toFixed(1)}->${r.again.sd.toFixed(1)}`,
    );
  }

  /* ── Condition 5: the logo is not refetched on home round trips ──────── */
  check(
    logoAfter - logoBefore === 0,
    `logo.glb is not refetched across 10 home <-> products round trips`,
    `${String(logoAfter - logoBefore)} fetches`,
  );

  /* ── Condition 6: GPU memory stays bounded ───────────────────────────── */
  console.log(
    `    renderer.info.memory after the full session: ` +
      `geometries=${String(memory.geometries)} textures=${String(memory.textures)}`,
  );
  console.log(`    registry warm=${String(registry.warm)} ${JSON.stringify(registry.paths)}`);
  check(
    registry.warm <= 4,
    `cache holds at most the keep set (3) plus the logo slot`,
    `warm=${String(registry.warm)}`,
  );

  /* ── Option (A), asserted precisely ──────────────────────────────────
     The guarantee is "no REDUNDANT fetch": nothing is fetched for a path the
     cache already holds. Comparing raw request counts against eviction counts
     was too crude — a path can legitimately be warmed, navigated past, and
     evicted while its request is still in flight, which costs one HTTP-cache
     hit and is the honest price of fast navigation (keeping those entries
     un-evictable instead broke the memory bound).

     What must be zero is a preload issued for a path the registry already
     holds. The guard in each preloader enforces it; this proves the guard. */
  const redundantPreloads = lines.filter(
    (l) => /glb\s+preload/.test(l) && !/skipped-already-warm/.test(l) && /displayed=/.test(l),
  ).length;
  const skipped = lines.filter((l) => /skipped-already-warm/.test(l)).length;
  console.log(
    `    preloads: ${String(redundantPreloads)} issued, ${String(skipped)} skipped as already warm`,
  );
  check(
    lines.filter((l) => /glb\s+preload/.test(l) && /MATCHES-DISPLAYED/.test(l)).length === 0,
    `no preload is issued for the displayed model`,
  );
  /* The churn is removed at the POLICY level: the diff only asks for paths
     that are not already warm, so the per-preloader guard is belt-and-braces
     and is EXPECTED to stay silent (0 skips is the healthy reading — an
     earlier version of this check had it backwards and demanded the safety
     net fire). What must hold is that no decision asks to warm something it
     already lists as warm. */
  const churn = lines
    .filter((l) => /warm\s+decide/.test(l))
    .filter((l) => {
      const warmSet = (/warm=\[([^\]]*)\]/.exec(l)?.[1] ?? "").split(",").filter(Boolean);
      const asked = (/\+\[([^\]]*)\]/.exec(l)?.[1] ?? "").split(",").filter(Boolean);
      return asked.some((id) => warmSet.some((w) => w === id));
    });
  check(
    churn.length === 0,
    `the warm policy never re-warms a path it already holds (no clear-then-preload churn)`,
    `${String(churn.length)} decisions did`,
  );

  check(consoleErrors.length === 0, `no console errors`, consoleErrors.join(" | ").slice(0, 160));
  // ONE WebGL context for the whole session: the <canvas> element is never
  // replaced (a swap would mean a new context) and none was lost.
  const finalStats = await page.evaluate("window.__timeline.stats()");
  check(
    finalStats.canvasSwaps === 0 && finalStats.ctxLost === 0,
    `one WebGL context for the session (no canvas swap, no context loss)`,
    `swaps=${String(finalStats.canvasSwaps)} lost=${String(finalStats.ctxLost)}`,
  );
  // Memory policy must still be doing its job.
  check(warmDecisions.length > 0, `the warm/evict policy ran`, `0 decisions`);
  check(
    /keep=\[[^\]]+\]/.test(warmDecisions[0] ?? ""),
    `warm decisions record their keep set`,
  );
} finally {
  await browser?.close();
  preview.kill();
}

console.log(`\n=== Summary ===`);
console.log(`  full log: build/timeline/suspense-repro.txt`);
if (problems.length === 0) {
  console.log(`  PASS — nothing re-suspends and the showroom does not scroll`);
  process.exit(0);
}
console.log(`  ${String(problems.length)} problem${problems.length === 1 ? "" : "s"} (this is the evidence):`);
problems.forEach((p, i) => {
  console.log(`   ${String(i + 1)}. ${p}`);
});
process.exit(1);
