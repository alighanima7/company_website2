/**
 * Curtain edge study → build/hero-curtain2/<variant>/
 *
 * Captures the sheet's top edge at 80 / 60 / 40 / 20 % of the viewport and
 * fully covering, scrolling DOWN and back UP, and measures two things the
 * eye should not have to judge:
 *
 *   · cue-vs-emblem overlap in px² (the cue currently scrolls with the band
 *     and lands on the fixed mark);
 *   · how much of the rising sheet is EMPTY above its first content.
 *
 * Variants are applied as injected CSS/DOM at capture time — no source file
 * is touched, so these are proposals photographed on the real build.
 *
 * Usage: node scripts/shoot-curtain2.mjs [variant]
 *   current  what ships today
 *   edge     A: rounded corners + shadow above the edge + green hairline
 *   top      B1: content top-aligned in the sheet's leading 60lvh
 *   fade     B2: top-aligned + the sheet's foot fades into Act 2
 *   big      B3: top-aligned + BRAND.sub given a display treatment
 *   cue      C: the scroll cue fixed and faded on first scroll
 *   all      edge + top + cue together
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const ROOT = process.cwd();
const VARIANT = process.argv[2] ?? "current";
const OUT = join(ROOT, "build", "hero-curtain2", VARIANT);
const PORT = 4861;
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

/* ── The proposals, as plain CSS. Nothing here writes a transform from JS,
      uses backdrop-filter, filter: blur or mix-blend-mode. ───────────── */

const EDGE = `
  .home-intro {
    border-top: 1px solid rgba(63, 217, 127, 0.38);
    border-start-start-radius: 28px;
    border-start-end-radius: 28px;
  }
  /* The glow ABOVE the edge: a child of the sheet, parked just outside its
     top, so it travels with the sheet natively on the compositor and darkens
     the hero as the sheet approaches. A plain gradient - it samples nothing. */
  .home-intro::before {
    content: "";
    position: absolute;
    left: 0;
    right: 0;
    bottom: 100%;
    height: 180px;
    pointer-events: none;
    background: linear-gradient(to top, rgba(0, 0, 0, 0.55), rgba(0, 0, 0, 0));
  }
`;

const TOP = `
  .home-intro { align-content: start; }
`;

const FADE = `
  .home-intro { align-content: start; }
  /* The sheet's foot dissolves into Act 2 instead of ending on a hard line. */
  .home-intro::after {
    content: "";
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 46lvh;
    pointer-events: none;
    background: linear-gradient(to bottom, rgba(0,0,0,0), var(--bg));
    opacity: 0;
  }
`;

const BIG = `
  .home-intro { align-content: start; }
  .home-intro .sub {
    max-width: 22ch;
    font-size: clamp(22px, 4.4lvh, 54px);
    line-height: 1.22;
    margin-block: clamp(16px, 4lvh, 48px);
  }
`;

const CUE = `
  .scroll-cue {
    position: fixed;
    top: auto;
    bottom: 26px;
    inset-inline: 0;
    margin-inline: auto;
    width: max-content;
    transition: opacity 260ms ease;
  }
  .scroll-cue.cue-off { opacity: 0 !important; }
`;

/* The three layout proposals are shown ON TOP of the base treatment
   (rounded + glow edge, top-aligned content, fixed cue) so each is judged
   in the context it would actually ship in. */
const BASE = EDGE + TOP + CUE;
const CSS = {
  /* `shipped` injects NOTHING: once the treatment is in the source, the
     honest capture is the build itself. */
  shipped: "",
  current: "",
  base: BASE,
  fade: BASE + FADE,
  big: BASE + BIG,
  header: BASE,
};

/* B3: Act 2's own header moves up into the sheet's lower half. No new copy —
   HOME_MAP.kicker / h2 / lead and the STATS counters, relocated. */
const HEADER_DOM = `(() => {
  const block = document.querySelector('.home-map .copy-block');
  const sheet = document.querySelector('.home-intro');
  if (block === null || sheet === null) return 'no block';
  block.style.marginBlockStart = 'clamp(32px, 7lvh, 96px)';
  sheet.appendChild(block);
  return 'moved';
})()`;

const FULL = process.argv.includes("--full");
const VIEWPORTS = FULL
  ? [
      [1440, 900, "laptop"],
      [390, 844, "phone"],
    ]
  : [
      [1440, 900, "laptop"],
      [390, 844, "phone"],
    ];
/* Proposal shots use one theme/locale per viewport; the acceptance matrix
   (--full) walks both of each. */
const THEMES = FULL ? ["light", "dark"] : ["light"];
const LOCALES = FULL ? ["ar", "en"] : ["ar"];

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

