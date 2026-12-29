/**
 * The merge gate as the console reads it (issue #834, `INT-MERGE-GATE-STATE`): one run's decision for its run page, and
 * a trigger's decisions with their counts for its trigger page. Reason words, counts and times only, as the worker
 * writes them; nothing here writes. Every role reads the same: a decision holds no text a viewer may not see.
 */
import * as nodeFs from "node:fs";
import { MERGE_GATE_JOURNAL_MAX, makeMergeGateStore, readMergeGateDecision, readMergeGateJournal } from "@edgehero/pi-dispatch/merge-gate-store";
import { SHADOW_BAR, shadowBar } from "@edgehero/pi-dispatch/shadow-bar";
import { CI_FILES, CI_NAMES_ANYWHERE, CI_PREFIXES, GRANT_MODE_CLASSES, grantRecordDigest } from "@edgehero/pi-dispatch/merge-grant";
import { mergeShadowKeptBy, parseProjects } from "@edgehero/pi-dispatch/projects";
import { entriesAsWritten, parseTriggersDocument, triggersFileVersionProblem } from "@edgehero/pi-dispatch/triggers";

/** How many of a trigger's decisions its page lists, newest first. */
export const MERGE_GATE_ROWS = 20;

/** The journal a trigger's decisions are under: a cron trigger by its id, an event rule by its row. */
export function mergeGateKeyOf(trigger) {
  if (trigger?.type === "cron" && typeof trigger.id === "string") return `cron:${trigger.id}`;
  return Number.isSafeInteger(trigger?.index) ? `rule:${trigger.index}` : null;
}

/** Whether a project the grant serves keeps Back to shadow from agents, by the projects file; false where there is none, null for one nobody can read. */
function keepsShadow(entry, projectsFile, fs) {
  if (typeof projectsFile !== "string") return false;
  try { return mergeShadowKeptBy(entry, parseProjects(fs.readFileSync(projectsFile, "utf8"), projectsFile)) !== null; } catch (error) { return error?.code === "ENOENT" ? false : null; }
}

/**
 * The digest the gate keeps the record of the grant at `index` under, from the file's own text, or null where it has none or the worker's loader refuses the file. The
 * worker digests the entry as LOADED, with what the file leaves out filled in, so the entry as written would name another record.
 */
export function loadedGrantDigest(text, triggersPath, index) {
  try {
    const entry = entriesAsWritten(parseTriggersDocument(text, triggersPath).triggers)[index];
    return entry?.run?.mergeGrant === undefined ? null : grantRecordDigest(entry);
  } catch { return null; }
}

/**
 * What the triggers file says of the grant at `index` that its page needs beside the trigger itself: the digest its records are kept under,
 * for the server alone (it covers the entry's prompt), this deployment's own floor, and whether a project keeps Back to shadow for a person. Null where the file cannot be read or a newer release wrote it.
 */
export function readMergeGrantFile({ triggersPath, projectsFile, index, fs = nodeFs }) {
  try {
    const text = fs.readFileSync(triggersPath, "utf8");
    const doc = JSON.parse(text);
    if (triggersFileVersionProblem(doc)?.newer === true) return null;
    const entry = doc?.triggers?.[index];
    return {
      digest: loadedGrantDigest(text, triggersPath, index),
      floor: Array.isArray(doc?.mergeFloor) ? doc.mergeFloor.filter((p) => typeof p === "string") : [],
      kept: keepsShadow(entry, projectsFile, fs),
    };
  } catch { return null; }
}

