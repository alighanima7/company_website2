/**
 * Asset pipeline: bakes the raw AI-generated GLB exports in 3d_model/ into
 * lean web assets in public/models/. Run `npm run models` after dropping a
 * new export in. One recipe per asset:
 *
 *   weld → simplify (meshopt, 10% ratio under a 0.1% error cap)
 *        → 1024px WebP textures (near-lossless for normal maps)
 *        → EXT_meshopt_compression + KHR_mesh_quantization
 *
 * Everything decodes locally in the browser: three-stdlib bundles the
 * meshopt decoder and WebP is a native codec — no CDN wasm, matching the
 * project's no-network-asset rule (which is why Draco is NOT used here).
 *
 * The logo export ships its emissive map as a loose PNG (the generator
 * doesn't wire it) — this script attaches it before compressing, so the
 * brand elements can glow under the dark theme's bloom.
 */
import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";

import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import {
  dedup,
  mergeDocuments,
  meshopt,
  prune,
  simplify,
  textureCompress,
  unpartition,
  weld,
} from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";

const MODELS = [
  {
    input: "3d_model/product/base_basic_pbr.glb",
    output: "public/models/tracker.glb",
  },
  {
    input: "3d_model/logo/base_basic_pbr.glb",
    output: "public/models/logo.glb",
    emissive: "3d_model/logo/texture_emissive.png",
  },
  // The FMC teardown pair: each ships 4 separate part nodes (housings /
  // harness / connectors) — the recipe below preserves the node split the
  // products page's scroll-driven exploded view depends on.
  {
    input: "3d_model/FMC130/base_basic_pbr.glb",
    output: "public/models/fmc130.glb",
  },
  // (The ORIGINAL FMC920 export used to bake here. Gate 10 deleted that
  // product: the redesigned dual-state asset below IS the FMC920 now, and
  // it owns the fmc920.glb output path. The source folder 3d_model/FMC920/
  // stays on disk untouched — originals are never deleted.)
  // Galileosky: six real mesh nodes (one housing, four end fittings, one
  // front connector) — the default recipe preserves the split the exploded
  // view needs and still lands near 1 MB, so no -lite variant is needed.
  {
    input: "3d_model/galileosky/base_basic_pbr.glb",
    output: "public/models/galileosky.glb",
  },
  // Galileosky 10 (Gate 10: the NEW export) — the second DUAL-STATE asset.
  // The source pair mirrors FMC920_new's shape exactly:
  //   base_high_pbr-59a7fbec  ASSEMBLED — one `model` mesh (525k verts,
  //                           1.89 × 1.28 × 0.52 source units);
  //   base_high_pbr-596ebff7  EXPLODED — four real part nodes authored as
  //                           an opened vertical stack (root.0 base 0–0.41,
  //                           root.1 mid 0.78–1.10, root.2/root.3 top
  //                           1.40–1.90), one shared texture set.
  // Collapse offsets park each part's bbox center inside the assembled
  // extent (derived from the bounds registration, then render-verified —
  // the runtime's explode vectors in FmcDevice CONFIGS are their exact
  // negations, so full explode reproduces the authored stack). The old
  // single-mesh galileosky10 export is superseded; its source folder stays.
  {
    merge: {
      exploded: "3d_model/galileosky10_new/base_high_pbr-596ebff7.glb",
      assembled: "3d_model/galileosky10_new/base_high_pbr-59a7fbec.glb",
      assembledNodeName: "model",
      collapse: {
        "root.0": [0, 0, 0], // base — already home
        "root.1": [0, -0.3, 0], // mid deck → onto the base
        "root.2": [0, -0.8, 0], // top layer A → into the unit
        "root.3": [0, -0.78, 0], // top layer B → into the unit
      },
    },
    output: "public/models/galileosky10.glb",
    // The loose texture_emissive-dddd9419.png is NOT wired: the folder
    // carries TWO independent UV layouts (assembled vs exploded) and one
    // emissive map can only match one of them — wiring it to all materials
    // the way the old single-mesh export did would mis-map the other
    // state. The FMC920_new recipe ships no emissive either; revisit only
    // if the dark theme needs the status LEDs to glow.
  },
  // Aggressive FMC130 variant: the label shell's dense relief holds ~286k
  // verts under the default 0.1% error cap (→3MB file) — a 1% cap plus
  // 512px textures trades micro-relief for a much smaller download.
  //
  // NOT emitted into public/: nothing loads it (FmcDevice's CONFIGS points
  // at fmc130.glb), so shipping it meant deploying ~2.7MB of dead weight.
  // It now lands in the gitignored build/model-variants/ as an evaluation
  // artifact. To actually use it, copy it into public/models/ and point
  // CONFIGS.fmc130.url at it.
  {
    input: "3d_model/FMC130/base_basic_pbr.glb",
    output: "build/model-variants/fmc130-lite.glb",
    simplifyError: 0.01,
    textureSize: 512,
  },
  // FMC920 — THE FMC920 since Gate 10 (the redesigned dual-state asset;
  // the original single-state product is deleted and this bake owns the
  // fmc920.glb path): the source ships TWO states as SEPARATE meshes —
  // an assembled unit and a three-part teardown (lid / board / tray) whose
  // translated parts measurably do NOT rebuild the closed shell (voxel
  // registration: 38% coverage — different geometry generations). So this
  // recipe merges both states into ONE dual-state asset:
  //   · `assembled` — the closed unit, what every state at explode=0 shows;
  //   · root.0/1/2 — the teardown parts, parked at COLLAPSED homes (their
  //     registered best-fit positions INSIDE the unit) so the cross-fade
  //     opens from within; the runtime's per-part explode vector is the
  //     exact negation of each collapse offset (FmcDevice CONFIGS).
  // The exploded source keeps ONE shared 4096 texture set for all three
  // parts, so the merged result carries 6 textures (2 sets), not 12.
  {
    merge: {
      exploded: "3d_model/FMC920_new/base_high_pbr-2fe7d975.glb",
      assembled: "3d_model/FMC920_new/base_high_pbr-61c0cc5a.glb",
      assembledNodeName: "model",
      collapse: {
        "root.0": [0.513, -0.583, -0.103], // circuit board → into the housings
        "root.1": [0.32, -0.998, 0.064], // front housing → onto the unit
        "root.2": [0.013, -0.02, -0.03], // back tray → already in place
      },
    },
    output: "public/models/fmc920.glb",
  },
  // NNS 3D brand mark (the Home hero's emblem). The source ships TWO files
  // whose GEOMETRY IS IDENTICAL — same 4 meshes, same vertex/index counts,
  // same POSITION bounds to the last decimal — differing only in shading:
  //   base_high_pbr-*     normal + diffuse + metallicRoughness (4096 PNG)
  //   base_high_shaded-*  one baked-lighting map wired to emissive
  // So this is NOT a dual-state pair like FMC920_new: there is no assembled
  // vs exploded here. What the export DOES give is four real part nodes —
  // four concentric nested U-ribbons (outermost shield root.3, middle ring
  // root.2, inner ring root.0, palm crown root.1), every one a flat
  // extrusion spanning the same Z range. The hero authors its exploded state
  // by separating them along Z; nothing in this recipe may merge them.
  //
  // The generator left no loose emissive PNG this time (the logo and
  // galileosky10 entries above each get one), so `emissiveFrom` lifts the
  // baked map straight out of the shaded sibling in memory — the source tree
  // is read-only and nothing is written back into it.
  {
    input: "3d_model/nns-logo-3d/base_high_pbr-4cb110e6.glb",
    output: "public/models/nns-logo.glb",
    emissiveFrom: {
      file: "3d_model/nns-logo-3d/base_high_shaded-cb060edf.glb",
      image: "shaded",
    },
  },
];

