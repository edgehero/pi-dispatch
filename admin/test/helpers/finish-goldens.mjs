import { FOUND_MAKING_MS, finishDigest, finishOf, finishText } from "@edgehero/pi-dispatch/finish-line";
import { TASKS_NOW } from "./task-goldens.mjs";
import { TEXTS, drawTask, gh, taskFleet } from "./task-page-goldens.mjs";

// When a task is done (issue #1568, the WorkQuestionsCalm card's Done means): the card's own three lines on the card's own task, as a
// review left them; on a task pi works on before any review; a task nobody wrote them for; what a viewer and a read-only console
// read; the longest list with an issue in every state; and one that could not be read.

const MIN = 60_000;
const ago = (ms) => TASKS_NOW - ms;
export const FINISH_ITEM = gh("api", 131);
const WORKING = gh("web", 520);
const HEAD = "4f1c".padEnd(40, "0");
const found = (key, line, state, over = {}) => ({ key, line, runId: "gh-review-2", at: ago(12 * MIN), state, ...over });

/** The card's list: pi's own from the issue, two lines true at the last review and one finding beside them. */
export const FINISH = Object.freeze({
  lines: ["A key gets 60 exports a minute", "At the limit it says when to try again", "It starts on 1 Feb, after the mail to customers"],
  by: "pi", at: ago(26 * 60 * MIN), runId: "gh-131-1", judged: { runId: "gh-review-2", head: HEAD, verdict: "reject", at: ago(12 * MIN), open: [3] },
  found: [found("expired-keys", "Exports of an expired key count too.", "made", { ref: gh("api", 179) })],
});
const LONG = {
  ...FINISH, by: "issue",
  lines: Array.from({ length: 20 }, (_, i) => (i === 0 ? `The export of ${"W".repeat(200)} ends` : i === 1 ? `${"Every account that a customer added since the last release keeps its own limit. ".repeat(3).trim()}` : `Line ${i + 1} of a long list is true`)),
  judged: { ...FINISH.judged, open: [2, 5, 20] },
  found: [
    ...FINISH.found, found("slow-list", `The list of keys is slow for ${"W".repeat(180)}.`, "made", { ref: gh("api", 180) }), found("login", "The export asks for a login twice.", "made", { ref: gh("api", 166), joined: true }), found("days", "The day in a file name is a day early.", "made", { ref: gh("api", 171), joined: true, unsaid: true }), found("old-copy", "The help page still names the old limit.", "making", { at: ago(MIN) }),
    found("stopped", "The import has no limit at all.", "making", { at: ago(FOUND_MAKING_MS + MIN) }), found("refused", "Two tests share one key.", "refused", { status: 403 }), found("unknown", "The mail to customers has no plain text part.", "unknown", { status: 502 }),
  ],
};

/** What the fleet's reader answers for a list, through the worker's own reading of what it keeps. */
export const finishGot = (finish) => { const kept = finish === null ? null : finishOf(finishText(finish)); return { finish: kept, digest: finishDigest(kept) }; };
const draw = (item, got, opts = {}) => drawTask(item, { fleet: (s) => taskFleet(s, { texts: TEXTS, over: { finishLine: { read: async () => got } } }), ...opts });
/** The list as pi wrote it, on a task it works on, before any review; and the same after one that found every line true. */
const { judged, ...UNJUDGED } = { ...FINISH, found: [] };

export const FINISH_DRAW = Object.freeze({
  "task-finish.operator": () => draw(FINISH_ITEM, finishGot(FINISH)),
  "task-finish.viewer": () => draw(FINISH_ITEM, finishGot(FINISH), { role: "viewer" }),
  "task-finish-read-only.operator": () => draw(FINISH_ITEM, finishGot(FINISH), { readOnly: true }),
  "task-finish-working.operator": () => draw(WORKING, finishGot(UNJUDGED)),
  "task-finish-all.operator": () => draw(WORKING, finishGot({ ...FINISH, by: "person", judged: { ...judged, verdict: "approve", open: [] } })),
  "task-finish-none.operator": () => draw(WORKING, finishGot(null)),
  "task-finish-long.operator": () => draw(WORKING, finishGot(LONG)),
  "task-finish-unread.operator": () => draw(WORKING, { unread: true }),
});
export const FINISH_PANEL_STATES = Object.freeze(Object.keys(FINISH_DRAW));
