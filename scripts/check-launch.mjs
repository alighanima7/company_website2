/**
 * `npm run check:launch` — READ-ONLY consistency check for the deployment
 * configuration. Writes nothing; exits 1 if anything disagrees.
 *
 * The pre-launch search block and the CSP are spread across four files that
 * cannot read each other:
 *
 *   src/launchFlags.ts PRELAUNCH_NOINDEX -> <meta robots> + robots.txt
 *                      WATERMARKED_DEMO_CLIP, HERO_MEDIA_DEFAULT
 *   public/_headers    Cloudflare Pages (the real host): X-Robots-Tag + CSP
 *   vercel.json        the Vercel phone-test preview: same rules
 *   index.html         the inline theme bootstrap the CSP hash covers
 *
 * This script is the safety net. It catches the two failures that are
 * otherwise silent:
 *
 *   1. a HALF-FINISHED LAUNCH — the flag flipped but an X-Robots-Tag left
 *      behind (or the reverse), which either keeps the live site out of
 *      Google or exposes an unfinished one;
 *   2. a BROKEN CSP HASH — someone edits the inline bootstrap in
 *      index.html, which changes its SHA-256 and silently invalidates
 *      script-src. Under Report-Only that is a console warning; once the
 *      CSP is enforcing it is a blank page.
 *   3. HERO MEDIA REFERENCED BUT NOT SHIPPED — the hero video lives in the
 *      gitignored public/media/ and is gated behind HERO_MEDIA (see
 *      vite.config.ts). A build that references /media/ without carrying
 *      the files would 404 in production, which is also the signal that the
 *      flag's dead-code elimination has stopped working.
 *
 * public/404.html is deliberately NOT checked: a 404 is never indexable, so
 * its noindex meta is permanent and independent of the launch flag.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";

const problems = [];
const notes = [];

function fail(msg) {
  problems.push(msg);
  console.log(`  FAIL  ${msg}`);
}
function ok(msg) {
  console.log(`  ok    ${msg}`);
}
function note(msg) {
  notes.push(msg);
  console.log(`  --    ${msg}`);
}
/* A state that is ALLOWED but must not go unnoticed. Unlike `note` it is
   repeated in the summary, because the thing it reports — shipping the
   watermarked demo clip — is temporary by definition. */
const warnings = [];
function warn(msg) {
  warnings.push(msg);
  console.log(`  WARN  ${msg}`);
}
function read(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

/** Parse Cloudflare Pages `_headers`: "/path" lines, indented "Name: value". */
function parseHeadersFile(text) {
  const out = new Map();
  let current = null;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (line.trim() === "" || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line) && line.startsWith("/")) {
      current = line.trim();
      if (!out.has(current)) out.set(current, new Map());
      continue;
    }
    const m = /^\s+([A-Za-z0-9-]+):\s*(.*)$/.exec(line);
    if (m !== null && current !== null) out.get(current).set(m[1].toLowerCase(), m[2].trim());
  }
  return out;
}

/** Parse vercel.json's headers array into the same shape. */
function parseVercel(json) {
  const out = new Map();
  for (const entry of json.headers ?? []) {
    const src = entry.source;
    if (!out.has(src)) out.set(src, new Map());
    for (const h of entry.headers ?? []) out.get(src).set(h.key.toLowerCase(), h.value.trim());
  }
  return out;
}

/** `/assets/(.*)` and `/assets/*` describe the same paths. */
function normalizePath(p) {
  return p.replace(/\(\.\*\)$/, "*");
}
function normalizeMap(map) {
  const out = new Map();
  for (const [path, headers] of map) {
    const key = normalizePath(path);
    const merged = out.get(key) ?? new Map();
    for (const [k, v] of headers) merged.set(k, v);
    out.set(key, merged);
  }
  return out;
}

console.log("\n=== Launch configuration check ===\n");

/* ── 1. The flag ───────────────────────────────────────────────────────── */
const viteCfg = read("vite.config.ts");
if (viteCfg === null) {
  fail("vite.config.ts not found");
  process.exit(1);
}
/* The flags moved to src/launchFlags.ts — one file for the three switches
   that have to be flipped together (see section 9). Still parsed as TEXT:
   a check that imported the value it is checking could be fooled by a
   build, and this must work on a plain checkout. */