await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.encoder": MeshoptEncoder });

/** Dual-state merge (see the fmc920 entry): read the exploded document,
 *  copy the assembled one into it under a node named `assembled`, fold the
 *  copied scene into the main scene, park the parts at their collapsed
 *  homes, and consolidate the two buffers (a GLB allows only one). */
async function readMerged({ exploded, assembled, assembledNodeName, collapse }) {
  const document = await io.read(exploded);
  const donor = await io.read(assembled);
  for (const node of donor.getRoot().listNodes()) {
    if (node.getName() === assembledNodeName) node.setName("assembled");
  }
  for (const mesh of donor.getRoot().listMeshes()) mesh.setName("assembled");
  for (const material of donor.getRoot().listMaterials()) material.setName("assembled");

  mergeDocuments(document, donor);
  const root = document.getRoot();
  const [scene, ...extras] = root.listScenes();
  for (const extra of extras) {
    for (const child of extra.listChildren()) scene.addChild(child);
    extra.dispose();
  }
  root.setDefaultScene(scene);

  for (const node of root.listNodes()) {
    const home = collapse[node.getName()];
    if (home !== undefined) node.setTranslation(home);
  }
  await document.transform(unpartition());
  return document;
}

/** Optional filter: `npm run models -- fmc920` bakes only the outputs
 *  whose path contains an argument. With no argument every model bakes,
 *  exactly as before. The filter exists so adding ONE model never rewrites
 *  the others' files — their byte-identity should not have to depend on
 *  the toolchain being bit-reproducible. */
