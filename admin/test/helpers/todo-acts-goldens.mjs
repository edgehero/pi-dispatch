import assert from "node:assert/strict";
import { publicQuestion, questionTodoOf } from "@edgehero/pi-dispatch/question-record";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { questionViewOf } from "../../src/read-model.mjs";
import { TASKS_NOW, drawTasks, tasksFleet, tasksSnapshot, waitRow } from "./task-goldens.mjs";
import { ANSWER_JOB, PLAN, TITLES, drawTask, gh, recordOf, run, taskFleet } from "./task-page-goldens.mjs";
import { drawNeeds, needsFleet } from "./needs-goldens.mjs";

// A To do (issue #1470, the WorkNeedsYou card's `p-wny-todo`) in every size and state a page draws it in: docs#93 with everything pi
// may write, on its task, the board, Needs you and Home; each choice picked, a step ticked, a reminder asked for; ordered, reminded
// and back on its day; reported, and a report whose run did not start; its automation gone; on the last day its saved
// conversation allows; one with nothing but its words, one for one person, and one with the longest words there can be. Each row
// and each read is what the worker's own record gives (`publicQuestion`, `questionTodoOf`), so no state here is one no record has.

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ago = (ms) => TASKS_NOW - ms;
export const DOCS93 = gh("docs", 93);
export const TODO_ID = "93".repeat(32);
/** Thursday 8 October is the goldens' day: needed by Tuesday, ordered for Saturday. */
export const ARRIVES = Date.parse("2026-10-10T00:00:00Z");

/** docs#93's record as the store hands it out; `over` is what a person or a later release did to it. */
export const todoRecord = (over = {}) => ({
  version: 3, id: TODO_ID, state: "open", mode: "fresh", kind: "github", repo: "acme/docs", target: { type: "issue", number: 93 }, flow: "answer", key: "ups-battery", cue: "action", options: "todo", generation: 1, askCount: 1,
  askedRunId: "gh-5b3e", askedAt: ago(67 * MIN), openedAt: ago(67 * MIN), expiresAt: ago(67 * MIN) + 30 * DAY, runs: ["gh-5b3e"],
  text: "The UPS battery is worn out: it holds mini1 for 4 minutes, not 20. Can someone buy two new ones and swap them?",
  todo: {
    steps: ["Buy 2 batteries, 12 V 7 Ah, F2 terminals", "Swap them with the UPS on: the 6 steps are under How to swap them", "Press its test button, and note how many minutes it says"],
    neededBy: { date: "2026-10-13", why: "until then mini1 has 4 minutes on battery" },
    outsideCost: { amount: "38", currency: "EUR", basis: "estimate", note: "for both, from batteries.example" },
    report: { reference: "order number", date: "the day they went in", note: true },
    effects: { done: "pi writes the new battery's date and your minutes on mini1's page, and opens a pull request", cannot: "pi looks for a service that swaps them on site" },
  },
  ticks: [], ...over,
});
const REQUEST = Object.freeze({
  summary: "The UPS has said RB, replace battery, since 09:40 today. Its self-test held mini1 for 4 minutes; new, it held 20. The batteries are from March 2022.",
  details: [
    { title: "How to swap them", body: "1. Leave the UPS on and plugged in.\n2. Open the front panel: one screw at the bottom.\n3. Pull the battery tray out by its tab.\n4. Unplug the red and black leads, red first on, black first off.\n5. Swap both batteries, same way round, and plug the leads back.\n6. Slide the tray in and close the panel. The UPS beeps once." },
    { title: "What pi read", body: "What sam pasted on docs#93 at 14:05, from the UPS itself: ups.status OL RB, battery.runtime 240 s, battery.mfr.date 2022/03/14. The UPS manual says that RB means: replace the battery." },
  ],
  links: [{ label: "Battery, 12 V 7 Ah, F2, 2 pieces", url: "https://batteries.example/12v7ah-f2" }, { label: "The UPS manual, battery page", url: "https://ups-maker.example/manual#battery" }],
});
/** Its parked row as the reader folds it, and its words as an operator's load reads them. */
export const todoRow = (record, over = {}) => ({ kind: record.kind, target: `${record.repo}#${record.target.number}`, project: record.repo.split("/")[1], jobId: record.askedRunId, parkedAt: record.askedAt, waitingSince: record.openedAt, ageMs: TASKS_NOW - record.askedAt, answered: false, answering: false, chainCount: null, reason: "awaiting-input", question: questionViewOf(publicQuestion(record)), request: { priority: "normal", blocks: 0, choices: 0, details: 2, links: 2 }, ...over });
export const todoTexts = (record, request = REQUEST) => ({ [record.id]: { text: record.text, ...(request === null ? {} : { request }), todo: questionTodoOf(record) } });

