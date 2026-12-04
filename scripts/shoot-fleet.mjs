/**
 * Gate 12 — frames of Home Act 3, the connected-bus tour.
 *
 * For each cell (locale × theme × viewport) scrolls to: the act's entry
 * (head over the receding map), the middle of every one of the 8 stops,
 * and the exit; lets the damped signals settle; captures the viewport.
 * Plus the reduced-motion STATIC fallback (drawing + 8 cards).
 *
 *   npm run build && node scripts/shoot-fleet.mjs [--quick]
 *     → build/fleet-gate12/
 *
 * --quick shoots one cell (ar/dark/desktop) for pose tuning.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import puppeteer from "puppeteer-core";

const CWD = process.cwd();
const PORT = 4687;
const OUT = `${CWD}/build/fleet-gate12`;
const QUICK = process.argv.includes("--quick");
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

/** Document positions of the act, read from the live layout. */
const GEOM =
  "(() => { const r = document.querySelector('.fleet-runway'); const p = document.querySelector('.fleet-pin');" +
  " const s = document.querySelector('.home-fleet');" +
  " const top = (el) => el.getBoundingClientRect().top + window.scrollY;" +
  " if (!r || !p) return { live: false, sectionTop: top(s) };" +
  " return { live: true, sectionTop: top(s), runwayTop: top(r)," +
  " stopLen: (r.offsetHeight - p.offsetHeight) / 8, vh: window.innerHeight }; })()";

async function open(w, h, dpr, locale, theme, reduced) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: dpr, isMobile: w < 768, hasTouch: w < 768 });
  if (reduced) await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  // No ?perf=1 here: its overlay would cover the frame.
  await page.goto(`http://localhost:${String(PORT)}/#/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(
    `localStorage.setItem('nns.locale.v2','${locale}');localStorage.setItem('nns.theme.v2','${theme}');`,
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await wait(5000);
  return page;
}

async function shootAt(page, y, file, settle = 1800) {
  await page.evaluate(`window.scrollTo(0, ${String(Math.round(y))})`);
  await wait(settle);
  await page.screenshot({ path: `${OUT}/${file}.png` });
}

const CELLS = QUICK
  ? [[1536, 695, 1, "ar", "dark", "desk"]]
  : [
      [1536, 695, 1, "ar", "dark", "desk"],
      [1536, 695, 1, "ar", "light", "desk"],
      [1536, 695, 1, "en", "dark", "desk"],
      [1536, 695, 1, "en", "light", "desk"],
      [390, 844, 2, "ar", "dark", "phone"],
      [390, 844, 2, "ar", "light", "phone"],
      [390, 844, 2, "en", "dark", "phone"],
      [390, 844, 2, "en", "light", "phone"],
    ];

try {
  for (const [w, h, dpr, locale, theme, tag] of CELLS) {
    const page = await open(w, h, dpr, locale, theme, false);
    const g = JSON.parse(await page.evaluate(`JSON.stringify(${GEOM})`));
    if (!g.live) throw new Error(`tour not live in ${locale}/${theme}/${tag}`);
    const base = `${tag}-${locale}-${theme}`;
    // Walk there through Act 2 so the damped signals arrive as a visitor's do.
    await shootAt(page, g.sectionTop - g.vh * 0.2, `${base}-00-entry`, 2200);
    for (let i = 0; i < 8; i += 1) {
      await shootAt(page, g.runwayTop + (i + 0.5) * g.stopLen, `${base}-0${String(i + 1)}-stop`);
    }
    await shootAt(page, g.runwayTop + 8 * g.stopLen + g.vh * 0.7, `${base}-09-exit`);
    console.log(`shot ${base}`);
    await page.close();
  }
  if (!QUICK) {
    for (const [w, h, dpr, locale, theme, tag] of [
      [1536, 695, 1, "ar", "light", "desk"],
      [1536, 695, 1, "en", "dark", "desk"],
      [390, 844, 2, "ar", "dark", "phone"],
      [390, 844, 2, "en", "light", "phone"],
    ]) {
      const page = await open(w, h, dpr, locale, theme, true);
      const g = JSON.parse(await page.evaluate(`JSON.stringify(${GEOM})`));
      const base = `static-${tag}-${locale}-${theme}`;
      await shootAt(page, g.sectionTop, `${base}-a`, 900);
      await shootAt(page, g.sectionTop + (h * 0.9), `${base}-b`, 900);
      console.log(`shot ${base}`);
      await page.close();
    }
  }
} finally {
  await browser.close();
  srv.kill();
}
console.log(`frames → ${OUT}`);
