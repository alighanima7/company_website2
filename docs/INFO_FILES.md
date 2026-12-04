# The `info/` folder — exposure and remedy

`info/` holds company documents that exist for building the site, not for
shipping with it: the company profile PDF, the WhatsApp photo set the 3D
models were scanned from, and reference screen recordings. Nothing in
`src/`, `scripts/` or the build reads this folder.

## What leaked

The **initial commit** (`3e9cc04`) tracked 23 of these files, and the
repository is **public** — so they have been downloadable from GitHub since
the repo went up:

- `info/النخلة الاهلية الامنية v1.1.pdf` — the company profile (34 pages,
  ~10 MB)
- `info/image/image for wibsite company/*.jpeg` — 22 WhatsApp photos of the
  devices

The two screen recordings (`*.mp4`, added 2026-12-02) were never tracked.

## What has been done

1. `.gitignore` now carries an `info/` rule, so nothing from the folder can
   be committed again by accident.
2. `git rm -r --cached info/` is **staged** — it removes the 23 files from
   tracking while leaving every file on disk. Committing that stage stops
   *future* snapshots from carrying them.

## What is still true after that commit

The bytes stay in **history** and remain fetchable from GitHub until the
history itself is rewritten. Because they entered in the initial commit,
the purge rewrites **every commit in the repository**.

## The purge procedure

```bash
# From a FRESH clone (filter-repo refuses a dirty working copy):
git filter-repo \
  --path "info/" --invert-paths

git push --force-with-lease origin main
```

(or BFG: `bfg --delete-folders info`). Then:

- every collaborator must **re-clone** — old clones carry the old history
  and a merge would reintroduce it;
- GitHub may keep unreachable objects (and cached raw URLs) until it
  garbage-collects; contact GitHub support to expedite if certainty is
  required;
- any fork made while the files were public retains them regardless.

This mirrors the watermarked-clip purge note in `docs/HERO_MEDIA.md` — if
both purges are wanted, run them as one `filter-repo` invocation so history
is rewritten once.
