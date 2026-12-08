# Progress Log – Beauty Editor PWA

Repo: https://github.com/nmq231293/MQ-beauty-editor-app
Plan: `Beauty Editor PWA – Build Plan.md` (same folder)
Test devices: iPhone 12 (baseline), iPhone 14 Pro Max

## Phase status

| # | Phase | Status | Model / effort | Notes |
| --- | --- | --- | --- | --- |
| 0 | Setup | Testing on iPhone | Sonnet 5.5 / medium | Deployed to Pages; 9/10 checklist items pass on both iPhones; update-prompt check pending |
| 1 | Core editor | Not started | Sonnet 5.5 / medium | |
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

## Changelog

Newest first. One line per change, with the phase.

| Date | Phase | Change |
| --- | --- | --- |
| 2026-12-08 | 0 | First Pages deploy (7b01df4); iPhone test results recorded |
| 2026-12-08 | 0 | Vite + TS + React skeleton, base /MQ-beauty-editor-app/, PWA manifest/icons/SW, EN/VI i18n with switcher, Be Vietnam Pro bundled, eruda on ?debug=1, Pages deploy workflow |
| 2026-12-08 | - | Design review: plan updated (Phase 2b, edge cases, other design decisions) |
| 2026-12-08 | - | Plan written; repo created |

## Open issues

- `npm audit` reports 4 moderate issues in glob/minimatch via workbox-build (build-time only, not shipped to the phone). Do not run `npm audit fix --force`: it downgrades vite-plugin-pwa. Recheck when vite-plugin-pwa updates.
- Persistent storage: Safari may not grant it in a browser tab; check the App status row in the installed app.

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
| Persistent storage value | Checked (value not recorded) |
| Update prompt after a new deploy | Pending |
