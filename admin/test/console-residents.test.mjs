import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { RESIDENTS_FILE, RESIDENTS_READ } from "./helpers/residents-goldens.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { actionNamed } from "../src/console/actions.mjs";
import { stateOf } from "../src/console/live.mjs";
import { capacityMemory } from "../src/console/panels/capacity-pulse.mjs";
import { residentNeeds, residentsNeeds, residentAudit, residentBeatKpi, residentEgress, residentEntry, residentFeed, residentHolds, residentRestartsKpi, residentSegmentKpi, residentSegments, residentSpendKpi, residentsList, residentsReserved, residentsRunning, residentsSpend, settledWords } from "../src/console/panels/residents.mjs";
import { assembleInsightsView } from "../src/insights-assembly.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { executeToolAction } from "../src/tool-actions.mjs";
import { RESIDENT_EGRESS_UNREAD_NEED_MS, RESIDENT_NEED_KINDS, RESIDENT_PAGE_STALE_MS, agentResidents, killSwitchOver, makeResidentsService, readResidentLivingPage, readResidentLocal, readResidentQuestions, readResidentsView, residentAsks, residentPageQuestionsView, residentQuestionStateText, residentEntryText, residentFilesHost, residentLastSaid, residentPageHeadFor, residentPageState, residentPageView, residentPagesOf, residentPagesView, residentsForRole, residentsNeedingAPerson, residentsSwitchLines, residentsSwitchNote } from "../src/residents-view.mjs";
import { judgeResidentPage } from "../../worker/src/resident-page.mjs";
import { keepResidentPages } from "../../worker/src/resident-pages.mjs";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { readResidentPauses, setResidentPaused } from "@edgehero/pi-dispatch/resident-view";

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
  const card = String(residentsList({ role: "viewer", now: NOW, data: { snapshot: { residents: off } } }));
  assert.match(card, /its proxy is off its network, so it reaches no host until a check writes its grant again; its container keeps running/);
  assert.doesNotMatch(card, /connect/, "a viewer's card names no cause");
});

