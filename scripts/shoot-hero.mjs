/**
 * `npm run shoot:hero` — captures the Home hero and the scroll continuity
 * into build/hero-gate4/.
 *
 * Three sets:
 *   hero/      the band itself — both themes x both locales x desktop + phone
 *   runway/    the scroll-assembled emblem at p = 0, .25, .5, .75, .85 plus
 *              three frames through the release — the thing Gate 4 added,
 *              and the only way to see the assembly as a sequence.
 *   scroll/    band top -> band bottom edge -> Act 2 map in view -> back up,
 *              which is where a seam or a pop between the transparent-clear
 *              hero and the opaque-clear map would show.
 *
 * Runs the PRODUCTION build through `vite preview`, so what is captured is
 * what ships. With HERO_MEDIA=1 locally the plate plays the clip; with it off
 * the same script captures the CSS plate, which is what production renders.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import puppeteer from "puppeteer-core";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const PORT = 4326;
const BASE = `http://localhost:${PORT}`;
const OUT = join(ROOT, "build", "hero-gate4");

function findChrome() {
  const env = process.env.CHROME_PATH;
  if (env !== undefined && env !== "" && existsSync(env)) return env;
  const candidates =
    process.platform === "win32"
      ? [
          "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          `${process.env.LOCALAPPDATA ?? ""}\\Google\\Chrome\\Application\\chrome.exe`,
          "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
        ]
      : process.platform === "darwin"
        ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
        : ["/usr/bin/google-chrome", "/usr/bin/chromium"];
  const hit = candidates.find((c) => c !== "" && existsSync(c));
  if (hit === undefined) throw new Error("No Chrome/Edge found. Set CHROME_PATH.");
  return hit;
}

function startPreview() {
  if (!existsSync(join(ROOT, "dist", "index.html"))) {
    throw new Error("dist/ missing — run `npm run build` first.");
  }
  const child = spawn(
    process.execPath,
    [join(ROOT, "node_modules", "vite", "bin", "vite.js"), "preview", "--port", String(PORT), "--strictPort"],
    { cwd: ROOT, stdio: "pipe" },
  );
  child.stderr.on("data", (d) => process.stderr.write(String(d)));
  return child;
}

async function waitForServer() {
  const t0 = Date.now();
  while (Date.now() - t0 < 20000) {
    try {
      if ((await fetch(BASE + "/")).ok) return;
    } catch {
      /* wait */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("vite preview did not start");
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844 },
];
const THEMES = ["light", "dark"];
const LOCALES = ["ar", "en"];

const preview = startPreview();
let browser;
try {
  await waitForServer();
  browser = await puppeteer.launch({
    executablePath: findChrome(),
    headless: true,
    args: ["--headless=new", "--enable-unsafe-swiftshader", "--use-gl=angle", "--hide-scrollbars"],
  });
  await mkdir(join(OUT, "hero"), { recursive: true });
  await mkdir(join(OUT, "runway"), { recursive: true });
  await mkdir(join(OUT, "scroll"), { recursive: true });

  const page = await browser.newPage();
  const errors = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });

  async function open(vp, theme, locale) {
    await page.setViewport({ width: vp.width, height: vp.height, deviceScaleFactor: 1 });
    await page.goto(`${BASE}/#/`, { waitUntil: "domcontentloaded" });
    await page.evaluate(
      `localStorage.setItem('nns.theme.v2','${theme}');localStorage.setItem('nns.locale.v2','${locale}');`,
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await wait(6500); // GLB + first paint of the plate
  }

  /* ── Set 1: the hero ─────────────────────────────────────────────────── */
  console.log(`\n[1] hero  (theme x locale x viewport)`);
  for (const vp of VIEWPORTS) {
    for (const theme of THEMES) {
      for (const locale of LOCALES) {
        await open(vp, theme, locale);
        const name = `hero-${vp.name}-${theme}-${locale}.png`;
        await page.screenshot({ path: join(OUT, "hero", name) });
        const state = await page.evaluate(
          "JSON.stringify({ mode: document.querySelector('.hero-plate')?.dataset.mode, band: document.body.hasAttribute('data-hero-band') })",
        );
        console.log(`    ${name.padEnd(34)} ${state}`);
      }
    }
  }

  /* ── Set 2: the runway ───────────────────────────────────────
     The clip is PAUSED at a fixed frame first. The emblem is scaled by the
     platform's radius, which the camera dolly sweeps over a 21% range, so
     an unpinned sequence shows the dolly breathing on top of the assembly
     and the frames cannot be compared with each other. */
  console.log(`\n[2] runway  (p = 0 -> 1, assembly then release)`);
  const STOPS = [0, 0.25, 0.5, 0.75, 0.85, 0.9, 0.95, 1];
  for (const vp of VIEWPORTS) {
    for (const theme of THEMES) {
      for (const locale of LOCALES) {
        await open(vp, theme, locale);
        await page
          .waitForFunction(
            "(() => { const v = document.querySelector('.hero-plate video');" +
              " return v === null || v.readyState >= 2; })()",
            { timeout: 20000 },
          )
          .catch(() => undefined);
        await page.evaluate(
          "(() => { const v = document.querySelector('.hero-plate video');" +
            " if (v) { v.pause(); v.currentTime = 2; } })()",
        );
        await wait(700);
        for (const p of STOPS) {
          await page.evaluate(
            "(() => { const t = document.querySelector('.home-band-track');" +
              " const b = document.querySelector('.home-band'); if (!t || !b) return;" +
              ` window.scrollTo(0, Math.round((t.offsetHeight - b.offsetHeight) * ${String(p)})); })()`,
          );
          await wait(900);
          const tag = String(Math.round(p * 100)).padStart(3, "0");
          await page.screenshot({
            path: join(OUT, "runway", `${vp.name}-${theme}-${locale}-p${tag}.png`),
          });
        }
        console.log(`    ${vp.name}/${theme}/${locale}: ${String(STOPS.length)} frames`);
      }
    }
  }

  /* ── Set 3: scroll continuity ────────────────────────────────────────── */
  console.log(`\n[3] scroll continuity  (band -> edge -> Act 2 -> back)`);
  for (const vp of VIEWPORTS) {
    for (const theme of THEMES) {
      await open(vp, theme, "ar");
      const bandH = await page.evaluate(
        "document.querySelector('.home-band')?.offsetHeight ?? window.innerHeight",
      );
      const mapTop = await page.evaluate(
        "(document.querySelector('.home-map')?.getBoundingClientRect().top ?? 0) + window.scrollY",
      );
      const steps = [
        ["1-band-top", 0],
        ["2-band-edge", Math.round(bandH * 0.9)],
        ["3-act2-map", Math.round(mapTop + vp.height * 0.3)],
        ["4-back-up", 0],
      ];
      for (const [label, y] of steps) {
        await page.evaluate(`window.scrollTo(0, ${String(y)})`);
        await wait(2200);
        await page.screenshot({
          path: join(OUT, "scroll", `${vp.name}-${theme}-${label}.png`),
        });
      }
      console.log(`    ${vp.name}/${theme}: bandH=${String(bandH)} mapTop=${String(Math.round(mapTop))}`);
    }
  }

  await writeFile(
    join(OUT, "console-errors.txt"),
    errors.length === 0 ? "none\n" : errors.join("\n") + "\n",
  );
  console.log(`\n  console errors: ${String(errors.length)}`);
  console.log(`  written to build/hero-gate4/`);
} finally {
  await browser?.close();
  preview.kill();
}