const launchFlagsSrc = read("src/launchFlags.ts") ?? "";
const flagMatch = /^export const PRELAUNCH_NOINDEX = (true|false);/m.exec(launchFlagsSrc);
if (flagMatch === null) {
  fail("could not find `export const PRELAUNCH_NOINDEX = true|false;` in src/launchFlags.ts");
  process.exit(1);
}
const noindex = flagMatch[1] === "true";
const originMatch = /^const SITE_ORIGIN = "([^"]+)";/m.exec(viteCfg);
console.log(`[1] vite.config.ts`);
ok(`PRELAUNCH_NOINDEX = ${String(noindex)}  ${noindex ? "(pre-launch: search engines blocked)" : "(LAUNCHED: site is indexable)"}`);
if (originMatch === null) fail("could not find `const SITE_ORIGIN = \"…\";` in vite.config.ts");
else {
  ok(`SITE_ORIGIN = ${originMatch[1]}`);
  if (originMatch[1].endsWith("/")) fail("SITE_ORIGIN must not end with a trailing slash");
}

/* ── The CSP hash of an inline script ─────────────────────────────────────
   A browser hashes the script's TEXT as the HTML parser sees it, and the
   parser preprocesses its input stream first: every CR becomes LF, and the
   LF of a CRLF pair is folded into it (HTML Standard, "Preprocessing the
   input stream"). So on a CRLF checkout the raw bytes hash to a value no
   browser will ever ask for.

   Hashing the raw bytes is exactly how 41b628f shipped a policy whose hash
   matched nothing, on any platform, while this check reported `ok` - because
   it recomputed the same wrong value and agreed with itself. Normalising
   here makes the result independent of the checkout's line endings, which is
   the only way the committed hash can be right for everyone.

   The .gitattributes rule keeps index.html LF on disk as well, so raw and
   normalised agree; this normalisation is what makes that belt-and-braces
   rather than load-bearing. */
function cspHash(scriptText) {
  const asParsed = scriptText.replace(/\r\n?/g, "\n");
  return `sha256-${createHash("sha256").update(asParsed, "utf8").digest("base64")}`;
}

/* ── 2. The inline-bootstrap hash the CSP depends on ──────────────────── */
console.log(`\n[2] CSP hash vs the inline bootstrap in index.html`);
const indexHtml = read("index.html");
let expectedHash = null;
if (indexHtml === null) fail("index.html not found");
else {
  const inline = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/.exec(indexHtml);
  if (inline === null) fail("no inline <script> found in index.html");
  else {
    expectedHash = cspHash(inline[1]);
    const normalised = inline[1].replace(/\r\n?/g, "\n");
    ok(
      `inline script is ${String(Buffer.byteLength(normalised, "utf8"))} bytes as the parser sees it ` +
        `-> '${expectedHash}'`,
    );
    if (normalised !== inline[1]) {
      ok(
        `index.html has CRLF on disk (${String(Buffer.byteLength(inline[1], "utf8"))} raw bytes) - hashed ` +
          `NORMALISED, which is what the browser does. Do not "refresh" this hash from the raw bytes.`,
      );
    }
  }
}

/* ── 3. public/_headers ────────────────────────────────────────────────── */
console.log(`\n[3] public/_headers  (Cloudflare Pages - PRIMARY)`);
const headersText = read("public/_headers");
let cfMap = new Map();
if (headersText === null) fail("public/_headers not found");
else {
  cfMap = normalizeMap(parseHeadersFile(headersText));
  const robots = [...cfMap.values()].some((h) => h.has("x-robots-tag"));
  if (robots === noindex) {
    ok(`X-Robots-Tag ${robots ? "present" : "absent"} - agrees with the flag`);
  } else if (noindex) {
    fail("PRELAUNCH_NOINDEX is true but public/_headers has NO X-Robots-Tag - the host will let crawlers in");
  } else {
    fail("PRELAUNCH_NOINDEX is false but public/_headers still sends X-Robots-Tag: noindex - the live site will stay out of search");
  }

  const csp = [...cfMap.values()]
    .map((h) => h.get("content-security-policy-report-only") ?? h.get("content-security-policy"))
    .find((v) => v !== undefined);
  if (csp === undefined) fail("no CSP header in public/_headers");
  else {
    if (expectedHash !== null && !csp.includes(`'${expectedHash}'`)) {
      fail(`CSP script-src does not contain the current bootstrap hash. Expected '${expectedHash}'. The inline script in index.html was edited - update public/_headers AND vercel.json.`);
    } else if (expectedHash !== null) {
      ok("CSP script-src carries the current bootstrap hash");
    }
    if (csp.includes("report-only") === false && [...cfMap.values()].some((h) => h.has("content-security-policy"))) {
      note("CSP is ENFORCING (not Report-Only) - make sure a full zero-violation pass was done");
    } else {
      ok("CSP is Report-Only (safe mode)");
    }
    /* Directive-specific, not a substring search: `blob:` also appears in
       worker-src, so a plain includes() would miss its removal from
       img-src — the one place it is load-bearing. */
    const imgSrc = /(?:^|;)\s*img-src\s([^;]*)/.exec(csp);
    if (imgSrc === null) fail("CSP has no img-src directive");
    else if (!/\bblob:/.test(imgSrc[1])) {
      fail("CSP img-src is missing blob: - GLTFLoader turns the EXT_texture_webp textures inside the GLBs into blob URLs, so every model would render untextured");
    } else ok("CSP img-src allows blob: (required by the GLB textures)");
  }
}

