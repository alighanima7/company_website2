/**
 * Gate 11 acceptance — `#/products` as ONE long scrolling page.
 *
 *  1. SHAPE    — the five sections exist in order; the lengths are the
 *                PRODUCTS_SHOW values and the page totals ~10–11 viewports.
 *  2. STAGE    — walking the page, the staged product follows the slice,
 *                the canvas PARKS on the text sections, and the step card /
 *                stops / pills track what is on stage.
 *  3. STATIC   — at EVERY sample the canvas carries no transform and no
 *                inline transform is ever written into a panel. Motion
 *                lives in the canvas (Gate 5/7).
 *  4. GLB      — ≤1 GLB mounted (desktop §4: 2; phone: always 1) and the
 *                keep set stays ≤3 across a full pass.
 *  5. URLS     — `?p=` deep links land on the right section; the retired
 *                `#/products/<id>` and its alias redirect AND canonicalise.
 *  6. RAIL     — five 44px entries, the active one tracks the section, and
 *                it is hidden on phones.
 *  7. FLAT     — reduced motion renders posters with no runway and no
 *                staged scene.
 *  8. LAYOUT   — §4 desktop: the two devices' projected boxes never overlap
 *                each other, the centered card or the rail, stay inside the
 *                viewport at every band and at the peak of the explode, and
 *                FMC920 sits on the reading-start side; phones unchanged.
 *
 * Gate 13 (the sheet edges):
 *  9. DEEPLINK — `?p=tracker` lands on §2's first slice with the band
 *                pinned and the whole tracker in view, unveiled (it used to
 *                resolve to §1's warm-up slice: y = 0, sheet edge through
 *                the device).
 * 10. VEIL     — sweeping the §1→§2 and §4→§5 edges in 8px steps, the live
 *                stage is either veiled (opacity < 0.02) or the sheet edge
 *                crosses no model, ring or callout box; canvas-only
 *                edge-mask spot checks agree; the middle of the page never
 *                writes the stage's style.
 * 11. RING     — with the tracker GLB held back, the floor ring stays at 0
 *                until the model is ready, then shows; veiled, it is
 *                invisible with its stage.
 * 12. RAIL     — no label is cut at 1201/1366/1536/1920 (AR + EN), every
 *                entry's accessible name contains its visible label, and
 *                1024–1200 runs the compact rail.
 *
 * Usage: node scripts/check-products-page.mjs
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import puppeteer from "puppeteer-core";
import sharp from "sharp";

const CWD = process.cwd();
const PORT = 4677;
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

const problems = [];
const verdict = (ok, label) => {
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${label}`);
  if (!ok) problems.push(label);
};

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

async function open(w, h, hash = "#/products", { reduced = false, locale = "ar" } = {}) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  if (reduced) {
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  }
  await page.goto(`http://localhost:${String(PORT)}/?perf=1${hash}`, { waitUntil: "domcontentloaded" });
  await page.evaluate(
    `localStorage.setItem('nns.locale.v2','${locale}');localStorage.setItem('nns.theme.v2','dark');`,
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await wait(6500);
  return page;
}

/* `read()` wraps this in JSON.stringify itself — wrapping it here too
   returned a STRING and every .map() blew up. */
const SECTIONS = `[...document.querySelectorAll('[data-section]')].map((el) => ({
  id: el.getAttribute('data-section'), top: el.offsetTop, height: el.offsetHeight }))`;

/* Gate 13 helpers. CANVAS_ONLY leaves the live canvas over the flat
   backdrop (DOM, chips, grain and the perf UI hidden). `detailRows` counts
   the rows in [y0, y1] carrying high-frequency detail (|pixel - blur| > 12
   on ≥4 pixels): a model or ring edge, never the smooth vignette or halo. */
const CANVAS_ONLY = `#root > :not(.stage), #root > :not(.stage) *, body > :not(#root),
  body > :not(#root) *, .stage :not(canvas):not(:has(canvas)) { visibility: hidden !important; }
  .hud::after { display: none !important; }`;
