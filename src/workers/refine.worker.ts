// Mask refinement off the main thread (guided filter, Blur-Fusion, ownership).
import { refine, type RefineInput, type RefineOutput } from '../vision/refine';

export type RefineResponse = { ok: true; out: RefineOutput } | { ok: false; error: string };

self.onmessage = (e: MessageEvent<RefineInput>) => {
  try {
    const out = refine(e.data);
    const transfer = [out.coefPerson, out.coefHair, out.rawPerson, out.rawHair, out.fgPerson, out.bgPerson, out.fgHair, out.bgHair, out.own, out.ownHair, out.hairT, out.hairModel, ...out.hairVol.fields]
      .filter((a): a is NonNullable<typeof a> => !!a)
      .map((a) => a.buffer);
    (self as unknown as Worker).postMessage({ ok: true, out } satisfies RefineResponse, transfer);
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) } satisfies RefineResponse);
  }
};
