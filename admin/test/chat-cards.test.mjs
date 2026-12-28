import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ACTION_AGENT_POLICIES } from "../src/action-policy.mjs";
import { cardFor, CARD_ACTIONS, OWN_CARD_ACTIONS, seenOf } from "../src/chat-cards.mjs";
import { CHAT_ALWAYS_ASKS, CHAT_TOOLS, inputRefusal } from "../src/chat-service.mjs";
import { ACTIONS, actionNamed, planForCard } from "../src/console/actions.mjs";
import { CHAT_TOOL_WORDS, partView } from "../src/console/chat-parts.mjs";
import * as rm from "../src/read-model.mjs";
import { toolActionRequest, TOOL_ACTIONS } from "../src/tool-actions.mjs";
import * as plans from "../src/write-plans.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// The card of every change the Assistant proposes (issue #1364, REQ-FLEET-CHAT): one for each write tool, worked out by the action's
// own preview, its rows from the request and from fields named in chat-cards.mjs alone.

/** The actions a write tool can reach: its own, and those `toolActionRequest` picks by what it is given. */
const ALSO = { dispatch_set: ["setting-unset"], dispatch_pause: ["queue-pause"], dispatch_resume: ["queue-resume"], dispatch_retry_failed: ["retry-all-failed"], dispatch_remove_failed: ["remove-all-failed"], dispatch_cancel: ["cancel-queued", "cancel-held", "cancel-all-held"], dispatch_answer: ["question-answer", "todo-hold", "todo-report"] };
const reached = (name) => [TOOL_ACTIONS[name], ...(ALSO[name] ?? [])];
const writeTools = CHAT_TOOLS.filter((t) => t.kind === "write").map((t) => t.name);

test("issue #1364: every change a write tool can reach has a card, and no card is for an action no tool reaches", () => {
  const all = new Set(writeTools.flatMap(reached));
  for (const action of all) {
    assert.ok(CARD_ACTIONS.includes(action) || OWN_CARD_ACTIONS.includes(action), `${action} has a card`);
    assert.ok(actionNamed(action), `${action} is one of the console's actions`);
  }
  assert.deepEqual(CARD_ACTIONS.filter((a) => !all.has(a)), [], "no card is left over");
  assert.equal(cardFor("council-mandate", {}), null);
  assert.equal(cardFor("constructor", {}), null);
  for (const name of writeTools) assert.ok(CHAT_TOOL_WORDS[name], `${name} has its words`);
});

test("issue #1364: the nine writes the operator extension had are the chat's too, always as a proposal", () => {
  assert.equal(CHAT_ALWAYS_ASKS.length, 9);
  for (const name of CHAT_ALWAYS_ASKS) assert.ok(writeTools.includes(name), name);
  // Where a mark would let an agent make it alone, the list is what keeps it a proposal.
  assert.deepEqual(CHAT_ALWAYS_ASKS.filter((name) => reached(name).some((a) => ACTION_AGENT_POLICIES[a].mode === "unattended")).sort(), ["dispatch_priorities_set", "dispatch_remove_failed", "dispatch_run", "dispatch_wait_cancel"]);
  assert.equal(CHAT_TOOLS.length, 79);
});

/** A body with a value for every field an action takes, so that a card that reads one shows it. */
const SAMPLE = { index: 0, name: "n", names: ["n"], id: "n", jobId: "gh-1", key: "maxTurns", value: "3", queue: "q", flow: "f", folder: "/srv/x", task: "t", project: "web", list: "q1", ref: "github:acme/web#1", request: 1, view: "lanes", pin: "p", days: ["mon"], projects: [{ id: "web", weight: 3 }] };

test("issue #1364: a card with no plan says what was asked, whole rows only, and never more than the page takes", () => {
  for (const action of CARD_ACTIONS) {
    const card = cardFor(action, SAMPLE);
    assert.ok(card.title.length > 0 && card.rows.length > 0, `${action}: a title and a row`);
    const view = partView({ type: "dynamic-tool", toolName: "dispatch_x", toolCallId: "c1", state: "output-available", output: { kind: "proposal", action, body: {}, why: "", card } });
    assert.deepEqual(view.proposal.card.rows, card.rows, `${action}: the page draws every row`);
    assert.ok(!JSON.stringify(card).includes("undefined"), `${action}: ${JSON.stringify(card)}`);
  }
  const long = cardFor("run-enqueue", { flow: "f", folder: "/srv/x", task: `line one\nline two\u202e ${"x".repeat(5000)}` });
  const task = long.rows.find(([k]) => k === "Task")[1];
  assert.ok(task.startsWith("line one line two x") && task.length <= 300 && task.endsWith("..."), task.slice(0, 40));
});

