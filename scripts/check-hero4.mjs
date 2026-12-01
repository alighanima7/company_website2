/**
 * Gate 4 acceptance: the scroll-assembled hero.
 *
 * Six measurements, all against the production build:
 *
 *  1. EXPLOSION  - true-silhouette bbox and ribbon separation at p=0 vs p=1.
 *  2. DISJOINT   - the headline never touches the emblem, swept across p.
 *                  The fit is derived for the ASSEMBLED size, but the
 *                  explode scales and staggers on top of it, so the band's
 *                  worst case is mid-scrub, not at either end.
 *  3. RELEASE    - per frame during the release, the emblem's base against
 *                  the platform's ACTUAL on-screen position, read from the
 *                  plate's own transformed rect. The two are produced by
 *                  different machines (WebGL projection vs CSS transform);
 *                  this is the only thing that proves they share a clock.
 *  4. TOOLBAR    - a +/-100px viewport-height change mid-scrub must cause
 *                  no canvas resize and no anchor drift.
 *  5. SMOOTHNESS - long frames and p95 frame time across a scripted scrub.
 *  6. CLEARANCE  - with the iOS toolbar expanded the visible area is
 *                  SHORTER than 100lvh; the platform and the scroll cue
 *                  must still be inside it.
 *
 * Usage: node scripts/check-hero4.mjs
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import puppeteer from "puppeteer-core";

const CWD = process.cwd();
const PORT = 4431;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* Mirrors src/heroAnchor.ts. Duplicated on purpose: a check that imported
   the constants it is checking could not catch them being wrong. */
const FY_START = 0.7667;
const FY_END = 0.8104;
const FORWARD_SECONDS = 4.0417;
const FLOAT = 0.035;
const HOLD_FROM = 0.85;

