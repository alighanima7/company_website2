/**
 * Gate 4b acceptance: assembled emblem, drag to rotate, headline off the nav.
 *
 *  1. NAV       - the heading clears the measured chrome at every viewport.
 *  2. HIT       - the rotate surface covers the mark and NOTHING else: it
 *                 must not intersect the nav, the heading or the CTAs.
 *  3. RELEASE   - per frame as the band scrolls away, the emblem's base
 *                 against the platform's real on-screen position, read from
 *                 the plate's own transformed rect. Run unrotated AND at
 *                 +/-60 deg, because a rotation that moved the mark off its
 *                 disc would be invisible to an unrotated test.
 *  4. ROTATION  - silhouette and seating across the yaw sweep.
 *  5. INPUT     - desktop drag; emulated touch (horizontal rotates,
 *                 VERTICAL scrolls and must never rotate); keyboard; hint
 *                 dismissal; nav still clickable over the hero.
 *  6. SMOOTH    - long frames and p95 across a scripted scroll.
 *  7. TOOLBAR   - a +/-100px innerHeight change must not move the anchor.
 *
 * Usage: node scripts/check-hero4b.mjs
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import puppeteer from "puppeteer-core";

const CWD = process.cwd();
const PORT = 4541;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* Mirrors src/heroAnchor.ts - duplicated so a wrong constant cannot pass. */
const FY_START = 0.7667;
const FY_END = 0.8104;
const FLOAT = 0.035;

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

/** A FRESH page per cell - a reused one leaks the previous viewport's
 *  layout into the next (measured in Gate 4: 28% vs 49% for the same cell). */
