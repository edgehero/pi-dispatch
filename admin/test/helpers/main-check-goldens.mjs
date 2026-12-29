/** Whether main works after a merge, on the three pages that say it (issue #1581, the WorkAfterMergeCalm card): the console's own load and draw over what the worker's own steps keep. */
import nodeFs from "node:fs";
import { heldOf, makeStates, shaOf } from "./main-check-states.mjs";
import { mainAsk } from "../../../worker/src/main-check-fix.mjs";
import { mainHeldKey, mainStateKey } from "@edgehero/pi-dispatch/main-check-store";
import { makeMainCheckService } from "../../src/main-check-view.mjs";
import { chainTask } from "./chain-goldens.mjs";
import { PAGES_NOW, drawProjectPage, projectDeps } from "./project-page-goldens.mjs";
import { active, tasksSnapshot } from "./task-goldens.mjs";
import { drawHomeWith } from "./home-health-goldens.mjs";
import { NOW, drawAutomation, drawNew } from "./automation-page-goldens.mjs";

const MIN = 60_000;
/** The service over kept states, by the automation's id: one that is absent was never looked at, `null` is a Valkey that does not answer. */
export function mainCheckOver(states, held = {}) {
  const strings = new Map(), hashes = new Map();
  for (const [id, state] of Object.entries(states ?? {})) if (state !== undefined) strings.set(mainStateKey(id), JSON.stringify(state));
  for (const [id, rows] of Object.entries(held)) hashes.set(mainHeldKey(id), rows);
  const down = states === null;
  const answer = (of) => async (key) => { if (down) throw new Error("ECONNREFUSED"); return of(key); };
  return makeMainCheckService({ redis: { get: answer((key) => strings.get(key) ?? null), hgetall: answer((key) => hashes.get(key) ?? {}) } });
}
const rowOf = (repository, id, index, main = {}) => ({ index, type: "after_merge", id, name: `After a merge on ${repository.split("/")[1]}`, forge: "github", repository, paths: ["src/**"], flow: "smoke", main: { proof: "skill", hold: true, fix: "pi:fix", status: false, ...main } });
export const API_ROW = rowOf("acme/api", "api-works", 9);
const DOCS_ROW = rowOf("acme/web", "web-works", 10);
const TRIGGERS = [{ index: 1, type: "label", name: "Fix what is asked", forge: "github", any: ["pi:fix"], flow: "fix" }];

const at = makeStates({ now: PAGES_NOW, repo: "acme/api", id: "api-works" });
const HELD = heldOf(PAGES_NOW, [[23, 9], [31, 5]]);
/** The page about a project's main with what `states` keeps, or another page of that project. */
export async function drawMain(states, { role = "operator", held = {}, readOnly = false, rows = [API_ROW], running = [], parked = [], projects, live = false, page = "project-main", query = "", over = (d) => d } = {}) {
  const deps = over({ ...(await projectDeps({ triggers: [...TRIGGERS, ...rows], ...(projects && { projects }), tasks: { running, waiting: [], parked } })), mainCheck: mainCheckOver(states, held) });
  return (await drawProjectPage(page, { query: `id=api${query}`, role, readOnly, deps, live })).html;
}
const FAILS = { "api-works": at.failsWith(at.fixAt({ jobId: "gh-fix-77" })) };
/** Three rounds that did not mend it, each with what its test then said; and what the worker asks then, in its own words. */
const ROUNDS = [[1, 100, 32, ["Exporting an account answers 500", "The filter by date"]], [2, 104, 18, ["Exporting an account answers 500"]], [3, 107, 5, ["Exporting an account answers 500"]]]
  .map(([n, number, ago, failed]) => ({ n, at: PAGES_NOW - ago * MIN, number, sha: shaOf(number), runId: `main-api-works-${n + 1}`, failed, count: failed.length }));
