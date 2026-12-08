# Beauty Editor PWA – Build Plan

Dec 8, 2026 · @Nguyễn Minh Quân

## Overview

We build a free, offline-capable portrait editor as a Progressive Web App (PWA). It covers face, body, posture and hair edits close to Meitu, plus flexible import/export, with an English/Vietnamese UI. It installs on iPhone 12 and iPhone 14 Pro Max via Safari → Share → Add to Home Screen.

**Why a PWA, not a native app:** native iOS apps need a Mac with Xcode and a $99/year Apple Developer account. A PWA is built on Windows, hosted free on GitHub Pages, opens full-screen from the home screen and works offline after the first load.

**How it stays free:** every AI model runs on the phone (Google MediaPipe in the browser). No server, no API costs, and photos never leave the device.

**Honest scope:** on-device tools can match Meitu's warp-and-retouch features (slimming, enlarging, lengthening, recolouring, blush) quite closely. Meitu's generative features (new hairstyles, changing a pose, filling in hair) need cloud AI and are out of scope; see the last section.

## Tech stack and architecture

The app is a TypeScript single-page app, with a WebGL2 rendering core and MediaPipe models running in the browser.

| Layer | Choice | Why |
| --- | --- | --- |
| Build | Vite + TypeScript | Fast dev server, simple static output |
| UI | React (lightweight, mobile-first) | Familiar; easy sliders, panels, bottom toolbar |
| PWA | vite-plugin-pwa (manifest + service worker) | Home-screen install, offline cache of models |
| Rendering | WebGL2 (mesh warp, blend shaders) | Real-time warping on the iPhone GPU |
| Face AI | MediaPipe Face Landmarker (478 points incl. iris) | Jawline, cheeks, eyes, lips located precisely |
| Body AI | MediaPipe Pose Landmarker (33 keypoints) | Shoulders, waist, hips, knees, ankles |
| Hair / person mask | MediaPipe Selfie Multiclass Segmenter | Separate masks for hair, face skin, body skin, clothes, background |
| Export codecs | Canvas (JPEG/PNG) + WASM encoders via jSquash (WebP, AVIF) | Reliable quality control on Safari |
| i18n | JSON dictionaries `en.json` / `vi.json` + small `t()` helper | Instant language switch, no library lock-in |
| Hosting | GitHub Pages, deployed by GitHub Actions | Free HTTPS, which PWAs require |
| Debugging | eruda (in-app console overlay) | Safari Web Inspector needs a Mac; this works from Windows |

**Editing pipeline:**

1. Import → decode, fix EXIF orientation, downscale to a safe working size.
2. Detect once → run face, pose and segmentation models and cache the landmarks and masks.
3. Edit → every slider writes into one edit state (warp offsets, colour layers).
4. Render → WebGL draws the original image through a warp mesh, then colour layers (blush, hair colour) on top.
5. History → undo/redo stores edit states, not pixels (cheap on memory).
6. Export → re-render at the chosen resolution, then encode to the chosen format and quality.

Rendering non-destructively from the original means stacking many edits never degrades quality.

## Feature specs

Every automatic tool has an intensity slider (−100 to +100 or 0 to 100), a hold-to-compare button, and a manual brush as a fallback when detection misses.

### Face

| Tool | How it works | Meitu parity |
| --- | --- | --- |
| Face slim | Pulls jawline landmarks toward the face centre via mesh warp | High |
| Chin / jaw / cheekbone | Separate warps on chin tip, jaw angle, cheekbone points | High |
| Eye enlarge | Radial bulge warp centred on each iris; size taken from iris radius | High |
| Nose slim, lip size | Small local warps on nose-wing and lip landmarks | High |
| Blusher | Cheek region built from landmarks, feathered mask, colour blended (soft-light/multiply); 8 preset shades + custom colour | Medium-high |
| Multi-face | Tap to choose which face to edit | High |

### Body and posture

| Tool | How it works | Meitu parity |
| --- | --- | --- |
| Slim waist | Horizontal squeeze between hip and rib keypoints, limited to the person mask edges | Medium-high |
| Slim arms / legs / overall body | Squeeze along the limb axis between keypoints | Medium-high |
| Lengthen legs (taller) | Vertical stretch of the band from hips down, user-adjustable band | High (this is how Meitu does it) |
| Shoulders | Narrow or widen; level uneven shoulders | Medium |
| Neck lengthen, head size | Local stretch / scale around neck and head keypoints | Medium-high |
| Bust / hip shape | Bulge or squeeze warps at keypoints | Medium |
| Manual reshape (liquify) | Push, bloat, pinch, restore brushes | High |

Posture here means small corrections: straightening shoulders, lengthening the neck, slight head tilt. Changing a pose (moving an arm, turning the body) needs generative AI and is out of scope.

### Hair

| Tool | How it works | Meitu parity |
| --- | --- | --- |
| Hair colour | Recolour inside the hair mask, keeping original brightness and texture (LAB colour space); presets + custom | Medium-high |
| Gradient / ombré | Two-colour gradient along the hair from root to tips | Medium |
| Shine / brightness | Lift highlights inside the hair mask | Medium |
| Volume | Outward warp of the hair outline | Medium |
| Hairline / bangs | Warp-only adjustment of the hairline height | Low-medium |
| Mask refine brush | Add/erase hair mask where segmentation misses | n/a |

