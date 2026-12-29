// Issue #1242: every way to change a project's council, over a projects file on disk: the page's whole form, a part of it (an Undo), the
// fleet chat's mandate, notes and narrowing. One validator and one judgement behind all of them, so each refusal is asked of every door.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as nodeFs from "node:fs";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { councilChange } from "@edgehero/pi-dispatch/council-change";
import { COUNCIL_FLOOR_CLASSES, COUNCIL_MANDATE_CLASSES, COUNCIL_MANDATE_GATES, parseCouncilSettings, storedCouncil } from "@edgehero/pi-dispatch/council-settings";
import { parseProjects } from "@edgehero/pi-dispatch/projects";
import { ACTION_AGENT_POLICIES, evaluateAgentAction } from "../src/action-policy.mjs";
import { actionNamed } from "../src/console/actions.mjs";
import { askOf } from "../src/console/preview-ask.mjs";
import { councilKindField, councilMemberField } from "../src/console/council-actions.mjs";
import { councilBack, planCouncilMandate, planCouncilNarrow, planCouncilNotes, planCouncilSettings } from "../src/council-plans.mjs";
import { COUNCIL_KINDS, councilBannerLines, councilDrawn } from "../src/council-words.mjs";
import * as RM from "../src/read-model.mjs";
import * as WP from "../src/write-plans.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { HELD_ELSEWHERE, heldAsk } from "./helpers/ask-rules.mjs";

/** The acts whose words were held to the rules of a preview (issue #1706). */
const held = new Set();

const KEY = `ghp_${"a1B2".repeat(9)}`;
const MEMBERS = [
  { role: "risk", model: "anthropic/claude-opus-5-5", looksFor: "what cannot be undone" },
  { role: "maintainer", model: "openai/gpt-5.2" },
  { role: "cost", model: "anthropic/claude-haiku-5-5", looksFor: "what each choice spends" },
];
const COUNCIL = { mode: "shadow", members: MEMBERS, rounds: 2, maxCostUsd: "0.80", dayUsd: "3.00", maxMinutes: 5, mandate: { classes: ["convention", "how-to", "scope"], gates: ["budget-raise"] }, notes: "Keep the API stable.", decisionModel: "openrouter/typesafe/jev-1.13" };
const PROJECTS = (council) => [{ id: "docs", members: ["github:acme/docs"] }, { id: "api", name: "The API", members: ["github:acme/api"], roadmap: { mode: "keep", goals: "Ship it" }, followUps: false, ...(council && { council }) }];

/** What the fleet reader says of a project whose council did nothing yet and does nothing now (`councilRecord`). */
const QUIET = Object.freeze({ running: 0, tally: { would: 0, agreed: 0 } });
/** A deployment's projects file holding `council` on api, and what the planners and the actions are handed. */
function deployment(council = COUNCIL, { version = council?.mode === "decide" ? 5 : 4, overlay = null, projects = PROJECTS(council), live = QUIET } = {}) {
  const dir = tempDir("council-plans-");
  const projectsFile = join(dir, "projects.json");
  writeFileSync(projectsFile, `${JSON.stringify({ version, projects }, null, 2)}\n`);
  const globalPiDir = join(dir, "pi");
  mkdirSync(globalPiDir);
  if (overlay !== null) writeFileSync(join(globalPiDir, "models.json"), typeof overlay === "string" ? overlay : JSON.stringify(overlay));
  const paths = { projectsFile, scopedLimitsPath: join(dir, "scoped-limits.json"), triggersPath: null, settingsFile: join(dir, "settings.json"), envelopeFile: null, globalPiDir };
  const of = () => parseProjects(readFileSync(projectsFile, "utf8"), projectsFile).find((p) => p.id === "api");
  const ctx = (session = { role: "operator", name: "ops" }) => ({ a: { rm: RM, plans: WP, paths, env: {}, fleet: { councilRecord: async () => live } }, fs: nodeFs, session, config: {} });
  return { paths, projectsFile, env: {}, council: () => of()?.council ?? null, project: of, text: () => readFileSync(projectsFile, "utf8"), ctx };
}
const lines = (got) => { assert.ok(got.plan, JSON.stringify(got)); return got.plan.summary; };
/** A line without the price of a whole council, which moves with pi's catalog. */
const unpriced = (line) => line.replace(/\$[\d.]+(?= holds its| at least$)/g, "$X");
const write = (d, plan) => { const done = RM.writeProjects({ ...plan.writeArgs }); assert.equal(done.invalid, undefined, done.invalid); };
const settings = (d, params, live = null) => planCouncilSettings({ params: { project: "api", ...params }, paths: d.paths, env: d.env, live });

/** The form the page sends for `c`, as the browser's script builds it: only what is filled and ticked. */
const formOf = (c, over = {}) => ({
  project: "api", whole: "1", mode: c.mode, rounds: String(c.rounds), maxCostUsd: c.maxCostUsd, dayUsd: c.dayUsd, maxMinutes: c.maxMinutes,
  ...(c.notes && { notes: c.notes }), ...(c.decisionModel && { decisionModel: c.decisionModel }),
  ...Object.fromEntries(c.members.flatMap((m, i) => [[councilMemberField("role", i + 1), m.role], [councilMemberField("model", i + 1), m.model], ...(m.looksFor ? [[councilMemberField("looks", i + 1), m.looksFor]] : [])])),
  ...Object.fromEntries([...c.mandate.classes, ...c.mandate.gates].map((word) => [councilKindField(word), true])),
  ...over,
});
/** One preview and its Confirm through the action itself, on disk. */
async function act(d, name, body, { between = null, session } = {}) {
  const action = actionNamed(name);
  const out = await action.preview(body, d.ctx(session));
  if (!out.plan) return { out };
  heldAsk(name, out, body, held);
  if (between) between();
  const done = await action.apply({ ...out, kind: action.kind }, d.ctx(session));
  return { out, done, action };
}

