import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { RESIDENTS_FILE, RESIDENTS_READ } from "./helpers/residents-goldens.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { actionNamed } from "../src/console/actions.mjs";
import { stateOf } from "../src/console/live.mjs";
import { capacityMemory } from "../src/console/panels/capacity-pulse.mjs";
import { OVERVIEW_RESIDENTS_MAX, OVERVIEW_RESIDENTS_UNASKED_TEXT, OVERVIEW_RESIDENTS_UNKNOWN_TEXT, RESIDENT_REFUSAL_FIX, RESIDENT_STATE_MEANING, crashLoopText, modelsLine, overviewResidentOrder, overviewResidentsView, residentAudit, residentEntry, residentFeed, residentGets, residentGroups, residentLivingPage, residentMore, residentNeeds, residentPagesCard, residentSegments, residentStatus, residentsList, residentsNeeds, residentsStates, residentsSummary, settledWords } from "../src/console/panels/residents.mjs";
import { assembleInsightsView } from "../src/insights-assembly.mjs";
import { RESIDENT_RUN_CHECKS_MAX, loadPageData, pagePanels, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { executeToolAction } from "../src/tool-actions.mjs";
import { RESIDENT_EGRESS_UNREAD_NEED_MS, RESIDENT_NEED_KINDS, RESIDENT_PAGE_STALE_MS, agentResidents, killSwitchOver, makeResidentsService, readResidentLivingPage, readResidentLocal, readResidentQuestions, readResidentsView, residentAsks, residentPageQuestionsView, residentQuestionStateText, residentEntryText, residentFilesHost, residentLastSaid, residentPageHeadFor, residentPageState, residentPageView, residentPagesOf, residentPagesView, residentsForRole, residentsNeedingAPerson, residentsSwitchLines, residentsSwitchNote } from "../src/residents-view.mjs";
import { judgeResidentPage } from "../../worker/src/resident-page.mjs";
import { keepResidentPages } from "../../worker/src/resident-pages.mjs";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { RESIDENT_REFUSAL_REASONS, readResidentPauses, setResidentPaused } from "@edgehero/pi-dispatch/resident-view";

// Residents in the console (issue #1136, INT-CONSOLE-STATE-API "Residents and the lifecycle feed"): the state's
// `residents` field and its unknown case, what each role and an agent may read of it, the two pages, and the two tools.

const MIN = 60_000;
const deployment = (file = RESIDENTS_FILE) => {
  const dir = tempDir("console-residents-");
  const triggersPath = join(dir, "triggers.json");
  writeFileSync(triggersPath, `${JSON.stringify(file, null, 2)}\n`);
  return { dir, triggersPath, logsDir: join(dir, "logs"), pauseWindowsPath: join(dir, "pause-windows.json") };
};
/** The private facts of the fixture's block: none of them may reach an agent, and no path reaches `/api/state`. */
const PRIVATE = ["Reads new issues", "Labels the issues", "/srv/residents", "/srv/exchange", "api.github.com", "OPENROUTER_API_KEY", "OPENAI_API_KEY", "acme-labeler-app", "op://", "ghcr.io/acme/residents", "/triage"];

test("the state's residents: no block reads nothing from Valkey; a block is joined with the worker's reads, name by name (#1136)", async () => {
  let asked = 0;
  const none = await readResidentsView({ triggersPath: deployment({ version: 14, triggers: [], residents: {} }).triggersPath, redis: {}, read: async () => (asked++, RESIDENTS_READ) });
  assert.deepEqual(none, { state: "none", rows: [], unreadable: null });
  const absent = await readResidentsView({ triggersPath: join(tempDir("console-residents-none-"), "triggers.json"), redis: {}, read: async () => (asked++, RESIDENTS_READ) });
  assert.equal(absent.state, "none", "a missing file declares no resident");
  assert.equal(asked, 0, "no block, no Valkey read");
  const seen = [];
  const read = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async (_redis, names, opts) => (seen.push({ names, spendFor: opts.spendFor }), RESIDENTS_READ) });
  assert.deepEqual(seen, [{ names: ["triage", "labeler"], spendFor: ["triage"] }], "one read, the model side's spend asked for");
  assert.equal(read.state, "read");
  assert.equal(read.unreadable, null);
  assert.deepEqual(read.rows.map((r) => [r.name, r.entry.side, r.status.state, r.entry.worker]), [["triage", "model", "running", "build3"], ["labeler", "writer", "running", "build3"]]);
  assert.deepEqual(read.rows[0].entry.models, [{ ref: "openrouter/nace-ai/drex-max", decision: true }, { ref: "openai/gpt-5", decision: false }], "a classifier is marked a decision model");
  const unreadable = await readResidentsView({ triggersPath: deployment({ version: 99, triggers: [] }).triggersPath, redis: {}, read: async () => RESIDENTS_READ });
  assert.equal(unreadable.state, "file-invalid", "a file the loader refuses is not a deployment without residents");
});

test("the state's residents when Valkey does not answer: every row it did not read is unknown, never not started and never an empty list (#1136)", async () => {
  const { triggersPath } = deployment();
  const hung = await readResidentsView({ triggersPath, redis: {}, totalMs: 20, read: () => new Promise(() => {}) });
  assert.equal(hung.unreadable, "ETIMEDOUT");
  assert.deepEqual(hung.rows.map((r) => r.name), ["triage", "labeler"], "the rows the file declares, not an empty list");
  for (const role of ["operator", "viewer"]) {
    const doc = stateOf({ residents: hung }, role, { now: NOW }).residents;
    assert.equal(doc.unknown, true);
    assert.deepEqual(doc.rows.map((r) => r.state), ["unknown", "unknown"], role);
  }
  // Valkey answered and holds no status: its worker has not reported it in the last day.
  const quiet = await readResidentsView({ triggersPath, redis: {}, read: async (_r, names) => ({ residents: names.map((name) => ({ name, paused: null, status: null, lease: null, segments: [] })), unreadable: null }) });
  assert.deepEqual(stateOf({ residents: quiet }, "viewer", { now: NOW }).residents.rows.map((r) => r.state), ["not-started", "not-started"]);
  assert.deepEqual(stateOf({}, "viewer", { now: NOW }).residents, { state: "none", unknown: false, rows: [] }, "a snapshot that carries none says none");
});

test("/api/state's residents by role: an operator's carry credential names, egress and reasons; a viewer's none; neither a path (#1136)", async () => {
  const view = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => RESIDENTS_READ });
  const op = stateOf({ residents: view }, "operator", { now: NOW }).residents.rows;
  const viewer = stateOf({ residents: view }, "viewer", { now: NOW }).residents.rows;
  assert.deepEqual(op[0].credentials, ["OPENAI_API_KEY", "OPENROUTER_API_KEY"]);
  assert.deepEqual(op[1].egress, ["api.github.com"]);
  assert.equal(op[1].forge.profile, "acme-labeler-app");
  assert.deepEqual(op[0].spend, { day: "2026-10-08", holdMicros: 4_000_000, settledMicros: 3_890_000, heldMicros: 0, spent: true });
  assert.deepEqual(op[0].segments[0], { segment: 41, host: "build3", startedAt: "2026-10-08T06:39:13.000Z", endedAt: "2026-10-08T14:52:08.000Z", reason: "hold-spent", reservedMicros: 3_160_000, settledMicros: 3_050_000, basis: "per-call" });
  for (const row of viewer) for (const key of ["credentials", "egress", "reason"]) assert.equal(row[key], undefined, `a viewer reads no ${key}`);
  assert.deepEqual(viewer[1].forge, { host: "github.com" }, "a viewer sees a writer's forge, not its profile");
  for (const text of [JSON.stringify(op), JSON.stringify(viewer)]) for (const path of ["/srv/residents", "/srv/exchange"]) assert.ok(!text.includes(path), `no path: ${path}`);
});

test("an agent's residents: ids, times, counts and closed words only; purpose, entry, paths, egress hosts and credential names never (#1136)", async () => {
  const view = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => ({ ...RESIDENTS_READ, residents: [{ ...RESIDENTS_READ.residents[0], status: { ...RESIDENTS_READ.residents[0].status, state: "refused", reason: "image-capability" }, paused: { by: "ops", at: "2026-10-08T15:00:00.000Z", kind: "person" } }, RESIDENTS_READ.residents[1]] }) });
  const fromState = stateOf({ residents: view }, "agent", { now: NOW }).residents;
  const fromPage = agentReadProjection({ snapshot: { residents: view } }).snapshot.residents;
  for (const got of [fromState, fromPage, agentResidents(view)]) {
    const text = JSON.stringify(got);
    for (const secret of PRIVATE) assert.ok(!text.includes(secret), `${secret} never reaches an agent: ${text}`);
    assert.ok(!text.includes("\"by\""), "nor who paused it");
    assert.equal(got.rows[0].name, "triage");
    assert.equal(got.rows[0].state, "refused");
    assert.equal(got.rows[0].reason, "image-capability", "a closed reason is an agent's to read");
    assert.deepEqual(got.rows[0].paused, { kind: "person", at: "2026-10-08T15:00:00.000Z" });
    assert.deepEqual(got.rows[0].models, [{ ref: "openrouter/nace-ai/drex-max", decision: true }, { ref: "openai/gpt-5", decision: false }]);
    assert.deepEqual(got.rows[1].exchange, { with: "triage" });
  }
  // A reason that is no closed word of the residents' never passes.
  assert.equal(agentResidents({ state: "read", rows: [{ name: "x1", state: "refused", reason: "the disk at /srv is full" }] }).rows[0].reason, null);
});

test("a resident whose grant a check found not holding: every role reads since when and whether the proxy stayed; why is an operator's and an agent's closed words; a row without it reads none (#1152)", async () => {
  const lost = { at: "2026-10-08T15:37:38.000Z", why: "grant-unreadable", detach: "blocked" };
  const read = { ...RESIDENTS_READ, residents: [RESIDENTS_READ.residents[0], { ...RESIDENTS_READ.residents[1], status: { ...RESIDENTS_READ.residents[1].status, egress: { lost } } }] };
  const view = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => read });
  const op = stateOf({ residents: view }, "operator", { now: NOW }).residents.rows;
  const viewer = stateOf({ residents: view }, "viewer", { now: NOW }).residents.rows;
  assert.deepEqual(op[1].egressLost, { at: lost.at, stayed: true, why: "grant-unreadable", detach: "blocked" });
  assert.deepEqual(viewer[1].egressLost, { at: lost.at, stayed: true }, "a viewer reads what it reaches, not why");
  assert.equal(op[0].egressLost, null, "a row an older worker wrote, or one whose grant holds");
  for (const got of [agentResidents(view), stateOf({ residents: view }, "agent", { now: NOW }).residents, agentResidents(residentsForRole(view, "operator"))]) assert.deepEqual(got.rows[1].egressLost, { at: lost.at, stayed: true, why: "grant-unreadable", detach: "blocked" });
  assert.deepEqual(agentResidents(residentsForRole(view, "viewer")).rows[1].egressLost, { at: lost.at, stayed: true, why: null, detach: null }, "none made up from a viewer's document");
  assert.equal(agentResidents({ state: "read", rows: [{ name: "x1", state: "running", egressLost: { at: lost.at, why: "the disk at /srv is full" } }] }).rows[0].egressLost.why, null);
  // Taken off its network: what it reaches is nothing, for every role.
  const off = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => ({ ...read, residents: [read.residents[0], { ...read.residents[1], status: { ...read.residents[1].status, egress: { lost: { at: lost.at, why: "connect" } } } }] }) });
  assert.deepEqual(residentsForRole(off, "viewer").rows[1].egressLost, { at: lost.at, stayed: false });
  // Issue #1167: said once on the tab, in Needs a look, and on its page beside what it reaches.
  for (const said of [String(residentsNeeds({ role: "viewer", now: NOW, data: { snapshot: { residents: off } } })), String(residentGets(viewOf(off, { role: "viewer", name: "labeler" })))]) {
    assert.match(said, /its proxy is off its network, so it reaches no host until a check writes its grant again; its container keeps running/);
    assert.doesNotMatch(said, /connect/, "a viewer is told no cause");
  }
});

test("a resident whose egress check could not read the proxy: every role reads since when, a time and nothing else; its card and its page say it in the same words for every role, never from a status that is only what its worker last said; a row without it reads none (#1158)", async () => {
  const since = "2026-10-08T15:37:38.000Z";
  const read = { ...RESIDENTS_READ, residents: [RESIDENTS_READ.residents[0], { ...RESIDENTS_READ.residents[1], status: { ...RESIDENTS_READ.residents[1].status, egressUnread: { since } } }] };
  const view = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => read });
  for (const role of ["operator", "viewer"]) assert.deepEqual(stateOf({ residents: view }, role, { now: NOW }).residents.rows.map((r) => r.egressUnread), [null, { since }], role);
  for (const got of [agentResidents(view), stateOf({ residents: view }, "agent", { now: NOW }).residents, agentResidents(residentsForRole(view, "viewer"))]) assert.deepEqual(got.rows.map((r) => r.egressUnread), [null, { since }]);
  assert.equal(agentResidents({ state: "read", rows: [{ name: "x1", state: "running", egressUnread: { since: "yesterday" } }] }).rows[0].egressUnread, null, "no time, no fact");
  for (const role of ["operator", "viewer"]) {
    // Issue #1167: on the tab once, in Needs a look (past its minute); on its page beside what it reaches.
    const needs = String(residentsNeeds({ role, now: NOW, data: { snapshot: { residents: view } } }));
    assert.match(needs, /runs with its egress grant unconfirmed since <time datetime="2026-10-08T15:37:38.000Z" data-time="clock">/, role);
    assert.doesNotMatch(String(residentsList({ role, now: NOW, data: { snapshot: { residents: view } } })), /Unconfirmed since|unconfirmed since/, `${role}: the card does not say it again`);
    const page = String(residentGets(viewOf(view, { role, name: "labeler" })));
    assert.match(page, /<span class="lp-egress"><span class="rs-v"><b>Unconfirmed since <time datetime="2026-10-08T15:37:38.000Z" data-time="clock">/, role);
    assert.match(page, /its egress check could not inspect the proxy \(removed, or its runtime not answering\), so no check can confirm or restore its grant until one inspects the proxy again; its container keeps running\./, role);
    assert.doesNotMatch(String(residentGets(viewOf(view, { role, name: "triage" }))), /Unconfirmed since/, `${role}: none for a resident whose proxy was read`);
  }
  // A status past its worker's cadence is what it last said, not now: no such fact is drawn from it, on the tab or its page.
  const quiet = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => ({ ...read, residents: [read.residents[0], { ...read.residents[1], status: { ...read.residents[1].status, at: new Date(NOW - 120_000).toISOString() } }] }) });
  assert.doesNotMatch(String(residentsNeeds({ role: "operator", now: NOW, data: { snapshot: { residents: quiet } } })), /unconfirmed since/);
  for (const role of ["operator", "viewer"]) assert.doesNotMatch(String(residentGets(viewOf(quiet, { role, name: "labeler" }))), /Unconfirmed since/, role);
});

test("where another worker holds the lease, the holder's fresh status is the resident's state, with the fact beside it; Runs elsewhere only where the holder has said nothing fresh (#1153)", async () => {
  const [triage, labeler] = RESIDENTS_READ.residents;
  // triage: its holder, build3, is a name two live workers carry, and it reports a crash loop; labeler: mini1 holds it
  // and runs it, its status mini1's own.
  const said = { residents: [{ ...triage, status: { ...triage.status, state: "crash-loop", reason: "crash-loop" }, lease: { generation: 7, host: "build3", twin: true } }, { ...labeler, status: { ...labeler.status, host: "mini1" }, lease: { generation: 4, host: "mini1" } }], unreadable: null };
  const view = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => said });
  for (const role of ["operator", "viewer"]) {
    assert.deepEqual(residentsForRole(view, role).rows.map((r) => [r.name, r.state, r.elsewhere]), [["triage", "crash-loop", { host: "build3", why: "twin" }], ["labeler", "running", { host: "mini1", why: "lease" }]], role);
  }
  for (const got of [agentResidents(view), agentResidents(residentsForRole(view, "operator"))]) assert.deepEqual(got.rows.map((r) => [r.state, r.elsewhere]), [["crash-loop", { host: "build3", why: "twin" }], ["running", { host: "mini1", why: "lease" }]]);
  assert.deepEqual(residentsNeedingAPerson(view).map((n) => [n.name, n.state, n.need]), [["triage", "crash-loop", "crash-loop"], ["triage", "crash-loop", "twin"]], "its crash loop still needs a person, and so does the name two workers carry (#1157)");
  assert.match(String(residentsSummary({ role: "operator", now: NOW, data: { snapshot: { residents: view } } })).replace(/<[^>]+>/g, " "), /\b1\b\s+running/, "labeler runs, on mini1");
  const card = String(residentsList({ role: "viewer", now: NOW, data: { snapshot: { residents: view } } }));
  assert.match(card, /Running for [^<]+ on mini1, beat 18s ago\. Held by mini1, not build3, the worker its entry names: mini1 keeps it while its own triggers file names it there\./);
  assert.match(String(residentsNeeds({ role: "viewer", now: NOW, data: { snapshot: { residents: view } } })), /is held under the worker name build3, which two workers carry/);
  // Issue #1167: on its page, outside More: beside its status line and its image.
  assert.match(String(residentStatus(viewOf(view, { role: "viewer", name: "labeler" }))), /lp-strip__say.*Held by mini1, not build3/);
  assert.match(String(residentGets(viewOf(view, { role: "viewer", name: "triage" }))), /Two workers carry the name build3/);
  // The holder has said nothing (no row yet, or one an earlier holder wrote, or one past its cadence): Runs elsewhere.
  for (const status of [null, labeler.status, { ...labeler.status, host: "mini1", at: new Date(NOW - 61_000).toISOString() }]) {
    const quiet = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => ({ residents: [triage, { ...labeler, status, lease: { generation: 4, host: "mini1" } }], unreadable: null }) });
    assert.deepEqual(residentsForRole(quiet, "operator").rows.map((r) => [r.state, r.elsewhere]), [["running", null], ["elsewhere", { host: "mini1", why: "lease" }]], JSON.stringify(status?.host ?? null));
  }
  assert.equal(agentResidents({ state: "read", rows: [{ name: "x1", state: "elsewhere", elsewhere: { host: "a b", why: "because" } }] }).rows[0].elsewhere, null, "nothing but an id and a closed word");
  // Its own worker holding it, as in every other drawing: the status's state, and no fact.
  assert.deepEqual(residentsForRole(await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => RESIDENTS_READ }), "operator").rows.map((r) => [r.state, r.elsewhere]), [["running", null], ["running", null]]);
});

