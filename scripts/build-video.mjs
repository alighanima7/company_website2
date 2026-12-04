/**
 * Hero plate pipeline: bakes the raw control-room export in 3d_model/ into the
 * looping hero media in public/media/. Run `npm run video` after dropping a new
 * clip in at the same path.
 *
 *   ping-pong (seamless loop) → H.264 MP4, audio stripped, +faststart
 *                             → WebP poster from the first frame
 *
 * WHY PING-PONG, NOT A CROSSFADE: the shot is one continuous dolly-IN, so
 * blending the tail over the head would ghost a zoomed-in frame against a
 * zoomed-out one. Playing it forward then backward turns the dolly into a slow
 * breathing push-pull that is seamless by construction. The naive
 * `reverse,concat` duplicates a frame at BOTH folds (the last frame ends the
 * forward pass and opens the reversed one; the first frame does the same at the
 * wrap), so the reversed stream is trimmed to frames 1..N-2. Measured on the
 * shipped encode — mean |delta| between adjacent frames, sampled across the full
 * raster: 1.32/1.34 at the fold against 1.34 for an ordinary adjacent pair, i.e.
 * indistinguishable from normal motion (a hard cut scores 15.28).
 *
 * NO RESOLUTION LADDER BY DEFAULT: the current source is 854x480. A 720p/1080p
 * tier would be a pure upscale — more bytes, no detail. The ladder below is
 * gated on the SOURCE height, so dropping a clean 1920x1080 export at the same
 * path and re-running emits the 1920 + 1280 tiers automatically.
 *
 * NO WEBM: VP9 saves ~200 kB on a ~470 kB file while adding a second decode
 * path, and H.264 has hardware decode essentially everywhere — which is what
 * matters on the integrated GPU this project targets, where the video decoder
 * and WebGL share memory bandwidth.
 *
 * `npm run video -- --measure` re-fits the holographic platform's rim ellipse
 * against whatever is at the input path and prints a paste-ready constants block
 * for src/heroAnchor.ts. Run it whenever the clip is replaced: the app's anchor
 * math is the only thing that encodes the clip's framing.
 */
import { execFileSync } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";

const INPUT = "3d_model/background.mp4";
const OUT_DIR = "public/media";

/* ── ffmpeg presence ───────────────────────────────────────────────────────
   Never install anything: say what is missing and stop. */
function requireFfmpeg() {
  for (const bin of ["ffmpeg", "ffprobe"]) {
    try {
      execFileSync(bin, ["-version"], { stdio: "ignore" });
    } catch {
      console.error(
        `${bin} is not on PATH. Install FFmpeg (it ships both binaries) and re-run.\n` +
          `  winget install Gyan.FFmpeg     (Windows)\n` +
          `  brew install ffmpeg            (macOS)`,
      );
      process.exit(1);
    }
  }
}

function ffmpeg(args) {
  execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { stdio: "inherit" });
}

/** Probe the one video stream we care about. */
function probe(input) {
  const raw = execFileSync(
    "ffprobe",
    [
      "-v", "error",
      "-select_streams", "v:0",
      "-show_entries", "stream=width,height,nb_frames,r_frame_rate,duration",
      "-of", "json",
      input,
    ],
    { encoding: "utf8" },
  );
  const s = JSON.parse(raw).streams[0];
  if (s === undefined) {
    console.error(`${input} has no video stream.`);
    process.exit(1);
  }
  const [num, den] = s.r_frame_rate.split("/").map(Number);
  return {
    width: Number(s.width),
    height: Number(s.height),
    frames: Number(s.nb_frames),
    fps: num / den,
    duration: Number(s.duration),
  };
}

/* ── The ping-pong filtergraph ─────────────────────────────────────────────
   Quoting note: these args go straight to execFileSync with no shell, so the
   single quotes are ffmpeg's OWN filtergraph quoting (they protect the commas
   inside `between(n,1,N)` from the filter separator) — not shell quoting, and
   they must not be backslash-escaped. */
function pingPong(frames) {
  return (
    "[0:v]split[a][b];" +
    `[b]reverse,select='between(n,1,${String(frames - 2)})',setpts=N/FRAME_RATE/TB[r];` +
    "[a][r]concat=n=2:v=1:a=0[v]"
  );
}