async function detailRows(png, y0, y1) {
  const A = await sharp(png).removeAlpha().greyscale().raw().toBuffer({ resolveWithObject: true });
  const B = await sharp(png).removeAlpha().greyscale().blur(2.5).raw().toBuffer();
  const { width: W, height: H } = A.info;
  let rows = 0;
  for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(H - 1, Math.ceil(y1)); y += 1) {
    let n = 0;
    for (let x = 0; x < W; x += 1) {
      const i = y * W + x;
      if (Math.abs(A.data[i] - B[i]) > 12) n += 1;
    }
    if (n >= 4) rows += 1;
  }
  return rows;
}
const frames2 = (page) =>
  page.evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");

try {
  /* ── 1. SHAPE ──────────────────────────────────────────────────────── */
  console.log("\n1 — SHAPE  the five sections, in order, at the shipped lengths");
  {
    const page = await open(1440, 900);
    const secs = await read(page, SECTIONS);
    verdict(
      secs.map((s) => s.id).join(",") === "intro,process,devices,inside,cta",
      `five sections in order (${secs.map((s) => s.id).join(",")})`,
    );
    const vh = 900;
    const doc = await read(page, "document.documentElement.scrollHeight");
    const viewports = doc / vh;
    console.log(
      `      lengths (lvh): ${secs
        .map((s) => `${s.id} ${String(Math.round((s.height / vh) * 100))}`)
        .join(" · ")}`,
    );
    verdict(
      viewports >= 9 && viewports <= 12,
      `the page is ${viewports.toFixed(1)} viewports (target ~10–11)`,
    );
    await page.close();
  }

  /* ── 2+3+4. STAGE / STATIC / GLB, walking the page ─────────────────── */
  for (const [w, h, label] of [
    [1440, 900, "desktop"],
    [390, 844, "phone"],
  ]) {
    console.log(`\n2+3+4 — walking the page  (${label} ${String(w)}x${String(h)})`);
    const page = await open(w, h);
    const secs = await read(page, SECTIONS);
    const tfs = new Set();
    let inlineTf = 0;
    let maxMounted = 0;
    const seen = [];
    const parkedOn = [];
    for (const s of secs) {
      const travel = Math.max(1, s.height - h);
      for (const f of [0.1, 0.5, 0.9]) {
        await page.evaluate(`window.scrollTo(0, ${String(Math.round(s.top + travel * f))})`);
        await wait(1100);
        const sample = await read(
          page,
          `(() => {
            const cv = document.querySelector('.stage');
            const mounted = Object.values(window.__glb.stats().paths).filter((n) => n > 0).length;
            return {
              section: window.__sections.id,
              product: window.__sections.product,
              mode: window.__sections.mode,
              progress: window.__sections.progress,
              canvasTf: cv === null ? 'missing' : getComputedStyle(cv).transform,
              inline: [...document.querySelectorAll('.pp-panel, .pp-panel *, .stage-band')]
                .filter((el) => el.style.transform !== '' || el.style.translate !== '').length,
              mounted,
            };
          })()`,
        );
        tfs.add(sample.canvasTf);
        inlineTf += sample.inline;
        maxMounted = Math.max(maxMounted, sample.mounted);
        seen.push(`${sample.section}:${String(sample.product)}`);
        if (sample.product === null) parkedOn.push(sample.section);
      }
    }
    verdict([...tfs].every((t) => t === "none"), `canvas transform none at every sample (${[...tfs].join("|")})`);
    verdict(inlineTf === 0, `no inline transform ever written into a panel (${String(inlineTf)})`);
    verdict(
      seen.some((x) => x.startsWith("process:tracker")) && seen.some((x) => x.startsWith("process:city")),
      `§2 stages the tracker AND the city (${seen.filter((x) => x.startsWith("process")).join(" ")})`,
    );
    verdict(
      seen.some((x) => x === "devices:fmc130") && seen.some((x) => x === "devices:galileosky"),
      `§3 stages both V3 devices`,
    );
    verdict(
      seen.some((x) => x.startsWith("inside:fmc920")) &&
        seen.some((x) => x.startsWith("inside:galileosky10")),
      `§4 narrates both pair devices`,
    );
    /* §1 deliberately PRE-STAGES §2's first product behind its opaque
       sheet, so the first 3D section's programs link while the page is
       still (see ProductsPage). Only §5 parks. */
    verdict(
      parkedOn.includes("cta") && !parkedOn.includes("process"),
      `the canvas parks on the closing sheet and never mid-3D (${[...new Set(parkedOn)].join(",") || "never"})`,
    );
    verdict(
      seen.some((x) => x === "intro:tracker"),
      `§1 pre-stages §2's first product behind its opaque sheet`,
    );
    const cap = label === "phone" ? 1 : 2;
    verdict(maxMounted <= cap, `at most ${String(cap)} GLB mounted at once (saw ${String(maxMounted)})`);
    const ids = await read(page, "window.__glb.ids()");
    const products = ids.filter((id) => id !== "hero-logo" && id !== "logo");
    verdict(products.length <= 3, `keep set ≤3 after a full pass (${products.join(",") || "none"})`);

    if (label === "desktop") {
      /* The step card and the stops must follow the stage. */
      const inside = secs.find((s) => s.id === "inside");
      const travel = Math.max(1, inside.height - h);
      const steps = [];
      for (const f of [0.05, 0.3, 0.6, 0.95]) {
        await page.evaluate(`window.scrollTo(0, ${String(Math.round(inside.top + travel * f))})`);
        await wait(1200);
        steps.push(
          await read(
            page,
            `(() => ({
              step: window.__pairShow.step,
              owner: window.__pairShow.owner,
              focus: window.__pairShow.focus,
              scrub: window.__productScroll.target,
              sectionProgress: window.__sections.sectionProgress,
              kicker: document.querySelector('.pair-step-kicker')?.textContent ?? '',
              on: document.querySelectorAll('.pair-progress span.on').length,
            }))()`,
          ),
        );
      }
      verdict(
        steps[0].step === 0 && steps[steps.length - 1].step > steps[0].step,
        `§4's bands advance (${steps.map((s) => s.step).join("→")})`,
      );
      /* The teardown is ONE continuous opening across the section, not one
         per band: the scrub the scene reads must equal the SECTION's
         progress, or the device slams open and shut at every band. */
      verdict(
        steps.every((s) => Math.abs(s.scrub - s.sectionProgress) < 0.02),
        `§4's scrub tracks the SECTION, not the band (${steps
          .map((s) => `${s.scrub.toFixed(2)}/${s.sectionProgress.toFixed(2)}`)
          .join(" ")})`,
      );
      verdict(
        steps.every((s) => s.on === s.step + 1),
        `progress fill = band+1 at every sample (${steps.map((s) => `${String(s.on)}/${String(s.step + 1)}`).join(" ")})`,
      );
      verdict(
        steps.slice(1).every((s) => s.focus !== null && s.owner !== null),
        `a narrated band always names its part AND its owner`,
      );
      verdict(
        steps.some((s) => s.owner === "fmc920") && steps.some((s) => s.owner === "galileosky10"),
        `both devices own bands (${[...new Set(steps.map((s) => s.owner))].join(",")})`,
      );

      const proc = secs.find((s) => s.id === "process");
      const pt = Math.max(1, proc.height - h);
      await page.evaluate(`window.scrollTo(0, ${String(Math.round(proc.top + pt * 0.95))})`);
      await wait(1200);
      const lit = await read(page, "document.querySelectorAll('.pp-stop.is-on').length");
      verdict(lit === 4, `§2's four stops are all lit at the end (${String(lit)})`);
    }
    await page.close();
  }

  /* ── 5. URLS ───────────────────────────────────────────────────────── */
  console.log("\n5 — deep links and the retired detail URLs");
  {
    for (const [hash, want, note] of [
      ["#/products?p=galileosky", "devices", "?p= deep link"],
      ["#/products/fmc920", "inside", "retired detail URL"],
      ["#/products/fmc920-new", "inside", "retired ALIAS"],
    ]) {
      const page = await open(1440, 900, hash);
      const state = await read(
        page,
        `(() => ({ hash: window.location.hash, section: window.__sections.id,
                   product: window.__sections.product, y: window.scrollY }))()`,
      );
      verdict(
        state.section === want,
        `${note} lands in §${want} (section=${state.section} product=${String(state.product)} y=${String(Math.round(state.y))})`,
      );
      if (hash.includes("/products/")) {
        verdict(
          !state.hash.includes("/products/") && state.hash.includes("?p="),
          `${note} canonicalised to ${state.hash}`,
        );
      }
      await page.close();
    }
    /* The quote form still seeds from a product id, alias included. */
    const page = await open(1440, 900, "#/requests-about?product=fmc920-new");
    const seeded = await read(page, "document.querySelector('textarea')?.value ?? ''");
    verdict(seeded.includes("FMC920"), `the quote form still seeds via the alias ("${seeded.slice(0, 40)}…")`);
    await page.close();
  }

  /* ── 6. RAIL ───────────────────────────────────────────────────────── */
  console.log("\n6 — the section rail");
  {
    const page = await open(1440, 900);
    const rail = await read(
      page,
      `(() => [...document.querySelectorAll('.pp-rail-item')].map((a) => {
         const r = a.getBoundingClientRect();
         return { href: a.getAttribute('href'), w: Math.round(r.width), h: Math.round(r.height) }; }))()`,
    );
    verdict(rail.length === 5, `five rail entries (${String(rail.length)})`);
    verdict(
      rail.every((r) => r.h >= 44 && r.w >= 44),
      `every entry ≥44px (${rail.map((r) => `${String(r.w)}x${String(r.h)}`).join(" ")})`,
    );
    const secs = await read(page, SECTIONS);
    const inside = secs.find((s) => s.id === "inside");
    await page.evaluate(`window.scrollTo(0, ${String(inside.top + 200)})`);
    await wait(1400);
    const active = await read(
      page,
      "document.querySelector('.pp-rail-item.is-active')?.getAttribute('href') ?? ''",
    );
    verdict(active === "#inside", `the active entry tracks the section (${active})`);
    await page.close();

    const phone = await open(390, 844);
    const shown = await read(
      phone,
      "(() => { const r = document.querySelector('.pp-rail'); return r === null ? 'absent' : getComputedStyle(r).display; })()",
    );
    verdict(shown === "none" || shown === "absent", `the rail is hidden on phones (${shown})`);
    await phone.close();
  }

  /* ── 7. FLAT ───────────────────────────────────────────────────────── */
  console.log("\n7 — reduced motion");
  {
    const page = await open(1440, 900, "#/products", { reduced: true });
    const shape = await read(
      page,
      `(() => ({
        tracks: document.querySelectorAll('.pp-track').length,
        posters: document.querySelectorAll('.pp-flat-poster').length,
        staged: window.__sections.product,
        driven: window.__productScroll.driven,
      }))()`,
    );
    verdict(shape.tracks === 0, `no pinned tracks under reduced motion (${String(shape.tracks)})`);
    verdict(shape.posters >= 6, `every product renders its poster (${String(shape.posters)})`);
    verdict(shape.staged === null && shape.driven === false, "nothing is staged and the scrub never drives");
    await page.close();
  }

  /* ── 8. §4 LAYOUT (desktop): centered card, one device per side ──────
     At the middle of every narration band and at the peak of the explode,
     the two devices' PROJECTED boxes (world AABB of the visible model
     meshes, its 8 corners projected — conservative) must not overlap each
     other, the card or the rail, and must sit inside the viewport.
     FMC920 must be on the reading-start side (right in AR, left in EN),
     and no device may be fitted below 0.75× of the old "own" size. */
  console.log("\n8 — §4 layout: centered card, devices either side");
  {
    const overlap = (a, b) => !(a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t);
    for (const [w, h] of [
      [1366, 768],
      [1536, 864],
      [1920, 1080],
    ]) {
      for (const locale of ["ar", "en"]) {
        const page = await open(w, h, "#/products", { locale });
        const secs = await read(page, SECTIONS);
        const inside = secs.find((s) => s.id === "inside");
        const travel = Math.max(1, inside.height - h);
        const bandsN = 7;
        const fs = [...Array.from({ length: bandsN }, (_, i) => (i + 0.5) / bandsN), 0.995];
        const bad = [];
        let minGap = Infinity;
        let minScale = Infinity;
        for (const f of fs) {
          await page.evaluate(`window.scrollTo(0, ${String(Math.round(inside.top + travel * f))})`);
          await wait(2600);
          const s = await read(
            page,
            `(() => {
              const b = window.__pair ? window.__pair.boxes() : null;
              const c = document.querySelector('.pair-card')?.getBoundingClientRect();
              const r = document.querySelector('.pp-rail')?.getBoundingClientRect();
              return { b, card: c ? { l: c.left, r: c.right, t: c.top, b: c.bottom } : null,
                rail: r && r.width > 0 ? { l: r.left, r: r.right, t: r.top, b: r.bottom } : null,
                ex: window.__productScroll.current };
            })()`,
          );
          const tag = `f=${f.toFixed(2)}`;
          if (s.b === null || s.card === null || !s.b.fmc920?.screen || !s.b.galileosky10?.screen) {
            bad.push(`${tag}: missing boxes/card`);
            continue;
          }
          const F = s.b.fmc920.screen;
          const G = s.b.galileosky10.screen;
          minScale = Math.min(minScale, s.b.fmc920.scale, s.b.galileosky10.scale);
          if (overlap(F, G)) bad.push(`${tag}: devices overlap`);
          for (const [name, d] of [
            ["fmc920", F],
            ["galileosky10", G],
          ]) {
            if (overlap(d, s.card)) bad.push(`${tag}: ${name} overlaps the card`);
            if (s.rail !== null && overlap(d, s.rail)) bad.push(`${tag}: ${name} overlaps the rail`);
            if (d.l < 0 || d.r > w || d.t < 0 || d.b > h) {
              bad.push(`${tag}: ${name} leaves the viewport [${[d.l, d.r, d.t, d.b].map(Math.round).join(",")}]`);
            }
            minGap = Math.min(minGap, d.r <= s.card.l ? s.card.l - d.r : d.l - s.card.r);
          }
          const cardMid = (s.card.l + s.card.r) / 2;
          const fmcRight = (F.l + F.r) / 2 > cardMid;
          if (fmcRight !== (locale === "ar")) bad.push(`${tag}: FMC920 on the wrong side`);
        }
        verdict(
          bad.length === 0,
          `${String(w)}x${String(h)} ${locale}: devices disjoint, clear of card + rail, inside the viewport, FMC920 on the reading-start side` +
            ` (closest device↔card ${minGap.toFixed(0)}px)${bad.length ? ` — ${bad.slice(0, 4).join("; ")}` : ""}`,
        );
        verdict(
          minScale >= 0.75,
          `${String(w)}x${String(h)} ${locale}: fitted scale ≥ 0.75× of the old "own" size (min ${minScale.toFixed(3)})`,
        );
        await page.close();
      }
    }

    // Phones: unchanged — one live device, sibling as its poster note.
    // (Gate 13 Part 2: the phone sheets stack OUTSIDE their tracks, keyed
    // by data-panel; desktop panels stay inside them.)
    const phone = await open(390, 844);
    const secs = await read(phone, SECTIONS);
    const inside = secs.find((s) => s.id === "inside");
    await phone.evaluate(
      `window.scrollTo(0, ${String(Math.round(inside.top + (inside.height - 844) * 0.3))})`,
    );
    await wait(2600);
    const ph = await read(
      phone,
      `({ pair: window.__pair !== undefined, card: document.querySelector('.pair-card') !== null,
         note: document.querySelector('.pp-sibling-note') !== null,
         sheet: document.querySelector('[data-section=inside] .pp-sheet .pair-step, [data-panel=inside] .pp-sheet .pair-step') !== null })`,
    );
    verdict(
      !ph.pair && !ph.card && ph.note && ph.sheet,
      `phone §4 unchanged: one live device, no centered card, sibling note present (${JSON.stringify(ph)})`,
    );
    await phone.close();
  }

  /* ── 9. DEEP LINK to the tracker (Gate 13) ─────────────────────────── */
  console.log("\n9 — ?p=tracker lands on §2, pinned, with the device whole");
  for (const [w, h] of [
    [1366, 768],
    [1920, 1080],
    [390, 844],
  ]) {
    const page = await open(w, h, "#/products?p=tracker");
    const s = await read(
      page,
      `(() => {
        const t = (id) => document.querySelector('[data-section="' + id + '"]');
        const proc = t('process');
        const intro = t('intro');
        return {
          y: window.scrollY,
          section: window.__sections.id,
          product: window.__sections.product,
          slice: window.__sections.slice,
          veil: window.__sections.veil,
          pinStart: proc.offsetTop,
          pinEnd: proc.offsetTop + proc.offsetHeight - window.innerHeight,
          introEdge: intro.offsetTop + intro.offsetHeight - window.scrollY,
          box: window.__pp ? window.__pp.deviceBox().device : null,
        };
      })()`,
    );
    const tag = `${String(w)}x${String(h)}`;
    verdict(
      s.section === "process" &&
        s.product === "tracker" &&
        s.slice === 0 &&
        s.y >= s.pinStart &&
        s.y <= s.pinEnd,
      `${tag}: lands on §2 slice 0 with the band pinned (y=${String(Math.round(s.y))}, pinned ` +
        `${String(s.pinStart)}–${String(s.pinEnd)}, ${s.section}:${String(s.product)}#${String(s.slice)})`,
    );
    const d = s.box;
    verdict(
      d !== null && d.t >= 0 && d.b <= h && d.l >= 0 && d.r <= w && s.introEdge <= d.t && s.veil === 1,
      `${tag}: the tracker is whole, in view and unveiled (box ` +
        `${d === null ? "none" : [d.l, d.t, d.r, d.b].map(Math.round).join(",")}, intro edge ` +
        `${String(Math.round(s.introEdge))}, veil ${String(s.veil)})`,
    );
    await page.close();
  }

  /* ── 10. THE STAGE VEIL (Gate 13) ──────────────────────────────────────
     Both sheet edges, in 8px steps: the live stage is veiled (< 0.02), or
     the edge crosses no box on it — the model, the ring while it shows,
     every visible callout chip. Then canvas-only edge-mask spot checks at
     the fully shown steps NEAREST the device. */
  console.log("\n10 — the stage veil: a sheet edge never crosses anything visible on the stage");
  {
    const STEP = `(() => {
      const stage = document.querySelector('.stage:not(.stage-flat)');
      const op = stage === null ? 1 : Number(getComputedStyle(stage).opacity);
      const pp = window.__pp ? window.__pp.deviceBox() : { device: null, ring: null };
      const ring = window.__pp ? window.__pp.ring() : null;
      const boxes = [];
      if (pp.device) boxes.push(['model', pp.device]);
      if (pp.ring && ring && ring.opacity > 0.01) boxes.push(['ring', pp.ring]);
      if (stage) {
        for (const el of stage.querySelectorAll('.callout')) {
          let o = 1;
          for (let e = el; e && e !== stage; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
          const r = el.getBoundingClientRect();
          if (o > 0.05 && getComputedStyle(el).visibility === 'visible' && r.height > 0) {
            boxes.push(['chip', { t: r.top, b: r.bottom, l: r.left, r: r.right }]);
          }
        }
      }
      return { y: window.scrollY, op, boxes, staged: window.__sections.product };
    })()`;
    for (const [w, h] of [
      [1366, 768],
      [1536, 864],
      [1920, 1080],
      [1024, 768],
      [390, 844],
    ]) {
      const page = await open(w, h);
      const g = await read(
        page,
        `(() => {
          const t = (id) => document.querySelector('[data-section="' + id + '"]');
          return { introBottom: t('intro').offsetTop + t('intro').offsetHeight, ctaTop: t('cta').offsetTop,
                   max: document.documentElement.scrollHeight - window.innerHeight };
        })()`,
      );
      const bad = [];
      const spots = [];
      const tally = [];
      for (const kind of ["intro", "cta"]) {
        const ys = [];
        if (kind === "intro") for (let y = 0; y <= g.introBottom; y += 8) ys.push(y);
        else for (let y = Math.max(0, g.ctaTop - h); y < g.max + 8; y += 8) ys.push(Math.min(y, g.max));
        let veiled = 0;
        let shown = 0;
        const clear = [];
        for (const y of ys) {
          await page.evaluate(`window.scrollTo(0, ${String(y)})`);
          await frames2(page);
          const s = await read(page, STEP);
          const edge = kind === "intro" ? g.introBottom - s.y : g.ctaTop - s.y;
          if (s.op < 0.02) {
            veiled += 1;
            continue;
          }
          // The park (nothing staged) must happen under a finished veil,
          // or the devices vanish in one frame while the stage still shows.
          if (s.staged === null) {
            bad.push(`${kind} y=${String(s.y)}: the canvas parked at stage opacity ${s.op.toFixed(2)}`);
          }
          if (s.op >= 0.999) shown += 1;
          for (const [name, b] of s.boxes) {
            if (b.t < edge - 0.5 && edge + 0.5 < b.b) {
              bad.push(
                `${kind} y=${String(s.y)}: edge ${String(Math.round(edge))} cuts the ${name} ` +
                  `[${String(Math.round(b.t))},${String(Math.round(b.b))}] at opacity ${s.op.toFixed(2)}`,
              );
            }
          }
          if (s.op >= 0.999 && edge > 12 && edge < h - 12) clear.push({ kind, y: s.y, edge });
        }
        tally.push(`${kind} ${String(veiled)} veiled/${String(shown)} shown of ${String(ys.length)}`);
        if (veiled === 0) bad.push(`${kind}: the veil never engaged`);
        if (shown === 0) bad.push(`${kind}: the stage never came back`);
        spots.push(...(kind === "intro" ? clear.slice(0, 2) : clear.slice(-2)));
      }
      for (const sp of spots) {
        await page.evaluate(`window.scrollTo(0, ${String(sp.y)})`);
        await wait(400);
        await page.evaluate((css) => {
          const el = document.createElement("style");
          el.id = "__canvasOnly";
          el.textContent = css;
          document.head.appendChild(el);
        }, CANVAS_ONLY);
        await wait(250);
        const png = await page.screenshot({ type: "png" });
        await page.evaluate("document.getElementById('__canvasOnly')?.remove()");
        const [y0, y1] = sp.kind === "intro" ? [sp.edge - 12, sp.edge] : [sp.edge, sp.edge + 12];
        const rows = await detailRows(png, y0, y1);
        if (rows > 0) {
          bad.push(`${sp.kind} y=${String(sp.y)}: ${String(rows)} rows of model/ring detail at the sheet edge`);
        }
      }
      verdict(
        bad.length === 0,
        `${String(w)}x${String(h)}: ${tally.join(", ")}; nothing visible crossed by a sheet edge; ` +
          `${String(spots.length)} edge-mask spot checks clean${bad.length ? ` — ${bad.slice(0, 3).join("; ")}` : ""}`,
      );

      /* The writes stay inside the two windows: a walk through §2–§4 (both
         sheets out of reach) never touches the live stage's style. */
      if (w === 1366) {
        await page.evaluate(`(() => {
          window.__veilWrites = 0;
          const st = document.querySelector('.stage:not(.stage-flat)');
          new MutationObserver((m) => { window.__veilWrites += m.length; })
            .observe(st, { attributes: true, attributeFilter: ['style'] });
        })()`);
        for (let y = g.introBottom + 8; y <= g.ctaTop - h; y += 120) {
          await page.evaluate(`window.scrollTo(0, ${String(y)})`);
          await frames2(page);
        }
        const writes = await read(page, "window.__veilWrites");
        verdict(writes === 0, `1366x768: a walk through §2–§4 never writes the stage's style (${String(writes)})`);
      }
      await page.close();
    }
  }

  /* ── 11. THE RING FOLLOWS ITS DEVICE (Gate 13) ─────────────────────────
     Boot on a route without 3D, hold the tracker GLB back, then enter
     through the deep link (unveiled): the ring must stay at 0 while the
     model cannot show, come up once it does, and vanish with the veil. */
  console.log("\n11 — the floor ring follows its device");
  {
    const page = await browser.newPage();
    await page.setViewport({ width: 1366, height: 768, deviceScaleFactor: 1 });
    await page.goto(`http://localhost:${String(PORT)}/?perf=1#/support`, { waitUntil: "domcontentloaded" });
    await page.evaluate(`localStorage.setItem('nns.locale.v2','ar');localStorage.setItem('nns.theme.v2','dark');`);
    await page.reload({ waitUntil: "domcontentloaded" });
    await wait(2500);
    const held = [];
    await page.setRequestInterception(true);
    page.on("request", (req) => {
      if (req.url().includes("/models/tracker.glb")) held.push(req);
      else req.continue().catch(() => undefined);
    });
    await page.evaluate("location.hash = '#/products?p=tracker'");
    await wait(5000);
    const RING = `(() => { const r = window.__pp ? window.__pp.ring() : null; return r && { ...r, y: window.scrollY }; })()`;
    const whileHeld = [];
    for (let i = 0; i < 10; i += 1) {
      whileHeld.push(await read(page, RING));
      await wait(250);
    }
    const heldMax = Math.max(...whileHeld.map((r) => (r === null ? 0 : r.opacity)));
    verdict(
      held.length > 0 && whileHeld.every((r) => r !== null && !r.ready) && heldMax < 0.01,
      `GLB held (${String(held.length)} request): the ring stays at 0 while its model cannot show ` +
        `(max ${heldMax.toFixed(3)}, y=${String(whileHeld[0]?.y)})`,
    );
    for (const req of held) req.continue().catch(() => undefined);
    let after = null;
    for (let i = 0; i < 40; i += 1) {
      await wait(250);
      after = await read(page, RING);
      if (after !== null && after.ready && after.opacity > 0.15) break;
    }
    verdict(
      after !== null && after.ready && after.opacity > 0.15,
      `released: the model shows and the ring comes up with it (${after === null ? "no ring" : after.opacity.toFixed(3)})`,
    );
    await page.evaluate("window.scrollTo(0, 0)");
    await frames2(page);
    const veiled = await read(
      page,
      `(() => { const st = document.querySelector('.stage:not(.stage-flat)'); const r = window.__pp.ring();
        return { stage: Number(getComputedStyle(st).opacity), ring: r.opacity }; })()`,
    );
    verdict(
      veiled.stage < 0.02 && veiled.stage * veiled.ring < 0.01,
      `veiled at the top: the ring is invisible with its stage (stage ${veiled.stage.toFixed(3)} × ring ${veiled.ring.toFixed(3)})`,
    );
    await page.close();
  }

  /* ── 12. RAIL LABELS (Gate 13) ─────────────────────────────────────── */
  console.log("\n12 — rail labels: whole, named, compact at 1024–1200");
  {
    const RAIL = `(() => [...document.querySelectorAll('.pp-rail-item')].map((a) => {
      const label = a.querySelector('.pp-rail-label');
      return { text: label.textContent, sw: label.scrollWidth, cw: label.clientWidth };
    }))()`;
    for (const [w, h] of [
      [1201, 900],
      [1366, 768],
      [1536, 864],
      [1920, 1080],
    ]) {
      for (const locale of ["ar", "en"]) {
        const page = await open(w, h, "#/products", { locale });
        const items = await read(page, RAIL);
        const compact = await read(page, "document.querySelector('.pp-rail')?.classList.contains('is-compact') ?? null");
        // The accessible name as the browser computes it, not as we hope.
        const names = [];
        for (const a of await page.$$(".pp-rail-item")) {
          const ax = await page.accessibility.snapshot({ root: a, interestingOnly: false });
          names.push(ax?.name ?? "");
        }
        const cut = items.filter((it) => it.sw > it.cw);
        const unnamed = items.filter((it, i) => !(names[i] ?? "").includes(it.text));
        verdict(
          items.length === 5 && cut.length === 0 && compact === false,
          `${String(w)}x${String(h)} ${locale}: five labels, none cut, full rail ` +
            `(${items.map((it) => `${it.text} ${String(it.sw)}/${String(it.cw)}`).join(" · ")})`,
        );
        verdict(
          unnamed.length === 0,
          `${String(w)}x${String(h)} ${locale}: every accessible name contains its label` +
            `${unnamed.length ? ` — ${unnamed.map((u) => u.text).join(", ")}` : ""}`,
        );
        await page.close();
      }
    }
    for (const [w, h] of [
      [1024, 768],
      [1200, 800],
    ]) {
      const page = await open(w, h);
      const r = await read(
        page,
        `(() => { const rail = document.querySelector('.pp-rail');
          const l = rail === null ? null : rail.querySelector('.pp-rail-label');
          return { compact: rail === null ? null : rail.classList.contains('is-compact'),
                   position: l === null ? null : getComputedStyle(l).position,
                   opacity: l === null ? null : getComputedStyle(l).opacity }; })()`,
      );
      verdict(
        r.compact === true && r.position === "absolute" && r.opacity === "0",
        `${String(w)}x${String(h)}: the rail runs compact — dots, labels as hover/focus pills (${JSON.stringify(r)})`,
      );
      await page.close();
    }
  }
} finally {
  await browser.close();
  srv.kill();
}

console.log(
  problems.length === 0
    ? "\nPASS — products-page acceptance (Gate 11 + Gate 13 sheet edges)"
    : `\nFAIL — ${String(problems.length)} problem(s):\n  - ${problems.join("\n  - ")}`,
);
process.exit(problems.length === 0 ? 0 : 1);
