/**
 * Hero scroll profile: measured, not guessed.
 *
 * Drives a REAL momentum scroll through CDP `Input.synthesizeScrollGesture`
 * (with the fling left on) rather than `window.scrollTo`. That distinction
 * is the whole point: `scrollTo` is a synchronous main-thread jump, so a
 * harness built on it cannot observe the thing that breaks on a device —
 * the compositor scrolling the page while JS writes the hero's transform a
 * frame behind.
 *
 * Reports, idle and during the gesture:
 *   · main-thread frame time p50/p95/max and long frames
 *   · dropped compositor frames, from the trace's frame events
 *   · forced synchronous layouts per second (the rAF's getBoundingClientRect)
 *   · renderer cost: draw calls, triangles, textures, geometries, pixels
 *
 * Usage: node scripts/profile-hero.mjs [label] [url-suffix]
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import puppeteer from "puppeteer-core";

const CWD = process.cwd();
const PORT = 4641;
const LABEL = process.argv[2] ?? "current";
const SUFFIX = process.argv[3] ?? "";
const TRACE = `${CWD}/build/hero-curtain/trace-${LABEL}.json`;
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

const q = (arr, f) => arr[Math.min(arr.length - 1, Math.floor(arr.length * f))];

/** Sample main-thread frame cadence for `ms`, returning sorted deltas. */
const SAMPLER = `(async (ms) => {
  const t = []; let last = performance.now(); const end = last + ms;
  await new Promise((done) => {
    const step = () => {
      const now = performance.now();
      t.push(now - last); last = now;
      if (now < end) requestAnimationFrame(step); else done();
    };
    requestAnimationFrame(step);
  });
  return t;
})`;

async function run(page, w, h, coarse) {
  await page.setViewport({ width: w, height: h, deviceScaleFactor: coarse ? 3 : 1, isMobile: coarse, hasTouch: coarse });
  await page.goto(`http://localhost:${String(PORT)}/?perf=1${SUFFIX}#/`, { waitUntil: "domcontentloaded" });
  await page.evaluate("localStorage.setItem('nns.locale.v2','ar');localStorage.setItem('nns.theme.v2','dark');");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction("window.__timeline !== undefined", { timeout: 30000 }).catch(() => undefined);
  await wait(5000);

  const info = JSON.parse(
    await page.evaluate(
      "JSON.stringify((() => { const s = window.__timeline ? window.__timeline.stats() : {};" +
        " const c = document.querySelector('.stage canvas');" +
        " return { calls: s.calls, tris: s.tris, tex: s.glTextures, geo: s.glGeometries," +
        " buf: c ? c.width + 'x' + c.height : '-', css: c ? c.clientWidth + 'x' + c.clientHeight : '-'," +
        " mpx: c ? ((c.width * c.height) / 1e6).toFixed(2) : '-' }; })())",
    ),
  );

  // ---- idle ----
  await page.evaluate("window.scrollTo(0, 0)");
  await wait(900);
  const idle = (await page.evaluate(`${SAMPLER}(2500)`)).slice(2).sort((a, b) => a - b);

  // ---- momentum scroll, traced ----
  const client = await page.createCDPSession();
  await page.tracing.start({
    path: TRACE,
    categories: [
      "devtools.timeline",
      "disabled-by-default-devtools.timeline.frame",
      "blink.user_timing",
    ],
  });
  const gesturePromise = client.send("Input.synthesizeScrollGesture", {
    x: Math.round(w / 2),
    y: Math.round(h / 2),
    xDistance: 0,
    yDistance: -Math.round(h * 1.6),
    speed: 2600,
    gestureSourceType: coarse ? "touch" : "mouse",
    preventFling: false,
    repeatCount: 1,
    repeatDelayMs: 120,
  });
  const y0 = await page.evaluate("Math.round(window.scrollY)");
  const scrollSamples = page.evaluate(`${SAMPLER}(3200)`);
  await gesturePromise;
  /* `Input.synthesizeScrollGesture` with gestureSourceType 'touch' is
     silently inert in this headless build — measured 0px of travel while
     the mouse path moved 2451px. `page.touchscreen` does work (it moved
     292px in the Gate 4b input tests), so the touch profile is driven from
     a dispatched touch sequence instead: an accelerating drag released at
     speed, which is as close to a fling as this harness can get. */
  if (coarse) {
    const t = page.touchscreen;
    const cx = Math.round(w / 2);
    let cy = Math.round(h * 0.8);
    await t.touchStart(cx, cy);
    for (let i = 1; i <= 14; i += 1) {
      cy -= Math.round(6 + i * 3);
      await t.touchMove(cx, Math.max(4, cy));
    }
    await t.touchEnd();
    await wait(900);
  }
  const during = (await scrollSamples).slice(2).sort((a, b) => a - b);
  /* Did the gesture actually move the page? A synthesized touch fling that
     silently did nothing would otherwise report a flawless profile. */
  const y1 = await page.evaluate("Math.round(window.scrollY)");
  await page.tracing.stop();
  await client.detach();

  let dropped = 0;
  let layouts = 0;
  let frames = 0;
  try {
    const ev = JSON.parse(readFileSync(TRACE, "utf8")).traceEvents ?? [];
    for (const e of ev) {
      if (e.name === "DroppedFrame") dropped += 1;
      else if (e.name === "DrawFrame" || e.name === "BeginFrame") frames += 1;
      else if (e.name === "Layout" && e.ph === "X") layouts += 1;
    }
  } catch {
    dropped = -1;
  }

  return { info, idle, during, dropped, layouts, frames, scrolled: y1 - y0 };
}

try {
  for (const [w, h, coarse, name] of [
    [1440, 900, false, "laptop 1440x900 dpr1"],
    [390, 844, true, "phone 390x844 dpr3"],
  ]) {
    const page = await browser.newPage();
    const r = await run(page, w, h, coarse);
    console.log(`\n  ${name}   [${LABEL}]`);
    console.log(
      `    renderer     calls ${String(r.info.calls)}  tris ${String(r.info.tris)}  ` +
        `tex ${String(r.info.tex)}  geo ${String(r.info.geo)}  buffer ${String(r.info.buf)} = ${String(r.info.mpx)} Mpx`,
    );
    console.log(
      `    idle         p50 ${q(r.idle, 0.5).toFixed(1)}  p95 ${q(r.idle, 0.95).toFixed(1)}  ` +
        `max ${r.idle[r.idle.length - 1].toFixed(1)}  >33ms ${String(r.idle.filter((x) => x > 33).length)}`,
    );
    console.log(
      `    momentum     p50 ${q(r.during, 0.5).toFixed(1)}  p95 ${q(r.during, 0.95).toFixed(1)}  ` +
        `max ${r.during[r.during.length - 1].toFixed(1)}  >33ms ${String(r.during.filter((x) => x > 33).length)}`,
    );
    console.log(
      `    compositor   dropped frames ${String(r.dropped)}   layouts ${String(r.layouts)}   frames ${String(r.frames)}`,
    );
    console.log(
      `    gesture      scrolled ${String(r.scrolled)} px` +
        (Math.abs(r.scrolled) < 50 ? "   <-- GESTURE DID NOT MOVE THE PAGE; this row proves nothing" : ""),
    );
    await page.close();
  }
} finally {
  await browser.close();
  srv.kill();
  try {
    rmSync(TRACE);
  } catch {
    /* keep going */
  }
}