### Import and export

- **Import:** JPEG, PNG, HEIC/HEIF (iPhone photos), WebP, AVIF, from Photos or Files.
- **Export formats:** JPEG, PNG, WebP, AVIF.
- **Quality:** slider 10–100 for JPEG/WebP/AVIF, with an estimated file size shown before saving.
- **Size:** Original, 4K (3840 px), 2K (2048 px), 1080 px (social), or custom long side.
- **Metadata:** option to strip location and EXIF on export (on by default).
- **Saving:** iOS share sheet → Save Image (goes to Photos) or Save to Files.
- HEIC export is not possible in a browser; JPEG at 90 is the closest equivalent.

### Language

- English and Tiếng Việt, switchable any time in Settings; first launch follows the phone language.
- All UI strings live in `en.json` / `vi.json`; no hard-coded text in components.
- Font: Be Vietnam Pro (full Vietnamese diacritics), bundled for offline use.
- Choice saved on the device.

## Build phases

The build has 8 phases and roughly 12–16 chat sessions. Use one new chat per phase inside the Claude Project, and test on both iPhones before moving on.

| # | Phase | Deliverable | Est. sessions | Done when |
| --- | --- | --- | --- | --- |
| 0 | Setup | Vite + TS repo, PWA manifest + icons, GitHub Actions → Pages, i18n skeleton, eruda | 1 | App installs on both iPhones and opens full-screen in EN and VI |
| 1 | Core editor | Import (all formats, EXIF, downscale), pinch zoom/pan, undo/redo, before/after, export panel | 2 | Photo in, photo out in every format, sizes and quality levels |
| 2 | Warp engine | WebGL2 mesh warp + liquify brushes (push, bloat, pinch, restore) | 2 | Smooth 30+ fps brush on iPhone 12 |
| 3 | Face tools | Face Landmarker, face slim, chin, eye enlarge, nose, lips, blusher, multi-face | 2–3 | Natural results on 10 test portraits |
| 4 | Body and posture | Pose + segmentation, waist, limbs, legs, shoulders, neck, head size | 2–3 | Background lines bend minimally on test photos |
| 5 | Hair | Hair mask, recolour, ombré, shine, volume, mask brush | 2 | Colour change looks natural on dark and light hair |
| 6 | Polish and performance | Memory tuning, loading states, offline check, full VI review, onboarding tips | 1–2 | No crashes with 24 MP photos on iPhone 12 |
| 7 | Release | Testing checklist, README, version 1.0 tag | 1 | Every checklist item passes on both phones |

**Workflow per session:** open a new chat in the Project → say which phase → Claude reads this plan and the current code → builds and explains → you push to GitHub → test the live URL on both iPhones → report bugs in the same chat → mark the phase done here.

**Code location:** a GitHub repository (for example `beauty-editor`). Connect its local folder to Claude via the desktop app's Add folder so code can be written straight into it.

## iPhone constraints and testing

The iPhone 12 (A14, 4 GB RAM) is the limiting device; anything smooth there will be smooth on the 14 Pro Max (A16, 6 GB RAM).

**Constraints to design around:**

- Safari caps a single canvas at about 16.7 million pixels; larger photos (e.g. 48 MP ProRAW) must be downscaled for editing. Export can tile to reach full size later if needed.
- Total memory per tab is limited; keep one working image + one preview at a time and free WebGL textures explicitly.
- Models (\~25–35 MB total with WASM) download once, then are cached by the service worker for offline use.
- Home-screen PWAs have no access to the Photos library API; import uses the file picker, export uses the share sheet.
- No Web Inspector from Windows: use the eruda overlay (enabled with `?debug=1`).

**Testing checklist (run on both phones each phase):**

- [ ] Installs from Safari and launches full-screen, offline after first load
- [ ] Imports HEIC, JPEG, PNG, WebP; portrait and landscape orientation correct
- [ ] 12 MP and 48 MP photos open without crash
- [ ] Every slider updates live without visible lag
- [ ] Undo/redo and before/after work after 20+ edits
- [ ] Export in each format and size; file opens correctly in Photos
- [ ] Location metadata removed when the option is on
- [ ] Every screen fully translated in EN and VI, no clipped Vietnamese text
- [ ] Works in light and dark mode, and with iPhone notch/Dynamic Island safe areas

## Known limitations

These Meitu features need generative AI on a cloud GPU, so they are not in version 1.0:

- Changing hairstyle or hair length, AI hair fill for thin areas or a receding hairline
- Changing a pose (moving limbs, turning the body)
- AI background replacement or extension, AI outfit change

They could be added later through a paid image-generation API, at a cost per edit.

Other honest limits:

- Body warps also bend the background near the body (Meitu has the same issue); straight lines such as door frames show it most. The plan mitigates this with masks and tight warp regions, but it can't be fully removed.
- Detection quality drops with heavy occlusion, extreme angles, very small faces or busy backgrounds; manual brushes cover those cases.
- Meitu's beauty models are tuned on millions of photos; expect results that are natural and usable, but not identical to Meitu's.
