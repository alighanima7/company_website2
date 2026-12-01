/**
 * Gate 4, verification step 2: headline legibility, measured on the frames
 * the browser actually paints.
 *
 * Gate 3's table was computed from the CLIP, against colours read out of the
 * stylesheet. That is what let the bug through: the numbers were right about
 * the video and wrong about the page, because `--heading` and `--ice` were
 * never pinned inside `.home-band` and the light theme resolved them to deep
 * teal over a night scene. So this measures the composited result instead.
 *
 * Method, per viewport x theme x locale:
 *   1. pin the clip, then step it across the loop;
 *   2. hide ONLY the h1 (visibility, so layout is untouched) and screenshot;
 *   3. take the p99 luminance inside the rect the h1 occupies - the
 *      brightest 1% of what the text has to sit on, i.e. the worst case;
 *   4. read the two line colours back from `getComputedStyle` (line 2 is a
 *      clipped gradient, so both of its stops are read from the gradient
 *      string rather than from `color`);
 *   5. report the WCAG contrast ratio of each against that worst-case
 *      background, over the worst frame of the loop.
 *
 * Usage: node scripts/check-hero4-contrast.mjs
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import puppeteer from "puppeteer-core";
import sharp from "sharp";

const CWD = process.cwd();
const PORT = 4451;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/* Frames across one forward pass of the ping-pong loop (8.0s total, 4.04s
   forward). Eight samples is enough to find the worst: the clip's ceiling
   brightens smoothly as the camera dollies. */
const TIMES = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4];
const MIN_RATIO = 4.5;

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

/** sRGB channel -> linear, per WCAG 2.x. */
function lin(c) {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}
const lum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (l1, l2) => (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);

function parseColour(css) {
  const m = /rgba?\(([^)]+)\)/.exec(css);
  if (m === null) return null;
  const parts = m[1].split(/[,\s/]+/).filter((x) => x !== "");
  return [Number(parts[0]), Number(parts[1]), Number(parts[2])];
}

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

