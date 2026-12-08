# Progress Log – Beauty Editor PWA

Repo: https://github.com/nmq231293/MQ-beauty-editor-app
Plan: `Beauty Editor PWA – Build Plan.md` (same folder)
Test devices: iPhone 12 (baseline), iPhone 14 Pro Max

## Phase status

| # | Phase | Status | Model / effort | Notes |
| --- | --- | --- | --- | --- |
| 0 | Setup | Done | Sonnet 5.5 / medium | All 10 checklist items pass on both iPhones (2026-12-08) |
| 1 | Core editor | Testing on iPhone | Sonnet 5.5 / medium | v0.2.0 smooth on iPhone 12 incl. 48 MP; v0.2.1 (in-app close confirmation, new icon) to test on both |
| 2 | Warp engine + tool stacking | Not started | Opus 5.5 / high | |
| 2b | Person layer (masks, edges, clean plate) | Not started | Opus 5.5 / high | Added in design review |
| 3 | Face tools | Not started | Opus 5.5 / high, then Sonnet for tuning | |
| 4 | Body and posture | Not started | Opus 5.5 / high, then Sonnet for tuning | |
| 5 | Hair | Not started | Opus 5.5 / high, then Sonnet for tuning | |
| 6 | Polish and performance | Not started | Sonnet 5.5 / medium | |
| 7 | Release | Not started | Sonnet 5.5 / medium | |

Status values: Not started, In progress, Testing on iPhone, Done.

## Decisions

| Date | Decision |
| --- | --- |
| 2026-12-08 | PWA (not native); all AI runs on-device; free hosting on GitHub Pages |
| 2026-12-08 | Work folder on D: (`D:\Projects\MQ-beauty-editor-app`); C: has little free space |
| 2026-12-08 | Edits are semi-automatic: detection places the edit, the user sets the amount with sliders (number shown, tap to type) |
| 2026-12-08 | Requirement: edits to the person must not change the background. Warp only the person layer over a filled background layer; check that pixels outside the person match the original |
| 2026-12-08 | Design review (Opus 5.5 high): person layer moved to new Phase 2b before face tools; per-person masks, guided-filter edges, edge decontamination, cached PatchMatch clean plate; Lengthen legs gets Person only / Classic modes; liquify Protect background toggle; 20-photo test set; P3 colour, HDR limit, base path /MQ-beauty-editor-app/ |
| 2026-12-08 | Plan changes and design reviews use Opus 5.5 high; Sonnet 5.5 implements settled plans |
| 2026-12-08 | Stack versions: Vite 8, React 19, TypeScript 7, vite-plugin-pwa 2 (generateSW, update prompt), Node 22 in CI |
| 2026-12-08 | npm cache kept on D: (`D:\npm-cache`, user-level npm config) |
| 2026-12-08 | Debug: `?debug=1` turns eruda on and remembers it (works in the home-screen app); `?debug=0` turns it off. eruda is not precached |
| 2026-12-08 | Build SHA and time shown in App status, to confirm which deploy the iPhone is running |
| 2026-12-08 | Phase 1: WebGL2 renderer from the start (colour pass now, warp mesh added in Phase 2); display canvas shown at working size and zoomed with a CSS transform |
| 2026-12-08 | Working size 2048 px long side on phones with a screen < 926 pt (iPhone 12), 2560 px on larger phones and desktop (Safari exposes no RAM/model) |
| 2026-12-08 | Decoding uses the browser (`<img>`), so EXIF orientation is applied by Safari/Chrome; HEIC decodes natively on iOS only |
| 2026-12-08 | Original file kept as a Blob; exports above the working size decode it again (no full-res pixels kept in memory) |
| 2026-12-08 | Export: JPEG/PNG via canvas (Display P3 with ICC, automatic sRGB fallback if no profile was embedded); WebP/AVIF via jSquash in a worker, converted to sRGB. AVIF speed 8, single-thread (Pages has no cross-origin isolation) |
| 2026-12-08 | Metadata: stripped by default; "keep" only possible for JPEG→JPEG (EXIF copied, orientation reset to 1) |
| 2026-12-08 | No HEIC export: browsers have no HEVC still-image encoder, and an HEVC WASM encoder would be large, slow and patent-encumbered. AVIF (same HEIF container family, opens in iOS Photos) is the recommended small-file format |
| 2026-12-08 | HDR: Safari 26 can display HDR photos, but canvas export is SDR only, so iPhone HDR brightness can't be kept on export (limitation; revisit if browsers add HDR canvas readback) |
| 2026-12-08 | Themes: 8 colour themes (Rose default, Girly, Cute, Ocean, Noble, Masculine, Forest, Elite) × Light/Dark/Auto; backgrounds tinted from the accent with CSS color-mix; heading fonts Playfair Display (Noble, Elite) and Baloo 2 (Cute), both with Vietnamese |
| 2026-12-08 | Icons: lucide-react (ISC licence), bundled for offline |
| 2026-12-08 | Tool panels: one tool row + one slider (compact) to keep the photo large; Export panel may use up to 52% of the height |
| 2026-12-08 | HDR export is feasible by gain-map passthrough (read the original's gain map, apply the same edits to it, write JPEG with ISO 21496-1 metadata), not by HDR canvas (Safari's float16 2D canvas readback is still in progress). Needs a design session (Opus 5.5 high) before building; candidate slot: new phase after Phase 2 so warps are known |
| 2026-12-08 | Close confirmation is an in-app dialog (native confirm() behaved differently on the two iPhones). Shown when edits are applied or can be redone. Closing the app from the app switcher cannot be intercepted |
| 2026-12-08 | New app icon: kawaii compact mirror with bow, blush and sparkles on a peach-pink-lilac gradient (assets/icon.svg, PNGs via scripts/make-icons.mjs) |
| 2026-12-08 | Temporary Adjust tab (brightness, contrast, saturation, warmth) to exercise the render pipeline and undo/redo until beauty tools exist |