test("a resident whose egress check could not read the proxy: every role reads since when, a time and nothing else; its card and its page say it in the same words for every role, never from a status that is only what its worker last said; a row without it reads none (#1158)", async () => {
  const since = "2026-10-08T15:37:38.000Z";
  const read = { ...RESIDENTS_READ, residents: [RESIDENTS_READ.residents[0], { ...RESIDENTS_READ.residents[1], status: { ...RESIDENTS_READ.residents[1].status, egressUnread: { since } } }] };
  const view = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => read });
  for (const role of ["operator", "viewer"]) assert.deepEqual(stateOf({ residents: view }, role, { now: NOW }).residents.rows.map((r) => r.egressUnread), [null, { since }], role);
  for (const got of [agentResidents(view), stateOf({ residents: view }, "agent", { now: NOW }).residents, agentResidents(residentsForRole(view, "viewer"))]) assert.deepEqual(got.rows.map((r) => r.egressUnread), [null, { since }]);
  assert.equal(agentResidents({ state: "read", rows: [{ name: "x1", state: "running", egressUnread: { since: "yesterday" } }] }).rows[0].egressUnread, null, "no time, no fact");
  for (const role of ["operator", "viewer"]) {
    const card = String(residentsList({ role, now: NOW, data: { snapshot: { residents: view } } }));
    assert.match(card, /<b>Unconfirmed since <time datetime="2026-10-08T15:37:38.000Z">/, role);
    assert.match(card, /its egress check could not inspect the proxy \(removed, or its runtime not answering\), so no check can confirm or restore its grant until one inspects the proxy again; its container keeps running\./, role);
    const page = String(residentEgress(viewOf(view, { role, name: "labeler" })));
    assert.match(page, /Its check<\/dt><dd><span class="rs-v"><b>Unconfirmed since/, role);
    assert.doesNotMatch(String(residentEgress(viewOf(view, { role, name: "triage" }))), /Its check/, `${role}: none for a resident whose proxy was read`);
  }
  // A status past its worker's cadence is what it last said, not now: no such fact is drawn from it.
  const quiet = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => ({ ...read, residents: [read.residents[0], { ...read.residents[1], status: { ...read.residents[1].status, at: new Date(NOW - 120_000).toISOString() } }] }) });
  assert.doesNotMatch(String(residentsList({ role: "operator", now: NOW, data: { snapshot: { residents: quiet } } })), /Unconfirmed since/);
  // Nor on its page: the Egress card has no "Its check" row from it, for either role.
  for (const role of ["operator", "viewer"]) assert.doesNotMatch(String(residentEgress(viewOf(quiet, { role, name: "labeler" }))), /Its check|Unconfirmed since/, role);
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
  assert.match(String(residentsRunning({ role: "operator", now: NOW, data: { snapshot: { residents: view } } })).replace(/<[^>]+>/g, " "), /\b1\b\s+now/, "labeler runs, on mini1");
  const card = String(residentsList({ role: "viewer", now: NOW, data: { snapshot: { residents: view } } }));
  assert.match(card, /Two workers carry the name build3/);
  assert.match(card, /held by <b>mini1<\/b>, not build3, the worker its entry names/);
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
  const entry = String(residentEntry(view));
  assert.match(entry, /<pre class="code rd-entry">\{\n {2}&quot;triage&quot;: \{\n {4}&quot;purpose&quot;/);
  assert.equal(entry.split("\n").length, entryText.split("\n").length, "one line of markup per line of the entry");
  assert.match(String(residentFeed(view)), /<td class="id" data-l="Job"><span class="code"><a href="\/run\?id=nightly-tidy%3A1760000000000">nightly-tidy:1760000000000<\/a><\/span><\/td>/);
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
  const keyedPage = textOf(residentSpendKpi(viewOf(keyed)));
  assert.match(keyedPage, /\$2\.04settled of its \$4\.00 day hold/);
  assert.match(keyedPage, /\$1\.96 held for the running segment; \$0\.00 left today\. UTC 2026-10-08\./);
  assert.doesNotMatch(keyedPage, /Spent/);
  const keyedList = textOf(residentsList(viewOf(keyed)));
  assert.doesNotMatch(keyedList, /Hold spent|today's hold is spent/, "a running keyed segment is never drawn spent");
  assert.match(keyedList, /by name, resolved at each container start/);
  assert.match(textOf(residentsSpend(viewOf(keyed))), /\$2\.04settled of \$4\.00 in day holds.*\$1\.96 more is held for segments not settled yet\./);
  // The day marked spent with money left over: spent, and no "left" said.
  const spent = await read({ spend: { day: "2026-10-08", settledMicros: 3_890_000, heldMicros: 0, spent: true } });
  const spentPage = textOf(residentSpendKpi(viewOf(spent)));
  assert.match(spentPage, /\$3\.89settled of its \$4\.00 day hold.*Spent: it runs without its model key until 00:00 UTC\./);
  assert.doesNotMatch(spentPage, /left today/);
  const spentList = textOf(residentsList(viewOf(spent)));
  assert.match(spentList, /Hold spent: it runs without its model key until 00:00 UTC/);
  assert.match(spentList, /not in its container: today's hold is spent, so it runs without its model key until 00:00 UTC/);
  // The ledger unread, its status saying hold-spent on the same day: spent, said, its amounts not known.
  const said = await read({ spend: { day: "2026-10-08", unreadable: "ETIMEDOUT" } });
  assert.equal(residentsForRole(said, "viewer").rows[0].spend.spent, true, "a viewer reads the worker's word too, never its reason");
  assert.match(textOf(residentSpendKpi(viewOf(said))), /Its day ledger could not be read\. Spent: it runs without its model key until 00:00 UTC\./);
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
  assert.match(textOf(residentsList(later)), /Last said: Running.*its worker last said Running at 2026-10-08 15:39 UTC.*Heartbeatnot known now/);
  assert.match(textOf(residentSegmentKpi(later)), /not knownnow.*Its worker last said Running at 2026-10-08 15:39 UTC\. No beat or uptime is read from a status this old\./);
  assert.match(textOf(residentBeatKpi(later)), /not knownnow/);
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
  const holds = textOf(residentHolds(view));
  assert.match(holds, /Pausednot known/);
  assert.match(holds, /Leasenot known/);
  assert.match(textOf(residentSegments(view)), /Not known: Valkey did not answer every read, so a closed segment may be missing\./);
  const unreadRow = textOf(residentsList(viewOf(part, { name: "labeler" })));
  assert.match(unreadRow, /labelerNot known.*Segmentnot known.*Heartbeatnot known.*Restartsnot known/, "the row Valkey did not answer");
  assert.doesNotMatch(unreadRow, /not known in \d+ minutes/, "restarts not known, no window claimed");
  // The snapshot itself not read: spend and reservation are "?", never $0.00 or 0 GiB.
  const none = { role: "operator", now: NOW, data: {} };
  assert.match(textOf(residentsSpend(none)), /^Spend today\?not known/);
  assert.match(textOf(residentsReserved(none)), /^Reserved\?not known/);
  // A registry whose rows publish no reservation: not said, never 0 GiB.
  assert.match(textOf(residentsReserved(viewOf(part, { snapshot: { hostBudgets: [{ name: "build3", budgetMemMiB: "8192" }] } }))), /not saidby any host/);
  assert.match(textOf(residentsReserved(viewOf(part, { snapshot: { hostBudgets: [{ name: "build3", residentMemMiB: "0", residentCpuCenti: "0", residentCount: "0" }] } }))), /0 GiBreserved/);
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
  assert.match(textOf(residentRestartsKpi(viewOf(loop))), /Crash loopnone counted while stopped/);
  assert.match(textOf(residentsList(viewOf(loop))), /RestartsCrash loop: none are counted while it is stopped/);
  const running = await read({ restarts: 2 });
  assert.match(textOf(residentRestartsKpi(viewOf(running))), /2in 10 minutes/);
  assert.match(textOf(residentRestartsKpi(viewOf({ state: "read", unreadable: null, rows: [] }))), /Not known/);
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
  assert.match(foot, /that bound part capped at its reservation\. Without one, or with one that cannot say what its calls cost, it settles at its reservation\./);
  assert.doesNotMatch(foot, /never above/);
});

test("an agent's page keeps the counts it needs: its heartbeat and restart window from the entry, and the registry's reservation integers (#1136)", async () => {
  const view = await readResidentsView({ triggersPath: deployment({ ...RESIDENTS_FILE, residents: { ...RESIDENTS_FILE.residents, triage: { ...RESIDENTS_FILE.residents.triage, heartbeat: { missedAfterSeconds: 120 } } } }).triggersPath, redis: {}, now: NOW, read: async () => RESIDENTS_READ });
  const agent = agentReadProjection({ snapshot: { residents: view, hostBudgets: [{ name: "build3", residentMemMiB: "1536", residentCpuCenti: "75", residentCount: "2" }] } }).snapshot;
  assert.equal(agent.residents.rows[0].heartbeatS, 120);
  assert.deepEqual([agent.residents.rows[0].restartsMax, agent.residents.rows[0].restartsWithinMinutes], [RESIDENTS_READ.residents[0].status.restarts === 0 ? residentsForRole(view, "viewer").rows[0].restartsMax : null, residentsForRole(view, "viewer").rows[0].restartsWithinMinutes]);
  assert.deepEqual(agent.hostBudgets[0], { name: "build3", residentMemMiB: "1536", residentCpuCenti: "75", residentCount: "2" });
  const page = { role: "agent", now: NOW, query: { name: "triage" }, data: { snapshot: agent } };
  assert.match(textOf(residentBeatKpi(page)), /Missed after 2m, which restarts it\./, "never 'only its exit is watched' of a resident with a heartbeat");
  assert.match(textOf(residentsReserved(page)), /Reserved on build31\.5 GiBand 0\.75 cores/);
  assert.match(textOf(residentFeed(page)), /An agent's page reads no file of a resident's/);
  assert.doesNotMatch(textOf(residentFeed(page)), /triggers file was not read/);
});

test("a resident's own files are judged by its entry, its lease and its status host together; a folder not on this host reads not found, never empty (#1136)", () => {
  const local = (over) => ({ block: "read", known: true, host: "build3", here: true, selfHost: "build3", ...over });
  assert.deepEqual(residentFilesHost({ lease: { host: "build3" }, reportedBy: "build3" }, local()), { here: true });
  assert.deepEqual(residentFilesHost({ lease: { host: "mini1" }, reportedBy: "mini1" }, local()), { here: false, host: "mini1", why: "lease" });
  assert.deepEqual(residentFilesHost({ lease: null, reportedBy: "mini1" }, local()), { here: false, host: "mini1", why: "status" });
  assert.deepEqual(residentFilesHost({ lease: { host: "build3" }, reportedBy: "build3" }, local({ here: false, selfHost: "mini1" })), { here: false, host: "build3", why: "entry" });
  const moved = { state: "read", unreadable: null, rows: [{ name: "triage", entry: { worker: "build3", side: "model" }, status: { state: "running", host: "mini1", at: new Date(NOW).toISOString(), restarts: 0 }, lease: { host: "mini1", generation: 8 }, paused: null, segments: [] }] };
  const feed = textOf(residentFeed(viewOf(moved, { local: local({ feed: { lines: [], days: 0 } }) })));
  assert.match(feed, /Its lease is held by mini1, not by build3, the host its entry names: its newest files are on mini1\./);
  assert.doesNotMatch(feed, /holds no line yet/);
  const here = { ...moved, rows: [{ ...moved.rows[0], status: { ...moved.rows[0].status, host: "build3" }, lease: { host: "build3", generation: 8 } }] };
  assert.match(textOf(residentFeed(viewOf(here, { local: local({ feed: { lines: [], days: 0, absent: true } }) }))), /Its feed copy was not found on this host/);
  assert.match(textOf(residentFeed(viewOf(here, { local: local({ feed: { lines: [], days: 0 } }) }))), /Its copy holds no line yet/);
  assert.match(textOf(residentAudit(viewOf(here, { local: local({ audit: { rows: [], absent: true } }) }))), /The resident audit folder was not found on this host/);
  const audit = textOf(residentAudit(viewOf(here, { local: local({ audit: { rows: [] } }) })));
  assert.match(audit, /A pause or resume made in the console is in the console's audit log, not here: a person's pause shows here as its worker's stop, reason paused\./);
  assert.doesNotMatch(audit, /console's audit log too/);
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
      assert.match(out, /<p class="titlebar__sub">&lt;script&gt;alert/, "the description under the page's title");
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
  assert.match(page, /<span class="muted"><b>a1<\/b> resident in a crash loop<\/span><a class="rowpill__act" href="\/fleet\/resident\?name=a1">Resume<\/a>/, "the name whole beside its words, and a plain Resume link to its page");
  assert.match(page, /<b>b1<\/b> resident refused<\/span><a class="rowpill__act" href="\/fleet\/resident\?name=b1">Open<\/a>/);
  assert.match(page, /resident exited 2/);
  assert.match(page, /or a resident stopped in a crash loop, refused or stopped after an exit 2, running with its egress grant lost or with it unconfirmed for more than a minute, or on a worker name two workers carry; a resident counts once for each of these it needs\./, "to fix's definition counts residents, once per need");
  const viewer = String((await renderPage("overview", { query: {}, session: { name: "watcher", role: "viewer" }, data: { page: "overview", now: NOW, snapshot: { queue: {}, residents: { state: "read", rows, unreadable: null } } } })).html);
  assert.doesNotMatch(viewer, />Resume<\/a>/, "a viewer is offered Open, no Resume");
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
  // worker's checks, judged at the view's clock, and never without one; its card says it from the first such check.
  assert.equal(RESIDENT_EGRESS_UNREAD_NEED_MS, 60_000);
  for (const [ago, named] of [[59_000, false], [61_000, true]]) {
    const unread = await readResidentsView({ triggersPath: deployment().triggersPath, redis: {}, now: NOW, read: async () => ({ residents: [{ ...triage, status: { ...triage.status, egressUnread: { since: new Date(NOW - ago).toISOString() } } }, labeler], unreadable: null }) });
    for (const got of [unread, residentsForRole(unread, "operator"), residentsForRole(unread, "viewer"), agentResidents(unread)]) assert.deepEqual(residentsNeedingAPerson(got, { now: NOW }).map((n) => n.need), named ? ["egress-unread"] : [], `${ago} ms`);
    assert.deepEqual(residentsNeedingAPerson(unread).map((n) => n.need), [], "no clock, not named");
    for (const role of ["operator", "viewer"]) {
      const snapshot = { queue: {}, residents: unread, parked: [] };
      assert.equal(/egress grant unconfirmed since/.test(String(residentsNeeds({ role, now: NOW, data: { snapshot } }))), named, `${ago} ms, ${role}: Needs a look`);
      const page = String((await renderPage("overview", { query: {}, session: { name: role === "operator" ? "ops" : "watcher", role }, data: { page: "overview", now: NOW, snapshot } })).html);
      assert.equal(/<b>triage<\/b> resident whose egress grant no check can confirm/.test(page), named, `${ago} ms, ${role}: Needs you`);
      assert.match(String(residentsList({ role, now: NOW, data: { snapshot } })), /<b>Unconfirmed since/, `${ago} ms, ${role}: its card at once`);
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
      assert.match(page, /<span class="big__n">1<\/span><span class="big__l">or more to fix<\/span>/, `${role}: the card's count (a floor: the failed jobs and the doctor were not read)`);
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
  assert.match(op, /<b class="code">triage<\/b> runs with its egress grant lost since <time datetime="2026-10-08T15:36:00.000Z">2026-10-08 15:36 UTC<\/time>: the proxy could not be connected to its network again, so it reaches no host until a check writes its grant again; its container keeps running <span class="code">connect<\/span>/);
  assert.match(op, /<b class="code">triage<\/b> runs with its egress grant unconfirmed since <time datetime="2026-10-08T15:37:38.000Z">2026-10-08 15:37 UTC<\/time>: its egress check could not inspect the proxy \(removed, or its runtime not answering\), so no check can confirm or restore its grant until one inspects the proxy again; its container keeps running<\/p>/);
  assert.match(op, /<b class="code">labeler<\/b> is held under the worker name build3, which two workers carry, and the one without its lease starts nothing: give each host its own PI_WORKER_NAME<\/p>/);
  assert.ok(op.indexOf("egress grant lost") < op.indexOf("egress grant unconfirmed") && op.indexOf("egress grant unconfirmed") < op.indexOf("two workers carry"), "in the order the card states");
  assert.ok(op.indexOf("two workers carry") < op.indexOf("spent its day hold"), "the spent hold last");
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
    assert.match(page, /<span class="muted"><b>triage<\/b> resident with its egress grant lost: it reaches no host<\/span><a class="rowpill__act" href="\/fleet\/resident\?name=triage">Open<\/a>/, role);
    assert.match(page, /<span class="muted"><b>triage<\/b> resident whose egress grant no check can confirm: its proxy could not be inspected<\/span><a class="rowpill__act" href="\/fleet\/resident\?name=triage">Open<\/a>/, role);
    assert.match(page, /<span class="muted"><b>labeler<\/b> resident on a worker name two workers carry: give each host its own PI_WORKER_NAME<\/span><a class="rowpill__act" href="\/fleet\/resident\?name=labeler">Open<\/a>/, role);
    assert.match(page.replace(/<[^>]+>/g, " "), /\b3\s+to fix\b/, role);
  }
  const stayedPage = String((await renderPage("overview", { query: {}, session: { name: "ops", role: "operator" }, data: { page: "overview", now: NOW, snapshot: { queue: {}, residents: stayed } } })).html);
  assert.match(stayedPage, /<b>triage<\/b> resident with its egress grant lost: it may reach more than its own hosts<\/span>/);
  // A crash loop's stored pause offers Resume on its own row, never on the twin row beside it.
  const loopPage = String((await renderPage("overview", { query: {}, session: { name: "ops", role: "operator" }, data: { page: "overview", now: NOW, snapshot: { queue: {}, residents: looping } } })).html);
  assert.match(loopPage, /<b>labeler<\/b> resident in a crash loop<\/span><a class="rowpill__act" href="\/fleet\/resident\?name=labeler">Resume<\/a>/);
  assert.match(loopPage, /<b>labeler<\/b> resident on a worker name two workers carry: give each host its own PI_WORKER_NAME<\/span><a class="rowpill__act" href="\/fleet\/resident\?name=labeler">Open<\/a>/);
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

test("residentPagesView: what the Pages card draws for each state, the folder's files by name then those that left, each linked through /api/artifact, nothing for an agent (issue #1162)", () => {
  const file = (name, leftAt = null) => ({ name, size: 2048, type: "text/plain", changedAt: "2026-11-30T09:00:00.000Z", leftAt, keepUntil: leftAt ? "2026-12-14T09:00:00.000Z" : null });
  const kept = { state: "kept", readAt: "2026-11-30T09:01:00.000Z", maxFiles: 20, files: [file("z.txt"), file("old.txt", "2026-11-29T09:00:00.000Z"), file("a.html"), file("older.txt", "2026-11-28T09:00:00.000Z")], dropped: { size: 1 }, host: "build3" };
  const view = residentPagesView(kept, { role: "viewer", name: "triage", selfHost: "build3" });
  assert.deepEqual(view.rows.map((r) => [r.name, r.left, r.sizeText]), [["a.html", false, "2 KB"], ["z.txt", false, "2 KB"], ["old.txt", true, "2 KB"], ["older.txt", true, "2 KB"]]);
  assert.equal(view.rows[0].href, "/api/artifact?resident=triage&name=a.html", "this host's: no host named");
  assert.equal(residentPagesView(kept, { role: "operator", name: "triage", selfHost: "mini1" }).rows[0].href, "/api/artifact?resident=triage&name=a.html&host=build3", "another host's: named, so the route asks it");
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
  assert.equal(needs[1].said, "asks 2 questions on its page, which a person answers on the Parked page");
  assert.equal(residentNeeds([{ name: "labeler", state: "running" }], { read: true, counts: new Map([["labeler", 1]]) })[0].said, "asks a question on its page, which a person answers on the Parked page");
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
  assert.deepEqual(op[0], { id: answered.id, state: "claimed", generation: 2, key: "route", cue: "decision", cueWords: "Awaiting decision", options: "choice", stateText: "answered, and in triage's /inbox", askedAt: answered.askedAt, answeredAt: answered.answer.at, deliveredAt: answered.answer.delivered.at, question: "Which <queue>?", item: "github:acme/api#140", choices: ROUTE_BLOCK.choices, answer: { by: "rob", at: answered.answer.at, decision: null, choice: "fix", text: "" } });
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