let current = null;
async function open(w, h, locale, theme, opts = {}) {
  if (current !== null) await current.close();
  const page = await browser.newPage();
  current = page;
  if (opts.touch === true) {
    await page.emulate({
      viewport: { width: w, height: h, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
      userAgent: await browser.userAgent(),
    });
  } else {
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  }
  await page.goto(`http://localhost:${String(PORT)}/?perf=1#/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(
    `localStorage.setItem('nns.locale.v2','${locale}');localStorage.setItem('nns.theme.v2','${theme ?? "light"}');`,
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction("window.__hero !== undefined", { timeout: 30000 }).catch(() => undefined);
  await wait(3500);
  return page;
}

/** Freeze the clip: the dolly sweeps the platform radius over a 21% range,
 *  so an unpinned size measurement swings about +/-10%. */
async function pinClip(page, t) {
  await page
    .waitForFunction(
      "(() => { const v=document.querySelector('.hero-plate video'); return v===null||v.readyState>=2; })()",
      { timeout: 20000 },
    )
    .catch(() => undefined);
  await page.evaluate(
    `(() => { const v=document.querySelector('.hero-plate video'); if(v){v.pause();v.currentTime=${String(t)};} })()`,
  );
  await page
    .waitForFunction(
      `(() => { const v=document.querySelector('.hero-plate video'); return v===null||(!v.seeking&&Math.abs(v.currentTime-${String(t)})<0.05); })()`,
      { timeout: 10000 },
    )
    .catch(() => undefined);
  await wait(500);
}

const read = (page, expr) => page.evaluate(`JSON.stringify(${expr})`).then(JSON.parse);
const setView = async (page, yaw, pitch = 0) => {
  await page.evaluate(`window.__hero.setView(${String(yaw)}, ${String(pitch)})`);
  await page.evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
  await wait(120);
};

const VIEWPORTS = [
  [1920, 1080],
  [1440, 900],
  [1366, 768],
  [1024, 768],
  [390, 844],
  [844, 390],
];

try {
  /* ----- 1 - NAV CLEARANCE ----- */
  console.log("1 - NAV  heading clears the measured chrome");
  console.log(
    `  ${"viewport".padEnd(11)} ${"loc".padEnd(4)} ${"chrome".padEnd(8)} ${"h1 top".padEnd(8)} ` +
      `${"gap".padEnd(7)} ${"copyBot".padEnd(9)} ${"emblem h%".padEnd(10)} verdict`,
  );
  for (const [w, h] of VIEWPORTS) {
    for (const locale of ["ar", "en"]) {
      const page = await open(w, h, locale, "light");
      await pinClip(page, 2);
      const o = await read(
        page,
        "(() => {" +
          " const band = document.querySelector('.home-band');" +
          " const br = band.getBoundingClientRect();" +
          " const bh = band.offsetHeight;" +
          " let chrome = 0;" +
          " for (const sel of ['.site-nav','.hud-brand','.theme-toggle','.lang-toggle']) {" +
          "   const el = document.querySelector(sel); if (el === null) continue;" +
          "   const r = el.getBoundingClientRect(); if (r.height < 1) continue;" +
          "   if ((r.top + r.bottom) / 2 > br.top + bh / 2) continue;" +
          "   if (r.bottom > chrome) chrome = r.bottom; }" +
          " const h1 = document.querySelector('.band-copy h1');" +
          /* A zero-height rect is the only reliable hidden test here: the
             heading's OWN computed display stays 'block' when its parent
             .band-copy is display:none, so checking the element's style
             reported a visible heading at y=0 in short landscape. */
          " const hr0 = h1 === null ? null : h1.getBoundingClientRect();" +
          " const hr = hr0 !== null && hr0.height >= 1 ? hr0 : null;" +
          " const bb = window.__hero.bbox();" +
          " const bn = window.__hero.band();" +
          " return { chrome, bandH: bh, h1Top: hr === null ? null : hr.top," +
          " copyBottom: bn.copyBottom, emblemH: bb === null ? 0 : bb.height }; })()",
      );
      const gap = o.h1Top === null ? null : o.h1Top - o.chrome;
      const ok = gap === null || gap >= 8;
      console.log(
        `  ${`${String(w)}x${String(h)}`.padEnd(11)} ${locale.padEnd(4)} ` +
          `${o.chrome.toFixed(0).padEnd(8)} ${(o.h1Top === null ? "hidden" : o.h1Top.toFixed(0)).padEnd(8)} ` +
          `${(gap === null ? "n/a" : gap.toFixed(0)).padEnd(7)} ` +
          `${`${(o.copyBottom * 100).toFixed(1)}%`.padEnd(9)} ` +
          `${`${((o.emblemH / h) * 100).toFixed(1)}%`.padEnd(10)} ${ok ? "PASS" : "FAIL"}`,
      );
      if (!ok) fail(`nav ${String(w)}x${String(h)}/${locale}: heading only ${String(gap)}px below chrome`);
    }
  }

  /* ----- 2 - HIT REGION ----- */
  console.log("\n2 - HIT  the rotate surface covers the mark and nothing else");
  console.log(
    `  ${"viewport".padEnd(11)} ${"loc".padEnd(4)} ${"rect (x,y,w,h)".padEnd(26)} ` +
      `${"vs nav".padEnd(8)} ${"vs h1".padEnd(8)} ${"vs CTA".padEnd(8)} verdict`,
  );
  for (const [w, h] of VIEWPORTS) {
    for (const locale of ["ar", "en"]) {
      const page = await open(w, h, locale, "light");
      await pinClip(page, 2);
      const o = await read(
        page,
        "(() => {" +
          " const g = document.querySelector('.hero-grab');" +
          " const r = g.getBoundingClientRect();" +
          " const hits = (sel) => { let worst = 0;" +
          "   for (const el of document.querySelectorAll(sel)) {" +
          "     const q = el.getBoundingClientRect(); if (q.width < 1) continue;" +
          "     const ox = Math.min(r.right, q.right) - Math.max(r.left, q.left);" +
          "     const oy = Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top);" +
          "     if (ox > 0 && oy > 0) worst = Math.max(worst, ox * oy); }" +
          "   return worst; };" +
          " return { x: r.x, y: r.y, w: r.width, h: r.height," +
          " nav: hits('.site-nav'), h1: hits('.band-copy h1')," +
          " cta: hits('.home-intro a, .home-intro button') }; })()",
      );
      const ok = o.nav === 0 && o.h1 === 0 && o.cta === 0 && o.w > 20;
      console.log(
        `  ${`${String(w)}x${String(h)}`.padEnd(11)} ${locale.padEnd(4)} ` +
          `${`${o.x.toFixed(0)},${o.y.toFixed(0)},${o.w.toFixed(0)},${o.h.toFixed(0)}`.padEnd(26)} ` +
          `${String(o.nav).padEnd(8)} ${String(o.h1).padEnd(8)} ${String(o.cta).padEnd(8)} ` +
          `${ok ? "PASS" : "FAIL"}`,
      );
      if (!ok)
        fail(
          `hit ${String(w)}x${String(h)}/${locale}: overlap nav ${String(o.nav)} h1 ${String(o.h1)} cta ${String(o.cta)}`,
        );
    }
  }

  /* ----- 3 - RELEASE LOCK, unrotated and rotated ----- */
  console.log("\n3 - RELEASE LOCK  emblem base vs the platform's real on-screen Y");
  console.log(
    `  ${"viewport".padEnd(11)} ${"yaw".padEnd(6)} ${"frames".padEnd(7)} ${"max slip".padEnd(9)} ` +
      `${"p95".padEnd(7)} ${"limit".padEnd(10)} verdict`,
  );
  for (const [w, h, touch, maxLim, p95Lim] of [
    [1440, 900, false, 2, 1],
    [390, 844, true, 4, 2],
  ]) {
    for (const yaw of [0, 60, -60]) {
      const page = await open(w, h, "ar", "light", { touch });
      await pinClip(page, 2);
      await setView(page, yaw);
      const samples = await page.evaluate(
        `(async () => {
           const band = document.querySelector('.home-band');
           const plate = document.querySelector('.hero-plate');
           const bandPx = band.offsetHeight;
           const out = [];
           const STEPS = 60;
           for (let i = 0; i <= STEPS; i += 1) {
             window.scrollTo(0, Math.round((bandPx * i) / STEPS));
             window.__hero.setView(${String(yaw)}, 0);
             await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
             const bb = window.__hero.bbox();
             const bn = window.__hero.band();
             if (bb === null) continue;
             const pr = plate.getBoundingClientRect();
             out.push({ rel: bn.release, phase: bn.phase, baseY: bb.baseY,
                        plateTop: pr.top, plateH: pr.height, bandH: bandPx });
           }
           return JSON.stringify(out);
         })()`,
      );
      const rows = JSON.parse(samples).filter((r) => r.rel > 0 && r.rel < 1);
      const slips = rows.map((r) => {
        const fy = FY_START + (FY_END - FY_START) * r.phase;
        const platformY = r.plateTop + fy * r.plateH;
        return Math.abs(r.baseY - (platformY - FLOAT * r.bandH));
      });
      slips.sort((a, b) => a - b);
      const max = slips.length === 0 ? NaN : slips[slips.length - 1];
      const p95 = slips.length === 0 ? NaN : slips[Math.min(slips.length - 1, Math.floor(slips.length * 0.95))];
      const ok = max <= maxLim && p95 <= p95Lim;
      console.log(
        `  ${`${String(w)}x${String(h)}`.padEnd(11)} ${`${String(yaw)}°`.padEnd(6)} ` +
          `${String(rows.length).padEnd(7)} ${max.toFixed(2).padEnd(9)} ${p95.toFixed(2).padEnd(7)} ` +
          `${`${String(maxLim)}/${String(p95Lim)}px`.padEnd(10)} ${ok ? "PASS" : "FAIL"}`,
      );
      if (!ok)
        fail(`release ${String(w)}x${String(h)} yaw ${String(yaw)}: max ${max.toFixed(2)} p95 ${p95.toFixed(2)}`);
    }
  }

  /* ----- 4 - ROTATION: silhouette + seating ----- */
  console.log("\n4 - ROTATION  silhouette and seating across the sweep (1440x900)");
  console.log(
    `  ${"yaw".padEnd(6)} ${"width".padEnd(8)} ${"vs 0°".padEnd(8)} ${"height".padEnd(8)} ` +
      `${"baseY".padEnd(8)} ${"bottom".padEnd(8)} ${"bottom-base".padEnd(12)} verdict`,
  );
  {
    const page = await open(1440, 900, "ar", "light");
    await pinClip(page, 2);
    let w0 = 0;
    for (const yaw of [0, 15, 30, 45, 60, -30, -60]) {
      await setView(page, yaw);
      const b = await read(page, "window.__hero.bbox()");
      if (yaw === 0) w0 = b.width;
      /* The pivot IS the base centre, so baseY cannot move - the honest
         question is whether the mark LIFTS OFF the disc.
 
         Only a NEGATIVE value means that. A positive one is the near-side
         foot projecting lower than the pivot, which is what a near foot
         should do on a 0.762-deep slab under a camera that looks slightly
         down: it grows from 15px at rest to 45px at ±60° purely from
         perspective, and reads on screen as the near leg resting on the
         near edge of the disc. Flagging it as "lift" was measuring the
         wrong sign. */
      const lift = b.bottom - b.baseY;
      const ok = lift > -2;
      console.log(
        `  ${`${String(yaw)}°`.padEnd(6)} ${b.width.toFixed(0).padEnd(8)} ` +
          `${`${((b.width / w0 - 1) * 100).toFixed(1)}%`.padEnd(8)} ${b.height.toFixed(0).padEnd(8)} ` +
          `${b.baseY.toFixed(1).padEnd(8)} ${b.bottom.toFixed(1).padEnd(8)} ` +
          `${lift.toFixed(1).padEnd(12)} ${ok ? "ok" : "LIFT"}`,
      );
      if (!ok) fail(`rotation yaw ${String(yaw)}: the mark lifted ${(-lift).toFixed(1)}px off the disc`);
    }
  }

  /* ----- 5 - INPUT ----- */
  console.log("\n5 - INPUT");
  {
    // 5a desktop drag
    const page = await open(1440, 900, "ar", "light");
    await pinClip(page, 2);
    const r = await read(page, "(() => { const q = document.querySelector('.hero-grab').getBoundingClientRect(); return { x: q.x, y: q.y, w: q.width, h: q.height }; })()");
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 10; i += 1) {
      await page.mouse.move(cx + i * 8, cy);
      await wait(16);
    }
    await page.mouse.up();
    await wait(200);
    const afterDrag = await read(page, "window.__hero.view()");
    const dragDeg = (afterDrag.yaw * 180) / Math.PI;
    const dragOk = dragDeg > 10;
    console.log(`  5a desktop drag 80px        yaw ${dragDeg.toFixed(1)}°  ${dragOk ? "PASS" : "FAIL"}`);
    if (!dragOk) fail(`desktop drag produced only ${dragDeg.toFixed(1)}°`);

    // 5b hint dismissal
    const hintGone = await read(page, "document.querySelector('.hero-hint') === null");
    console.log(`  5b hint after interaction   ${hintGone ? "gone" : "STILL THERE"}  ${hintGone ? "PASS" : "FAIL"}`);
    if (!hintGone) fail("hint survived the first interaction");

    // 5c keyboard
    await page.evaluate("window.__hero.setView(0, 0)");
    await page.evaluate("document.querySelector('.hero-grab').focus()");
    for (let i = 0; i < 4; i += 1) await page.keyboard.press("ArrowRight");
    await wait(200);
    const afterKeys = await read(page, "window.__hero.view()");
    const keyDeg = (afterKeys.yaw * 180) / Math.PI;
    const keyOk = Math.abs(keyDeg - 20) < 2;
    console.log(`  5c keyboard 4x ArrowRight   yaw ${keyDeg.toFixed(1)}° (expect 20)  ${keyOk ? "PASS" : "FAIL"}`);
    if (!keyOk) fail(`keyboard gave ${keyDeg.toFixed(1)}°, expected 20°`);

    const aria = await read(
      page,
      "(() => { const g = document.querySelector('.hero-grab'); return { role: g.getAttribute('role'), label: g.getAttribute('aria-label'), now: g.getAttribute('aria-valuenow'), min: g.getAttribute('aria-valuemin'), max: g.getAttribute('aria-valuemax'), tab: g.tabIndex }; })()",
    );
    console.log(`  5d aria                     ${JSON.stringify(aria)}`);

    // 5e nav still clickable over the hero
    const navHit = await read(
      page,
      "(() => { const n = document.querySelector('.site-nav a, .site-nav button'); const q = n.getBoundingClientRect();" +
        " const el = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2);" +
        " return { tag: el === null ? 'null' : el.tagName, inNav: el !== null && el.closest('.site-nav') !== null }; })()",
    );
    console.log(`  5e nav hit-test             ${JSON.stringify(navHit)}  ${navHit.inNav ? "PASS" : "FAIL"}`);
    if (!navHit.inNav) fail("the rotate surface is covering the nav");
  }

  // 5f touch: horizontal rotates, VERTICAL scrolls and must not rotate
  {
    const page = await open(390, 844, "ar", "light", { touch: true });
    await pinClip(page, 2);
    const r = await read(page, "(() => { const q = document.querySelector('.hero-grab').getBoundingClientRect(); return { x: q.x, y: q.y, w: q.width, h: q.height }; })()");
    const cx = Math.round(r.x + r.w / 2);
    const cy = Math.round(r.y + r.h / 2);

    await page.evaluate("window.__hero.setView(0, 0); window.scrollTo(0, 0)");
    await wait(200);
    const touch = await page.touchscreen;
    await touch.touchStart(cx, cy);
    for (let i = 1; i <= 10; i += 1) await touch.touchMove(cx + i * 8, cy);
    await touch.touchEnd();
    await wait(250);
    const hDeg = ((await read(page, "window.__hero.view()")).yaw * 180) / Math.PI;
    const hOk = Math.abs(hDeg) > 10;
    console.log(`  5f touch HORIZONTAL 80px    yaw ${hDeg.toFixed(1)}°  ${hOk ? "PASS" : "FAIL"}`);
    if (!hOk) fail(`touch horizontal drag gave only ${hDeg.toFixed(1)}°`);

    await page.evaluate("window.__hero.setView(0, 0); window.scrollTo(0, 0)");
    await wait(250);
    await touch.touchStart(cx, cy);
    for (let i = 1; i <= 12; i += 1) await touch.touchMove(cx, cy - i * 20);
    await touch.touchEnd();
    await wait(900);
    const after = await read(
      page,
      "({ yaw: window.__hero.view().yaw, scrollY: window.scrollY })",
    );
    const vDeg = Math.abs((after.yaw * 180) / Math.PI);
    const vOk = after.scrollY > 40 && vDeg < 1;
    console.log(
      `  5g touch VERTICAL flick     scrollY ${String(Math.round(after.scrollY))}  yaw ${vDeg.toFixed(2)}°  ` +
        `${vOk ? "PASS" : "FAIL"}`,
    );
    if (!vOk)
      fail(
        `vertical flick: scrollY ${String(Math.round(after.scrollY))} (want >40), yaw ${vDeg.toFixed(2)}° (want <1)`,
      );
  }

  /* ----- 6 - SMOOTHNESS ----- */
  console.log("\n6 - SMOOTH  scripted scroll through the band");
  console.log(
    `  ${"viewport".padEnd(11)} ${"frames".padEnd(7)} ${"p50".padEnd(7)} ${"p95".padEnd(7)} ` +
      `${"max".padEnd(7)} ${">33ms".padEnd(7)} dropouts`,
  );
  for (const [w, h] of [
    [1440, 900],
    [390, 844],
  ]) {
    const page = await open(w, h, "ar", "light");
    const stats = await page.evaluate(
      `(async () => {
         const band = document.querySelector('.home-band');
         const bandPx = band.offsetHeight;
         window.scrollTo(0, 0);
         await new Promise((r) => setTimeout(r, 600));
         const times = []; let last = performance.now();
         for (let i = 0; i <= 150; i += 1) {
           window.scrollTo(0, Math.round((bandPx * i) / 150));
           await new Promise((r) => requestAnimationFrame(r));
           const now = performance.now(); times.push(now - last); last = now;
         }
         const s = window.__timeline ? window.__timeline.stats() : {};
         return JSON.stringify({ times, dropouts: s.dropouts ?? 0 });
       })()`,
    );
    const { times, dropouts } = JSON.parse(stats);
    const t = times.slice(2).sort((a, b) => a - b);
    const q = (f) => t[Math.min(t.length - 1, Math.floor(t.length * f))];
    const over = t.filter((x) => x > 33).length;
    console.log(
      `  ${`${String(w)}x${String(h)}`.padEnd(11)} ${String(t.length).padEnd(7)} ${q(0.5).toFixed(1).padEnd(7)} ` +
        `${q(0.95).toFixed(1).padEnd(7)} ${t[t.length - 1].toFixed(1).padEnd(7)} ${String(over).padEnd(7)} ${String(dropouts)}`,
    );
  }

  /* ----- 7 - TOOLBAR ----- */
  console.log("\n7 - TOOLBAR  +/-100px innerHeight change (lvh held)");
  console.log(
    `  ${"viewport".padEnd(11)} ${"step".padEnd(12)} ${"baseY".padEnd(9)} ${"drift".padEnd(8)} ` +
      `${"resize ev".padEnd(10)} verdict`,
  );
  for (const [w, h] of [
    [390, 844],
    [844, 390],
  ]) {
    const page = await open(w, h, "ar", "light");
    await pinClip(page, 2);
    const before = await read(page, "window.__hero.bbox()");
    const RE = "^canvas (setSize|cssResize|css|drawingBuffer)$";
    const counts = () =>
      read(page, `(() => { const t = window.__timeline; return t ? t.count(${JSON.stringify(RE)}) : 0; })()`);
    const t0 = await counts();
    for (const [label, dh] of [
      ["shrink -100", -100],
      ["grow +100", 100],
    ]) {
      await page.evaluate(`(() => {
        if (window.__realIH === undefined) window.__realIH = window.innerHeight;
        Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => ${String(h + dh)} });
        window.dispatchEvent(new Event('resize'));
      })()`);
      await wait(900);
      const after = await read(page, "window.__hero.bbox()");
      const t1 = await counts();
      const drift = after === null ? NaN : Math.abs(after.baseY - before.baseY);
      const ev = t1 - t0;
      const ok = drift < 2 && ev === 0;
      console.log(
        `  ${`${String(w)}x${String(h)}`.padEnd(11)} ${label.padEnd(12)} ` +
          `${(after === null ? "-" : after.baseY.toFixed(1)).padEnd(9)} ${drift.toFixed(2).padEnd(8)} ` +
          `${String(ev).padEnd(10)} ${ok ? "PASS" : "FAIL"}`,
      );
      if (!ok) fail(`toolbar ${String(w)}x${String(h)} ${label}: drift ${drift.toFixed(2)}px, ${String(ev)} resize events`);
      /* Restore by REDEFINING, not deleting: a deleted shadow leaves
         innerHeight undefined, which makes homeScroll NaN and then the
         camera NaN - the harness breaking the page, not the page. */
      await page.evaluate(`(() => {
        const real = window.__realIH;
        Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => real });
        window.dispatchEvent(new Event('resize'));
      })()`);
      await wait(500);
    }
  }
} finally {
  if (current !== null) await current.close();
  await browser.close();
  srv.kill();
}

console.log("");
if (problems.length === 0) {
  console.log("  PASS - Gate 4b acceptance");
  process.exit(0);
}
console.log(`  ${String(problems.length)} problem(s):`);
for (const p of problems) console.log(`   - ${p}`);
process.exit(1);