/* ── 4. vercel.json ────────────────────────────────────────────────────── */
console.log(`\n[4] vercel.json  (Vercel preview mirror)`);
const vercelText = read("vercel.json");
let vcMap = new Map();
if (vercelText === null) {
  note("vercel.json not found - skipping (only needed for the Vercel preview)");
} else {
  let json = null;
  try {
    json = JSON.parse(vercelText);
  } catch (e) {
    fail(`vercel.json is not valid JSON: ${String(e.message)}`);
  }
  if (json !== null) {
    vcMap = normalizeMap(parseVercel(json));
    if (json.rewrites !== undefined || json.routes !== undefined || json.cleanUrls !== undefined) {
      note("vercel.json defines rewrites/routes/cleanUrls - the hash router needs none, and Cloudflare Pages cannot mirror them");
    }
    const robots = [...vcMap.values()].some((h) => h.has("x-robots-tag"));
    if (robots === noindex) {
      ok(`X-Robots-Tag ${robots ? "present" : "absent"} - agrees with the flag`);
    } else if (noindex) {
      fail("PRELAUNCH_NOINDEX is true but vercel.json has NO X-Robots-Tag");
    } else {
      fail("PRELAUNCH_NOINDEX is false but vercel.json still sends X-Robots-Tag: noindex");
    }
    const csp = [...vcMap.values()]
      .map((h) => h.get("content-security-policy-report-only") ?? h.get("content-security-policy"))
      .find((v) => v !== undefined);
    if (csp === undefined) fail("no CSP header in vercel.json");
    else if (expectedHash !== null && !csp.includes(`'${expectedHash}'`)) {
      fail(`vercel.json CSP does not contain the current bootstrap hash '${expectedHash}'`);
    } else ok("CSP script-src carries the current bootstrap hash");
  }
}

/* ── 5. Do the two header files agree? ─────────────────────────────────── */
console.log(`\n[5] public/_headers vs vercel.json`);
if (cfMap.size > 0 && vcMap.size > 0) {
  const paths = new Set([...cfMap.keys(), ...vcMap.keys()]);
  let diffs = 0;
  for (const path of [...paths].sort()) {
    const a = cfMap.get(path);
    const b = vcMap.get(path);
    if (a === undefined) {
      fail(`${path} is configured in vercel.json but missing from public/_headers`);
      diffs++;
      continue;
    }
    if (b === undefined) {
      fail(`${path} is configured in public/_headers but missing from vercel.json`);
      diffs++;
      continue;
    }
    for (const key of new Set([...a.keys(), ...b.keys()])) {
      const av = a.get(key);
      const bv = b.get(key);
      if (av !== bv) {
        fail(`${path} -> ${key} differs:\n          _headers:    ${av ?? "(absent)"}\n          vercel.json: ${bv ?? "(absent)"}`);
        diffs++;
      }
    }
  }
  if (diffs === 0) ok(`all ${paths.size} path rules match on every header`);
} else {
  note("skipped - one of the two files could not be parsed");
}

