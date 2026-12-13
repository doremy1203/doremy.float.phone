# Dual-pet sprite production pipeline

This repository uses `aldegad/sprite-gen` as an **optional asset-production tool**, not as an Android/Web runtime dependency.

## Why it is an asset tool, not the renderer

The existing dual-pet editor composes independently selectable appearance parts (hair, eyes, brows, clothing and palette) in `PetAppearance`. A sprite-gen atlas is a baked character animation: the pixels for hair, eyes and clothing are already combined. Replacing the editor with a baked atlas would remove per-part customization.

The intended split is:

- **Appearance editor:** remains data-driven and independently customizable.
- **Sprite animation:** optional, per-appearance animation pack for expressive actions that benefit from frame animation.
- **Fallback:** the existing SVG renderer on web and native Canvas renderer on Android remain available whenever an appearance has no compatible animation pack.

Do not bake one character's hair or eye colour into a shared atlas and then pretend those pixels remain recolourable. Palette variants are only safe for explicitly authored palette regions.

## Asset authoring workflow

Use the upstream tool and its own pipeline stages; do not reimplement frame extraction or atlas composition:

```bash
python3 -m venv .venv
. .venv/bin/activate
pip install "sprite-gen @ git+https://github.com/aldegad/sprite-gen.git"
sprite-gen --help

sprite-gen prepare --out-dir <run-dir> --character-id <character-id> --base-image <base.png>
sprite-gen gen-set --run-dir <run-dir> --provider codex
sprite-gen extract --run-dir <run-dir>
sprite-gen compose-atlas --run-dir <run-dir>
sprite-gen curation --run-dir <run-dir>   # optional; review and curate before shipping
```

For production delivery, use the composed `sprite-sheet-alpha.png` and `manifest.json`. If curation was used, compose again after curation. Never package raw generated strips or pre-curation `frames/` as final assets. Upstream documents `curated/` for still-image exports and the composed atlas + runtime manifest for animation consumers.

The generation provider uses the developer's own login or API credentials. API-key calls can incur per-call charges. Do not add credentials to this repository, CI variables, client bundles, or generated asset manifests. Do not silently switch providers or spend API credits without the operator's explicit choice.

## First character pack

Start with one original, front-facing chibi character, designed for the current 1:1 display box:

- head approximately 60–70% of the visible figure;
- small body approximately 30–40%;
- stable face, hair silhouette, outfit, ground line and canvas bounds across all frames;
- transparent final background;
- separate motion states: `idle` (loop), `blink` (one-shot/short loop), `happy`, `sad`, `angry`, `kiss`, `hug`, `apology`.

Do not generate every hairstyle as an animation atlas. First prove identity consistency and playback with one appearance. Then keep hairstyle/eye/outfit parts in the existing customizer, and decide which motions can be safely overlaid or baked per appearance.

## Runtime integration contract

A future runtime adapter must:

1. Read the upstream `manifest.json.frame_layout`; use its absolute frame rectangles, per-state FPS and loop flags. Never infer a uniform grid from image dimensions.
2. Reject malformed rectangles, missing atlas files, zero/negative dimensions, out-of-bounds frames and unsupported schema versions.
3. Keep the animation pack optional and keyed to a stable appearance/pack identifier. Unknown or missing states fall back to SVG/Canvas.
4. Use the same manifest and frame selection semantics on web and Android. Android must load local packaged assets (not remote image URLs or large base64 blobs in overlay configuration).
5. Preserve current interaction physics and state machine. Sprite animation may only change rendering; it must not own dragging, snapping, hand-hold resistance, action timing or chat events.
6. Include a preview/contact-sheet QA check for every delivered state and verify alpha edges against both light and dark backgrounds.

## Licensing and attribution

The upstream `sprite-gen` project is Apache-2.0. Keep its license and attribution with any vendored upstream code (if any). This integration currently invokes/consumes its outputs; it does not vendor the upstream implementation or copy its visual assets.
