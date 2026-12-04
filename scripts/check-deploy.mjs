/**
 * Deploy proof: does the BUILT site work under the headers the host sends?
 *
 * Serves dist/ through a server that applies the REAL dist/_headers rules,
 * because that is the only way to exercise what Cloudflare will actually
 * send: the Report-Only CSP, X-Robots-Tag, and the /media/* caching. Then:
 *
 *   A. the top-level and /media/ responses carry the expected headers;
 *   B. the hero video reaches readyState >= 2 and currentTime ADVANCES;
 *   C. ZERO Content-Security-Policy-Report-Only violations - any violation
 *      fails, with the video playing, across both locales and a full scroll
 *      through the curtain.
 *
 * On C, the BROWSER is the oracle. This script does not recompute any hash:
 * a policy that looks right to a script we also wrote is exactly how 41b628f
 * shipped a bootstrap hash that matched nothing while check:launch said `ok`.
 * Chrome's own message names the hash it actually wants, and that message is
 * what gets printed on failure.
 *
 * Usage:  npm run build && npm run check:deploy
 *
 * Needs Chrome and a dist/ from a completed build. Read-only: it serves
 * dist/ on localhost and never writes to the tree.
 */
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import puppeteer from "puppeteer-core";

const CWD = process.cwd();
const DIST = join(CWD, "dist");
const PORT = 4699;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const problems = [];
const fail = (s) => problems.push(s);
const ok = (s) => console.log(`  OK    ${s}`);
const bad = (s) => {
  console.log(`  FAIL  ${s}`);
  fail(s);
};

/* ── parse dist/_headers exactly the way Cloudflare documents it ───────── */
function parseHeaders(text) {
  const rules = [];
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    if (line.startsWith("/")) {
      cur = { pattern: line.trim(), headers: [] };
      rules.push(cur);
    } else if (cur !== null && /^\s+\S/.test(line)) {
      const i = line.indexOf(":");
      if (i > 0) cur.headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
    }
  }
  return rules;
}
const RULES = parseHeaders(readFileSync(join(DIST, "_headers"), "utf8"));
console.log(`dist/_headers: ${String(RULES.length)} path rules parsed`);

function match(pattern, path) {
  if (pattern.endsWith("/*")) return path.startsWith(pattern.slice(0, -1));
  return pattern === path;
}

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".glb": "model/gltf-binary",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/* Range support matters: Chrome fetches video with Range, and a server that
   ignores it can leave readyState stuck. */
const srv = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  let path = decodeURIComponent(url.pathname);
  let file = normalize(join(DIST, path));
  if (!file.startsWith(DIST)) {
    res.writeHead(403).end();
    return;
  }
  if (path === "/" || !existsSync(file) || statSync(file).isDirectory()) {
    file = join(DIST, "index.html");
    path = "/";
  }
  const headers = { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" };
  for (const r of RULES) if (match(r.pattern, path)) for (const [k, v] of r.headers) headers[k] = v;

  const body = readFileSync(file);
  const range = req.headers.range;
  const m = typeof range === "string" ? /bytes=(\d*)-(\d*)/.exec(range) : null;
  if (m !== null) {
    const start = m[1] === "" ? 0 : Number(m[1]);
    const end = m[2] === "" ? body.length - 1 : Number(m[2]);
    res.writeHead(206, {
      ...headers,
      "Accept-Ranges": "bytes",
      "Content-Range": `bytes ${String(start)}-${String(end)}/${String(body.length)}`,
      "Content-Length": String(end - start + 1),
    });
    res.end(body.subarray(start, end + 1));
    return;
  }
  res.writeHead(200, { ...headers, "Accept-Ranges": "bytes", "Content-Length": String(body.length) });
  res.end(body);
});
await new Promise((r) => srv.listen(PORT, r));

function chrome() {
  for (const c of [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    `${process.env.LOCALAPPDATA ?? ""}\\Google\\Chrome\\Application\\chrome.exe`,
  ]) {
    if (existsSync(c)) return c;
  }
  throw new Error("no chrome");
}

