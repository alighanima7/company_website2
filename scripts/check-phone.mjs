/**
 * Gate 13 Part 2 acceptance — the phone pass (`npm run check:phone`).
 *
 * Cells: 390x844, 360x740 and 430x932 × AR/EN in dark, plus 390x844 AR/EN
 * in light. Touch + isMobile at DPR 1, with iPhone-class safe-area insets
 * (47 top, 34 bottom) set BEFORE the first navigation.
 *
 *  1. OVERFLOW   — no horizontal overflow (scrollWidth ≤ innerWidth) on any
 *                  route, sampled down the whole page.
 *  2. CLIPPING   — products §2–§4 pinned states and every Act 3 stop: the
 *                  top-most sheet / the live card clips nothing (scrollHeight
 *                  ≤ clientHeight + 1, the card body too) and none of its
 *                  visible content reaches below the tab bar's top.
 *  3. TODO       — no visible "[TODO]" anywhere on a phone route.
 *  4. COLLISIONS — the stage cue and the visible Act 3 head lines stay clear
 *                  of the top chrome and the status-bar band; the live card
 *                  sits below the chrome and above the rail, the rail above
 *                  the tab bar.
 *  5. 3D         — products: the canvas-only edge box ends above every
 *                  visible sheet's top, at the pinned states AND across the
 *                  section exits; the stage is unveiled at a pinned state
 *                  and dipped to 0 at each seam where a stacked sheet docks
 *                  and the device swaps. Act 3: the bus zone (card top − top chrome bottom)
 *                  is ≥ 190 / 234 / 300 px at 360x740 / 390x844 / 430x932,
 *                  and during the entry no visible head line is inside the
 *                  bus band above the docked card.
 *  6. TARGETS    — every rendered control is ≥ 44 px both ways, except
 *                  inline links inside running text.
 *  7. DIRECTION  — (AR) no element laid out LTR whose own text is mostly
 *                  Arabic.
 *  8. SAMPLE     — wherever a sample value shows, its SAMPLE DATA badge and
 *                  note show with it; on phones ≤ 760 px tall the live card
 *                  folds the block to the badge, one tap opens the note and
 *                  the rows together, a second tap folds it again.
 *
 * Printed, not asserted (outside Part 2's approved list): the products
 * device's edge-box height against the 120 px of the plan's M4, and §2's
 * callout chips meeting the chrome (S3).
 *
 * Usage: npm run check:phone                 (after `npm run build`)
 *        node scripts/check-phone.mjs 360x740-en-dark,390x844-ar-light
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import puppeteer from "puppeteer-core";
import sharp from "sharp";

const CWD = process.cwd();
const PORT = 4691;
const INSET = { top: 47, bottom: 34, left: 0, right: 0 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const ALL_CELLS = [
  [390, 844, "ar", "dark"],
  [390, 844, "en", "dark"],
  [360, 740, "ar", "dark"],
  [360, 740, "en", "dark"],
  [430, 932, "ar", "dark"],
  [430, 932, "en", "dark"],
  [390, 844, "ar", "light"],
  [390, 844, "en", "light"],
];
const only = process.argv[2]?.split(",") ?? null;
const CELLS = ALL_CELLS.filter(([w, h, l, t]) => only === null || only.includes(`${String(w)}x${String(h)}-${l}-${t}`));

/** Act 3's bus zone targets (Part 2 §2.2), keyed by viewport height. */
const BUS_ZONE = new Map([
  [740, 190],
  [844, 234],
  [932, 300],
]);
/** The live card folds SAMPLE DATA at this height and below. */
const FOLD_MAX_H = 760;

function chrome() {
  for (const c of [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    `${process.env.LOCALAPPDATA ?? ""}\\Google\\Chrome\\Application\\chrome.exe`,
  ]) {
    if (existsSync(c)) return c;
  }
  throw new Error("no chrome");
}

