/**
 * Gate 4, verification step 4: the emblem still stands on the platform.
 *
 * This is the Gate 3 anchor matrix re-pointed at the runway. Two changes
 * matter:
 *
 *   · the emblem is assembled at rest, so scroll 0 IS the resting state
 *     again. It is also checked ROTATED: the pivot is the mark's base
 *     centre, so `baseY` cannot move under rotation by construction - the
 *     honest question is whether the lowest VISIBLE pixel lifts off the
 *     disc, which is reported alongside.
 *   · a fresh page per cell. The scene is one session-long canvas and a
 *     hash-only navigation does not reset it, so a reused page measures
 *     the previous cell's layout as often as its own.
 *
 * Checks, per viewport x locale x video frame:
 *   · the emblem's BASE sits on the platform (within tolerance);
 *   · the emblem is horizontally centred on the platform;
 *   · the headline's measured bottom is ABOVE the emblem's top.
 *
 * Usage: node scripts/check-hero4-anchor.mjs
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import puppeteer from "puppeteer-core";

const CWD = process.cwd();
const PORT = 4471;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* Mirrors src/heroAnchor.ts - duplicated so a wrong constant cannot pass. */
const FX = 0.484;
const FY_START = 0.7667;
const FY_END = 0.8104;
const FLOAT = 0.035;

function chrome() {
  for (const c of [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    `${process.env.LOCALAPPDATA ?? ""}\\Google\\Chrome\\Application\\chrome.exe`,
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ]) {
    if (existsSync(c)) return c;
  }
  throw new Error("no chrome");
}

const VIEWPORTS = [
  [1920, 1080],
  [1440, 900],
  [1366, 768],
  [1024, 768],
  [390, 844],
  [844, 390],
];
const TIMES = [0, 2, 4];
/** Rest plus the two ends of the sweep. */
const YAWS = [0, 60, -60];
const LOCALES = ["ar", "en"];

const problems = [];

const srv = spawn(
  process.execPath,
  [`${CWD}/node_modules/vite/bin/vite.js`, "preview", "--port", String(PORT), "--strictPort"],
  { cwd: CWD, stdio: "pipe" },
);
for (let i = 0; i < 80; i += 1) {
  try {
    if ((await fetch(`http://localhost:${String(PORT)}/`)).ok) break;
  } catch {
    /* wait */
  }
  await wait(250);
}

const browser = await puppeteer.launch({
  executablePath: chrome(),
  headless: true,
  args: ["--headless=new", "--enable-unsafe-swiftshader", "--use-gl=angle", "--hide-scrollbars"],
});

let maxDY = 0;
let maxDX = 0;

