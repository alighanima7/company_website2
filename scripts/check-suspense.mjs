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

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const PORT = 4325;
const BASE = `http://localhost:${PORT}`;
const OUT_DIR = join(ROOT, "build", "timeline");

/** Products the showroom lists, in order — must match content.ts VISIBLE. */
const SWITCH_TARGETS = [
  "fmc130",
  "fmc920",
  "fmc920-new",
  "galileosky",
  "galileosky10",
  "tracker",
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
  check(consoleErrors.length === 0, `no console errors`, consoleErrors.join(" | ").slice(0, 160));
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