/* ── A. headers on the wire ────────────────────────────────────────────── */
console.log("\nA - headers actually sent (fetched over HTTP, not read off disk)");
{
  const cases = [
    ["/", { "x-robots-tag": "noindex, nofollow", "cache-control": "public, max-age=0, must-revalidate" }],
    [
      "/media/hero-854.mp4",
      {
        "x-robots-tag": "noindex, nofollow",
        "cache-control": "public, max-age=86400, stale-while-revalidate=86400",
      },
    ],
    [
      "/media/hero-poster.webp",
      {
        "x-robots-tag": "noindex, nofollow",
        "cache-control": "public, max-age=86400, stale-while-revalidate=86400",
      },
    ],
    ["/robots.txt", { "x-robots-tag": "noindex, nofollow" }],
  ];
  for (const [path, want] of cases) {
    const res = await fetch(`http://localhost:${String(PORT)}${path}`);
    for (const [k, v] of Object.entries(want)) {
      const got = res.headers.get(k);
      if (got === v) ok(`${path}  ${k}: ${v}`);
      else bad(`${path}  ${k}: expected "${v}", got "${String(got)}"`);
    }
    if (path === "/") {
      const csp = res.headers.get("content-security-policy-report-only");
      if (csp === null) bad("/ has no Content-Security-Policy-Report-Only");
      else {
        ok("/ carries Content-Security-Policy-Report-Only");
        if (/media-src/.test(csp)) ok("CSP names media-src explicitly");
        else ok("CSP has no media-src - it falls back to default-src 'self' (same-origin video allowed)");
        if (res.headers.get("content-security-policy") !== null)
          bad("an ENFORCING Content-Security-Policy is also being sent");
      }
    }
  }
}

const browser = await puppeteer.launch({
  executablePath: chrome(),
  headless: true,
  args: [
    "--headless=new",
    "--enable-unsafe-swiftshader",
    "--use-gl=angle",
    "--hide-scrollbars",
    "--autoplay-policy=no-user-gesture-required",
  ],
});

/* Collect violations from the page itself. The securitypolicyviolation event
   fires for Report-Only too, and carries the directive that was violated. */
const HOOK = `
window.__csp = [];
document.addEventListener('securitypolicyviolation', (e) => {
  window.__csp.push({
    directive: e.effectiveDirective || e.violatedDirective,
    blocked: String(e.blockedURI).slice(0, 160),
    disposition: e.disposition,
    sourceFile: String(e.sourceFile || '').slice(0, 160),
    line: e.lineNumber,
    col: e.columnNumber,
  });
});
`;