try {
  console.log(
    `  ${"viewport".padEnd(11)} ${"loc".padEnd(4)} ${"t".padEnd(3)} ` +
      `${"yaw".padEnd(6)} ${"baseY".padEnd(8)} ${"expected".padEnd(9)} ${"dY".padEnd(7)} ` +
      `${"dX".padEnd(7)} ${"lift".padEnd(7)} disjoint`,
  );
  for (const [w, h] of VIEWPORTS) {
    for (const locale of LOCALES) {
      const page = await browser.newPage();
      try {
        await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
        await page.goto(`http://localhost:${String(PORT)}/?perf=1#/`, {
          waitUntil: "domcontentloaded",
        });
        await page.evaluate(`localStorage.setItem('nns.locale.v2','${locale}')`);
        await page.reload({ waitUntil: "domcontentloaded" });
        await page
          .waitForFunction("window.__hero !== undefined", { timeout: 30000 })
          .catch(() => undefined);
        await wait(4500);

        await page.evaluate("window.scrollTo(0, 0)");
        await wait(600);

        /* preload="none" means currentTime is ignored until data arrives. */
        await page
          .waitForFunction(
            "(() => { const v = document.querySelector('.hero-plate video');" +
              " return v === null || v.readyState >= 2; })()",
            { timeout: 25000 },
          )
          .catch(() => undefined);

        for (const t of TIMES) {
         for (const yaw of YAWS) {
          await page.evaluate(
            `(() => { const v = document.querySelector('.hero-plate video');` +
              ` if (v) { v.pause(); v.currentTime = ${String(t)}; } })()`,
          );
          await page
            .waitForFunction(
              `(() => { const v = document.querySelector('.hero-plate video');` +
                ` return v === null || (!v.seeking && Math.abs(v.currentTime - ${String(t)}) < 0.05); })()`,
              { timeout: 10000 },
            )
            .catch(() => undefined);
          await wait(650);
          await page.evaluate(`window.__hero.setView(${String(yaw)}, 0)`);
          await page.evaluate(
            "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))",
          );
          await wait(120);

          const out = JSON.parse(
            await page.evaluate(
              "JSON.stringify((() => { const bb = window.__hero ? window.__hero.bbox() : null;" +
                " const bn = window.__hero ? window.__hero.band() : null;" +
                " const c = document.querySelector('.band-copy');" +
                " const r = c === null ? null : c.getBoundingClientRect();" +
                " const o = c === null ? 0 : parseFloat(getComputedStyle(c).opacity);" +
                " return { bb, phase: bn === null ? 0 : bn.phase," +
                " copyBottom: r === null ? 0 : r.bottom, op: o }; })())",
            ),
          );
          const bbox = out.bb;
          const found = bbox !== null;
          const baseY = found ? bbox.baseY : -1;
          const topY = found ? bbox.top : -1;
          const midX = found ? bbox.baseX : -1;

          /* The page's own phase, not a recomputation from `t`: the plate
             may be the CSS fallback, in which case the clip is irrelevant
             and the anchor holds the resting phase. */
          const u = out.phase;
          const expectedY = (FY_START + (FY_END - FY_START) * u - FLOAT) * h;
          const expectedX = FX * w;
          const dY = found ? baseY - expectedY : NaN;
          const dX = found ? midX - expectedX : NaN;
          /* A faded headline cannot overlap anything visible. */
          const disjoint = !found || out.op < 0.02 || out.copyBottom <= topY;

          const lift = found ? bbox.bottom - bbox.baseY : NaN;
          console.log(
            `  ${`${String(w)}x${String(h)}`.padEnd(11)} ${locale.padEnd(4)} ${String(t).padEnd(3)} ` +
              `${`${String(yaw)}°`.padEnd(6)} ` +
              `${baseY.toFixed(1).padEnd(8)} ${expectedY.toFixed(1).padEnd(9)} ` +
              `${dY.toFixed(2).padEnd(7)} ${dX.toFixed(2).padEnd(7)} ${lift.toFixed(1).padEnd(7)} ${String(disjoint)}`,
          );

          if (!found) {
            problems.push(`${String(w)}x${String(h)}/${locale}/t${String(t)}: no emblem rendered`);
            continue;
          }
          maxDY = Math.max(maxDY, Math.abs(dY));
          maxDX = Math.max(maxDX, Math.abs(dX));
          const tolY = Math.max(6, h * 0.012);
          const tolX = Math.max(6, w * 0.012);
          if (Math.abs(dY) > tolY)
            problems.push(
              `${String(w)}x${String(h)}/${locale}/t${String(t)}: base off by ${dY.toFixed(1)}px ` +
                `(tol ${tolY.toFixed(1)})`,
            );
          if (Math.abs(dX) > tolX)
            problems.push(
              `${String(w)}x${String(h)}/${locale}/t${String(t)}: centre off by ${dX.toFixed(1)}px`,
            );
          if (!disjoint)
            problems.push(
              `${String(w)}x${String(h)}/${locale}/t${String(t)}: headline ` +
                `(${String(Math.round(out.copyBottom))}) overlaps emblem top (${topY.toFixed(0)})`,
            );
         }
        }
      } finally {
        await page.close();
      }
    }
  }
} finally {
  await browser.close();
  srv.kill();
}

console.log("");
console.log(`  max |dY| ${maxDY.toFixed(2)}px   max |dX| ${maxDX.toFixed(2)}px`);
if (problems.length === 0) {
  console.log("  PASS - emblem anchored on the platform and clear of the headline everywhere");
  process.exit(0);
}
console.log(`  ${String(problems.length)} problem(s):`);
for (const p of problems) console.log(`   - ${p}`);
process.exit(1);