## Changelog

Newest first. One line per change, with the phase.

| Date | Phase | Change |
| --- | --- | --- |
| 2026-12-08 | 1 | v0.2.1: in-app "Discard your edits?" dialog replaces confirm(); new cute app icon and favicon |
| 2026-12-08 | 1 | v0.2.0: UI refresh (icons, gradients, glass bars), theme picker + light/dark toggle (home and editor), compact Adjust panel, JPEG default quality 95 with hint below 90, WebP sharp YUV, AVIF 4:4:4 at quality ≥ 85, offline toast auto-hides |
| 2026-12-08 | 1 | v0.1.0: import (JPEG/PNG/HEIC/WebP/AVIF, EXIF orientation, downscale), WebGL2 renderer, pinch zoom/pan + double-tap, undo/redo (edit states), hold-to-compare, Adjust sliders (tap number to type), export panel (4 formats, quality, size presets, metadata, size estimate, share sheet / download) |
| 2026-12-08 | 0 | Phase 0 done: update prompt and persistent storage confirmed on both iPhones |
| 2026-12-08 | 0 | First Pages deploy (7b01df4); iPhone test results recorded |
| 2026-12-08 | 0 | Vite + TS + React skeleton, base /MQ-beauty-editor-app/, PWA manifest/icons/SW, EN/VI i18n with switcher, Be Vietnam Pro bundled, eruda on ?debug=1, Pages deploy workflow |
| 2026-12-08 | - | Design review: plan updated (Phase 2b, edge cases, other design decisions) |
| 2026-12-08 | - | Plan written; repo created |

## Open issues

- `npm audit` reports 4 moderate issues in glob/minimatch via workbox-build (build-time only, not shipped to the phone). Do not run `npm audit fix --force`: it downgrades vite-plugin-pwa. Recheck when vite-plugin-pwa updates.