test("a resident's page: a name that is not a resident's is refused before any read; a name the block lacks is the console's own 404 (#1136)", async () => {
  for (const bad of ["pi-x", "A", "x", "a--b", "x".repeat(25)]) assert.match(parsePageQuery("resident", `name=${encodeURIComponent(bad)}`).refusal, /name must be a resident's name/, bad);
  assert.match(parsePageQuery("resident", "").refusal, /needs \?name=/);
  assert.deepEqual(parsePageQuery("resident", "name=triage").query, { name: "triage" });
  assert.match(parsePageQuery("residents", "name=triage").refusal, /takes no query parameters/);
  const w = deployment();
  const data = await loadPageData("resident", { name: "nobody" }, { now: () => NOW, fleet: { snapshot: async () => ({}), parkedCount: async () => 0 }, residentLocal: (name) => readResidentLocal({ name, triggersPath: w.triggersPath, logsDir: w.logsDir, residentsDir: join(w.dir, "residents"), selfHost: "build3", operator: true }) }, { role: "operator" });
  const page = await renderPage("resident", { query: { name: "nobody" }, session: { name: "ops", role: "operator" }, data });
  assert.equal(page.status, 404);
  assert.match(String(page.html), /Resident not found/);
  // A file that could not be read is no resident "not found".
  const unread = await renderPage("resident", { query: { name: "nobody" }, session: { name: "ops", role: "operator" }, data: { ...data, residentLocal: { block: "unreadable", code: "EACCES" } } });
  assert.notEqual(unread.status, 404);
});

test("a resident's page on another host names that host and reads none of its files; on its own host it reads its feed copy and audit rows (#1136)", () => {
  const w = deployment();
  const reads = [];
  const feedRead = (...args) => (reads.push(["feed", ...args.slice(0, 2)]), { lines: [], days: 0 });
  const auditRead = (...args) => (reads.push(["audit", ...args.slice(0, 2)]), { rows: [] });
  const elsewhere = readResidentLocal({ name: "triage", triggersPath: w.triggersPath, logsDir: w.logsDir, residentsDir: "/residents", selfHost: "mini1", operator: true, feedRead, auditRead });
  assert.deepEqual({ known: elsewhere.known, here: elsewhere.here, host: elsewhere.host }, { known: true, here: false, host: "build3" });
  assert.deepEqual(reads, [], "no file of a resident on another host is read");
  assert.equal(elsewhere.feed, undefined);
  const here = readResidentLocal({ name: "triage", triggersPath: w.triggersPath, logsDir: w.logsDir, residentsDir: "/residents", selfHost: "build3", operator: true, feedRead, auditRead });
  assert.deepEqual(reads.map(([what, at, name]) => [what, at, name]), [["feed", "/residents", "triage"], ["audit", w.logsDir, "triage"]]);
  assert.equal(here.here, true);
  // A viewer's load reads no audit row and no entry text.
  reads.length = 0;
  const viewer = readResidentLocal({ name: "triage", triggersPath: w.triggersPath, logsDir: w.logsDir, residentsDir: "/residents", selfHost: "build3", operator: false, feedRead, auditRead });
  assert.deepEqual(reads.map(([what]) => what), ["feed"]);
  assert.equal(viewer.entryText, undefined);
  assert.equal(viewer.audit, undefined);
});

test("the entry as text for an operator: the file's own entry, every secret reference behind the confirm diff's marker (#1136)", () => {
  const text = residentEntryText(JSON.stringify(RESIDENTS_FILE), "triage");
  assert.ok(!text.includes("op://"), text);
  assert.match(text, /"OPENROUTER_API_KEY": "\(a secret reference, not shown\)"/);
  assert.match(text, /"purpose": "Reads new issues and decides which job to queue next"/);
  assert.equal(residentEntryText(JSON.stringify(RESIDENTS_FILE), "nobody"), null);
});

test("a resident's page draws its entry two spaces deep, line by line, and each feed line's job as one unbroken id (#1136)", () => {
  const entryText = residentEntryText(JSON.stringify(RESIDENTS_FILE), "triage");
  const line = { v: 1, ts: new Date(NOW).toISOString(), event: "started", jobId: "nightly-tidy:1760000000000", trigger: "nightly-tidy", target: null, venue: "local", attempt: 1 };
  const view = { role: "operator", now: NOW, data: { residentLocal: { block: "read", known: true, here: true, host: "build3", entryText, feed: { lines: [line] } } } };
  // `html` scrubs a newline inside a value like any control byte; the entry is the file's own text, so each line is kept.
  const entry = String(residentEntry(view).body);
  assert.match(entry, /<pre class="code rd-entry">\{\n {2}&quot;triage&quot;: \{\n {4}&quot;purpose&quot;/);
  assert.equal(entry.split("\n").length, entryText.split("\n").length, "one line of markup per line of the entry");
  assert.match(String(residentFeed(view).body), /<td class="id" data-l="Job"><span class="code"><a href="\/run\?id=nightly-tidy%3A1760000000000">nightly-tidy:1760000000000<\/a><\/span><\/td>/);
});

/** A page's view of one snapshot's residents, as `residentsForRole` reads them, for the panels' own tests. */
const viewOf = (residents, { role = "operator", name = "triage", now = NOW, snapshot = {}, local = null } = {}) => ({ role, now, query: { name }, session: { name: "ops", role }, data: { snapshot: { residents, ...snapshot }, residentLocal: local } });
const textOf = (fragment) => String(fragment).replace(/<[^>]+>/g, "").replace(/&#39;/g, "'");

test("today's spend: whether the hold is spent is the worker's word (the ledger's mark, or its status), never settled plus held; held money is held, never spent (#1136)", async () => {
  const { triggersPath } = deployment();
  const read = (triage) => readResidentsView({ triggersPath, redis: {}, now: NOW, read: async () => ({ residents: [{ ...RESIDENTS_READ.residents[0], ...triage }, RESIDENTS_READ.residents[1]], unreadable: null }) });
  // A segment that holds its key: settled plus held is the whole hold, and nothing is spent.
  const keyed = await read({ status: { ...RESIDENTS_READ.residents[0].status, reason: null }, spend: { day: "2026-10-08", settledMicros: 2_040_000, heldMicros: 1_960_000, spent: false } });
  assert.equal(residentsForRole(keyed, "operator").rows[0].spend.spent, false);
  const keyedPage = textOf(residentStatus(viewOf(keyed)));
  assert.match(keyedPage, /\$2\.04 of \$4\.00 settled today, \$1\.96 held for the running segment/);
  assert.doesNotMatch(keyedPage, /spent/);
  assert.doesNotMatch(textOf(residentsList(viewOf(keyed))), /spent|\$/, "a card says no money: the summary line and the page do");
  assert.doesNotMatch(textOf(residentsNeeds(viewOf(keyed))), /day hold/, "a running keyed segment is never drawn spent");
  assert.match(textOf(residentsSummary(viewOf(keyed))), /\$2\.04 of \$4\.00 settled today, \$1\.96 held/);
  // The day marked spent with money left over: spent, and no "left" said.
  const spent = await read({ spend: { day: "2026-10-08", settledMicros: 3_890_000, heldMicros: 0, spent: true } });
  const spentPage = textOf(residentStatus(viewOf(spent)));
  assert.match(spentPage, /\$3\.89 of \$4\.00 settled today: spent, it runs without its model key until 00:00 UTC/);
  assert.doesNotMatch(spentPage, /left today/);
  // Issue #1167: said once on the tab, in Needs a look; the card, the summary and the keys say it no more.
  assert.equal((textOf(residentsNeeds(viewOf(spent))).match(/it runs without its model key/g) ?? []).length, 1);
  assert.doesNotMatch(textOf(residentsList(viewOf(spent))) + textOf(residentsSummary(viewOf(spent))), /spent|without its model key/);
  // The ledger unread, its status saying hold-spent on the same day: spent, said, its amounts not known.
  const said = await read({ spend: { day: "2026-10-08", unreadable: "ETIMEDOUT" } });
  assert.equal(residentsForRole(said, "viewer").rows[0].spend.spent, true, "a viewer reads the worker's word too, never its reason");
  assert.match(textOf(residentStatus(viewOf(said))), /today's money not known of its \$4\.00 day hold: spent, it runs without its model key until 00:00 UTC/);
  // An agent reads the mark as a closed yes or no.
  assert.equal(agentResidents(spent).rows[0].spend.spent, true);
});

test("a status past its worker's write cadence, or a running one whose lease is gone, is what its worker last said: no live beat, no growing uptime (#1136)", async () => {
  const { triggersPath } = deployment();
  const at = (ms, lease = { generation: 7, host: "build3" }) => readResidentsView({ triggersPath, redis: {}, now: NOW, read: async () => ({ residents: [{ ...RESIDENTS_READ.residents[0], status: { ...RESIDENTS_READ.residents[0].status, at: new Date(ms).toISOString() }, lease }, RESIDENTS_READ.residents[1]], unreadable: null }) });
  const fresh = await at(NOW - 4_000);
  const row = (v) => residentsForRole(v, "operator").rows[0];
  assert.equal(residentLastSaid(row(fresh), { now: NOW }), false);
  // The same row read a minute and a second later, by an injected clock: what its worker last said.
  assert.equal(residentLastSaid(row(fresh), { now: NOW + 61_000 }), true);
  const later = viewOf(fresh, { now: NOW + 61_000 });
  assert.match(textOf(residentsList(later)), /Last said: Running.*Its worker last said Running at 2026-10-08 15:39 UTC\. No beat or uptime is read from a status this old\./);
  const status = textOf(residentStatus(later));
  assert.match(status, /segment not known now.*beat not known now.*Its worker last said Running at 2026-10-08 15:39 UTC\. No beat or uptime is read from a status this old\./);
  assert.doesNotMatch(status, /in segment 42/, "no uptime that keeps growing from a frozen row");
  // A running state whose lease is gone, Valkey having answered every read.
  const gone = await at(NOW - 4_000, null);
  assert.equal(residentLastSaid(row(gone), { now: NOW }), true);
  // The lease not read is not a lease gone.
  assert.equal(residentLastSaid(row(gone), { now: NOW, unknown: true }), false);
});

test("not known is never none: an unread lease, pause, segment, spend or reservation reads not known; a name with segments and no status had no word in a day (#1136)", async () => {
  const { triggersPath } = deployment();
  const part = await readResidentsView({ triggersPath, redis: {}, now: NOW, read: async () => ({ residents: [{ ...RESIDENTS_READ.residents[0], lease: null, paused: null, segments: [] }], unreadable: "ETIMEDOUT" }) });
  const view = viewOf(part);
  assert.match(textOf(residentGets(view)), /its lease not known/);
  assert.match(textOf(residentSegments(view)), /Not known: Valkey did not answer every read, so a closed segment may be missing\./);
  const unreadRow = textOf(residentsList(viewOf(part, { name: "labeler" })));
  assert.match(unreadRow, /labelerNot known.*Not known: Valkey did not answer the read of its status\./, "the row Valkey did not answer");
  assert.match(textOf(residentStatus(viewOf(part, { name: "labeler" }))), /segment not known.*beat not known now.*restarts not known in 10 minutes/, "restarts not known; the window is its entry's");
  // The snapshot itself not read: the summary line says so, never $0.00 or 0 GiB.
  const none = textOf(residentsSummary({ role: "operator", now: NOW, data: {} }));
  assert.match(none, /could not be read/);
  assert.doesNotMatch(none, /\$0\.00|0 GiB/);
  // A registry whose rows publish no reservation: not said, never 0 GiB; one that says none reserves: nothing.
  assert.match(textOf(residentsSummary(viewOf(part, { snapshot: { hostBudgets: [{ name: "build3", budgetMemMiB: "8192" }] } }))), /what they reserve not said: no host's worker publishes it/);
  assert.match(textOf(residentsSummary(viewOf(part, { snapshot: { hostBudgets: [{ name: "build3", residentMemMiB: "0", residentCpuCenti: "0", residentCount: "0" }] } }))), /nothing reserved now/);
  // Valkey answered, no status, closed segments: no word from its worker, never not started.
  const quiet = await readResidentsView({ triggersPath, redis: {}, now: NOW, read: async (_r, names) => ({ residents: names.map((name) => ({ name, paused: null, status: null, lease: null, segments: name === "triage" ? RESIDENTS_READ.residents[0].segments : [] })), unreadable: null }) });
  assert.deepEqual(residentsForRole(quiet, "viewer").rows.map((r) => r.state), ["no-word", "not-started"]);
  assert.match(textOf(residentsList(viewOf(quiet))), /triageNo word in a day.*No word from its worker in the last day/);
  assert.equal(agentResidents(residentsForRole(quiet, "viewer")).rows[0].state, "no-word");
});

test("restarts: none counted while a stored pause holds it (its state is shown), and not known reads not known (#1136)", async () => {
  const { triggersPath } = deployment();
  const read = (status, paused = null) => readResidentsView({ triggersPath, redis: {}, now: NOW, read: async () => ({ residents: [{ ...RESIDENTS_READ.residents[0], status: { ...RESIDENTS_READ.residents[0].status, ...status }, paused }, RESIDENTS_READ.residents[1]], unreadable: null }) });
  const loop = await read({ state: "crash-loop", reason: "crash-loop", segment: null, restarts: 0 }, { by: "build3", at: new Date(NOW).toISOString(), kind: "crash-loop" });
  // Issue #1167: the crash loop said as when it stopped, after how many failures in how long, and what Resume does.
  const crash = /Stopped at 2026-10-08 15:39 UTC after 6 failures in 10 minutes\. Resume starts it from its entry\./;
  assert.match(textOf(residentStatus(viewOf(loop))), /5 restarts allowed in 10 minutes/);
  assert.match(textOf(residentStatus(viewOf(loop))), crash);
  assert.match(textOf(residentsList(viewOf(loop))), crash);
  assert.doesNotMatch(textOf(residentsList(viewOf(loop))) + textOf(residentStatus(viewOf(loop))), /none are counted while it is stopped/);
  const running = await read({ restarts: 2 });
  assert.match(textOf(residentStatus(viewOf(running))), /2 restarts in 10 minutes, stops past 5/);
  assert.match(textOf(residentStatus(viewOf({ state: "read", unreadable: null, rows: [] }))), /Not known/);
});

test("viewers get no segment's stop reason and no Why it ended column; state words, a crash loop's among them, stay (#1136)", async () => {
  const view = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => RESIDENTS_READ });
  for (const seg of residentsForRole(view, "viewer").rows[0].segments) assert.equal(seg.reason, undefined);
  assert.equal(residentsForRole(view, "operator").rows[0].segments[0].reason, "hold-spent");
  const viewer = String(residentSegments(viewOf(view, { role: "viewer" })));
  assert.doesNotMatch(viewer, /Why it ended|hold-spent|missed-heartbeat|rd-code/);
  assert.match(String(residentSegments(viewOf(view))), /Why it ended.*hold-spent/);
});

test("settlement in words: a reservation basis names no cause it does not carry; only the bound part is capped (#1136)", async () => {
  assert.equal(settledWords({ reservedMicros: 4_000_000, settledMicros: 4_000_000, basis: "reservation", reason: "hold-spent" }), "At its reservation");
  assert.equal(settledWords({ reservedMicros: 2_980_000, settledMicros: 2_980_000, basis: "reservation", reason: "crashed" }), "At its reservation: its holder was gone, so no verified exit line");
  assert.equal(settledWords({ reservedMicros: 2_980_000, settledMicros: 2_980_000, basis: "reservation" }), "At its reservation", "a viewer's summary carries no reason");
  assert.match(settledWords({ reservedMicros: 4_000_000, settledMicros: 840_000, basis: "per-call" }), /that bound part capped at its reservation$/);
  const foot = textOf(residentSegments(viewOf(await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => RESIDENTS_READ }))));
  assert.match(foot, /that bound part capped at its reservation\. Without one, or with one that cannot say what its calls cost, it settles at its reservation, as a row marked at its reservation did\./);
  // Issue #1167: the rule is said once, under the table, never on each row.
  assert.equal(foot.match(/that bound part capped at its reservation/g).length, 1);
  assert.doesNotMatch(foot, /never above/);
});

test("an agent's page keeps the counts it needs: its heartbeat and restart window from the entry, and the registry's reservation integers (#1136)", async () => {
  const view = await readResidentsView({ triggersPath: deployment({ ...RESIDENTS_FILE, residents: { ...RESIDENTS_FILE.residents, triage: { ...RESIDENTS_FILE.residents.triage, heartbeat: { missedAfterSeconds: 120 } } } }).triggersPath, redis: {}, now: NOW, read: async () => RESIDENTS_READ });
  const agent = agentReadProjection({ snapshot: { residents: view, hostBudgets: [{ name: "build3", residentMemMiB: "1536", residentCpuCenti: "75", residentCount: "2" }] } }).snapshot;
  assert.equal(agent.residents.rows[0].heartbeatS, 120);
  assert.deepEqual([agent.residents.rows[0].restartsMax, agent.residents.rows[0].restartsWithinMinutes], [RESIDENTS_READ.residents[0].status.restarts === 0 ? residentsForRole(view, "viewer").rows[0].restartsMax : null, residentsForRole(view, "viewer").rows[0].restartsWithinMinutes]);
  assert.deepEqual(agent.hostBudgets[0], { name: "build3", residentMemMiB: "1536", residentCpuCenti: "75", residentCount: "2" });
  const page = { role: "agent", now: NOW, query: { name: "triage" }, data: { snapshot: agent } };
  assert.match(textOf(residentStatus(page)), /beat 18s ago, missed after 2m/, "never 'only its exit is watched' of a resident with a heartbeat");
  assert.doesNotMatch(textOf(residentStatus(page)), /only its container's exit is watched/);
  assert.match(textOf(residentsSummary(page)), /1\.5 GiB and 0\.75 cores reserved on build3/);
  assert.match(textOf(residentFeed(page).body), /An agent's page reads no file of a resident's/);
  assert.doesNotMatch(textOf(residentFeed(page).body), /triggers file was not read/);
});

test("a resident's own files are judged by its entry, its lease and its status host together; a folder not on this host reads not found, never empty (#1136)", () => {
  const local = (over) => ({ block: "read", known: true, host: "build3", here: true, selfHost: "build3", ...over });
  assert.deepEqual(residentFilesHost({ lease: { host: "build3" }, reportedBy: "build3" }, local()), { here: true });
  assert.deepEqual(residentFilesHost({ lease: { host: "mini1" }, reportedBy: "mini1" }, local()), { here: false, host: "mini1", why: "lease" });
  assert.deepEqual(residentFilesHost({ lease: null, reportedBy: "mini1" }, local()), { here: false, host: "mini1", why: "status" });
  assert.deepEqual(residentFilesHost({ lease: { host: "build3" }, reportedBy: "build3" }, local({ here: false, selfHost: "mini1" })), { here: false, host: "build3", why: "entry" });
  const moved = { state: "read", unreadable: null, rows: [{ name: "triage", entry: { worker: "build3", side: "model" }, status: { state: "running", host: "mini1", at: new Date(NOW).toISOString(), restarts: 0 }, lease: { host: "mini1", generation: 8 }, paused: null, segments: [] }] };
  const feed = textOf(residentFeed(viewOf(moved, { local: local({ feed: { lines: [], days: 0 } }) })).body);
  assert.match(feed, /Its lease is held by mini1, not by build3, the host its entry names: its newest files are on mini1\./);
  assert.doesNotMatch(feed, /holds no line yet/);
  const here = { ...moved, rows: [{ ...moved.rows[0], status: { ...moved.rows[0].status, host: "build3" }, lease: { host: "build3", generation: 8 } }] };
  assert.match(textOf(residentFeed(viewOf(here, { local: local({ feed: { lines: [], days: 0, absent: true } }) })).body), /Its feed copy was not found on this host/);
  assert.match(textOf(residentFeed(viewOf(here, { local: local({ feed: { lines: [], days: 0 } }) })).body), /Its copy holds no line yet/);
  assert.match(textOf(residentAudit(viewOf(here, { local: local({ audit: { rows: [], absent: true } }) })).body), /The resident audit folder was not found on this host/);
  const audit = textOf(residentAudit(viewOf(here, { local: local({ audit: { rows: [] } }) })).body);
  assert.match(audit, /One made in the console is in the console's audit log, not here: a person's pause shows here as its worker's stop, reason paused, and a restart as a stop, reason restart-asked\./);
  assert.doesNotMatch(audit, /console's audit log too/);
});

// Issue #1176: a resident's purpose is its operator's words. An operator reads them on the tab's card, under the
// resident page's title and in `/api/state`; a viewer and an agent nowhere: not there, and not on Overview's chip.
test("issue #1176: a resident's purpose is an operator's alone: a viewer's and an agent's tab, page, chip and /api/state carry none", async () => {
  const purpose = RESIDENTS_FILE.residents.triage.purpose;
  const w = deployment();
  const residents = await readResidentsView({ triggersPath: w.triggersPath, redis: {}, now: NOW, read: async () => RESIDENTS_READ });
  const deps = { now: () => NOW, fleet: { snapshot: async () => ({ queue: {}, residents }), parkedCount: async () => 0 }, residentLocal: (n, { operator }) => readResidentLocal({ name: n, triggersPath: w.triggersPath, logsDir: w.logsDir, residentsDir: join(w.dir, "residents"), selfHost: "build3", operator, now: NOW }) };
  const drawn = async (role) => {
    const out = [];
    for (const [page, query] of [["residents", {}], ["resident", { name: "triage" }], ["overview", {}]]) {
      const data = await loadPageData(page, query, deps, { role });
      out.push(String((await renderPage(page, { query, session: { name: role === "operator" ? "ops" : "watcher", role }, data })).html));
    }
    return out;
  };
  const [tab, page] = await drawn("operator");
  assert.match(tab, new RegExp(`<p class="rs-purpose">${purpose}</p>`), "an operator's card");
  assert.match(page, new RegExp(`<p class="wf-sub">${purpose}</p>`), "under an operator's page title");
  assert.equal(stateOf({ residents }, "operator", { now: NOW }).residents.rows[0].purpose, purpose);
  for (const role of ["viewer", "agent"]) {
    const pages = await drawn(role);
    for (const out of pages) {
      assert.ok(!out.includes(purpose), `a ${role}'s page never shows it`);
      assert.ok(!out.includes("rs-purpose"), `nor an empty line for it (${role})`);
    }
    assert.match(pages[1], /<p class="wf-sub">A long-running service, supervised by its worker outside the job slots\.<\/p>/, `a ${role}'s title line says what a resident is`);
  }
  for (const role of ["viewer", "agent"]) {
    const rows = stateOf({ residents }, role, { now: NOW }).residents.rows;
    for (const row of rows) assert.equal(Object.hasOwn(row, "purpose"), false, `a ${role}'s /api/state row has no purpose`);
    assert.ok(!JSON.stringify(rows).includes(purpose));
  }
  assert.equal(Object.hasOwn(residentsForRole(residents, "viewer").rows[0], "purpose"), false);
});

test("a resident's purpose holding markup and quotes is escaped on its card, under its page's title, and in its entry (#1136)", async () => {
  const hostile = `<script>alert("x")</script> it's "quoted"`;
  const file = { ...RESIDENTS_FILE, residents: { ...RESIDENTS_FILE.residents, triage: { ...RESIDENTS_FILE.residents.triage, purpose: hostile } } };
  const w = deployment(file);
  const residents = await readResidentsView({ triggersPath: w.triggersPath, redis: {}, now: NOW, read: async () => RESIDENTS_READ });
  const deps = { now: () => NOW, fleet: { snapshot: async () => ({ queue: {}, residents }), parkedCount: async () => 0 }, residentLocal: (n, { operator }) => readResidentLocal({ name: n, triggersPath: w.triggersPath, logsDir: w.logsDir, residentsDir: join(w.dir, "residents"), selfHost: "build3", operator, now: NOW }) };
  for (const [page, query] of [["residents", {}], ["resident", { name: "triage" }]]) {
    const data = await loadPageData(page, query, deps, { role: "operator" });
    const out = String((await renderPage(page, { query, session: { name: "ops", role: "operator" }, data })).html);
    assert.ok(!out.includes("<script>alert"), `${page}: no live markup from a purpose`);
    assert.ok(!out.includes(`"quoted"`), `${page}: no bare quote from a purpose`);
    assert.match(out, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt; it&#39;s &quot;quoted&quot;/, page);
    if (page === "residents") assert.match(out, /<p class="rs-purpose">&lt;script&gt;alert/, "the card");
    if (page === "resident") {
      assert.match(out, /<p class="wf-sub">&lt;script&gt;alert/, "the description under the page's title");
      assert.match(out, /<pre class="code rd-entry">[^]*&quot;purpose&quot;: &quot;\\u003cscript|<pre class="code rd-entry">[^]*&quot;purpose&quot;: &quot;&lt;script&gt;/, "the entry");
    }
  }
});

test("the kill switch's lines name only the residents it reaches: a pause those that run on the hosts it covers, a resume those it stopped without a pause of their own (#1136)", async () => {
  const row = (name, worker, state, { reason = null, paused = null } = {}) => ({ name, entry: { worker }, status: { state, reason }, paused, segments: [] });
  const rs = { state: "read", unreadable: null, rows: [row("triage", "build3", "running"), row("labeler", "mini1", "starting"), row("crashy", "build3", "crash-loop", { reason: "crash-loop", paused: { kind: "crash-loop" } }), row("refusy", "mini1", "refused", { reason: "host-budget" }), row("going", "build3", "running", { paused: { kind: "person" } })] };
  assert.deepEqual(residentsSwitchLines(rs, { paused: true }), ["The kill switch covers residents: 2 residents labeler, triage stop too, any forge credential withdrawn first, and start again when the switch is resumed"], "a stopped or refused resident is not named, nor one its own stored pause stops");
  assert.match(residentsSwitchLines(rs, { paused: true, queue: "pi-jobs@mini1" })[0], /^The kill switch covers residents: resident labeler stops too/);
  assert.deepEqual(residentsSwitchLines(rs, { paused: true, queue: "pi-jobs@nowhere" }), [], "a host queue that runs no resident names none");
  // While the fleet is paused: the resume names the ones the kill switch stopped, never one with a pause of its own or refused.
  const held = { state: "read", unreadable: null, rows: [row("triage", "build3", "paused", { reason: "kill-switch" }), row("labeler", "mini1", "paused", { reason: "kill-switch" }), row("fresh", "build3", "paused", { reason: "kill-switch", paused: { kind: "person" } }), row("refusy", "mini1", "refused", { reason: "host-budget" })] };
  assert.deepEqual(residentsSwitchLines(held, { paused: false }), ["Residents start again: 2 residents labeler, triage, stopped by the kill switch, start again from their entries as the triggers file reads then, and may spend"]);
  // A host queue's resume while pi-jobs stays paused starts nothing: the fleet's pause still holds them.
  const queues = [{ queue: "pi-jobs", paused: true }, { queue: "pi-jobs@build3", paused: true }, { queue: "pi-jobs@mini1", paused: false }];
  assert.deepEqual(residentsSwitchLines(held, { paused: false, queue: "pi-jobs@build3", queues }), ["The fleet's pause (pi-jobs) still holds resident triage: it stays stopped until pi-jobs is resumed too"]);
  // And pi-jobs's own resume while a host's queue stays paused: that host's residents stay held by it.
  assert.deepEqual(residentsSwitchLines(held, { paused: false, queue: "pi-jobs", queues }), ["Residents start again: resident labeler, stopped by the kill switch, starts again from its entry as the triggers file reads then, and may spend", "The pause of pi-jobs@build3 still holds resident triage: it stays stopped until pi-jobs@build3 is resumed too"]);
  // What each worker last said not read: the covered names, and that which of them it reaches is not known.
  assert.deepEqual(residentsSwitchLines({ ...rs, unreadable: "ETIMEDOUT" }, { paused: true, queue: "pi-jobs@mini1" }), ["The kill switch covers residents: those of labeler, refusy that run stop too, any forge credential withdrawn first; which of them run now could not be read"]);
  assert.deepEqual(residentsSwitchLines({ state: "none", rows: [] }, { paused: true }), []);
  // The Fleet bar's note, from the same rows.
  assert.deepEqual(residentsSwitchNote(rs), { stops: ["labeler", "triage"], held: [] });
  assert.deepEqual(residentsSwitchNote(held), { stops: [], held: ["labeler", "triage"] });
  // A queue preview reads the residents from the snapshot it already read.
  const snapshot = { queue: {}, queueCounts: [{ queue: "pi-jobs@build3", paused: false, counts: { waiting: 0, active: 0, delayed: 0, paused: 0, failed: 0 } }], queueErrors: {}, residents: rs };
  const out = await actionNamed("queue-pause").preview({ queue: "pi-jobs@build3" }, { a: { fleet: { snapshot: async () => snapshot } } });
  assert.ok(out.summary.some((line) => /^The kill switch covers residents: resident triage stops too/.test(line)), out.summary.join("\n"));
  // Without the snapshot's residents, the block names the covered ones and says their state was not read.
  const blockOnly = await actionNamed("queue-pause").preview({ queue: "pi-jobs@build3" }, { a: { fleet: { snapshot: async () => ({ ...snapshot, residents: undefined }) }, residents: { block: () => ({ entries: { triage: { name: "triage", worker: "build3" }, labeler: { name: "labeler", worker: "mini1" } } }) } } });
  assert.ok(blockOnly.summary.some((line) => line === "The kill switch covers residents: those of triage that run stop too, any forge credential withdrawn first; which of them run now could not be read"), blockOnly.summary.join("\n"));
  const without = await actionNamed("queue-pause").preview({ queue: "pi-jobs@build3" }, { a: { fleet: { snapshot: async () => ({ ...snapshot, residents: undefined }) } } });
  assert.ok(!without.summary.some((line) => /resident/.test(line)), "nothing said where no block was read");
});

test("the kill switch over a resident is read from the queues' paused flags: pi-jobs or its host's queue, and unknown where one was answered with an error (#1136)", async () => {
  const snap = (rows, extra = {}) => ({ queueCounts: rows, ...extra });
  assert.deepEqual(killSwitchOver(snap([{ queue: "pi-jobs", paused: false }, { queue: "pi-jobs@build3", paused: false }]), "build3"), { held: [] });
  assert.deepEqual(killSwitchOver(snap([{ queue: "pi-jobs", paused: true }, { queue: "pi-jobs@build3", paused: true }]), "build3"), { held: ["pi-jobs", "pi-jobs@build3"] });
  assert.deepEqual(killSwitchOver(snap([{ queue: "pi-jobs", paused: false }, { queue: "pi-jobs@mini1", paused: true }]), "build3"), { held: [] }, "another host's queue holds nothing here");
  assert.deepEqual(killSwitchOver(snap([{ queue: "pi-jobs", paused: false }], { queueErrors: { "pi-jobs@build3": "NOPERM" } }), "build3"), { unknown: true });
  assert.deepEqual(killSwitchOver(snap([{ queue: "pi-jobs", paused: false }], { queueErrors: { "pi-jobs@build3": "NOPERM" }, queueErrorsPaused: { "pi-jobs@build3": true } }), "build3"), { held: ["pi-jobs@build3"] });
  assert.deepEqual(killSwitchOver(null, "build3"), { unknown: true });
  // A card's one action follows the flags: Fleet while the switch holds it, even over a pause of its own.
  const residents = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => ({ residents: [{ ...RESIDENTS_READ.residents[0], paused: { by: "ops", at: new Date(NOW).toISOString(), kind: "person" }, status: { ...RESIDENTS_READ.residents[0].status, state: "paused", reason: "kill-switch", segment: null } }, RESIDENTS_READ.residents[1]], unreadable: null }) });
  const held = String(residentsList(viewOf(residents, { snapshot: { queueCounts: [{ queue: "pi-jobs", paused: true }] } })));
  assert.match(held, /Open Fleet/);
  assert.doesNotMatch(held, /data-action="resident-resume"/);
  assert.match(String(residentsList(viewOf(residents, { snapshot: { queueCounts: [{ queue: "pi-jobs", paused: false }] } }))), /data-action="resident-resume"/, "the switch released: Resume over its own pause");
});

test("Overview's needs you: a resident in a crash loop, refused or stopped after an exit 2, with its one action (#1136)", async () => {
  const rows = [
    { name: "a1", entry: { worker: "w" }, status: { state: "crash-loop", reason: "crash-loop" }, paused: { kind: "crash-loop" } },
    { name: "b1", entry: { worker: "w" }, status: { state: "refused", reason: "host-budget" }, paused: null },
    { name: "c1", entry: { worker: "w" }, status: { state: "paused", reason: "exit-2" }, paused: { kind: "exit-2" } },
    { name: "d1", entry: { worker: "w" }, status: { state: "paused", reason: "paused" }, paused: { kind: "person" } },
    { name: "e1", entry: { worker: "w" }, status: { state: "running", reason: null }, paused: null },
  ];
  assert.deepEqual(residentsNeedingAPerson({ state: "read", rows, unreadable: null }), [{ name: "a1", state: "crash-loop", reason: "crash-loop", stored: true, need: "crash-loop", resume: true }, { name: "b1", state: "refused", reason: "host-budget", stored: false, need: "refused", resume: false }, { name: "c1", state: "paused", reason: "exit-2", stored: true, need: "exit-2", resume: true }]);
  const page = String((await renderPage("overview", { query: {}, session: { name: "ops", role: "operator" }, data: { page: "overview", now: NOW, snapshot: { queue: {}, residents: { state: "read", rows, unreadable: null } } } })).html);
  assert.match(page, /<b class="ny__t">a1 resident in a crash loop<\/b>[^]*?<form class="act" data-action="resident-resume" autocomplete="off"><input type="hidden" name="name" value="a1"><button class="btn btn--sm" type="submit"><svg[^]*?<\/svg>Resume<\/button><\/form><a class="btn btn--sm btn--ghost" href="\/automation\/residents\/a1">[^]*?Open its page<\/a><span class="ny__after">Resume opens a preview first\.<\/span>/, "the name whole beside its words, and Resume itself, through its preview, beside its page");
  assert.match(page, /<b class="ny__t">b1 resident refused<\/b>[^]*?href="\/automation\/residents\/b1"><svg[^]*?<\/svg>Open its page<\/a>/);
  assert.match(page, /resident exited 2/);
  // Issue #1356: the definition of what needs you is behind the card's ?, which #1325 draws; the items say each need.
  const viewer = String((await renderPage("overview", { query: {}, session: { name: "watcher", role: "viewer" }, data: { page: "overview", now: NOW, snapshot: { queue: {}, residents: { state: "read", rows, unreadable: null } } } })).html);
  assert.doesNotMatch(viewer, /resident-resume|>Resume</, "a viewer is offered its page, no Resume");
  // The residents not read whole: "to fix" is a floor, and the card says why.
  const unread = String((await renderPage("overview", { query: {}, session: { name: "ops", role: "operator" }, data: { page: "overview", now: NOW, snapshot: { queue: {}, residents: { state: "read", rows, unreadable: "ETIMEDOUT" } } } })).html);
  assert.match(unread, /The residents could not be read whole, so a resident that needs a person may not be counted\./);
});

test("issue #1157: a resident whose egress grant is lost or unconfirmed while it runs, or whose worker name two workers carry, needs a person: one rule for both lists, in the order they state, and none from a status that is only what its worker last said", async () => {
  assert.deepEqual(RESIDENT_NEED_KINDS, ["crash-loop", "refused", "exit-2", "egress-lost", "egress-unread", "twin"]);
  const [triage, labeler] = RESIDENTS_READ.residents;
  const lost = { at: "2026-10-08T15:36:00.000Z", why: "connect" };
  const since = "2026-10-08T15:37:38.000Z";
  const read = { residents: [{ ...triage, status: { ...triage.status, egress: { lost }, egressUnread: { since } } }, { ...labeler, lease: { ...labeler.lease, twin: true } }], unreadable: null };
  const view = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => read });
  const want = [["triage", "egress-lost"], ["triage", "egress-unread"], ["labeler", "twin"]];
  // One answer from the snapshot, from an operator's and a viewer's document and from an agent's.
  for (const got of [view, residentsForRole(view, "operator"), residentsForRole(view, "viewer"), agentResidents(view), stateOf({ residents: view }, "agent", { now: NOW }).residents]) assert.deepEqual(residentsNeedingAPerson(got, { now: NOW }).map((n) => [n.name, n.need]), want);
  const needs = residentsNeedingAPerson(view, { now: NOW });
  assert.deepEqual([needs[0].stayed, needs[2].host, needs.map((n) => n.resume)], [false, "build3", [false, false, false]]);
  const stayed = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => ({ ...read, residents: [{ ...read.residents[0], status: { ...read.residents[0].status, egress: { lost: { ...lost, why: "grant-unreadable", detach: "blocked" } } } }, read.residents[1]] }) });
  for (const got of [stayed, residentsForRole(stayed, "viewer"), agentResidents(stayed)]) assert.equal(residentsNeedingAPerson(got, { now: NOW })[0].stayed, true);
  // The stops come first: a crash loop under a name two workers carry is two needs, the crash loop's first.
  const looping = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => ({ residents: [read.residents[0], { ...read.residents[1], status: { ...labeler.status, state: "crash-loop", reason: "crash-loop" }, paused: { by: "build3", at: "2026-10-08T15:30:00.000Z", kind: "crash-loop" } }], unreadable: null }) });
  assert.deepEqual(residentsNeedingAPerson(looping, { now: NOW }).map((n) => [n.name, n.need, n.resume]), [["labeler", "crash-loop", true], ["triage", "egress-lost", false], ["triage", "egress-unread", false], ["labeler", "twin", false]], "Resume answers the crash loop's stored pause, never the name beside it");
  // Needs a look draws the same order, kind by kind: labeler's crash loop before triage's egress lines, though triage
  // comes first in the block.
  const loopLook = String(residentsNeeds({ role: "operator", now: NOW, data: { snapshot: { residents: looping, parked: [] } } }));
  const at = ["<b class=\"code\">labeler</b> stopped in a crash loop", "<b class=\"code\">triage</b> runs with its egress grant lost", "<b class=\"code\">triage</b> runs with its egress grant unconfirmed", "<b class=\"code\">labeler</b> is held under"].map((line) => loopLook.indexOf(line));
  assert.ok(at.every((i, k) => i >= 0 && (k === 0 || i > at[k - 1])), JSON.stringify(at));
  // An exit 2 whose pause is not stored (its read failed, its store waits, or a Resume cleared it a tick ago) is named
  // by both lists for every role: a role's row says it as `exit2`, never by a reason code a viewer's row does not hold.
  const exited = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => ({ residents: [{ ...triage, status: { ...triage.status, state: "paused", reason: "exit-2", segment: null } }, labeler], unreadable: null }) });
  assert.deepEqual([residentsForRole(exited, "viewer").rows[0].reason, residentsForRole(exited, "viewer").rows[0].exit2], [undefined, true]);
  for (const got of [exited, residentsForRole(exited, "operator"), residentsForRole(exited, "viewer"), agentResidents(exited), agentResidents(residentsForRole(exited, "viewer")), stateOf({ residents: exited }, "agent", { now: NOW }).residents]) {
    assert.deepEqual(residentsNeedingAPerson(got, { now: NOW }).map((n) => [n.name, n.need, n.resume]), [["triage", "exit-2", false]], "Needs you");
    assert.deepEqual(residentNeeds(got.rows, undefined, { now: NOW }).filter((n) => n.kind).map((n) => [n.r.name, n.kind]), [["triage", "exit-2"]], "Needs a look");
  }
  for (const role of ["operator", "viewer", "agent"]) assert.match(String(residentsNeeds({ role, now: NOW, data: { snapshot: { residents: exited, parked: [] } } })), /<b class="code">triage<\/b> exited 2, a refusal a restart would not change/, role);
  // An unconfirmed grant needs a person only once it lasts: once no check has read the proxy for longer than two of its
  // worker's checks, judged at the view's clock, and never without one; its page says it from the first such check
  // (issue #1167: beside what it reaches, the tab's card saying no problem of its own).
  assert.equal(RESIDENT_EGRESS_UNREAD_NEED_MS, 60_000);
  for (const [ago, named] of [[59_000, false], [61_000, true]]) {
    const unread = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => ({ residents: [{ ...triage, status: { ...triage.status, egressUnread: { since: new Date(NOW - ago).toISOString() } } }, labeler], unreadable: null }) });
    for (const got of [unread, residentsForRole(unread, "operator"), residentsForRole(unread, "viewer"), agentResidents(unread)]) assert.deepEqual(residentsNeedingAPerson(got, { now: NOW }).map((n) => n.need), named ? ["egress-unread"] : [], `${ago} ms`);
    assert.deepEqual(residentsNeedingAPerson(unread).map((n) => n.need), [], "no clock, not named");
    for (const role of ["operator", "viewer"]) {
      const snapshot = { queue: {}, residents: unread, parked: [] };
      assert.equal(/egress grant unconfirmed since/.test(String(residentsNeeds({ role, now: NOW, data: { snapshot } }))), named, `${ago} ms, ${role}: Needs a look`);
      const page = String((await renderPage("overview", { query: {}, session: { name: role === "operator" ? "ops" : "watcher", role }, data: { page: "overview", now: NOW, snapshot } })).html);
      assert.equal(/<b class="ny__t">triage resident whose egress grant no check can confirm/.test(page), named, `${ago} ms, ${role}: Needs you`);
      assert.match(String(residentGets({ role, now: NOW, query: { name: "triage" }, data: { snapshot } })), /<b>Unconfirmed since/, `${ago} ms, ${role}: its page at once`);
    }
  }
  // A spent hold is said only of a resident that runs or is about to, whatever else is named of it: never beside a
  // crash loop, a refusal or an exit 2, nor of one paused under a worker name two workers carry; beside a shared name
  // or an egress need of one that runs, it is.
  const spentRow = (over) => ({ name: "triage", side: "model", spend: { spent: true }, state: "running", lease: { host: "build3", generation: 7 }, ...over });
  const holdLines = (row) => residentNeeds([row], undefined, { now: NOW }).filter((n) => String(n.said).startsWith("spent its day hold")).length;
  for (const over of [{ state: "crash-loop" }, { state: "refused" }, { state: "paused", exit2: true }, { state: "paused", elsewhere: { host: "build3", why: "twin" } }, { state: "paused" }, { state: "stopped" }]) assert.equal(holdLines(spentRow(over)), 0, JSON.stringify(over));
  for (const state of ["starting", "running", "restarting"]) assert.equal(holdLines(spentRow({ state, elsewhere: { host: "build3", why: "twin" } })), 1, state);
  assert.equal(holdLines(spentRow({ at: new Date(NOW - 10_000).toISOString(), egressLost: { at: lost.at, stayed: false } })), 1, "beside an egress need");
  // A person's pause on a spent day leaves Needs a look empty, and its sentence stays true: none runs past its hold.
  const held = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => ({ residents: [{ ...triage, status: { ...triage.status, state: "paused", reason: "paused", segment: null }, paused: { by: "ops", at: new Date(NOW - MIN).toISOString(), kind: "person" } }, RESIDENTS_READ.residents[1]], unreadable: null }) });
  assert.equal(residentsForRole(held, "operator").rows[0].spend.spent, true);
  assert.match(String(residentsNeeds({ role: "operator", now: NOW, data: { snapshot: { residents: held, parked: [] } } })), /<p class="note">Nothing: no resident is in a crash loop, .*, asking a question or running past its hold\.<\/p>/);
  // What its worker last said is not now: a status past its cadence, or a running one whose lease is gone, names no
  // egress fact; a twin is judged from the lease, so it stays.
  for (const over of [{ status: { ...read.residents[0].status, at: new Date(NOW - 120_000).toISOString() } }, { lease: null }]) {
    const quiet = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => ({ residents: [{ ...read.residents[0], ...over }, read.residents[1]], unreadable: null }) });
    for (const got of [quiet, residentsForRole(quiet, "viewer"), agentResidents(quiet)]) assert.deepEqual(residentsNeedingAPerson(got, { now: NOW }).map((n) => n.need), ["twin"], JSON.stringify(Object.keys(over)));
    // Drawn, by the view's clock: Overview's line and its Needs you card count the twin alone, and Needs a look names
    // no egress fact beside it.
    const snapshot = { queue: {}, residents: quiet, parked: [] };
    for (const role of ["operator", "viewer"]) {
      const page = String((await renderPage("overview", { query: {}, session: { name: role === "operator" ? "ops" : "watcher", role }, data: { page: "overview", now: NOW, snapshot } })).html);
      assert.match(page, /<span id="p-headline" data-panel>[^<]*Needs you: 1 to fix\./, `${role}: the line under the title`);
      // Issue #1356: Home's Needs you draws the twin's item, and says what was not read beside it (never a count as whole).
      assert.match(page, /<section id="p-wh-you" data-panel>[^]*?labeler[^]*?could not be read/, `${role}: Needs you's item, and that the failed jobs and the doctor were not read`);
      assert.doesNotMatch(page, /resident with its egress grant lost|resident whose egress grant no check can confirm/, `${role}: no egress row`);
      const look = String(residentsNeeds({ role, now: NOW, data: { snapshot } }));
      assert.doesNotMatch(look, /egress grant/, `${role}: Needs a look`);
      assert.match(look, /<b class="code">labeler<\/b> is held under the worker name build3/, role);
    }
  }

  // Needs a look: an operator reads what failed and its code; a viewer and an agent the fixed words of what it reaches.
  // Triage runs, so its spent hold is still said, last, and its status's reason is that line's code alone.
  const look = (role) => String(residentsNeeds({ role, now: NOW, data: { snapshot: { residents: view, parked: [] } } }));
  const op = look("operator");
  assert.match(op, /<b class="code">triage<\/b> runs with its egress grant lost since <time datetime="2026-10-08T15:36:00.000Z" data-time="clock">2026-10-08 15:36 UTC<\/time>: the proxy could not be connected to its network again, so it reaches no host until a check writes its grant again; its container keeps running <span class="code">connect<\/span>/);
  assert.match(op, /<b class="code">triage<\/b> runs with its egress grant unconfirmed since <time datetime="2026-10-08T15:37:38.000Z" data-time="clock">2026-10-08 15:37 UTC<\/time>: its egress check could not inspect the proxy \(removed, or its runtime not answering\), so no check can confirm or restore its grant until one inspects the proxy again; its container keeps running<\/p>/);
  assert.match(op, /<b class="code">labeler<\/b> is held under the worker name build3, which two workers carry, and the one without its lease starts nothing: give each host its own PI_WORKER_NAME<\/p>/);
  assert.ok(op.indexOf("egress grant lost") < op.indexOf("egress grant unconfirmed") && op.indexOf("egress grant unconfirmed") < op.indexOf("two workers carry"), "in the order the card states");
  assert.ok(op.indexOf("two workers carry") < op.indexOf("spent its $4.00 day hold"), "the spent hold last");
  assert.equal((op.match(/<span class="code">hold-spent<\/span>/g) ?? []).length, 1, "the status's reason beside the spent hold alone");
  assert.equal((op.match(/>Open</g) ?? []).length, 4, "each opens the resident's page");
  for (const role of ["viewer", "agent"]) {
    const words = look(role);
    assert.match(words, /runs with its egress grant lost since .*: its proxy is off its network, so it reaches no host until a check writes its grant again; its container keeps running<\/p>/, role);
    assert.doesNotMatch(words, /connect|could not be connected/, `${role}: no cause`);
    assert.match(words, /egress grant unconfirmed since/, role);
    assert.match(words, /give each host its own PI_WORKER_NAME/, role);
  }
  assert.match(look("viewer").replace(/<[^>]+>/g, ""), /crash loops first, then refusals, exits 2, egress lost or unconfirmed, shared worker names, questions and holds spent/);
  const stayedLook = String(residentsNeeds({ role: "viewer", now: NOW, data: { snapshot: { residents: stayed, parked: [] } } }));
  assert.match(stayedLook, /its proxy stayed on its network without its grant, so it may reach more than its own hosts/);

  // Needs you: each need one to fix, Open to its page, the same fixed words for both roles.
  for (const role of ["operator", "viewer"]) {
    const page = String((await renderPage("overview", { query: {}, session: { name: role === "operator" ? "ops" : "watcher", role }, data: { page: "overview", now: NOW, snapshot: { queue: {}, residents: view } } })).html);
    assert.match(page, /<b class="ny__t">triage resident with its egress grant lost: it reaches no host<\/b>[^]*?href="\/automation\/residents\/triage"><svg[^]*?<\/svg>Open its page<\/a>/, role);
    assert.match(page, /<b class="ny__t">triage resident whose egress grant no check can confirm: its proxy could not be inspected<\/b>[^]*?href="\/automation\/residents\/triage"><svg[^]*?<\/svg>Open its page<\/a>/, role);
    assert.match(page, /<b class="ny__t">labeler resident on a worker name two workers carry: give each host its own PI_WORKER_NAME<\/b>[^]*?href="\/automation\/residents\/labeler"><svg[^]*?<\/svg>Open its page<\/a>/, role);
    assert.match(page.replace(/<[^>]+>/g, " "), /\b3\s+to fix\b/, role);
  }
  const stayedPage = String((await renderPage("overview", { query: {}, session: { name: "ops", role: "operator" }, data: { page: "overview", now: NOW, snapshot: { queue: {}, residents: stayed } } })).html);
  assert.match(stayedPage, /<b class="ny__t">triage resident with its egress grant lost: it may reach more than its own hosts/);
  // A crash loop's stored pause offers Resume on its own row, never on the twin row beside it.
  const loopPage = String((await renderPage("overview", { query: {}, session: { name: "ops", role: "operator" }, data: { page: "overview", now: NOW, snapshot: { queue: {}, residents: looping } } })).html);
  assert.match(loopPage, /<b class="ny__t">labeler resident in a crash loop<\/b>[^]*?data-action="resident-resume"[^]*?value="labeler"><button class="btn btn--sm" type="submit"><svg[^]*?<\/svg>Resume<\/button>/);
  assert.match(loopPage, /<b class="ny__t">labeler resident on a worker name two workers carry: give each host its own PI_WORKER_NAME<\/b>[^]*?href="\/automation\/residents\/labeler"><svg[^]*?<\/svg>Open its page<\/a>/);
});