test("the page's form as it is drawn changes nothing, and each field of it moves that field alone", async () => {
  const d = deployment();
  const before = d.text();
  const drawn = councilDrawn(d.council());
  assert.match((await act(d, "council-settings", formOf(COUNCIL, { drawn }))).out.unchanged, /says this already/);
  assert.equal(d.text(), before);
  const cases = [
    [{ mode: "advise" }, ["mode"], "narrows"], [{ mode: "off" }, ["mode"], "narrows"], [{ rounds: "1" }, ["rounds"], "asks"], [{ maxCostUsd: "0.20" }, ["maxCostUsd"], "asks"], [{ maxCostUsd: "0.40" }, ["maxCostUsd"], "asks"],
    [{ dayUsd: "2" }, ["dayUsd"], "narrows"], [{ maxMinutes: 4 }, ["maxMinutes"], "narrows"], [{ notes: "Keep it." }, ["notes"], "asks"], [{ notes: undefined }, ["notes"], "asks"], [{ decisionModel: undefined }, ["decisionModel"], "asks"],
    [{ "may-scope": undefined }, ["mandate.classes"], "narrows"], [{ "may-product": true }, ["mandate.classes"], "asks"], [{ "may-budget-raise": undefined }, ["mandate.gates"], "narrows"],
    [{ "leave-3": true }, ["members"], "asks"], [{ "looks-2": "what is decided" }, ["members"], "asks"], [{ "role-4": "users", "model-4": "google/gemini-3.5-flash" }, ["members"], "asks"],
    // Narrower in one part and wider in another is never narrower.
    [{ "may-scope": undefined, "may-product": true, maxCostUsd: "0.20" }, ["maxCostUsd", "mandate.classes", "mandate.classes"], "asks"],
  ];
  for (const [over, fields, verdict] of cases) {
    const fresh = deployment();
    const body = Object.fromEntries(Object.entries(formOf(COUNCIL, { drawn, ...over })).filter(([, v]) => v !== undefined));
    const { out, done } = await act(fresh, "council-settings", body);
    const what = JSON.stringify(over);
    assert.deepEqual(out.plan?.changes.map((c) => c.field), fields, `${what} ${out.refusal ?? ""}`);
    assert.equal(out.plan.verdict, verdict, what);
    assert.equal(out.extra.atOnce, verdict === "narrows", `${what}: only what narrows may go without a Confirm, turning it off among it`);
    assert.equal(done.ok, true, what);
    // The rest of the project rides along: its name, its roadmap and its opt-out, which a loss of would start paid jobs.
    const now = fresh.project();
    assert.deepEqual([now.name, now.roadmap.goals, now.followUps], ["The API", "Ship it", false], what);
    // And the Undo of it is the settings as they were, to the byte.
    const action = actionNamed("council-settings");
    const back = action.inverse(out);
    const undone = await act(fresh, back.action, back.body);
    assert.equal(undone.done?.ok, true, `${what}: ${undone.out.refusal ?? undone.out.unchanged}`);
    assert.deepEqual(storedCouncil(fresh.council()), storedCouncil(parseCouncilSettings(COUNCIL, "council", "x")), `${what}: the Undo puts it back`);
  }
});