export const TICKED = Object.freeze([{ step: 1, at: ago(14 * MIN), by: "ops" }]);
export const ORDERED = Object.freeze({ kind: "ordered", until: ARRIVES, at: ago(9 * MIN), by: "ops", note: "order BX-2207" });
/** The day of an order that was due the day before this page is read. */
const CAME = Object.freeze({ ...ORDERED, until: Date.parse("2026-10-08T00:00:00Z"), at: ago(3 * DAY) });
const REMIND = Object.freeze({ kind: "remind", until: Date.parse("2026-10-12T00:00:00Z"), at: ago(20 * MIN), by: "sam" });
const held = (hold) => ({ hold, expiresAt: hold.until + 30 * DAY });
/** The same order, whose parcel is late: sam gave it another day, and ops stays the one who placed it. */
const MOVED = Object.freeze({ ...ORDERED, until: Date.parse("2026-10-14T00:00:00Z"), at: ago(3 * HOUR), moved: { at: ago(20 * MIN), by: "sam" } });
export const RETURNED = Object.freeze({ at: ago(5 * MIN), reason: "dollar-cap", report: { outcome: "done", reference: "BX-2207", date: "2026-10-08" }, text: "21 minutes on the test.\nThe old ones went to the shop.", by: "ops", reportedAt: ago(12 * MIN) });
/** The order that was moved, done: sam reported it, and a worker took the report, so nothing asks any more and its run waits in line. */
export const TAKEN_TODO = Object.freeze({ state: "claimed", answer: { decisionId: "d", actor: { kind: "operator", id: "h" }, at: ago(2 * MIN), by: "sam", text: "21 minutes on the test.", continuation: "gh-5b3e-next", claimedAt: ago(MIN), report: { outcome: "done", reference: "BX-2207" } } });
/** One with nothing but its words, and one for one named person, which its day makes High. */
export const BARE = todoRecord({ id: "34".repeat(32), repo: "acme/web", target: { type: "issue", number: 534 }, flow: "fix", askedRunId: "gh-2d7f", askedAt: ago(18 * MIN), openedAt: ago(18 * MIN), runs: ["gh-2d7f"], text: "The card the checkout tests pay with has expired. Can someone put a new one in the test shop?", todo: undefined });
export const FOR_SAM = todoRecord({ id: "68".repeat(32), repo: "acme/billing", target: { type: "issue", number: 268 }, flow: "fix", askedRunId: "gh-8b20", askedAt: ago(45 * MIN), openedAt: ago(45 * MIN), runs: ["gh-8b20"], text: "The new bank wants its form signed before it opens the test account. Can sam sign it?", todo: { neededBy: { date: "2026-10-09", why: "the bank closes the request after that" }, for: "sam" } });
export const TODO_TITLES = Object.freeze({ ...TITLES, [DOCS93]: "Find out why the UPS beeps", [gh("web", 534)]: "Pay with the test card again", [gh("billing", 268)]: "Test payouts to the new bank", [gh("docs", 88)]: "Move the changelog", [gh("web", 552)]: "Test the live shop every night", [gh("web", 556)]: "Show when a parcel arrives" });
/**
 * Issue #1743, the WorkTodo card: a To do whose steps hold the thing itself, one of each kind, with a value that stands in the commands
 * after it. And one of an earlier release, whose steps name a file and the issue, with a command that held a key.
 */
