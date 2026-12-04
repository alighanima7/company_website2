/**
 * Where does the main thread go during a momentum scroll over Home?
 *
 * Takes a Chrome trace through CDP while driving a REAL fling (not
 * `window.scrollTo`) and attributes the time two ways:
 *
 *   · by TIMELINE CATEGORY — Script, Style recalc, Layout, Paint,
 *     Composite, Raster, GPU — totalled and divided by the frames in the
 *     gesture window, so the numbers are "per scroll frame".
 *   · by FUNCTION — from the V8 CPU profiler's self-time, so a cost can be
 *     pinned on homeScroll / the rig / the renderer rather than guessed at.
 *
 * Also counts forced synchronous layouts and reports which call sites
 * triggered them (`Layout` events carry the stack when the trace includes
 * the invalidation).
 *
 * Usage: node scripts/trace-scroll.mjs [label] [dist]
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import puppeteer from "puppeteer-core";

const CWD = process.cwd();
const LABEL = process.argv[2] ?? "current";
const DIST = process.argv[3] ?? "dist";
/** Optional route hash (Gate 10: trace the product runways too). */
const HASH = process.argv[4] ?? "#/";
/** Optional start offset in px (Gate 11): a fling from the very top never
 *  reaches a section boundary, and a section ENTRY — where a new scene
 *  mounts mid-scroll — is exactly the moment a shader link would hurt.
 *  Start the gesture just before one to measure it. */
const START = Number(process.argv[5] ?? "0");
/** Where the gesture grabs, as a fraction of the width (default: centre).
 *  `Input.synthesizeScrollGesture` with a MOUSE source is delivered as a
 *  pointer drag, so a point over a drag surface (the products page's
 *  `.stage-grab`, which rotates the model) is consumed and the page does
 *  not move — measured 0px, while a real wheel at the same point scrolls
 *  900px. Aim the gesture away from such a surface to measure scrolling
 *  rather than dragging. */
const GX = Number(process.argv[6] ?? "0.5");
const PORT = 4751;
const OUT = `${CWD}/build/hero-curtain`;
const TRACE = `${OUT}/cputrace-${LABEL}.json`;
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

/** Timeline event name -> the bucket a developer thinks in. */
const BUCKET = {
  FunctionCall: "Script",
  EvaluateScript: "Script",
  v8_execute: "Script",
  TimerFire: "Script",
  EventDispatch: "Script",
  RunMicrotasks: "Script",
  "v8.callFunction": "Script",
  UpdateLayoutTree: "Style recalc",
  ScheduleStyleRecalculation: "Style recalc",
  Layout: "Layout",
  LayoutShift: "Layout",
  Paint: "Paint",
  PrePaint: "Paint",
  PaintImage: "Paint",
  UpdateLayerTree: "Composite",
  CompositeLayers: "Composite",
  Commit: "Composite",
  RasterTask: "Raster",
  GPUTask: "GPU",
};