function loopPhase(t) {
  const x = t / FORWARD_SECONDS;
  const u = 1 - Math.abs(1 - (x % 2));
  return u < 0 ? 0 : u > 1 ? 1 : u;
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

const problems = [];
const fail = (s) => problems.push(s);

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

/**
 * A FRESH page per cell.
 *
 * Reusing one page across viewports leaks state between cells: rotating
 * 390x844 -> 844x390 left the emblem measured at 28% of the band in one
 * locale and 49% in the other, where a cold load gives an identical 56%
 * for both. The scene is a single session-long canvas that survives a
 * same-document navigation, so the only way to be sure a cell measures
 * ITS OWN layout is to give it its own page.
 */
let current = null;
async function open(_ignored, w, h, locale, theme) {
  if (current !== null) await current.close();
  const page = await browser.newPage();
  current = page;
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  await page.goto(`http://localhost:${String(PORT)}/?perf=1#/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(
    `localStorage.setItem('nns.locale.v2','${locale}');localStorage.setItem('nns.theme.v2','${theme ?? "light"}');`,
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await page
    .waitForFunction("window.__hero !== undefined", { timeout: 30000 })
    .catch(() => undefined);
  await wait(3500);
  return page;
}

async function seek(page, p) {
  await page.evaluate(
    "(() => { const t = document.querySelector('.home-band-track');" +
      " const b = document.querySelector('.home-band'); if (!t || !b) return;" +
      ` window.scrollTo(0, Math.round((t.offsetHeight - b.offsetHeight) * ${String(p)})); })()`,
  );
  await wait(700);
}

const read = (page, expr) => page.evaluate(`JSON.stringify(${expr})`).then(JSON.parse);

/**
 * Freeze the clip at a known frame.
 *
 * The emblem is scaled by the platform radius, which the camera dolly
 * sweeps from rx 0.1815 to 0.2196 across the loop - a 21% range, so an
 * unpinned measurement swings about +/-10% depending on which frame the
 * video happens to be on. Every SIZE comparison here has to be against a
 * single frame or it is measuring the dolly, not the explosion.
 */
async function pinClip(page, t) {
  await page
    .waitForFunction(
      "(() => { const v = document.querySelector('.hero-plate video');" +
        " return v === null || v.readyState >= 2; })()",
      { timeout: 20000 },
    )
    .catch(() => undefined);
  await page.evaluate(
    `(() => { const v = document.querySelector('.hero-plate video');` +
      ` if (v) { v.pause(); v.currentTime = ${String(t)}; } })()`,
  );
  await page
    .waitForFunction(
      `(() => { const v = document.querySelector('.hero-plate video');` +
        ` return v === null || (!v.seeking && Math.abs(v.currentTime - ${String(t)}) < 0.05); })()`,
      { timeout: 10000 },
    )
    .catch(() => undefined);
  await wait(500);
}

/* The assembled state is p = HOLD_FROM, NOT p = 1. At p = 1 the release
   has slid the emblem a full band height off the top of the screen, where
   its projection is distorted by the frustum edge and its bbox means
   nothing - measuring "assembled" there over-read the emblem at 67% of
   the band when it is really 47%. */
const ASSEMBLED_P = HOLD_FROM;

const SEP = (c) =>
  c === null || c === undefined || c.root1 === undefined || c.root3 === undefined
    ? NaN
    : Math.hypot(c.root1.x - c.root3.x, c.root1.y - c.root3.y);

try {
  let page = await browser.newPage();

  /* ----- 1 - EXPLOSION ------------------------------------------------ */
  console.log("1 - EXPLOSION  true silhouette, p=0 vs p=1");
  console.log(
    `  ${"viewport".padEnd(10)} ${"loc".padEnd(4)} ${"w@p0".padEnd(6)} ${"w@p1".padEnd(6)} ` +
      `${"growth".padEnd(8)} ${"sep@p0".padEnd(7)} ${"sep@p1".padEnd(7)} ${"dSep".padEnd(6)} verdict`,
  );
  for (const [w, h, minGrowth, minSep] of [
    [1440, 900, 0.3, 60],
    [390, 844, 0.15, 35],
  ]) {
    for (const locale of ["ar", "en"]) {
      page = await open(page, w, h, locale);
      await pinClip(page, 2);
      await seek(page, 0);
      const a = await read(page, "({ b: window.__hero.bbox(), c: window.__hero.partCentres() })");
      await seek(page, ASSEMBLED_P);
      const b = await read(page, "({ b: window.__hero.bbox(), c: window.__hero.partCentres() })");
      const growth = a.b.width / b.b.width - 1;
      /* The plan threshold is on ABSOLUTE separation at p=0, but the four
         ribbons are authored at different heights, so they sit 125-150px
         apart even fully assembled - an absolute figure flatters the
         explosion. dSep (how much the separation actually GREW) is the
         honest number, and it is what gates here. */
      const dSep = SEP(a.c) - SEP(b.c);
      const absSep = SEP(a.c);
      void absSep;
      const ok = growth >= minGrowth && dSep >= minSep;
      console.log(
        `  ${`${String(w)}x${String(h)}`.padEnd(10)} ${locale.padEnd(4)} ` +
          `${a.b.width.toFixed(0).padEnd(6)} ${b.b.width.toFixed(0).padEnd(6)} ` +
          `${`${(growth * 100).toFixed(1)}%`.padEnd(8)} ${SEP(a.c).toFixed(0).padEnd(7)} ` +
          `${SEP(b.c).toFixed(0).padEnd(7)} ${dSep.toFixed(0).padEnd(6)} ${ok ? "PASS" : "FAIL"}`,
      );
      if (!ok)
        fail(
          `explosion ${String(w)}x${String(h)}/${locale}: growth ${(growth * 100).toFixed(1)}% ` +
            `(need ${String(minGrowth * 100)}%), dSep ${dSep.toFixed(0)}px (need ${String(minSep)})`,
        );
    }
  }

  /* ----- 2 - DISJOINT across the whole scrub -------------------------- */
  console.log("\n2 - DISJOINT  headline bottom vs emblem top, swept across p");
  console.log(
    `  ${"viewport".padEnd(10)} ${"loc".padEnd(4)} ${"copyBot%".padEnd(9)} ` +
      `${"worst gap".padEnd(10)} ${"at p".padEnd(6)} ${"max h%".padEnd(8)} ${"h@p1 %".padEnd(8)} verdict`,
  );
  for (const [w, h] of [
    [1920, 1080],
    [1440, 900],
    [1366, 768],
    [1024, 768],
    [390, 844],
    [844, 390],
  ]) {
    for (const locale of ["ar", "en"]) {
      page = await open(page, w, h, locale);
      await pinClip(page, 2);
      let worst = Infinity;
      let worstP = 0;
      let maxH = 0;
      let endH = 0;
      let copyBot = 0;
      /* Swept only to HOLD_FROM: past it the release is carrying the
         emblem off the top of the screen and "overlap" stops meaning
         anything. */
      for (let i = 0; i <= 10; i += 1) {
        const p = (i / 10) * ASSEMBLED_P;
        await seek(page, p);
        const s = await read(
          page,
          "(() => { const bb = window.__hero.bbox(); const c = document.querySelector('.band-copy');" +
            " const r = c === null ? null : c.getBoundingClientRect();" +
            " const o = c === null ? 0 : parseFloat(getComputedStyle(c).opacity);" +
            " return { top: bb === null ? null : bb.top, h: bb === null ? 0 : bb.height," +
            " copyBottom: r === null ? 0 : r.bottom, op: o }; })()",
        );
        if (s.top === null) continue;
        if (s.h > maxH) maxH = s.h;
        endH = s.h;
        if (s.op > 0.02) copyBot = Math.max(copyBot, s.copyBottom);
        /* A faded headline cannot overlap anything the eye can see, so the
           gap is only meaningful while it is actually painted. */
        const gap = s.op < 0.02 ? Infinity : s.top - s.copyBottom;
        if (gap < worst) {
          worst = gap;
          worstP = p;
        }
      }
      const ok = worst >= 0;
      console.log(
        `  ${`${String(w)}x${String(h)}`.padEnd(10)} ${locale.padEnd(4)} ` +
          `${`${((copyBot / h) * 100).toFixed(1)}%`.padEnd(9)} ` +
          `${(worst === Infinity ? "n/a" : worst.toFixed(0)).padEnd(10)} ${worstP.toFixed(1).padEnd(6)} ` +
          `${`${((maxH / h) * 100).toFixed(1)}%`.padEnd(8)} ${`${((endH / h) * 100).toFixed(1)}%`.padEnd(8)} ` +
          `${ok ? "PASS" : "FAIL"}`,
      );
      if (!ok)
        fail(
          `overlap ${String(w)}x${String(h)}/${locale}: headline over emblem by ` +
            `${(-worst).toFixed(0)}px at p=${worstP.toFixed(1)}`,
        );
    }
  }

  /* ----- 3 - RELEASE LOCK --------------------------------------------- */
  console.log("\n3 - RELEASE LOCK  emblem base vs the platform's real on-screen Y");
  console.log(
    `  ${"viewport".padEnd(10)} ${"input".padEnd(7)} ${"frames".padEnd(7)} ` +
      `${"max slip".padEnd(9)} ${"p95".padEnd(7)} ${"limit".padEnd(10)} ${"M2 max".padEnd(8)} verdict`,
  );
  for (const [w, h, touch, maxLim, p95Lim] of [
    [1440, 900, false, 2, 1],
    [390, 844, true, 4, 2],
  ]) {
    page = await open(page, w, h, "ar");
    await pinClip(page, 2);
    if (touch) await page.emulate({ viewport: { width: w, height: h, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, userAgent: await browser.userAgent() });
    await seek(page, HOLD_FROM - 0.02);
    /* Scrub the release in rAF-sized steps, sampling INSIDE the frame so
       the plate's transform and the emblem's projection are read from the
       same painted state. */
    const samples = await page.evaluate(
      `(async () => {
         const track = document.querySelector('.home-band-track');
         const band = document.querySelector('.home-band');
         const plate = document.querySelector('.hero-plate');
         const runway = track.offsetHeight - band.offsetHeight;
         const out = [];
         const from = ${String(HOLD_FROM)} * runway;
         const to = runway;
         const STEPS = 60;
         for (let i = 0; i <= STEPS; i += 1) {
           window.scrollTo(0, Math.round(from + ((to - from) * i) / STEPS));
           await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
           const bb = window.__hero.bbox();
           const bn = window.__hero.band();
           if (bb === null || plate === null) continue;
           const pr = plate.getBoundingClientRect();
           const br = band.getBoundingClientRect();
           out.push({
             rel: bn.release,
             phase: bn.phase,
             baseY: bb.baseY,
             plateTop: pr.top,
             plateH: pr.height,
             bandTop: br.top,
             bandH: band.offsetHeight,
           });
         }
         return JSON.stringify(out);
       })()`,
    );
    const rows = JSON.parse(samples).filter((r) => r.rel > 0 && r.rel < 1);
    const slips = [];
    const m2 = [];
    for (const r of rows) {
      const fy = FY_START + (FY_END - FY_START) * r.phase;
      /* Where the platform actually IS: the plate's own transformed rect. */
      const platformY = r.plateTop + fy * r.plateH;
      slips.push(Math.abs(r.baseY - (platformY - FLOAT * r.bandH)));
      /* Metric 2 - informational: did the DOM write actually land? The
         plate is `fixed; top: 0`, so its rendered top IS its translateY,
         and the runway commanded exactly `-release * bandH`. The sticky
         band deliberately does NOT move with the plate - that is the
         whole point of the slide - so comparing the two, as the plan's
         wording suggested, would measure the intended offset rather than
         an error. */
      void r.bandTop;
      m2.push(Math.abs(r.plateTop - -(r.rel * r.bandH)));
    }
    slips.sort((a, b) => a - b);
    const max = slips.length === 0 ? NaN : slips[slips.length - 1];
    const p95 = slips.length === 0 ? NaN : slips[Math.min(slips.length - 1, Math.floor(slips.length * 0.95))];
    const ok = max <= maxLim && p95 <= p95Lim;
    console.log(
      `  ${`${String(w)}x${String(h)}`.padEnd(10)} ${(touch ? "touch" : "mouse").padEnd(7)} ` +
        `${String(rows.length).padEnd(7)} ${max.toFixed(2).padEnd(9)} ${p95.toFixed(2).padEnd(7)} ` +
        `${`${String(maxLim)}/${String(p95Lim)}px`.padEnd(10)} ` +
        `${(m2.length === 0 ? NaN : Math.max(...m2)).toFixed(1).padEnd(8)} ${ok ? "PASS" : "FAIL"}`,
    );
    if (!ok)
      fail(
        `release lock ${String(w)}x${String(h)}: max ${max.toFixed(2)}px (limit ${String(maxLim)}), ` +
          `p95 ${p95.toFixed(2)}px (limit ${String(p95Lim)})`,
      );
  }

  /* ----- 4 - TOOLBAR RESIZE MID-SCRUB ---------------------------------
     NOT `setViewport`. An iOS toolbar sliding changes `innerHeight`,
     `visualViewport.height`, `svh` and `dvh` - it does NOT change `lvh`,
     which is defined as the viewport with the browser UI retracted.
     `setViewport` changes ALL of them, `lvh` included, so it models a
     user dragging a desktop window, not a toolbar sliding: the canvas is
     SUPPOSED to resize for that. Measured that way this reported 83px of
     drift and 2 setSize events and was simply asking the wrong question.
     Stubbing `innerHeight` and firing `resize` exercises exactly the code
     paths a toolbar slide touches, with `lvh` held fixed. */
  console.log("\n4 - TOOLBAR  +/-100px innerHeight change mid-scrub (lvh held)");
  console.log(
    `  ${"viewport".padEnd(10)} ${"step".padEnd(12)} ${"baseY".padEnd(9)} ${"drift".padEnd(8)} ` +
      `${"setSize".padEnd(8)} ${"cssResize".padEnd(10)} ${"drawBuf".padEnd(8)} verdict`,
  );
  for (const [w, h] of [
    [390, 844],
    [844, 390],
  ]) {
    page = await open(page, w, h, "ar");
    /* Pin the clip. The platform dollies across the loop, so an unpinned
       before/after 900ms apart reads up to ~20px of ordinary camera
       movement as "drift". */
    await pinClip(page, 2);
    await seek(page, 0.5);
    const before = await read(page, "window.__hero.bbox()");
    /* The timeline ring is the source of truth for resize events; stats()
       does not aggregate them, so count the event lines directly. */
    const RESIZE_RE = "^canvas (setSize|cssResize|css|drawingBuffer)$";
    const counts = () =>
      read(
        page,
        `(() => { const t = window.__timeline; if (!t) return null;` +
          ` return { all: t.count(${JSON.stringify(RESIZE_RE)}),` +
          ` size: t.count("^canvas setSize"), css: t.count("^canvas css"),` +
          ` buf: t.count("^canvas drawingBuffer") }; })()`,
      );
    const t0 = await counts();
    for (const [label, dh] of [
      ["shrink -100", -100],
      ["grow +100", 100],
    ]) {
      await page.evaluate(`(() => {
        if (window.__realInnerHeight === undefined) {
          window.__realInnerHeight = window.innerHeight;
        }
        Object.defineProperty(window, 'innerHeight', {
          configurable: true,
          get: () => ${String(h + dh)},
        });
        window.dispatchEvent(new Event('resize'));
      })()`);
      await wait(900);
      const after = await read(page, "window.__hero.bbox()");
      const why =
        after !== null
          ? ""
          : await read(
              page,
              "(() => { const b = window.__hero ? window.__hero.band() : null;" +
                " return b === null ? 'no __hero' : ('visible=' + b.visible + ' release=' +" +
                " b.release.toFixed(2) + ' plateOpacity=' + b.plateOpacity.toFixed(2) +" +
                " ' p=' + b.p.toFixed(2)); })()",
            );
      const t1 = await counts();
      const drift = after === null ? NaN : Math.abs(after.baseY - before.baseY);
      const sizeEv = (t1?.size ?? 0) - (t0?.size ?? 0);
      const cssEv = (t1?.css ?? 0) - (t0?.css ?? 0);
      const bufEv = (t1?.buf ?? 0) - (t0?.buf ?? 0);
      const ok = drift < 2 && sizeEv === 0 && cssEv === 0 && bufEv === 0;
      console.log(
        `  ${`${String(w)}x${String(h)}`.padEnd(10)} ${label.padEnd(12)} ` +
          `${(after === null ? "-" : after.baseY.toFixed(1)).padEnd(9)} ${drift.toFixed(2).padEnd(8)} ` +
          `${String(sizeEv).padEnd(8)} ${String(cssEv).padEnd(10)} ${String(bufEv).padEnd(8)} ` +
          `${ok ? "PASS" : "FAIL"}${why === "" ? "" : `  (${why})`}`,
      );
      if (!ok)
        fail(
          `toolbar ${String(w)}x${String(h)} ${label}: drift ${drift.toFixed(2)}px, ` +
            `resize events ${String(sizeEv)}/${String(cssEv)}/${String(bufEv)}`,
        );
      /* Restore by REDEFINING, not by `delete`. Deleting the shadowing
         own property left `window.innerHeight` undefined rather than
         falling back to the real accessor, which made homeScroll's
         `end` NaN, then the camera matrix NaN, then every projected
         vertex NaN - so bbox() found no finite point and returned
         null. That was the harness breaking the page, not the page. */
      await page.evaluate(`(() => {
        const real = window.__realInnerHeight;
        Object.defineProperty(window, 'innerHeight', {
          configurable: true,
          get: () => real,
        });
        window.dispatchEvent(new Event('resize'));
      })()`);
      await wait(600);
    }
  }

  /* ----- 5 - SMOOTHNESS ----------------------------------------------- */
  console.log("\n5 - SMOOTHNESS  scripted scrub of the whole runway");
  console.log(
    `  ${"viewport".padEnd(10)} ${"frames".padEnd(7)} ${"p50".padEnd(7)} ${"p95".padEnd(7)} ` +
      `${"max".padEnd(7)} ${">33ms".padEnd(7)} ${"long".padEnd(6)} dropouts`,
  );
  for (const [w, h] of [
    [1440, 900],
    [390, 844],
  ]) {
    page = await open(page, w, h, "ar");
    const stats = await page.evaluate(
      `(async () => {
         const track = document.querySelector('.home-band-track');
         const band = document.querySelector('.home-band');
         const runway = track.offsetHeight - band.offsetHeight;
         window.scrollTo(0, 0);
         await new Promise((r) => setTimeout(r, 600));
         const times = [];
         let last = performance.now();
         const STEPS = 150;
         for (let i = 0; i <= STEPS; i += 1) {
           window.scrollTo(0, Math.round((runway * i) / STEPS));
           await new Promise((r) => requestAnimationFrame(r));
           const now = performance.now();
           times.push(now - last);
           last = now;
         }
         const s = window.__timeline ? window.__timeline.stats() : {};
         return JSON.stringify({ times, dropouts: s.dropouts ?? 0, longTasks: s.longTasks ?? 0 });
       })()`,
    );
    const { times, dropouts } = JSON.parse(stats);
    const t = times.slice(2).sort((a, b) => a - b);
    const q = (f) => t[Math.min(t.length - 1, Math.floor(t.length * f))];
    const over33 = t.filter((x) => x > 33).length;
    console.log(
      `  ${`${String(w)}x${String(h)}`.padEnd(10)} ${String(t.length).padEnd(7)} ` +
        `${q(0.5).toFixed(1).padEnd(7)} ${q(0.95).toFixed(1).padEnd(7)} ${t[t.length - 1].toFixed(1).padEnd(7)} ` +
        `${`${((over33 / t.length) * 100).toFixed(1)}%`.padEnd(7)} ${String(over33).padEnd(6)} ${String(dropouts)}`,
    );
  }

  /* ----- 6 - TOOLBAR-EXPANDED CLEARANCE ------------------------------- */
  console.log("\n6 - CLEARANCE  platform + scroll cue inside a toolbar-shrunk visible area");
  console.log(
    `  ${"viewport".padEnd(10)} ${"lvh".padEnd(6)} ${"visible".padEnd(8)} ${"platform".padEnd(9)} ` +
      `${"clear".padEnd(7)} ${"cue top".padEnd(8)} ${"cue clear".padEnd(10)} verdict`,
  );
  for (const [w, h, toolbar] of [
    [390, 844, 90],
    [844, 390, 60],
  ]) {
    page = await open(page, w, h, "ar");
    await seek(page, 0.5);
    const s = await read(
      page,
      "(() => { const bd = document.querySelector('.home-band');" +
        " const cue = document.querySelector('.scroll-cue');" +
        " const bb = window.__hero.bbox();" +
        " const cr = cue === null ? null : cue.getBoundingClientRect();" +
        " const vis = cue === null ? false : getComputedStyle(cue).display !== 'none';" +
        " return { band: bd === null ? 0 : bd.offsetHeight, baseY: bb === null ? 0 : bb.baseY," +
        " cueTop: cr === null ? null : cr.top, cueVisible: vis }; })()",
    );
    const visible = h - toolbar;
    const platform = (FY_START + FY_END) / 2 * s.band;
    const clear = visible - platform;
    const cueClear = s.cueVisible && s.cueTop !== null ? visible - s.cueTop : null;
    const ok = clear > 0 && (cueClear === null || cueClear > 0);
    console.log(
      `  ${`${String(w)}x${String(h)}`.padEnd(10)} ${String(s.band).padEnd(6)} ${String(visible).padEnd(8)} ` +
        `${platform.toFixed(0).padEnd(9)} ${clear.toFixed(0).padEnd(7)} ` +
        `${(s.cueVisible && s.cueTop !== null ? s.cueTop.toFixed(0) : "hidden").padEnd(8)} ` +
        `${(cueClear === null ? "n/a" : cueClear.toFixed(0)).padEnd(10)} ${ok ? "PASS" : "FAIL"}`,
    );
    if (!ok) fail(`clearance ${String(w)}x${String(h)}: platform clear ${clear.toFixed(0)}px, cue clear ${String(cueClear)}`);
  }
} finally {
  await browser.close();
  srv.kill();
}

console.log("");
if (problems.length === 0) {
  console.log("  PASS - Gate 4 acceptance");
  process.exit(0);
}
console.log(`  ${String(problems.length)} problem(s):`);
for (const p of problems) console.log(`   - ${p}`);
process.exit(1);