test("Spend's Capacity: residents' share of memory, from the registry rows the capacity view itself reads; nothing said where none reserves (#1136)", async () => {
  const draw = async (rows, incomplete = null) => {
    const reads = { capacity: async () => ({ fleet: { promisedMemPerMille: 500, busiestHourMs: NOW }, hosts: [] }), hosts: async () => ({ hosts: rows, ...(incomplete ? { incomplete } : {}) }) };
    const pricing = { listPricedModels: () => [], getPricedModel: () => null, isZeroRated: () => false, reprice: () => ({ usd: 0 }), piAiVersion: () => "fixture" };
    const insights = await assembleInsightsView({ valkeyUrl: "redis://fixture.invalid/0", logsDir: "/nowhere" }, "24h", { view: "capacity", pricing, nowMs: NOW, reads });
    return String(capacityMemory({ data: { insights } })).replace(/<[^>]+>/g, "");
  };
  assert.match(await draw([{ name: "build3", budgetMemMiB: "6656", residentMemMiB: "1536", residentCpuCenti: "75", residentCount: "2" }, { name: "mini1", budgetMemMiB: "8192", residentMemMiB: "0", residentCpuCenti: "0", residentCount: "0" }]), /Residents: 2 reserve 1\.5 GiB, 18\.8% of the memory on its host, taken off the budget before any job is admitted\./);
  assert.match(await draw([{ name: "build3", budgetMemMiB: "6656", residentMemMiB: "1536", residentCount: "2" }], "1 of 3 hosts"), /; of the hosts read\./);
  // One resident reserves, in the singular; a host whose memory budget is off gives no share to take it of.
  assert.match(await draw([{ name: "mini2", budgetMemMiB: "off", residentMemMiB: "1024", residentCount: "1" }]), /Residents: 1 reserves 1 GiB, taken off the budget before any job is admitted\./);
  assert.doesNotMatch(await draw([{ name: "mini1", budgetMemMiB: "8192", residentMemMiB: "0", residentCount: "0" }, { name: "mini2", budgetMemMiB: "8192" }]), /Residents/, "none reserved, or none published: nothing said");
});

