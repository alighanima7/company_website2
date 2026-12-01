/**
 * Is the residual act2-080 difference just scroll quantisation?
 *
 * The canvas comparison lands act2-080 at `round(start + (end-start)*0.8)`.
 * `start` differs between the builds (Gate 4 has the runway in front of Act
 * 2) and the eyebrow moving out of the band changed the document's length,
 * so the two builds cannot round to the same sub-pixel homeScroll even
 * though they target the same fraction. The rounding error is bounded by
 * half a scroll pixel.
 *
 * So: take ONE build and capture the same cell at scrollY and scrollY+1 - a
 * LARGER homeScroll step than the rounding difference between the builds. If
 * that alone produces a comparable or bigger pixel diff, the residual is
 * quantisation and not a rendering change.
 *
 * Usage: node scripts/check-hero4-quant.mjs [dist]
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import puppeteer from "puppeteer-core";
import sharp from "sharp";

const CWD = process.cwd();
const DIST = process.argv[2] ?? "dist";
/** The cell that still differs is the EN one, so default to it. */
const LOCALE = process.argv[3] ?? "en";
const PORT = 4501;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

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

const srv = spawn(
  process.execPath,
  [
    `${CWD}/node_modules/vite/bin/vite.js`,
    "preview",
    "--port",
    String(PORT),
    "--strictPort",
    "--outDir",
    DIST,
  ],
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

/** Capture act2-080 at an absolute scrollY (or at the computed target). */
async function shot(y) {
  const page = await browser.newPage();
  try {
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    await page.goto(`http://localhost:${String(PORT)}/?cell=q#/`, {
      waitUntil: "domcontentloaded",
    });
    await page.evaluate(
      `localStorage.setItem('nns.theme.v2','light');localStorage.setItem('nns.locale.v2','${LOCALE}');`,
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await wait(3500);
    const geom = JSON.parse(
      await page.evaluate(`JSON.stringify((() => {
        const map = document.querySelector('.home-map');
        const track = document.querySelector('.home-band-track');
        const band = document.querySelector('.home-band');
        const start = track && band
          ? Math.max(0, track.offsetTop + track.offsetHeight - band.offsetHeight)
          : band ? band.offsetHeight : 0;
        const end = Math.max(start + 1, map.offsetTop + map.offsetHeight - window.innerHeight);
        return { start, end };
      })())`),
    );
    const target = y === null ? Math.round(geom.start + (geom.end - geom.start) * 0.8) : y;
    await page.evaluate(`window.scrollTo(0, ${String(target)})`);
    await wait(2600);
    await page.evaluate(`(() => {
      const canvas = document.querySelector('.stage canvas');
      const keep = canvas === null ? null : canvas.closest('.stage');
      for (const el of document.querySelectorAll('#root > *')) {
        if (el !== keep) el.style.opacity = '0';
      }
    })()`);
    await wait(250);
    /* A VIEWPORT shot, not an element shot: `elementHandle.screenshot()`
       calls scrollIntoViewIfNeeded and measurably scrolls the page (1512
       -> 2142 here) even for a `position: fixed` element whose box is
       already the viewport. It silently moved every capture this check
       depends on — and snapped the scrollY and scrollY+1 cases to the
       SAME place, which made a one-pixel step read as 0px of difference
       and the whole proof vacuous. */
    const el = await page.$(".stage canvas");
    const png = el === null ? null : await page.screenshot({ type: "png" });
    const hs = (target - geom.start) / (geom.end - geom.start);
    return { png, target, geom, hs };
  } finally {
    await page.close();
  }
}

async function diff(x, y) {
  const a = await sharp(x).removeAlpha().raw().toBuffer();
  const b = await sharp(y).removeAlpha().raw().toBuffer();
  let n = 0;
  let max = 0;
  for (let i = 0; i < a.length; i += 3) {
    const d = Math.max(
      Math.abs(a[i] - b[i]),
      Math.abs(a[i + 1] - b[i + 1]),
      Math.abs(a[i + 2] - b[i + 2]),
    );
    if (d > 0) {
      n += 1;
      if (d > max) max = d;
    }
  }
  return { n, max, total: a.length / 3 };
}

try {
  const base = await shot(null);
  const same = await shot(base.target);
  const plus1 = await shot(base.target + 1);
  const d0 = await diff(base.png, same.png);
  const d1 = await diff(base.png, plus1.png);
  console.log(
    `  start=${String(base.geom.start)} end=${String(base.geom.end)} ` +
      `target=${String(base.target)} homeScroll=${base.hs.toFixed(6)}`,
  );
  console.log(
    `  same scrollY twice            : ${String(d0.n)}/${String(d0.total)} px, max ${String(d0.max)}`,
  );
  console.log(
    `  scrollY +1 (homeScroll +${(plus1.hs - base.hs).toFixed(6)}): ` +
      `${String(d1.n)}/${String(d1.total)} px, max ${String(d1.max)}`,
  );
  console.log(
    `
  The cross-build residual at this cell was 6245-7942 px; a ONE-pixel
` +
      `  scroll step inside a single build moves ${String(d1.n)} px.`,
  );
} finally {
  await browser.close();
  srv.kill();
}
