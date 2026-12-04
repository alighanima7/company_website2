/**
 * Gate 4, verification step 5: nothing outside the hero moved.
 *
 * Screenshots the <canvas> ELEMENT on every route and product that must be
 * untouched, in both themes and both locales, and diffs it per pixel against
 * the baseline build. Element screenshots are inherently canvas-only, so the
 * Home DOM relayout cannot contaminate the result.
 *
 * Home's hero is excluded by design (it changed); Home appears here only as
 * ACT 2, where the clear has returned to opaque and the map must render
 * exactly as before.
 *
 * THE ACT 2 CELLS NEEDED REWORKING FOR GATE 4. Act 2's film no longer starts
 * at the document top - it starts where the hero runway ends - so "80% of
 * the way to the map's bottom edge" is a different camera pose in the two
 * builds and would compare two different scenes. The scroll target is
 * computed here from the same origin the page uses, which collapses to the
 * old formula on the baseline (it has no track element), so both builds land
 * on the same homeScroll.
 *
 * Reduced motion is emulated so the clock-driven scenes are deterministic;
 * the run reports its own noise floor (same build, twice) so a non-zero diff
 * can be read against it rather than guessed at.
 *
 * Usage: npm run compare:hero:canvas -- <distA> <distB>
 *    or: node scripts/check-hero4-canvas.mjs <distA> <distB>
 *
 * A before/after COMPARISON of two builds, not a self-contained check — so
 * its npm entry is `compare:hero:canvas`, outside the `check:*` set.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import puppeteer from "puppeteer-core";
import sharp from "sharp";

const CWD = process.cwd();
const [, , DIST_A, DIST_B] = process.argv;
if (DIST_A === undefined || DIST_B === undefined) {
  console.error(
    "usage: npm run compare:hero:canvas -- <distA> <distB>   (two built dist folders to compare)",
  );
  process.exit(2);
}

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
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function serve(dist, port) {
  const child = spawn(
    process.execPath,
    [
      `${CWD}/node_modules/vite/bin/vite.js`,
      "preview",
      "--port",
      String(port),
      "--strictPort",
      "--outDir",
      dist,
    ],
    { cwd: CWD, stdio: "pipe" },
  );
  const t0 = Date.now();
  while (Date.now() - t0 < 25000) {
    try {
      if ((await fetch(`http://localhost:${String(port)}/`)).ok) return child;
    } catch {
      /* wait */
    }
    await wait(250);
  }
  throw new Error(`no preview for ${dist}`);
}

/** [label, hash, homeScrollFraction] */
const CELLS = [
  ["support", "#/support", 0],
  ["requests", "#/requests-about", 0],
  ["p-fmc130", "#/products?p=fmc130", 0],
  ["p-fmc920", "#/products?p=fmc920", 0],
  ["p-galileosky", "#/products?p=galileosky", 0],
  ["p-galileosky10", "#/products?p=galileosky10", 0],
  ["p-tracker", "#/products?p=tracker", 0],
  ["d-fmc130", "#/products/fmc130", 0],
  ["act2-080", "#/", 0.8],
  ["act2-100", "#/", 1.0],
];
const THEMES = ["light", "dark"];
const LOCALES = ["ar", "en"];

let cellSeq = 0;

