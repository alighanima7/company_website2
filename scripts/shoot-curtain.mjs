/**
 * Curtain frames, into build/hero-curtain/.
 *
 *   cover/   the sheet FULLY covering the viewport (mid-E), so the height
 *            of `--curtain-extra` can be judged by eye. This is the frame
 *            that decides whether the sheet reads as empty.
 *   sweep/   scroll fractions 0 / .25 / .5 / .75 / 1 of the band, captured
 *            going DOWN and again coming back UP — where a blank strip
 *            between the hero and the content, or a ghost of the headline
 *            over the intro, would show.
 *
 * Both sets: 1440x900 and 390x844, light and dark, AR and EN.
 *
 * Usage: node scripts/shoot-curtain.mjs
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const ROOT = process.cwd();
const OUT = join(ROOT, "build", "hero-curtain");
const PORT = 4671;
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
  [1440, 900, "laptop"],
  [390, 844, "phone"],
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
  await mkdir(join(OUT, "cover"), { recursive: true });
  await mkdir(join(OUT, "sweep"), { recursive: true });
  console.log(`  ${"viewport".padEnd(9)} ${"theme".padEnd(6)} ${"loc".padEnd(4)} ${"bandH".padEnd(7)} ${"sheetH".padEnd(7)} ${"E".padEnd(6)} mid-E scrollY`);
  for (const [w, h, vp] of VIEWPORTS) {
    for (const theme of ["light", "dark"]) {
      for (const locale of ["ar", "en"]) {
        const page = await browser.newPage();
        try {
          await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
          await page.goto(`http://localhost:${String(PORT)}/#/`, { waitUntil: "domcontentloaded" });
          await page.evaluate(
            `localStorage.setItem('nns.locale.v2','${locale}');localStorage.setItem('nns.theme.v2','${theme}');`,
          );
          await page.reload({ waitUntil: "domcontentloaded" });
          await wait(5200);
          /* Pin the clip so the plate is the same frame everywhere. */
          await page
            .waitForFunction(
              "(() => { const v=document.querySelector('.hero-plate video'); return v===null||v.readyState>=2; })()",
              { timeout: 20000 },
            )
            .catch(() => undefined);
          await page.evaluate(
            "(() => { const v=document.querySelector('.hero-plate video'); if(v){v.pause();v.currentTime=2;} })()",
          );
          await wait(500);

          const g = JSON.parse(
            await page.evaluate(`JSON.stringify((() => {
              const band = document.querySelector('.home-band');
              const sheet = document.querySelector('.home-intro');
              const top = sheet.getBoundingClientRect().top + window.scrollY;
              return { bandH: band.offsetHeight, sheetH: sheet.offsetHeight,
                       top, E: sheet.offsetHeight - window.innerHeight };
            })())`),
          );
          const midE = Math.round(g.top + g.E * 0.5);
          console.log(
            `  ${vp.padEnd(9)} ${theme.padEnd(6)} ${locale.padEnd(4)} ${String(g.bandH).padEnd(7)} ` +
              `${String(g.sheetH).padEnd(7)} ${String(g.E).padEnd(6)} ${String(midE)}`,
          );

          // ---- cover ----
          await page.evaluate(`window.scrollTo(0, ${String(midE)})`);
          await wait(900);
          await page.screenshot({ path: join(OUT, "cover", `${vp}-${theme}-${locale}.png`) });

          // ---- sweep down then up ----
          const stops = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(g.bandH * f));
          for (const [dir, list] of [
            ["down", stops],
            ["up", [...stops].reverse()],
          ]) {
            for (const y of list) {
              await page.evaluate(`window.scrollTo(0, ${String(y)})`);
              await wait(650);
              await page.screenshot({
                path: join(OUT, "sweep", `${vp}-${theme}-${locale}-${dir}-${String(y).padStart(5, "0")}.png`),
              });
            }
          }
        } finally {
          await page.close();
        }
      }
    }
  }
  console.log(`\n  written to build/hero-curtain/{cover,sweep}/`);
} finally {
  await browser.close();
  srv.kill();
}