/** One MP4 tier. `scaleTo` is a target WIDTH, or null for native. */
function encodeMp4(input, output, info, scaleTo) {
  // The ping-pong graph ends on [v]; a scaled tier chains one more link onto
  // it. -2 keeps the height even (yuv420p requires it) while holding aspect.
  const graph =
    scaleTo === null
      ? pingPong(info.frames)
      : `${pingPong(info.frames)};[v]scale=${String(scaleTo)}:-2:flags=lanczos[vs]`;
  ffmpeg([
    "-i", input,
    // Audio is stripped here, not muted in the markup: the element is
    // decorative and must never carry a track at all.
    "-an",
    "-filter_complex", graph,
    "-map", scaleTo === null ? "[v]" : "[vs]",
    "-c:v", "libx264",
    "-preset", "slow",
    "-crf", "23",
    "-pix_fmt", "yuv420p",
    "-profile:v", "high",
    // Deliberately NO -g: forcing a 2s GOP on this clip cost 28% more bytes
    // (585 kB vs 458 kB) for a file that is never seeked.
    "-movflags", "+faststart",
    output,
  ]);
}

function encodePoster(input, output) {
  ffmpeg(["-i", input, "-frames:v", "1", "-c:v", "libwebp", "-quality", "82", output]);
}

/* ── Platform anchor measurement (--measure) ───────────────────────────────
   Fits the rim of the glowing holographic platform: for each sampled frame,
   scan the lower band for the platform's bright cyan/teal pixels and take the
   WIDEST row — for an ellipse that row IS the horizontal diameter, so its
   y gives the centre and its half-width gives the radius. The brightness test
   keys on "much more green+blue than red", which the warm city lights and the
   cool wall screens both fail. */
function measureAnchor(input, info) {
  const { width: W, height: H, frames } = info;
  const step = Math.max(1, Math.floor(frames / 9));
  const buf = execFileSync(
    "ffmpeg",
    [
      "-v", "error",
      "-i", input,
      // The last frame is forced in on top of the even stride: fyEnd/rxEnd
      // describe the END of the dolly, so sampling must actually reach it
      // (a bare stride stops short whenever it does not divide the count).
      "-vf", `select='not(mod(n,${String(step)}))+eq(n,${String(frames - 1)})'`,
      "-fps_mode", "passthrough",
      "-f", "rawvideo",
      "-pix_fmt", "rgb24",
      "-",
    ],
    { maxBuffer: 1 << 30 },
  );

  const frameBytes = W * H * 3;
  const count = Math.floor(buf.length / frameBytes);
  const rows = [];

  for (let f = 0; f < count; f += 1) {
    const base = f * frameBytes;
    let bestWidth = 0;
    let bestY = 0;
    let bestLo = 0;
    let bestHi = 0;
    for (let y = Math.floor(0.55 * H); y < Math.floor(0.95 * H); y += 1) {
      let lo = -1;
      let hi = -1;
      for (let x = Math.floor(0.1 * W); x < Math.floor(0.92 * W); x += 1) {
        const i = base + (y * W + x) * 3;
        const r = buf[i];
        const g = buf[i + 1];
        const b = buf[i + 2];
        if (g > 130 && b > 130 && (g + b) / 2 - r > 35) {
          if (lo < 0) lo = x;
          hi = x;
        }
      }
      if (lo >= 0 && hi - lo > bestWidth) {
        bestWidth = hi - lo;
        bestY = y;
        bestLo = lo;
        bestHi = hi;
      }
    }
    if (bestWidth > 0) {
      rows.push({
        cx: (bestLo + bestHi) / 2 / W,
        cy: bestY / H,
        rx: bestWidth / 2 / W,
      });
    }
  }

  if (rows.length < 2) {
    console.error("Could not fit the platform ellipse — is this the right clip?");
    process.exit(1);
  }

  const first = rows[0];
  const last = rows[rows.length - 1];
  const fx = rows.reduce((a, r) => a + r.cx, 0) / rows.length;

  const f4 = (n) => n.toFixed(4);
  console.log(`\nFitted ${String(rows.length)} frames of ${input} (${String(W)}x${String(H)}):\n`);
  for (const r of rows) {
    console.log(`  cx ${(r.cx * 100).toFixed(2)}%  cy ${(r.cy * 100).toFixed(2)}%  rx ${(r.rx * 100).toFixed(2)}%`);
  }
  console.log(`\n── paste into src/heroAnchor.ts ──────────────────────────────\n`);
  console.log(`export const PLATFORM = {`);
  console.log(`  /** Platform centre X, as a fraction of VIDEO width. Static across the clip. */`);
  console.log(`  fx: ${f4(fx)},`);
  console.log(`  /** Centre Y at the clip's first frame → its last frame (the camera dollies in). */`);
  console.log(`  fyStart: ${f4(first.cy)},`);
  console.log(`  fyEnd: ${f4(last.cy)},`);
  console.log(`  /** Rim radius X over the same span, as a fraction of VIDEO width. */`);
  console.log(`  rxStart: ${f4(first.rx)},`);
  console.log(`  rxEnd: ${f4(last.rx)},`);
  console.log(`  /** Forward pass duration (s). The shipped loop ping-pongs, so one full`);
  console.log(`   *  cycle is twice this, and the phase runs as a triangle wave over it. */`);
  console.log(`  forwardSeconds: ${(info.frames / info.fps).toFixed(4)},`);
  console.log(`} as const;`);
  console.log(`\n──────────────────────────────────────────────────────────────`);
}

