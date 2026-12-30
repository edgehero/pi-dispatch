/**
 * A release from before 5.10.0 does not know `valkey-machines.json` (issue #1762, `INT-VALKEY-MACHINES`), so after a restart of Valkey nobody puts
 * the machines with a password of their own back, and they are shut out. Both ways back to an earlier release ask here: a machine of a fleet
 * upgrade, and the Undo of a single one.
 */
import { compareVersions } from "@edgehero/pi-dispatch/updates";

const SINCE = "5.10.0";
const listed = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** What stands in the way of `host` going back to `to`: `{ refusal }`, `{ line }` for the preview where this console cannot look, or null. `rows` is the live machines, null where they were not read. */
export function ownPasswordsBefore({ joinLines = null, host, to, rows }) {
  if (compareVersions(to, SINCE) >= 0) return null;
  const needs = joinLines?.needs({ host, rows }) ?? null;
  if (needs?.unread) return { refusal: `Which machines have a password of their own for the queue could not be read, and ${to} would shut them out at Valkey's next restart. Nothing was changed. Try again.` };
  if (needs !== null) {
    const one = needs.names.length === 1;
    return needs.names.length === 0 ? null : { refusal: `${host} has the queue, and ${listed(needs.names)} ${one ? "has a password of its" : "have passwords of their"} own there. ${to} does not know ${one ? "it" : "them"}, and shuts ${one ? "it" : "them"} out at Valkey's next restart. Write the shared password in ${one ? "its" : "each"} .env first and start ${one ? "its worker" : "their workers"} again. One that uses the shared password already: take its own off on its Settings. Nothing was changed.` };
  }
  const others = (rows ?? []).filter((r) => r.name !== host && typeof r.valkeyUser === "string" && r.valkeyUser !== "").map((r) => r.name), one = others.length === 1;
  return others.length === 0 ? null : { line: `${listed(others)} ${one ? "has a password of its" : "have passwords of their"} own for the queue. If ${host} is the machine with the queue, give ${one ? "it" : "them"} the shared one first: ${to} shuts ${one ? "it" : "them"} out at Valkey's next restart.` };
}