// ---- the two tools, over the worker's own pause hash ---------------------------------------------------------------------

const url = process.env.VALKEY_TEST_URL;
const skip = url ? false : "needs VALKEY_TEST_URL";
let redis = null;
const names = [];
/** Database 0, the suite's shared never-flushed database: every name here is unique and its field removed after. */
function liveClient() {
  if (redis === null) {
    const u = new URL(url);
    u.pathname = "/0";
    redis = makeRedisClient(u.toString());
    redis.on("error", () => {});
  }
  return redis;
}
const fresh = () => {
  const name = `r${randomBytes(6).toString("hex")}`;
  names.push(name);
  return name;
};
test.after(async () => {
  if (redis === null) return;
  for (const name of names) await redis.hdel("resident:paused", name);
  await redis.quit();
});
/** The fleet's queues as a tool's snapshot reads them: none paused, so the kill switch holds no resident. */
const runningFleet = { snapshot: async () => ({ queue: {}, queueCounts: [{ queue: "pi-jobs", paused: false }, { queue: "pi-jobs@build3", paused: false }] }) };
const fileFor = (name, over = {}) => ({ version: 14, triggers: [], residents: { [name]: { ...RESIDENTS_FILE.residents.triage, exchange: undefined, ...over } } });
const toolAudit = (fail = false) => {
  const rows = [];
  return { rows, append(row) { if (fail) throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); rows.push(row); return row; } };
};

test("dispatch_resident_pause, headless and granted: a person row written through an audited write, and none when the audit cannot be written (#1136)", { skip }, async () => {
  const name = fresh();
  const w = deployment(fileFor(name));
  const residents = makeResidentsService({ triggersPath: w.triggersPath, redis: liveClient(), now: () => NOW });
  const audit = toolAudit();
  const out = await executeToolAction("dispatch_resident_pause", { name }, {}, { paths: w, env: {}, granted: true, audit, actor: { name: "automation", role: "agent" }, residents, fleet: {}, now: () => NOW });
  assert.equal(out.applied, true);
  const row = (await readResidentPauses(liveClient())).pauses[name];
  assert.deepEqual({ by: row.by, kind: row.kind, at: row.at }, { by: "automation", kind: "person", at: new Date(NOW).toISOString() });
  assert.deepEqual(audit.rows.map((r) => [r.action, r.kind, r.target, r.outcome]), [["write", "resident-pause", name, "ok"], ["write-applied", "resident-pause", name, "ok"]], "a write row whose kind names it, before the write, and its receipt");
  // An audit that cannot be written: nothing is paused.
  const other = fresh();
  const w2 = deployment(fileFor(other));
  await assert.rejects(() => executeToolAction("dispatch_resident_pause", { name: other }, {}, { paths: w2, env: {}, granted: true, audit: toolAudit(true), actor: { name: "automation", role: "agent" }, residents: makeResidentsService({ triggersPath: w2.triggersPath, redis: liveClient(), now: () => NOW }), fleet: {}, now: () => NOW }));
  assert.equal((await readResidentPauses(liveClient())).pauses[other], undefined, "no row without its audit row");
});

test("dispatch_resident_resume: refused headless (a resume needs a person's Confirm); with a person's Confirm it clears the row it was shown (#1136)", { skip }, async () => {
  const name = fresh();
  const w = deployment(fileFor(name));
  const residents = makeResidentsService({ triggersPath: w.triggersPath, redis: liveClient(), now: () => NOW });
  await setResidentPaused(liveClient(), name, { by: "build3", kind: "crash-loop", now: () => NOW });
  await assert.rejects(() => executeToolAction("dispatch_resident_resume", { name }, {}, { paths: w, env: {}, granted: true, audit: toolAudit(), actor: { name: "automation", role: "agent" }, residents, fleet: runningFleet, now: () => NOW }), /resident-resume is confirm/);
  assert.equal((await readResidentPauses(liveClient())).pauses[name].kind, "crash-loop", "still paused");
  const asked = [];
  const ui = { hasUI: true, ui: { confirm: async (title, message) => (asked.push(`${title}\n${message}`), true) } };
  const audit = toolAudit();
  const out = await executeToolAction("dispatch_resident_resume", { name }, ui, { paths: w, env: {}, granted: false, audit, actor: { name: "ops", role: "operator" }, residents, fleet: runningFleet, now: () => NOW });
  assert.equal(out.applied, true);
  assert.match(asked[0], /It is stopped by a stored pause: a crash loop/, "the dialog names the kind");
  assert.match(asked[0], /by build3 at \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC(?!\d)/, "and when, as the console writes a time");
  assert.doesNotMatch(asked[0], /T\d{2}:\d{2}:\d{2}\.\d{3}Z/, "never the stored ISO");
  assert.match(asked[0], /day hold/, "and what a model side spends");
  assert.equal((await readResidentPauses(liveClient())).pauses[name], undefined, "cleared");
  assert.deepEqual(audit.rows.map((r) => [r.action, r.kind, r.outcome]), [["write", "resident-resume", "ok"], ["write-applied", "resident-resume", "ok"]]);
});

// ── Issue #1162: a resident's pages ──────────────────────────────────────────────────────────────────────────────────

/** The fixture's block with `pages` on triage (a version 15 file), and triage's pages kept in a store on this host. */
function pagesDeployment() {
  const file = { ...RESIDENTS_FILE, version: 15, residents: { ...RESIDENTS_FILE.residents, triage: { ...RESIDENTS_FILE.residents.triage, pages: { maxFiles: 10 } } } };
  const w = deployment(file);
  const pages = join(w.dir, "pages");
  const artifactsDir = join(w.dir, "artifacts");
  mkdirSync(pages);
  writeFileSync(join(pages, "overview.html"), "<!doctype html><p>open</p>");
  keepResidentPages({ dir: pages, artifactsDir, name: "triage", limits: { maxFiles: 10, maxFileBytes: 1 << 20, maxTotalBytes: 1 << 20 }, now: () => NOW });
  return { ...w, artifactsDir };
}

