# Progress Log – Beauty Editor PWA

Repo: https://github.com/nmq231293/MQ-beauty-editor-app
Plan: `Beauty Editor PWA – Build Plan.md` (same folder)
Test devices: iPhone 12 Pro Max (baseline; 4 GB limits kept as a conservative target), iPhone 14 Pro Max

## Phase status

| # | Phase | Status | Model / effort | Notes |
| --- | --- | --- | --- | --- |
| 0 | Setup | Done | Sonnet 5.5 / medium | All 10 checklist items pass on both iPhones (2026-12-08) |
| 1 | Core editor | Done | Sonnet 5.5 / medium | v0.2.1 accepted on iPhone 12 and 14 Pro Max (2026-12-08) |
| 1b | HDR export (gain maps) | Done 2026-12-09 (v0.4.3); on the 12 Pro Max the gain map is found when photos arrive through the Files app (HDR lab, 2026-12-09) | Opus 5.5 / high | Keep HDR export + live WebGPU HDR preview; preview speed decision moved to Phase 2 |
| 2 | Warp engine + tool stacking | Done 2026-12-09 (v0.5.0 on both phones, above 40 fps; v0.5.1 page-bounce fix to confirm) | Opus 5.5 / high | WebGPU-only renderer; liquify brushes; gain map warped by the same field |
| 2b | Person layer (masks, edges, clean plate) | Part 1 (masks, edges, decontamination) done 2026-12-09 (v0.6.4; leftovers go to the Phase 5 manual fixes); part 2 (clean plate, Lock background) after Phase 5 | Opus 5.5 / high | Added in design review; delivered to the user as a "Lock background" (Khoá nền) toggle like Meitu's |
| 3 | Face tools | Not started | Opus 5.5 / high, then Sonnet for tuning | |
| 4 | Body and posture | Not started | Opus 5.5 / high, then Sonnet for tuning | |
| 5 | Hair | Part 1 (colour, ombré, shine) built 2026-12-09 (v0.7.0); v0.7.1 recalibrated after the 14 Pro Max test, user confirmed better 2026-12-10; Hair volume (more volume only) built 2026-12-10 as v0.8.0, OK on the 14 Pro Max (12 Pro Max pending); v0.8.1 fixes the hair colour edges found in the Meitu comparison; part 2 manual fixes ("this is her hair" scribble, add/erase hair brush) next | Opus 5.5 / high, then Sonnet for tuning | Less volume / flatter hair and hairline warps need the clean plate (2b part 2) |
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
| 2026-12-08 | HDR design review (Opus 5.5 high): new Phase 1b before Phase 2. JPEG export keeps HDR by gain-map passthrough: read the original gain map (HEIC aux/tmap item, JPEG MPF), decode HEIC gain map by rebuilding a small HEIF for Safari, normalise Apple legacy/ISO/Adobe maps to one log2-gain form, warp it with the same field (colour edits leave it unchanged), write JPEG + grayscale gain-map JPEG + ISO 21496-1 + hdrgm XMP via MPF. No HDR canvas needed. Both test phones predate iPhone 15, so Apple's legacy gain map is the main input. Full spec in the plan doc and claude/requirements-addendum.md |
| 2026-12-08 | Close confirmation is an in-app dialog (native confirm() behaved differently on the two iPhones). Shown when edits are applied or can be redone. Closing the app from the app switcher cannot be intercepted |
| 2026-12-08 | New app icon: kawaii compact mirror with bow, blush and sparkles on a peach-pink-lilac gradient (assets/icon.svg, PNGs via scripts/make-icons.mjs) |
| 2026-12-08 | HDR preview in the editor: Phase 1b adds an HDR button that renders a screen-size gain-map JPEG of the current edit and shows it as an image (~1 s). Live HDR while dragging sliders needs a WebGPU display pass; checked in the 1b spike, built only if fast enough on iPhone 12 |
| 2026-12-08 | Temporary Adjust tab (brightness, contrast, saturation, warmth) to exercise the render pipeline and undo/redo until beauty tools exist |
| 2026-12-08 | Phase 1b session 1: gain-map library in `src/hdr/` (HEIF and JPEG/MPF readers, ISO 21496-1 + hdrgm XMP read/write, Apple legacy conversion, MPF writer); HDR lab (debug) for the Step 0 spike. Export integration, Keep HDR toggle and HDR preview button follow in session 2, after the spike report |
| 2026-12-08 | HEIC gain-map decode: two candidate routes, both verified in libheif; the spike decides which one Safari accepts. (a) Patch: same file with `pitm` pointing at the gain-map item, its hidden flag cleared and its `auxl` link renamed (decoders skip auxiliary items as primary). (b) Rebuild: minimal single-item HEIF with the item's hvcC/ispe/irot/pixi. Rebuild is not possible for grid gain maps |
| 2026-12-08 | Apple headroom: XMP `HDRGainMapHeadroom` (newer iOS writes it next to the map) is preferred; MakerNote 33/48 formula as fallback. On the iPhone sample both agree (4.6635 vs 4.6634) |
| 2026-12-08 | Internal form for Apple maps: log2 gain over [0, log2 headroom], gamma 1, zero offsets (exactly Apple's ratio 1 + (H − 1)·g); conversion by a 256-entry lookup table |
| 2026-12-08 | Writer layout: primary = JFIF/ICC + hdrgm XMP (Google container directory) + ISO version APP2 + MPF; gain map = grayscale baseline JPEG (@jsquash/jpeg, mozjpeg) + hdrgm XMP + ISO metadata APP2. Both XMP and ISO by default; the lab also builds ISO-only and XMP-only variants to see what iOS reads |
| 2026-12-08 | Spike results (both phones): HEIC gain maps are grids, so the patch route is the only decode path (rebuild dropped). `<img>` never showed HDR in the app, so the HDR preview uses a WebGPU canvas (≈2 ms per screen-size pass). Writer keeps ISO + XMP (Photos on 14 Pro Max reads either). 12 Pro Max Photos shows HDR only subtly (lower panel headroom), so its chart test is repeated at ~50% brightness |
| 2026-12-08 | Apple gain map with MakerNote tag 48 missing (Portrait mode) or 0-valued tags: use tag 48 = 0 in Apple's formula (≈1.8 stops when tag 33 < 1), since Photos still shows these photos in HDR. Report marks the source as `makernote-33` |
| 2026-12-08 | Favicon and apple-touch-icon links now use `%BASE_URL%` (they pointed at the site root and 404'd on Pages; iOS fell back to the manifest icons) |
| 2026-12-08 | Phase 1b session 2: HEIC rebuild route removed (grid gain maps on both phones); patch route only |
| 2026-12-08 | Keep HDR export: JPEG only, toggle on by default, shown only when the photo has a gain map. Pipeline: SDR primary (unchanged Phase 1 encode) → EXIF inserted (keep metadata) → gain map resized → grayscale JPEG q90 (mozjpeg, no ICC) → ISO 21496-1 + hdrgm XMP + MPF. If anything in the HDR step fails, the SDR file is still saved and the result card says so |
| 2026-12-08 | Gain map is decoded and normalised once per photo and cached (~3 MB for 12 MP); shared by the preview and every export |
| 2026-12-08 | Gain-map resize: area average on the encoded log2 values (as libultrahdr), same fraction of the image as the original map (Apple: half), never upscaled |
| 2026-12-08 | Written metadata: the photo's own (Apple → log2 form from session 1), `useBaseColorSpace` forced to true (no alternate ICC is carried). Gain maps whose base image is HDR (ISO/Adobe backward direction) are ignored: the photo exports as SDR |
| 2026-12-08 | Live HDR preview: WebGPU canvas at screen resolution over the viewport (rgba16float, display-p3, extended tone mapping, premultiplied alpha). Each SDR change copies the WebGL2 canvas into a texture (`copyExternalImageToTexture`, ImageBitmap fallback), the shader applies the ISO formula with weight 1 and follows zoom/pan from the viewport. HDR button in the editor bar; offered only with a gain map, WebGPU and an HDR screen; on by default, choice remembered; lost device recreated up to twice; any other failure falls back to SDR with a short notice. Debug overlay shows ms per frame and the copy time |
| 2026-12-08 | Version 0.4.0 |
| 2026-12-08 | Colour pipeline made independent of the browser's WebGL colour handling: texture upload from `getImageData` (raw working-space numbers, no `unpackColorSpace`), export readback with `readPixels` + `putImageData` into a P3 2D canvas. A startup probe checks whether a P3 WebGL buffer is honoured (clear to P3 204/51/51, read back through a P3 2D canvas); if not, the on-screen renderer uses an sRGB buffer and converts P3 → sRGB in the shader (very saturated out-of-sRGB colours clip on screen only). Test hook: localStorage `be.forceSrgbBuffer` = 1 |
| 2026-12-08 | `test-photos/` in the project folder is git-ignored: originals for debugging can be placed there without being pushed |
| 2026-12-08 | Version 0.4.1 |
| 2026-12-09 | Apple gain map without MakerNote tag 48 (and no XMP headroom) is treated as SDR. Side-by-side on the 14 Pro Max: Photos shows a Portrait-mode original (tag 33 = 0, no tag 48) like the SDR export, while our 1.8-stop fallback made the export brighter than the original. Reverses the 2026-12-08 fallback |
| 2026-12-09 | Phase 1b accepted on the 14 Pro Max; the 12 Pro Max checks are deferred (user's decision: fix later if anything shows up) |
| 2026-12-09 | HDR preview speed: the WebGL→WebGPU copy costs ~40 ms median (p90 81 ms) per slider frame on the 14 Pro Max for a 2560 px working image, so slider drags with HDR on run at ~15–25 fps. Decide at the start of Phase 2 (Opus high): render the display path in WebGPU (no copy; colour pass and warps in WGSL), or keep WebGL2 and copy at screen size / on release |
| 2026-12-09 | Version 0.4.2 |
| 2026-12-09 | Page zoom guard: Safari pinch gestures blocked app-wide (was editor only), `touch-action: manipulation` on html/body (no double-tap zoom), `maximum-scale=1` in the viewport meta, and an automatic reset (rewrite the viewport meta) if the page is still zoomed after a touch or an app switch. Photo zoom stays in the editor's own viewport |
| 2026-12-09 | Version 0.4.3 |
| 2026-12-09 | Phase 2 display-renderer decision (Opus 5.5 high): option A, taken all the way. WebGPU is the only renderer, for the screen and for exports (one WGSL shader); the WebGL2 renderer, its colour probe and the WebGL→WebGPU copy are removed. Why: the copy cost 40 ms (14 Pro Max) / 57 ms (12 Pro Max) per frame, so with HDR on (the default for most iPhone photos) a brush could not reach the 30 fps target; keeping WebGL2 for export would mean writing every later shader (warps, person layer, blush, hair colour) twice. Both phones run WebGPU (1b spike). Cost: no fallback where WebGPU is missing (the editor shows a message) |
| 2026-12-09 | Display: WebGPU canvas at screen size (rgba16float, display-p3, premultiplied), zoom/pan applied in the shader, tone mapping `standard` or `extended` switched by the HDR button. Working image uploaded once with mipmaps (LOD bias −0.3). A startup probe checks that a display-p3 WebGPU canvas is honoured (else sRGB + conversion in the shader; `be.forceSrgbBuffer` = 1 still forces it). Test hook `be.forceHdrScreen` = 1 offers HDR on SDR screens |
| 2026-12-09 | Export: same shader into an rgba8unorm texture; source uploaded and result read back in 4–8 MB bands (raw numbers, then putImageData into a P3 canvas); the decoded source is freed right after upload |
| 2026-12-09 | Warp model: backward displacement fields (output p shows source p + D(p)) on regular grids in "L units" (image long side = 1), so one field serves screen, export and gain map at any size. Three layers chained in the shader in fixed order: liquify, then body, then face (= image warped face → body → liquify). Fields are rg32float with manual bilinear lookup (float32 textures are not filterable by default) |
| 2026-12-09 | Liquify: Push, Enlarge, Shrink, Restore on a 1024-cells-per-long-side CPU field. Each dab is a local backward map q(p) composed as D'(p) = q(p) − p + D(q(p)); Restore fades D. Falloff (1 − r²)², spacing 0.2 × radius; Enlarge/Shrink/Restore also act while the finger is held still. Brush radius is set in screen points (10–120 pt), so zooming in gives a finer brush. One stroke = one undo step; a second finger cancels the stroke and pinches instead |
| 2026-12-09 | Strokes are stored as data (dabs as float32, so a replay is bit-identical); undo/redo rebuilds the field from the nearest snapshot (every 20 strokes, at most 4 kept, ~6 MB each) |
| 2026-12-09 | Gain map follows the warp: the HDR display samples it at the warped position; HDR export warps the resized gain map with the same fields on the GPU (passthrough mode of the same shader) |
| 2026-12-09 | Liquify lives in the Body tab for now (Phase 4 adds the automatic body tools there). The Protect background toggle needs the Phase 2b person mask, so it comes with 2b. Debug mode adds two stand-in warps (Test bulge = face layer, Test squeeze = body layer) to test stacking until the real tools exist |
| 2026-12-09 | Gain-map reader: if the MPF offset of the gain map is stale, the nearest JPEG start is used. iOS Photos inserts a Photoshop APP13 segment after MPF when it exports a photo (58 bytes in IMG_6675), so the app could not see the HDR of its own exports after a round trip through Photos |
| 2026-12-09 | Version 0.5.0 |
| 2026-12-09 | Transfer between test phones: AirDrop from the Photos app arrived as JPEG without HDR data (that was the 1b 12 Pro Max test file); sending through the Files app keeps the original with its gain map (confirmed in the HDR lab). Use Files for test photos |
| 2026-12-09 | User request after seeing Meitu's "Khoá nền" (background lock): one toggle that keeps the background untouched by every person edit (body, face, hair, liquify). This is the Phase 2b person layer; it gets a user-facing "Lock background / Khoá nền" toggle. Meitu observations (screen recording, reshape screen): toggle shows "Đang bật" with a progress ring 1→93% over ~5 s (person detection + background preparation), then asks for VIP; manual reshape modes Cổ điển (Classic), Nhanh (Fast), Khôi phục (Restore); Tự động / Thủ công (Auto / Manual) tabs; a "Chỉnh méo mó" (fix distortion) button that becomes active after an edit; a loupe in the top-left corner while dragging; the push cursor shows a dashed circle at the start point joined to the finger's circle. What Nhanh does is not visible in the recording |
| 2026-12-09 | Second recording (Nhanh selected, cut off by the VIP screen after ~1 s): Nhanh shows a plain thin circle under the finger with no start-point marker, i.e. the same style as our push brush. User prefers our style; no Fast style |
| 2026-12-09 | User decision: Push gets two styles, Standard (our existing push) and Classic (Meitu's Cổ điển); no Fast. Classic = one grab-and-move per stroke using Gustafsson's local translation warp (1993): backward map q(p) = p − ((R² − d²) / (R² − d² + \|v\|²))² · v inside the circle at the start point, with v = finger − start, re-applied from the stroke's start state on every move; drag capped at 0.9 × radius so the warp never folds. No strength slider (follows the finger). Cursor: dashed circle at the start, solid circle at the finger, line between. Stored as one dab, so undo/replay stays bit-identical |
| 2026-12-09 | Version 0.5.2 |
| 2026-12-09 | v0.5.1's fix (html/body position: fixed) stopped the bounce but left a ~60 pt empty band under the toolbar on the 14 Pro Max: in the home-screen app iOS sizes fixed boxes to a viewport shorter than the screen. v0.5.3 removes position: fixed and stops the bounce in JS instead: a one-finger touchmove that started outside an element that can actually scroll is cancelled (decided once at touchstart). Panels, brushes and sliders keep working (pointer events). The v0.5.1 code was pushed with the v0.5.0 commit message (commit b82f94c); left as is |
| 2026-12-09 | Version 0.5.3 |
| 2026-12-09 | v0.5.3 did not remove the bottom gap, so position: fixed was not the cause. The gap (~59 pt) equals the status-bar height: in the home-screen app with viewport-fit=cover and the black-translucent status bar, iOS gives the page a viewport short by the status bar while drawing it from the top of the screen (WebKit bug 236445). v0.5.4 sizes html/body/#root and full-screen overlays to the screen height via --app-h (src/pwa/viewportFix.ts, standalone only, max(innerHeight, screen height) so it is a no-op if iOS fixes the bug); toasts move down by --app-gap. The touch guard from v0.5.3 stays. Debug console prints `[viewport]` with screen size and innerHeight |
| 2026-12-09 | User decision: every finger-driven edit offers both styles, Standard and Classic. In Liquify all four tools have them (one "Brush style" switch): Classic Push = grab-and-move (Gustafsson); Classic Enlarge/Shrink/Restore = one effect centred where the finger came down, amount set by drag distance (full at one radius: Enlarge 2×, Shrink 1/1.5×, Restore 100%), re-applied live, one undo step, no Strength slider. Stroke kinds are stored as "classic-<tool>". Later finger-driven warp tools follow the same rule |
| 2026-12-09 | Version 0.5.4 |
| 2026-12-09 | User decisions after testing v0.5.4: Restore has no Classic style (always painted, keeps Strength); Classic is the default brush style (settings key moved to be.brush2 so existing phones pick up the new default); Reset is taken out of the tool chips and pinned at the right of the chip row behind a divider, in Adjust and Body (shared ToolRow component; the button shows a short "Reset", its spoken label stays specific). This becomes the pattern for later panels |
| 2026-12-09 | Top of the screen looks slightly dimmed/blurred behind the status bar: the pixels there are identical in the v0.5.3 and v0.5.4 screenshots, so it is not from the height fix; most likely iOS's own status-bar treatment for home-screen apps. Left as is for now |
| 2026-12-09 | The `[viewport]` line was missing because it was logged before eruda started; it is now printed right after the `[debug]` line |
| 2026-12-09 | Version 0.5.5 |
| 2026-12-09 | Phone log (v0.5.5): `[viewport] standalone: screen 430x932, innerHeight 873, app height 932px (gap 59px)` — confirms the viewport is short by exactly the status bar (59 pt), so the --app-h fix is the right one |
| 2026-12-09 | Status-bar band measured on the screenshot: iOS draws a lighter band to ~47 pt, fading out by ~90 pt (safe area top is 59 pt). v0.5.6: in the home-screen app the editor bar and the Home top bar start 24 px lower (--top-clear) so the controls sit below the band; the photo area is 24 px shorter |
| 2026-12-09 | User decisions (Meitu as reference): no Strength slider at all. Standard Push moves content half the finger's path; Standard Enlarge/Shrink grow while moving or holding but one stroke never adds more than Classic's maximum (budget 0.5 = 2x / 1/1.5x at the centre); Restore restores the touched part at once (full at the brush centre, soft edge), no hold, no strength. Reset moved out of the panels to a glass pill over the photo's bottom-left corner, shown only when the open tab has something to reset (Adjust, Body); ToolRow removed |
| 2026-12-09 | Version 0.5.6 |
| 2026-12-09 | Reset moved to the top bar, after undo/redo (the floating pill covered part of the photo). To fit 390-430 pt screens the light/dark toggle left the editor bar (it stays on the Home screen) |
| 2026-12-09 | Push too strong (user's Meitu vs ours recordings: Meitu's shoulder moves a little per long drag; ours dragged the whole head in one push). Fixes: (1) Classic Push no longer uses Gustafsson's warp: it folds at the trailing rim whenever the drag is small compared with the radius (dq/dx ≈ 1 − 2R/|v| in the thin rim band); it now uses the same falloff push as Standard, q = p − (1 − r²)² v, which is fold-free while |v| < 0.65 R. (2) Classic moves content 0.4 × the drag, at most 0.3 R; Standard moves 0.35 × the path, at most 0.5 R per stroke. (3) Brush radius 10-70 pt (was 10-120; Meitu's largest looks ~45 pt). (4) Enlarge/Shrink per-stroke cap 0.3 (1.4x / 1/1.3x). Simulation: 30 Classic pushes on one spot compress the area (Jacobian 0.003) but never fold; three old-style 0.9 R pushes folded (Jacobian −1.5) |
| 2026-12-09 | Version 0.5.7 |
| 2026-12-09 | User comparison v0.5.7 vs Meitu (recordings): Meitu catches the shoulder even when the drag starts on the background above it, the shape keeps moving smoothly after the finger, and it looks "corrected" after the push. Changes: (1) Classic Push reach grows with the drag: the moving area is 0.5 × drag, between 1 and 2 brush radii (max 0.2 of the photo's long side for speed); the move stays ≤ 0.35 of that area (fold-free). (2) Classic follows the finger with a 70 ms ease and glides to the final position after the finger lifts (stroke committed when it arrives). (3) Every Push stroke "settles" on release: the stroke's change (field − field before the stroke) is blurred with a Gaussian of 0.3 × radius (3 box blurs) and the screen eases into it over 220 ms; replays apply the same smoothing, so undo/redo stays bit-identical. Edge-aware pushing (move the person's outline, not the background) needs the person mask from Phase 2b |
| 2026-12-09 | Version 0.5.8 |
| 2026-12-09 | User test v0.5.8: much better, but (a) our size 25 ≈ Meitu's middle size, so large sizes bend the whole picture; (b) the shape shown while dragging was the unsmoothed one and jumped to the settled one on release ("over-edited, then corrected itself"). v0.5.9: brush radius 8-42 pt (25 pt at the middle); the settle smoothing is applied live: push dabs write into a raw buffer and the screen shows base + blur(raw − base) every frame over the same box and radius a replay uses, so preview, final and replay are bit-identical (harness: 0 difference for Standard and Classic). The 220 ms settle animation is gone; Classic keeps its eased follow and glide |
| 2026-12-09 | Version 0.5.9 |
| 2026-12-09 | User test v0.5.9: our size 35-40 ≈ Meitu's 50 → v0.5.10 radius = 7 + 0.28 × size (7-35 pt, 21 pt at 50); every tool starts at size 50 each time the editor opens (sizes per tool, not saved; tool and style still saved). Long Standard push ran at 14-22 fps because the live settle re-blurred the whole stroke every move. Now: one refresh + draw per animation frame (moves are coalesced; drawn in the same frame), and the settle is incremental (the blur is linear, so new dabs only change the settled field within their area + blur reach; that part is re-blurred from a wider input band). Preview vs final differ by ~1e-16 (float sums), final vs replay stay bit-identical. Cloud timing for a 60-dab stroke: worst refresh 10 ms (was growing with stroke length), final settle 24 ms once on lift |
| 2026-12-09 | Version 0.5.10 |
| 2026-12-09 | Phase order changed (user's request, for his wife): Hair before Face and Body. New order: 2b part 1 (masks: per-person + hair, guided-filter edges, decontamination) → Phase 5 Hair colour/ombré/shine/mask brush → 2b part 2 (clean plate, Lock background) → hair volume/hairline (warps) → Phase 3 Face → Phase 4 Body. Hair colour needs the hair mask and clean edges from 2b but not the clean plate; hair volume is a warp, so it waits for Lock background |
| 2026-12-09 | Phase 2b part 1 design (Opus 5.5 high). Models: MediaPipe Tasks Vision 1.3.0 (pinned), Pose Landmarker full (9.4 MB, numPoses 4, segmentation masks) and Selfie Multiclass 256 (16.4 MB, classes background, hair, body skin, face skin, clothes, others). Raw outputs on the test photos: the multiclass masks are much sharper than the pose masks and follow hair; pose masks are coarse blobs and one person was reported twice. So edges come from Multiclass (person = 1 − background, hair = hair class) and pose masks only decide which person a pixel belongs to |
| 2026-12-09 | Detection runs on an analysis copy (long side 1024) of the working image: pose, full-image segmentation, then up to 6 finer segmentation passes on crops of the working image (each person's body if it is under 60% of the photo, and head + shoulders sized from ears/eyes/shoulders for hair detail), blended in with feathered borders. Duplicate poses (mask IoU > 0.5) dropped; at most 4 people, largest first. Model confidence is remapped from [0.15, 0.85] to [0, 1] (the segmenter never goes below ~0.08 on background) |
| 2026-12-09 | Edges: colour guided filter (He et al. 2010; radius 6, eps 2e-3 person / 1e-3 hair at 1024 px) computed in a worker; the coefficients a (RGB) and b are stored at the analysis size as rgba16float and the shader evaluates alpha = a · I + b with the full-resolution source colour I (fast guided filter), so one set serves the screen and every export size. Decontamination: Blur-Fusion (Forte & Pitié 2021, two passes, box 61 then 5 px at 1024; the wide pass runs at 1/4 size) instead of push-pull extrapolation; the blurred F and B are stored and the shader evaluates F = Fb + alpha (I − alpha Fb − (1 − alpha) Bb). Masks live in source-image coordinates and are sampled at the warped position, so they follow every warp |
| 2026-12-09 | Ownership (which person a pixel belongs to): pose masks at 256 px, blurred, multiplied by a skeleton gate (head disc 0.9 head widths, neck, limbs 0.5 head widths, torso polygon, 0.5 head-width fade) and normalised; channel k of an rgba8 texture = person k. Pixels near no detected person get 0, so undetected people count as background. No pose found → the whole photo is one person |
| 2026-12-09 | Model files are not in git: scripts/fetch-models.mjs (npm predev/prebuild) copies the WASM runtime from node_modules to public/mediapipe/<version>/ and downloads the two models from Google into public/models/ (sha256 checked, warning only). They are excluded from the precache (5.4 MB stays as is); on first use the app downloads them (~41 MB) with a progress ring, stores them in the Cache API (`be-ai-models`, old versions pruned) and gives MediaPipe blob URLs, so detection works offline afterwards and does not depend on the service worker. GPU delegate first, CPU if it fails to start or its first run fails or returns invalid values; `be.visionCpu` = 1 forces CPU |
| 2026-12-09 | Privacy: MediaPipe Tasks 1.x sends usage metrics (not images) to odml.pa.googleapis.com. index.html now has a Content-Security-Policy `connect-src 'self' blob: data:`, so the browser refuses any connection to other servers (checked: fetch and XHR to that endpoint are blocked, own files load) |
| 2026-12-09 | Hair tab (first user-facing part): opening it prepares the person layer once per photo (progress ring, first-time download note) and then highlights the hair in pink ("Show hair" toggle; person chips when several people are found). Debug adds views People, Edges (person over green), Hair edges, Matte, and Refined on/off (raw model masks). Exports are unaffected (masks are not used by any edit yet) |
| 2026-12-09 | Version 0.6.0 |
| 2026-12-09 | Phone test v0.6.0 (14 Pro Max): GPU delegate works; after the first run a photo takes 0.53–0.79 s (pose 54–70 ms, segment 49–77, crops 50–68, refine 273–475). The very first run after the download took 37.5 s (pose 16.2 s, segment 12.3 s: GPU shader compilation on first inference). Long hair (lock-screen photo) covered well; offline works. Group selfie of 3: only 1 person found, and the left and middle women's hair both got her colour |
| 2026-12-09 | Cause (cloud check on the photo cut from the screenshot): the Pose Landmarker finds 1 of 3 people at confidence 0.5 and 0.3 (its person detector fails on close heads with cut-off bodies); the Face Landmarker finds all 3 faces (0.1–0.2 s on CPU). The v0.6.0 ownership (blurred pose mask x skeleton gate) then spread person 1 over her neighbour's hair |
| 2026-12-09 | People = faces ∪ poses. Face Landmarker (3.8 MB, numFaces 6) added; a pose joins the face that contains its nose (box + 25%); a face without a pose is kept if the segmenter sees a person at its centre; at most 4 people (largest heads), ordered left to right; the largest head is selected by default. Head crops are placed from the face when there is one |
| 2026-12-09 | Ownership by geodesic distance (replaces blurred pose masks + skeleton gate): multi-source Dijkstra at 512 px on an 8-connected grid. Seeds: each face oval shrunk to 60 %, visible pose bones (and a nose disc for pose-only people). Step cost = length × (1 + 30 × mean |ΔRGB|) × (1 + 20 × (1 − alpha)); pixels with alpha < 0.02 cannot be crossed. Face-skin components (Selfie Multiclass class 3) that contain no seed become an "other" seed, so an undetected person touching a detected one is not claimed. Seams softened over ~2 px; reach limit 25 head widths. Bug found on the way: distances stored as float32 against float64 heap keys made the stale-entry check drop valid pixels (random holes); distances are now float64 |
| 2026-12-09 | MediaPipe's CPU path aborts on odd image widths (image_frame.cc `1 == ChannelSize()` check, seen on a 608×1237 PNG): analysis and crop sizes are now multiples of 4 |
| 2026-12-09 | Debug chip "CPU models" in the Hair tab switches the models between GPU and CPU and prepares the photo again, to compare first-run and steady timings on the phone |
| 2026-12-09 | Version 0.6.1 |
| 2026-12-09 | Phone test v0.6.1 (14 Pro Max, group photo IMG_5673, now in test-photos/): 3 people found, but Person 1 also took the middle woman's curly locks and the right woman's hair tips. Timings after a fresh app start: GPU first run 39.2 s again (pose 23.9 s, segment 11.8 s), so the warm-up happens on every launch; GPU steady 2.0 s, CPU 2.0 s (load 0.5, pose 0.2, segment 0.2, crops 0.6, refine 0.5) for the group |
| 2026-12-09 | Cause: the one pose found (left woman) puts her left shoulder at (0.33, 0.59), visibility 1.0, on the middle woman's locks; her shoulder and torso bones were seeds, so person 1 was planted on her neighbours. Same mechanism as the phone hand in IMG_6676 (wrist seed) |
| 2026-12-09 | Ownership seeds: a person with a face is seeded from the face oval only (body reached through the mask); pose bones seed only people without a face (full body, small face). Colour change for the step cost is measured on a lightly smoothed image (two 3×3 box passes at 512 px) so strand texture does not act as an edge; reach limit 60 head widths (undetected people are handled by the face-skin "other" seeds). Result on IMG_5673: each woman's hair isolated correctly; IMG_6676: the other person's phone hand is no longer claimed |
| 2026-12-09 | Models run on the CPU by default (GPU delegate warm-up of 24–39 s on every app launch; CPU equally fast afterwards). Debug chip "GPU models" (localStorage be.visionGpu = 1) tries the GPU |
| 2026-12-09 | Version 0.6.2 |
| 2026-12-09 | Phone test v0.6.2 (14 Pro Max, IMG_5673): CPU after a fresh app start 2.06 s (load 0.6, pose 0.24, segment 0.22, crops 0.56, refine 0.42), second photo 1.36 s; no long first run. Hair mostly right per person, but the tips of the middle woman's curly locks (resting on her black overalls) went to the right woman, plus small seams where same-coloured hair touches. User asks whether a manual way to fix wrongly attached hair would be better |
| 2026-12-09 | Hair ownership gets its own geodesic pass that may only travel through hair (hair alpha ≥ 0.1, colour-change cost on the smoothed image, gamma 4), seeded with the hair inside each face oval enlarged 1.4× (head disc for pose-only people); hair nobody owns in the person ownership seeds a competing "other". Hair no hair path reaches keeps the person ownership. Shader: new ownership texture for hair (binding 14) used by the hair views. IMG_5673: the curl tips now stay with the middle woman; a thin seam remains where the right woman's hair touches the middle woman's head |
| 2026-12-09 | Decision (user's suggestion, recommended): automatic separation of touching same-coloured hair has a ceiling, so Phase 5 adds manual fixes in the Hair tab: (1) "This is her hair" scribble: a stroke adds seeds for the selected person to the hair geodesic pass and ownership is recomputed in the worker (~0.1–0.3 s), so a short stroke moves a whole lock along its colour edges; (2) Add / Erase hair brush (Meitu-like mask brush) for hair the segmenter missed or invented (e.g. the dark patch on the overalls). Strokes are stored in the edit state (undo/redo, replay) |
| 2026-12-09 | Version 0.6.3 |
| 2026-12-09 | Phone test v0.6.3 (IMG_5673): persons 1 and 2 correct; person 3 still had a wisp over the middle woman's head, pink on the middle woman's hair ends beside her chin, and some of her own light-brown temple strands missing. Cause of the first: the enlarged face oval (1.4×) of the right woman covered the middle woman's hair (faces almost touch). Hair seeds are now planted only where the person ownership agrees (≥ 160/255). Cloud: wisp gone, temple strands included; a small patch beside the chin remains |
| 2026-12-09 | Decision: stop automatic tuning here (diminishing returns) and close 2b part 1; remaining seams are for the Phase 5 manual fixes ("This is her hair" scribble, Add/Erase hair brush) |
| 2026-12-09 | Version 0.6.4 |
| 2026-12-09 | Version 0.5.1: page can no longer be dragged up/down (html/body fixed, overflow hidden, overscroll-behavior none; bars touch-action none; inner panels overscroll-behavior contain) |

| 2026-12-09 | Phase 5 hair colour: recolour in OKLab on the decontaminated hair colour F, composited as I + a (F' − F); target sets mean lightness and hue, the pixel keeps its offset from the hair's mean lightness (texture), stretched when lightening |
| 2026-12-09 | Phase 5 hair vs skin: per-person colour model (hair and face-skin Student-t classes in OKLab, hair class cleaned by 4 EM steps). Near face skin the colour decides how much of each pixel is hair (max of 1 − P(skin) and skin→hair unmixing); faded out when hair and skin colours overlap (gate) and never boosted inside the face (75% face oval) |
| 2026-12-09 | Phase 5 ombré coordinate: distance from the head centre, normalised per person (10th–97th percentile of their hair) |
| 2026-12-09 | Hair edits run before Adjust in the shader (same raw space as masks and colour model); exports re-use the cached person layer |
| 2026-12-10 | Hair colour calibrated on the user's own v0.7.0 exports (IMG_5673 group with purple/ash/brown, IMG_6675 burgundy; first wrongly assumed to be Meitu's): mean lightness mu' = mu + D (1 − e^(−gap/D)), D = 0.28 × intensity (0.4 when darkening); texture scaled by (mu'+0.05)/(mu+0.05); chroma = swatch chroma, ≤ 0.22 L; intensity scales the transform instead of cross-fading |
| 2026-12-10 | Hair matte soft edge (alpha < 0.98) scaled by hair-colour likeness (1 within 5 spreads of the hair class, 0 beyond 9); a/b spread floors 0.005 |
| 2026-12-10 | Hair volume v1 = more volume only (0–100 per person); growing hair only covers background, so no clean plate is needed |
| 2026-12-10 | Hair volume field (refine worker, `src/vision/volume.ts`): backward D = c ∇(G_σ * A) × W per person, A = mask of all people pushed to 0/1, σ = 0.13 head, outline growth 0.08 head at 100 (≈ 7.4 % measured). W = share of nearby hair that is this person's × solid hair nearby (no growth of temple stubble) × away from face skin (hairline must not move) × above the shoulders × away from the frame edge. Jacobian kept ≤ 0.5 where hair can be seen: local smooth damping, global scale only as a fallback |
| 2026-12-10 | Hair volume is its own field stage (4th field, applied first), not the face slot. Composite in the shader over the unwarped output E0: B0 = (E0 − a0 F0)/(1 − a0), out = a F1 + (1 − a) B0 with a = max(a0, a1) (hair only grows), F = decontaminated hair colour with the person's colour look. Identity at D = 0; background, skin and clothes never bend |
| 2026-12-10 | Hair colour v0.8.1 (Meitu comparison on IMG_6675, user's Meitu export IMG_6727 vs ours IMG_6728 = Silver grey 80): Meitu regenerates the strands (fine-texture correlation with the original 0.10; ours 0.92), so parity means matching its lightness/contrast and clean edges, not its strands |
| 2026-12-10 | Hair/skin zone alpha = linear unmixing between local skin (blurred background if skin-like, else the skin mean) and the hair class (blurred hair colour pulled to the class when it is part skin), with a dead zone of one skin spread. The v0.7 max(1 − P(skin), unmixing) used a classification as a mixing fraction: half-skin hairline pixels got the full edit and came out brighter than hair and skin (light outline, stair edges, painted sideburns) |
| 2026-12-10 | Zone where colour decides widened from 8 % to 16 % of the head (sideburns, temples, ears); root shade: lightening held back 30 % in the zone so the hairline keeps an edge (Meitu's roots are ~0.1 L darker too) |
| 2026-12-10 | Lightening: reach 0.28 → up to 0.9 for light "bleach" targets (smoothstep of target L 0.62–0.8; Lavender/Honey/mid tones keep the v0.7.1 calibration); texture slope 1 + 0.6 (ratio − 1), max 1.7 (was ratio, max 2.0), soft limit at 3 sd (was 4): grey strands and sheen no longer go white. New preset Platinum blonde (#ddcfb7) |
| 2026-12-10 | No generative/neural hair recolouring (user: keep the app free). Meitu-like strand regeneration needs either research GAN models (CUDA GPU, face crops) or diffusion (~2 GB weights, too heavy for Safari on an iPhone 12); training our own small refine net would need paired data and weeks. Recolouring the real strands stays the approach |
| 2026-12-10 | Gain map follows the volume composite (moved hair takes its own gain; export uses the low-res hair matte stored in hairT.a) |
## Changelog

Newest first. One line per change, with the phase.

| Date | Phase | Change |
| --- | --- | --- |
| 2026-12-10 | 5 | v0.8.1: hair colour edges fixed: no light outline at the hairline, sideburns keep their stubble texture, ears and skin no longer painted; light colours (Silver, Ash, new Platinum blonde) lift further with natural strand contrast (Platinum 100 on IMG_6675 matches Meitu's lightness and contrast); debug test view 9 (raw alpha) for the cloud harness |
| 2026-12-10 | 5 | v0.8.0: Hair volume: new Volume tool in the Hair tab (0–100 per person) makes the hair fuller at its outline; background, face and clothes stay as they are; works with hair colour, undo/redo, exports and HDR; debug view Volume (pink = field, green = new hair) and volume % per person in the debug line |
| 2026-12-10 | 5 | v0.7.1: hair colour recalibrated (reference: the user's own v0.7.0 exports with deeper settings): lightness moves part way to the colour with diminishing returns (no more pale wig look on dark hair), shadows kept, full colour strength (no cross-fade with the grey original), out-of-gamut colours lose chroma instead of shifting hue; hair-coloured test on the matte's soft edge removes the haze on dark wood next to dark hair; warmer Ash blonde |
| 2026-12-09 | 5 | v0.7.0: Hair tab: hair colour (12 presets + custom picker, intensity), ombré (tips colour, length), shine, per person in group photos; skin between strands and at the hairline kept out by a hair/skin colour model; hair edits in exports; Reset hair; debug views Skin split and Root → tip |
| 2026-12-09 | 2b | v0.6.4: cleaner hair split where faces almost touch; Phase 2b part 1 closed |
| 2026-12-09 | 2b | v0.6.3: hair follows hair: locks resting on a neighbour's clothes stay with their owner |
| 2026-12-09 | 2b | v0.6.2: group photos: each person's hair stays theirs (face-only seeds); models on the CPU by default (no 30 s first run) |
| 2026-12-09 | 2b | v0.6.1: group photos: people found by face as well as body, each person owns their own hair (geodesic ownership); fix for a crash on odd-sized images; debug CPU/GPU switch |
| 2026-12-09 | 2b | v0.6.0: person and hair masks (MediaPipe on the phone), refined edges, edge colour decontamination; Hair tab shows the detected hair; third-party connections blocked |
| 2026-12-09 | 2 | v0.5.10: Meitu brush scale (size 50 = 21 pt), all tools start at 50, faster long Standard pushes |
| 2026-12-09 | 2 | v0.5.9: brush sizes like Meitu (middle = 25 pt); what you see while dragging is the final shape (no correction on release) |
| 2026-12-09 | 2 | v0.5.8: Classic Push reach grows with the drag, eased follow and glide, push strokes settle smoothly after release |
| 2026-12-09 | 2 | v0.5.7: Reset next to undo/redo; gentler, fold-free pushes (Meitu-like); smaller brush range |
| 2026-12-09 | 2 | v0.5.6: controls start below iOS's status-bar band; no Strength slider (fixed amounts, per-stroke cap); Restore works at once; Reset as a floating pill on the photo |
| 2026-12-09 | 2 | v0.5.5: Classic is the default brush style; Restore is Standard only; Reset pinned at the right of the tool row (Adjust, Body); `[viewport]` line in the debug console |
| 2026-12-09 | 2 | v0.5.4: Standard/Classic for all reshape tools; app sized to the full screen in the home-screen app (bottom gap) |
| 2026-12-09 | 2 | v0.5.3: app fills the screen again (v0.5.1 left a gap at the bottom); page bounce now stopped by a touch guard |
| 2026-12-09 | 2 | v0.5.2: Push style Standard / Classic (Classic = grab and move with a dashed start circle) |
| 2026-12-09 | 2 | v0.5.1: the whole app no longer moves when a swipe starts on the top or bottom bar (iOS page bounce) |
| 2026-12-09 | 2 | v0.5.0: WebGPU-only renderer (screen + export, HDR without the copy), warp fields with fixed stacking order, liquify brushes (Push, Enlarge, Shrink, Restore) in the Body tab with undo per stroke, gain map warped with the image, debug stacking test, gain-map reader tolerates stale MPF offsets |
| 2026-12-09 | 1b | v0.4.3: page zoom guard (12 Pro Max showed the whole app zoomed in, hard to undo) |
| 2026-12-09 | 1b | v0.4.2: Portrait-mode photos without tag 48 export as SDR (match Photos); Phase 1b done on the 14 Pro Max |
| 2026-12-08 | 1b | v0.4.1: fix duller colours in exports on iPhone (P3 pixels treated as sRGB in Safari's WebGL path; reds 174/96/85 came out 165/101/90); raw pixel upload/readback + colour probe; `test-photos/` git-ignored |
| 2026-12-08 | 1b | v0.4.0: Keep HDR export (JPEG, gain map resized with the export, EXIF before assembly), tag-48 fallback (`makernote-33`), live WebGPU HDR preview with HDR button and debug timings, HEIC rebuild route removed, HDR note replaced by HDR toggle/notes in EN and VI |
| 2026-12-08 | 1b | v0.3.0: gain-map library (`src/hdr/`), HDR lab under App status (debug only), gain map probed at import (logged, not yet used), grayscale JPEG encoder in the worker, favicon path fix |
| 2026-12-08 | 1 | Phase 1 done: checklist passes on both iPhones (12: smooth with 48 MP; 14 Pro Max: all items); icon and close dialog confirmed |
| 2026-12-08 | - | Plan: Phase 1b HDR export added (10 phases, ~16–21 sessions) |
| 2026-12-08 | 1 | v0.2.1: in-app "Discard your edits?" dialog replaces confirm(); new cute app icon and favicon |
| 2026-12-08 | 1 | v0.2.0: UI refresh (icons, gradients, glass bars), theme picker + light/dark toggle (home and editor), compact Adjust panel, JPEG default quality 95 with hint below 90, WebP sharp YUV, AVIF 4:4:4 at quality ≥ 85, offline toast auto-hides |
| 2026-12-08 | 1 | v0.1.0: import (JPEG/PNG/HEIC/WebP/AVIF, EXIF orientation, downscale), WebGL2 renderer, pinch zoom/pan + double-tap, undo/redo (edit states), hold-to-compare, Adjust sliders (tap number to type), export panel (4 formats, quality, size presets, metadata, size estimate, share sheet / download) |
| 2026-12-08 | 0 | Phase 0 done: update prompt and persistent storage confirmed on both iPhones |
| 2026-12-08 | 0 | First Pages deploy (7b01df4); iPhone test results recorded |
| 2026-12-08 | 0 | Vite + TS + React skeleton, base /MQ-beauty-editor-app/, PWA manifest/icons/SW, EN/VI i18n with switcher, Be Vietnam Pro bundled, eruda on ?debug=1, Pages deploy workflow |
| 2026-12-08 | - | Design review: plan updated (Phase 2b, edge cases, other design decisions) |
| 2026-12-08 | - | Plan written; repo created |

## Open issues

- Phase 5: v0.7.1 removed the haze on the dark wood beside dark hair (IMG_6675) by colour; a background of the same colour as the hair (brown hair on brown wood) still gets it → part 2 erase brush. Glasses arms at the temples are recoloured (grey metal looks like a hair highlight) → erase brush.
- Phase 5: light colours on very dark hair stay mid-tone (silver on black reads as dark grey); Meitu parity not measured; pastel results would need bleach-like lifting, which looked fake in v0.7.0.
- Phase 5 (v0.8.1): Meitu regenerates hair strands (neural); we recolour the real strands, so messy/grey strands and the photo's own blur stay. Glasses arms at the temples are still lightened (grey metal = hair colour) → erase brush. In soft photos a sparse fringe over the forehead becomes a light veil (faithful to the blur). Lighter hair-colour highlights right next to skin (within the zone) get a little less of the edit.
- Phase 5 volume: only more volume (no flatter hair; needs the clean plate). Inside the hair the strands near the outline are stretched up to ~30 % (smooth, no folds). Wisps and flyaways at the outline are stretched with it. Where a coloured object sits right behind the hair edge, its colour can tint the grown edge slightly (decontaminated colour estimate). Growth is limited to solid hair above the shoulders, so very short or thin hair grows little. Meitu parity not measured.
- Phase 5: skin protection uses face skin only; skin between long strands over the neck or shoulders is not protected (body-skin class not used yet).
- Phase 5: IMG_5673: the small patch of the middle woman's hair beside the right woman's chin still takes the right woman's colour (2b ownership leftover); part 2 scribble fixes it.

- `npm audit` reports 4 moderate issues in glob/minimatch via workbox-build (build-time only, not shipped to the phone). Do not run `npm audit fix --force`: it downgrades vite-plugin-pwa. Recheck when vite-plugin-pwa updates.

- Size estimate encodes a 640 px copy and scales by pixel count, so it usually overestimates (headless test: 91 KB estimate vs 56 KB actual on a flat synthetic image). Record estimate vs actual on real photos (logged as `[export] … (estimate …)` with ?debug=1) to calibrate.
- Not yet verified on Safari: whether a Display P3 canvas JPEG/PNG gets an ICC profile (the app falls back to sRGB if not; the result card shows which one was used).
- Pipeline fidelity (headless Chrome, 12 MP detailed test image, no edits, colour-managed comparison): PNG 53 dB, JPEG q100 45 dB, AVIF q90 43 dB (was 41), WebP q90 39 dB (was 38); mean colour shift about 0. The render pipeline does not lose brightness; visible loss on iPhone comes from HDR being dropped and from compression.
- Precache grew to ~4.7 MB (AVIF encoder WASM 3.5 MB) so export works offline; ~4.95 MB with the mozjpeg WASM (250 KB) for gain maps.
- HDR lab test images (`public/hdr-test/`) are not precached, so the display test needs a connection.
- Precache is ~5.2 MB (v0.4.0).
- HDR preview uses weight 1: browsers do not report the screen's current HDR headroom, so highlights above it clip, where Photos scales the gain down smoothly. The preview can look slightly harsher than Photos in the brightest areas; the exported file is unaffected.
- Size estimate ignores the gain map (adds about 1–2% to a 12 MP JPEG).
- Safari (14 Pro Max) honours the P3 WebGL buffer (`[color]` probe 204/51/51), so the v0.4.0 colour loss came from the upload or copy step that v0.4.1 bypasses. The sRGB fallback stays for other browsers.
- HDR preview copy ~40 ms per slider frame on the 14 Pro Max and ~57 ms on the 12 Pro Max: removed in v0.5.0 (WebGPU display, no copy); to re-measure on the phones.
- 12 Pro Max: whether Photos there keeps our gain map is not confirmed. Its test file (IMG_8152) arrived re-encoded by Apple's encoder (APP10 `AROT`, Apple quantisation tables, no JFIF) with the gain map removed; our writer never produces that layout, so a step after export (Photos re-save or the transfer to the PC) rewrote it. Check on the phone: open the exported photo in the HDR lab (debug) and see whether a gain map is found.
- The phones run iOS 27.2.1 (EXIF Software); Safari's user agent reports a frozen 18.x version, so earlier notes saying "iOS 18.7" came from the user agent.
- Raw upload/readback adds a `getImageData` of the working image when a photo opens (~20 MB transient at 2560 px) and of the full-size source on Original exports (~48 MB transient at 12 MP).
- HDR preview samples the working image without mipmaps: fixed in v0.5.0 (mipmapped working image).

- Liquify dabs run on the CPU: 4 ms per dab at the largest brush in the cloud workspace (1.5–2 ms at the default size). Fast strokes with a big brush make several dabs per frame. If the 12 Pro Max drops below 30 fps, options: coarser grid (768), or dabs as a GPU pass.
- No WebGPU → no editor (message shown). Fine for both test phones; older desktop browsers are not supported.
- Warps near the image border clamp to the edge pixels (stretched edge), like most liquify tools.
- The tool row scrolls sideways; in Vietnamese at 428 pt the Restore chip is partly and Reset fully off-screen until scrolled.
- Phase 2b: the pose model can give a person a neighbour's arm (IMG_6676 wrist, IMG_5673 shoulder). Since v0.6.2 people with a face ignore their pose for ownership, which fixed both photos; pose-only people (no face found) can still be affected.
- Phase 2b: clothing in tight groups is split by colour edges only. In IMG_5673 the middle woman's black overalls go to the right woman (brown hair → black is a softer edge than white shirt → black). Matters for body tools (Phase 4), not hair. A small hair false positive on the overalls also goes to her. Mask brush (Phase 5) for hair; revisit body ownership in Phase 4.
- Phase 2b: dark hair on a dark background (IMG_6680 top) stays soft at the edge: the guided filter needs colour contrast. Long or curly hair on a busy background is untested in the cloud (no such photo); test on the phones.
- Phase 2b: at most 4 people get their own channel (largest heads); more people count as background. Faces smaller than the Face Landmarker's short-range detector can see are found only through the pose model.
- Phase 2b: GPU delegate first run 24–39 s after every app launch (shader compilation) → CPU is the default since v0.6.2. CPU first run after a fresh launch still to be measured.
- Phase 2b timing in the cloud (CPU WASM, 2-core VM): pose 0.5–0.65 s, segmentation 0.6–0.9 s, each crop 0.55–0.75 s, refine 1.0–1.15 s (worker). Phone numbers pending (debug line in the Hair tab).
- Cloud tests: headless Chrome needs `--enable-unsafe-swiftshader --enable-features=Vulkan --use-vulkan=swiftshader --use-angle=swiftshader --disable-vulkan-fallback-to-gl-for-testing` for WebGPU canvases to show and read back (other flag sets render black). Frame times there are software rendering and say nothing about the phones.

## Test results

### Phase 5 hair colour fix – cloud workspace, v0.8.1, 2026-12-10

Reference: user's Meitu export IMG_6727 and our v0.8.0 export IMG_6728 (Silver grey, intensity 80) of IMG_6675; images pixel-aligned with the original (face/wall difference < 0.003 L). Our export reproduced in the cloud to median |ΔL| 0.007.

| Check | Result |
| --- | --- |
| Hairline profile (x = 780 / 860, 1512-px scale), transition pixels L 0.44–0.60 | v0.8.0: 0.75–0.88 (brighter than skin 0.80 = outline); Meitu 0.61–0.70; v0.8.1 0.65–0.79, never above skin, no outline by eye |
| Hair statistics (median L, sd, fine-texture sd, p5–p95) | Meitu 0.620 / 0.144 / 0.063 / 0.41–0.87; v0.8.0 Silver 80 0.467 / 0.120 / 0.072 / 0.29–0.69; v0.8.1 Silver 80 0.558 / 0.129 / 0.059; Platinum 80 0.584 / 0.134 / 0.060; Platinum 100 0.609 / 0.137 / 0.060 / 0.42–0.87 (b 0.031 vs Meitu 0.032) |
| Sideburn, ear, specks beside the ear | Fixed: stubble texture kept, ear and background clean; glasses arm still lightened |
| Burgundy 80 (darkening) | Unchanged overall (median 0.299 vs 0.303); hairline cleaner (no reddish outline) |
| IMG_5673: Lavender, Honey, Platinum per person | Lavender/Honey: hairlines cleaner; right woman's sparse fringe: v0.8.0 jagged light outline and white specks → v0.8.1 soft light veil (the photo's own blur) |
| Platinum + Volume 100 | Works; 0 changed pixels outside the hair band; volume covers the pink bar behind the head |
| tsc, vite build | Pass |

### Phase 5 hair colour fix – iPhone checklist (v0.8.1)

| Check | 12 Pro Max | 14 Pro Max |
| --- | --- | --- |
| IMG_6675 with Silver grey and Platinum blonde (80 and 100): no light line at the hairline, sideburns look like light stubble, ears clean | | |
| Dark colours (Burgundy, Chestnut) unchanged or better at the hairline | | |
| Group photo with fringes: no outline, no specks near the eyes | | |
| Slider drags still smooth with a colour on | | |

### Phase 5 hair volume – cloud workspace (headless Chrome, real MediaPipe models), v0.8.0, 2026-12-10

The device workspace on the PC could not start (not enough free disk space on the PC for it), so the code was built and tested in the cloud workspace and copied back to D:. Models fetched from a GitHub mirror and checked against the pinned SHA-256 hashes.

| Check | Result |
| --- | --- |
| Volume 0 = original (pixel compare, IMG_6675 and IMG_5673) | Pass: 0 pixels changed |
| Volume 100 growth (max outline growth / head width) | IMG_6675 7.4 %; IMG_5673 persons 1–3: 7.4 / 7.3 / 7.4 % |
| Fold check (Jacobian norm where hair is visible, limit 0.5) | Pass after local damping; first build hit 1.9–3.5 at the frame edge (people cut by the photo) and scaled the whole field down, fixed by a frame-edge fade |
| Background lock: changed pixels outside the hair + growth band | Pass: 0 in all 4 renders |
| Hairline (IMG_6675) | First build moved the hair and left a grey smudge at the left temple (field reached the hairline, temple stubble pushed out); fixed with the face-skin fade and solid-hair weight: receding hair 505 → 9 (low-res units), hairline unchanged by eye |
| Group photo: each person alone at 100 | Pass: only that person's hair grows; neighbours, bricks, leaves unchanged |
| Burgundy colour + Volume 100 | Pass: grown hair takes the colour, no seam |
| HDR gain map (export path) | Pass: grows with the hair |
| Field build time in the worker | ~45–77 ms |
| UI: Volume chip, slider 100, used dot, hint (headless) | Pass; the on-screen canvas does not start in headless Chrome (same on v0.7.1, not a regression) |
| tsc, vite build | Pass |

Not testable here: speed on the phones (extra shader work only near the hair outline), how it looks next to Meitu's result, long/curly hair, busy backgrounds.

### Phase 5 hair volume – iPhone checklist (v0.8.0)

| Check | 12 Pro Max | 14 Pro Max |
| --- | --- | --- |
| Hair tab → Volume: slider drag stays smooth; 0 = original | | |
| Volume 100 looks like fuller hair, not a stretched or blurred edge (short hair IMG_6675, long hair, a group photo) | | |
| Hairline, temples, ears, glasses: unchanged | | |
| Background next to the hair (wall, wood, a neighbour) does not bend | | |
| Group photo: Volume on one person leaves the others as they are | | |
| Volume + hair colour: the new hair has the colour, no seam | | |
| Undo/redo, Reset hair, Compare | | |
| Export JPEG (HDR on) and PNG: volume in the file, HDR still bright, no halo | | |
| Debug view Volume (pink field, green new hair); `volume x% head` in the debug line | | |
| EN/VI texts not clipped; light/dark | | |

### Phase 5 – v0.7.1 recalibration, 2026-12-10

14 Pro Max test of v0.7.0 (user): dark colours (Chestnut, Burgundy) fine, light colours (Rose pink, Silver grey, Lavender) looked fake; HDR fine. The user sent exports of IMG_6675 (burgundy) and IMG_5673 (purple / brown / ash). They were treated as Meitu results during the session; the user later said they came from our own app (v0.7.0 with his settings), so the reference is the look he preferred, not Meitu. Hair pixels compared per input-lightness bin; the group export had a global tone change (+0.07 L in mid-tones), removed using non-hair pixels.

| Case | Median hair L: original → reference export | v0.7.0 presets | v0.7.1 presets |
| --- | --- | --- | --- |
| Left woman, black → purple (our Lavender) | 0.303 → 0.450, chroma 0.094 | 0.545, chroma 0.056 | 0.457, chroma 0.080 |
| Right woman, brown → ash (our Ash blonde) | 0.374 → 0.514 | 0.630 | 0.539 |
| IMG_6675 burgundy | 0.298 → 0.315 | 0.330 | 0.336 (chroma 0.07 vs 0.04) |

Remaining difference: the darkest ~3 % of strands are 0.05 L lighter than the reference. Visual check: purple and ash look like the reference; Rose pink, Silver grey, Lavender, Honey blonde on IMG_6675 keep depth and texture. Wood haze right of the head gone (Skin split view shows it removed by colour).

### Phase 5 part 1 – cloud workspace (headless Chrome), v0.7.0, 2026-12-09

Photos: IMG_5673 (group of 3, close selfie), IMG_6675 (short dark hair, sharp hairline, wood background).

| Check | Result |
| --- | --- |
| Colour presets (Honey blonde, Soft black, Rose pink), ombré (Lavender tips), shine on the right woman in IMG_5673 | Pass: only her hair changes; fringe recoloured, forehead and cheeks untouched |
| Colour model IMG_6675: hair L 0.29 ± 0.09, skin L 0.74 ± 0.11, gate 1.00 | Pass |
| Hairline IMG_6675 (Honey blonde), centre column through the 25 px hair→skin transition | Pass after two fixes: first build left the transition unchanged (dark/grey outline, the classifier called mixed pixels skin); with unmixing the transition goes to honey and fades into skin. The earlier attempt's pale band on the forehead is gone |
| Brows, lashes, lips with Rose pink (IMG_5673) | Pass after the inner-face rule (the hairline rule had boosted small matte values there) |
| PNG export 1080 px with ombré + shine | Pass: matches the screen, P3 profile |
| tsc, vite build | Pass |

Not testable here: speed on the phones, Safari's colour picker, HEIC photos, long/curly hair on busy backgrounds.

### Phase 5 part 1 – iPhone checklist (v0.7.0)

| Check | 12 Pro Max | 14 Pro Max |
| --- | --- | --- |
| Each preset on dark hair and on light/brown hair looks like hair, not paint | | |
| Hairline and fringe: no pale or dark line on the forehead | | |
| Group photo: person chips, each person keeps their own colour | | |
| Ombré: tips colour from the ends; length slider moves the blend | | |
| Shine slider; custom colour picker; Reset hair; undo/redo | | |
| Slider drags stay smooth with a colour on | | |
| Export JPEG (HDR on) and PNG: hair colour in the file, HDR still bright | | |

### Phase 2b part 1 – cloud workspace (headless Chrome), v0.6.0, 2026-12-09

Photos: IMG_6676 (two people, one half outside the frame), IMG_6680 (close-up, dark wall), a public football photo (full body, upscaled 3×). The models were copied from a public GitHub mirror for these tests (Google's storage is blocked here); the deploy downloads the originals.

| Check | Result |
| --- | --- |
| Hair tab: download progress, prep, pink hair overlay (EN, VI at 428 pt) | Pass |
| Hair masks: short hair, close-up, footballer | Pass; dark hair on the dark wall soft at the top |
| Edges view (person over green): no background halo after decontamination (white wall rim around hair and wood fringe at the ear gone, compared with the raw mask at 4× zoom) | Pass |
| Ownership: other person's head not claimed (skeleton gate) | Pass; their phone hand still claimed (see open issues) |
| Undetected person shown grey in People view; ball excluded from the footballer | Pass |
| PNG export 1080 px after preparing masks and with the overlay on vs v0.5.10 | Pass: identical pixels (max difference 0) |
| CSP: fetch/XHR to odml.pa.googleapis.com blocked; own files load | Pass |
| GPU delegate (SwiftShader) and CPU delegate both run | Pass (GPU here is software: 24 s, CPU 3.4 s after loading) |
| Guided filter maths: box filter vs brute force (max 5e-8), float→half conversion | Pass |

Not testable here: Safari's MediaPipe GPU delegate, phone timings, long/curly hair on busy backgrounds, multi-person chips with a real group photo.

v0.6.1 cloud checks: group selfie cut from the phone screenshot: 3 faces, 3 people, People view shows one colour per person, each person's hair isolated in Hair edges (two heads were already pink in the source, so their long hair is under-detected there; not an app issue). IMG_6676: the half-visible person's head and hair are no longer claimed (other-person seed); their phone hand still is. Footballer: 1 person from the pose. Odd sizes 608×1237, 1237×608, 1001×1333, 333×777 run on CPU (crashed before).

### Phase 2b part 1 – iPhone checklist (v0.6.0)

Turn debug on (tap the version 5 times) to see the timing line in the Hair tab and the `[vision]` line in eruda.

| Check | 12 Pro Max | 14 Pro Max |
| --- | --- | --- |
| First Hair tab: download ring runs to 100%, then the hair turns pink; no error | | |
| Second photo (and after closing/reopening the app): no download; time from tapping Hair to pink (debug line total, target ≤ 3 s) | | |
| Airplane mode after the first download: Hair tab still works | | |
| `[vision]` line: GPU or CPU delegate | | |
| Long hair, curly hair, hair on a busy background (wife's photos): pink covers the hair, little outside it | | |
| Edges view: no light or dark rim around hair and shoulders | | |
| Group photo: one chip per person; tapping a chip moves the pink to that person's hair | | v0.6.0 fail: 1 person found; v0.6.1: 3 people but hair mixed; v0.6.2: mostly right, curl tips and seams wrong; v0.6.3: persons 1–2 right, person 3 seams; v0.6.4 small patch left (manual fix in Phase 5) |
| Brushes, HDR and export still work as before | | |

### Phase 2 session 1 – cloud workspace (headless Chrome, SwiftShader WebGPU), v0.5.0, 2026-12-09

Test image: IMG_6675 (our HDR export, 3024×4032, ISO gain map), at 768×1024 for the pixel tests.

| Check | Result |
| --- | --- |
| Colour: new WebGPU export path vs the Phase 1 WebGL2 renderer (neutral, exposure +60, mixed, all +100) | Pass: max difference 1/255, mean 0 |
| Neutral render vs source | Pass: identical (max 0) |
| Warp chain (25 liquify strokes + test bulge + test squeeze) vs a CPU reference of the same maths | Pass: max 1/255, mean 0 |
| Gain-map warp vs CPU reference (checkerboard map) | Pass: max 1/255 |
| Liquify replay vs live field; undo to 22 (via the snapshot at 20); undo to 10 then redo all; reset | Pass: bit-identical; undo 26–32 ms |
| UI at 428×926 (EN, VI): Body tab, push stroke, held Enlarge, undo, redo, HDR button, debug overlay | Pass |
| HDR export 2K after strokes: gain map 768×1024 attached, warped like the image | Pass (+0.35 s for HDR) |
| App re-opens its own HDR export that went through iOS Photos (stale MPF offset) | Pass after the reader fix |

Not testable here: speed on the phones, Safari's WebGPU canvas colour, real HDR display, touch gestures (second finger cancel).

### Phase 2 – iPhone 14 Pro Max and 12 Pro Max, v0.5.0 (2026-12-09)

User report with a screen recording: everything works smoothly on both phones, above 40 fps on both (with the debug overlay). Individual checks were not reported one by one; the summary is recorded as a pass.

| Check | 12 Pro Max | 14 Pro Max |
| --- | --- | --- |
| Overall: display, HDR drags, liquify brushes, undo/redo, export | Pass, > 40 fps | Pass, > 40 fps |
| Found: the whole app moves up/down when a swipe starts on the top or bottom bar (iOS page bounce) | Seen | Seen |
| v0.5.1: swipe on the top bar, bottom toolbar and the Home screen: nothing moves; panels still scroll; tapping a slider number still opens the keyboard | | |
| v0.5.1 result: bounce gone, all checks pass; but the app sits too high, empty band below the toolbar (screenshot) | | Seen |
| v0.5.3: app fills the screen to the bottom (toolbar just above the home indicator); swipes on bars and Home still do not move the app; panels scroll; brushes and sliders work | | |
| v0.5.3: bottom gap still there; Classic push and other checks good (user, screenshot) | | Seen |
| v0.5.4: no empty band under the toolbar (toolbar right above the home indicator); dialogs and the loading screen cover the whole screen | | |
| v0.5.4: Classic on Enlarge, Shrink, Restore: effect stays at the dashed circle, grows with drag distance, one undo per drag | | |
| v0.5.4: bottom gap gone; top looks slightly dimmed behind the status bar (same as v0.5.3, see decisions) | | Pass |
| v0.5.5: Body opens with Classic selected; Restore shows Size + Strength and no style switch; Reset sits at the right of the chip row in Adjust and Body and works; `[viewport]` line shows in the debug console | | |
| v0.5.5: `[viewport]` line shown (gap 59 px); user asks for controls below the dimmed band, Reset somewhere else, no strength | | Seen |
| v0.5.6: top pills sit below the dimmed band; Reset pill appears on the photo after an edit (Adjust and Body) and disappears after use; no Strength slider; Standard Enlarge/Shrink stop growing at a safe maximum per stroke; Restore puts the touched part back at once | | |
| v0.5.6: top band fixed; floating Reset gets in the way of editing that corner; pushes break the shape in one stroke (recordings vs Meitu) | | Seen |
| v0.5.7: Reset in the top bar works per tab and is greyed out when nothing to reset; several Classic pushes on a shoulder or jaw change the shape gradually without tearing; brush size range feels right | | |
| v0.5.7: better, but Meitu smoother: catches the shoulder from a background start, glides after the finger, corrects the shape (user recordings) | | Seen |
| v0.5.8: long Classic drag started above the shoulder moves the shoulder; shape glides after the finger and settles; no tearing after many pushes; still 30+ fps while dragging | | |
| v0.5.8: much better; size too big (our 25 ≈ Meitu 50); preview differs from final and "corrects itself" on release | | Seen |
| v0.5.9: size 50 feels like Meitu's middle; no change in shape when the finger lifts; Standard long strokes stay smooth (fps) | | |
| v0.5.9: OK, but long Standard push 14-22 fps; our size 35-40 ≈ Meitu 50 | | Seen |
| v0.5.10: size 50 matches Meitu's 50; every tool starts at 50 after opening a photo; long Standard push ≥ 30 fps | | Pass (user: "everything works perfectly") |
| v0.5.2: Push → Classic: drag moves the area under the dashed circle smoothly, stops at ~0.9 × circle size, one undo per drag; Standard unchanged; choice remembered | | |

Cloud check of v0.5.2: Classic strokes mixed into the 25-stroke replay test stay bit-identical (live vs replay, undo/redo via snapshots); UI drag shows the dashed start circle, line and finger circle (VI).


### Phase 1b session 1 – cloud workspace (Node, headless Chrome, libheif, libultrahdr 2.0.2), 2026-12-08

Test files: a real iPhone HDR HEIC (12 MP, Apple gain map 2016×1512, irot 270°) and an Apple-format gain-map JPEG, both from public GitHub repos (no licence, so used only for tests here and not committed).

| Check | Result |
| --- | --- |
| HEIC probe: grid primary, Apple aux gain map item, MakerNote 33/48, XMP headroom | Pass (headroom 4.6635 XMP, 4.6634 MakerNote; exiftool agrees) |
| HEIC patch route decodes the gain map as primary (libheif), upright | Pass after renaming `auxl` (pitm alone: libheif still returned the main image) |
| HEIC rebuild route decodes (libheif), upright 1512×2016, same pixels as libheif's aux extraction | Pass |
| JPEG probe: Apple MPF gain map, libultrahdr ISO gain map | Pass |
| Writer (ISO + XMP, ISO only, XMP only, odd values): libultrahdr reads all; values round-trip | Pass |
| Writer output decoded by libultrahdr: squares 1.000 / 2.000 / 4.000 / 8.000, same as libultrahdr's own file | Pass |
| Apple → ISO conversion on the iPhone photo, decoded by libultrahdr vs Apple's formula | Median 0.004 stop, p99 0.015, max 0.05 (target < 0.1) |
| HDR lab in headless Chrome: charts built in the browser decode to 1/2/4/8 in libultrahdr; gain-map JPEG is 1-channel | Pass |
| Import + JPEG export unchanged with the probe in the import path | Pass |

Not testable here: Safari's HEIC decode of either route, iOS Photos HDR display, WebGPU HDR canvas (headless Chrome has no GPU adapter).

### Phase 1b session 2 – cloud workspace (headless Chrome, libultrahdr 2.0.2), v0.4.0, 2026-12-08

Inputs: synthetic Apple-format gain-map JPEGs built for the test (primary + MPF + gain map with Apple `HDRGainMap` XMP): A 4032×3024 headroom 4.0 (XMP); B 3088×2316 with MakerNote tag 33 only (Portrait case); C 4032×3024 with EXIF orientation 6; D plain JPEG without a gain map. Exports made by the app's own modules in headless Chrome, decoded by libultrahdr (`-o 0 -O 4` linear HDR and `-o 3 -O 3` SDR).

| Check | Result |
| --- | --- |
| libultrahdr reads every export (probe + HDR + SDR decode), incl. keep-metadata + HDR | Pass (A at original, 2048 with exposure +30, 1080 with EXIF; B; C) |
| Metadata read back by libultrahdr | A: boost 1–4; B: 1–3.4822 (= 2^1.8, tag-48 fallback); C: 1–3 |
| Gain-map size follows the export | 4032 → 2016×1512, 2048 → 1024×768, 1080 → 540×405, C upright 1512×2016 |
| Stored gain map vs ideal Apple ratio (at map resolution) | Max 0.025 stop (8-bit log2 rounding 0.004 + JPEG q90 0.024) |
| Reconstructed HDR (libultrahdr) vs source, full resolution, pixels with SDR > 0.02 | Median 0.006, p99 0.03, max 0.08–0.13 stop. On pixels with SDR > 0.15: median 0.005, p99 ≤ 0.021, max 0.07–0.08 unedited (0.11 for the 2048 export with exposure +30). Max errors follow the reference's own 8-bit SDR rounding and resampling, not the map. Target < 0.1 stop: met at median/p99, borderline on isolated pixels |
| Colour edits keep the gain (HDR = edited SDR × original gain) | Pass (2048 export with exposure +30, saturation +20: same error as unedited) |
| Keep metadata + HDR: EXIF orientation 1, GPS kept, ICC kept, MPF valid | Pass |
| No gain map: HDR on and off give byte-identical files, no MPF | Pass |
| WebP export of a gain-map photo: SDR, HDR toggle replaced by the JPEG-only note | Pass |
| HDR adds (desktop, 12 MP original) | +0.13 s with the map cached, +0.31 s on the first export (decode + normalise) |
| Editor UI, 428 pt EN and 390 pt VI: HDR button, toggle, notes, result card not clipped | Pass |
| WebGPU preview in headless Chrome (SwiftShader): creates, aligns with the image, follows zoom/pan | Pass; timing not meaningful (software readback ~1 s/frame) |

### Phase 1b spike – iPhone 12 Pro Max and iPhone 14 Pro Max, v0.3.0–0.3.1, 2026-12-08

Both on iOS 18.7, Safari tab and home-screen app. Screen 428×926 pt reports as iPhone 12 Pro Max (6 GB RAM), so the app picks the 2560 px working size on both phones.

| Check | 12 Pro Max | 14 Pro Max |
| --- | --- | --- |
| Photo Library picker passes HEIC as-is | No: converted to JPEG, Apple gain map kept in the JPEG (MPF) | Same |
| HEIC via Files arrives as HEIC | Yes | Yes |
| Gain-map kind | Apple legacy only (no ISO tmap) | Apple legacy only |
| Gain-map item | Grid, 1512×1512 for 3024² photos | Grid, 2016×1512 for 12 MP |
| HEIC decode: patch route | Pass (all) | Pass (all) |
| HEIC decode: rebuild route | Not possible (grid) | Not possible (grid) |
| Orientation / aspect of decoded map | Pass | Pass (irot 0 and 3) |
| Headroom source | XMP on newer shots, MakerNote agrees | MakerNote (XMP v1 has no headroom) |
| Apple gain map present but MakerNote tag 48 missing, so skipped | 13 Portrait-mode shots (3088×2316 with mattes) | 1 (IMG_6574) |
| Charts A–D HDR in `<img>` (Safari tab and home-screen app) | No | No |
| Charts A–D HDR in Photos | No (not even reference A) | Yes, all four (ISO only and XMP only both work) |
| WebGPU canvas, extended tone mapping, squares brighter | Yes | Yes |
| Screen-size HDR display pass (GPU only, no copy) | 2 ms median, p90 3–5 ms | 1–2 ms median, p90 2 ms |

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

### Phase 1b – first test on iPhone 14 Pro Max, v0.4.0, 2026-12-08

Reported by the user: HDR export works and looks better than the SDR export, but less good than the original: face less bright, red phone case less red. Analysis of the three files (as received through the chat, which re-encodes to 1512×2016 and drops gain maps): SDR brightness of the export equals the original within 0.01 stop; colours are desaturated in exactly the way P3 numbers interpreted as sRGB would be (predicted red case 165/101/90, measured 165/101/90). Cause: Safari's WebGL canvas colour handling (P3 buffer treated as sRGB at one step). Fixed in v0.4.1; in headless Chrome the export now matches the source exactly (PNG, max difference 0), also with the Safari behaviour forced. HDR brightness of the export versus the original could not be checked from these files (gain maps removed in transit).

### Phase 1b – iPhone 14 Pro Max, v0.4.1, 2026-12-09

Originals and exports copied to `test-photos/` (git-ignored) and analysed in the cloud workspace (pillow-heif/libheif 1.23.7, libultrahdr 2.0.2).

| Check | Result |
| --- | --- |
| Colour: original HEIC (IMG_6631) vs HDR export (6675) vs SDR export (6676), raw P3 values | Pass: identical in every region (reddest block 218/66/60 in all three; mean difference 0.8/255 = JPEG noise). The v0.4.0 desaturation is gone |
| HDR: our export decoded by libultrahdr vs Apple's formula on the original gain map (headroom 3.477 from MakerNote 33 = 0.5, 48 ≈ 0.0001) | Pass: mean boost 0.295 vs 0.295 stop on bright pixels; median error 0.005 stop, p99 0.03; isolated max 0.39 at sharp edges of the half-resolution map (upsampling convention) |
| Export carries EXIF + gain map (keep metadata on), libultrahdr reads it | Pass |
| Portrait mode (IMG_6678, tag 33 = 0, no tag 48): original vs our HDR export (6679) | Fail in v0.4.1: export brighter than the original, which Photos shows like SDR. Fixed in v0.4.2 (treated as SDR) |
| HDR button, toggling, zoom/pan with the preview | Pass (user) |
| HDR preview timing while dragging Brightness | 40 ms/frame median, copy 40 ms, p90 81 ms (copy path `canvas`) |
| HDR time added to a 12 MP export ("+x s") | 0.05–0.11 s (corrected by the user; target < 1.5 s): pass |
| `[color]` probe | P3 buffer honoured (204, 51, 51) |
| 12 Pro Max | Deferred |

### Phase 1b – iPhone 12 Pro Max, v0.4.2, 2026-12-09

| Check | Result |
| --- | --- |
| Colour: original HEIC (IMG_6631) vs HDR export (8152) vs SDR export (8153) | Pass: identical in every region (reddest block 218/66/60, mean difference 0.8/255) |
| HDR export carries the gain map | Not confirmed: 8152 reached the PC re-encoded by Apple's encoder, without gain map (see open issues) |
| HDR button, zoom/pan with the preview | Pass |
| HDR preview timing while dragging Brightness | 64 ms/frame median, copy 57 ms, p90 114 ms (~10–15 fps) |
| HDR time added to a 12 MP export | 0.09–0.18 s (14 Pro Max, corrected: 0.05–0.11 s); target < 1.5 s: pass |
| `[color]` probe | P3 buffer honoured (204, 51, 51) |
| Page zoom | Fail: once the whole app (incl. panels) was zoomed in and could not be zoomed out; likely a double-tap on a control or a pinch outside the photo. Fixed in v0.4.3 (to re-check) |
| Portrait mode | Not tested (user's choice; same code path as the 14 Pro Max) |

### Phase 1b – remaining checklist (v0.4.x)

Turn debug on (tap the version 5 times) to see the HDR timing overlay and `[export]` / `[hdr]` lines in eruda.

| Check | 12 Pro Max | 14 Pro Max |
| --- | --- | --- |
| HDR button shows for HDR photos (HEIC from Files, JPEG from Photos), not for SDR photos | | |
| Preview: bright areas glow like in Photos; turning HDR off dims them; Compare still works | | |
| Preview follows pinch zoom / pan without visible lag or misalignment | | |
| Overlay while dragging Brightness: ms/frame, copy ms, p90 (note the numbers) | | |
| Preview after leaving the app and coming back (device lost → recreated) | | |
| Export JPEG Original with Keep HDR: shows HDR in Photos (12 Pro Max: judge at ~50% brightness against its own HDR photos) | | |
| Same at 2K and 1080 px; result card shows the gain-map size | | |
| Keep HDR + keep metadata (JPEG from Photos): HDR in Photos and location shown | | |
| Portrait-mode photo (no tag 48): exports with HDR | | |
| Keep HDR off, or WebP/AVIF/PNG: no HDR, correct note shown | | |
| "+x s" on the result card for a 12 MP photo (target < 1.5 s) | | |
| SDR photo export unchanged | | |
| 10 HDR photos from both phones (count passing / total) | | |
| EN/VI: new texts not clipped; light/dark | | |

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