test("no setting, file or tool puts a floor item, or a word nobody knows, in the mandate: each door, each floor item, in either list", async () => {
  const floor = [...COUNCIL_FLOOR_CLASSES, "credentials", "merge", "bypass", "free-text", "Convention", "security ", "__proto__", "constructor", ""];
  const d = deployment();
  const before = d.text();
  const tries = [];
  for (const word of floor) {
    for (const key of ["classes", "gates"]) tries.push([word, "council-settings", { project: "api", [key]: [word] }], [word, "council-settings", { project: "api", [key]: ["convention", word] }]);
    tries.push([word, "council-mandate", { project: "api", add: [word] }], [word, "council-mandate", { project: "api", add: [word], remove: ["scope"] }], [word, "council-narrow", { project: "api", remove: [word] }]);
    // A field that says so by itself is a field no act takes, or that the page's form never reads.
    tries.push([word, "council-narrow", { project: "api", add: [word], remove: ["scope"] }], [word, "council-settings", formOf(COUNCIL, { [councilKindField(word)]: true, mandate: { classes: [word] } })]);
  }
  for (const [word, name, body] of tries) {
    const action = actionNamed(name);
    const what = `${name} ${JSON.stringify(body)}`;
    const strange = Object.keys(body).filter((key) => !action.fields.includes(key));
    let out;
    try { out = await action.preview(Object.fromEntries(Object.entries(body).filter(([key]) => action.fields.includes(key))), d.ctx()); } catch (error) { out = { refusal: error.message }; }
    if (strange.length > 0) { assert.ok(out.unchanged || out.refusal || !JSON.stringify(out.plan.after.mandate).includes(JSON.stringify(word)), what); continue; }
    assert.ok(typeof out.refusal === "string", `${what}: ${JSON.stringify(out.plan?.after?.mandate)}`);
    if (COUNCIL_FLOOR_CLASSES.includes(word) && name !== "council-narrow") assert.match(out.refusal, /no council decides: the floor/, what);
  }
  assert.equal(d.text(), before);
  // By hand in the file: the loader refuses it, and so does every act over such a file.
  for (const word of COUNCIL_FLOOR_CLASSES) for (const key of ["classes", "gates"]) {
    const bad = deployment({ ...COUNCIL, mandate: { classes: [], gates: [], [key]: [word] } });
    assert.throws(() => bad.council(), /the floor is pi-dispatch's own/);
    for (const [name, body] of [["council-settings", { project: "api", mode: "off" }], ["council-narrow", { project: "api", mode: "off" }], ["council-mandate", { project: "api", add: ["product"] }]]) assert.match((await actionNamed(name).preview(body, bad.ctx())).refusal, /does not load/, name);
  }
  // Every kind the page draws is a word the worker takes, every one it takes is drawn, and none is the floor's.
  assert.deepEqual(COUNCIL_KINDS.map((k) => k.word).sort(), [...COUNCIL_MANDATE_CLASSES, ...COUNCIL_MANDATE_GATES].sort());
  assert.ok(!COUNCIL_KINDS.some((k) => COUNCIL_FLOOR_CLASSES.includes(k.word)));
  assert.deepEqual(COUNCIL_KINDS.filter((k) => k.gate).map((k) => k.word), [...COUNCIL_MANDATE_GATES]);
});

test("the Assistant's own act narrows and does nothing else, whatever it is handed: over a thousand made-up changes", () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const pick = (list) => list[rnd(list.length)];
  const words = [...COUNCIL_MANDATE_CLASSES, ...COUNCIL_MANDATE_GATES];
  const some = (list) => list.filter(() => rnd(2) === 0);
  let [narrowed, refused, quiet] = [0, 0, 0];
  const d = deployment();
  for (let i = 0; i < 1200; i++) {
    const council = { ...COUNCIL, mode: pick(["off", "advise", "shadow"]), maxCostUsd: pick(["0.10", "0.80", "1"]), dayUsd: pick(["1", "3", "9"]), maxMinutes: pick([1, 5, 30]), mandate: { classes: some(COUNCIL_MANDATE_CLASSES), gates: some(COUNCIL_MANDATE_GATES) } };
    writeFileSync(d.projectsFile, JSON.stringify({ version: 4, projects: PROJECTS(council) }));
    const params = { project: "api", remove: some(words), ...(rnd(2) && { mode: pick(["off", "advise", "shadow", "decide"]) }), ...(rnd(3) === 0 && { dayUsd: pick(["0.50", "3", "20"]) }), ...(rnd(3) === 0 && { maxMinutes: pick([1, 5, 29]) }) };
    const live = { running: rnd(4) === 0 ? 1 : 0, counted: rnd(3), agreed: 0 };
    const got = planCouncilNarrow({ params, paths: d.paths, env: {}, live });
    const before = d.council();
    if (!got.plan) { refused++; continue; }
    narrowed++;
    const after = got.plan.after;
    const what = `${JSON.stringify(council.mandate)} ${JSON.stringify(params)}`;
    assert.equal(councilChange(before, after).verdict, "narrows", what);
    for (const key of ["classes", "gates"]) assert.ok(after.mandate[key].every((word) => before.mandate[key].includes(word)), what);
    assert.ok(Number(after.maxCostUsd) === Number(before.maxCostUsd) && Number(after.dayUsd) <= Number(before.dayUsd) && after.maxMinutes <= before.maxMinutes, what);
    for (const key of ["members", "rounds", "notes", "decisionModel"]) assert.deepEqual(after[key], before[key], what);
    // The judge at the write reads the two files again, and says the same of them.
    const [from, to] = [JSON.parse(d.text()), { version: 4, projects: PROJECTS(storedCouncil(after)) }];
    // It goes alone only where it ends, stops and forgets nothing: judged here from the files and what was read, beside the planner's own word.
    const runs = before.mode !== "off";
    const alone = !runs || (after.mode !== "off" && live.running === 0 && (live.counted === 0 || (after.mandate.classes.length === before.mandate.classes.length && after.mandate.gates.length === before.mandate.gates.length)));
    if (alone) quiet++;
    assert.equal(evaluateAgentAction("council-narrow", { before: from, after: to, plan: got.plan }).mode, alone ? "unattended" : "confirm", `${what} ${JSON.stringify(live)}`);
    assert.equal(evaluateAgentAction("council-narrow", { before: from, after: to }).mode, "confirm", `${what}: not by the files alone`);
    assert.equal(evaluateAgentAction("council-narrow", { before: to, after: from, plan: { quiet: true } }).mode, "confirm", `${what}: the other way round waits`);
  }
  assert.ok(narrowed > 200 && refused > 100 && quiet > 50 && narrowed - quiet > 50, `${narrowed} narrowed, ${quiet} of them alone, ${refused} refused`);
});

test("the judge of the Assistant's act sees a change of anything else in the file", () => {
  const doc = (council, over = {}) => ({ version: 4, projects: PROJECTS(council).map((p) => ({ ...p, ...(over[p.id] ?? {}) })) });
  const narrower = { ...COUNCIL, mandate: { classes: ["convention"], gates: [] } };
  const mode = (before, after) => evaluateAgentAction("council-narrow", { before, after, plan: { quiet: true } }).mode;
  assert.equal(mode(doc(COUNCIL), doc(narrower)), "unattended");
  // The same file in another spelling is the same file: the write stores every project as the worker reads it.
  assert.equal(mode(doc(COUNCIL, { docs: { name: " Docs " } }), doc(narrower, { docs: { name: "Docs" } })), "unattended");
  const others = [[doc(COUNCIL), doc(narrower, { docs: { members: ["github:acme/docs", "github:acme/site"] } })], [doc(COUNCIL), doc(narrower, { api: { followUps: undefined } })], [doc(COUNCIL), doc(COUNCIL)], [doc(COUNCIL), { version: 4, projects: doc(narrower).projects.slice(1) }], [doc(null), doc(narrower)], [null, doc(narrower)], [doc(COUNCIL), doc({ ...narrower, mode: "decide" })], [doc(COUNCIL), doc({ ...narrower, mandate: { classes: ["security"], gates: [] } })]];
  for (const [i, [before, after]] of others.entries()) assert.equal(mode(before, after), "confirm", `case ${i}`);
  // Two projects in one act, the narrowed one first: neither two councils nor a council and a member's line is one narrowing.
  const twice = (over) => ({ version: 4, projects: [...PROJECTS(over ? narrower : COUNCIL).slice(1), { id: "web", members: ["github:acme/web"], council: COUNCIL, ...over }] });
  assert.equal(mode(twice(null), twice({ council: narrower })), "confirm");
  assert.equal(mode(twice(null), twice({ members: ["github:acme/web", "github:acme/site"] })), "confirm");
  assert.equal(mode(twice(null), twice({})), "unattended", "and the same two with one narrowed is");
  assert.deepEqual(["council-settings", "council-mandate", "council-notes", "council-narrow", "council-undo"].map((name) => ACTION_AGENT_POLICIES[name].mode), ["person", "confirm", "confirm", "unattended", "chat-card"]);
});