async function run(locale, label) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await page.evaluateOnNewDocument(HOOK);

  /* Chrome's own CSP message is the authority: it prints the hash the browser
     computed and requires. Collected from the Log domain so it is Chrome
     talking, not us. */
  const cdp = await page.createCDPSession();
  const browserLog = [];
  await cdp.send("Log.enable");
  cdp.on("Log.entryAdded", ({ entry }) => {
    if (/Content Security Policy/i.test(entry.text)) browserLog.push(entry.text.replace(/\s+/g, " ").trim());
  });

  const mediaStatus = [];
  page.on("response", (r) => {
    if (r.url().includes("/media/")) mediaStatus.push([r.url().split("/media/")[1], r.status()]);
  });
  await page.goto(`http://localhost:${String(PORT)}/#/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(`localStorage.setItem('nns.locale.v2','${locale}')`);
  await page.reload({ waitUntil: "domcontentloaded" });
  await wait(5000);

  const t0 = await page.evaluate(`JSON.stringify((() => {
    const v = document.querySelector('.hero-plate-video');
    if (v === null) return null;
    return { src: v.currentSrc, readyState: v.readyState, t: v.currentTime, paused: v.paused,
             w: v.videoWidth, h: v.videoHeight };
  })())`);
  const before = JSON.parse(t0);
  await wait(2500);
  const after = JSON.parse(
    await page.evaluate(
      `JSON.stringify((() => { const v = document.querySelector('.hero-plate-video');
        return v === null ? null : { readyState: v.readyState, t: v.currentTime, paused: v.paused }; })())`,
    ),
  );

  /* scroll the whole runway, the curtain, and Act 2 - the video keeps playing
     behind the curtain, so any media/CSP problem has every chance to fire */
  const h = await page.evaluate("document.documentElement.scrollHeight");
  for (let y = 0; y <= h; y += 400) {
    await page.evaluate(`window.scrollTo(0, ${String(y)})`);
    await wait(60);
  }
  await page.evaluate("window.scrollTo(0, 0)");
  await wait(1500);

  const csp = JSON.parse(await page.evaluate("JSON.stringify(window.__csp)"));
  await page.close();
  return { label, before, after, csp, mediaStatus, browserLog };
}

console.log("\nB - the hero video, served from dist/media through the real headers");
const runs = [await run("en", "EN"), await run("ar", "AR")];
for (const r of runs) {
  if (r.before === null) {
    bad(`${r.label}: no .hero-plate-video element in the DOM`);
    continue;
  }
  const { before, after } = r;
  console.log(
    `  ${r.label}  src=${before.src.replace(`http://localhost:${String(PORT)}`, "")}  ` +
      `${String(before.w)}x${String(before.h)}  readyState ${String(before.readyState)} -> ${String(after.readyState)}  ` +
      `t ${before.t.toFixed(2)} -> ${after.t.toFixed(2)}  paused=${String(after.paused)}`,
  );
  if (after.readyState >= 2) ok(`${r.label}: readyState ${String(after.readyState)} >= 2 (HAVE_CURRENT_DATA)`);
  else bad(`${r.label}: readyState ${String(after.readyState)} < 2 - the video never got usable data`);
  if (after.t > before.t) ok(`${r.label}: currentTime advanced ${(after.t - before.t).toFixed(2)}s - it is PLAYING`);
  else bad(`${r.label}: currentTime did not advance (${before.t.toFixed(2)} -> ${after.t.toFixed(2)})`);
  if (before.w > 0) ok(`${r.label}: decoded ${String(before.w)}x${String(before.h)}`);
  else bad(`${r.label}: videoWidth 0 - nothing decoded`);
  const b = r.mediaStatus.filter(([, s]) => s >= 400);
  if (b.length === 0) ok(`${r.label}: ${String(r.mediaStatus.length)} /media/ response(s), none >= 400`);
  else bad(`${r.label}: ${String(b.length)} failing /media/ response(s): ${JSON.stringify(b)}`);
}

console.log("\nC - CSP Report-Only violations (ANY violation fails)");
for (const r of runs) {
  if (r.csp.length === 0 && r.browserLog.length === 0) {
    ok(`${r.label}: 0 violations across load + full scroll + Act 2`);
    continue;
  }
  bad(
    `${r.label}: ${String(Math.max(r.csp.length, r.browserLog.length))} CSP violation(s) - ` +
      `the policy and the page disagree`,
  );
  for (const v of r.csp)
    console.log(`        ${v.directive} <- ${v.blocked}  @ ${v.sourceFile}:${String(v.line)}:${String(v.col)}`);
  /* Chrome's wording carries the hash/source it actually requires - print it
     verbatim rather than paraphrasing, because it is the fix instruction. */
  for (const t of new Set(r.browserLog)) console.log(`        browser: ${t}`);
}

await browser.close();
srv.close();

console.log(
  problems.length === 0
    ? "\nPASS - a build from git alone plays the shipped video under the real headers\n" +
      "       and reports ZERO Content-Security-Policy-Report-Only violations"
    : `\nFAIL - ${String(problems.length)} problem(s):\n  - ${problems.join("\n  - ")}`,
);
process.exit(problems.length === 0 ? 0 : 1);
