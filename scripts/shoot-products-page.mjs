/**
 * Gate 11 — frames of the long products page.
 *
 *   node scripts/shoot-products-page.mjs [quick] → build/products-gate11/
 *   node scripts/shoot-products-page.mjs pair    → §4 grid only (pair-*.png):
 *     1366/1536/1920 × AR/EN × light/dark × 7 points, plus two phone cells
 *
 * Walks the page by SECTION (reading the engine's own geometry), capturing
 * each section at three points of its travel.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import puppeteer from "puppeteer-core";

const CWD = process.cwd();
const PORT = 4679;
const OUT = `${CWD}/build/products-gate11`;
const QUICK = process.argv.includes("quick");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function chrome() {
  for (const c of [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    `${process.env.LOCALAPPDATA ?? ""}\\Google\\Chrome\\Application\\chrome.exe`,
  ]) {
    if (existsSync(c)) return c;
  }
  throw new Error("no chrome");
}

mkdirSync(OUT, { recursive: true });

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

/* No ?perf=1: the overlay covers a third of the frame, and nothing here
   needs its API — the geometry comes from the sections' own boxes. */
const GEOM = `JSON.stringify([...document.querySelectorAll('[data-section]')].map((el) => ({
  id: el.getAttribute('data-section'),
  top: el.offsetTop,
  height: el.offsetHeight,
})))`;

async function cell(w, h, locale, theme, { reduced = false } = {}) {
  const tag = `${locale}-${theme}-${String(w)}${reduced ? "-reduced" : ""}`;
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  if (reduced) {
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  }
  await page.goto(`http://localhost:${String(PORT)}/#/products`, {
    waitUntil: "domcontentloaded",
  });
  await page.evaluate(
    `localStorage.setItem('nns.locale.v2','${locale}');localStorage.setItem('nns.theme.v2','${theme}');`,
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await wait(7000);

  if (reduced) {
    await page.screenshot({ path: `${OUT}/flat-${tag}-top.png` });
    await page.evaluate("window.scrollTo(0, document.body.scrollHeight * 0.45)");
    await wait(1200);
    await page.screenshot({ path: `${OUT}/flat-${tag}-mid.png` });
    await page.close();
    return;
  }

  const sections = JSON.parse(await page.evaluate(GEOM));
  for (const s of sections) {
    const travel = Math.max(1, s.height - h);
    const points = s.id === "intro" || s.id === "cta" ? [0.3] : QUICK ? [0.5] : [0.1, 0.5, 0.9];
    for (const f of points) {
      await page.evaluate(`window.scrollTo(0, ${String(Math.round(s.top + travel * f))})`);
      await wait(1700);
      await page.screenshot({
        path: `${OUT}/${s.id}-${tag}-p${String(Math.round(f * 100)).padStart(3, "0")}.png`,
      });
    }
  }
  await page.close();
}

/* `pair` mode — §4 only, the centered-card composition. Seven points:
   the intro (both assembled), FMC920's narration (assembled / mid-explode
   / its last step) and Galileosky 10's (first step / mid / the final peak
   of the explode). The explode is one scrub across the section, so each
   device's "peak" is the end of its own narration and the section end. */
const PAIR_POINTS = [
  ["intro", 0.03],
  ["fmc-assembled", 0.17],
  ["fmc-mid", 0.36],
  ["fmc-peak", 0.56],
  ["g10-start", 0.62],
  ["g10-mid", 0.8],
  ["g10-peak", 0.995],
];
async function pairCell(w, h, locale, theme) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  await page.goto(`http://localhost:${String(PORT)}/#/products`, { waitUntil: "domcontentloaded" });
  await page.evaluate(
    `localStorage.setItem('nns.locale.v2','${locale}');localStorage.setItem('nns.theme.v2','${theme}');`,
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await wait(7000);
  const s = JSON.parse(await page.evaluate(GEOM)).find((x) => x.id === "inside");
  const travel = Math.max(1, s.height - h);
  for (const [name, f] of w < 768 ? PAIR_POINTS.filter((_, i) => i % 2 === 1) : PAIR_POINTS) {
    await page.evaluate(`window.scrollTo(0, ${String(Math.round(s.top + travel * f))})`);
    await wait(2600);
    await page.screenshot({ path: `${OUT}/pair-${String(w)}x${String(h)}-${locale}-${theme}-${name}.png` });
  }
  await page.close();
}

try {
  if (process.argv.includes("pair")) {
    for (const [w, h] of [
      [1366, 768],
      [1536, 864],
      [1920, 1080],
    ]) {
      for (const locale of ["ar", "en"]) {
        for (const theme of ["light", "dark"]) await pairCell(w, h, locale, theme);
      }
    }
    // Phones: the unchanged one-device stage, for the regression look.
    await pairCell(390, 844, "ar", "dark");
    await pairCell(390, 844, "en", "light");
  } else if (process.argv.includes("probe")) {
    await cell(390, 844, "ar", "dark");
    await cell(1440, 900, "ar", "dark", { reduced: true });
  } else if (QUICK) {
    await cell(1440, 900, "ar", "dark");
  } else {
    await cell(1440, 900, "ar", "dark");
    await cell(1440, 900, "en", "light");
    await cell(390, 844, "ar", "dark");
    await cell(390, 844, "en", "dark");
    await cell(1440, 900, "ar", "dark", { reduced: true });
  }
  console.log(`done → ${OUT}`);
} finally {
  await browser.close();
  srv.kill();
}