const only = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const selected = only.length === 0 ? MODELS : MODELS.filter((m) => only.some((n) => m.output.includes(n)));
if (selected.length === 0) {
  console.error(`No model output matches [${only.join(", ")}]. Outputs:`);
  for (const m of MODELS) console.error(`  ${m.output}`);
  process.exit(1);
}
if (selected.length < MODELS.length) {
  console.log(`Baking ${selected.length}/${MODELS.length} models (filter: ${only.join(", ")})`);
}

for (const model of selected) {
  const document = model.merge !== undefined ? await readMerged(model.merge) : await io.read(model.input);

  if (model.emissive !== undefined) {
    const image = await readFile(model.emissive);
    const texture = document.createTexture("emissive").setImage(image).setMimeType("image/png");
    for (const material of document.getRoot().listMaterials()) {
      material.setEmissiveTexture(texture).setEmissiveFactor([1, 1, 1]);
    }
  }

  // Same wiring, but the bake lives INSIDE a sibling GLB rather than beside
  // it as a loose PNG (see the nns-logo entry). Read the donor, lift the
  // named image's bytes, and attach them as this document's emissive map.
  if (model.emissiveFrom !== undefined) {
    const donor = await io.read(model.emissiveFrom.file);
    const textures = donor.getRoot().listTextures();
    const source = textures.find((t) => t.getName() === model.emissiveFrom.image);
    if (source === undefined) {
      const names = textures.map((t) => t.getName()).join(", ");
      throw new Error(
        `${model.emissiveFrom.file} has no image named "${model.emissiveFrom.image}" (found: ${names})`,
      );
    }
    const texture = document
      .createTexture("emissive")
      .setImage(source.getImage())
      .setMimeType(source.getMimeType());
    for (const material of document.getRoot().listMaterials()) {
      material.setEmissiveTexture(texture).setEmissiveFactor([1, 1, 1]);
    }
  }

  // Per-model overrides: a looser error cap lets dense relief actually
  // reach the 10% ratio; smaller textures shrink the atlas share.
  const error = model.simplifyError ?? 0.001;
  const texSize = model.textureSize ?? 1024;

  await document.transform(
    dedup(),
    prune(),
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio: 0.1, error }),
    // Color/MR/emissive: lossy WebP. Normal maps separately, near-lossless —
    // lossy chroma artifacts there read as shading noise.
    textureCompress({
      encoder: sharp,
      targetFormat: "webp",
      resize: [texSize, texSize],
      quality: 85,
      slots: /^(?!normal)/,
    }),
    textureCompress({
      encoder: sharp,
      targetFormat: "webp",
      resize: [texSize, texSize],
      nearLossless: true,
      slots: /^normal/,
    }),
    meshopt({ encoder: MeshoptEncoder, level: "high" }),
  );

  // The evaluation variants land outside public/, in a directory that may
  // not exist yet.
  await mkdir(dirname(model.output), { recursive: true });
  await io.write(model.output, document);
  const { size } = await import("node:fs").then((fs) => fs.promises.stat(model.output));
  const source = model.merge !== undefined ? `${model.merge.exploded} + ${model.merge.assembled}` : model.input;
  console.log(`${source} → ${model.output} (${(size / 1048576).toFixed(2)} MB)`);
}