/* ── Main ──────────────────────────────────────────────────────────────── */

requireFfmpeg();

try {
  await stat(INPUT);
} catch {
  console.error(`${INPUT} not found. Drop the hero clip there and re-run.`);
  process.exit(1);
}

const info = probe(INPUT);
console.log(
  `${INPUT}: ${String(info.width)}x${String(info.height)} · ${info.fps.toFixed(2)} fps · ` +
    `${String(info.frames)} frames · ${info.duration.toFixed(2)}s`,
);

const args = process.argv.slice(2);
if (args.includes("--measure")) {
  measureAnchor(INPUT, info);
  process.exit(0);
}

/* Resolution tiers, gated on the source so nothing is ever upscaled. A >=1080p
   source earns the desktop/coarse split the markup's <source media> tiers
   expect; anything smaller ships exactly once, at its native size. */
const TIERS =
  info.height >= 1080
    ? [
        { output: `${OUT_DIR}/hero-1920.mp4`, scaleTo: 1920 },
        { output: `${OUT_DIR}/hero-1280.mp4`, scaleTo: 1280 },
      ]
    : [{ output: `${OUT_DIR}/hero-${String(info.width)}.mp4`, scaleTo: null }];

if (info.height < 1080) {
  console.log(
    `  note: source is ${String(info.height)}p — emitting the native tier only ` +
      `(a 720p/1080p tier would be an upscale). Drop a >=1080p clip here to get the full ladder.`,
  );
}

/** `npm run video -- hero-1280` bakes only matching outputs. */
const only = args.filter((a) => !a.startsWith("-"));
const selected = only.length === 0 ? TIERS : TIERS.filter((t) => only.some((n) => t.output.includes(n)));
if (selected.length === 0) {
  console.error(`No output matches [${only.join(", ")}]. Outputs:`);
  for (const t of TIERS) console.error(`  ${t.output}`);
  process.exit(1);
}

await mkdir(OUT_DIR, { recursive: true });

for (const tier of selected) {
  encodeMp4(INPUT, tier.output, info, tier.scaleTo);
  const { size } = await stat(tier.output);
  const out = probe(tier.output);
  console.log(
    `${INPUT} → ${tier.output} (${(size / 1024).toFixed(0)} kB · ` +
      `${String(out.width)}x${String(out.height)} · ${String(out.frames)} frames · ${out.duration.toFixed(3)}s loop)`,
  );
}

if (only.length === 0) {
  const poster = `${OUT_DIR}/hero-poster.webp`;
  encodePoster(INPUT, poster);
  const { size } = await stat(poster);
  console.log(`${INPUT} → ${poster} (${(size / 1024).toFixed(0)} kB)`);
}

console.log(
  `\nReminder: ${OUT_DIR}/ is TRACKED in git - the WATERMARKED demo clip ships\n` +
    `on purpose so the site can be shown internally, and HERO_MEDIA defaults to\n` +
    `ON in src/launchFlags.ts. Read docs/HERO_MEDIA.md before replacing it.`,
);
