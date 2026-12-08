// Gain-map JPEG writer: primary (SDR) JPEG + gain-map JPEG, linked with MPF, described
// by ISO 21496-1 APP2 and Adobe hdrgm XMP (the "Ultra HDR" layout).
import { concat, utf8 } from './bytes';
import { app, buildMpf, findApp, insertAfterApps, ISO_NS, MPF_ID, MPF_TIFF_OFFSET, segments, XMP_NS } from './jpeg';
import { buildGainMapXmp, buildPrimaryXmp, encodeIsoMetadata, ISO_VERSION_ONLY, type GainMapMetadata } from './metadata';

export interface GainMapWriteOptions {
  iso: boolean; // ISO 21496-1 APP2 (read by iOS 18+, Android 15+, Chrome)
  xmp: boolean; // Adobe hdrgm XMP (older Android, Adobe apps)
}

export const DEFAULT_WRITE: GainMapWriteOptions = { iso: true, xmp: true };

export function assembleGainMapJpeg(
  primary: Uint8Array,
  gainMap: Uint8Array,
  meta: GainMapMetadata,
  opts: GainMapWriteOptions = DEFAULT_WRITE,
): Uint8Array {
  // Gain-map image: metadata segments after its JFIF/APP0.
  const gmExtra: Uint8Array[] = [];
  if (opts.xmp) gmExtra.push(app(0xe1, XMP_NS, utf8(buildGainMapXmp(meta))));
  if (opts.iso) gmExtra.push(app(0xe2, ISO_NS, encodeIsoMetadata(meta)));
  const gm = insertAfterApps(gainMap, gmExtra);

  // Primary: XMP directory + ISO version + MPF (placeholder first, to measure offsets).
  const lead: Uint8Array[] = [];
  if (opts.xmp) lead.push(app(0xe1, XMP_NS, utf8(buildPrimaryXmp(gm.length))));
  if (opts.iso) lead.push(app(0xe2, ISO_NS, ISO_VERSION_ONLY));
  const placeholder = buildMpf(0, 0, 0);
  const draft = insertAfterApps(primary, [...lead, placeholder]);

  const mpf = findApp(draft, segments(draft), 0xe2, MPF_ID); // the only MPF: insertAfterApps drops old ones
  if (!mpf) throw new Error('MPF segment not found after insert');
  const tiffAt = mpf.start + MPF_TIFF_OFFSET;
  const real = buildMpf(draft.length, gm.length, draft.length - tiffAt);
  draft.set(real, mpf.start);
  return concat([draft, gm]);
}