const MEASURE = `(() => {
  const sheet = document.querySelector('.home-intro');
  const cue = document.querySelector('.scroll-cue');
  const hint = document.querySelector('.hero-hint');
  const sr = sheet.getBoundingClientRect();
  const cr = cue === null ? null : cue.getBoundingClientRect();
  const hit = window.__hero ? window.__hero.hit : null;
  const bb = window.__hero ? window.__hero.bbox() : null;
  const em = bb === null ? null : { l: bb.left, r: bb.right, t: bb.top, b: bb.bottom };
  let overlap = 0;
  const box = (el) => {
    if (el === null || em === null) return 0;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || parseFloat(cs.opacity) <= 0.02) return 0;
    const r = el.getBoundingClientRect();
    const ox = Math.min(r.right, em.r) - Math.max(r.left, em.l);
    const oy = Math.min(r.bottom, em.b) - Math.max(r.top, em.t);
    return ox > 0 && oy > 0 ? Math.round(ox * oy) : 0;
  };
  overlap = Math.max(box(cue), box(hint));
  /* How much of the sheet, from its own top edge, is empty before its first
     painted content? */
  let firstContent = null;
  for (const el of sheet.querySelectorAll('.eyebrow, .sub, .cta-row')) {
    const r = el.getBoundingClientRect();
    if (r.height < 1) continue;
    if (firstContent === null || r.top < firstContent) firstContent = r.top;
  }
  return {
    edgeY: Math.round(sr.top),
    blankPx: firstContent === null ? null : Math.round(firstContent - sr.top),
    cueTop: cr === null ? null : Math.round(cr.top),
    overlap,
  };
})()`;

try {
  await mkdir(OUT, { recursive: true });
  console.log(`  variant: ${VARIANT}`);
  console.log(
    `  ${"viewport".padEnd(8)} ${"theme".padEnd(6)} ${"loc".padEnd(4)} ${"dir".padEnd(5)} ` +
      `${"edge@".padEnd(7)} ${"edgeY".padEnd(7)} ${"blank".padEnd(7)} ${"cueTop".padEnd(7)} overlap px2`,
  );
  let worstOverlap = 0;
  let worstBlank = 0;
  for (const [w, h, vp] of VIEWPORTS) {
    for (const theme of THEMES) {
      for (const locale of LOCALES) {
        const page = await browser.newPage();
        try {
          await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
          await page.goto(`http://localhost:${String(PORT)}/?perf=1#/`, {
            waitUntil: "domcontentloaded",
          });
          await page.evaluate(
            `localStorage.setItem('nns.locale.v2','${locale}');localStorage.setItem('nns.theme.v2','${theme}');`,
          );
          await page.reload({ waitUntil: "domcontentloaded" });
          await page
            .waitForFunction("window.__hero !== undefined", { timeout: 30000 })
            .catch(() => undefined);
          await wait(4500);
          if ((CSS[VARIANT] ?? "") !== "") await page.addStyleTag({ content: CSS[VARIANT] });
          if (VARIANT === "header") await page.evaluate(HEADER_DOM);
          /* The cue variant also needs its one-shot class; a passive
             listener that only toggles a class is exactly what ships. */
          if ((CSS[VARIANT] ?? "").includes("cue-off")) {
            await page.evaluate(`(() => {
              const cue = document.querySelector('.scroll-cue');
              if (cue === null) return;
              const off = () => { cue.classList.add('cue-off'); };
              window.addEventListener('scroll', off, { passive: true, once: true });
            })()`);
          }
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
              const sheet = document.querySelector('.home-intro');
              const top = sheet.getBoundingClientRect().top + window.scrollY;
              return { top, E: sheet.offsetHeight - window.innerHeight };
            })())`),
          );
          const stops = [
            ["80%", Math.round(g.top - h * 0.8)],
            ["60%", Math.round(g.top - h * 0.6)],
            ["40%", Math.round(g.top - h * 0.4)],
            ["20%", Math.round(g.top - h * 0.2)],
            ["cover", Math.round(g.top + g.E / 2)],
          ];
          for (const [dir, list] of [
            ["down", stops],
            ["up", [...stops].reverse()],
          ]) {
            for (const [tag, y] of list) {
              await page.evaluate(`window.scrollTo(0, ${String(Math.max(0, y))})`);
              await wait(620);
              const m = JSON.parse(await page.evaluate(`JSON.stringify(${MEASURE})`));
              if (m.overlap > worstOverlap) worstOverlap = m.overlap;
              if (m.blankPx !== null && m.blankPx > worstBlank) worstBlank = m.blankPx;
              console.log(
                `  ${vp.padEnd(8)} ${theme.padEnd(6)} ${locale.padEnd(4)} ${dir.padEnd(5)} ` +
                  `${tag.padEnd(7)} ${String(m.edgeY).padEnd(7)} ${String(m.blankPx).padEnd(7)} ` +
                  `${String(m.cueTop).padEnd(7)} ${String(m.overlap)}`,
              );
              await page.screenshot({
                path: join(OUT, `${vp}-${theme}-${locale}-${dir}-${tag.replace("%", "")}.png`),
              });
            }
          }
        } finally {
          await page.close();
        }
      }
    }
  }
  console.log(`\n  worst cue/emblem overlap: ${String(worstOverlap)} px2`);
  console.log(`  worst blank band above the sheet's first content: ${String(worstBlank)} px`);
  console.log(`  frames in build/hero-curtain2/${VARIANT}/`);
} finally {
  await browser.close();
  srv.kill();
}
