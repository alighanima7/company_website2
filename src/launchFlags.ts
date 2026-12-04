/**
 * The three switches that decide what a build is FOR.
 *
 * They live together, in one file, because they have to be flipped
 * together: shipping the watermarked demo clip is only acceptable while the
 * site is blocked from search, and `check:launch` enforces exactly that
 * relationship (section 9). Splitting them across files is how they would
 * drift apart.
 *
 * Read by `vite.config.ts` at build time and parsed as TEXT by
 * `scripts/check-launch.mjs`, which is why each value is a plain literal on
 * its own line with no computation — a regex has to be able to read it.
 *
 * NOT imported by application code: nothing here should reach the client
 * bundle. `__HERO_MEDIA__` is the define the app sees.
 */

/**
 * While true the build stamps `<meta name="robots" content="noindex,
 * nofollow">` into index.html and emits a `robots.txt` that disallows
 * everything. The two header files carry the matching `X-Robots-Tag`; they
 * are hand-maintained, and `check:launch` fails if they disagree with this.
 */
export const PRELAUNCH_NOINDEX = true;

/**
 * True while `public/media/` holds the DEMO clip — the one with a
 * third-party generator's watermark burned into the bottom-right corner.
 *
 * Those two files are tracked in git ON PURPOSE so the site can be shown to
 * the company from a normal deploy. That is a deliberate, temporary state,
 * and this flag is what makes it deliberate rather than forgotten:
 *
 *   · while it is true, `check:launch` PASSES but prints a warning;
 *   · if it is true and PRELAUNCH_NOINDEX is false — or any one of the four
 *     noindex layers is missing — `check:launch` FAILS, so the site cannot
 *     be made public while the watermarked clip is the one shipping.
 *
 * Set it false in the same commit that replaces the clip. See
 * docs/HERO_MEDIA.md.
 */
export const WATERMARKED_DEMO_CLIP = true;

/**
 * Whether the hero plays `public/media/` when nothing says otherwise.
 *
 * This is a DEFAULT, not a lock. `vite.config.ts` reads `HERO_MEDIA` from
 * the environment first and only falls back here, and Vite applies
 * `process.env` after every `.env` file — so
 *
 *     HERO_MEDIA=0 npm run build
 *
 * still produces the plate-only build, which is how the no-media path is
 * verified. A hosting platform's environment variable overrides it the same
 * way, without anyone having to set one for the normal case.
 *
 * A committed `.env` would do the same job, but a tracked env file is a
 * place secrets eventually get added; a typed constant is not.
 */
export const HERO_MEDIA_DEFAULT = true;
