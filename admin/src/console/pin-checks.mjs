/**
 * Whether the machine that keeps a pinned file still has it (issue #1356, the WorkHomeCalm card's "No longer kept"). The pins
 * themselves say where a file is and nothing of its state, and only its machine knows, so a page that shows Home starts a
 * look at each pin and draws at once with what earlier looks learned; the live stream draws the answer when it is in.
 *
 * A LIVE TICK ASKS NO OTHER MACHINE: only a person's own load starts a look, each pin at most once in `PIN_CHECK_EVERY_MS`, one
 * after another and one round at a time, so eight pins on a machine that does not answer cost one waiting read, not eight.
 *
 * ONLY A MACHINE'S OWN WORD MAKES A PIN GONE: its manifest without the file, its retention passed, or a run without kept
 * files. No answer, an error, or a file that opens for an operator alone changes nothing that was known.
 */
export const PIN_CHECK_EVERY_MS = 10 * 60_000;
/** The kept-file page's states (`data.artifactEntry`) that say the file is gone, and those that say it is there. */
const GONE = new Set(["missing", "expired", "no-run"]);
const THERE = new Set(["kept", "operators"]);

/** `entryOf(query)` answers a kept file's entry for `{ id | resident, name, host }`, as the kept-file page reads it. */
export function makePinChecks({ entryOf, now = () => Date.now(), everyMs = PIN_CHECK_EVERY_MS }) {
  const known = new Map(); // pin id → { at, gone }
  let round = null;
  const look = async (pins) => {
    for (const pin of pins) {
      let entry = null;
      try { entry = await entryOf({ ...(pin.kind === "run" ? { id: pin.subject } : { resident: pin.subject }), name: pin.name, host: pin.host }); }
      catch { /* not known: what was known stays */ }
      const was = known.get(pin.id)?.gone === true;
      // Another machine's word about a file of the same name is not this pin's.
      const own = entry !== null && (entry?.host === undefined || entry?.host === null || entry.host === pin.host);
      known.set(pin.id, { at: now(), gone: own && GONE.has(entry?.state) ? true : own && THERE.has(entry?.state) ? false : was });
    }
  };
  return {
    /** The pins with `gone: true` on each known to be gone; with `ask`, a look at those not looked at lately is started and not waited for. */
    mark(read, { ask = false } = {}) {
      if (!Array.isArray(read?.pins)) return read;
      const ids = new Set(read.pins.map((p) => p.id));
      for (const id of known.keys()) if (!ids.has(id)) known.delete(id);
      const due = read.pins.filter((p) => !(now() - (known.get(p.id)?.at ?? -Infinity) < everyMs));
      if (ask && round === null && due.length > 0) round = look(due).finally(() => { round = null; });
      return { ...read, pins: read.pins.map((p) => (known.get(p.id)?.gone === true ? { ...p, gone: true } : p)) };
    },
    /** The look under way, for a test. */
    settled: () => round ?? Promise.resolve(),
  };
}
