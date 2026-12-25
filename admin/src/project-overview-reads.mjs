/**
 * What a project's Overview hands `readProjectView` in place of its own readers (issue #1363). The run history is one folder whatever the
 * project, so it is walked once for every Overview open, in slices that leave the console answering, and kept `OVERVIEW_SCAN_KEEP_MS`; and
 * no size suggestion is worked out, which the project's Settings alone draw.
 */
import { scanRunRecordsInSlices } from "./read-model.mjs";

export const OVERVIEW_SCAN_KEEP_MS = 15_000;

export function makeOverviewReads({ now = Date.now, scanFn = scanRunRecordsInSlices } = {}) {
  let held = null;
  return {
    sizing: async () => null,
    scan: (opts) => {
      const at = now();
      if (held !== null && at >= held.at && at < held.at + OVERVIEW_SCAN_KEEP_MS) return held.promise;
      const entry = { at, promise: Promise.resolve().then(() => scanFn(opts)) };
      held = entry;
      const drop = () => { if (held === entry) held = null; };
      // One that failed is not kept: the next load asks again.
      entry.promise.then((got) => { if (!Array.isArray(got)) drop(); }, drop);
      return entry.promise;
    },
  };
}