const TERM = Object.freeze({ kind: "computer", name: "Terminal" });
const MAIN = "4c1e".repeat(10);
export const SHOP_STEPS = Object.freeze([
  { do: "Copy the 2 values from 1Password to GitHub", where: TERM, command: "for name in EMAIL PASSWORD; do\n  op read -n \"op://Shop/live-test/$name\" |\n    gh secret set \"SHOP_TEST_$name\" --repo acme/web\ndone\ngh secret list --repo acme/web", changes: "2 secrets of acme/web", then: "At the end you see `SHOP_TEST_EMAIL` and `SHOP_TEST_PASSWORD`", source: { path: "docs/live-test.md", from: 12, to: 16, commit: MAIN } },
  { do: "See that both names stand there", where: { kind: "page", name: "github.com" }, open: { url: "https://github.com/acme/web/settings/secrets/actions", label: "Open the secrets of acme/web" }, then: "No Terminal here? Add both on that page yourself" },
  { do: "Find the name of the role", where: TERM, command: "aws iam list-roles --query \"Roles[?contains(RoleName,'shop-test-api')].RoleName\" --output text", value: { name: "role", label: "The name you see" }, source: "pi" },
  { do: "See if the old right is still there", where: TERM, command: "aws iam list-role-policies --role-name {role}", then: "Look for `old-table-access`. Is it not in the list? Then it is gone already", over: "It is not there", source: "pi" },
  { do: "Delete that one right", where: TERM, command: "aws iam delete-role-policy --role-name {role} --policy-name old-table-access", deletes: "This deletes one right on the test stack. It can't be taken back", then: "It says nothing when it worked", source: "pi" },
  { do: "Send this mail", where: { kind: "message", name: "your own mail" }, message: { to: "service@parcels.example", subject: "On which days do you deliver?", text: "Hello,\n\nOn which days do you deliver, for each country in the list? A link to a page is enough.\n\nKind regards,\nthe web shop of acme", files: [{ file: "our-countries.csv", size: 2_140 }] }, then: "Paste what they write with Done" },
  { do: "Swap the batteries", where: { kind: "place", name: "the UPS, beside mini1" }, parts: ["Open the front panel: one screw at the bottom.", "Pull the tray out by its tab.", "Put the new ones in, red lead first."], open: { url: "https://ups-maker.example/manual#page=14", label: "The UPS manual, page 14" }, then: "The UPS no longer says RB" },
]);
export const SHOP = (steps = SHOP_STEPS, over = {}) => todoRecord({
  version: 6, repo: "acme/web", target: { type: "issue", number: 552 }, flow: "fix", askedRunId: "gh-7e52", askedAt: ago(38 * MIN), openedAt: ago(38 * MIN), runs: ["gh-7e52"],
  text: "The night test signs in with a name and a password, and GitHub has neither yet. They are in your 1Password, and I am not allowed to see them. Can you put them there?",
  todo: { steps, effects: { done: "pi looks if both names are there, never the values, and starts the test", cannot: "pi leaves the night test switched off" } }, ...over,
});
/** Where a command of an earlier release held a key, and steps that send a person elsewhere. */
export const OLDER_STEPS = Object.freeze([
  "Run the command from docs/live-test.md",
  { do: "See that the key still works", where: TERM, command: "curl -H \"Authorization: Bearer [redacted]\" https://api.acme.example/v1/keys", lost: "command" },
  "Do what this issue says",
]);
const ASKED = Object.freeze({ id: "5e".repeat(8), provider: "anthropic", model: "claude-sonnet-5-5", capMicros: 200_000, host: "mini1" });
const stepsAsked = (draft) => ({ request: null, beside: { stepsDrafts: { terms: () => ({ capMicros: 200_000 }), latest: async () => ({ draft: draft === null ? null : { ...ASKED, ...draft } }) } } });
/**
 * Issue #1745, the WorkTodoCalm card: a To do whose way out was a site that was closed to its runs. The worker counted that, and pi said what it tried.
 */