const ASKS = at.failsWith(at.fixAt({ round: 3, asked: "rounds", rounds: ROUNDS, at: PAGES_NOW - 4 * MIN }));
const MAIN_Q = "ab".repeat(32);
export const mainQuestion = (state = ASKS, why = "rounds", over = {}) => {
  const { text, choices } = mainAsk(state, why);
  return { text: { text, request: { choices } }, choices, row: { kind: "github", project: "api", answered: false, chainCount: 0, pendingScan: { jobId: null }, reason: "awaiting-input", jobId: "gh-main-ask", target: "acme/api#77", parkedAt: PAGES_NOW - 4 * MIN, ageMs: 4 * MIN, question: { id: MAIN_Q, main: "api-works", state: "open", mode: "fresh", cue: "decision", cueWords: "Needs a decision", options: "choice", choiceKeys: choices.map((c) => c.key), generation: 1, askCount: 1 }, request: { priority: "normal", blocks: 0, choices: choices.length, details: 0, links: 0 }, ...over } };
};
const asksOver = ({ text, choices }) => (deps) => ({ ...deps, fleet: { ...deps.fleet, questionChoices: async (ids) => ({ choices: ids.includes(MAIN_Q) ? { [MAIN_Q]: choices } : {}, words: {} }), requestTexts: async () => ({ texts: { [MAIN_Q]: text } }), parkedAnswerCheck: async () => ({ ok: true }) } });
/** The deployment's triggers file with that automation in it, as an operator's forms read it. */
export const FILE_ENTRY = { on: { type: "after_merge", id: "api-works", paths: ["src/**"] }, name: "After a merge on api", run: { kind: "github", repository: "acme/api", flow: "smoke", main: { proof: "skill", hold: true, fix: "pi:fix" }, maxCostUsd: "2.00", locks: ["staging"] } };
export const withFile = (entry = FILE_ENTRY) => (deps) => ({ ...deps, paths: { ...deps.paths, triggersPath: "/op/main-triggers.json" }, fs: { ...nodeFs, readFileSync: (path, ...rest) => (path === "/op/main-triggers.json" ? JSON.stringify({ triggers: [entry] }) : nodeFs.readFileSync(path, ...rest)) } });
/** The page while main waits for a person's answer. */
export const drawMainAsk = ({ state = ASKS, why = "rounds", row = {}, ...opts } = {}) => { const q = mainQuestion(state, why, row); return drawMain({ "api-works": state }, { held: { "api-works": HELD }, parked: [q.row], over: asksOver(q), ...opts }); };
const FIXING = [active("gh-fix-77", "acme/api#77", "api", PAGES_NOW - 6 * MIN)];
const failing = (over = {}) => () => drawMain(FAILS, { held: { "api-works": HELD }, running: FIXING, ...over });
/** The task whose merge main was tested with. Its pull request is acme/web#821. */
const webAt = makeStates({ now: PAGES_NOW, repo: "acme/web", id: "web-works" });
const task = (state) => () => chainTask({ lane: "done", endedAt: PAGES_NOW - 20 * MIN, pr: { state: "merged", closedAt: PAGES_NOW - 60 * MIN } }, { triggers: { triggers: [...TRIGGERS, DOCS_ROW] }, beside: { mainCheck: mainCheckOver({ "web-works": state }) } });
const home = (role) => () => drawHomeWith({ role, deps: { mainCheck: mainCheckOver(FAILS) }, snapshot: async () => ({ ...(await tasksSnapshot({ running: [], waiting: [], parked: [] })), projects: { projects: [{ id: "api", members: ["github:acme/api"] }] }, triggers: { triggers: [...TRIGGERS, API_ROW] } }) });

/** The automation's own page: its row is the fifth of the story's file. */
const ownAt = makeStates({ now: NOW, repo: "acme/web", id: "web-works" });
export const drawMainAutomation = (page, { main = "skill", state = ownAt.works(), held = {}, ...opts } = {}) => drawAutomation({ page, index: 4, file: { main }, beside: { mainCheck: mainCheckOver(state === null ? null : { "web-works": state }, held) }, ...opts });
/** The card itself in each of its states, on that page (#1708: a project's Overview has one line of it). */
const card = (state, opts = {}) => () => drawMainAutomation("trigger", { state, ...opts });
const OWN_HELD = { "web-works": heldOf(NOW, [[23, 9], [31, 5]]) };
const ownFails = (over = {}) => card(ownAt.failsWith(ownAt.fixAt({ jobId: "gh-fix-77" })), { held: OWN_HELD, ...over });