try {
  const page = await browser.newPage();
  console.log(
    `  ${"viewport".padEnd(10)} ${"theme".padEnd(6)} ${"loc".padEnd(4)} ${"worst t".padEnd(8)} ` +
      `${"bg p99".padEnd(8)} ${"line1".padEnd(16)} ${"ratio".padEnd(7)} ` +
      `${"line2 stops".padEnd(24)} ${"ratio".padEnd(7)} verdict`,
  );
  for (const [w, h] of [
    [1440, 900],
    [390, 844],
  ]) {
    for (const theme of ["light", "dark"]) {
      for (const locale of ["ar", "en"]) {
        await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
        await page.goto(`http://localhost:${String(PORT)}/#/`, { waitUntil: "domcontentloaded" });
        await page.evaluate(
          `localStorage.setItem('nns.theme.v2','${theme}');localStorage.setItem('nns.locale.v2','${locale}');`,
        );
        await page.reload({ waitUntil: "domcontentloaded" });
        await wait(6000);

        /* The colours the browser resolved, not the ones the stylesheet
           asked for - that difference IS the Gate 3 bug. */
        const colours = await page.evaluate(
          "JSON.stringify((() => {" +
            " const h1 = document.querySelector('.band-copy h1');" +
            " if (h1 === null) return null;" +
            " const spans = h1.querySelectorAll('span');" +
            " const base = getComputedStyle(h1).color;" +
            " const out = { line1: base, stops: [] };" +
            " for (const sp of spans) {" +
            "   const cs = getComputedStyle(sp);" +
            "   const bg = cs.backgroundImage;" +
            "   if (bg && bg !== 'none') {" +
            "     const found = bg.match(/rgba?\\([^)]+\\)/g);" +
            "     if (found) out.stops = found;" +
            "   } else { out.line1 = cs.color; }" +
            " }" +
            " const r = h1.getBoundingClientRect();" +
            " return { ...out, rect: { x: r.x, y: r.y, w: r.width, h: r.height } };" +
            "})())",
        );
        const info = JSON.parse(colours);
        if (info === null || info.rect.w < 2) {
          console.log(
            `  ${`${String(w)}x${String(h)}`.padEnd(10)} ${theme.padEnd(6)} ${locale.padEnd(4)} ` +
              `(no headline at this viewport - skipped)`,
          );
          continue;
        }

        await page
          .waitForFunction(
            "(() => { const v = document.querySelector('.hero-plate video');" +
              " return v === null || v.readyState >= 2; })()",
            { timeout: 20000 },
          )
          .catch(() => undefined);
        /* Hide the TEXT only. `visibility` keeps the box, so the rect
           measured above is still exactly where the glyphs would be. */
        await page.evaluate(
          "(() => { const h1 = document.querySelector('.band-copy h1');" +
            " if (h1) h1.style.visibility = 'hidden'; })()",
        );

        /* `clip` takes x/y, not left/top - naming them left/top leaves x and
           y undefined and CDP rejects the call with a deserialise error. */
        const rect = {
          x: Math.max(0, Math.round(info.rect.x)),
          y: Math.max(0, Math.round(info.rect.y)),
          width: Math.max(1, Math.min(w, Math.round(info.rect.w))),
          height: Math.max(1, Math.min(h, Math.round(info.rect.h))),
        };

        let worstLum = -1;
        let worstT = 0;
        for (const t of TIMES) {
          await page.evaluate(
            `(() => { const v = document.querySelector('.hero-plate video');` +
              ` if (v) { v.pause(); v.currentTime = ${String(t)}; } })()`,
          );
          await page
            .waitForFunction(
              `(() => { const v = document.querySelector('.hero-plate video');` +
                ` return v === null || (!v.seeking && Math.abs(v.currentTime - ${String(t)}) < 0.05); })()`,
              { timeout: 8000 },
            )
            .catch(() => undefined);
          await wait(350);
          const png = await page.screenshot({ type: "png", clip: rect });
          const { data, info: meta } = await sharp(png)
            .removeAlpha()
            .raw()
            .toBuffer({ resolveWithObject: true });
          const lums = [];
          for (let i = 0; i < data.length; i += 3) {
            lums.push(lum(data[i], data[i + 1], data[i + 2]));
          }
          lums.sort((a, b) => a - b);
          const p99 = lums[Math.min(lums.length - 1, Math.floor(lums.length * 0.99))];
          void meta;
          if (p99 > worstLum) {
            worstLum = p99;
            worstT = t;
          }
        }

        const c1 = parseColour(info.line1);
        const l1 = c1 === null ? 1 : lum(c1[0], c1[1], c1[2]);
        const r1 = ratio(l1, worstLum);
        const stopCols = info.stops.map(parseColour).filter((x) => x !== null);
        const stopRatios = stopCols.map((c) => ratio(lum(c[0], c[1], c[2]), worstLum));
        const r2 = stopRatios.length === 0 ? NaN : Math.min(...stopRatios);
        const hex = (c) =>
          c === null
            ? "-"
            : `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
        const ok = r1 >= MIN_RATIO && (Number.isNaN(r2) || r2 >= MIN_RATIO);
        console.log(
          `  ${`${String(w)}x${String(h)}`.padEnd(10)} ${theme.padEnd(6)} ${locale.padEnd(4)} ` +
            `${worstT.toFixed(1).padEnd(8)} ${worstLum.toFixed(4).padEnd(8)} ` +
            `${hex(c1).padEnd(16)} ${`${r1.toFixed(2)}:1`.padEnd(7)} ` +
            `${stopCols.map(hex).join(" ").padEnd(24)} ${`${r2.toFixed(2)}:1`.padEnd(7)} ` +
            `${ok ? "PASS" : "FAIL"}`,
        );
        if (!ok)
          problems.push(
            `${String(w)}x${String(h)}/${theme}/${locale}: line1 ${r1.toFixed(2)}:1, ` +
              `line2 ${r2.toFixed(2)}:1 (need ${String(MIN_RATIO)}:1)`,
          );
      }
    }
  }
} finally {
  await browser.close();
  srv.kill();
}

console.log("");
if (problems.length === 0) {
  console.log(`  PASS - every headline line clears ${String(MIN_RATIO)}:1 on the worst frame`);
  process.exit(0);
}
console.log(`  ${String(problems.length)} problem(s):`);
for (const p of problems) console.log(`   - ${p}`);
process.exit(1);