export const CARRIER = (over = {}, todo = {}) => todoRecord({
  version: 7, repo: "acme/web", target: { type: "issue", number: 556 }, flow: "fix", askedRunId: "gh-4c19", askedAt: ago(22 * MIN), openedAt: ago(22 * MIN), runs: ["gh-4c19"], mode: "fresh",
  text: "Customers want to see on which day a parcel arrives. Parcels does not say on which days it delivers in 14 countries. Can you ask them?",
  todo: { steps: [SHOP_STEPS[5]], tried: [{ did: "It searched the web", ended: "The newest list it found is from 2024" }], effects: { done: "pi writes the days in the table and opens a pull request" }, ...todo },
  closedSites: [{ host: "parcels.example", count: 4, runs: 2, at: ago(62 * MIN), reason: "unlisted", from: { kind: "file", path: "docs/shipping.md", line: 12 } }], ...over,
});
const EACH = SHOP_STEPS.map((_, i) => ({ step: i + 1, at: ago((9 - i) * MIN), by: "ops" }));

const LONG = "W".repeat(140);
const LONGEST = todoRecord({ text: LONG.repeat(3), todo: { steps: Array.from({ length: 8 }, (_, i) => `${i}${"W".repeat(199)}`), neededBy: { date: "2026-10-13", why: LONG }, outsideCost: { amount: "123456789.50", currency: "CHF", basis: "estimate", note: "W".repeat(60) }, report: { reference: "W".repeat(40), date: "W".repeat(40), note: true }, effects: { done: LONG, cannot: LONG }, for: "W".repeat(60) }, ticks: [{ step: 1, at: ago(14 * MIN), by: "o".repeat(32) }] });