test("a resident's page reads its pages from this host's store for an operator and a viewer alike; an entry without pages says off; another host's are not read here (issue #1162)", () => {
  const w = pagesDeployment();
  const feedRead = () => ({ lines: [], days: 0 });
  const auditRead = () => ({ rows: [] });
  for (const operator of [true, false]) {
    const here = readResidentLocal({ name: "triage", triggersPath: w.triggersPath, logsDir: w.logsDir, residentsDir: "/residents", artifactsDir: w.artifactsDir, selfHost: "build3", operator, feedRead, auditRead });
    assert.equal(here.pages.state, "kept");
    assert.deepEqual(here.pages.files.map((f) => [f.name, f.size, f.changedAt, f.leftAt]), [["overview.html", 26, new Date(NOW).toISOString(), null]]);
    assert.equal(here.pages.host, "build3");
  }
  const off = readResidentLocal({ name: "labeler", triggersPath: w.triggersPath, logsDir: w.logsDir, residentsDir: "/residents", artifactsDir: w.artifactsDir, selfHost: "build3", feedRead, auditRead });
  assert.deepEqual(off.pages, { state: "off" });
  const elsewhere = readResidentLocal({ name: "triage", triggersPath: w.triggersPath, logsDir: w.logsDir, residentsDir: "/residents", artifactsDir: w.artifactsDir, selfHost: "mini1", feedRead, auditRead, pagesRead: () => assert.fail("not read on another host") });
  assert.equal(elsewhere.pages, undefined);
  const none = readResidentLocal({ name: "triage", triggersPath: w.triggersPath, logsDir: w.logsDir, residentsDir: "/residents", artifactsDir: join(w.dir, "empty"), selfHost: "build3", feedRead, auditRead });
  assert.deepEqual(none.pages, { state: "none" });
  assert.deepEqual(residentPagesOf({ unreadable: "EACCES" }), { state: "unreadable" });
});

test("residentPagesView: what the Pages card draws for each state, the folder's files by name then those that left, text opened inside the console (#1192) and anything else through /api/artifact, nothing for an agent (issue #1162)", () => {
  const file = (name, leftAt = null) => ({ name, size: 2048, type: "text/plain", changedAt: "2026-11-30T09:00:00.000Z", leftAt, keepUntil: leftAt ? "2026-12-14T09:00:00.000Z" : null });
  const kept = { state: "kept", readAt: "2026-11-30T09:01:00.000Z", maxFiles: 20, files: [file("z.txt"), file("old.txt", "2026-11-29T09:00:00.000Z"), file("a.html"), file("older.txt", "2026-11-28T09:00:00.000Z")], dropped: { size: 1 }, host: "build3" };
  const view = residentPagesView(kept, { role: "viewer", name: "triage", selfHost: "build3" });
  assert.deepEqual(view.rows.map((r) => [r.name, r.left, r.sizeText]), [["a.html", false, "2 KB"], ["z.txt", false, "2 KB"], ["old.txt", true, "2 KB"], ["older.txt", true, "2 KB"]]);
  assert.equal(view.rows[0].href, "/runs/kept?resident=triage&name=a.html", "this host's text: the console's own page, no host named");
  assert.equal(residentPagesView(kept, { role: "operator", name: "triage", selfHost: "mini1" }).rows[0].href, "/runs/kept?resident=triage&name=a.html&host=build3", "another host's: named, so the frame's route asks it");
  const image = residentPagesView({ ...kept, files: [{ ...file("chart.png"), type: "image/png" }] }, { role: "viewer", name: "triage", selfHost: "build3" });
  assert.equal(image.rows[0].href, "/api/artifact?resident=triage&name=chart.png", "an image is the file itself, which the route draws inline");
  assert.deepEqual([view.readAt, view.dropped, view.host], ["2026-11-30T09:01:00.000Z", { size: 1 }, "build3"]);
  assert.equal(residentPagesView(kept, { role: "agent", name: "triage" }), null, "an agent reads no file a resident kept");
  assert.deepEqual(residentPagesView(kept, { role: "viewer", name: "triage", pagesOn: false }), { state: "off" });
  assert.deepEqual(residentPagesView({ state: "off" }, { role: "viewer", name: "triage" }), { state: "off" });
  assert.deepEqual(residentPagesView({ ...kept, maxFiles: 0, files: [] }, { role: "viewer", name: "triage" }), { state: "files-off", host: "build3", readAt: kept.readAt });
  assert.deepEqual(residentPagesView({ unasked: true }, { role: "viewer", name: "triage" }), { state: "unknown" });
  assert.deepEqual(residentPagesView(null, { role: "viewer", name: "triage" }), { state: "unknown" });
  assert.deepEqual(residentPagesView({ state: "none" }, { role: "viewer", name: "triage" }), { state: "none" });
  assert.deepEqual(residentPagesView({ state: "unreadable" }, { role: "viewer", name: "triage" }), { state: "unreadable" });
  assert.deepEqual(residentPagesView({ state: "elsewhere", host: "mini2", why: "earlier" }, { role: "viewer", name: "triage" }), { state: "elsewhere", why: "earlier", host: "mini2" });
});

test("the state carries whether a resident's pages are on for an operator and a viewer, and nothing of them for an agent (issue #1162)", async () => {
  const w = pagesDeployment();
  const view = await readResidentsView({ triggersPath: w.triggersPath, redis: {}, now: NOW, read: async () => RESIDENTS_READ });
  for (const role of ["operator", "viewer"]) assert.deepEqual(residentsForRole(view, role).rows.map((r) => [r.name, r.pagesOn]), [["triage", true], ["labeler", false]], role);
  assert.ok(agentResidents(view).rows.every((r) => !("pagesOn" in r) && !("pages" in r)), "an agent's rows carry nothing of the pages");
  assert.ok(agentResidents(residentsForRole(view, "operator")).rows.every((r) => !("pagesOn" in r)));
});

// ── Issue #1164: a resident's living page ───────────────────────────────────────────────────────────────────────────

const LIVING = judgeResidentPage(Buffer.from(JSON.stringify({ version: 1, updatedAt: "2026-10-08T15:38:40Z", tone: "attention", summary: "Two wait on you <b>now</b>.", blocks: [{ type: "table", title: "Latest", columns: ["Issue", "Run", "Note"], rows: [[{ item: "github:acme/web#145" }, { job: "gh-03a9" }, "<script>x</script>"], [{ item: "github:evil/other#1" }, { job: "gh-ffff" }, "plain"]] }, { type: "numbers", items: [{ label: "Sorted", value: 18 }] }] })));
const READ_AT = new Date(NOW - 60_000).toISOString();
const HEAD_READ = { head: LIVING.head, readAt: READ_AT, refusal: null };

test("the state carries a page's head for an operator with its summary, for a viewer without the resident's words, and for an agent as counts, times and closed words (issue #1164)", async () => {
  const w = pagesDeployment();
  const seen = [];
  const read = async (_redis, names, opts) => (seen.push(opts.pageFor), { ...RESIDENTS_READ, residents: RESIDENTS_READ.residents.map((r) => (r.name === "triage" ? { ...r, page: HEAD_READ } : r)) });
  const view = await readResidentsView({ triggersPath: w.triggersPath, redis: {}, now: NOW, read });
  assert.deepEqual(seen, [["triage"]], "the head is asked for the entries with pages alone");
  const op = residentsForRole(view, "operator").rows[0].page;
  const viewer = residentsForRole(view, "viewer").rows[0].page;
  assert.deepEqual(op, { tone: "attention", updatedAt: "2026-10-08T15:38:40Z", readAt: READ_AT, counts: { blocks: 2, numbers: 1, tables: 1, rows: 2, lists: 0, texts: 0, questions: 0 }, refusal: null, summary: "Two wait on you <b>now</b>." });
  assert.equal(viewer.summary, undefined, "a viewer never reads the resident's words");
  assert.deepEqual({ ...viewer }, { tone: op.tone, updatedAt: op.updatedAt, readAt: op.readAt, counts: op.counts, refusal: null });
  assert.equal(residentsForRole(view, "operator").rows[1].page, null, "no pages, no page");
  const agent = agentResidents(view).rows[0].page;
  assert.deepEqual(agent, { tone: "attention", updatedAt: "2026-10-08T15:38:40Z", readAt: READ_AT, counts: op.counts, refusal: null });
  assert.deepEqual(agentResidents(residentsForRole(view, "operator")).rows[0].page, agent, "the same from an operator's document");
  assert.ok(!JSON.stringify(agentResidents(view)).includes("Two wait"), "no word of the resident's reaches an agent");
  assert.deepEqual(residentPageHeadFor({ entry: { pages: {} }, page: { unreadable: "ETIMEDOUT" } }, "viewer"), { unknown: true });
  assert.deepEqual(residentPageHeadFor({ entry: { pages: {} }, page: { absent: true } }, "viewer"), { absent: true });
  assert.deepEqual(residentPageHeadFor({ entry: { pages: {} } }, "viewer"), { absent: true });
});

test("the six states of a page, never blank: live, not switched on, refused, stale after ten minutes while running, stopped, not known; and none before the first page (issue #1164)", () => {
  const head = residentPageHeadFor({ entry: { pages: {} }, page: HEAD_READ }, "operator");
  const row = (over) => ({ state: "running", pagesOn: true, page: head, ...over });
  assert.equal(RESIDENT_PAGE_STALE_MS, 600_000);
  assert.equal(residentPageState(row(), { now: NOW }).state, "live");
  assert.equal(residentPageState(row(), { now: NOW }).summary, "Two wait on you <b>now</b>.");
  assert.equal(residentPageState(row({ page: null, pagesOn: false }), { now: NOW }).state, "off");
  assert.equal(residentPageState(row({ page: { ...head, refusal: { reason: "page-invalid", at: READ_AT } } }), { now: NOW }).state, "refused");
  assert.equal(residentPageState(row(), { now: Date.parse(READ_AT) + RESIDENT_PAGE_STALE_MS + 1 }).state, "stale");
  assert.equal(residentPageState(row(), { now: Date.parse(READ_AT) + RESIDENT_PAGE_STALE_MS }).state, "live", "ten minutes exactly is not stale yet");
  for (const state of ["stopped", "paused", "crash-loop", "refused", "elsewhere"]) assert.equal(residentPageState(row({ state }), { now: NOW + 3_600_000 }).state, "stopped", state);
  assert.equal(residentPageState(row({ page: { unknown: true } }), { now: NOW }).state, "unknown");
  assert.equal(residentPageState(row({ page: undefined }), { now: NOW }).state, "unknown");
  assert.equal(residentPageState(row({ page: { absent: true } }), { now: NOW }).state, "none");
});

test("the page card's read: an operator gets the blocks numbers first, an item linked only for a repository the entry reads and a run only where it exists; a viewer the state and the times; an agent nothing (issue #1164)", async () => {
  const read = { ...HEAD_READ, page: LIVING.page };
  const reads = { triggers: [], repos: ["github:acme/web"], folders: [] };
  const op = residentPageView(read, { role: "operator", reads, runExists: (id) => id === "gh-03a9" });
  assert.deepEqual(op.blocks.map((b) => b.type), ["numbers", "table"], "numbers first, then the rest as the resident ordered them");
  const [first, second] = op.blocks[1].rows;
  assert.deepEqual(first[0], { item: "github:acme/web#145", repo: "github:acme/web", number: 145, linked: true });
  assert.deepEqual(second[0], { item: "github:evil/other#1", repo: "github:evil/other", number: 1, linked: false }, "a repository it does not read is never linked");
  assert.deepEqual([first[1], second[1]], [{ job: "gh-03a9", linked: true }, { job: "gh-ffff", linked: false }]);
  assert.equal(first[2], "<script>x</script>", "the words as written: the card draws them escaped");
  assert.equal(op.summary, "Two wait on you <b>now</b>.");
  const viewer = residentPageView(read, { role: "viewer", reads, runExists: () => true });
  assert.deepEqual(viewer, { tone: "attention", updatedAt: "2026-10-08T15:38:40Z", readAt: READ_AT, refusal: null });
  assert.equal(residentPageView(read, { role: "agent" }), null);
  assert.deepEqual(residentPageView({ ...HEAD_READ, page: null, unknown: true }, { role: "operator" }).blocks, [], "a page this console cannot take draws no block");
  // The full read goes through the worker's reader with the page, and refuses what is no resident's name.
  const asked = [];
  assert.deepEqual(await readResidentLivingPage({}, "triage", { read: async (_r, name, opts) => (asked.push([name, opts.full]), read) }), read);
  assert.deepEqual(asked, [["triage", true]]);
  assert.deepEqual(await readResidentLivingPage({}, "pi-x"), { unreadable: "unavailable" });
  assert.deepEqual(await readResidentLivingPage(null, "triage"), { unreadable: "unavailable" });
});

// ---- issue #1166: a resident's questions: Needs a look, and what its page's card reads ----

const askedRow = (name, id, over = {}) => ({ target: null, kind: null, jobId: null, resident: name, project: null, parkedAt: NOW - 600_000, ageMs: 600_000, answered: false, chainCount: null, question: { id: id.repeat(64), state: "open", resident: name, mode: "page", cue: "input", cueWords: "Awaiting input", options: "free-text", askCount: 1, generation: 1, askedRunId: "d".repeat(64), askedAt: NOW - 600_000, expiresAt: NOW + 1, runs: [] }, ...over });

test("issue #1166: Needs a look names a resident that asks questions on its page, counted from the parked rows, after exits 2 and before holds spent, opening its page; one whose parked list was not read is not counted", () => {
  const asks = residentAsks({ parked: [askedRow("labeler", "e"), askedRow("labeler", "f"), askedRow("triage", "a", { answered: true }), { jobId: "gh-1", answered: false }] });
  assert.deepEqual([asks.read, [...asks.counts]], [true, [["labeler", 2]]]);
  assert.deepEqual(residentAsks({ parked: [askedRow("labeler", "e")], parkedUnreachable: "x" }), { read: false, counts: new Map() });
  assert.deepEqual(residentAsks(null).read, false);
  const rows = [{ name: "triage", state: "crash-loop" }, { name: "labeler", state: "running" }];
  const needs = residentNeeds(rows, asks);
  assert.deepEqual(needs.map((n) => [n.r.name, n.icon, n.act]), [["triage", "failed", "resume"], ["labeler", "parked", "open"]]);
  assert.equal(needs[1].said, "asks 2 questions on its page, which a person answers there");
  assert.equal(residentNeeds([{ name: "labeler", state: "running" }], { read: true, counts: new Map([["labeler", 1]]) })[0].said, "asks a question on its page, which a person answers there");
  assert.deepEqual(residentNeeds(rows), residentNeeds(rows, { read: false, counts: new Map() }), "no asks given, none counted");
  const card = (parked, extra = {}) => String(residentsNeeds({ role: "viewer", now: NOW, data: { snapshot: { residents: { state: "read", rows: [], unreadable: null }, parked, ...extra } } }));
  assert.match(card(undefined), /whether one asks a question is not known, since the parked questions could not be read/);
  assert.match(card([]), /Nothing: no resident is in a crash loop, refused, stopped after an exit 2, running with its egress grant lost or with it unconfirmed for more than a minute, held under a worker name two workers carry, asking a question or running past its hold\./);
});

const PAGE_Q = (blocks) => judgeResidentPage(Buffer.from(JSON.stringify({ version: 1, updatedAt: "2026-10-08T15:38:40Z", tone: "attention", summary: "Two wait on you.", blocks })), { questions: true }).page;
const ROUTE_BLOCK = { type: "question", key: "route", cue: "decision", options: "choice", item: "github:acme/api#140", question: "Which <queue>?", choices: [{ key: "fix", label: "Queue a fix" }, { key: "skip", label: "Leave it" }] };
const REPRO_BLOCK = { type: "question", key: "repro", cue: "owner-decision", options: "approve-decline", question: "Label needs-repro?" };

test("issue #1166: what the page's card reads of its questions: each block's state and times for every role; its words, its choices and who answered what and when for an operator; ids and closed words for an agent", async () => {
  const page = PAGE_Q([{ type: "numbers", items: [{ label: "Sorted", value: 18 }] }, ROUTE_BLOCK, REPRO_BLOCK]);
  const { residentPageQuestions } = await import("@edgehero/pi-dispatch/resident-view");
  const [route, repro] = residentPageQuestions(page);
  const { residentQuestionId } = await import("@edgehero/pi-dispatch/question-record");
  const answered = { id: residentQuestionId("triage", "route"), state: "claimed", mode: "page", resident: "triage", key: "route", cue: "decision", options: "choice", choices: ROUTE_BLOCK.choices, generation: 2, askCount: 1, askedRunId: route.digest, askedAt: Date.parse("2026-10-08T15:00:00Z"), expiresAt: 1, runs: [], text: "Which <queue>?", item: "github:acme/api#140", answer: { decisionId: "c-1", actor: { kind: "operator", id: "h" }, by: "rob", choice: "fix", text: "", at: Date.parse("2026-10-08T15:10:00Z"), delivered: { seq: 4, at: Date.parse("2026-10-08T15:10:03Z") } } };
  const older = { ...answered, id: residentQuestionId("triage", "repro"), key: "repro", state: "answered", askedRunId: "0".repeat(64), options: "approve-decline", choices: undefined };
  const records = new Map([["route", answered], ["repro", older]]);
  const op = residentPageQuestionsView(page, records, { role: "operator", name: "triage" });
  assert.deepEqual(op[0], { id: answered.id, state: "claimed", generation: 2, key: "route", cue: "decision", cueWords: "Awaiting decision", options: "choice", stateText: "answered, and in triage's /inbox", askedAt: answered.askedAt, answeredAt: answered.answer.at, deliveredAt: answered.answer.delivered.at, question: "Which <queue>?", item: "github:acme/api#140", request: null, choices: ROUTE_BLOCK.choices, answer: { by: "rob", at: answered.answer.at, decision: null, choice: "fix", text: "", decisionId: "c-1" } });
  assert.deepEqual([op[1].state, op[1].stateText, op[1].answer, op[1].generation], ["not-asked", residentQuestionStateText(null, "triage"), null, null], "a record of an earlier block is not this question yet");
  const viewer = residentPageQuestionsView(page, records, { role: "viewer", name: "triage" });
  assert.deepEqual(Object.keys(viewer[0]), ["id", "state", "generation", "cue", "cueWords", "options", "stateText", "askedAt", "answeredAt", "deliveredAt"], "no key: the block's key is the resident's own text, and its id names it");
  for (const secret of ["queue", "rob", "Queue a fix", "acme/api", "route", "repro"]) assert.equal(JSON.stringify(viewer).includes(secret), false, secret);
  assert.deepEqual(residentPageQuestionsView(page, records, { role: "agent", name: "triage" }), [{ id: answered.id, state: "claimed", generation: 2 }, { id: older.id, state: "not-asked", generation: null }]);
  assert.deepEqual(residentPageQuestionsView(page, null, { role: "viewer", name: "triage" }).map((q) => [q.state, q.stateText]), [["unknown", "not known: the question store could not be read"], ["unknown", "not known: the question store could not be read"]]);
  assert.deepEqual(residentPageQuestionsView(PAGE_Q([]), records, { role: "operator", name: "triage" }), []);
  assert.equal(residentQuestionStateText({ state: "answered" }, "triage"), "answered, waiting for triage", "a stopped resident's answer waits");
  assert.equal(residentQuestionStateText({ state: "withdrawn", closed: { cause: "policy" } }, "triage"), "withdrawn: triage's entry no longer asks questions");
  assert.equal(residentQuestionStateText({ state: "expired", closed: { cause: "unclaimed" } }, "triage"), "expired: answered, and triage did not start within 30 days to take it");
  assert.equal(residentQuestionStateText({ newer: true }, "triage"), "written by a newer release");
  // The read: one read of the records by the page's keys, or why not.
  const got = [];
  const redis = { async get() { return null; }, async mget(...keys) { got.push(keys); return keys.map((k) => (k.endsWith(answered.id) ? JSON.stringify({ version: 2, ...answered, worker: "mini2" }) : null)); } };
  const read = await readResidentQuestions(redis, "triage", page);
  assert.ok(read.records, JSON.stringify(read));
  assert.deepEqual([...read.records.keys()], ["route", "repro"]);
  assert.equal(read.records.get("route").answer.by, "rob");
  assert.equal(read.records.get("repro"), null);
  assert.deepEqual(got.length, 1);
  assert.deepEqual(await readResidentQuestions({ async get() { return null; }, async mget() { throw Object.assign(new Error("down"), { code: "ECONNREFUSED" }); } }, "triage", page), { unreadable: "ECONNREFUSED" });
  assert.deepEqual(await readResidentQuestions(redis, "Not A Name", page), { unreadable: "unavailable" });
  assert.deepEqual((await readResidentQuestions(redis, "triage", PAGE_Q([]))).records.size, 0);
});

