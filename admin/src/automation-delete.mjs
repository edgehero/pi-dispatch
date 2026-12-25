/**
 * Delete an automation from its History tab (issue #1359, the WorkAutomationHistory card's `p-wah-delete`, the owner's
 * decision 4 of 15 Dec): no Undo, so its preview holds the lines it deletes, to copy back, and lists the tasks in line that the
 * delete cancels. This is the file half: which entry, the proof that it is the one the page drew, and the write. The cancels
 * are the console action's (`automation-delete`, `actions.mjs`), through the cancel path every queued job takes
 * (`planCancelQueued` at the preview, `cancelQueuedJob` at the Confirm), never a key written here.
 *
 * Built on the trigger edit's own helpers (`trigger-edit-core.mjs`): the row is found by the file's index (`triggerAt`), the
 * entry is held to the digest of the one the page drew (`triggerEntryDigest`, as the switch and Arm again hold theirs), and the
 * file to the bytes the preview read (`writeInputs`), so a page drawn over another entry, or a file changed since the preview,
 * is refused before anything is written or cancelled. REJECTED: `planTriggerDelete` alone, which every tool reaches and which
 * takes a row by its number with no proof of what a person read: a delete that cancels jobs is a person's, from the page that
 * showed them.
 */
import * as nodeFs from "node:fs";
import { automationNameProblem } from "@edgehero/pi-dispatch/automation-name";
import { confirmOf, triggerAt, triggerEntryDigest } from "./trigger-edit-core.mjs";
import { writeInputs } from "./read-model.mjs";
import { repairsLeftLines } from "./repairs-left.mjs";

/** What the preview says when the entry at the row is not the one the page drew. */
export const DELETE_STALE = "it changed since its page was drawn, or the file was reordered; reload its page and look again. Nothing was changed";

/** What a person calls the automation in a delete's words: its name and its row ("Fix frontend issues, row 2"), else its row. */
export function deleteNameOf(entry, index) {
  return automationNameProblem(entry?.name) === null ? `${entry.name.trim()}, row ${index + 1}` : `trigger row ${index + 1}`;
}

/**
 * The rows after it, which a delete renumbers: "Rows 3 to 13 become 2 to 12", "Row 3 becomes 2", or null for the last row.
 * Their addresses are their numbers, so a page or a link kept for one of them opens another automation after it.
 */
export function renumberedLine(index, count) {
  const first = index + 2;
  if (!Number.isSafeInteger(count) || first > count) return null;
  return first === count ? `Row ${first} becomes ${first - 1}, so its address changes` : `Rows ${first} to ${count} become ${first - 1} to ${count - 1}, so their addresses change`;
}

/**
 * Plan the delete of the entry at `index`, held to `pageDigest`, the digest of the entry the page drew: `{ plan }` or
 * `{ refusal, status }`. `plan.entry` is the entry as the file holds it (its lines are the preview's to draw, with what the
 * console never shows taken out), `plan.count` the file's entries before the delete, `plan.mutate` the write.
 */
export function planAutomationDelete({ index, pageDigest, paths, fs = nodeFs }) {
  if (!Number.isSafeInteger(index) || index < 0) return { refusal: "index must be a trigger's row in the file, from 0; nothing was changed", status: 400 };
  if (typeof pageDigest !== "string" || !/^[0-9a-f]{64}$/.test(pageDigest)) return { refusal: "a delete is sent from the automation's page, with the digest of the entry it drew; reload its page. Nothing was changed", status: 400 };
  if (typeof paths?.triggersPath !== "string" || paths.triggersPath === "") return { refusal: "this deployment does not name its triggers file (PI_TRIGGERS_FILE); nothing was changed", status: 409 };
  const expect = writeInputs({ paths: [paths.triggersPath], fs });
  const { refusal } = triggerAt(paths, index, "console", fs);
  if (refusal) return { refusal, status: 409 };
  let doc;
  try {
    doc = JSON.parse(String(expect[0].text));
  } catch {
    return { refusal: "the triggers file does not load; nothing was changed", status: 409 };
  }
  const entry = Array.isArray(doc?.triggers) ? doc.triggers[index] : undefined;
  // No entry there is a file rewritten between the two reads, which is the same answer.
  if (entry === undefined || triggerEntryDigest(entry) !== pageDigest) return { refusal: `${deleteNameOf(entry, index)}: ${DELETE_STALE}`, status: 409 };
  const name = deleteNameOf(entry, index);
  return {
    plan: {
      index,
      name,
      entry,
      count: doc.triggers.length,
      type: entry.on?.type ?? null,
      // Issue #1316: a rule that keeps a health target's issue, deleted: the automations that repaired it, by name.
      repairs: repairsLeftLines(doc, { ...doc, triggers: doc.triggers.filter((_, i) => i !== index) }),
      grant: entry.run?.mergeGrant !== undefined && entry.run?.mergeGrant !== null,
      mutate: (raw) => raw.filter((_, i) => i !== index),
      target: paths.triggersPath,
      expect,
      ...confirmOf(`Delete ${name}`, `Remove ${name}`),
    },
  };
}