const CHECK = Object.freeze({ ok: true, limitMicros: 1_000_000 });
/** A report that waits in line, as the snapshot says it: the job that carries its question's id, and who sent it. */
const IN_LINE = Object.freeze({ answering: ANSWER_JOB, answeringBy: "ops" });
const IN_LINE_ROW = Object.freeze([waitRow({ jobId: ANSWER_JOB, item: DOCS93, project: "docs", state: "waiting", bucket: "slot", queuedAt: ago(MIN) })]);
export const REPORT_PLAN = Object.freeze({ ...PLAN, what: "question", target: "acme/docs#93", questionId: TODO_ID, generation: 1, said: { decision: null, label: "Done", words: null }, todo: true, report: { outcome: "done", reference: "BX-2207", date: "2026-10-08", note: "21 minutes on the test.\nThe old ones went to the shop." } });
const REPORTED = Object.freeze({ row: IN_LINE, waiting: IN_LINE_ROW, over: { answerBackCheck: async () => ({ plan: REPORT_PLAN, auditSeq: 45 }) } });
/** Issue #1745: the same of an answer that opened a site in place of the work. */
const WAY_PLAN = Object.freeze({ ...REPORT_PLAN, target: "acme/web#556", said: { decision: null, label: "Look it up itself", outcome: "lookup", words: "Look at page 2." }, report: { outcome: "lookup", hosts: ["parcels.example"], note: "Look at page 2." } });
const records = (record) => ({ [gh(record.repo.split("/")[1], record.target.number)]: recordOf(gh(record.repo.split("/")[1], record.target.number), record.repo.split("/")[1], { runs: [run(record.askedRunId, { flow: record.flow, settledMicros: 60_000, endedAt: record.askedAt })], spentMicros: 60_000, since: record.askedAt - 5 * MIN }) });
const FACTS = { [TODO_ID]: { flow: "answer", host: "mini1" } };
/** One To do's own page; `opts` are `drawTask`'s. */
export async function drawTodo(record, { check = CHECK, request = REQUEST, parked = null, row = {}, waiting = undefined, over = {}, ...opts } = {}) {
  const snapshot = await tasksSnapshot({ parked: parked ?? [todoRow(record, { ...(request === null ? { request: null } : {}), ...row })], ...(waiting && { waiting }) });
  return drawTask(gh(record.repo.split("/")[1], record.target.number), { snapshot, records: records(record), fleet: (s) => ({ ...taskFleet(s, { titles: TODO_TITLES, texts: todoTexts(record, request), over: { todoCheck: async () => check, runById: async (id) => ({ record: { jobId: id, kind: "github", target: `${record.repo}#${record.target.number}`, outcome: "completed", backend: "local", provider: "openrouter", model: "qwen3-coder", attempt: 1, host: FACTS[record.id]?.host ?? "mini2", flow: record.flow, triggerIndex: 2, question: { id: record.id, generation: 1, role: "ask", mode: record.mode, cue: "action" } } }), question: async (id, { withText = false } = {}) => ({ question: id !== record.id ? null : { ...questionViewOf(publicQuestion(record)), ...(withText ? { text: record.text, todoWords: questionTodoOf(record) } : {}) } }), ...over } }) }), ...opts });
}
const CARD = await tasksSnapshot();
/** The card's deployment with docs#93 among what it asks, as the board, Needs you and Home read it. */
export const todoSnapshot = (record = todoRecord(), { also = [], over = {}, inLine = false } = {}) => tasksSnapshot({ ...(inLine ? { waiting: [...CARD.waiting.rows, ...IN_LINE_ROW] } : {}), parked: [...CARD.parked, todoRow(record, inLine ? IN_LINE : {}), ...also.map((r) => todoRow(r, { request: { priority: "normal", blocks: 0, choices: 0, details: 0, links: 0 } }))], over });
export const todoFleet = (snapshot, record, also = [], over = {}) => {
  const fleet = tasksFleet(snapshot, { titles: TODO_TITLES });
  return { ...fleet, requestTexts: async () => ({ texts: { ...(awaitTexts.texts), ...todoTexts(record), ...Object.assign({}, ...also.map((r) => todoTexts(r, null))) } }), todoCheck: async () => CHECK, answerBackCheck: async () => null, ...over };
};
const awaitTexts = await tasksFleet(CARD).requestTexts();
export const onBoard = async (record, { query = "", role = "operator", also = [], inLine = false, ...opts } = {}) => { const snapshot = await todoSnapshot(record, { also, inLine }); return drawTasks({ snapshot, role, query, fleet: todoFleet(snapshot, record, also, inLine ? REPORTED.over : {}), ...opts }); };
/** Both lists on their second tab (issue #1573): a To do is something to do. */
const DO_TAB = "kind=do";
export const inList = async (record, { role = "operator", also = [], inLine = false, over = {}, ...opts } = {}) => { const snapshot = await todoSnapshot(record, { also, inLine }); return drawNeeds({ snapshot, role, query: DO_TAB, fleet: { ...needsFleet(snapshot), ...todoFleet(snapshot, record, also, over) }, ...opts }); };
/** Home over the same deployment, `first` what has to be over before `record` can be reported. */
export const onHome = async (record, { role = "operator", readOnly = false, inLine = false, first, also = [FOR_SAM] } = {}) => {
  const drawn = await todoSnapshot(record, { also, inLine });
  const snapshot = first === undefined ? drawn : { ...drawn, parked: drawn.parked.map((p) => (p.question?.id === record.id ? { ...p, first } : p)) };
  const { query } = parsePageQuery("overview", new URLSearchParams(DO_TAB));
  const data = await loadPageData("overview", query, { fleet: todoFleet(snapshot, record, also), now: () => TASKS_NOW, deployment: { folder: "pi-dispatch" } }, { role, readOnly });
  const ctx = { query, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly, theme: null, flash: null, maxStreams: 4 };
  const page = await renderPage("overview", ctx);
  assert.equal(page.status, 200);
  for (const { id, html } of await pagePanels("overview", ctx)) assert.ok(String(page.html).includes(`id="${id}" data-panel>${html}</`), `overview: panel ${id}`);
  return String(page.html);
};
const OPEN = `open=${encodeURIComponent(DOCS93)}`;