export function makeMergeGateService({ redis }) {
  const store = makeMergeGateStore({ redis });
  return {
    // Issue #1228: the stop every worker reads. `unreadable` where Valkey did not answer, which a page says, never "running".
    async stopOf() {
      try { return { row: await store.stopOf() }; } catch { return { unreadable: "error" }; }
    },
    async setStop(by, at) {
      try { await store.setStop({ by, at }); return { ok: true }; } catch { return { unreadable: "error" }; }
    },
    async clearStop() {
      try { return { ok: await store.clearStop() }; } catch { return { unreadable: "error" }; }
    },
    async decision(runId) {
      try { return await readMergeGateDecision(redis, runId); } catch { return { unread: true }; }
    },
    /** Where a class of a grant stands (issue #1315), by the grant's own digest: `{ compared, same, met }`, or `{ unread: true }`, which is never the bar met. */
    async barOf(digest, cls) {
      try { return shadowBar(await store.comparedOf(digest, cls)); } catch { return { unread: true }; }
    },
    /**
     * Each class's record for the Merging tab (issue #1315): `{ before, classes: { low, normal } }`, a class `{ compared, same, met, wrong, counted, marks }`: where
     * it stands, the runs among its newest ten whose merge by the gate did not hold, every run its record holds, and whether each of its newest ten agreed, the
     * newest first. `{ unread: true }` where Valkey did not answer.
     */
    async recordsOf(digest) {
      try {
        const [before, ...rows] = await Promise.all([store.fromBefore(digest), ...GRANT_MODE_CLASSES.map((cls) => store.comparedOf(digest, cls))]);
        return { before, classes: Object.fromEntries(GRANT_MODE_CLASSES.map((cls, i) => [cls, {
          ...shadowBar(rows[i]),
          wrong: rows[i].slice(0, SHADOW_BAR.compared).filter((row) => row.merged === true && row.same === false).map((row) => row.run),
          counted: rows[i].map((row) => row.run),
          marks: rows[i].slice(0, SHADOW_BAR.compared).map((row) => row.same === true),
        }])) };
      } catch { return { unread: true }; }
    },
    /** Why the second agent asked for a person, for the decisions it left to one: `{ [run id]: text }`. An operator's to read; a review nobody can read any more has none. */
    async notesOf(decisions) {
      const asked = decisions.filter((d) => d?.facts?.review === "person" && typeof d.facts.said === "string");
      const said = await Promise.all(asked.map(async (d) => { try { return await store.reviewOf(d.facts.said); } catch { return null; } }));
      return Object.fromEntries(asked.flatMap((d, i) => (said[i]?.head === d.head && typeof said[i]?.note === "string" ? [[d.runId, said[i].note]] : [])));
    },
    /** A grant that merged before there was a bar, put back in shadow: it is one like any other from now on. The gate does the same at its next look. */
    async endBefore(digest) {
      try { await store.endBefore(digest); } catch { /* the gate's next look ends it */ }
    },
    async journal(key) {
      try {
        const { decisions, counts } = await readMergeGateJournal(redis, key, { limit: MERGE_GATE_JOURNAL_MAX });
        return { decisions: decisions.slice(0, MERGE_GATE_ROWS), counts, total: decisions.length };
      } catch {
        return { unread: true };
      }
    },
  };
}