async function capture(browser, port) {
  const out = {};
  for (const theme of THEMES) {
    for (const locale of LOCALES) {
      for (const [label, hash, scroll] of CELLS) {
        /* A unique query makes every cell a CROSS-document navigation. Two
           URLs differing only by fragment are a same-document navigation, so
           the SPA - and its sticky, session-long canvas - would survive from
           the previous cell and a parked route could be screenshotted with a
           canvas it would never have on a cold load. */
        cellSeq += 1;
        const page = await browser.newPage();
        try {
          await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
          await page.emulateMediaFeatures([
            { name: "prefers-reduced-motion", value: "reduce" },
          ]);
          await page.goto(`http://localhost:${String(port)}/?cell=${String(cellSeq)}${hash}`, {
            waitUntil: "domcontentloaded",
          });
          await page.evaluate(
            `localStorage.setItem('nns.theme.v2','${theme}');localStorage.setItem('nns.locale.v2','${locale}');`,
          );
          await page.reload({ waitUntil: "domcontentloaded" });
          await wait(3500);
          if (scroll > 0) {
            await page.evaluate(`(() => {
               const map = document.querySelector('.home-map');
               if (!map) return;
               const track = document.querySelector('.home-band-track');
               const band = document.querySelector('.home-band');
               /* Act 2's origin, which has moved twice now:
                    c3ce025   - document top (no band wrapper at all)
                    41a22fa   - the pinned runway's end
                    gate 4b   - the band's own height
                  Computing it the way the live build does keeps the two
                  sides of the comparison on the same homeScroll instead of
                  the same scrollY. */
               const start = track && band
                 ? Math.max(0, track.offsetTop + track.offsetHeight - band.offsetHeight)
                 : band
                   ? band.offsetHeight
                   : 0;
               const end = Math.max(
                 start + 1,
                 map.offsetTop + map.offsetHeight - window.innerHeight,
               );
               window.scrollTo(0, Math.round(start + (end - start) * ${String(scroll)}));
             })()`);
            await wait(2600);
          }
          /* TRUE canvas-only. `visibility: hidden` is NOT enough: the
             reduced-motion stylesheet gives `.reveal` elements
             `visibility: visible !important`, which overrides an ancestor's
             hidden state. `opacity: 0` cannot be defeated that way, and
             unlike `display: none` it leaves layout - and therefore the
             scroll position this cell depends on - untouched. */
          await page.evaluate(`(() => {
            const canvas = document.querySelector('.stage canvas');
            const keep = canvas === null ? null : canvas.closest('.stage');
            for (const el of document.querySelectorAll('#root > *')) {
              if (el !== keep) el.style.opacity = '0';
            }
          })()`);
          await wait(250);
          /* A CLIPPED VIEWPORT shot, not an element shot.
 
             `elementHandle.screenshot()` calls scrollIntoViewIfNeeded
             first, and measurably SCROLLS THE PAGE even when the element
             is `position: fixed` and its box is already exactly the
             viewport: measured scrollY 1512 -> 2142 on this very page.
             Every act2 cell was therefore captured somewhere other than
             where it was scrolled to, by a different amount in each build
             because their targets differ. (This is a second trap in the
             same API as the Gate 3 one - element shots are not
             canvas-only either; they clip to the box but composite
             everything above it.)
 
             A plain viewport shot goes straight to Page.captureScreenshot
             and moves nothing. The canvas IS the viewport and every other
             root child is at opacity 0, so this is canvas-only by
             construction. (A `clip` rect also avoids the scroll, but
             pairing one with captureBeyondViewport:false makes CDP reject
             it as "0 height".) */
          const el = await page.$(".stage canvas");
          out[`${theme}/${locale}/${label}`] =
            el === null
              ? null
              : await page.screenshot({ type: "png" });
        } finally {
          await page.close();
        }
      }
    }
  }
  return out;
}

async function diff(x, y) {
  if (x === null || y === null) return { differing: x === y ? 0 : -1, total: 0, max: 0 };
  const a = await sharp(x).removeAlpha().raw().toBuffer();
  const b = await sharp(y).removeAlpha().raw().toBuffer();
  if (a.length !== b.length) return { differing: -1, total: 0, max: -1 };
  let differing = 0;
  let max = 0;
  for (let i = 0; i < a.length; i += 3) {
    const d = Math.max(
      Math.abs(a[i] - b[i]),
      Math.abs(a[i + 1] - b[i + 1]),
      Math.abs(a[i + 2] - b[i + 2]),
    );
    if (d > 0) {
      differing += 1;
      if (d > max) max = d;
    }
  }
  return { differing, total: a.length / 3, max };
}

const sa = await serve(DIST_A, 4491);
const sb = await serve(DIST_B, 4492);
const browser = await puppeteer.launch({
  executablePath: chrome(),
  headless: true,
  args: ["--headless=new", "--enable-unsafe-swiftshader", "--use-gl=angle", "--hide-scrollbars"],
});
try {
  console.log("  pass 1/3 (baseline)");
  const A1 = await capture(browser, 4491);
  console.log("  pass 2/3 (baseline again - noise floor)");
  const A2 = await capture(browser, 4491);
  let noise = 0;
  for (const k of Object.keys(A1)) {
    const d = await diff(A1[k], A2[k]);
    if (d.differing > noise) noise = d.differing;
  }
  console.log(`  noise floor (same build, twice): worst ${String(noise)} px`);
  console.log("  pass 3/3 (gate 4)");
  const B = await capture(browser, 4492);
  let clean = 0;
  const bad = [];
  for (const k of Object.keys(A1)) {
    const d = await diff(A1[k], B[k]);
    if (d.differing === 0) clean += 1;
    else bad.push(`${k}: ${String(d.differing)}/${String(d.total)} px, max delta ${String(d.max)}`);
  }
  console.log(`  identical: ${String(clean)}/${String(Object.keys(A1).length)}`);
  for (const line of bad) console.log(`    DIFF ${line}`);
  process.exitCode = bad.length === 0 ? 0 : 1;
} finally {
  await browser.close();
  sa.kill();
  sb.kill();
}