/** Issue #1860: what came of docs#93 as tasks: one that was made of it, and one its words were added to. */
export const MADE_TASKS = Object.freeze([{ how: "made", item: gh("docs", 171) }, { how: "added", item: gh("docs", 166) }]);
/** Issue #1872: every step ticked and nobody told, its day near enough to stand on Home; and the sites of a task as its lines say them: pi's own search, one that is open by now. */
const ALL_TICKED = todoRecord({ ticks: [1, 2, 3].map((step) => ({ step, at: ago((9 - step) * MIN), by: "ops" })), todo: { ...todoRecord().todo, neededBy: { date: "2026-10-08", why: "the next storm is then" } } });
const MET = CARRIER({ closedSites: [{ host: "mcp.exa.ai", count: 4, runs: 2, at: ago(62 * MIN), reason: "unlisted", from: null, tool: { does: "search the web", label: "Let pi search", package: "pi-web-access" } }, { host: "parcels.example", count: 2, runs: 1, at: ago(62 * MIN), reason: "unlisted", from: { kind: "file", path: "docs/shipping.md", line: 12 }, open: { level: "project", project: "web", names: "parcels.example" } }] });
/** acme/web#556 with its To do `MET` and another that met the same open site, or `item`, which waits for it. */
async function drawMet({ item = gh("web", 556) } = {}) {
  const all = [MET, { ...MET, id: "95".repeat(32), askedRunId: "gh-4c20", repo: "acme/billing", target: { type: "issue", number: 268 } }];
  const snapshot = await tasksSnapshot({ parked: all.map((r) => todoRow(r)) });
  return drawTask(item, { snapshot, fleet: (s) => ({ ...taskFleet(s, { titles: TODO_TITLES, texts: Object.assign({}, ...all.map((r) => todoTexts(r, null))) }), todoCheck: async () => CHECK, requestBlocks: async () => ({ blocks: { [MET.id]: [{ ref: "#520" }] } }) }), beside: { sitesOpened: { read: async () => ({ rows: { "parcels.example": { level: "project", of: "web", by: "sam", at: ago(20 * MIN) } } }) } } });
}
const made = (tasks) => ({ todoTasks: { of: async (ids) => (ids.includes(TODO_ID) ? { [TODO_ID]: tasks } : {}) } });