/** What each reason word says on a page: the condition that left the pull request for a person. */
export const MERGE_GATE_REASON_WORDS = Object.freeze({
  "grant-changed": "The trigger changed, or no longer grants this run",
  "author-not-writer": "The issue's author has no write access",
  "job-not-clean": "The run did not finish clean: without its flow, or with a failed extension",
  "run-waits": "The run did not finish: it asked something and waits for an answer or an approval",
  "task-options": "Its task was started with an option of its own, so its pull request is a person's to merge",
  "no-pull-request": "No open pull request has the run's branch",
  "not-job-pull-request": "The pull request is not this run's: another author or another base",
  "head-moved": "The branch moved on after the run: another push is never judged as this run's work",
  draft: "The pull request is a draft",
  "no-change": "The pull request changes no file",
  "take-back": "A person asked to take an approved change back, and it is still on the branch",
  floor: "A change is on the floor: what later jobs load, CI or review rules, or a manifest",
  rename: "A change renames a file",
  copy: "A change copies a file",
  symlink: "A change touches a symlink",
  submodule: "A change touches a submodule",
  binary: "A change is a binary file, whose lines cannot be counted",
  "file-off-paths": "A change is outside the grant's paths",
  "class-person": "It changes a file that is always a person's to merge",
  "too-many-files": "More files changed than the grant allows",
  "too-many-lines": "More lines changed than the grant allows",
  "review-rejected": "The second agent's review rejected the change",
  "review-person": "The second agent found nothing wrong and asks for a person to look",
  "review-missing": "No verdict came back from the second agent's review",
  "test-open": "A test for a person is still open",
  "change-open": "A proposed change to a protected file is not settled yet",
  "approval-open": "An approval is still open on its task",
  "question-open": "A question is still open on its task",
  "todo-open": "A To do is still open on its task",
  "end-open": "Its task still asks how it should end",
  "run-open": "Another run of its task was still at work, or its last push not looked at yet, when the grant's wait ended",
  "merge-identity-missing": "No merge identity is set up for this deployment, so it cannot merge",
  "branch-not-ready": "The default branch does not require what merging stands on: an approving review, stale approvals dismissed, and its checks",
  "checks-pending": "The checks were still running when the grant's wait ended",
  "checks-failed": "A check failed on the head commit",
  "checks-none": "No check ran on the head commit",
  "main-fails": "The default branch still failed its test when the wait ended",
  "parts-not-ready": "The change also needs work in another repository, and that was not ready when the wait ended",
  "set-partly-merged": "Another part of this change merged and a later one did not, so the rest is a person's",
  "stop-switch": "Merging is stopped: Stop all merging on the console, or this worker's own PI_MERGE_GATE=off",
  "merge-refused": "The forge refused the merge: the branch's protection said no",
  unknown: "Something could not be read, so nothing is assumed",
});

/** What each condition's recorded word says, by condition. */
export const MERGE_GATE_FACT_WORDS = Object.freeze({
  grant: { held: "Held by the trigger now", changed: "Changed since the run" },
  author: { file: "A schedule: its task is the file's", writer: "Written by someone with write access", "not-writer": "Written by someone without write access", unknown: "The gate could not check it" },
  clean: { clean: "Completed, with its flow", waits: "No: it asked something and waits for an answer or an approval", "not-clean": "Not clean", unknown: "The runner did not say" },
  options: { own: "No: a person gave the task one of its own", unknown: "Not known: the item's record did not answer" },
  test: { open: "No: one is still open", unknown: "Not known: not every test of this task is on record for this commit. Test the change yourself, then merge it" },
  open: { "take-back": "No: a person asked to take an approved change back, and it is still on the branch", "change-open": "No: a proposed change to a protected file is not settled", "approval-open": "No: an approval is open", "question-open": "No: a question is open", "todo-open": "No: a To do is open", "end-open": "No: it still asks how it should end", "run-open": "No: another run is at work or in line on it", unknown: "Not known: its task could not be read" },
  pullRequest: { job: "Opened by this worker, on the default branch", none: "None open", "not-job": "Not this run's", moved: "Moved on since the run", unknown: "The gate could not check it" },
  checks: { passed: "Passed", "passed-once": "Passed once; with no ruleset naming the required checks, the gate looks again", pending: "Still running", failed: "Failed", none: "None ran", unreadable: "Not readable with this App's permissions, or more than one page of them" },
  main: { fails: "It fails its test, on files this change touches too: the merge waits", turn: "It works again; the merges that waited go in their old order" },
  stop: { clear: "Off", set: "On: the gate is stopped", unknown: "Not known: Valkey did not answer, so nothing merges" },
  pin: { push: "The run's own push, read when its record was written", "first-look": "The gate's first look: the run's push could not be read, so merge mode merges nothing" },
  identity: { held: "Set up, and installed on this repository", missing: "Not set up, or not installed on this repository" },
  approval: { dismissed: "Its approval was taken back", standing: "Its approval may still be standing: look on the pull request, and dismiss it by hand", none: "No approval was given" },
  bar: { "not-met": "Not yet: fewer than 9 of the last 10 that count agreed, so it stays in shadow" },
  merge: { merged: "Merged at the judged commit", attempted: "Asked of the forge; the gate reads its answer", "merge-refused": "Refused by the forge", "head-moved": "The head moved before the merge", "stop-switch": "The switch was set before the merge", "no-pull-request": "The pull request closed before the merge", draft: "The pull request became a draft", unknown: "The forge's answer could not be read" },
  review: { approve: "Approved", reject: "Rejected", person: "Nothing wrong, and a person should look", "skipped-low": "Not asked: a low change needs none", missing: "No verdict came back", requested: "Asked; the gate waits for its verdict", waiting: "Asked once a head with no checks stays the same for a second look", none: "None in this grant" },
  branch: { "last-push": "Wants the last push approved by somebody else, and the merge identity pushed the change a person approved here: approve and merge it on the forge", ready: "Requires a review, dismisses stale approvals, and requires checks", "no-review": "Requires no approving review", "stale-kept": "Keeps approvals after a push", "no-checks": "Requires no checks", "jobs-can-merge": "The jobs' account may merge or push there", "creator-votes": "Counts the creator's own vote, so the jobs could approve their own work", unknown: "Not readable from its protection rules", "code-owners": "Requires a code owner's review, which the merge identity cannot give" },
});

