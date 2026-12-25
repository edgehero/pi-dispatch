/**
 * Work that would hold the event loop, done in slices (issue #1328). The console answers every page, every live tick and every
 * proxied request on one loop, so a read of thousands of run files done in one go stops all of them for as long as it takes.
 *
 * The work is a generator that yields wherever it may stop. `whole` runs it at once, for a command or a caller that must have the
 * answer now, and `inSlices` gives the loop back whenever a slice has lasted `SLICE_MS`, so both are one piece of code and answer the same.
 */
export const SLICE_MS = 12;

/** The generator's answer, in one go. */
export function whole(steps) {
  for (;;) {
    const at = steps.next();
    if (at.done) return at.value;
  }
}

const waiting = [];
function next() {
  waiting.shift()();
  if (waiting.length > 0) setImmediate(next);
}
/** A turn on the loop: one piece of long work goes on at a time, and whatever else came in is answered before the next. All of them resumed at once would be one long stretch again. */
export const turn = () => new Promise((resolve) => { if (waiting.push(resolve) === 1) setImmediate(next); });

/** The generator's answer, with the event loop given back after every `sliceMs` of work. */
export async function inSlices(steps, { sliceMs = SLICE_MS, clock = () => performance.now(), pause = turn } = {}) {
  let since = clock();
  for (;;) {
    const at = steps.next();
    if (at.done) return at.value;
    if (clock() - since < sliceMs) continue;
    await pause();
    since = clock();
  }
}
