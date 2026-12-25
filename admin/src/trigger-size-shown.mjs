/**
 * An automation's own job size as a page shows it (issue #1610), a leaf of its own: the read model and What applies both ask, and
 * the first loads the second.
 */
import { triggerSizeOf } from "@edgehero/pi-dispatch/trigger-size";

/** A trigger's own job size, `{ memory?, cpus? }` in the file's one spelling, or `{}` for none and for one the loader refuses. */
export function triggerSizeShown(run) {
  try {
    return triggerSizeOf(run) ?? {};
  } catch {
    return {};
  }
}

/**
 * The flows of a project's size suggestion that a page names (issue #1610), doctor's rule: one whose trigger sets a size always, any
 * other only where it suggests something or its raise is held.
 */
export const flowSizesShown = (sizing) => (Array.isArray(sizing?.flows) ? sizing.flows : []).filter((f) => f.sized || f.memory.suggested || f.memory.held || f.cpu.suggested);
