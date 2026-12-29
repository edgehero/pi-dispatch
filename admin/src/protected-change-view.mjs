/**
 * A proposed change to protected files, as the console reads and says it (issue #1571, `REQ-PROTECTED-CHANGE`): what an operator's page may
 * hold of its record, what became of the ones on a task, and pi-dispatch's own words for both. The lines and what they reach come from the
 * worker, which read the files (`INT-PROTECTED-CHANGE-STATE`); nothing here is worked out again, and no word of it is pi's.
 *
 * WHO READS IT. Operators alone: a viewer and an agent token read that a change waits and for how long, off the parked row, whose action
 * names it. So `changeShown` is asked where an operator's words are read, and nowhere else.
 */
import { changeOf } from "@edgehero/pi-dispatch/approval-state";
import { TAKE_BACK_TRY_MS, makeProtectedChangeStore } from "@edgehero/pi-dispatch/protected-change-store";
import { PROTECTED_CHANGE_GATE } from "@edgehero/pi-dispatch/protected-paths";

export { PROTECTED_CHANGE_GATE };
/** How many rows of a change a page draws before it folds the rest. */
export const APPROVED_LINES_SHOWN = 12;

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const listed = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** Whether parked row `p`, a run's record or a request is one of these, for every role: its action says so. */
export const isProtectedChange = (p) => (p?.approval?.action ?? p?.action) === PROTECTED_CHANGE_GATE;

/** The words after which the merge identity is known not to push it: the page then holds the patch to copy and where to read about the permission. */
export const CHANGE_BY_HAND = Object.freeze(["identity", "no-app", "no-workflows"]);

/** What an operator's page holds of a waiting change, or null. The patch itself goes along only where a person has to apply it by hand. */
export function changeShown(request) {
  const change = changeOf(request);
  if (change === null || !Array.isArray(change.files)) return null;
  const { patch, ...rest } = change;
  return CHANGE_BY_HAND.includes(change.last?.word) && typeof patch === "string" ? { ...rest, patch } : rest;
}

/** "1 file, 9 lines added" and "nothing removed": what the change does, counted by the worker. */
export function changeCounts({ files = [], added = 0, removed = 0 }) {
  const many = plural(files.length, "file");
  if (added > 0) return { says: `${many}, ${plural(added, "line")} added`, also: removed > 0 ? `${plural(removed, "line")} removed` : "nothing removed" };
  return { says: `${many}, ${plural(removed, "line")} removed`, also: "nothing added" };
}

const runs = (side) => side?.mode === "100755";
/** What a file's own mode says, which no line shows: one that can be run as a program, or that its lines make or unmake one. Null for a plain file. */
export function modeSays({ before = null, after = null }) {
  if (after === null) return null;
  if (before !== null && runs(before) !== runs(after)) return runs(after) ? "can now be run as a program" : "can no longer be run as a program";
  return runs(after) ? "can be run as a program" : null;
}
/** "Lines 4 to 9": where on the branch the rows under it stand, or in the file they make where it is new. */
export const linesSay = ({ from, to }) => (!Number.isSafeInteger(from) ? "" : !Number.isSafeInteger(to) || to <= from ? `Line ${from}` : `Lines ${from} to ${to}`);
/** Whether pi's own token could push none of these files: GitHub's rule for a workflow file, and for no other protected one. */
const GITHUB_WORKFLOW = ".github/workflows/";
export function pushSays({ forge, paths }) {
  const shut = paths.filter((path) => forge === "github" && path.startsWith(GITHUB_WORKFLOW)).length;
  if (shut === paths.length) return `pi's own token cannot push ${shut === 1 ? "this file" : "these files"}, before or after`;
  const open = "pi is told not to push it itself";
  if (shut === 0) return paths.length === 1 ? open : "pi is told not to push them itself";
  return `pi's own token cannot push ${shut === 1 ? "the workflow file" : "the workflow files"}, and pi is told not to push the ${paths.length - shut === 1 ? "other one" : "others"} itself`;
}

const RIGHTS = Object.freeze({ "*": "everything its token can reach", "?": "what this console cannot read; look at its permissions line" });
const NAMED = Object.freeze({
  permission: (i) => `It may now ${i.level === "write" ? "write to" : "read"} ${Object.hasOwn(RIGHTS, i.name) ? RIGHTS[i.name] : i.name.replaceAll("-", " ")}`,
  "permission-default": () => "It sets no limit on its token, so the repository's own default holds",
  secret: (i) => (i.name === "GITHUB_TOKEN" ? "It uses the workflow's own token" : `It reads the secret ${i.name}`),
  "secret-more": (i) => (i.name === "GITHUB_TOKEN" ? "It uses the workflow's own token in one more place" : `It reads the secret ${i.name} in one more place`),
  "secrets-all": () => "It reads every secret",
  "secret-unknown": () => "It reads a secret whose name is made while it runs",
  action: (i) => `It runs ${i.name}, which is not pinned to a commit`,
  "action-pinned": (i) => `It runs ${i.name}`,
  "action-local": (i) => `It runs ${i.name}, an action of this repository`,
  trigger: (i) => `It now starts on ${i.name}${i.outside === true ? ", which somebody outside can cause" : ""}`,
  runner: (i) => `It runs on ${i.name}`,
  environment: (i) => `It uses the environment ${i.name}`,
  command: (i) => `It runs ${plural(i.count, "new command")}`,
  "review-rule": (i) => `It changes who has to review ${i.name}`,
  "reads-this": (_, project) => `Every later job${project === null ? "" : ` of ${project}`} reads this file`,
  removed: () => "It removes the file",
  "other-letters": () => "It has letters that can look like others",
});
/** What leads: the words a person must not miss. */
const FIRST = Object.freeze(["permission", "permission-default", "secret", "secret-more", "secrets-all", "secret-unknown", "review-rule", "reads-this", "removed"]);
const NOT_CHECKED = "Not checked. Read the lines yourself";
export const NOTHING_NEW = "No new secret, no new permission";