/** What keeps a change's other parts from merging with it (issue #1319), by the set's own word. */
export const MERGE_SET_WORDS = Object.freeze({
  parts: "Not yet: another part is not ready",
  turn: "Ready: another part merges first",
  partly: "No: one part merged and a later one did not",
  unknown: "Not known: the item's links could not be read",
  "too-many": "No: it has more than 8 parts",
  "too-many-repositories": "No: it has parts in more than 5 repositories",
  outside: "No: a part is in a repository its project does not hold",
  cycle: "No: its parts wait for each other",
  "parent-closed": "No: the item it belongs to is closed, so a person says what still merges",
  "part-closed": "No: a part was closed without a merge, so a person says whether the rest goes without it",
  ready: "Every part is ready, and a person merges them in this order",
  merging: "Yes: they merge one after the other",
});
/** How one part stands, by its word (work-sets.mjs `PART_WORDS`). */
export const MERGE_PART_WORDS = Object.freeze({
  merged: "merged", ready: "ready", person: "ready for a person to merge", unknown: "not known", "not-made": "not made yet", "no-pull-request": "no pull request yet",
  draft: "still a draft", conflict: "conflicts with its base", checks: "its checks have not passed", "not-approved": "not approved yet", "gate-waits": "its merge gate waits", closed: "closed without merging",
});
/** A set's row: its word, and which parts it means. */
function setWord(set) {
  const said = MERGE_SET_WORDS[set.word] ?? "Unknown";
  const names = Array.isArray(set.waits) ? set.waits.map((p) => `${p.ref ?? "a part"} is ${MERGE_PART_WORDS[p.word] ?? "not known"}`) : Array.isArray(set.order) ? set.order : typeof set.next === "string" ? [`${set.next} is next`] : typeof set.of === "string" ? [`it stopped at ${set.of}`] : [];
  return names.length === 0 ? said : `${said}: ${names.join(", ")}`;
}

