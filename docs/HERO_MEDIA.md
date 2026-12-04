# The hero clip

The Home hero plays a looping night-control-room clip behind the 3D brand
mark. It is built by `npm run video` from `3d_model/background.mp4` into
`public/media/` — an H.264 MP4 plus a WebP poster, ~490 kB together.

## What is shipping right now

**A watermarked demo.** The source export carries a third-party generator's
watermark burned into the bottom-right corner. The two built files

```
public/media/hero-854.mp4      457.8 KiB
public/media/hero-poster.webp   30.0 KiB
```

are **tracked in git on purpose** so the site can be shown to the company
from an ordinary deploy. This is a deliberate, temporary state.

Three things make it deliberate rather than forgotten:

| | where | what it does |
|---|---|---|
| `WATERMARKED_DEMO_CLIP` | `src/launchFlags.ts` | marks the shipped clip as the demo |
| `PRELAUNCH_NOINDEX` | `src/launchFlags.ts` | holds the site out of search |
| `npm run check:launch` §9 | `scripts/check-launch.mjs` | ties the two together |

While the marker is true, `check:launch` **passes with a warning**. If anyone
sets `PRELAUNCH_NOINDEX = false`, or removes any one of the four noindex
layers, it **fails** — so the site cannot be made public while the
watermarked clip is the one being served. The four layers are the flag
itself, `robots.txt`'s `Disallow: /`, the `<meta name="robots">` in
`index.html`, and `X-Robots-Tag` in both `public/_headers` and `vercel.json`.

> **The repository is public.** `github.com/alighanima7/company_website2`
> returns HTTP 200 to an unauthenticated request, and both media files are
> downloadable directly from `raw.githubusercontent.com`. The search block
> protects the *site*; it does nothing for the copy on GitHub. If that
> matters for the licence, the files have to be purged from history — see
> the last section.

## The `HERO_MEDIA` switch

`HERO_MEDIA_DEFAULT` in `src/launchFlags.ts` decides whether the hero plays
the video when nothing says otherwise. It is **on**.

There is deliberately **no committed `.env`**: a tracked env file is where
secrets eventually get added, and `check:launch` §10 fails on one that lacks
a `# PUBLIC FLAGS ONLY, NO SECRETS` banner or carries a credential-shaped
name. The default lives in a typed constant instead.

An explicit value still wins, because Vite applies `process.env` after every
`.env` file:

```bash
HERO_MEDIA=0 npm run build     # the plate-only build, for verification
```

A hosting-platform variable overrides it the same way — but none is needed
for the normal case, which is the point: a fresh Cloudflare Pages or Vercel
build from `main` plays the video with no dashboard setting.

With the switch off the hero renders its **CSS plate**: a complete,
shippable composition carrying the same 3D mark on the identical anchor. At
runtime a 404 on either file falls back to that same plate.

## Replacing it with a clean licensed clip

1. Drop the licensed export at `3d_model/background.mp4` (same path).
2. `npm run video` — re-bakes the loop and the poster, and reprints the
   anchor constants. A source ≥1080p also emits the `hero-1920` /
   `hero-1280` tiers.
3. Commit the two replaced files in `public/media/`.
4. Set `WATERMARKED_DEMO_CLIP = false` in `src/launchFlags.ts`, **in the
   same commit**.
5. `npm run check:launch` — the warning disappears. Launching is then a
   separate decision (`PRELAUNCH_NOINDEX` and the two header files; see
   *Launch checklist* in the README).

## Purging the demo from git history

Setting the marker false stops *future* deploys shipping it, but the blobs
stay in history and remain fetchable from GitHub. To remove them:

```bash
git filter-repo --path public/media/hero-854.mp4 \
                --path public/media/hero-poster.webp --invert-paths
git push --force-with-lease
```

(or BFG). This rewrites history — coordinate with anyone holding a clone,
and note that GitHub may keep unreachable objects until asked to garbage
collect them, so contact support if the licence requires certainty.
