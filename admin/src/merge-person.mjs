/**
 * One folder more that a merge grant leaves to a person (epic #1327, `REQ-LEARNED-PATTERN`): what What it learned proposes, for one
 * automation, previewed and confirmed. Add only: taking one off lets the gate merge more, so that is a change of the reviewed file by hand.
 * A person's alone at the console, through the triggers file's one funnel, against the bytes the preview read.
 *
 * IT STARTS THE GRANT'S RECORD AGAIN, as any change to a grant but its mode does (`grantRecordDigest`): in merge mode it merges nothing by
 * itself until it met the bar anew. The preview says so before anything is written.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { GRANT_LIMITS, grantMerges } from "@edgehero/pi-dispatch/merge-grant";
import { folderOk, folderPattern, learnedAnswer } from "@edgehero/pi-dispatch/learned";
import { writeTriggers } from "@edgehero/pi-dispatch/triggers-file";
import { dryRunFs } from "./console/actions.mjs";
import { writeInputs } from "./read-model.mjs";
import { rowName, triggerEntryDigest, triggerRowName } from "./trigger-edit-core.mjs";

export const MERGE_PERSON_ACTION = "merge-grant-person";
const sha = (text) => createHash("sha256").update(text).digest("hex");

export function createMergePersonActions({ paths, fs = nodeFs, now = Date.now }) {
  const refuse = (refusal, status = 400) => ({ refusal, status });

  /** The judged change, from one read of the file. Never writes. */
  function judge(params, who) {
    if (who?.surface !== "console" || who?.role !== "operator") return refuse("only a person signed in as an operator says what a merge grant leaves to a person; nothing was changed", 403);
    const { index, folder } = params ?? {};
    if (!Number.isSafeInteger(index) || index < 0) return refuse("index must be a trigger's position in the triggers file");
    if (!/^[0-9a-f]{64}$/.test(params?.pageDigest ?? "")) return refuse("this change carries no digest of the automation its page drew; reload the page and try again");
    if (!folderOk(folder)) return refuse("folder must be a folder of the repository, written from its root, such as db/migrations, that is not a person's already; nothing was changed");
    const expect = writeInputs({ paths: [paths.triggersPath], fs });
    const beforeText = expect[0]?.text;
    let doc;
    try { doc = JSON.parse(String(beforeText)); }
    catch { return refuse("the triggers file could not be read, so this could not be previewed; nothing was changed", 503); }
    const entry = Array.isArray(doc?.triggers) ? doc.triggers[index] : undefined;
    if (entry === undefined) return refuse(`there is no ${rowName("trigger", index, "console")}; nothing was changed`, 404);
    const row = triggerRowName(entry, index, "console");
    if (triggerEntryDigest(entry) !== params.pageDigest) return refuse(`${row} changed since its page was drawn, or the file was reordered; reload the page and look again. Nothing was changed`, 409);
    const answer = learnedAnswer(folder, entry, Array.isArray(doc.mergeFloor) ? doc.mergeFloor : []);
    if (answer === "no-grant") return refuse(`${row} holds no merge grant, so a person merges its work already; nothing was changed`, 404);
    if (answer === "person") return { unchanged: `A change under ${folder} is a person's already for ${row}; nothing was changed` };
    if (answer === "full") return refuse(`${row}'s merge grant leaves ${GRANT_LIMITS.classPaths} paths to a person, the most it may; nothing was changed`);
    const mutate = (raw) => raw.map((tr, i) => {
      if (i !== index) return tr;
      const { mergeGrant } = tr.run;
      return { ...tr, run: { ...tr.run, mergeGrant: { ...mergeGrant, classes: { ...mergeGrant.classes, person: [...(mergeGrant.classes?.person ?? []), folderPattern(folder)] } } } };
    });
    return { index, folder, row, merges: grantMerges(entry.run.mergeGrant), doc, beforeText, expect, mutate };
  }

  return {
    async preview(params, who) {
      const judged = judge(params, who);
      if (judged.refusal || judged.unchanged) return judged;
      const { index, folder, row, beforeText, expect } = judged;
      const dry = dryRunFs(fs);
      let result;
      try { result = writeTriggers({ triggersPath: paths.triggersPath, mutate: judged.mutate, expect, fs: dry, now }); }
      catch (error) { return refuse(`the change could not be checked (${typeof error?.code === "string" ? error.code : "error"}); nothing was changed`, 500); }
      if (result?.unreadable) return refuse("the triggers file could not be read, so this could not be previewed; nothing was changed", 503);
      if (result?.invalid) return refuse(`rejected: ${result.invalid}`, result.newer ? 409 : 400);
      const afterText = dry.files.get(paths.triggersPath);
      return {
        target: paths.triggersPath,
        payload: { index, folder, pageDigest: params.pageDigest },
        expect, beforeText, afterText,
        plan: { index, row, folder },
        summary: [
          `Leave every change under ${folder} to a person, for ${row} alone`,
          "The merge gate then merges no pull request that touches it, and buys no review of one, from its next look, on each machine whose worker reads this triggers file",
          judged.merges
            ? "Its merge grant's record starts again, as with every change to a grant: it merges nothing by itself until a person agreed with 9 of the last 10 that count"
            : "It stays in shadow. Its merge grant's record starts again, as with every change to a grant",
          "Its jobs may still change these files: it is the merge that waits for a person",
          "Only a change of the file by hand takes it off",
          `Audited as ${MERGE_PERSON_ACTION}`,
        ],
        beforeDigest: sha(beforeText),
        afterDigest: sha(afterText),
      };
    },
    async apply(entry, who) {
      const judged = judge(entry?.payload, who);
      if (judged.refusal) return { invalid: judged.refusal };
      if (judged.unchanged) return { invalid: judged.unchanged };
      if (!Array.isArray(entry?.expect) || entry.expect.length === 0) return { invalid: "this confirm carries no read of the triggers file; preview it again" };
      return writeTriggers({ triggersPath: paths.triggersPath, mutate: judged.mutate, expect: entry.expect, fs, now });
    },
  };
}