export const TODO_ACTS_DRAW = Object.freeze({
  "task-todo-tasks.operator": () => drawTodo(todoRecord(), { over: made(MADE_TASKS) }),
  "task-todo-tasks-read-only.operator": () => drawTodo(todoRecord(), { over: made(MADE_TASKS), readOnly: true }),
  "task-todo-tasks-many.operator": () => drawTodo(todoRecord(), { over: made([...MADE_TASKS, ...[201, 202, 203, 204, 205].map((n) => ({ how: "made", item: gh("a-repository-with-a-long-name-of-its-own", n) }))]) }),
  "needs-todo-tasks.operator": () => inList(todoRecord(), { also: [BARE], over: made(MADE_TASKS) }),
  "task-todo.operator": () => drawTodo(todoRecord()),
  "task-todo-ticked.operator": () => drawTodo(ALL_TICKED),
  "task-todo-sites.operator": () => drawMet(),
  "task-todo-waited.operator": () => drawMet({ item: gh("web", 520) }),
  "needs-todo-ticked.operator": () => inList(ALL_TICKED, { also: [FOR_SAM, BARE] }),
  "tasks-todo-ticked.operator": () => onBoard(ALL_TICKED),
  "overview-todo-ticked.operator": () => onHome(ALL_TICKED),
  "task-todo.viewer": () => drawTodo(todoRecord({ ticks: TICKED }), { role: "viewer" }),
  "task-todo-read-only.operator": () => drawTodo(todoRecord({ ticks: TICKED }), { readOnly: true }),
  "task-todo-order.operator": () => drawTodo(todoRecord(), { query: "do=ordered" }),
  "task-todo-done.operator": () => drawTodo(todoRecord({ ticks: TICKED }), { query: "do=done" }),
  "task-todo-cannot.operator": () => drawTodo(todoRecord(), { query: "do=cannot" }),
  // Issue #1745: the site that was closed to it as the first answer, the ways on under I don't agree, and one from a stranger that leads nowhere.
  "task-todo-site.operator": () => drawTodo(CARRIER(), { request: null }),
  "task-todo-site.viewer": () => drawTodo(CARRIER(), { request: null, role: "viewer" }),
  "task-todo-no.operator": () => drawTodo(CARRIER(), { request: null, query: "do=no" }),
  "task-todo-sent.operator": () => drawTodo(CARRIER(), { ...REPORTED, request: null, over: { answerBackCheck: async () => ({ plan: WAY_PLAN, auditSeq: 46 }), siteOpenedOn: () => ({ level: "project", project: "web", list: "allow", names: "parcels.example" }) } }),
  "task-todo-stranger.operator": () => drawTodo(CARRIER({ closedSites: [{ host: "evil.example", count: 2, runs: 1, at: ago(62 * MIN), reason: "unlisted", from: { kind: "issue", by: "somebody", writes: false } }, { host: "blocked.example", count: 1, runs: 1, at: ago(70 * MIN), reason: "blocked-everyone", from: null }] }), { request: null }),
  "task-todo-open-again.operator": () => drawTodo(CARRIER({ closedSites: [{ host: "parcels.example", count: 4, runs: 2, at: ago(62 * MIN), reason: "unlisted", from: { kind: "file", path: "docs/shipping.md", line: 12 }, open: { level: "automation", index: 1, pageDigest: "d".repeat(64), names: "parcels.example" } }] }), { request: null }),
  "task-todo-stranger-no.operator": () => drawTodo(CARRIER({ closedSites: [{ host: "evil.example", count: 2, runs: 1, at: ago(62 * MIN), reason: "unlisted", from: { kind: "issue", by: "somebody", writes: false } }] }), { request: null, query: "do=no" }),
  "task-todo-remind.operator": () => drawTodo(todoRecord(), { query: "do=remind" }),
  "task-todo-held.operator": () => drawTodo(todoRecord({ ticks: TICKED, ...held(ORDERED) })),
  "task-todo-held.viewer": () => drawTodo(todoRecord({ ticks: TICKED, ...held(ORDERED) }), { role: "viewer" }),
  "task-todo-early.operator": () => drawTodo(todoRecord({ ticks: TICKED, ...held(ORDERED) }), { query: "do=done" }),
  "task-todo-another-day.operator": () => drawTodo(todoRecord({ ticks: TICKED, ...held(ORDERED) }), { query: "do=day" }),
  "task-todo-reminded.operator": () => drawTodo(todoRecord(held(REMIND))),
  "task-todo-back.operator": () => drawTodo(todoRecord({ ticks: TICKED, ...held(CAME) })),
  "task-todo-returned.operator": () => drawTodo(todoRecord({ ticks: TICKED, returned: RETURNED })),
  "task-todo-returned.viewer": () => drawTodo(todoRecord({ ticks: TICKED, returned: RETURNED }), { role: "viewer" }),
  "task-todo-reported.operator": () => drawTodo(todoRecord({ ticks: TICKED }), { ...REPORTED, request: { ...REQUEST, blocks: [{ ref: "acme/web#534", kind: "issue", why: "its page names the battery" }] } }),
  "task-todo-reported.viewer": () => drawTodo(todoRecord({ ticks: TICKED }), { ...REPORTED, role: "viewer" }),
  ...Object.fromEntries(["operator", "viewer"].map((role) => [`task-todo-taken.${role}`, () => drawTodo(todoRecord({ ticks: TICKED, hold: MOVED, ...TAKEN_TODO }), { role, parked: [], waiting: [waitRow({ jobId: "gh-5b3e-next", item: DOCS93, project: "docs", state: "waiting", bucket: "slot", queuedAt: ago(MIN) })] })])),
  "task-todo-moved.operator": () => drawTodo(todoRecord({ ticks: TICKED, ...held(MOVED) })),
  // pi needed it by a day that is over, and its words could not be read.
  "task-todo-late.operator": () => drawTodo(todoRecord({ todo: { ...todoRecord().todo, neededBy: { date: "2026-10-06", why: "until then mini1 has 4 minutes on battery" } } })),
  "task-todo-unread.operator": () => drawTodo(todoRecord({ ticks: TICKED }), { over: { requestTexts: async () => ({ unreachable: true }) } }),
  "task-todo-refused.operator": () => drawTodo(todoRecord(), { check: { refusal: "the automation that asked this changed or is gone from the triggers file, so no run could go on with it. Put the automation back, or withdraw the To do" } }),
  // In resume mode, on the last day its saved conversation can be resumed: no later day can be given.
  "task-todo-last-day.operator": () => drawTodo(todoRecord({ mode: "resume", sessionUntil: ago(-2 * HOUR) })),
  "task-todo-bare.operator": () => drawTodo(BARE, { request: null, check: { ok: true, limitMicros: null } }),
  "task-todo-one.operator": () => drawTodo(FOR_SAM, { request: null }),
  "task-todo-long.operator": () => drawTodo(LONGEST, { query: "do=done", request: { ...REQUEST, links: [{ label: "W".repeat(60), url: `https://batteries.example/${"w".repeat(140)}` }] } }),
  // Issue #1743: each kind of step; a step that was over already, so the one after it is not needed; and all of them done, so Done is picked.
  "task-todo-steps.operator": () => drawTodo(SHOP(), { request: null }),
  "task-todo-steps.viewer": () => drawTodo(SHOP(), { request: null, role: "viewer" }),
  "task-todo-steps-read-only.operator": () => drawTodo(SHOP(), { request: null, readOnly: true }),
  "task-todo-steps-over.operator": () => drawTodo(SHOP(SHOP_STEPS, { ticks: [...EACH.slice(0, 3), { ...EACH[3], skip: 4 }, { ...EACH[4], skip: 4 }, { ...EACH[5], skip: 4 }, { ...EACH[6], skip: 4 }] }), { request: null }),
  "task-todo-steps-ticked.operator": () => drawTodo(SHOP(SHOP_STEPS, { ticks: EACH }), { request: null }),
  // One of before, whose steps hold nothing to do: to be asked for, asked for, and come back with none.
  "task-todo-steps-ask.operator": () => drawTodo(SHOP(OLDER_STEPS), stepsAsked(null)),
  "task-todo-steps-asked.operator": () => drawTodo(SHOP(OLDER_STEPS), stepsAsked({ state: "running" })),
  "task-todo-steps-none.operator": () => drawTodo(SHOP(OLDER_STEPS), stepsAsked({ state: "failed", why: "no-draft", costMicros: 12_000 })),
  "needs-todo-steps.operator": () => inList(SHOP()),
  "tasks-todo.operator": () => onBoard(todoRecord()),
  "tasks-todo.viewer": () => onBoard(todoRecord({ ticks: TICKED }), { role: "viewer" }),
  "tasks-todo-open.operator": () => onBoard(todoRecord({ ticks: TICKED }), { query: `${OPEN}&do=done` }),
  "tasks-todo-held.operator": () => onBoard(todoRecord({ ticks: TICKED, ...held(ORDERED) }), { query: OPEN }),
  "tasks-todo-back.operator": () => onBoard(todoRecord({ ticks: TICKED, ...held(CAME) })),
  "tasks-todo-list.operator": () => onBoard(todoRecord(), { query: "view=list" }),
  "needs-todo.operator": () => inList(todoRecord(), { also: [FOR_SAM, BARE] }),
  "tasks-todo-returned.operator": () => onBoard(todoRecord({ ticks: TICKED, returned: RETURNED })),
  "tasks-todo-reported.operator": () => onBoard(todoRecord({ ticks: TICKED }), { query: OPEN, inLine: true }),
  "needs-todo-returned.operator": () => inList(todoRecord({ ticks: TICKED, returned: RETURNED }), { also: [BARE] }),
  "needs-todo-reported.operator": () => inList(todoRecord({ ticks: TICKED }), { also: [BARE], inLine: true }),
  "overview-todo-reported.operator": () => onHome(todoRecord({ ticks: TICKED }), { inLine: true }),
  "overview-todo-returned.operator": () => onHome(todoRecord({ ticks: TICKED, returned: RETURNED })),
  "needs-todo-held.operator": () => inList(todoRecord({ ticks: TICKED, ...held(ORDERED) }), { also: [BARE] }),
  "overview-todo.operator": () => onHome(todoRecord({ ticks: TICKED })),
  "overview-todo.viewer": () => onHome(todoRecord({ ticks: TICKED }), { role: "viewer" }),
  "overview-todo-back.operator": () => onHome(todoRecord({ ticks: TICKED, ...held(CAME) })),
  "needs-todo.viewer": () => inList(todoRecord(), { also: [FOR_SAM, BARE], role: "viewer" }),
});
export const TODO_ACTS_PANEL_STATES = Object.freeze(Object.keys(TODO_ACTS_DRAW));
