/**
 * Which merge grant a tool read (issue #1315): the sha256 of what every reader of the triggers sees of one, whose it is and what it says. An agent sends
 * it back with the row, so a file reordered or edited since then is refused rather than putting another grant in shadow. A page's own digest covers the
 * whole entry, its prompt and secret references too, and is an operator's alone (`triggerEntryDigest`).
 */
import { createHash } from "node:crypto";

export function grantDigestOf(entry) {
  const { on = null, name = null, run = {} } = entry ?? {};
  return createHash("sha256").update(JSON.stringify([on, name, run?.kind ?? null, run?.repository ?? null, run?.flow ?? null, run?.mergeGrant ?? null])).digest("hex");
}