/** A value of its own for each field of a tool's input, and the words a card must hold to have shown it. */
function filled(spec, path) {
  if (Array.isArray(spec.enum)) return { value: spec.enum[0], marks: [] };
  if (Array.isArray(spec.anyOf)) return filled(spec.anyOf[0], path);
  if (spec.type === "integer") { const n = Math.min(spec.maximum ?? 9999, 40 + path.length); return { value: n, marks: [String(n)] }; }
  if (spec.type === "boolean") return { value: true, marks: ["on"] };
  if (spec.type === "array") { const one = filled(spec.items ?? { type: "string" }, path); return { value: [one.value], marks: one.marks }; }
  if (spec.type === "object") {
    if (spec.additionalProperties && typeof spec.additionalProperties === "object") { const one = filled(spec.additionalProperties, path); return { value: { [`k${path}`]: one.value }, marks: [`k${path}`, ...one.marks] }; }
    const parts = Object.entries(spec.properties ?? {}).map(([k, s]) => [k, filled(s, `${path}${k}`)]);
    return { value: Object.fromEntries(parts.map(([k, p]) => [k, p.value])), marks: parts.flatMap(([, p]) => p.marks) };
  }
  if (/Usd$/.test(path)) return { value: "7.25", marks: ["$7.25"] };
  return { value: `v-${path}`, marks: [`v-${path}`] };
}
/**
 * Fields a card does not repeat, each with why. A new automation's card fills a form that shows every field; a starter's desk
 * command and starter are the console's own pair; the stop of every roadmap is about no one project.
 */
const NOT_ON_CARD = { dispatch_trigger_add: null, dispatch_starter_apply: ["forge"], dispatch_resident_add: ["command", "starter"], dispatch_artifact_pin: ["host"], dispatch_merge_shadow: ["grantDigest"], dispatch_roadmap_drive_stop: ["project"] };

test("issue #1364: every tool has words a person reads, never its machine name", () => {
  assert.deepEqual(CHAT_TOOLS.filter((t) => !CHAT_TOOL_WORDS[t.name]).map((t) => t.name), []);
});

test("issue #1364: whatever the model fills in is on the card the person confirms, for every field of every write tool", async () => {
  const lost = [];
  for (const tool of CHAT_TOOLS.filter((t) => t.kind === "write")) {
    if (NOT_ON_CARD[tool.name] === null) continue;
    for (const [field, spec] of Object.entries(tool.input.properties ?? {})) {
      if (NOT_ON_CARD[tool.name]?.includes(field) || ["index", "all", "allHeld", "fleet"].includes(field)) continue;
      const { value, marks } = filled(spec, field);
      const params = { ...Object.fromEntries((tool.input.required ?? []).map((k) => [k, filled(tool.input.properties[k], k).value])), [field]: value };
      if (["dispatch_retry_failed", "dispatch_remove_failed"].includes(tool.name) && field !== "jobId") params.all = true;
      if (tool.name === "dispatch_cancel" && field === "queue") params.jobId = "gh-1";
      const { action, body } = await toolActionRequest(tool.name, params, { fleet: { snapshot: async () => ({ active: [], held: { rows: [] } }) } });
      if (OWN_CARD_ACTIONS.includes(action)) continue;
      const text = JSON.stringify(cardFor(action, body));
      for (const mark of marks) if (!text.includes(mark)) lost.push(`${tool.name}.${field}: ${mark}`);
    }
  }
  assert.deepEqual(lost, []);
});