/* ── 6. Built output, if present ───────────────────────────────────────── */
console.log(`\n[6] dist/  (last build)`);
if (!existsSync("dist")) {
  note("no dist/ - run `npm run build` to check the generated artifacts too");
} else {
  const distHtml = read("dist/index.html");
  if (distHtml === null) fail("dist/index.html missing");
  else {
    const hasMeta = /<meta[^>]+name=["']robots["'][^>]*noindex/i.test(distHtml);
    if (hasMeta === noindex) ok(`<meta name="robots"> ${hasMeta ? "present" : "absent"} - agrees with the flag`);
    else if (noindex) fail("flag is true but dist/index.html has no robots meta - rebuild");
    else fail("flag is false but dist/index.html still has a noindex robots meta - rebuild");

    if (distHtml.includes("__SITE_ORIGIN__")) fail("dist/index.html still contains the literal __SITE_ORIGIN__ token - the vite plugin did not run");
    else ok("__SITE_ORIGIN__ was substituted");

    const inlineDist = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/.exec(distHtml);
    if (inlineDist !== null && expectedHash !== null) {
      const builtHash = cspHash(inlineDist[1]);
      if (builtHash === expectedHash) ok("built inline script hashes identically to the source");
      else fail(`the BUILT inline script hash '${builtHash}' differs from the source '${expectedHash}' - something transformed index.html`);
    }
  }

  const distRobots = read("dist/robots.txt");
  if (distRobots === null) fail("dist/robots.txt missing - the vite plugin did not emit it");
  else {
    const disallows = /^\s*Disallow:\s*\/\s*$/m.test(distRobots);
    if (disallows === noindex) ok(`robots.txt ${disallows ? "disallows all" : "allows crawling"} - agrees with the flag`);
    else if (noindex) fail("flag is true but dist/robots.txt does not Disallow: / - rebuild");
    else fail("flag is false but dist/robots.txt still has Disallow: / - rebuild");
  }

  if (existsSync("dist/_headers")) ok("dist/_headers was copied (Cloudflare Pages will read it)");
  else fail("dist/_headers missing - Cloudflare Pages would serve NO custom headers");

  if (existsSync("dist/404.html")) ok("dist/404.html was copied");
  else fail("dist/404.html missing - unknown paths would fall back to the host's default page");
}

/* ── 7. Hero media: reference vs payload ───────────────────────────────────
   The hero clip now SHIPS: public/media/ is tracked and HERO_MEDIA defaults
   to true (src/launchFlags.ts). Whether it is the watermarked demo is
   section 9's question — this one only checks the two halves agree:

     flag ON  -> every /media/ URL the bundle emits has a file behind it;
     flag OFF -> the bundle contains no /media/ string at all, because the
                 literal-false `define` eliminated the branch.

   Either is a valid build. A reference with no payload is not: that build
   would 404 in production. */
console.log(`
[7] hero media  (HERO_MEDIA build switch)`);
if (!existsSync("dist")) {
  note("no dist/ - build first to check the hero media invariant too");
} else {
  const scanned = ["dist/index.html"];
  if (existsSync("dist/assets")) {
    for (const f of readdirSync("dist/assets")) {
      if (f.endsWith(".js") || f.endsWith(".css")) scanned.push(`dist/assets/${f}`);
    }
  }
  const referenced = new Set();
  for (const file of scanned) {
    for (const m of (read(file) ?? "").matchAll(/\/media\/[A-Za-z0-9._-]+/g)) referenced.add(m[0]);
  }
  const missing = [...referenced].filter((url) => !existsSync(`dist${url}`));
  const hasPayload = existsSync("dist/media");

  if (referenced.size === 0) {
    /* dist/media is present in EVERY build now, because Vite copies all of
       public/ wholesale and the clip is tracked. Its presence therefore
       says nothing; the bundle having no /media/ string is what proves the
       literal-false `define` eliminated the branch. */
    ok(
      hasPayload
        ? "no /media/ reference in the bundle - a HERO_MEDIA=OFF build (dist/media is just public/ being copied)"
        : "no /media/ reference and no dist/media - a HERO_MEDIA=OFF build",
    );
  } else if (missing.length > 0) {
    fail(
      `the build references ${String(missing.length)} hero media file(s) that dist/ does not carry: ` +
        `${missing.join(", ")}. This build would 404 in production. Either build with ` +
        `\`HERO_MEDIA=0\`, or run \`npm run video\` to produce them.`,
    );
  } else {
    ok(`all ${String(referenced.size)} referenced hero media file(s) are present (HERO_MEDIA=ON)`);
  }
}

/* ── 8. Shader diagnostics must be OFF in the shipped bundle ──────────────
   `renderer.debug.checkShaderErrors` defaults to TRUE in three, and it is
   the only caller of getProgramInfoLog/getShaderInfoLog. Measured on a
   single momentum scroll over Home: 340ms in getProgramInfoLog and 39ms in
   getShaderInfoLog — 41% of all script time in the trace, 55% on the phone
   profile — because querying link status blocks on the driver.

   Stage sets it from `import.meta.env.DEV || PERF`. Vite folds DEV to
   `false` in a production build, leaving only the runtime `?perf=1` flag,
   so what this asserts is that nothing re-enables it unconditionally. */
console.log(`
[8] shader diagnostics  (renderer.debug.checkShaderErrors)`);
if (!existsSync("dist/assets")) {
  note("no dist/assets - build first to check the shader-diagnostics invariant");
} else {
  const js = readdirSync("dist/assets").filter((f) => f.endsWith(".js"));
  let mentions = 0;
  const forced = [];
  for (const f of js) {
    const src = readFileSync(`dist/assets/${f}`, "utf8");
    if (!src.includes("checkShaderErrors")) continue;
    mentions += 1;
    /* Minified `true` is `!0`. Any of these would mean the shipped bundle
       turns the diagnostics on regardless of the perf flag. */
    for (const bad of ["checkShaderErrors=!0", "checkShaderErrors = !0", "checkShaderErrors=true", "checkShaderErrors = true"]) {
      if (src.includes(bad)) forced.push(`${f}: ${bad}`);
    }
  }
  if (mentions === 0) {
    fail(
      "no bundle sets renderer.debug.checkShaderErrors\n" +
        "   three defaults it to TRUE, so the shipped build would call\n" +
        "   getProgramInfoLog on every shader link (measured 340ms over one scroll).",
    );
  } else if (forced.length > 0) {
    fail(`checkShaderErrors is forced ON in the shipped bundle:\n   ${forced.join("\n   ")}`);
  } else {
    ok(`set, and never forced on (${String(mentions)} bundle${mentions === 1 ? "" : "s"} reference it)`);
  }
}

/* ── 9. The watermarked demo clip vs the search block ─────────────────────
   public/media/ holds a clip with a third-party generator's watermark
   burned into it. It is tracked and it ships, on purpose, so the site can
   be shown to the company — and that is only acceptable while the site is
   blocked from search.

   This section is the gate that keeps those two facts tied together. While
   the marker is true the build is allowed, with a warning; the moment
   anyone tries to make the site public with the watermarked clip still in
   place, the check fails and the build is not shippable. */
console.log(`
[9] watermarked demo clip  (WATERMARKED_DEMO_CLIP)`);
{
  const flags = read("src/launchFlags.ts") ?? "";
  const flagOf = (name) => {
    const m = new RegExp(`export const ${name}\\s*=\\s*(true|false)`).exec(flags);
    return m === null ? null : m[1] === "true";
  };
  const demo = flagOf("WATERMARKED_DEMO_CLIP");
  const noindexFlag = flagOf("PRELAUNCH_NOINDEX");

  if (demo === null || noindexFlag === null) {
    fail(
      "could not read WATERMARKED_DEMO_CLIP / PRELAUNCH_NOINDEX from src/launchFlags.ts\n" +
        "   Both must be a plain `export const NAME = true|false` on one line:\n" +
        "   this check parses the file as text so it cannot be fooled by a build.",
    );
  } else if (!demo) {
    ok("marker is false - the shipped clip is not the watermarked demo");
  } else {
    /* The four layers that keep the site out of search. Each is checked
       against its real artefact, not against the flag that is supposed to
       produce it. */
    const layers = [
      ["PRELAUNCH_NOINDEX", noindexFlag],
      [
        "robots.txt disallows /",
        /^\s*Disallow:\s*\/\s*$/m.test(read("dist/robots.txt") ?? ""),
      ],
      [
        "meta robots noindex in dist/index.html",
        /<meta[^>]+name=["']robots["'][^>]+noindex/i.test(read("dist/index.html") ?? ""),
      ],
      [
        "X-Robots-Tag in public/_headers",
        /^\s*X-Robots-Tag:\s*noindex/im.test(read("public/_headers") ?? ""),
      ],
      [
        "X-Robots-Tag in vercel.json",
        /"X-Robots-Tag"\s*:?[\s,]*"?[^"]*"?\s*,?\s*"value"\s*:\s*"noindex/i.test(
          read("vercel.json") ?? "",
        ) || /"key"\s*:\s*"X-Robots-Tag"[\s\S]{0,80}?noindex/i.test(read("vercel.json") ?? ""),
      ],
    ];
    const missing = layers.filter(([, present]) => present !== true).map(([name]) => name);
    const noDist = !existsSync("dist/robots.txt") && !existsSync("dist/index.html");

    if (noDist) {
      note("no dist/ - build first to check the noindex layers that the build produces");
    }
    if (missing.length > 0) {
      fail(
        `the WATERMARKED demo clip is shipping but the search block is incomplete.\n` +
          `   Missing: ${missing.join(", ")}.\n` +
          `   Either restore every layer, or replace the clip and set\n` +
          `   WATERMARKED_DEMO_CLIP = false in src/launchFlags.ts (docs/HERO_MEDIA.md).`,
      );
    } else {
      ok("marker is true and all four noindex layers are in place");
      warn(
        "THE SHIPPED HERO CLIP IS THE WATERMARKED DEMO.\n" +
          "   public/media/hero-854.mp4 carries a third-party generator's watermark\n" +
          "   and is tracked in git on purpose, so the site can be shown internally.\n" +
          "   The site is held out of search while this is true - and this check will\n" +
          "   FAIL if anyone tries to launch without replacing it.\n" +
          "   To replace: docs/HERO_MEDIA.md",
      );
    }
  }
}

/* ── 10. No committed env file may carry a secret ─────────────────────────
   The build switches live in src/launchFlags.ts precisely so the repo does
   not need a tracked `.env`. If one ever appears anyway, it must be public
   flags only — this fails on anything that looks like a credential. */
console.log(`
[10] committed env files`);
{
  const tracked = ["/.env", "/.env.production", "/.env.development"]
    .map((f) => f.slice(1))
    .filter((f) => existsSync(f));
  if (tracked.length === 0) {
    ok("none - the build switches live in src/launchFlags.ts");
  } else {
    for (const f of tracked) {
      const body = read(f) ?? "";
      if (!/PUBLIC FLAGS ONLY, NO SECRETS/.test(body)) {
        fail(
          `${f} exists but does not begin with the required banner.\n` +
            `   Add: # PUBLIC FLAGS ONLY, NO SECRETS`,
        );
      }
      const suspects = body
        .split(/\r?\n/)
        .filter((line) => !line.trim().startsWith("#") && line.includes("="))
        .filter((line) => /(KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|PRIVATE)/i.test(line.split("=")[0]));
      if (suspects.length > 0) {
        fail(
          `${f} contains ${String(suspects.length)} entr${suspects.length === 1 ? "y" : "ies"} ` +
            `whose NAME looks like a credential:\n   ${suspects.map((l) => l.split("=")[0].trim()).join(", ")}\n` +
            `   Committed env files are public flags only.`,
        );
      }
      if (/PUBLIC FLAGS ONLY, NO SECRETS/.test(body) && suspects.length === 0) {
        ok(`${f} - banner present, no credential-shaped names`);
      }
    }
  }
}

/* ── Summary ───────────────────────────────────────────────────────────── */
console.log("\n=== Summary ===");
if (problems.length === 0) {
  console.log(`  PASS - configuration is consistent (${String(notes.length)} note${notes.length === 1 ? "" : "s"})`);
  for (const w of warnings) {
    console.log(`\n  !! WARNING: ${w.split("\n")[0]}`);
  }
  console.log(noindex
    ? "  Current state: PRE-LAUNCH. Search engines are blocked by all three mechanisms."
    : "  Current state: LAUNCHED. The site is indexable.");
  process.exit(0);
}
console.log(`  ${String(problems.length)} problem${problems.length === 1 ? "" : "s"} found:`);
problems.forEach((p, i) => {
  console.log(`   ${String(i + 1)}. ${p.split("\n")[0]}`);
});
console.log("\n  See the \"Deployment and launch\" section in README.md.");
process.exit(1);