// ── Issue #1167: a calmer Residents tab and resident page, each fact said once ──────────────────────────────────────────

test("issue #1167: a refusal names what to fix: one sentence per reason the worker refuses by, the same as docs/residents.md's table, both ways", () => {
  assert.deepEqual(Object.keys(RESIDENT_REFUSAL_FIX).sort(), [...RESIDENT_REFUSAL_REASONS].sort(), "every reason has its fix, and no fix names a reason the worker does not have");
  const doc = readFileSync(new URL("../../docs/residents.md", import.meta.url), "utf8");
  const table = doc.slice(doc.indexOf("| Reason | What to do |"));
  const rows = table.split("\n").slice(2).filter((line) => line.startsWith("| `"));
  const said = new Map();
  for (const row of rows) {
    const [codes, fix] = row.slice(2, -2).split(" | ");
    for (const code of codes.split(", ")) said.set(code.replaceAll("`", ""), fix.replaceAll("`", ""));
  }
  assert.deepEqual([...said.keys()].sort(), [...RESIDENT_REFUSAL_REASONS].sort(), "the docs' table names every reason once");
  for (const [code, fix] of said) assert.equal(RESIDENT_REFUSAL_FIX[code], fix, code);
  // An operator reads it beside the code, a viewer the sentence that says an operator has it.
  const card = (role) => textOf(residentsList({ role, now: NOW, query: { name: "triage" }, data: { snapshot: { residents: { state: "read", unreadable: null, rows: [{ name: "triage", entry: { worker: "build3", side: "none", restart: { maxRestarts: 5, withinMinutes: 10 } }, status: { state: "refused", reason: "host-budget", at: new Date(NOW).toISOString(), restarts: 0 }, paused: null, lease: null, segments: [] }] } } } }));
  assert.match(card("operator"), /Refused \(host-budget\)\. Free room on this host: one job of the default size must still fit beside it\. Its worker tries again on its own\./);
  assert.doesNotMatch(card("viewer"), /host-budget|Free room/);
  assert.match(card("viewer"), /What to fix is for operators\./);
  assert.equal(RESIDENT_STATE_MEANING.refused[1], "Fix what its card says to fix: the next try starts it", "its one action names what a person does");
  // Issue #1397: since the plan's job path a resident on a Google AI Ultra plan runs, so its card's capability refusal
  // has every resident's words, and no plan-only sentence is left.
  const capability = (ref) => textOf(residentsList({ role: "operator", now: NOW, query: { name: "triage" }, data: { snapshot: { residents: { state: "read", unreadable: null, rows: [{ name: "triage", entry: { worker: "build3", side: "model", models: [{ ref, decision: false }], restart: { maxRestarts: 5, withinMinutes: 10 } }, status: { state: "refused", reason: "auth-capability-unsupported", at: new Date(NOW).toISOString(), restarts: 0 }, paused: null, lease: null, segments: [] }] } } } }));
  for (const ref of ["google-ai-ultra/gemini-4-hydrogen", "anthropic/claude-opus-5-5"]) {
    assert.match(capability(ref), /Refused \(auth-capability-unsupported\)\. Its models and its subscription connection do not fit together/, ref);
    assert.doesNotMatch(capability(ref), /cannot run a resident|Gemini API key/, ref);
  }
});

test("issue #1167: the tab's residents in pairs: two that name each other share one exchange, in the block's order; one whose partner is missing or names another stands alone", () => {
  const r = (name, partner) => ({ name, exchange: partner ? { with: partner } : null });
  const groups = residentGroups([r("a", "b"), r("c", null), r("b", "a"), r("d", "e"), r("e", "x")]);
  assert.deepEqual(groups.map((g) => (g.pair ? g.pair.map((x) => x.name) : g.one.name)), [["a", "b"], "c", "d", "e"]);
  assert.deepEqual(residentGroups([r("a", "a")]).map((g) => g.one?.name), ["a"], "never a pair of one");
});

test("issue #1167: each card says what its resident does now: its living page's line, else one sentence of its state; the tab says a spent hold once, and a slot-after stack keeps Resume's preview under the cards", async () => {
  const w = deployment({ ...RESIDENTS_FILE, version: 15, residents: { ...RESIDENTS_FILE.residents, triage: { ...RESIDENTS_FILE.residents.triage, pages: {} } } });
  const read = { ...RESIDENTS_READ, residents: RESIDENTS_READ.residents.map((r) => (r.name === "triage" ? { ...r, page: HEAD_READ } : r)) };
  const view = await readResidentsView({ triggersPath: w.triggersPath, redis: {}, now: NOW, read: async () => read });
  const list = (role) => String(residentsList({ role, now: NOW, data: { snapshot: { residents: view } } }));
  const op = list("operator");
  assert.match(op, /<p class="rc-page"><span class="lp-line tone-attention">.*Two wait on you &lt;b&gt;now&lt;\/b&gt;\./, "its summary, escaped, with its tone");
  assert.doesNotMatch(op.slice(0, op.indexOf("rs-labeler")), /rc-say/, "a running resident with a page line says no second sentence");
  assert.match(op.slice(op.indexOf("rs-labeler")), /<p class="rc-say">.*Running for 3h 0m on build3, beat 18s ago\./, "one without a page says its state");
  const viewer = list("viewer");
  assert.doesNotMatch(viewer, /Two wait/, "a viewer never reads the resident's words");
  assert.match(viewer, /Its page asks for a look\./);
  // The spent hold, said once on the whole tab.
  const page = await renderPage("residents", { query: {}, session: { name: "ops", role: "operator" }, data: { page: "residents", now: NOW, snapshot: { residents: view, parked: [] } } });
  const html = String(page.html);
  assert.equal(html.match(/without its model key/g).length, 1, "a spent hold is said once, in Needs a look");
  assert.match(html, /<div class="stack" data-slot-after><section id="p-rs-needs" data-panel>[^]*<section id="p-rs-list" data-panel>[^]*<\/section><\/div>/, "Needs a look and the cards are one stack the preview opens after");
  assert.doesNotMatch(html, /p-rs-count|p-rs-running|p-rs-spend|p-rs-reserved/, "no number cards");
});

/** A page as the resident page draws it, with its living page read (`residentLiving`) and its local read. */
const livingView = (role, { living, local = null, residents, now = NOW, readOnly = false } = {}) => ({ role, now, readOnly, query: { name: "triage" }, session: { name: "ops", role }, data: { env: {}, snapshot: { residents }, residentLocal: local, residentLiving: living } });