test("issue #1328: a proposed view's card says each field of its spec as a row, and that a person still adopts it", () => {
  const card = cardFor("project-view-propose", { project: "web", spec: { id: "lag", title: "Which part lags", layout: "matrix", source: "work", rows: "repository", cols: "lane", limit: 20, filter: { lane: ["work", "you"], flow: "fix" }, columns: [{ field: "item", label: "Which task" }, "since"] } });
  assert.equal(card.title, "Propose a view of web");
  assert.deepEqual(card.rows, [["View", "lag: Which part lags"], ["Shows", "work as matrix"], ["Only", "lane work or you, flow fix"], ["Fields", "item as Which task, since"], ["Rows", "repository"], ["Columns", "lane"], ["At most", "20"], ["Then", "it waits on the project's page until a person adopts it"], ["Writes", "one proposed view, as project-view-propose, with your name"]]);
  // Issue #1329: the page a custom view shows is what the person agrees to, so the card names it and whose it is.
  const page = (p) => cardFor("project-view-propose", { project: "web", spec: { id: "deps", layout: "custom", source: "work", page: p } }).rows.find(([k]) => k === "Page")[1];
  assert.equal(page({ resident: "triage", name: "deps.html" }), "deps.html, a page triage keeps");
  assert.equal(page({ run: "gh-1", name: "deps.html", host: "mini2" }), "deps.html, a file run gh-1 kept, on mini2");
  assert.deepEqual(cardFor("project-view-default", { project: "web", view: "lag" }).rows[0], ["Opens with", "lag"]);
});

const session = { id: null, name: "ops", role: "operator" };
function deployment() {
  const dir = tempDir("chat-cards-");
  const file = (name, value) => { const p = join(dir, name); writeFileSync(p, `${JSON.stringify(value, null, 2)}\n`); return p; };
  const paths = {
    valkeyUrl: "redis://127.0.0.1:1", logsDir: dir, envelopeFile: null, globalPiDir: null,
    triggersPath: file("triggers.json", { triggers: [
      { name: "Nightly triage", on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "triage", maxTurns: 60, instructions: "PRIVATE WORDS" } },
    ] }),
    settingsFile: file("settings.json", { maxTurns: 30 }),
    scopedLimitsPath: file("limits.json", { version: 2, limits: [{ scope: "project:web", day: 4, dayUsd: "3" }] }),
    projectsFile: file("projects.json", { version: 4, projects: [{ id: "web", name: "Web", members: ["github:acme/web"] }] }),
    pauseWindowsPath: file("pause.json", { version: 1, windows: [{ scope: "*", from: "22:00", to: "06:00" }] }),
  };
  const deps = { actionDeps: { rm, plans, paths, env: {}, fleet: {} }, now: () => Date.now(), fs: nodeFs, config: { pauseWindowsPath: paths.pauseWindowsPath, dir: null }, log: () => {}, writePauseWindows: rm.writePauseWindows };
  return { paths, plan: (action, body, asked = null) => planForCard(deps, action, body, session, asked), card: async (action, body) => { const got = await planForCard(deps, action, body, session); assert.equal(got.refusal, undefined, `${action}: ${got.refusal}`); return cardFor(action, body, got.out); } };
}
const row = (card, name) => card.rows.find(([k]) => k === name)?.[1];