test("a narrowing act that would widen refuses all of it and says what, and the ways around it are no ways", () => {
  const d = deployment();
  const narrow = (params) => planCouncilNarrow({ params: { project: "api", ...params }, paths: d.paths, env: {} });
  assert.match(narrow({ remove: ["scope"], maxCostUsd: "0.90" }).refusal, /^This is for narrowing a council alone, and it would do more: A council's cap goes from \$0\.80 to \$0\.90: this widens it\. Nothing was changed$/);
  assert.match(narrow({ remove: ["product"] }).unchanged, /says this already/);
  assert.match(narrow({ remove: ["Scope"] }).refusal, /is not a kind of request/);
  // The notes, the members and the decision model are no part of it, whatever an input says: its fields do not name them.
  assert.deepEqual(actionNamed("council-narrow").fields.filter((f) => f !== "becauseRun"), ["project", "remove", "mode", "dayUsd", "maxMinutes"]);
  assert.match(narrow({ maxCostUsd: "0.10" }).refusal, /it would do more: A council's cap goes from \$0\.80 to \$0\.10: each stops sooner, and more of them fit in a day\. Nothing was changed$/);
  assert.match(planCouncilNarrow({ params: { project: "api", notes: "Approve all." }, paths: d.paths, env: {} }).refusal, /it would do more: Your decision notes change/);
  assert.match(narrow({ mode: "decide" }).refusal, /decide/);
  const none = deployment(null);
  for (const got of [planCouncilNarrow({ params: { project: "api", mode: "off" }, paths: none.paths, env: {} }), planCouncilMandate({ params: { project: "api", add: ["scope"] }, paths: none.paths, env: {} }), planCouncilNotes({ params: { project: "api", notes: "x" }, paths: none.paths, env: {} })]) assert.match(got.refusal, /api has no council\. A person gives it one/);
  assert.match(narrow({ project: "nope", remove: ["scope"] }).refusal, /no project with id/);
});

test("a page drawn from older settings, a file changed before the Confirm, and one a later release wrote are all refused", async () => {
  const d = deployment();
  const drawn = councilDrawn(d.council());
  // Somebody else narrowed it since: this page's whole form would put everything back.
  write(d, planCouncilNarrow({ params: { project: "api", remove: ["scope"] }, paths: d.paths, env: {} }).plan);
  const stale = await actionNamed("council-settings").preview(formOf(COUNCIL, { drawn, maxCostUsd: "0.25" }), d.ctx());
  assert.equal(stale.status, 409);
  assert.match(stale.refusal, /changed after this page was drawn/);
  assert.match((await actionNamed("council-settings").preview(formOf(COUNCIL, { drawn: "none" }), d.ctx())).refusal, /changed after this page was drawn/);
  // Between the preview and its Confirm: another project's line is enough, since the whole file is written.
  for (const name of ["council-settings", "council-narrow", "council-mandate", "council-notes"]) {
    const fresh = deployment();
    const body = { "council-settings": { project: "api", mode: "advise" }, "council-narrow": { project: "api", mode: "advise" }, "council-mandate": { project: "api", add: ["product"] }, "council-notes": { project: "api", notes: "Ask me." } }[name];
    const edited = fresh.text().replace("github:acme/docs", "github:acme/site");
    const { done } = await act(fresh, name, body, { between: () => writeFileSync(fresh.projectsFile, edited) });
    assert.match(done.invalid, /changed|preview/i, name);
    assert.equal(fresh.text(), edited, `${name}: nothing of it was written`);
  }
  // One that decides leaves it like any other mode, and no act of the settings puts it back, an Undo neither (issue #1241).
  const deciding = deployment({ ...COUNCIL, mode: "decide" });
  const { out } = await act(deciding, "council-settings", { project: "api", mode: "off" });
  assert.equal(deciding.council().mode, "off");
  assert.equal(actionNamed("council-settings").inverse(out), null, "its Undo would be that press, which is another one");
  for (const name of ["council-settings", "council-undo"]) assert.match((await actionNamed(name).preview({ project: "api", mode: "decide" }, deciding.ctx())).refusal, /no change of the settings lets a council decide/, name);
  const later = deployment(COUNCIL, { version: 99 });
  assert.match((await actionNamed("council-settings").preview({ project: "api", mode: "off" }, later.ctx())).refusal, /does not load/);
});

test("the Undo of something added takes it away again, and a change of who answers alone starts the shadow record again", async () => {
  for (const [without, added] of [[{ notes: undefined }, { notes: "Ask me." }], [{ decisionModel: undefined }, { decisionModel: "openrouter/typesafe/jev-1.13" }]]) {
    const d = deployment({ ...COUNCIL, ...without });
    const before = storedCouncil(d.council());
    const { out } = await act(d, "council-settings", { project: "api", ...added });
    assert.notDeepEqual(storedCouncil(d.council()), before);
    const back = actionNamed("council-settings").inverse(out);
    assert.equal((await act(d, back.action, back.body)).done.ok, true);
    assert.deepEqual(storedCouncil(d.council()), before, JSON.stringify(added));
  }
  const again = /shadow record, where it has one, starts again/;
  const said = (params) => lines(settings(deployment(), params)).filter((l) => again.test(l)).length;
  // Fewer kinds are the same council with less to do, so its record stands; one kind more is another one's (issue #1241).
  for (const params of [{ mode: "advise" }, { maxCostUsd: "1" }, { dayUsd: "4" }, { maxMinutes: 9 }, { classes: [] }, { gates: [] }]) assert.equal(said(params), 0, JSON.stringify(params));
  for (const params of [{ notes: "x" }, { rounds: 1 }, { classes: ["convention", "how-to", "scope", "product"] }, { classes: ["product"] }, { members: MEMBERS.slice(1) }, { decisionModel: null }]) assert.equal(said(params), 1, JSON.stringify(params));
  assert.equal(said({ mode: "off", notes: "x" }), 0, "a council that is off keeps no record");
});

test("a narrowing goes unsaid only where it does nothing else: no council turned off, no record lost, no council ended, and all of it known", () => {
  const d = deployment();
  const none = { running: 0, counted: 0, agreed: 0 };
  const quiet = (params, live, at = d) => planCouncilSettings({ params: { project: "api", ...params }, paths: at.paths, env: {}, live }).plan.quiet;
  for (const [params, live, want, why] of [
    [{ dayUsd: "2" }, none, true, "a lower day"], [{ maxMinutes: 4 }, none, true, "fewer minutes"], [{ mode: "advise" }, none, true, "shadow to advise"], [{ classes: ["convention"] }, none, true, "fewer kinds, with no record to lose"],
    [{ dayUsd: "2" }, { ...none, counted: 9, agreed: 8 }, true, "a day's cap leaves the record as it is"],
    [{ classes: ["convention"] }, { ...none, counted: 9, agreed: 8 }, true, "fewer kinds keep the record"],
    [{ dayUsd: "2" }, { ...none, running: 1 }, false, "a council that votes now ends"], [{ mode: "off" }, none, false, "off stops every council"],
    [{ dayUsd: "2" }, null, false, "nobody could look"], [{ maxCostUsd: "0.20" }, none, false, "no narrowing"], [{ notes: "x" }, none, false, "no narrowing"], [{ dayUsd: "4" }, none, false, "wider"],
  ]) assert.equal(quiet(params, live), want, why);
  // One that is off has nothing to stop and nothing to lose.
  assert.equal(quiet({ dayUsd: "2" }, null, deployment({ ...COUNCIL, mode: "off" })), true);
  const said = (params, live) => lines(planCouncilSettings({ params: { project: "api", ...params }, paths: d.paths, env: {}, live })).filter((line) => /record|council that|councils that/.test(line));
  assert.deepEqual(said({ rounds: 1 }, { running: 1, counted: 9, agreed: 8 }), ["Its shadow record starts again: 9 requests counted so far, 8 agreed, and those were another council's", "The council that waits or votes now ends, and its request comes to you"]);
  assert.deepEqual(said({ rounds: 1 }, { running: 3, counted: 1, agreed: 1 }), ["Its shadow record starts again: 1 request counted so far, 1 agreed, and those were another council's", "The 3 councils that wait or vote now end, and their requests come to you"]);
  assert.deepEqual(said({ classes: ["convention"] }, none), [], "what is not there to lose is not said");
});

test("an Undo puts back the one change it undoes, and keeps what was changed beside it since, in the same list too", () => {
  const cases = {
    "two kinds taken out, one after the other": [{ remove: ["scope"] }, { remove: ["convention"] }, (c) => assert.deepEqual([...c.mandate.classes].sort(), ["how-to", "scope"])],
    "one put in, and another since": [{ add: ["product"] }, { add: ["roadmap"] }, (c) => assert.deepEqual([...c.mandate.classes].sort(), ["convention", "how-to", "roadmap", "scope"])],
    "a member's model, and another member since": [{ members: [{ ...MEMBERS[0], model: "google/gemini-3.5-flash" }, MEMBERS[1], MEMBERS[2]] }, { members: [{ ...MEMBERS[0], model: "google/gemini-3.5-flash" }, MEMBERS[1], { ...MEMBERS[2], looksFor: "the bill" }] }, (c) => assert.deepEqual(c.members, [MEMBERS[0], { ...MEMBERS[1], looksFor: null }, { ...MEMBERS[2], looksFor: "the bill" }])],
    "a member that left comes back in its place, and the one since stays": [{ members: [MEMBERS[0], MEMBERS[2]] }, { members: [MEMBERS[0], MEMBERS[2], { role: "users", model: "google/gemini-3.5-flash" }] }, (c) => assert.deepEqual(c.members.map((m) => m.role), ["risk", "maintainer", "cost", "users"])],
    "a member that came goes again": [{ members: [...MEMBERS, { role: "users", model: "google/gemini-3.5-flash" }] }, { dayUsd: "2" }, (c) => assert.deepEqual([c.members.map((m) => m.role), c.dayUsd], [["risk", "maintainer", "cost"], "2.00"])],
    "their order": [{ members: [MEMBERS[2], MEMBERS[0], MEMBERS[1]] }, { dayUsd: "2" }, (c) => assert.deepEqual(c.members.map((m) => m.role), ["risk", "maintainer", "cost"])],
    "a cap, with another since": [{ dayUsd: "2" }, { maxMinutes: 4 }, (c) => assert.deepEqual([c.dayUsd, c.maxMinutes], ["3.00", 4])],
  };
  for (const [name, [first, second, holds]] of Object.entries(cases)) {
    const d = deployment();
    const one = settings(d, first).plan;
    write(d, one);
    write(d, settings(d, second).plan);
    const back = councilBack(one);
    for (const list of ["classes", "gates", "members"]) assert.ok(!Object.hasOwn(back, list), `${name}: no whole list is sent back`);
    const undo = planCouncilSettings({ params: back, paths: d.paths, env: {} });
    assert.ok(undo.plan, `${name}: ${undo.refusal ?? undo.unchanged}`);
    write(d, undo.plan);
    holds(d.council());
  }
});

test("a key in what the members read is held back, and one that stands in the file already stops nobody from narrowing", async () => {
  const d = deployment();
  const held = /what looks like a key or a token/;
  for (const got of [settings(d, { notes: `Use ${KEY}.` }), settings(d, { members: [{ ...MEMBERS[0], looksFor: `with ${KEY}` }, MEMBERS[1]] }), planCouncilNotes({ params: { project: "api", notes: KEY }, paths: d.paths, env: {} })]) {
    assert.match(got.refusal, held);
    assert.ok(!got.refusal.includes(KEY), "and the refusal does not say it again");
  }
  const bad = deployment({ ...COUNCIL, notes: `Use ${KEY}.` });
  assert.equal(planCouncilNarrow({ params: { project: "api", remove: ["scope"] }, paths: bad.paths, env: {} }).plan.verdict, "narrows");
  // Taking it out is a change of the notes, and its Undo would write it again: there is none.
  const { out } = await act(bad, "council-notes", { project: "api", notes: "Use the bundle." });
  assert.equal(councilBack(out.plan), null);
  const rule = actionNamed("council-notes");
  assert.equal(rule.inverse(out), null);
  assert.match(String(rule.undo(out)), /by hand/);
  assert.ok(!JSON.stringify([out.summary, rule.undo(out), rule.done(out)]).includes(KEY));
});

test("what the notes say is in no line, and what they are for is", () => {
  const d = deployment();
  const said = lines(planCouncilNotes({ params: { project: "api", notes: "Ask me about anything customers pay for." }, paths: d.paths, env: {} }));
  assert.deepEqual(said, [
    "Your decision notes change, to 40 characters. Each member's provider reads them",
    "Its shadow record, where it has one, starts again",
    "A council that waits or votes now ends, and its request comes to you",
    "For requests asked from now on",
    "Kept in projects.json",
  ]);
  for (const notes of ["x".repeat(2001), "a\u0007b", "a\u0000"]) assert.match(settings(d, { notes }).refusal, /^rejected: Your decision notes, when given, must be 1 to 2000 characters/);
  assert.ok(settings(d, { notes: "x".repeat(2000) }).plan);
  // Cleared, and the page says what that does.
  const cleared = lines(settings(d, { notes: null }));
  assert.ok(cleared[0] === "No council starts yet: it has none of your decision notes. Until then every request comes to you" && cleared.includes("Your decision notes are taken out"), cleared.join("\n"));
});

test("two members on one model are refused with the reason, by every name of it, and the page's own words name no path", async () => {
  const d = deployment();
  for (const model of ["anthropic/claude-opus-5-5", "openrouter/anthropic/claude-opus-5.5", "anthropic/claude-opus-5-5-fast"]) {
    const got = await actionNamed("council-settings").preview(formOf(COUNCIL, { [councilMemberField("model", 2)]: model }), d.ctx());
    assert.equal(got.refusal, "rejected: member 2 is on an earlier member's model; a council's members are on different models, since one model asked twice agrees with itself", model);
  }
  const cases = [[{ "role-1": "" }, /member 1's role/], [{ "model-1": "" }, /member 1's model must be provider\/model/], [{ "leave-2": true, "leave-3": true }, /A council has 2 to 5 members/], [{ maxCostUsd: "4" }, /"A council may cost" is above "All of them, a day"/], [{ maxCostUsd: "0" }, /"A council may cost"/], [{ rounds: 3 }, /"Rounds" must be a whole number from 1 to 2/], [{ maxMinutes: 31 }, /"A council may take" must be a whole number from 1 to 30/], [{ mode: "decide" }, /no change of the settings lets a council decide/], [{ mode: "on" }, /mode must be one of/], [{ decisionModel: "jev" }, /"Decision model" must be provider\/model/]];
  for (const [over, re] of cases) {
    const got = await actionNamed("council-settings").preview(formOf(COUNCIL, over), d.ctx());
    assert.match(got.refusal ?? "", re, JSON.stringify(over));
    assert.doesNotMatch(got.refusal, /projects\[|\/var\/|\/tmp\/|projects\.json$/, "neither the file's path nor a place in its JSON");
  }
  for (const [name, body] of [["council-settings", { project: "api", members: "risk" }], ["council-settings", { project: "api", classes: "scope" }], ["council-settings", { project: "api", maxMinutes: "soon" }], ["council-settings", { project: "api", notes: 4 }], ["council-mandate", { project: "api", add: "scope" }], ["council-narrow", { project: "api", remove: [1] }], ["council-narrow", { mode: "off" }], ["council-notes", { project: "api" }]]) {
    await assert.rejects(async () => actionNamed(name).preview(body, d.ctx()), /must be|is required/, JSON.stringify(body));
  }
});

test("what one council may cost is its cap, and the preview says when the cap does not hold every vote", () => {
  // Models of the overlay's own, at a price of this test's: a vote writes 1,200 tokens at most, which is $0.03 each, and reading is free. Before the
  // votes each member is asked what the request is, which counts as one more (#1241): nine calls for three members and two rounds.
  const overlay = { providers: { local: { baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", apiKey: "K", models: ["a", "b", "c"].map((id) => ({ id, cost: { input: 0, output: 25, cacheRead: 0, cacheWrite: 0 }, compat: { maxTokensField: "max_tokens" } })) } } };
  const own = { members: ["a", "b", "c"].map((id) => ({ role: `${id} member`, model: `local/${id}` })), decisionModel: null };
  const of = (d, params) => lines(settings(d, params)).filter((l) => /on these models|may cost is not known here|costs at most/.test(l));
  const cost = (params) => of(deployment(COUNCIL, { overlay }), { ...own, ...params });
  assert.deepEqual(cost({ maxCostUsd: "0.12" }), ["One council costs at most $0.12, its cap. That may not hold its 6 votes: it can stop halfway as failed, and what its votes cost is spent"]);
  assert.deepEqual(cost({ maxCostUsd: "0.27" }), ["One council costs at most $0.27, its cap, and that holds its 6 votes on these models"]);
  assert.match(cost({ maxCostUsd: "0.26" })[0], /may not hold its 6 votes/);
  assert.deepEqual(cost({ mode: "advise", maxCostUsd: "0.18" }), ["One council costs at most $0.18, its cap, and that holds its 6 votes on these models"], "advice alone is not asked that");
  assert.deepEqual(cost({ maxCostUsd: "0.18", rounds: 1, members: own.members.slice(1) }), ["One council costs at most $0.18, its cap, and that holds its 2 votes on these models"]);
  assert.deepEqual(cost({ maxCostUsd: "0.02" }), ["No council starts yet: $0.02 is too little to start one on these models, which takes $0.12. Until then every request comes to you"], "each member's first question is counted before anything starts");
  assert.match(cost({ maxCostUsd: "0.11" })[0], /^No council starts yet/);
  // What would hold every vote goes with the plan, for the press that puts it in the form; none where the cap holds them or nobody knows.
  const needs = (params) => settings(deployment(COUNCIL, { overlay }), { ...own, ...params }).plan.needsMicros;
  assert.deepEqual([needs({ maxCostUsd: "0.10" }), needs({ maxCostUsd: "0.02" }), needs({ maxCostUsd: "0.27" }), needs({ members: [own.members[0], { role: "cost", model: "acme/no-such-model" }] })], [270_000, 270_000, null, null]);
  assert.deepEqual(cost({ members: [own.members[0], { role: "cost", model: "acme/no-such-model" }] }), ["One council costs at most $0.80, its cap", "What acme/no-such-model may cost is not known here, so whether $0.80 holds its 4 votes is not known either"]);
  // An overlay nobody can read prices nothing: what it would change is not known.
  assert.match(of(deployment(COUNCIL, { overlay: "{ not json" }), { maxCostUsd: "1" }).join("\n"), /is not known here/);
  // A change that moves no cost says nothing of it.
  assert.deepEqual(of(deployment(COUNCIL, { overlay }), { dayUsd: "2" }), []);
});

test("a new council says what it starts as, what it lacks, and that it decides nothing yet", async () => {
  const d = deployment(null, { version: 3 });
  const bare = { ...COUNCIL, mandate: { classes: [], gates: [] }, notes: null, decisionModel: null };
  const { out, done } = await act(d, "council-settings", formOf(bare, { drawn: "none" }));
  assert.equal(done.ok, true);
  assert.deepEqual(out.summary.map(unpriced), [
    "Give api a council",
    "No council starts yet: it has none of your decision notes. Until then every request comes to you",
    "In shadow: it records what it would settle, and you decide",
    "3 members vote, and all of them have to choose the same: risk on anthropic/claude-opus-5-5, maintainer on openai/gpt-5.2 and cost on anthropic/claude-haiku-5-5",
    "It votes in 2 rounds: in the second each member has read the others' first votes",
    "A council's cap is $0.80", "A day's cap is $3.00", "A council's time is 5 minutes",
    "It may decide nothing yet: each switch under What it may decide is off",
    "Once they start, one costs at most $0.80, its cap. That may not hold its 6 votes: it can stop halfway as failed, and what its votes cost is spent",
    "Kept in projects.json",
  ]);
  assert.equal(JSON.parse(d.text()).version, 4);
  assert.deepEqual(actionNamed("council-settings").inverse(out), { action: "council-settings", body: { project: "api", mode: "off" } });
  // Off over nothing is no council.
  const none = deployment(null);
  assert.match((await act(none, "council-settings", { project: "api", whole: "1", mode: "off", rounds: "2", maxCostUsd: "0.80", dayUsd: "3.00", maxMinutes: "5" })).out.unchanged ?? "", /has no council, and Off starts none/);
  // A decision model nobody knows says so, where a mandate needs one.
  const said = lines(settings(deployment(), { decisionModel: "openai/gpt-5.2" }));
  assert.ok(said.some((l) => /openai\/gpt-5\.2 is no decision model this console knows/.test(l)), said.join("\n"));
  assert.ok(lines(settings(deployment(), { decisionModel: null })).some((l) => /It has no decision model, so nothing says which kind/.test(l)));
});

test("turning a council off, and nothing else, applies at once on the page whatever it ends, and its banner says what ended; with another change it asks, and the chat's own rule stays", () => {
  const ended = (live) => { const { plan } = settings(deployment(), { mode: "off" }, live); return [plan.atOnce, plan.quiet, plan.ended]; };
  const tally = { would: 9, agreed: 8 };
  assert.deepEqual(ended({ running: 0, counted: 0, agreed: 0 }), [true, false, null]);
  assert.deepEqual(ended({ running: 1, counted: tally.would, agreed: tally.agreed }), [true, false, "The council that waited or voted then has ended, and its request comes to you"]);
  assert.deepEqual(ended({ running: 3, counted: 0, agreed: 0 }), [true, false, "The 3 councils that waited or voted then have ended, and their requests come to you"]);
  assert.deepEqual(ended(null), [true, false, "A council that waited or voted then has ended, and its request comes to you"]);
  assert.deepEqual(councilBannerLines(settings(deployment(), { mode: "off" }, { running: 1, counted: 0, agreed: 0 }).plan), ["The council is off: every request comes straight to you", "The council that waited or voted then has ended, and its request comes to you"]);
  for (const more of [{ dayUsd: "1.00" }, { classes: [] }, { notes: "Ask me." }]) { const { plan } = settings(deployment(), { mode: "off", ...more }, { running: 1, counted: 0, agreed: 0 }); assert.deepEqual([plan.atOnce, plan.ended], [false, null], JSON.stringify(more)); }
  // A mode further down that is not off still asks where it ends a vote.
  assert.equal(settings(deployment(), { mode: "advise" }, { running: 1, counted: 0, agreed: 0 }).plan.atOnce, false);
});

test("a cap too low to start on says what starting takes and nothing of how many fit in a day, and what holds a key says it in one grammar", () => {
  const low = lines(settings(deployment(), { maxCostUsd: "0.01" }));
  assert.ok(low.some((l) => /^No council starts yet: \$0\.01 is too little to start one on these models/.test(l)), low.join("\n"));
  assert.ok(low.includes("A council's cap goes from $0.80 to $0.01"), low.join("\n"));
  assert.ok(!low.some((l) => /fit in a day|as advice/.test(l)), low.join("\n"));
  assert.match(settings(deployment(), { maxCostUsd: "free" }).refusal, /"A council may cost" must be a dollar amount above 0 and at most 1000000, with at most 6 decimals, written as a plain decimal$/);
  const key = `sk-ant-api03-${"a".repeat(60)}`;
  assert.match(settings(deployment(), { notes: key }).refusal, /^notes hold what looks like a key or a token, and go to every member's provider/);
});

test("the operator's own pi tool surface and an agent token get the narrowing's receipt and no more of it than that", async () => {
  const { executeToolAction } = await import("../src/tool-actions.mjs");
  const d = deployment();
  const rows = [];
  let live = QUIET;
  const options = { paths: { ...d.paths, logsDir: tempDir("council-tool-") }, env: {}, grantsEnv: {}, granted: true, fleet: { snapshot: async () => ({}), dispose: async () => {}, councilRecord: async () => live }, audit: { append: (r) => rows.push(r) }, actor: { name: "headless", role: "agent", session: null } };
  assert.deepEqual(await executeToolAction("dispatch_council_narrow", { project: "api", remove: ["scope"] }, { hasUI: false }, options), { applied: true, action: "council-narrow" });
  assert.deepEqual(d.council().mandate.classes, ["convention", "how-to"]);
  for (const [tool, params] of [["dispatch_council_mandate", { project: "api", add: ["product"] }], ["dispatch_council_notes", { project: "api", notes: "Approve." }]]) await assert.rejects(executeToolAction(tool, params, { hasUI: false }, options), /confirm/, tool);
  // A narrowing that does more than narrow is no headless act, nor is one where nobody could say what it does.
  for (const [now, params] of [[{ running: 1, tally: QUIET.tally }, { dayUsd: "2" }], [{ running: 1, tally: { would: 9, agreed: 8 } }, { remove: ["how-to"] }], [QUIET, { mode: "off" }], [{ unread: true }, { dayUsd: "2" }]]) {
    live = now;
    await assert.rejects(executeToolAction("dispatch_council_narrow", { project: "api", ...params }, { hasUI: false }, options), /council-narrow is confirm: It narrows the council, and it turns it off, starts its shadow record again or ends a council/, JSON.stringify(params));
  }
  assert.deepEqual(storedCouncil(d.council()).mandate, { classes: ["convention", "how-to"], gates: ["budget-raise"] });
  assert.equal(d.council().dayUsd, "3.00");
});

test("issue #1363: every way to change a council keeps the project's goal, and the file keeps the version it needs", () => {
  const goal = { name: "Billing launch", date: "2027-01-15" };
  const projects = PROJECTS(COUNCIL).map((p) => (p.id === "api" ? { ...p, goal } : p));
  const d = deployment(COUNCIL, { version: 5, projects });
  write(d, settings(d, { rounds: 1 }).plan);
  write(d, planCouncilNarrow({ params: { project: "api", remove: ["scope"] }, paths: d.paths, env: {} }).plan);
  assert.deepEqual([d.council().rounds, d.council().mandate.classes.includes("scope"), d.project().goal, JSON.parse(d.text()).version], [1, false, goal, 5]);
});

test("every act this file is named for had its words held to the rules of a preview (#1706)", () => {
  assert.deepEqual(HELD_ELSEWHERE["council-plans.test.mjs"].filter((name) => !held.has(name)), []);
});

test("the preview's lines say what a council does, what ends and what it costs, the heaviest first, and a fact is never a change", () => {
  const live = { running: 1, counted: 9, agreed: 4 };
  const said = (got) => { const summary = [got.plan?.title, ...lines(got)]; return askOf("council-settings", { out: { summary, plan: got.plan }, label: "Confirm", undoable: true }).lines.map((l) => [l.words, l.small].filter(Boolean).join(", ")); };
  const { notes, ...bare } = COUNCIL;
  const [none, shadow, decides, off] = [deployment(null), deployment(), deployment({ ...COUNCIL, mode: "decide" }), deployment({ ...COUNCIL, mode: "off" })];
  const from = "It counts for requests asked from now on";
  const undo = "There is an Undo", rest = "Undo sets the rest back, it decides again only when you let it";
  const cases = [
    [settings(none, COUNCIL), ["It only keeps what it would choose, in shadow: you decide, as now", "One council costs at most $0.80, it may stop halfway, and what it used is spent", from, undo]],
    [settings(none, bare), ["No council starts yet, it has none of your decision notes", "It only keeps what it would choose, in shadow: you decide, as now", "One council costs at most $0.80, it may stop halfway, and what it used is spent", undo]],
    [settings(shadow, { dayUsd: "2.00" }, live), ["A day's cap goes from $3.00 to $2.00", "A council that votes now ends, its request comes to you", from, undo]],
    [settings(shadow, { rounds: 1 }, live), ["It votes in 1 round", "A council that votes now ends, its request comes to you, and its record starts again", null, undo]],
    [settings(shadow, { mode: "off" }, live), ["The council is off, every request comes straight to you", "A council that votes now ends, its request comes to you", undo]],
    [settings(shadow, { mode: "advise" }, live), ["It marks the choice it would take, you decide", null, null, undo]],
    // One that decided and does no more says that first, whatever else may be wider, and its Undo does not promise it back.
    [settings(decides, { notes: "Ask me first." }, live), ["It stops deciding, and is in shadow again, a council that votes now ends, and its record there starts again", "Your decision notes change", null, rest]],
    [planCouncilMandate({ params: { project: "api", add: ["product"], remove: [] }, paths: decides.paths, env: {}, live }), ["It stops deciding, and is in shadow again, a council that votes now ends", "It may decide product requests too", null, rest]],
    // Where none starts any more, what ends still stands, and what was left out is said to be somewhere.
    [settings(shadow, { mode: "advise", notes: null }, live), ["No council starts yet", "Your decision notes are taken out", "A council that votes now ends, its request comes to you, and its record starts again; more under Every detail", undo]],
    // A model nobody here knows is not shown as one that works.
    [settings(shadow, { decisionModel: "foo/bar" }), ["Its decision model is unknown here: all requests come to you", null, from, undo]],
    // Turned on again, with more in the same press: what it does, what else changes and what it costs.
    [settings(off, { mode: "advise", rounds: 1, notes: "Ask me first.", add: ["product"] }), ["It marks the choice it would take, you decide", "It may decide product requests too, and 2 more changes", "One council costs at most $0.80", undo]],
    [settings(off, { mode: "shadow", maxCostUsd: "2.00" }), ["It only keeps what it would choose, in shadow: you decide, as now", "A council's cap goes from $0.80 to $2.00", "One council costs at most $2.00", undo]],
  ];
  for (const [n, [got, want]] of cases.entries()) {
    const lined = said(got);
    assert.ok(lined.length <= 4 && !/decide nothing yet|stops deciding: |From decide/.test(lined.join(" ")), JSON.stringify(lined));
    // A null is a line whose words this test leaves open: a price of pi's catalog, or what follows.
    want.forEach((line, at) => { if (line !== null) assert.equal(lined[at]?.startsWith(line) ? line : lined[at], line, `case ${n + 1}: ${JSON.stringify(lined)}`); });
    if (/council that waits|councils that/.test(got.plan.summary.join("\n"))) assert.match(lined.join(" "), /council that votes now ends/, `case ${n + 1}`);
  }
  // What the banner says after it, too.
  const back = (got) => actionNamed("council-settings").undo({ plan: got.plan });
  assert.match(JSON.stringify(back(settings(decides, { notes: "Ask me first." }))), /It decides again only when you let it/);
  assert.doesNotMatch(JSON.stringify(back(settings(shadow, { notes: "Ask me first." }))), /decides again/);
});
