/**
 * The headline-vs-nav proof: the top third of the band at every viewport
 * and both locales, into build/hero-gate4b/navclear/.
 *
 * One theme only, deliberately. `.home-band` pins its own palette
 * (--heading, --ice and the rest are set on the band itself), so the
 * heading renders the same colours in both themes — the acceptance run's
 * contrast table measures both, and the thing being LOOKED at here is
 * geometry, which the theme cannot change.
 *
 * Each frame is annotated with the measured chrome bottom and heading top
 * so the picture and the number can be checked against each other.
 *
 * Usage: node scripts/shoot-navclear.mjs
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const ROOT = process.cwd();
const OUT = join(ROOT, "build", "hero-gate4b", "navclear");
const PORT = 4601;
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

const VIEWPORTS = [
  [1920, 1080],
  [1440, 900],
  [1366, 768],
  [1024, 768],
  [390, 844],
  [844, 390],
];

const srv = spawn(
  process.execPath,
  [`${ROOT}/node_modules/vite/bin/vite.js`, "preview", "--port", String(PORT), "--strictPort"],
  { cwd: ROOT, stdio: "pipe" },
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

try {
  await mkdir(OUT, { recursive: true });
  console.log(`  ${"viewport".padEnd(11)} ${"loc".padEnd(4)} ${"chrome".padEnd(8)} ${"h1 top".padEnd(8)} gap`);
  for (const [w, h] of VIEWPORTS) {
    for (const locale of ["ar", "en"]) {
      const page = await browser.newPage();
      try {
        await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
        await page.goto(`http://localhost:${String(PORT)}/#/`, { waitUntil: "domcontentloaded" });
        await page.evaluate(
          `localStorage.setItem('nns.locale.v2','${locale}');localStorage.setItem('nns.theme.v2','light');`,
        );
        await page.reload({ waitUntil: "domcontentloaded" });
        await wait(5000);
        const m = JSON.parse(
          await page.evaluate(`JSON.stringify((() => {
            const band = document.querySelector('.home-band');
            const br = band.getBoundingClientRect();
            const bh = band.offsetHeight;
            let chrome = 0;
            for (const sel of ['.site-nav','.hud-brand','.theme-toggle','.lang-toggle']) {
              const el = document.querySelector(sel); if (el === null) continue;
              const r = el.getBoundingClientRect(); if (r.height < 1) continue;
              if ((r.top + r.bottom) / 2 > br.top + bh / 2) continue;
              if (r.bottom > chrome) chrome = r.bottom;
            }
            const h1 = document.querySelector('.band-copy h1');
            const hr = h1 === null ? null : h1.getBoundingClientRect();
            return { chrome, h1Top: hr !== null && hr.height >= 1 ? hr.top : null };
          })())`),
        );
        const gap = m.h1Top === null ? null : m.h1Top - m.chrome;
        console.log(
          `  ${`${String(w)}x${String(h)}`.padEnd(11)} ${locale.padEnd(4)} ` +
            `${m.chrome.toFixed(0).padEnd(8)} ${(m.h1Top === null ? "hidden" : m.h1Top.toFixed(0)).padEnd(8)} ` +
            `${gap === null ? "n/a (copy hidden at this viewport)" : `${gap.toFixed(0)}px`}`,
        );
        /* Top third only: the whole point is the band between the chrome
           and the heading, and a full frame buries it. */
        await page.screenshot({
          path: join(OUT, `${String(w)}x${String(h)}-${locale}.png`),
          clip: { x: 0, y: 0, width: w, height: Math.round(h * 0.34) },
        });
      } finally {
        await page.close();
      }
    }
  }
  console.log(`\n  written to build/hero-gate4b/navclear/`);
} finally {
  await browser.close();
  srv.kill();
}