test("issue #1364: a change of a project that moves what its jobs may reach is no card, only the person's own page makes it (#1416)", async () => {
  const d = deployment();
  writeFileSync(d.paths.projectsFile, `${JSON.stringify({ version: 5, projects: [{ id: "web", name: "Web", members: ["github:acme/web"], egress: { block: ["files.example"] } }] }, null, 2)}\n`);
  writeFileSync(d.paths.scopedLimitsPath, `${JSON.stringify({ version: 2, limits: [] }, null, 2)}\n`);
  const chat = { text: "fleet-chat:c1364cards0a1b2c3d4e", chat: "c1364cards0a1b2c3d4e" };
  const moves = { id: "web", members: ["github:acme/web", "github:acme/new"] };
  assert.match((await d.plan("project-edit", moves, chat)).refusal, /only a person does that, on the project's own page; nothing was changed$/);
  assert.match((await d.plan("project-delete", { id: "web" }, chat)).refusal, /only a person does that/);
  assert.equal((await d.plan("project-edit", { id: "web", name: "The web app" }, chat)).refusal, undefined, "a new name moves nothing");
  assert.equal((await d.plan("project-edit", moves)).refusal, undefined, "the page itself may");
});

test("issue #1364: a change of what is there says from what to what, by the preview its confirm runs, and writes nothing", async () => {
  const d = deployment();
  const files = () => Object.values(d.paths).filter((p) => typeof p === "string" && p.endsWith(".json")).map((p) => readFileSync(p, "utf8"));
  const before = files();
  const pause = await d.card("pause-window-edit", { index: 0, from: "23:00" });
  assert.deepEqual([pause.title, row(pause, "For"), row(pause, "Hours")], ["Change quiet hours", "everything", "22:00–06:00 UTC → 23:00–06:00 UTC"]);
  const setting = await d.card("setting-set", { key: "maxTurns", value: "40" });
  assert.equal(row(setting, "Value"), "30 → 40");
  assert.equal(row(await d.card("setting-unset", { key: "maxTurns" }), "Value"), "30 → its default");
  const limit = await d.card("limit-edit", { index: 0, limit: { dayUsd: "5" } });
  assert.deepEqual([limit.title, row(limit, "A day"), row(limit, "Jobs a day")], ["Change the limit of project:web", "$3.00 → $5.00", undefined], "only what changes");
  const project = await d.card("project-edit", { id: "web", name: "The web app" });
  assert.deepEqual([row(project, "Name"), row(project, "Holds")], ["Web → The web app", undefined]);
  assert.equal((await d.card("limit-delete", { index: 0 })).danger, true);
  assert.deepEqual(files(), before, "nothing was written");
});

test("issue #1364: what the confirm would refuse is refused before there is a card, and so is a change that changes nothing", async () => {
  const d = deployment();
  assert.match((await d.plan("pause-window-edit", { index: 7, from: "23:00" })).refusal, /row 8|index 7/);
  assert.match((await d.plan("setting-set", { key: "maxTurns", value: "30" })).refusal, /so there is nothing to confirm$/);
  assert.match((await d.plan("setting-set", { key: "nope", value: "1" })).refusal, /nope/);
  assert.match((await d.plan("setting-set", { key: "maxTurns", value: "3", extra: 1 })).refusal, /extra/);
  assert.match((await d.plan("resident-resume", { name: "x" })).refusal, /started without what the resident-resume action needs/);
  assert.match((await d.plan("no-such-action", {})).refusal, /no action/);
});

test("issue #1364: a card holds no field of an entry that is not named for it", async () => {
  const out = { policyEvidence: { before: { triggers: [{ name: "Nightly", on: { type: "label", any: ["pi"] }, run: { flow: "a", instructions: "PRIVATE WORDS", task: "PRIVATE TASK" } }] }, after: { triggers: [{ name: "Nightly", on: { type: "label", any: ["pi"] }, run: { flow: "b", instructions: "OTHER PRIVATE" } }] } }, summary: ["PRIVATE SUMMARY"], diff: "PRIVATE DIFF" };
  for (const action of ["trigger-edit", "trigger-on", "trigger-off", "trigger-name"]) {
    const text = JSON.stringify(cardFor(action, { index: 0, name: "X" }, out));
    assert.ok(!text.includes("PRIVATE"), `${action}: ${text}`);
  }
  assert.equal(row(cardFor("trigger-edit", { index: 0, flow: "b" }, out), "Skill"), "a → b");
  assert.match(row(cardFor("trigger-edit", { index: 0, flow: "b" }, out), "From"), /Jobs in line keep what they were queued with/);
  assert.match(row(cardFor("trigger-edit", { index: 0, memory: "6g" }, out), "From"), /Jobs in line take the new job size/, "issue #1610");
});

test("issue #1364: a tool's object keyed by a project's id takes one kind of value, each held to its bounds", () => {
  const spec = CHAT_TOOLS.find((t) => t.name === "dispatch_envelope_set").input;
  assert.equal(inputRefusal(spec, { totalUsd: "30", floorsUsd: { web: "5" }, defaultWeights: { web: 3 } }), null);
  assert.match(inputRefusal(spec, { defaultWeights: { web: 1001 } }), /web is a whole number from 0 to 1000/);
  assert.match(inputRefusal(spec, { floorsUsd: { web: 5 } }), /web is text/);
  assert.match(inputRefusal(spec, { nope: 1 }), /not one of this tool's inputs/);
});

test("issue #1364: every action's preview the chat may plan is one of the console's, so none is drawn that no confirm takes", () => {
  const names = new Set(ACTIONS.map((a) => a.name));
  for (const action of CARD_ACTIONS) assert.ok(names.has(action), action);
});

test("issue #1364: what a start holds is the most it may cost, and a bulk one's sum is whole only where each job's amount is known", () => {
  const held = (reserve, targets) => row(cardFor("retry-all-failed", { all: true }, { reserve, targets }), "Holds");
  const job = (dollarsMicros) => ({ jobId: "gh-1", reserve: { dollarsMicros } });
  assert.equal(held({ bulk: true, dollarsMicros: 3_000_000 }, [job(1_000_000), job(2_000_000)]), "up to $3.00");
  assert.equal(held({ bulk: true, dollarsMicros: 1_000_000 }, [job(1_000_000), { jobId: "gh-2" }]), "at least $1.00, and what 1 more holds is not known here");
  assert.equal(held({ bulk: true, dollarsMicros: 1_000_000 }, [job(1_000_000), { jobId: "gh-2" }, { jobId: "gh-3", reserve: null }]), "at least $1.00, and what 2 more hold is not known here");
  assert.equal(held({ bulk: true, dollarsMicros: 0 }, [{ jobId: "gh-2" }, { jobId: "gh-3" }]), "an amount not known here: no dollar limit of any of them could be read");
  assert.equal(held(null, [job(1)]), undefined, "nothing said of money is no row");
  assert.equal(row(cardFor("run-enqueue", { flow: "a", folder: "/srv/x", task: "t" }, { reserve: { dollarsMicros: 500_000 } }), "Holds"), "up to $0.50");
});

test("issue #1364: a retry of all says it leaves none out where what a newer run replaced could not be read", () => {
  const out = { targets: [{ jobId: "gh-1" }] };
  assert.match(row(cardFor("retry-all-failed", { all: true }, { ...out, supersededUnread: true }), "Leaves out"), /^none/);
  assert.doesNotMatch(row(cardFor("retry-all-failed", { all: true }, out), "Leaves out"), /^none/);
});

test("issue #1364: a start of an automation now is called by the name its plan read", () => {
  const plan = (over) => ({ payload: { plan: { schedulerId: "nightly", ...over } } });
  assert.match(cardFor("trigger-fire", { index: 3 }, plan({ name: "Nightly sweep" })).title, /Nightly sweep/);
  assert.match(cardFor("trigger-fire", { index: 3 }, plan({})).title, /nightly/);
  assert.match(cardFor("trigger-fire", { index: 3 }).title, /automation 4/);
});

test("issue #1364: a split put back that goes to each project's own share says so, never the row's weights", () => {
  const shares = (over) => row(cardFor("allocation-revert", { index: 0 }, { payload: { row: { weights: { web: 3 }, planId: "p1", outcome: "applied", ...over } } }), "Shares");
  assert.match(shares({}), /web/);
  for (const over of [{ outcome: "expired" }, { planId: null }]) {
    assert.match(shares(over), /^each project's own share/);
    assert.doesNotMatch(shares(over), /web/);
  }
});

test("issue #1364: each starter has one row, and a card longer than the page draws says how much its preview adds", () => {
  const starters = (n) => Array.from({ length: n }, (_, i) => ({ name: `s${i}`, leaveOut: ["comment"], include: ["docs"], capUsd: "4" }));
  const few = cardFor("starter-apply", { starters: starters(2), repo: "acme/web" });
  assert.equal(row(few, "s1"), "without comment; with docs; at most $4.00");
  const many = cardFor("starter-apply", { starters: starters(20), repo: "acme/web" });
  assert.equal(many.rows.length, 12);
  assert.deepEqual(many.rows.at(-1), ["And", "11 lines more, which its preview shows"]);
});

test("issue #1364: a card about a row knows its entry, so another entry in that row is not the one it was made for", async () => {
  const d = deployment();
  const out = (action, body) => d.plan(action, body);
  const first = seenOf("trigger-off", { index: 0 }, (await out("trigger-off", { index: 0 })).out);
  assert.match(first, /^[0-9a-f]{32}$/);
  assert.equal(seenOf("trigger-off", { index: 0 }, (await out("trigger-off", { index: 0 })).out), first, "the same entry is the same one");
  const kept = JSON.parse(readFileSync(d.paths.triggersPath, "utf8"));
  writeFileSync(d.paths.triggersPath, JSON.stringify({ triggers: [{ name: "Deploy", on: { type: "label", any: ["ship"] }, run: { kind: "github", flow: "triage" } }, ...kept.triggers] }));
  assert.notEqual(seenOf("trigger-off", { index: 0 }, (await out("trigger-off", { index: 0 })).out), first, "a row put above it moves it");
  assert.equal(seenOf("setting-set", { key: "maxTurns", value: "3" }, {}), null, "a change that names no row has none");
  assert.equal(seenOf("trigger-off", { index: 0 }, null), null);
  assert.notEqual(seenOf("trigger-fire", { index: 0 }, { payload: { plan: { schedulerId: "a" } } }), seenOf("trigger-fire", { index: 0 }, { payload: { plan: { schedulerId: "b" } } }));
});
