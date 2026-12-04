/**
 * Gate 9 — frames of the Home showcase sequence and the restyled showroom.
 *
 * Scrolls to fixed fractions of the hero runway, lets the damped scrub
 * settle, and captures the full viewport. The video is paused and pinned
 * (currentTime = 2) so frames are comparable across cells.
 *
 *   node scripts/shoot-hero-show.mjs            → build/hero-gate9/
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import puppeteer from "puppeteer-core";

const CWD = process.cwd();
const PORT = 4684;
const OUT = `${CWD}/build/hero-gate9`;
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

const PIN = "(() => { const v=document.querySelector('.hero-plate video'); if(v){v.pause();v.currentTime=2;} })()";

async function cell(w, h, locale, theme, tag) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  await page.goto(`http://localhost:${String(PORT)}/?perf=1#/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(
    `localStorage.setItem('nns.locale.v2','${locale}');localStorage.setItem('nns.theme.v2','${theme}');`,
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction("window.__hero !== undefined", { timeout: 30000 }).catch(() => undefined);
  await wait(4500);
  await page.evaluate(PIN);

  const end = await page.evaluate(
    "(() => { const t=document.querySelector('.hero-track'); return t===null?0:Math.max(1,t.offsetTop+t.offsetHeight-window.innerHeight); })()",
  );
  for (const p of [0, 0.33, 0.66, 1.0]) {
    await page.evaluate(`window.scrollTo(0, ${String(Math.round(end * p))})`);
    // Let the damped scrub converge (pointer damp ≈ settles in ~1.2s).
    await wait(1600);
    await page.evaluate(PIN);
    await wait(120);
    const s = await page.evaluate("window.__hero ? JSON.stringify(window.__hero.band().show) : '0'");
    await page.screenshot({
      path: `${OUT}/${tag}-p${String(Math.round(p * 100)).padStart(3, "0")}-s${String(Math.round(Number(s) * 100))}.png`,
    });
  }
  await page.close();
}

async function showroom(w, h, locale, theme, tag) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  await page.goto(`http://localhost:${String(PORT)}/#/products`, { waitUntil: "domcontentloaded" });
  await page.evaluate(
    `localStorage.setItem('nns.locale.v2','${locale}');localStorage.setItem('nns.theme.v2','${theme}');`,
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await wait(6500);
  await page.screenshot({ path: `${OUT}/sr-${tag}.png` });
  await page.close();
}

try {
  await cell(1440, 900, "ar", "dark", "ar-dark-1440");
  await cell(1440, 900, "en", "dark", "en-dark-1440");
  await cell(1440, 900, "ar", "light", "ar-light-1440");
  await cell(390, 844, "ar", "dark", "ar-dark-390");
  await cell(390, 844, "en", "dark", "en-dark-390");
  await showroom(1440, 900, "ar", "dark", "ar-dark-1440");
  await showroom(1440, 900, "en", "light", "en-light-1440");
  await showroom(390, 844, "ar", "dark", "ar-dark-390");
  console.log(`done → ${OUT}`);
} finally {
  await browser.close();
  srv.kill();
}