/** What one file's lines can reach that the file did not: `{ path, says: [<what leads>], also: [<the rest>] }`. A word this console does not know is said as not checked. */
export function reachSays({ path, reach }, { project = null } = {}) {
  const items = Array.isArray(reach?.items) ? reach.items : [];
  const unknown = reach?.checked !== true || items.some((i) => i?.w !== "image" && !Object.hasOwn(NAMED, i?.w ?? ""));
  const say = (i) => NAMED[i.w](i, project);
  const known = items.filter((i) => Object.hasOwn(NAMED, i?.w ?? ""));
  const says = known.filter((i) => FIRST.includes(i.w)).map(say);
  const also = known.filter((i) => !FIRST.includes(i.w)).map(say);
  for (const [pinned, tail] of [[false, ", not pinned to a digest"], [true, ""]]) {
    const names = items.filter((i) => i?.w === "image" && (i.pinned === true) === pinned).map((i) => i.name);
    if (names.length > 0) also.unshift(`It starts ${names.length === 1 ? "one image" : `${names.length} images`} from outside, ${listed(names)}${tail}`);
  }
  if (Number.isSafeInteger(reach?.more) && reach.more > 0) also.push(`And ${reach.more} more: read the lines`);
  if (unknown) says.push(NOT_CHECKED);
  else if (says.length === 0) says.push(NOTHING_NEW);
  return { path, says, also };
}

/** Why a person is asked again, or a take back was not done, after the word the worker left (`CHANGE_LAST`, `leave`). */
export const CHANGE_LAST_WORDS = Object.freeze({
  moved: Object.freeze(["The branch moved first", "Nothing was applied. These are the lines as they would be now."]),
  identity: Object.freeze(["The merge identity can't push it", "Nothing was applied. It has no Workflows permission, is not on this repository, or a rule of the branch stops it. Put that right and approve again, or copy the patch and push it yourself."]),
  "no-app": Object.freeze(["No merge App can push it", "Nothing can be applied yet: this deployment has no merge App, or it is not installed on this repository with Contents: Read and write. Put that right and then approve, or copy the patch and push it yourself."]),
  "no-workflows": Object.freeze(["The merge App has no Workflows permission", "GitHub wants it for a workflow file, so nothing can be applied yet. Set Workflows: Read and write on the merge App, accept it on its installation and then approve. Or copy the patch and push it yourself."]),
  closed: Object.freeze(["The pull request is closed", "Nothing was applied."]),
  unreached: Object.freeze(["The forge did not take it", "pi-dispatch tried for a quarter of an hour and then read the branch: nothing was applied. Approve it again."]),
  unread: Object.freeze(["Nobody can say yet whether it was applied", "The forge stopped answering while it was put on the branch. pi-dispatch looks again every minute. Approve it again and it looks first, so it is never on the branch twice."]),
  policy: Object.freeze(["Its automation changed after the approval", "Nothing was applied. Put the automation back as it was to approve this, or decline it."]),
});
export const TAKE_BACK_WORDS = Object.freeze({
  moved: "The branch moved while it was taken back. Try again.", unreached: "It was not taken back: the forge did not take it, and pi-dispatch stopped trying. Try again.", identity: "The merge identity can't push to it. It needs the Workflows permission.", closed: "The pull request is closed, so nothing was taken back.",
  dropped: "Somebody pushed over that commit, so it is not on the branch any more. Look at the pull request for what the file holds now.",
  "changed-since": "Somebody changed the same file since, so nothing was taken back. Change it as any other file.", merged: "It has merged, so a change back is a change like any other.",
});

/** The changes on one forge item, the newest first, for its task's page and its run's: ids, names and times, no line. `{ changes }` or `{ unreachable: true }`; never throws. */
export async function readChangesOn(redis, { kind, repo, number }) {
  if (typeof kind !== "string" || typeof repo !== "string" || !Number.isSafeInteger(number)) return { changes: [] };
  try {
    const found = await makeProtectedChangeStore({ redis }).on({ kind, repo, number });
    return { changes: found.map(({ files, ...c }) => ({ kind, repo, ...c, paths: files.map((f) => f.path) })).reverse() };
  } catch {
    return { unreachable: true };
  }
}

/** Whether a take back is so long under way that whoever did it has stopped, as far as anybody can see. */
export const backStuck = (c, now) => c.state === "undoing" && now - (c.undo?.at ?? 0) >= TAKE_BACK_TRY_MS;
/** Whether pi waits for the checks of a change that stands. */
export const changeWaits = (c) => c.state === "applied" && c.went === undefined && c.last === undefined;
/** Where an applied change stands, in one sentence after its commit. */
export const appliedSays = (c) => (c.went === undefined ? "pi goes on in a new run once its checks are over." : "pi went on after its checks.");