export const MAIN_DRAW = Object.freeze({
  "automation-main.operator": () => drawMainAutomation("trigger"),
  "automation-main.viewer": () => drawMainAutomation("trigger", { role: "viewer", state: ownAt.failsWith(ownAt.fixAt()) }),
  "automation-main-checks.operator": () => drawMainAutomation("trigger", { main: "checks", state: ownAt.reading() }),
  "automation-main-history.operator": () => drawMainAutomation("trigger-history"),
  "automation-main-edit.operator": () => drawMainAutomation("trigger-edit"),
  "automation-main-edit.viewer": () => drawMainAutomation("trigger-edit", { role: "viewer" }),
  "automation-main-edit-checks.operator": () => drawMainAutomation("trigger-edit", { main: "checks" }),
  "automation-new-main.operator": () => drawNew({ query: "starts=merge" }),
  "automation-main-merging.operator": () => drawMainAutomation("trigger-merging"),
  "automation-main-testing.operator": card(ownAt.testing()),
  "automation-main-testing.viewer": card(ownAt.testing(), { role: "viewer" }),
  "automation-main-fails.operator": ownFails(),
  "automation-main-fails.viewer": ownFails({ role: "viewer" }),
  "automation-main-fails-agent.viewer": ownFails({ role: "agent" }),
  "automation-main-fails-read-only.operator": ownFails({ readOnly: true }),
  "automation-main-asks.operator": card(ownAt.failsWith(ownAt.fixAt({ round: 3, asked: "rounds" })), { held: OWN_HELD }),
  "automation-main-let-go.operator": card({ ...ownAt.failsWith(ownAt.fixAt({ round: 3, asked: "rounds", left: "let-go" })), letGo: true }),
  "automation-main-take-out.operator": card(ownAt.failsWith(ownAt.fixAt({ round: 3, takeOut: { number: 519, pullRequest: 90 } }))),
  "automation-main-untested.operator": card(ownAt.untested()),
  "automation-main-quiet.operator": card(ownAt.quiet()),
  "automation-main-unread.operator": card(null),
  // The page about it (issue #1719), and the lines on the Overview and Home that open it.
  "main-works.operator": () => drawMain({ "api-works": at.testing() }),
  "main-works.viewer": () => drawMain({ "api-works": at.testing() }, { role: "viewer" }),
  "main-fails.operator": failing(),
  "main-fails.viewer": failing({ role: "viewer" }),
  "main-fails-agent.viewer": failing({ role: "agent", live: true }),
  "main-fails-read-only.operator": failing({ readOnly: true }),
  "main-asks.operator": () => drawMainAsk({ over: (deps) => withFile()(asksOver(mainQuestion())(deps)) }),
  "main-fix-off.operator": () => drawMain({ "api-works": at.works() }, { rows: [{ ...API_ROW, main: { proof: "skill", hold: false, fix: null, status: true } }], over: withFile({ ...FILE_ENTRY, run: { ...FILE_ENTRY.run, main: { proof: "skill", hold: false, status: true } } }) }),
  "main-asks.viewer": () => drawMainAsk({ role: "viewer" }),
  "main-asks-read-only.operator": () => drawMainAsk({ readOnly: true }),
  "main-asks-unlisted.operator": () => drawMain({ "api-works": ASKS }, { held: { "api-works": HELD } }),
  "main-none.operator": () => drawMain({}, { rows: [] }),
  "main-overview.operator": () => drawMain({ "api-works": ASKS }, { held: { "api-works": HELD }, page: "project-home" }),
  "main-overview.viewer": () => drawMain({ "api-works": at.works() }, { role: "viewer", page: "project-home" }),
  "main-let-go.operator": () => drawMain({ "api-works": { ...at.failsWith(at.fixAt({ round: 3, asked: "rounds", left: "let-go" })), letGo: true } }),
  "main-untested.operator": () => drawMain({ "api-works": at.untested() }),
  "main-quiet.operator": () => drawMain({ "api-works": at.quiet() }),
  "main-take-out.operator": () => drawMain({ "api-works": at.failsWith(at.fixAt({ round: 3, takeOut: { number: 519, pullRequest: 90 } })) }),
  "main-unread.operator": () => drawMain(null),
  "main-two.operator": () => drawMain({ "api-works": at.works(), "web-works": webAt.failsWith(null) }, { rows: [API_ROW, DOCS_ROW], projects: [{ id: "api", members: ["github:acme/api", "github:acme/web"] }] }),
  "main-home.operator": home("operator"),
  "main-home.viewer": home("viewer"),
  "task-main.operator": task(webAt.testing(821)),
  "task-main-fails.operator": task(webAt.failsWith(webAt.fixAt({ jobId: "gh-fix-77" }), 821)),
});
export const MAIN_PANEL_STATES = Object.freeze(Object.keys(MAIN_DRAW));