/** The condition rows of a decision, in the gate's order: `[label, word, ok]`, ok true, false or null for not reached. */
export function mergeGateRows(decision) {
  const f = decision?.facts ?? {};
  const word = (field, value) => MERGE_GATE_FACT_WORDS[field]?.[value] ?? (value === undefined ? "Not reached" : "Unknown");
  const files = f.files;
  const filesWord = files === undefined ? "Not reached" : files.state === "read" ? `${files.files} files, ${files.lines} lines, all inside its paths${files.approved > 0 ? `, or as a person approved (${files.approved})` : ""}`
    : files.state === "person" ? (files.person === "deployment" ? "One is on this deployment's own floor" : "One is in the grant's class for a person")
    : files.state === "off-paths" ? `${files.off} of ${files.files} files outside its paths`
    : files.state === "floor" ? `On the floor: ${files.floor}` : files.state === "unknown" ? "The gate could not check it" : MERGE_GATE_REASON_WORDS[files.state] ?? "Unknown";
  return [
    ["The trigger grants it", word("grant", f.grant), f.grant === undefined ? null : f.grant === "held"],
    ["Who started it", word("author", f.author), f.author === undefined ? null : f.author === "file" || f.author === "writer"],
    ["The run finished clean", word("clean", f.clean), f.clean === undefined ? null : f.clean === "clean"],
    // Issue #1358: said only where a person gave the task an option of its own, or where that could not be read.
    ...(f.options === undefined ? [] : [["Its task runs as its automation says", word("options", f.options), false]]),
    ["The pull request is the run's", word("pullRequest", f.pullRequest), f.pullRequest === undefined ? null : f.pullRequest === "job"],
    ["Every file is inside its paths", filesWord, files === undefined ? null : files.state === "read"],
    ["The checks passed", word("checks", f.checks), f.checks === undefined ? null : f.checks === "passed"],
    // Issue #1310: after the checks, as the gate asks it.
    ["A second agent reviewed it", word("review", f.review), f.review === undefined || f.review === "waiting" ? null : f.review === "approve" || f.review === "none" || f.review === "skipped-low"],
    // Issue #1315: said only where the file asks for merging and the record of this class does not allow it yet.
    ...(f.bar === undefined ? [] : [["Its class has earned merging", word("bar", f.bar), false]]),
    // Issue #1573: said only where one is open, or where that could not be read.
    ...(f.test === undefined ? [] : [["The tests for a person are done", word("test", f.test), false]]),
    // Issue #1571: the same, for what else of its task is open.
    ...(f.open === undefined ? [] : [["Nothing else of its task is open", word("open", f.open), false]]),
    // Issues #1581 and #1319: said only where the gate met one of them.
    ...(f.main === undefined ? [] : [["The default branch works", word("main", f.main), false]]),
    ...(f.set === undefined ? [] : [["Its other parts are ready", setWord(f.set), f.set.word === "ready" || f.set.word === "merging" ? true : ["parts", "turn"].includes(f.set.word) && decision?.outcome === "waiting" ? null : false]]),
    ["The switch is off", word("stop", f.stop), f.stop === undefined ? null : f.stop === "clear"],
    // Issue #1228: where the head was pinned. A first-look pin is no failure in shadow mode, and never merged in merge mode.
    ...(f.pin === undefined ? [] : [["Its head is pinned at", word("pin", f.pin), f.pin === "push" ? true : decision?.mode === "merge" ? false : null]]),
    // Merge mode only (issue #834): the identity that merges, and what the forge answered (issue #1231).
    ...(f.identity === undefined ? [] : [["The merge identity", word("identity", f.identity), f.identity === "held"]]),
    ...(f.merge === undefined ? [] : [["The forge merged it", word("merge", f.merge), f.merge === "merged"]]),
    ...(f.approval === undefined ? [] : [["The merge identity's approval", word("approval", f.approval), f.approval !== "standing"]]),
  ];
}

/** The floor as the trigger page lists it. */
export const MERGE_FLOOR_LINES = Object.freeze([
  "What every later job loads: .pi/ and .agents/ anywhere, and AGENTS.md and CLAUDE.md at the root",
  `CI and review rules: ${CI_PREFIXES.join(", ")}, ${CI_FILES.join(", ")}, and ${CI_NAMES_ANYWHERE.join(", ")} at any depth`,
  "Renames, copies, symlinks, submodules and binary files",
]);