test("issue #1167: Its page draws the living page with the console's own components: an operator its words escaped, numbers first, items linked only for a repository it reads and runs only where they exist; a viewer its tone, time and cue words; an agent its counts; never blank", async () => {
  const w = deployment({ ...RESIDENTS_FILE, version: 15, residents: { ...RESIDENTS_FILE.residents, triage: { ...RESIDENTS_FILE.residents.triage, pages: { questions: true } } } });
  const hostile = judgeResidentPage(Buffer.from(JSON.stringify({ version: 1, updatedAt: "2026-10-08T15:38:40Z", tone: "failed", summary: "<script>alert(1)</script>", blocks: [{ type: "text", text: "<img src=x onerror=alert(1)>" }, { type: "table", title: "T", columns: ["Issue", "Run"], rows: [[{ item: "github:acme/web#145" }, { job: "gh-03a9" }], [{ item: "github:evil/other#1" }, { job: "gh-ffff" }]] }, { type: "numbers", items: [{ label: "Sorted", value: 18 }] }, ROUTE_BLOCK] })), { questions: true });
  const read = { ...RESIDENTS_READ, residents: RESIDENTS_READ.residents.map((r) => (r.name === "triage" ? { ...r, page: { head: hostile.head, readAt: READ_AT, refusal: null } } : r)) };
  const residents = await readResidentsView({ triggersPath: w.triggersPath, redis: {}, now: NOW, read: async () => read });
  const local = readResidentLocal({ name: "triage", triggersPath: w.triggersPath, logsDir: w.logsDir, residentsDir: "/residents", selfHost: "build3", operator: true, now: NOW, feedRead: () => ({ lines: [] }), auditRead: () => ({ rows: [] }) });
  assert.deepEqual([local.entryPages, local.reads.repos], [{ maxFiles: null, maxFileMb: null, questions: true }, ["github:acme/web"]]);
  const { residentPageQuestions, residentQuestionId: rid } = { ...(await import("@edgehero/pi-dispatch/resident-view")), ...(await import("@edgehero/pi-dispatch/question-record")) };
  const [q] = residentPageQuestions(hostile.page);
  const records = new Map([[q.key, { id: rid("triage", q.key), state: "open", mode: "page", resident: "triage", key: q.key, cue: q.cue, options: q.options, choices: q.choices, generation: 3, askedRunId: q.digest, askedAt: NOW - 60_000, text: q.question, item: q.item, runs: [] }]]);
  const fullRead = { head: hostile.head, readAt: READ_AT, refusal: null, page: hostile.page };
  const living = (role) => ({ unreadable: false, unknown: false, questionsUnread: false, view: residentPageView(fullRead, { role, reads: local.reads, runExists: (id) => id === "gh-03a9" }), questions: residentPageQuestionsView(hostile.page, records, { role, name: "triage" }) });
  const op = String(residentLivingPage(livingView("operator", { living: living("operator"), local, residents })));
  assert.ok(!op.includes("<script>") && !op.includes("<img"), "no markup of the resident's is live");
  assert.match(op, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.ok(op.indexOf("lp-nums") < op.indexOf("Waiting on you") && op.indexOf("Waiting on you") < op.indexOf("lp-text"), "numbers, then its questions, then the rest in its order");
  assert.match(op, /href="https:\/\/github\.com\/acme\/web\/issues\/145"/, "an item of a repository it reads links to its forge");
  assert.doesNotMatch(op, /github\.com\/evil/, "an item of one it does not read is text");
  // A question's item by the same rule: acme/api is not a repository its entry reads, so its about is text.
  assert.match(op, /<span class="lp-about">about <span class="code">acme\/api#140<\/span><\/span>/);
  assert.doesNotMatch(op, /github\.com\/acme\/api/, "a question's item of a repository it does not read is text");
  assert.match(op, /<a class="code" href="\/run\?id=gh-03a9">gh-03a9<\/a>/);
  assert.match(op, /<span class="code">gh-ffff<\/span>/, "a run that does not exist is not linked");
  assert.match(op, /data-action="question-answer"[^]*name="generation" value="3"/, "its answer forms, for the generation drawn");
  assert.match(op, /Queue a fix/);
  assert.doesNotMatch(String(residentLivingPage(livingView("operator", { living: living("operator"), local, residents, readOnly: true }))), /data-action="question-answer"/, "no form on a console that takes no changes");
  const viewer = String(residentLivingPage(livingView("viewer", { living: living("operator"), local, residents })));
  for (const word of ["alert", "Which", "Queue a fix", "acme/api", "acme/web", "gh-03a9"]) assert.ok(!viewer.includes(word), `a viewer never reads ${word}`);
  assert.match(viewer, /Its page says something failed\./);
  assert.match(viewer, /Awaiting decision/);
  const agentRows = agentReadProjection({ snapshot: { residents } }).snapshot.residents;
  const agent = textOf(residentLivingPage({ role: "agent", now: NOW, query: { name: "triage" }, data: { snapshot: { residents: agentRows } } }));
  assert.match(agent, /Live, updated 2026-10-08 15:38 UTC: 4 blocks, 1 numbers block, 1 table, 2 rows, 0 lists, 1 text, 1 question\./);
  assert.doesNotMatch(agent, /alert|acme|Which/);
  // Never blank: each state its own sentence, for every role.
  const stateOf_ = (page, state = "running") => ({ state: "read", unreadable: null, rows: [{ name: "triage", entry: { worker: "build3", side: "none", pages: {}, restart: { maxRestarts: 5, withinMinutes: 10 } }, status: { state, reason: null, at: new Date(NOW).toISOString(), restarts: 0 }, paused: null, lease: { host: "build3", generation: 1 }, segments: [], page }] });
  const says = (page, state) => textOf(residentLivingPage(livingView("viewer", { residents: stateOf_(page, state), local: { block: "read", known: true, entryPages: { questions: true } } })));
  assert.match(says({ absent: true }), /Switched on, and no page yet/);
  assert.match(says({ unreadable: "ETIMEDOUT" }), /Not known: Valkey did not answer, so its page could not be read\./);
  assert.match(says({ head: hostile.head, readAt: READ_AT, refusal: { reason: "page-too-big", at: READ_AT } }), /A newer page was refused \(page-too-big at 2026-10-08 15:38 UTC\)\. Shown: its last good page/);
  assert.match(says({ head: hostile.head, readAt: new Date(NOW - 12 * MIN).toISOString(), refusal: null }), /Running, and no new page for 12m: shown as of/);
  // Its worker writes an answer into /inbox only while it runs and right before a start: a stopped resident's waits.
  assert.match(says({ head: hostile.head, readAt: READ_AT, refusal: null }, "paused"), /Shown as of the stop, updated 2026-10-08 15:38 UTC\. Its questions can still be answered: an answer waits for it and is in its \/inbox when it starts\./);
  // Drawn Runs elsewhere, it may run on its lease holder: shown as last published, never as of a stop.
  const away = textOf(residentLivingPage(livingView("viewer", { residents: { ...stateOf_({ head: hostile.head, readAt: READ_AT, refusal: null }), rows: [{ ...stateOf_({}).rows[0], page: { head: hostile.head, readAt: READ_AT, refusal: null }, status: null, lease: { host: "mini2", generation: 2 }, elsewhere: { host: "mini2", why: "lease" } }] }, local: { block: "read", known: true, entryPages: { questions: true } } })));
  assert.match(away, /Shown as last published, updated 2026-10-08 15:38 UTC\. Its questions can still be answered: an answer is in its \/inbox at its worker's next tick while it runs, or when it starts\./);
  assert.doesNotMatch(away, /as of the stop/);
  assert.match(textOf(residentLivingPage(livingView("viewer", { residents: { state: "read", unreadable: null, rows: [{ name: "triage", entry: { worker: "build3", side: "none", restart: {} }, status: null, paused: null, lease: null, segments: [] }] } }))), /Not switched on: its entry has no pages/);
});

test("issue #1166: a page that asks 30 questions, far past the three it once held: Its page lists all 30 under Waiting on you, each with its own answer forms at its own generation", async () => {
  const { residentPageQuestions } = await import("@edgehero/pi-dispatch/resident-view");
  const { residentQuestionId } = await import("@edgehero/pi-dispatch/question-record");
  const blocks = Array.from({ length: 30 }, (_, i) => ({ type: "question", key: `q-${i}`, cue: "owner-decision", options: "approve-decline", question: `Item ${i} waits for the owner: ship it?` }));
  const page = PAGE_Q([{ type: "numbers", items: [{ label: "Waiting", value: 30 }] }, ...blocks]);
  const asked = residentPageQuestions(page);
  assert.equal(asked.length, 30);
  const records = new Map(asked.map((q, i) => [q.key, { id: residentQuestionId("triage", q.key), state: "open", mode: "page", resident: "triage", key: q.key, cue: q.cue, options: q.options, generation: i + 1, askCount: 1, askedRunId: q.digest, askedAt: NOW - 60_000, expiresAt: NOW + 1, text: q.question, runs: [] }]));
  const questions = residentPageQuestionsView(page, records, { role: "operator", name: "triage" });
  assert.equal(new Set(questions.map((q) => q.id)).size, 30, "each block its own record");
  assert.deepEqual([...new Set(questions.map((q) => q.state))], ["open"]);
  const residents = { state: "read", unreadable: null, rows: [{ name: "triage", entry: { worker: "build3", side: "none", pages: { questions: true }, restart: {} }, status: { state: "running", at: new Date(NOW).toISOString(), restarts: 0 }, paused: null, lease: { host: "build3", generation: 1 }, segments: [], page: { head: { tone: "attention", summary: "s", updatedAt: "2026-10-08T15:38:40Z", counts: {} }, readAt: READ_AT, refusal: null } }] };
  const op = String(residentLivingPage(livingView("operator", { living: { view: { tone: "attention", summary: "s", blocks: [] }, questions }, residents })));
  assert.match(op, /Waiting on you <span class="lp-count">30<\/span>/);
  for (const [i, q] of questions.entries()) {
    const own = op.match(new RegExp(`<form[^>]*data-action="question-answer"[^]*?name="questionId" value="${q.id}"[^]*?</form>`, "g")) ?? [];
    assert.equal(own.length, 2, `question ${i}: approve and decline`);
    for (const f of own) assert.ok(f.includes(`name="generation" value="${i + 1}"`), `question ${i} answers its own generation`);
    assert.ok(op.includes(`Item ${i} waits for the owner: ship it?`), `question ${i}'s words`);
  }
});

test("issue #1166: Its page draws questions' words whole within its budget and cut past it, the question its query names (?question=) whole; at a full page of escaping words, other blocks at their 64 KiB, it stays under a quarter of the live stream's buffer", async () => {
  const { residentPageQuestions } = await import("@edgehero/pi-dispatch/resident-view");
  const { residentQuestionId } = await import("@edgehero/pi-dispatch/question-record");
  const { RESIDENT_PAGE_QUESTIONS_MAX } = await import("../../worker/src/resident-page.mjs");
  const { LIVE_DEFAULTS } = await import("../src/console/live.mjs");
  const { RESIDENT_WORDS_SHOWN, RESIDENT_WORDS_WHOLE } = await import("../src/console/panels/common.mjs");
  const lists = Array.from({ length: 20 }, () => ({ type: "list", title: '"'.repeat(80), items: ['"'.repeat(700), '"'.repeat(700)] }));
  const blocks = Array.from({ length: RESIDENT_PAGE_QUESTIONS_MAX }, (_, i) => ({ type: "question", key: `q-${i}`, cue: "owner-decision", options: "approve-decline", question: '"'.repeat(4000) }));
  const judged = judgeResidentPage(Buffer.from(JSON.stringify({ version: 1, updatedAt: "2026-10-08T15:38:40Z", tone: "attention", summary: '"'.repeat(200), blocks: [...lists, ...blocks] })), { questions: true });
  assert.ok(judged.page, JSON.stringify(judged));
  const asked = residentPageQuestions(judged.page);
  const records = new Map(asked.map((q) => [q.key, { id: residentQuestionId("triage", q.key), state: "open", mode: "page", resident: "triage", key: q.key, cue: q.cue, options: q.options, generation: 1, askCount: 1, askedRunId: q.digest, askedAt: NOW - 60_000, expiresAt: NOW + 1, text: q.question, runs: [] }]));
  const questions = residentPageQuestionsView(judged.page, records, { role: "operator", name: "triage" });
  const read = { head: judged.head, readAt: READ_AT, refusal: null, page: judged.page };
  const residents = { state: "read", unreadable: null, rows: [{ name: "triage", entry: { worker: "build3", side: "none", pages: { questions: true }, restart: {} }, status: { state: "running", at: new Date(NOW).toISOString(), restarts: 0 }, paused: null, lease: { host: "build3", generation: 1 }, segments: [], page: { head: judged.head, readAt: READ_AT, refusal: null } }] };
  const living = { unreadable: false, unknown: false, questionsUnread: false, view: residentPageView(read, { role: "operator", reads: null, runExists: () => false }), questions };
  const named = questions[RESIDENT_PAGE_QUESTIONS_MAX - 1].id;
  const view = (query) => ({ ...livingView("operator", { living, residents }), query });
  const op = String(residentLivingPage(view({ name: "triage", question: named })));
  const whole = '"'.repeat(4000).replace(/"/g, "&quot;");
  const shown = [...op.matchAll(/<div class="lp-q" id="lp-q-([0-9a-f]{12})">[^]*?<\/form><\/div>/g)];
  assert.equal(shown.length, RESIDENT_PAGE_QUESTIONS_MAX);
  const namedOne = shown.find((m) => m[1] === named.slice(0, 12))[0];
  assert.ok(namedOne.includes(whole) && !namedOne.includes(RESIDENT_WORDS_WHOLE), "the question the query names, whole");
  const cut = shown.filter((m) => m[0].includes(RESIDENT_WORDS_WHOLE));
  assert.ok(cut.length > 0 && cut.every((m) => m[0].includes(`${"&quot;".repeat(RESIDENT_WORDS_SHOWN)}…`)), "past the budget, cut with the link");
  const event = Buffer.byteLength(`data: ${JSON.stringify({ id: "p-lp-page", html: op })}\n\n`);
  assert.ok(event < LIVE_DEFAULTS.maxBufferBytes / 4, `one live event of ${event} bytes, under a quarter of ${LIVE_DEFAULTS.maxBufferBytes}`);
  // The query names a question by its record's id alone: anything else is refused before any read.
  assert.deepEqual(parsePageQuery("resident", `name=triage&question=${named}`).query, { name: "triage", question: named });
  assert.match(parsePageQuery("resident", "name=triage&question=route").refusal, /question must be a question's id/);
});

test("issue #1167: an answered question says who answered what and when for an operator, and its state for anyone: in its /inbox, or waiting for its resident", () => {
  const q = (over) => ({ id: "a".repeat(64), state: "claimed", generation: 2, cue: "decision", cueWords: "Awaiting decision", options: "choice", stateText: "answered, and in triage's /inbox", askedAt: NOW, answeredAt: NOW - 60_000, deliveredAt: NOW, key: "route", question: "Which <queue>?", item: null, choices: ROUTE_BLOCK.choices, answer: { by: "rob", at: NOW - 60_000, decision: null, choice: "fix", text: "" }, ...over });
  const residents = { state: "read", unreadable: null, rows: [{ name: "triage", entry: { worker: "build3", side: "none", pages: { questions: true }, restart: {} }, status: { state: "running", at: new Date(NOW).toISOString(), restarts: 0 }, paused: null, lease: { host: "build3", generation: 1 }, segments: [], page: { head: { tone: "ok", summary: "s", updatedAt: "2026-10-08T15:38:40Z", counts: {} }, readAt: READ_AT, refusal: null } }] };
  const living = { view: { tone: "ok", summary: "s", blocks: [] }, questions: [q(), q({ id: "b".repeat(64), state: "answered", stateText: "answered, waiting for triage", options: "approve-decline", choices: null, answer: { by: "rob", at: NOW - 30_000, decision: "approve", choice: null, text: "" } })] };
  const op = textOf(residentLivingPage(livingView("operator", { living, residents })));
  assert.match(op, /Answered, and in triage's \/inbox: Queue a fix, by rob at 2026-10-08 15:38 UTC\./);
  assert.match(op, /Answered, waiting for triage: Approve, by rob at 2026-10-08 15:38 UTC\./);
  assert.doesNotMatch(op, /Waiting on you/, "nothing waits on a person once both are answered");
  const viewer = textOf(residentLivingPage(livingView("viewer", { living, residents })));
  assert.match(viewer, /Answered, waiting for triage, answered at 2026-10-08 15:38 UTC\./);
  assert.doesNotMatch(viewer, /rob|Queue a fix|Approve/, "who answered, and what, are an operator's");
  // Both answered: no "0 questions wait", and a record not read leaves it not known.
  assert.match(viewer, /None of its questions waits on an operator now; each says its state below\./);
  assert.doesNotMatch(viewer, /0 questions wait/);
  const unread = textOf(residentLivingPage(livingView("viewer", { living: { ...living, questions: [q({ state: "unknown", stateText: "not known: the question store could not be read", answer: null, answeredAt: null })] }, residents })));
  assert.match(unread, /Whether one of its questions waits on an operator is not known: their records could not be read\./);
  const one = textOf(residentLivingPage(livingView("viewer", { living: { ...living, questions: [q({ state: "open", stateText: "waiting for an answer", answer: null, answeredAt: null })] }, residents })));
  assert.match(one, /1 question waits on an operator: Awaiting decision\./);
});

test("issue #1167: What it gets says one line per kind: a model's input rate from the pinned catalog, more than two models folded by provider and kind, keys by name for an operator, and its pages for every role, an agent's from its page head", async () => {
  const pool = ["openrouter/nace-ai/drex-max", "openrouter/nace-ai/drex-v2.0", "openrouter/perplexity/pplx-decider-v1.2", "openrouter/upstage/solar-decide", "openrouter/google/gemini-decision-1", "openrouter/openai/gpt-5-mini"].map((ref, i) => ({ ref, decision: i < 5 }));
  const folded = modelsLine(pool);
  assert.equal(folded.more, null);
  assert.match(String(folded.value), /<details class="lp-pool"><summary>5 decision models and 1 chat model on openrouter<\/summary>/);
  assert.match(String(folded.value), /pplx-decider-v1\.2<\/span> <small class="lp-tag">decisions<\/small> <small>\$0\.02 per million input tokens<\/small>/);
  assert.match(String(folded.value), /gpt-5-mini<\/span> <small>\$0\.25 per million input tokens<\/small>/, "a chat model's rate is its chat entry's");
  const two = modelsLine([{ ref: "openrouter/nace-ai/drex-max", decision: true }, { ref: "openai/gpt-5", decision: false }]);
  assert.doesNotMatch(String(two.value), /<details/, "two models are listed whole");
  assert.equal(two.more, "1 decision model on openrouter; 1 chat model on openai");
  assert.match(String(modelsLine([{ ref: "openai/not-in-the-catalog", decision: false }]).value), /its rate not in the catalog/);
  // The card itself: its keys by name for an operator alone, and its pages for every role. An agent reads no triggers
  // file and its row carries no `pagesOn`, so its line is judged from its page head, as Its page judges it.
  const residentsOf_ = async (pages) => {
    const w = deployment({ ...RESIDENTS_FILE, version: 15, residents: { ...RESIDENTS_FILE.residents, triage: { ...RESIDENTS_FILE.residents.triage, ...(pages ? { pages: {} } : {}) } } });
    return readResidentsView({ triggersPath: w.triggersPath, redis: {}, now: NOW, read: async () => ({ ...RESIDENTS_READ, residents: RESIDENTS_READ.residents.map((r) => (r.name === "triage" && pages ? { ...r, page: HEAD_READ } : r)) }) });
  };
  const gets = (residents, role) => textOf(residentGets(viewOf(role === "agent" ? agentReadProjection({ snapshot: { residents } }).snapshot.residents : residents, { role })));
  const on = await residentsOf_(true);
  const op = gets(on, "operator");
  assert.match(op, /keys by name: (OPENROUTER_API_KEY, OPENAI_API_KEY|OPENAI_API_KEY, OPENROUTER_API_KEY)/);
  for (const role of ["viewer", "agent"]) assert.doesNotMatch(gets(on, role), /keys by name|_API_KEY/, `${role}: no key by name`);
  // An entry that names no key (the lab's local model): said, never "keys by name:" with nothing after it.
  const keyless = { ...on, rows: on.rows.map((r) => (r.name === "triage" ? { ...r, entry: { ...r.entry, keys: [], secretsProfile: undefined } } : r)) };
  const bare = gets(keyless, "operator");
  assert.match(bare, /no key named in its entry/);
  assert.doesNotMatch(bare, /keys by name/);
  for (const role of ["operator", "viewer", "agent"]) {
    assert.match(gets(on, role), /Pagespage\.json and the pages it keeps in \/pages/, `${role}: an entry with pages`);
    assert.match(gets(await residentsOf_(false), role), /Pagesnone: its entry has no pages/, `${role}: an entry without`);
  }
});

test("issue #1167: Pages lists the files a resident keeps, a text file opened inside the console (#1192); none kept where its host keeps no file; a viewer sees them as an operator does, an agent none", () => {
  const residents = { state: "read", unreadable: null, rows: [{ name: "triage", entry: { worker: "build3", side: "none", pages: {}, restart: {} }, status: null, paused: null, lease: null, segments: [] }] };
  const file = { name: "overview.html", size: 18_432, type: "text/plain", changedAt: "2026-10-08T15:30:00.000Z", leftAt: null, keepUntil: null };
  const kept = { state: "kept", readAt: READ_AT, maxFiles: 10, files: [file], dropped: {}, host: "build3" };
  const card = (role, pages) => String(residentPagesCard({ role, now: NOW, query: { name: "triage" }, data: { snapshot: { residents }, residentLocal: { block: "read", known: true, here: true, selfHost: "build3", entryPages: {} }, residentPages: pages } }));
  for (const role of ["operator", "viewer"]) {
    assert.match(card(role, kept), /<b class="code">overview\.html<\/b><span><time[^>]*>2026-10-08 15:30 UTC<\/time>, 18 KB<\/span><a class="rowpill__act" href="\/runs\/kept\?resident=triage&amp;name=overview\.html">Open<\/a>/, role);
    assert.match(card(role, kept), /Opened inside the console in a sealed frame: an HTML page as a page where this console's host opens kept HTML pages as pages \(a switch on Settings\), its own scripts running only where a kept page's scripts are switched on too, never with your session; otherwise as text\./, role);
  }
  assert.match(card("operator", { ...kept, maxFiles: 0, files: [] }), /None kept: the host that keeps them keeps no file \(its kept files per run is 0, on Settings\)\. Its living page and its questions still work\./);
  assert.match(card("agent", kept), /An agent's page reads no file a resident kept\./);
  assert.doesNotMatch(card("agent", kept), /overview\.html/);
  assert.match(card("operator", { state: "elsewhere", host: "mini2", why: "earlier" }), /mini2 runs an earlier release/);
});

test("issue #1167: a resident's page loads its living page beside its files and never for an agent; it links at most a dozen runs, each answer kept a minute and one that could not say ten seconds; another host's pages are not asked on a live tick, and the tick keeps the card", async () => {
  const w = deployment({ ...RESIDENTS_FILE, version: 15, residents: { ...RESIDENTS_FILE.residents, triage: { ...RESIDENTS_FILE.residents.triage, pages: {} } } });
  const residents = await readResidentsView({ triggersPath: w.triggersPath, redis: {}, now: NOW, read: async () => RESIDENTS_READ });
  const jobs = Array.from({ length: 20 }, (_, i) => `gh-${String(i).padStart(4, "0")}`);
  const page = judgeResidentPage(Buffer.from(JSON.stringify({ version: 1, updatedAt: "2026-10-08T15:38:40Z", tone: "ok", summary: "s", blocks: [{ type: "table", title: "Runs", columns: ["Run"], rows: jobs.map((job) => [{ job }]) }] }))).page;
  const asked = [];
  const runs = [];
  const pagesAsked = [];
  const fleet = {
    snapshot: async () => ({ queue: {}, residents }), parkedCount: async () => 0,
    residentLivingPage: async (name) => (asked.push(name), { read: { head: null, readAt: READ_AT, refusal: null, page }, questions: null }),
    runById: async (id) => (runs.push(id), id === "gh-0001" ? { record: { jobId: id } } : id === "gh-0002" ? { unreadable: "ETIMEDOUT" } : { record: null }),
    residentPages: async (name, host, opts) => (pagesAsked.push([name, host, opts.ask]), opts.ask ? { state: "none" } : { unasked: true }),
  };
  const deps = (selfHost) => ({ now: () => NOW, fleet, residentLocal: (n, { operator }) => readResidentLocal({ name: n, triggersPath: w.triggersPath, logsDir: w.logsDir, residentsDir: join(w.dir, "residents"), selfHost, operator, now: NOW }) });
  const data = await loadPageData("resident", { name: "triage" }, deps("build3"), { role: "operator" });
  assert.deepEqual(asked, ["triage"]);
  assert.equal(RESIDENT_RUN_CHECKS_MAX, 12);
  assert.deepEqual(runs, jobs.slice(0, 12), "the first dozen runs, each asked once");
  assert.deepEqual(data.residentLiving.view.blocks[0].rows.map((r) => r[0].linked), jobs.map((id) => id === "gh-0001"));
  await loadPageData("resident", { name: "triage" }, deps("build3"), { role: "operator" });
  assert.equal(runs.length, 12, "a load within the minute asks none again");
  // The history did not say whether gh-0002 exists: kept ten seconds, unlinked, then asked again, alone.
  assert.equal((await import("../src/console/pages.mjs")).RESIDENT_RUN_UNREAD_MS, 10_000);
  await loadPageData("resident", { name: "triage" }, { ...deps("build3"), now: () => NOW + 9_000 }, { role: "operator" });
  assert.equal(runs.length, 12, "an answer that could not say is kept too");
  const again = await loadPageData("resident", { name: "triage" }, { ...deps("build3"), now: () => NOW + 11_000 }, { role: "operator" });
  assert.deepEqual(runs.slice(12), ["gh-0002"], "ten seconds on, only it is asked again");
  assert.equal(again.residentLiving.view.blocks[0].rows[2][0].linked, false);
  await loadPageData("resident", { name: "triage" }, { ...deps("build3"), now: () => NOW + 61_000 }, { role: "operator" });
  assert.equal(runs.length, 25, "a minute later, each is asked again");
  asked.length = 0;
  await loadPageData("resident", { name: "triage" }, deps("build3"), { role: "agent" });
  assert.deepEqual(asked, [], "an agent's load reads no living page");
  // On another host: its pages are asked of the host its entry names, never on a live tick, whose answer keeps the card.
  await loadPageData("resident", { name: "triage" }, deps("mini1"), { role: "viewer" });
  const tick = await loadPageData("resident", { name: "triage" }, deps("mini1"), { live: true, readOnly: false });
  assert.deepEqual(pagesAsked, [["triage", "build3", true], ["triage", "build3", false]]);
  assert.equal(tick.residentPagesKept, true);
  const panels = await pagePanels("resident", { query: { name: "triage" }, session: { name: "ops", role: "operator" }, data: tick, readOnly: false });
  assert.ok(!panels.some((p) => p.id === "p-lp-pages"), "the live swap leaves the Pages card as the page drew it");
  assert.ok(panels.some((p) => p.id === "p-lp-page"));
});

test("issue #1167: Resume only over a stored pause: a crash loop says Resume starts it only where its pause is stored, and with none it says its worker stores one and offers Pause, as Needs a look does", async () => {
  const { triggersPath } = deployment();
  const read = (paused, unreadable = null) => readResidentsView({ triggersPath, redis: {}, now: NOW, read: async () => ({ residents: [{ ...RESIDENTS_READ.residents[0], status: { ...RESIDENTS_READ.residents[0].status, state: "crash-loop", reason: "crash-loop", segment: null, restarts: 0 }, paused }, RESIDENTS_READ.residents[1]], unreadable }) });
  const drawn = (residents) => {
    const view = viewOf(residents);
    const card = String(residentsList(view));
    return { card: card.slice(card.indexOf('id="rs-triage"'), card.indexOf('id="rs-labeler"')), status: textOf(residentStatus(view)), needs: String(residentsNeeds(view)) };
  };
  const stored = drawn(await read({ by: "build3", at: new Date(NOW).toISOString(), kind: "crash-loop" }));
  assert.match(textOf(stored.card), /Stopped at 2026-10-08 15:39 UTC after 6 failures in 10 minutes\. Resume starts it from its entry\./);
  assert.match(stored.status, /Resume starts it from its entry\./);
  for (const html of [stored.card, stored.needs]) assert.match(html, /data-action="resident-resume"/);
  // No pause stored (its worker's write did not take, or a person's resume is not yet followed by a status): Pause, and
  // no sentence that offers Resume.
  const none = drawn(await read(null));
  for (const said of [textOf(none.card), none.status]) {
    assert.match(said, /Stopped after 6 failures in 10 minutes, and no pause of its own is stored now: its worker keeps it stopped while it stores one, or starts it at its next tick where a person has just resumed it\./);
    assert.doesNotMatch(said, /Resume starts it|Stopped at/);
  }
  for (const html of [none.card, none.needs]) {
    assert.doesNotMatch(html, /data-action="resident-resume"/, "no Resume without a stored pause");
    assert.match(html, /data-action="resident-pause"/);
  }
  // A read that did not answer: whether one is stored is not known.
  assert.match(drawn(await read(null, "ETIMEDOUT")).status, /Stopped after 6 failures in 10 minutes; whether a pause of its own is stored is not known\./);
});

test("issue #1167: a resident's page says how it runs in one status line, a spent hold once and only of one that runs, and keeps the egress and lease facts outside More", async () => {
  const lost = { at: "2026-10-08T15:37:38.000Z", why: "connect" };
  const read = { ...RESIDENTS_READ, residents: [{ ...RESIDENTS_READ.residents[0], status: { ...RESIDENTS_READ.residents[0].status, egress: { lost } }, lease: { generation: 7, host: "build3", twin: true } }, RESIDENTS_READ.residents[1]] };
  const view = viewOf(await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => read }));
  const status = String(residentStatus(view));
  assert.match(textOf(status), /46m in segment 42.*beat 18s ago.*0 restarts in 10 minutes, stops past 5.*\$3\.89 of \$4\.00 settled today: spent, it runs without its model key until 00:00 UTC/);
  const outside = String(residentGets(view));
  assert.match(outside, /Not held since/, "a grant found not holding, beside what it reaches");
  assert.match(outside, /Two workers carry the name build3/, "its lease, beside where it runs");
  assert.doesNotMatch(String(residentMore(view)), /Not held since|Two workers carry/);
  // Paused by a person on a spent day: spent, and never "it runs without its model key".
  const paused = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => ({ ...RESIDENTS_READ, residents: [{ ...RESIDENTS_READ.residents[0], status: { ...RESIDENTS_READ.residents[0].status, state: "paused", reason: "paused", segment: null }, paused: { by: "ops", at: new Date(NOW).toISOString(), kind: "person" } }, RESIDENTS_READ.residents[1]] }) });
  const stopped = textOf(residentStatus(viewOf(paused)));
  assert.match(stopped, /settled today: its day hold is spent/);
  assert.doesNotMatch(stopped, /runs without its model key/);
  assert.match(stopped, /Paused at 2026-10-08 15:39 UTC: a person's pause, by ops\. Resume starts it from its entry\./);
  assert.match(textOf(residentStatus(viewOf(paused, { role: "viewer" }))), /Paused at 2026-10-08 15:39 UTC: a person's pause\./, "a viewer reads no one's name");
  assert.doesNotMatch(textOf(residentStatus(viewOf(paused, { role: "viewer" }))), /ops/);
  // Issue #1234: a pause the fleet chat made on its own is the fleet chat's, for the person it acted for; a viewer reads
  // that the fleet chat paused it, and no one's name.
  const chatRow = { by: "fleet-chat", for: "rob", at: new Date(NOW).toISOString(), kind: "person" };
  const byChat = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => ({ ...RESIDENTS_READ, residents: [{ ...RESIDENTS_READ.residents[0], status: { ...RESIDENTS_READ.residents[0].status, state: "paused", reason: "paused" }, paused: chatRow }, RESIDENTS_READ.residents[1]] }) });
  assert.match(textOf(residentStatus(viewOf(byChat))), /Paused at 2026-10-08 15:39 UTC: the fleet chat's pause, for rob\. Resume starts it from its entry\./);
  const chatViewer = textOf(residentStatus(viewOf(byChat, { role: "viewer" })));
  assert.match(chatViewer, /Paused at 2026-10-08 15:39 UTC: the fleet chat's pause\. Resume/);
  assert.doesNotMatch(chatViewer, /rob|a person's/);
});

// ── Issue #1168: Overview's Residents card ─────────────────────────────────────────────────────────────────────────────

/** A resident's open question as the snapshot's parked rows carry it (`readParkedRuns`' resident rows). */
const askedOf = (name, id) => ({ target: null, kind: null, jobId: null, resident: name, project: null, parkedAt: NOW - 12 * MIN, ageMs: 12 * MIN, answered: false, chainCount: null, question: { id: id.repeat(64), state: "open", resident: name, runs: [], mode: "page", cue: "input", cueWords: "Awaiting input", options: "free-text", askCount: 1, generation: 1, askedRunId: "d".repeat(64), askedAt: NOW - 12 * MIN, firstAskedAt: NOW - 12 * MIN, expiresAt: NOW + 30 * 24 * 60 * MIN } });

/** Overview's Residents panel as `role` reads it, from `data`; an agent's through its projection, as its load hands it. */
async function residentsCardOf(data, role) {
  const page = { page: "overview", now: NOW, ...data };
  const html = String((await renderPage("overview", { query: {}, session: { name: role === "operator" ? "ops" : role === "agent" ? "bot" : "watcher", role }, data: role === "agent" ? agentReadProjection(page) : page })).html);
  // Issue #1356: Home's Always on, under What pi did (the WorkHome card's chips); "" where the panel draws none.
  const panel = /<section id="p-wh-activity" data-panel>([\s\S]*?)<\/section>/.exec(html)?.[1] ?? null;
  if (panel === null) return null;
  const at = panel.indexOf('<h3 class="wf-h3">Always on</h3>');
  if (at < 0) return "";
  const end = [panel.indexOf('<p class="wf-sys__l"><svg', at), panel.indexOf('<a class="link" href="/runs">', at)].filter((i) => i >= 0);
  return panel.slice(at, end.length > 0 ? Math.min(...end) : undefined);
}

test("issue #1168: Overview's residents in order: waiting on a person first, then problems in Needs you's order judged at the view's clock, then the rest, by name within each; no count the parked rows did not give", () => {
  const row = (name, over = {}) => ({ name, state: "running", at: new Date(NOW - 4000).toISOString(), lease: { host: "build3", generation: 1 }, exit2: false, egressLost: null, egressUnread: null, elsewhere: null, ...over });
  const rows = [row("golf"), row("echo", { elsewhere: { host: "build3", why: "twin" } }), row("alpha"), row("foxtrot", { state: "paused", exit2: true }), row("delta"), row("charlie", { state: "crash-loop" }), row("bravo", { state: "refused" }), row("hotel", { egressUnread: { since: new Date(NOW - 61_000).toISOString() } }), row("india", { egressUnread: { since: new Date(NOW - 59_000).toISOString() } })];
  const order = (asks, now = NOW) => overviewResidentOrder(rows, asks, { now }).map((c) => `${c.r.name}${c.asks > 0 ? `:${c.asks}` : ""}${c.problem ? "!" : ""}`);
  const asks = { read: true, counts: new Map([["delta", 1], ["charlie", 2], ["nobody", 3]]) };
  assert.deepEqual(order(asks), ["charlie:2!", "delta:1", "bravo!", "foxtrot!", "hotel!", "echo!", "alpha", "golf", "india"], "a crash loop that also asks is first for its questions; india's proxy unread for 59 s is no problem yet");
  assert.deepEqual(order({ read: false, counts: new Map([["delta", 1]]) }), ["charlie!", "bravo!", "foxtrot!", "hotel!", "echo!", "alpha", "delta", "golf", "india"], "an unread parked list gives no count and moves no one first");
  assert.deepEqual(order(asks, null).filter((n) => n.startsWith("hotel")), ["hotel"], "without a clock an unconfirmed grant is no problem, as in Needs you");
});

test("issue #1168: Home's Always on (#1356): one chip per resident, a link to its page; an operator reads its page's summary escaped, a viewer and an agent its state's sentence and the count, never the page's words, a reason code or the purpose", async () => {
  const w = pagesDeployment();
  const read = { ...RESIDENTS_READ, residents: [{ ...RESIDENTS_READ.residents[0], page: HEAD_READ }, { ...RESIDENTS_READ.residents[1], status: { ...RESIDENTS_READ.residents[1].status, state: "refused", reason: "image-capability", segment: null, heartbeatAgeMs: null } }] };
  const residents = await readResidentsView({ triggersPath: w.triggersPath, redis: {}, now: NOW, read: async () => read });
  const snapshot = { queue: {}, residents, parked: [askedOf("triage", "e"), askedOf("triage", "f"), askedOf("ghost", "a")] };
  const op = await residentsCardOf({ snapshot }, "operator");
  assert.ok(op.indexOf("/automation/residents/triage") >= 0 && op.indexOf("/automation/residents/triage") < op.indexOf("/automation/residents/labeler"), "triage waits on a person, so it comes before labeler's refusal, though labeler is first by name");
  assert.match(op, /<a class="chip tone-running" href="\/automation\/residents\/triage"[^>]*><svg[^]*?<\/svg><b>triage<\/b><span>Running · 2 questions · /, "its state, its questions' count");
  assert.match(op, /<span>Running · 2 questions · Two wait on you &lt;b&gt;now&lt;\/b&gt;\. · build3<\/span><\/a>/, "the page's summary, escaped, then its host");
  // Issue #1356: the chip holds its line as words alone (an ellipsis cuts it on a phone; an element inside would not be).
  assert.match(op, /Refused \(image-capability\)\. Build the image/, "labeler's state's sentence, an operator's with what to fix");
  assert.match(op, /^<h3 class="wf-h3">Always on<\/h3><div class="wf-chips">/, "the WorkHome card's Always on");
  // With no question open, no chip counts a question.
  for (const parked of [[], [askedOf("ghost", "a")]]) assert.doesNotMatch(await residentsCardOf({ snapshot: { ...snapshot, parked } }, "operator"), /\d+ questions?/);
  assert.ok(!op.includes("ghost"), "a name outside the residents block draws no chip");
  assert.ok(!/Reads new issues|Labels the issues/.test(op), "no purpose on a chip");
  for (const role of ["viewer", "agent"]) {
    const card = await residentsCardOf({ snapshot }, role);
    assert.match(card, /<b>triage<\/b><span>Running · 2 questions · /, `${role}: the count`);
    assert.match(card, /Running for 46m on build3, beat 18s ago\./, `${role}: its state's sentence`);
    assert.match(card, /its worker tries again on its own\. What to fix is for operators\./, role);
    for (const word of ["Two wait", "image-capability", "Reads new issues", "Labels the issues", "ghost"]) assert.ok(!card.replace(/<[^>]+>/g, " ").includes(word), `${role}: no ${word}`);
  }
  // The agent's count is its parked rows' own: the resident's name is kept on them, the question's words are not.
  const projected = agentReadProjection({ snapshot }).snapshot.parked;
  assert.deepEqual(projected.map((p) => p.resident), ["triage", "triage", "ghost"]);
  assert.ok(projected.every((p) => p.question === undefined), "a question's words never reach an agent");
});

test("issue #1168: Home's Always on (#1356) is not drawn without a resident or a snapshot, says not known where the residents could not be read, and counts the rest past six", async () => {
  for (const snapshot of [null, { queue: {} }, { queue: {}, residents: { state: "none", rows: [], unreadable: null } }]) assert.equal(await residentsCardOf({ snapshot }, "operator"), "", JSON.stringify(snapshot));
  // A deployment of residents alone: no trigger and no run, so the first run's checklist stands in for the other cards,
  // and the residents are still drawn.
  const alone = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => RESIDENTS_READ });
  const first = { queue: {}, residents: alone, parked: [], runs: [], runsDay: { runs: [], floor: false, partial: false }, triggers: { triggers: [] }, hostBudgets: [{ name: "build3", lastSeen: String(NOW - 5000) }] };
  const firstPage = String((await renderPage("overview", { query: {}, session: { name: "ops", role: "operator" }, data: { page: "overview", now: NOW, snapshot: first } })).html);
  assert.match(firstPage, /<section id="p-setup" data-panel><div class="card/, "the first run's checklist");
  assert.match(firstPage, /<section id="p-wh-flow" data-panel><div class="wf-card/, "Home's panels under it (#1356)");
  assert.match(await residentsCardOf({ snapshot: first }, "operator"), /residents\/labeler".*residents\/triage"/s, "and the residents under it");
  const said = async (residents) => textOf(await residentsCardOf({ snapshot: { queue: {}, residents, parked: [] } }, "viewer"));
  assert.match(await said({ state: "file-invalid", rows: [], unreadable: null }), /The triggers file does not load, so which residents it declares is not known here\./);
  assert.match(await said({ state: "file-unreadable", code: "EACCES", rows: [], unreadable: null }), /The triggers file could not be read, so which residents it declares is not known\./);
  assert.match(await said({ state: "read", rows: [], unreadable: "error" }), /Not known: Valkey did not answer the read of the residents\./);
  const part = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => ({ residents: [], unreadable: "ETIMEDOUT" }) });
  const unknown = await said(part);
  assert.equal((unknown.match(/Not known: Valkey did not answer the read of its status\./g) ?? []).length, 2, "each chip Valkey did not read");
  assert.ok(unknown.includes(OVERVIEW_RESIDENTS_UNKNOWN_TEXT), "said once under them");
  // The parked questions not read: no count, and that said.
  const view = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => RESIDENTS_READ });
  const unasked = await residentsCardOf({ snapshot: { queue: {}, residents: view, parked: [], parkedUnreachable: "ETIMEDOUT" } }, "operator");
  assert.ok(!/\d+ questions?/.test(unasked) && unasked.includes(OVERVIEW_RESIDENTS_UNASKED_TEXT));
  // Seven: six chips, then the rest counted once, linked to Residents.
  const many = { state: "read", unreadable: null, rows: ["a1", "b1", "c1", "d1", "e1", "f1", "g1"].map((name) => ({ name, entry: { worker: "build3" }, status: { state: "running", at: new Date(NOW - 4000).toISOString(), host: "build3", heartbeatAgeMs: 1000 }, paused: null, lease: { host: "build3", generation: 1 }, segments: [] })) };
  const v = overviewResidentsView({ role: "viewer", now: NOW, data: { snapshot: { residents: many, parked: [askedOf("g1", "a")] } } });
  assert.equal(OVERVIEW_RESIDENTS_MAX, 6);
  assert.deepEqual([v.chips.map((c) => c.name), v.more, v.total], [["g1", "a1", "b1", "c1", "d1", "e1"], 1, 7]);
  const card = await residentsCardOf({ snapshot: { queue: {}, residents: many, parked: [] } }, "viewer");
  assert.equal((card.match(/<a class="chip /g) ?? []).length, 6);
  assert.match(card, /<a class="link" href="\/automation\/residents">\+1 in Residents<\/a>/);
});

// Issue #1293 (PR 7): a resident's entry changed on its page, one field at a time, by a person's form whose body the
// browser packs into `resident-edit`'s own keys: the field named, its value as JSON, and empty to remove it (`unset`).
test("issue #1293: the resident page's entry form sends one field as resident-edit's own key, or unset for an empty value", async () => {
  const { CONSOLE_SCRIPT } = await import("../src/console/script.mjs");
  const { Event: _Event, runConsoleScript } = await import("./helpers/script-dom.mjs");
  const { RESIDENTS_DRAW } = await import("./helpers/residents-goldens.mjs");
  const page = String(await RESIDENTS_DRAW["resident.operator"]());
  for (const field of ["image", "egress", "secrets", "forge", "folder", "worker", "venue", "pages"]) assert.match(page, new RegExp(`<option\\s+value="${field}"`), `${field} is offered`);
  const send = (field, value) => {
    const w = runConsoleScript(CONSOLE_SCRIPT, page);
    const form = w.document.querySelector('form[data-structured="entry-field"]');
    // The fake DOM chooses an option by its selected mark, as a person's pick does.
    for (const option of form.querySelector('[name="field"]').querySelectorAll("option")) option.liveSelected = option.getAttribute("value") === field;
    form.querySelector('[name="value"]').value = value;
    w.submit(form);
    return w.fetch.calls.at(-1);
  };
  const set = send("egress", '["api.anthropic.com", "api.github.com"]');
  assert.match(set.url, /\/api\/act\/resident-edit\/preview$/);
  assert.deepEqual(Object.keys(set.body).sort(), ["egress", "expectedDigest", "name"]);
  assert.deepEqual(set.body.egress, ["api.anthropic.com", "api.github.com"]);
  assert.match(set.body.expectedDigest, /^[0-9a-f]{64}$/);
  const removed = send("forge", "");
  assert.deepEqual(removed.body.unset, ["forge"]);
  assert.equal(Object.hasOwn(removed.body, "forge"), false);
});

test("issue #1495: a resident's question carries its request to an operator's page alone, and its page draws it as a job's: its priority, In short, pi suggests, Blocks and its folds", async () => {
  const request = { summary: "Two reports.\nOne reads as a bug.", priority: "blocking", blocks: [{ ref: "#141", why: "it waits for the same queue" }], effects: { fix: "A fix job starts tonight." }, recommendation: { choice: "fix", sure: "likely", why: "A <stack> trace." }, details: [{ title: "The reports", body: "#140: fails.\n#141: slow." }], links: [{ label: "Export", url: "https://example.org/export" }] };
  const page = PAGE_Q([{ ...ROUTE_BLOCK, request }]);
  const { residentPageQuestions } = await import("@edgehero/pi-dispatch/resident-view");
  const [asked] = residentPageQuestions(page);
  // The record the worker wrote for this very block: its request as stored, which the page draws, never the block's own.
  const stored = { ...request, held: { secrets: 1, links: 1 }, askedRunId: asked.digest };
  const records = new Map([[asked.key, { id: "q", state: "open", mode: "page", resident: "triage", key: asked.key, cue: asked.cue, options: asked.options, generation: 1, askedRunId: asked.digest, askedAt: NOW, request: stored }]]);
  const op = residentPageQuestionsView(page, records, { role: "operator", name: "triage" });
  assert.deepEqual(op[0].request, { ...request, held: { secrets: 1, links: 1 } });
  assert.equal(residentPageQuestionsView(page, new Map(), { role: "operator", name: "triage" })[0].request, null, "none before its worker asks it");
  const older = new Map([[asked.key, { ...records.get(asked.key), askedRunId: "e".repeat(64) }]]);
  assert.equal(residentPageQuestionsView(page, older, { role: "operator", name: "triage" })[0].request, null, "nor a record of an earlier block's");
  for (const role of ["viewer", "agent"]) assert.equal(JSON.stringify(residentPageQuestionsView(page, records, { role, name: "triage" })).includes("Two reports"), false, role);
  const { pageRequestHtml } = await import("../src/console/needs-you.mjs");
  const drawn = String(pageRequestHtml(request, { labelOf: (key) => ROUTE_BLOCK.choices.find((c) => c.key === key)?.label ?? key }));
  const words = drawn.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  for (const part of ["Blocking", "In short", "Two reports.", "pi suggests", "Queue a fix", "A &lt;stack&gt; trace.", "Blocks", "#141", "The reports", "What each choice does", "A fix job starts tonight.", "Links", "Export"]) assert.ok(words.includes(part), part);
  assert.equal(drawn.includes("<stack>"), false, "every word escaped");
  assert.ok(drawn.includes('<p class="ny__body">#140: fails.\n#141: slow.</p>'), "a detail keeps its lines");
  assert.match(String(pageRequestHtml({ ...request, held: { secrets: 1, links: 1 } })).replace(/<[^>]+>/g, ""), /Held back: 1 secret replaced; 1 link left out\./, "what the worker held back is said");
  assert.equal(pageRequestHtml(null), null);
  assert.equal(pageRequestHtml({ priority: "normal" }), null, "nothing to draw for a normal priority alone");
});

test("issue #1495: on its page an automation's request is drawn beside its words within the panel's share, each past it links to its question, and the question its link names draws it", async () => {
  const { drawManyRequests } = await import("./helpers/residents-goldens.mjs");
  const { html, ids } = await drawManyRequests({ count: 50, size: 7600 });
  const drawn = ids.filter((_, i) => html.includes(`Summary ${i}: s`));
  assert.ok(drawn.length > 0 && drawn.length < 50, `${drawn.length} of 50 drawn: the share counts a request with its words`);
  assert.ok(Buffer.byteLength(html) < 512 * 1024, `${Buffer.byteLength(html)} bytes, a page at the cap well under the live buffer`);
  const past = ids.length - 1;
  assert.equal(html.includes(`Summary ${past}: s`), false);
  assert.ok(html.includes(`question=${ids[past]}`), "a question whose request was not drawn links to itself");
  const named = await drawManyRequests({ count: 50, size: 7600, question: past });
  assert.ok(named.html.includes(`Summary ${past}: s`), "the question its link names draws its request");
});


test("issue #1495: on a console that takes no change, an automation's page draws the ask and none of its choices: no pi suggests, no effects", async () => {
  const { drawManyRequests } = await import("./helpers/residents-goldens.mjs");
  const choice = { block: { options: "choice", choices: [{ key: "fix", label: "Queue a fix" }, { key: "skip", label: "Leave it" }] }, request: { effects: { fix: "A fix job starts tonight." }, recommendation: { choice: "fix", sure: "likely", why: "A stack trace." } } };
  const words = (h) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const full = words((await drawManyRequests({ count: 1, size: 20, ...choice })).html);
  for (const part of ["pi suggests", "A fix job starts tonight.", "Summary 0"]) assert.ok(full.includes(part), part);
  const ro = words((await drawManyRequests({ count: 1, size: 20, readOnly: true, ...choice })).html);
  assert.ok(ro.includes("Summary 0"), "the ask stays");
  for (const part of ["pi suggests", "A fix job starts tonight.", "What each choice does"]) assert.equal(ro.includes(part), false, part);
});