const problems = [];
const verdict = (ok, label) => {
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${label}`);
  if (!ok) problems.push(label);
};
const note = (label) => {
  console.log(`  note  ${label}`);
};

/* The canvas over its flat backdrop — DOM, chips, grain and perf UI hidden
   (the products check's recipe). */
const CANVAS_ONLY = `#root > :not(.stage), #root > :not(.stage) *, body > :not(#root),
  body > :not(#root) *, .stage :not(canvas):not(:has(canvas)) { visibility: hidden !important; }
  .hud::after { display: none !important; }`;

/** Rows carrying high-frequency detail (|pixel − blur| > 12 on ≥ 4 px): a
 *  model or ring edge, never the smooth vignette or halo. */
async function edgeBox(png) {
  const A = await sharp(png).removeAlpha().greyscale().raw().toBuffer({ resolveWithObject: true });
  const B = await sharp(png).removeAlpha().greyscale().blur(2.5).raw().toBuffer();
  const { width: W, height: H } = A.info;
  let top = -1;
  let bottom = -1;
  let rows = 0;
  for (let y = 0; y < H; y += 1) {
    let n = 0;
    for (let x = 0; x < W; x += 1) {
      const i = y * W + x;
      if (Math.abs(A.data[i] - B[i]) > 12) n += 1;
    }
    if (n >= 4) {
      if (top < 0) top = y;
      bottom = y;
      rows += 1;
    }
  }
  return top < 0 ? null : { top, bottom, rows };
}

/* ── In-page probes (serialised by puppeteer; self-contained) ──────────── */

function pageAudit(opts) {
  const vw = innerWidth;
  const vh = innerHeight;
  const R = (b) => ({ t: Math.round(b.top), b: Math.round(b.bottom), l: Math.round(b.left), r: Math.round(b.right) });
  const effOp = (el) => {
    let o = 1;
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
    return o;
  };
  /* The .sr-only recipe (a 1px clip-path box) hides its whole subtree. */
  const clippedAway = (el) => {
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      if (getComputedStyle(e).clipPath !== "none" && e.getBoundingClientRect().width <= 2) return true;
    }
    return false;
  };
  const rendered = (el) => {
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden") return false;
    const b = el.getBoundingClientRect();
    return b.width >= 2 && b.height >= 2 && !clippedAway(el);
  };
  const shown = (el) => rendered(el) && effOp(el) >= 0.05 && el.closest(".sr-only") === null;
  const inView = (b) => b.bottom > 0 && b.top < vh && b.right > 0 && b.left < vw;
  const ownText = (el) =>
    [...el.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent)
      .join("")
      .replace(/\s+/g, " ")
      .trim();
  const label = (el) => (ownText(el) || el.getAttribute("aria-label") || el.tagName.toLowerCase()).slice(0, 48);
  const meets = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

  const out = { y: Math.round(scrollY), vw, vh };
  out.docW = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);

  /* Top chrome (brand, toggles; the nav when it is a top pill) and the tab
     bar (the nav when it docks in the lower half). */
  out.chrome = [];
  out.tab = null;
  for (const sel of [".site-nav", ".hud-brand", ".theme-toggle", ".lang-toggle"]) {
    const el = document.querySelector(sel);
    if (el === null || !rendered(el)) continue;
    const b = R(el.getBoundingClientRect());
    if ((b.t + b.b) / 2 > vh / 2) {
      if (sel === ".site-nav") out.tab = b;
    } else out.chrome.push({ sel, ...b });
  }
  out.chromeBottom = Math.max(0, ...out.chrome.map((c) => c.b));
  const tabTop = out.tab === null ? vh : out.tab.t;
  const leaves = (root) =>
    [...root.querySelectorAll("*")].filter(
      (k) => (ownText(k) !== "" || k.matches("a, button, input, select, textarea")) && shown(k),
    );

  // Placeholders and Arabic laid out LTR, in view.
  out.todo = [];
  out.rtl = [];
  const ar = document.documentElement.lang === "ar";
  for (const el of document.body.querySelectorAll("*")) {
    const t = ownText(el);
    if (t === "") continue;
    const b = el.getBoundingClientRect();
    if (!inView(b) || !shown(el)) continue;
    if (t.includes("[TODO]")) out.todo.push(t.slice(0, 48));
    if (ar) {
      const a = (t.match(/[\u0600-\u06FF]/g) ?? []).length;
      const lat = (t.match(/[A-Za-z]/g) ?? []).length;
      if (a >= 5 && a > lat && getComputedStyle(el).direction === "ltr") out.rtl.push(t.slice(0, 48));
    }
  }

  // The stage cue against the status-bar band and the chrome.
  out.cue = [...document.querySelectorAll(".stage-cue")]
    .filter((el) => shown(el) && inView(el.getBoundingClientRect()))
    .map((el) => {
      const b = R(el.getBoundingClientRect());
      return { ...b, hit: b.t < opts.insetTop || out.chrome.some((c) => meets(b, c)) };
    });

  if (opts.products) {
    out.sheets = [...document.querySelectorAll(".pp-panel .pp-sheet")]
      .filter((s) => rendered(s) && inView(s.getBoundingClientRect()))
      .map((s) => {
        const b = s.getBoundingClientRect();
        const host = s.closest("[data-panel]");
        const hit = document.elementFromPoint(Math.round((b.left + b.right) / 2), Math.round(Math.max(0, b.top) + 6));
        const top = hit !== null && s.contains(hit);
        return {
          panel: host === null ? "?" : host.getAttribute("data-panel"),
          ...R(b),
          top,
          over: s.scrollHeight - s.clientHeight,
          below: top ? leaves(s).filter((k) => k.getBoundingClientRect().bottom > tabTop + 0.5).map(label) : [],
        };
      });
    const stage = document.querySelector(".stage:has(canvas)");
    out.veil = stage === null ? null : Number(getComputedStyle(stage).opacity);
    const cta = document.querySelector('[data-section="cta"]');
    const cb = cta === null ? null : cta.getBoundingClientRect();
    out.ctaTop = cb !== null && cb.top >= 0 && cb.top < vh ? Math.round(cb.top) : null;
    out.chips = [...document.querySelectorAll(".callout")]
      .filter((el) => rendered(el) && effOp(el) >= 0.05 && inView(el.getBoundingClientRect()))
      .map((el) => {
        const b = R(el.getBoundingClientRect());
        return {
          ...b,
          hit: b.t < opts.insetTop || out.chrome.some((c) => meets(b, c)) || (out.tab !== null && meets(b, out.tab)),
        };
      });
  }

  if (opts.home) {
    const card = document.querySelector(".fleet-pin .fleet-card");
    if (card !== null && rendered(card)) {
      const b = card.getBoundingClientRect();
      const body = card.querySelector(".fleet-body");
      const rail = document.querySelector(".fleet-pin .fleet-rail");
      const tg = card.querySelector(".fleet-sample-toggle");
      const tagEl = card.querySelector(".fleet-sample-tag");
      const noteEl = card.querySelector(".fleet-sample-note");
      out.card = {
        ...R(b),
        dock: card.offsetTop,
        over: card.scrollHeight - card.clientHeight,
        bodyOver: body === null ? 0 : body.scrollHeight - body.clientHeight,
        below: leaves(card)
          .filter((k) => k.getBoundingClientRect().bottom > tabTop + 0.5)
          .map(label),
        rail: rail === null ? null : R(rail.getBoundingClientRect()),
        fold: tg === null ? null : tg.getAttribute("aria-expanded"),
        tag: tagEl !== null && shown(tagEl) && tagEl.textContent.trim() === "SAMPLE DATA",
        note: noteEl !== null && shown(noteEl),
        rows: [...card.querySelectorAll(".fleet-row")].filter(shown).length,
        title: (card.querySelector(".fleet-title")?.textContent ?? "").trim().slice(0, 40),
      };
    }
    out.head = [...document.querySelectorAll(".fleet-head .kicker, .fleet-head h2, .fleet-head .lead")].map((el) => ({
      el: el.tagName.toLowerCase(),
      ...R(el.getBoundingClientRect()),
      op: Math.round(effOp(el) * 1000) / 1000,
    }));
  }
  return out;
}

/** Controls under 44 px (inline links inside running text excepted). */
function pageTargets() {
  const R = (b) => ({ w: Math.round(b.width), h: Math.round(b.height) });
  const clippedAway = (el) => {
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      if (getComputedStyle(e).clipPath !== "none" && e.getBoundingClientRect().width <= 2) return true;
    }
    return false;
  };
  const small = [];
  const sel =
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [tabindex]:not([tabindex="-1"])';
  for (const el of document.querySelectorAll(sel)) {
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden") continue;
    if (el.closest(".sr-only, .skip-link, [inert]") !== null || clippedAway(el)) continue;
    let b = el.getBoundingClientRect();
    if (b.width < 2 || b.height < 2) continue;
    // A checkbox's or radio's label is part of its target.
    if (el.matches('input[type="checkbox"], input[type="radio"]') && el.labels !== null) {
      for (const lab of el.labels) {
        const c = lab.getBoundingClientRect();
        const l = Math.min(b.left, c.left);
        const t = Math.min(b.top, c.top);
        b = { width: Math.max(b.right, c.right) - l, height: Math.max(b.bottom, c.bottom) - t, right: Math.max(b.right, c.right), bottom: Math.max(b.bottom, c.bottom), left: l, top: t };
      }
    }
    if (b.width >= 43.5 && b.height >= 43.5) continue;
    if (el.tagName === "A" && s.display === "inline") {
      const block = el.parentElement?.closest("p, li, dd, td, blockquote, figcaption");
      const own = (el.textContent ?? "").trim().length;
      if (block && (block.textContent ?? "").trim().length > own + 8) continue;
    }
    const name =
      el.tagName.toLowerCase() +
      (typeof el.className === "string" && el.className.trim() !== "" ? `.${el.className.trim().split(/\s+/).slice(0, 2).join(".")}` : "");
    small.push({ el: name, ...R(b), text: (el.textContent || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 32) });
  }
  return small;
}

/* ── Harness ───────────────────────────────────────────────────────────── */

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

const read = (page, expr) => page.evaluate(`JSON.stringify(${expr})`).then(JSON.parse);
const frames2 = (page) =>
  page.evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");

async function open(w, h, hash, locale, theme) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const cdp = await page.createCDPSession();
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: INSET });
  await page.goto(`http://localhost:${String(PORT)}/#/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(
    `localStorage.setItem('nns.locale.v2','${locale}');localStorage.setItem('nns.theme.v2','${theme}');`,
  );
  await page.goto(`http://localhost:${String(PORT)}/${hash}`, { waitUntil: "domcontentloaded" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await wait(6500);
  return page;
}

/** Arrive like a reader scrolling down, then let the frame settle. */
async function arrive(page, y) {
  for (let yy = Math.max(0, y - 360); yy < y; yy += 60) {
    await page.evaluate(`window.scrollTo(0, ${String(yy)})`);
    await wait(35);
  }
  await page.evaluate(`window.scrollTo(0, ${String(y)})`);
  await frames2(page);
  await wait(1100);
}

async function canvasOnly(page) {
  await page.evaluate((css) => {
    let el = document.getElementById("__phone_canvas_only");
    if (el === null) {
      el = document.createElement("style");
      el.id = "__phone_canvas_only";
      document.head.appendChild(el);
    }
    el.textContent = css;
  }, CANVAS_ONLY);
  await frames2(page);
  const png = await page.screenshot();
  await page.evaluate(() => {
    document.getElementById("__phone_canvas_only")?.remove();
  });
  await frames2(page);
  return png;
}

const audit = (page, opts = {}) => page.evaluate(pageAudit, { insetTop: INSET.top, ...opts });

/** Walk the whole route: overflow, placeholders and direction at each step
 *  (this also mounts everything lazy before the pinned checks). */
async function walk(page, cell, route) {
  const h = await read(page, "innerHeight");
  const doc = await read(page, "document.documentElement.scrollHeight");
  let maxW = 0;
  const todo = new Set();
  const rtl = new Set();
  let vw = 0;
  for (let y = 0; ; y += Math.round(h * 0.9)) {
    const yy = Math.min(y, doc - h);
    await page.evaluate(`window.scrollTo(0, ${String(yy)})`);
    await wait(140);
    const a = await audit(page);
    vw = a.vw;
    maxW = Math.max(maxW, a.docW);
    for (const t of a.todo) todo.add(t);
    for (const t of a.rtl) rtl.add(t);
    if (yy >= doc - h) break;
  }
  await page.evaluate("window.scrollTo(0, 0)");
  await wait(500);
  verdict(maxW <= vw, `${cell} ${route}: no horizontal overflow (scrollWidth ${String(maxW)} / ${String(vw)})`);
  verdict(todo.size === 0, `${cell} ${route}: no visible [TODO]${todo.size ? ` (${[...todo].join(" | ")})` : ""}`);
  if (rtl.size > 0 || cell.includes("-ar-")) {
    verdict(rtl.size === 0, `${cell} ${route}: no Arabic laid out LTR${rtl.size ? ` (${[...rtl].join(" | ")})` : ""}`);
  }
  const small = await page.evaluate(pageTargets);
  verdict(
    small.length === 0,
    `${cell} ${route}: controls ≥ 44px${small.length ? ` (${small.map((s) => `${s.el} "${s.text}" ${String(s.w)}x${String(s.h)}`).join(" | ")})` : ""}`,
  );
}

const docBox = (sel) =>
  `(() => { const el = document.querySelector('${sel}'); if (el === null) return null; const b = el.getBoundingClientRect(); return { t: Math.round(b.top + scrollY), h: Math.round(b.height) }; })()`;

async function products(page, cell, w, h) {
  const g = await read(
    page,
    `Object.fromEntries([...document.querySelectorAll('[data-section]')].map((el) => { const b = el.getBoundingClientRect(); return [el.getAttribute('data-section'), { t: Math.round(b.top + scrollY), h: Math.round(b.height) }]; }))`,
  );
  const S = (id, k, n) => g[id].t + ((g[id].h - h) * (k + 0.5)) / n;
  const pts = [];
  for (let k = 0; k < 4; k += 1) pts.push([`§2 stop ${String(k + 1)}`, S("process", k, 4), "pin"]);
  for (let k = 0; k < 2; k += 1) pts.push([`§3 device ${String(k + 1)}`, S("devices", k, 2), "pin"]);
  for (const k of [0, 1, 3, 4, 5, 7]) pts.push([`§4 band ${String(k)}`, S("inside", k, 8), "pin"]);
  for (const [id, tag] of [
    ["devices", "§2→§3"],
    ["inside", "§3→§4"],
    ["cta", "§4→§5"],
  ]) {
    pts.push([`${tag} incoming`, g[id].t - 0.7 * h, "exit"]);
    if (id !== "cta") pts.push([`${tag} seam`, g[id].t - 0.5 * h, "exit"]);
  }
  pts.sort((a, b) => a[1] - b[1]);
  const heights = [];
  for (const [name, y0, kind] of pts) {
    const y = Math.round(y0);
    await arrive(page, y);
    const a = await audit(page, { products: true });
    const edge = await edgeBox(await canvasOnly(page));
    const tag = `${cell} products ${name}`;
    const tops = a.sheets.map((s) => s.t);
    if (a.ctaTop !== null) tops.push(a.ctaTop);
    const line = tops.length ? Math.min(...tops) : h;
    verdict(
      edge === null || edge.bottom <= line + 1,
      `${tag}: the stage ends above every sheet (edge ${edge === null ? "none" : `${String(edge.top)}-${String(edge.bottom)}`}, sheets from ${String(line)})`,
    );
    if (kind === "pin") {
      const top = a.sheets.filter((s) => s.top);
      const s = top[0];
      verdict(top.length === 1, `${tag}: one sheet on top (${a.sheets.map((x) => `${x.panel}${x.top ? "*" : ""}`).join(",")})`);
      if (s !== undefined) {
        verdict(s.over <= 1 && s.below.length === 0, `${tag}: ${s.panel} sheet clips nothing, nothing under the tab bar (over ${String(s.over)}${s.below.length ? `, below: ${s.below.join(" | ")}` : ""})`);
      }
      verdict(edge !== null && a.veil !== null && a.veil >= 0.98, `${tag}: the device is on stage, unveiled (veil ${String(a.veil)})`);
      if (edge !== null) heights.push(edge.bottom - edge.top);
    }
    if (name.endsWith("seam")) {
      verdict(a.veil !== null && a.veil < 0.02, `${tag}: the stage is dipped where the device swaps (veil ${String(a.veil)})`);
    }
    for (const c of a.cue) verdict(!c.hit, `${tag}: stage cue clear of the status band and chrome (${String(c.t)}-${String(c.b)})`);
    for (const c of a.chips) if (c.hit) note(`${tag}: a §2 callout chip meets the chrome/tab bar at ${String(c.t)}-${String(c.b)} (S3, outside this pass)`);
  }
  if (heights.length) note(`${cell} products: stage edge-box heights ${String(Math.min(...heights))}–${String(Math.max(...heights))} px incl. ring (M4's 120 px device target is outside this pass)`);
}

async function home(page, cell, w, h) {
  const sec = await read(page, docBox(".home-fleet"));
  const run = await read(page, docBox(".fleet-runway"));
  if (sec === null || run === null) {
    verdict(false, `${cell} home: Act 3 live tour present`);
    return;
  }
  const enterFrom = sec.t - h;
  const pts = [];
  for (const e of [0.2, 0.35, 0.48, 0.6, 0.75, 0.9]) pts.push([`entry ${String(e)}`, enterFrom + e * (run.t - enterFrom), "entry"]);
  const stopLen = (run.h - h) / 8;
  for (let i = 0; i < 8; i += 1) pts.push([`stop ${String(i + 1)}`, run.t + (i + 0.5) * stopLen, "stop"]);
  const target = BUS_ZONE.get(h);
  let minZone = Infinity;
  for (const [name, y0, kind] of pts) {
    const y = Math.round(y0);
    await arrive(page, y);
    const a = await audit(page, { home: true });
    const tag = `${cell} Act 3 ${name}`;
    const c = a.card;
    if (kind === "entry") {
      const dock = c?.dock ?? h;
      const bad = a.head.filter((l) => l.op >= 0.05 && (l.t < dock - 1 || l.t < a.chromeBottom));
      verdict(
        bad.length === 0,
        `${tag}: no visible head line in the bus band (above ${String(dock)})${bad.length ? ` (${bad.map((l) => `${l.el}@${String(l.t)} op ${String(l.op)}`).join(", ")})` : ""}`,
      );
      continue;
    }
    if (c === undefined) {
      verdict(false, `${tag}: the live card is on screen`);
      continue;
    }
    const zone = c.t - a.chromeBottom;
    minZone = Math.min(minZone, zone);
    verdict(c.over <= 1 && c.bodyOver <= 1 && c.below.length === 0, `${tag}: card clips nothing, nothing under the tab bar (over ${String(c.over)}, body ${String(c.bodyOver)}${c.below.length ? `, below: ${c.below.join(" | ")}` : ""})`);
    verdict(
      c.t >= a.chromeBottom && c.rail !== null && c.b <= c.rail.t + 1 && (a.tab === null || c.rail.b <= a.tab.t + 1),
      `${tag}: chrome ${String(a.chromeBottom)} < card ${String(c.t)}-${String(c.b)} < rail ${c.rail ? `${String(c.rail.t)}-${String(c.rail.b)}` : "-"} < tab ${a.tab ? String(a.tab.t) : "-"}`,
    );
    if (target !== undefined) verdict(zone >= target, `${tag}: bus zone ${String(zone)} px ≥ ${String(target)} ("${c.title}")`);
    if (c.rows > 0) verdict(c.tag && c.note, `${tag}: sample values shown with their SAMPLE DATA badge and note`);
    if (h <= FOLD_MAX_H) {
      verdict(c.fold === "false" && c.tag && !c.note && c.rows === 0, `${tag}: SAMPLE DATA folded to its visible badge (fold ${String(c.fold)}, tag ${String(c.tag)}, note ${String(c.note)}, rows ${String(c.rows)})`);
    } else {
      verdict(c.fold === null && c.tag && c.note && c.rows >= 2, `${tag}: SAMPLE DATA open on a tall phone (tag ${String(c.tag)}, note ${String(c.note)}, rows ${String(c.rows)})`);
    }
    if (h <= FOLD_MAX_H && name === "stop 1") {
      const t = await page.$(".fleet-pin .fleet-sample-toggle");
      if (t !== null) {
        await t.tap();
        await frames2(page);
        await wait(300);
        const o = (await audit(page, { home: true })).card;
        verdict(
          o.fold === "true" && o.tag && o.note && o.rows >= 2 && o.over <= 1 && o.t >= a.chromeBottom && o.rail !== null && o.b <= o.rail.t + 1,
          `${tag}: one tap opens the note and the rows together (fold ${String(o.fold)}, note ${String(o.note)}, rows ${String(o.rows)}, card ${String(o.t)}-${String(o.b)})`,
        );
        await t.tap();
        await frames2(page);
        await wait(300);
        const f = (await audit(page, { home: true })).card;
        verdict(f.fold === "false" && f.tag && !f.note && f.rows === 0, `${tag}: a second tap folds it again`);
      }
    }
  }
  if (target !== undefined && Number.isFinite(minZone)) console.log(`      ${cell}: smallest bus zone ${String(minZone)} px (target ${String(target)})`);
}

try {
  for (const [w, h, locale, theme] of CELLS) {
    const cell = `${String(w)}x${String(h)}-${locale}-${theme}`;
    console.log(`\n${cell}`);
    for (const [route, hash] of [
      ["products", "#/products"],
      ["home", "#/"],
      ["support", "#/support"],
      ["requests", "#/requests-about"],
    ]) {
      const page = await open(w, h, hash, locale, theme);
      await walk(page, cell, route);
      if (route === "products") await products(page, cell, w, h);
      if (route === "home") await home(page, cell, w, h);
      await page.close();
    }
  }
} finally {
  await browser.close();
  srv.kill();
}

console.log(
  problems.length === 0
    ? "\nPASS — phone pass (Gate 13 Part 2)"
    : `\nFAIL — ${String(problems.length)} problem(s):\n  - ${problems.join("\n  - ")}`,
);
process.exit(problems.length === 0 ? 0 : 1);