- Size estimate encodes a 640 px copy and scales by pixel count, so it usually overestimates (headless test: 91 KB estimate vs 56 KB actual on a flat synthetic image). Record estimate vs actual on real photos (logged as `[export] … (estimate …)` with ?debug=1) to calibrate.
- Not yet verified on Safari: whether a Display P3 canvas JPEG/PNG gets an ICC profile (the app falls back to sRGB if not; the result card shows which one was used).
- Pipeline fidelity (headless Chrome, 12 MP detailed test image, no edits, colour-managed comparison): PNG 53 dB, JPEG q100 45 dB, AVIF q90 43 dB (was 41), WebP q90 39 dB (was 38); mean colour shift about 0. The render pipeline does not lose brightness; visible loss on iPhone comes from HDR being dropped and from compression.
- Precache grew to ~4.7 MB (AVIF encoder WASM 3.5 MB) so export works offline.

## Test results

Record the checklist run per phase and device here (pass/fail, date, notes).

### Phase 0 – 2026-12-08 – iPhone 12 and iPhone 14 Pro Max

| Check | Result |
| --- | --- |
| Opens in Safari, install hint shown | Pass |
| Add to Home Screen, icon, full-screen (standalone) | Pass |
| Notch / Dynamic Island / home indicator clear of UI | Pass |
| EN/VI switch, choice kept after reopening | Pass |
| No clipped Vietnamese text | Pass |
| Light and dark mode | Pass |
| Offline launch (Airplane mode) | Pass |
| `?debug=1` eruda + build line | Pass |
| Persistent storage value | Granted (installed app) |
| Update prompt after a new deploy | Pass (also on laptop); build ID changed after Update |

### Phase 1 – headless Chrome (cloud workspace), 2026-12-08

| Check | Result |
| --- | --- |
| JPEG 4000×3000 with EXIF orientation 6 + GPS opens upright (3000×4000), working 1536×2048 | Pass |
| Slider live update, undo, typed value (-40) | Pass |
| Export 1080 px in JPEG, PNG, WebP, AVIF; files decode in Pillow | Pass |
| JPEG/PNG carry a Display P3 ICC profile (Chrome) | Pass |
| Strip metadata: no EXIF; keep metadata (JPEG→JPEG): EXIF + GPS kept, orientation 1, still upright | Pass |
| Vietnamese export panel and 5-tab toolbar not clipped at 390 pt width | Pass |

### Phase 1 – iPhone 14 Pro Max, v0.1.0, 2026-12-08

All checklist items pass (reported by user). JPEG and PNG exports show the Display P3 profile; WebP and AVIF show sRGB (as designed). Feedback: export looks less bright and lower quality than the original (HDR + compression, see open issues); Adjust panel too tall; UI looked plain; wants themes and a light/dark button; asked for HEIC export (not possible, see decisions).

### Phase 1 – iPhone 12, v0.2.0, 2026-12-08

Works smoothly, including a 48 MP photo (reported by user). On 14 Pro Max the close confirmation did not appear while it did on iPhone 12; replaced by an in-app dialog in v0.2.1.

### Phase 1 – iPhone 12 and iPhone 14 Pro Max

| Check | iPhone 12 | 14 Pro Max |
| --- | --- | --- |
| Open HEIC from Photos (portrait and landscape upright) | | |
| Open JPEG, PNG, WebP (from Files) | | |
| 12 MP and 48 MP photo open without crash; open time | | |
| Pinch zoom, pan, double-tap; page itself does not zoom | | |
| Sliders live without lag; tap number to type (± works) | | |
| 20+ edits, undo all, redo all; hold Compare shows original | | |
| Export JPEG/PNG/WebP/AVIF at Original, 4K, 2K, 1080, Custom; each opens in Photos | | |
| Result card: P3 profile or sRGB (note which) | | |
| Location removed when the option is on (Photos → swipe up shows no map) | | |
| Keep metadata JPEG→JPEG: location shown in Photos | | |
| Export offline (Airplane mode), incl. WebP and AVIF | | |
| Estimate vs actual size (note 2–3 examples) | | |
| HDR photo: export looks less bright than original on the phone (expected limitation) | | |
| EN/VI: all new screens translated, nothing clipped; light/dark | | |