async function run(w, h, coarse, label) {
  const page = await browser.newPage();
  await page.setViewport({
    width: w,
    height: h,
    deviceScaleFactor: coarse ? 3 : 1,
    isMobile: coarse,
    hasTouch: coarse,
  });
  await page.goto(`http://localhost:${String(PORT)}/${HASH}`, { waitUntil: "domcontentloaded" });
  await page.evaluate(
    "localStorage.setItem('nns.locale.v2','ar');localStorage.setItem('nns.theme.v2','dark');",
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await wait(5500);
  /* Settle, THEN seek. The page can still be growing at 5.5s (models
     resolving, fonts landing), and a `scrollTo` issued against a document
     that is still short gets CLAMPED — measured: asking for 5400 landed at
     5330, the max at that instant, and the fling then had nowhere to go.
     Wait until the height stops changing before seeking. */
  await page.evaluate(`(async () => {
    let last = -1;
    for (let i = 0; i < 40; i += 1) {
      const h = document.documentElement.scrollHeight;
      if (h === last) break;
      last = h;
      await new Promise((r) => setTimeout(r, 150));
    }
  })()`);
  await page.evaluate(`window.scrollTo(0, ${String(START)})`);
  await wait(900);

  const client = await page.createCDPSession();
  await page.tracing.start({
    path: TRACE,
    categories: [
      "devtools.timeline",
      "disabled-by-default-devtools.timeline.frame",
      "disabled-by-default-v8.cpu_profiler",
      "v8.execute",
    ],
  });

  const y0 = await page.evaluate("Math.round(window.scrollY)");
  /* Print the URL that is actually loaded. A trace of the wrong page looks
     exactly like a trace of the right one — and Git Bash rewrites a bare
     `#/path` argument into a Windows path (`#C:/Program Files/Git/...`),
     which silently sent every product-page trace to HOME instead. Run
     these with MSYS_NO_PATHCONV=1, and read this line to be sure. */
  const href = await page.evaluate("location.href");
  if (coarse) {
    const t = page.touchscreen;
    const cx = Math.round(w * GX);
    let cy = Math.round(h * 0.82);
    await t.touchStart(cx, cy);
    for (let i = 1; i <= 16; i += 1) {
      cy -= Math.round(6 + i * 3);
      await t.touchMove(cx, Math.max(4, cy));
    }
    await t.touchEnd();
  } else {
    await client.send("Input.synthesizeScrollGesture", {
      x: Math.round(w * GX),
      y: Math.round(h / 2),
      xDistance: 0,
      yDistance: -Math.round(h * 1.6),
      speed: 2600,
      gestureSourceType: "mouse",
      preventFling: false,
      repeatCount: 1,
      repeatDelayMs: 120,
    });
  }
  await wait(2200);
  const y1 = await page.evaluate("Math.round(window.scrollY)");
  await page.tracing.stop();
  await client.detach();
  await page.close();

  const ev = JSON.parse(readFileSync(TRACE, "utf8")).traceEvents ?? [];

  /* ---- category totals over the whole capture ---- */
  const totals = new Map();
  let frames = 0;
  let dropped = 0;
  let layouts = 0;
  let forced = 0;
  const layoutSites = new Map();

  for (const e of ev) {
    if (e.name === "DroppedFrame") dropped += 1;
    if (e.name === "DrawFrame") frames += 1;
    if (e.name === "Layout" && e.ph === "X") {
      layouts += 1;
      const st = e.args?.beginData?.stackTrace?.[0];
      if (st !== undefined) {
        const key = `${String(st.functionName || "(anon)")} @ ${String(st.url || "").split("/").pop()}:${String(st.lineNumber ?? "")}`;
        layoutSites.set(key, (layoutSites.get(key) ?? 0) + 1);
      }
    }
    if (e.name === "InvalidateLayout" || e.name === "ForcedLayout") forced += 1;
    const b = BUCKET[e.name];
    if (b !== undefined && typeof e.dur === "number") {
      totals.set(b, (totals.get(b) ?? 0) + e.dur / 1000);
    }
  }

  /* ---- per-function self time from the V8 sampler ---- */
  const nodes = new Map();
  const selfBySample = new Map();
  for (const e of ev) {
    if (e.name === "Profile" || e.name === "ProfileChunk") {
      const cp = e.args?.data?.cpuProfile;
      if (cp === undefined) continue;
      for (const n of cp.nodes ?? []) nodes.set(n.id, n.callFrame);
      const samples = cp.samples ?? [];
      const deltas = e.args?.data?.timeDeltas ?? [];
      for (let i = 0; i < samples.length; i += 1) {
        const id = samples[i];
        const dt = (deltas[i] ?? 0) / 1000;
        selfBySample.set(id, (selfBySample.get(id) ?? 0) + dt);
      }
    }
  }
  const byFn = new Map();
  for (const [id, ms] of selfBySample) {
    const f = nodes.get(id);
    if (f === undefined) continue;
    const name = `${String(f.functionName || "(anonymous)")}  ${String(f.url || "").split("/").pop()}:${String(f.lineNumber ?? "")}`;
    byFn.set(name, (byFn.get(name) ?? 0) + ms);
  }

  console.log(`\n  ${label}   scrolled ${String(y1 - y0)} px (y ${String(y0)} -> ${String(y1)})   DrawFrames ${String(frames)}   dropped ${String(dropped)}`);
  if (Math.abs(y1 - y0) < 50) console.log("    !! the gesture did not move the page - this row proves nothing");

  const order = ["Script", "Style recalc", "Layout", "Paint", "Composite", "Raster", "GPU"];
  console.log(`    ${"bucket".padEnd(14)} ${"total ms".padEnd(10)} ${"per DrawFrame".padEnd(14)}`);
  for (const k of order) {
    const ms = totals.get(k) ?? 0;
    console.log(
      `    ${k.padEnd(14)} ${ms.toFixed(1).padEnd(10)} ${(frames === 0 ? 0 : ms / frames).toFixed(2).padEnd(14)}`,
    );
  }
  console.log(`    Layout events ${String(layouts)}   (forced/invalidate markers ${String(forced)})`);
  if (layoutSites.size > 0) {
    console.log("    layout triggered from:");
    for (const [k, n] of [...layoutSites].sort((a, b) => b[1] - a[1]).slice(0, 5)) {
      console.log(`      ${String(n).padStart(4)}x  ${k}`);
    }
  }
  const top = [...byFn].sort((a, b) => b[1] - a[1]).slice(0, 12);
  console.log("    top self time (V8 sampler):");
  for (const [k, ms] of top) {
    if (ms < 0.5) continue;
    console.log(`      ${ms.toFixed(1).padStart(7)} ms  ${k}`);
  }
}

try {
  await run(1440, 900, false, `laptop 1440x900 dpr1 [${LABEL}]`);
  await run(390, 844, true, `phone 390x844 dpr3 [${LABEL}]`);
} finally {
  await browser.close();
  srv.kill();
}
