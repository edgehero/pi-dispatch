import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CANNOT_ADOPT_REASONS, CHECK_STATES, HOST_PI_STATES, UPDATES_OVERDUE_MS } from "@edgehero/pi-dispatch/updates";
import { ADMIN_USED_API } from "../../worker/src/updates-look.mjs";
import { CANNOT_ADOPT_WORDS, HOST_STATES_DRAWN, PI_STATES_DRAWN, updatesProblems } from "../src/console/panels/updates.mjs";
import { scanFleetRunRecords } from "../src/read-model.mjs";
import { HOST_ADOPT_STATES, PI_ROW_STATES, UPDATE_ROW_STATES, canaryResultOf, hostStandings, packageRow, piRow, readAgentTrials, readDeploymentUpdates, readStaged, readTriggersDocument, readUpdates } from "../src/updates-view.mjs";
import { loadPageData } from "../src/console/pages.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { NOW as DRAWN } from "../../launch/fixture-deployment.mjs";
import { UPDATES_CANARY_RECORD, UPDATES_CONFIRM_STATES, UPDATES_DRAW, updatesFacts, backupPage, updatesPage } from "./helpers/updates-goldens.mjs";
import { USED_API } from "../src/index.ts";

const NOW = 1_800_000_000_000;
/** A Valkey holding these rows. */
const fakeValkey = ({ looks = [], desiredRow = null } = {}) => ({
	smembers: async (key) => (key === "updates:hosts" ? looks.map((l) => l.host) : []),
	mget: async () => looks.map((l) => JSON.stringify(l)),
	get: async () => null,
	hgetall: async (key) => (key === "updates:desired" && desiredRow ? { [desiredRow.name]: JSON.stringify(desiredRow) } : {}),
});
const pkg = { name: "pi-lint", version: "1.4.2", from: "pi-packages" };
const rec = (fields = {}) => ({ jobId: "gh-1", outcome: "completed", endedAt: "2026-11-02T10:00:00.000Z", tokens: { cost: 0.19 }, packageCanary: { name: "pi-lint", version: "1.4.3", load: "loaded" }, ...fields });

test("a canary reads completed only when the run completed AND the runner said its candidate loaded", () => {
	assert.equal(canaryResultOf([rec()], "pi-lint", "1.4.3").state, "completed");
	const notLoaded = canaryResultOf([rec({ packageCanary: { name: "pi-lint", version: "1.4.3", load: "failed" } })], "pi-lint", "1.4.3");
	assert.deepEqual([notLoaded.state, notLoaded.why], ["failed", "did-not-load"], "a clean exit proves nothing");
	const unreported = canaryResultOf([rec({ packageCanary: { name: "pi-lint", version: "1.4.3", load: "not-reported" } })], "pi-lint", "1.4.3");
	assert.deepEqual([unreported.state, unreported.why], ["failed", "did-not-load"], "a missing report reads as failed");
	const ranOut = canaryResultOf([rec({ outcome: "failed" })], "pi-lint", "1.4.3");
	assert.deepEqual([ranOut.state, ranOut.why], ["failed", "run-ended"]);
	assert.equal(canaryResultOf([rec()], "pi-lint", "1.4.4"), null, "another version's run says nothing about this one");
	assert.equal(canaryResultOf([rec()], "other", "1.4.3"), null);
	assert.equal(canaryResultOf([{ jobId: "x", outcome: "completed" }, null, 7], "pi-lint", "1.4.3"), null);
	const older = rec({ jobId: "old", outcome: "failed", endedAt: "2026-11-01T10:00:00.000Z" }), newer = rec({ jobId: "new" });
	assert.equal(canaryResultOf([older, newer], "pi-lint", "1.4.3").jobId, "new");
	assert.equal(canaryResultOf([newer, older], "pi-lint", "1.4.3").jobId, "new", "the newest run is the result, whatever order they were read in");
});

test("a host with no row at this generation is pending, past the limit overdue, and an older row does not count", () => {
	const desired = { name: "pi-lint", generation: 5, at: NOW };
	const applied = { a: { "pi-lint": { generation: 5, state: "adopted", version: "1.4.3", digest: "d" } }, b: { "pi-lint": { generation: 4, state: "adopted", version: "1.4.2" } }, c: {} };
	assert.deepEqual(hostStandings({ desired, applied, hosts: ["a", "b", "c"], now: NOW + 1 }).map((s) => s.state), ["adopted", "pending", "pending"]);
	assert.deepEqual(hostStandings({ desired, applied, hosts: ["a", "b"], now: NOW + UPDATES_OVERDUE_MS + 1 }).map((s) => s.state), ["adopted", "overdue"]);
});

const row = (fields) => packageRow({ pkg, look: { state: "ok", newest: "1.4.3" }, desired: null, standings: [], canary: null, facts: null, ...fields });
const adopt = { op: "adopt", version: "1.4.3", generation: 5, name: "pi-lint" };
const undo = { op: "undo", version: "1.4.2", generation: 6, undoOf: 5, name: "pi-lint" };

test("a package's row: every state, and what a person asked for leads what a registry says", () => {
	assert.equal(row({}).state, "newer");
	assert.equal(row({ look: { state: "ok", newest: "1.4.2" } }).state, "current");
	assert.equal(row({ look: { state: "ok", newest: "1.4.1" } }).state, "current", "older than what is staged is not newer");
	assert.equal(row({ look: { state: "not-looking", newest: null } }).state, "not-looking");
	assert.equal(row({ look: { state: "stale", newest: "1.4.3" } }).state, "stale", "stale is said, even with a version in hand");
	assert.equal(row({ look: { state: "unknown", newest: null } }).state, "unknown");
	assert.equal(row({ canary: { state: "completed" } }).state, "canary-completed");
	assert.equal(row({ canary: { state: "failed" } }).state, "canary-failed");
	assert.equal(row({ desired: adopt, standings: [{ state: "adopted" }, { state: "pending" }] }).state, "adopting");
	assert.equal(row({ desired: adopt, standings: [{ state: "adopted" }, { state: "overdue" }] }).state, "adopting");
	assert.equal(row({ desired: adopt, standings: [{ state: "adopted" }, { state: "no-change" }] }).state, "adopted");
	assert.equal(row({ desired: adopt, standings: [{ state: "adopted" }, { state: "cannot-adopt" }] }).state, "partial", "partial is a real state, and outranks pending");
	assert.equal(row({ desired: adopt, standings: [{ state: "pending" }, { state: "cannot-adopt" }] }).state, "partial");
	assert.equal(row({ desired: undo, standings: [{ state: "undone" }, { state: "pending" }] }).state, "undoing");
	assert.equal(row({ desired: undo, standings: [{ state: "undone" }, { state: "no-change" }], canary: { state: "completed" } }).state, "canary-completed", "after an Undo the row is what it was before");
	assert.equal(row({ desired: undo, standings: [{ state: "cannot-adopt" }] }).state, "partial");
});

test("once something newer appears, an adopted row is about that, and its Undo stays", () => {
	const after = packageRow({ pkg: { ...pkg, version: "1.4.3" }, look: { state: "ok", newest: "1.5.0" }, desired: adopt, standings: [{ state: "adopted" }], canary: null, facts: null });
	assert.equal(after.state, "newer", "a person can try the next one");
	assert.equal(after.desired.op, "adopt", "the panel still offers Undo from this");
	assert.equal(packageRow({ pkg: { ...pkg, version: "1.4.3" }, look: { state: "ok", newest: "1.4.3" }, desired: adopt, standings: [{ state: "adopted" }], canary: null, facts: null }).state, "adopted");
});

test("a row's canary is the one for the version it is about, never the version adopted before it", async () => {
	const read = await readUpdates({ redis: fakeValkey({ looks: [{ v: 1, host: "h", at: NOW, everyHours: 24, pi: {}, hostPi: {}, packages: [{ name: "pi-lint", version: "1.4.3", newest: "1.5.0", read: "ok" }] }], desiredRow: { v: 1, generation: 5, name: "pi-lint", version: "1.4.3", op: "adopt", from: "1.4.2", by: "ops", at: NOW } }), staged: { packages: [{ ...pkg, version: "1.4.3" }] }, records: [rec()], pinned: "1.5.0", now: NOW });
	assert.equal(read.packages[0].newest, "1.5.0");
	assert.equal(read.packages[0].canary, null, "only 1.4.3 has run: nothing says 1.5.0 completed, so Adopt's gate must not think so");
});

test("the adopted tree is compared with the canaried one, and the difference is said", () => {
	const facts = { digest: "a".repeat(64) };
	assert.equal(row({ desired: adopt, facts, standings: [{ state: "adopted", digest: "a".repeat(64) }] }).differs, false);
	assert.equal(row({ desired: adopt, facts, standings: [{ state: "adopted", digest: "a".repeat(64) }, { state: "adopted", digest: "b".repeat(64) }] }).differs, true);
	assert.equal(row({ desired: adopt, facts: null, standings: [{ state: "adopted", digest: "b".repeat(64) }] }).differs, false, "no canary digest retained: nothing to compare, and nothing claimed");
});

test("pi's row: its checks are only words a look reported, and unknown is never drawn as passing", () => {
	const looks = (pi, stale = false) => ({ hosts: [{ stale, record: { pi } }] });
	assert.equal(piRow({ pinned: "1.5.0", looks: { unreachable: true } }).state, "unknown");
	assert.equal(piRow({ pinned: "1.5.0", looks: { hosts: [] } }).state, "not-looking");
	assert.equal(piRow({ pinned: "1.5.0", looks: looks({ read: "ok", newest: "1.6.0", checks: "passing" }, true) }).state, "stale", "an old passing is not a passing");
	assert.equal(piRow({ pinned: "1.5.0", looks: looks({ read: "unknown", newest: null }) }).state, "unknown");
	assert.equal(piRow({ pinned: "1.5.0", looks: looks({ read: "ok", newest: "1.5.0", checks: null }) }).state, "current");
	for (const word of CHECK_STATES) assert.equal(piRow({ pinned: "1.5.0", looks: looks({ read: "ok", newest: "1.6.0", checks: word }) }).state, `checks-${word}`);
	assert.equal(piRow({ pinned: "1.5.0", looks: looks({ read: "ok", newest: "1.6.0", checks: "great" }) }).state, "checks-unknown");
});

test("every state has its words, each held to the list it comes from, both ways", () => {
	assert.deepEqual(Object.keys(CANNOT_ADOPT_WORDS).sort(), [...CANNOT_ADOPT_REASONS].sort());
	assert.deepEqual([...PI_STATES_DRAWN].sort(), [...PI_ROW_STATES].sort());
	assert.deepEqual([...HOST_STATES_DRAWN].sort(), [...HOST_PI_STATES].sort());
	assert.deepEqual([...HOST_ADOPT_STATES].sort(), ["adopted", "cannot-adopt", "no-change", "overdue", "pending", "undone", "unread"]);
});

test("the look's copy of the admin extension's API list is that list", () => {
	assert.deepEqual([...ADMIN_USED_API], [...USED_API]);
});

test("each row state and each pi state is actually drawn by a golden, so none is unreviewed", async () => {
	for (const key of Object.keys(UPDATES_DRAW)) assert.match(key, /^updates-[a-z-]+\.(operator|viewer)$/);
	const golden = new Set(readdirSync(new URL("./fixtures/console/panels/", import.meta.url)).filter((f) => f.startsWith("updates-")).map((f) => f.replace(/\.html$/, "")));
	assert.deepEqual([...golden].sort(), [...Object.keys(UPDATES_DRAW), ...UPDATES_CONFIRM_STATES].sort(), "a golden per drawn state");
	const text = [...golden].map((name) => readFileSync(new URL(`./fixtures/console/panels/${name}.html`, import.meta.url), "utf8")).join("\n");
	// One sentence for each state on each list, so a state nobody draws, or a word that went missing from one, fails here.
	const ROW = { current: "The newest version.", newer: "Not tried yet.", "canary-completed": "Canary completed, read the run", "canary-failed": "Canary failed: this version did not load", adopting: "Adopting 1.4.3", adopted: "on every host", partial: "mini2 cannot adopt: its overlay is read-only here", undoing: "Going back to 1.4.2", "not-looking": "Not looking.", stale: "the last look is too old to go by", unknown: "Not known: the registry could not be read" };
	assert.deepEqual(Object.keys(ROW).sort(), [...UPDATE_ROW_STATES].sort());
	const PI = { current: "The newest version.", "checks-passing": "checks pass on 1.6.0", "checks-failing": "Checks fail. Jobs stay on 1.5.0", "checks-pending": "still running on it", "checks-unknown": "Whether pi-dispatch", "not-looking": "Not looking.", stale: "the last look is too old to go by", unknown: "Not known: the registry could not be read" };
	assert.deepEqual(Object.keys(PI).sort(), [...PI_ROW_STATES].sort());
	for (const sentence of [...Object.values(ROW), ...Object.values(PI), "Canary failed: the run did not complete", "Newer than pi-dispatch is tested with", "Older than pi-dispatch is tested with", "No pi on this host", "pi could not be read", "is not the tree the canary ran", "has not answered in a day", "Not known: Valkey did not answer", "The staged extensions could not be read", "reviewed subscription adapter"]) {
		assert.ok(text.includes(sentence), `a golden draws: ${sentence}`);
	}
	assert.doesNotMatch(text, /\bpassed\b/i, "a canary never reads passed: a job that completed does not prove the extension is good");
});

test("what could not be read is never drawn as a fact", async () => {
	const down = await UPDATES_DRAW["updates-valkey-down.operator"]();
	assert.match(down, /Last look<\/dt><dd[^>]*>unknown/, "not \"never\": nobody knows");
	const probes = await UPDATES_DRAW["updates-host-probes.operator"]();
	assert.match(probes, /<span class="muted">unknown<\/span>/, "a host whose pi could not be read has no version, which is not the same as having none");
	assert.match(await UPDATES_DRAW["updates-newer-available.operator"](), /<span class="muted">none<\/span>/, "and a host with no pi says none");
});

test("a paid button says what it costs where it is pressed, and Undo says what it undoes", async () => {
	assert.match(await UPDATES_DRAW["updates-newer-available.operator"](), /A canary runs one job of automation 3, up to \$2\.00/);
	const after = await UPDATES_DRAW["updates-newer-after-adopt.operator"]();
	assert.match(after, /1\.4\.3 adopted by ops\./);
	assert.match(after, /Undo 1\.4\.3/);
	const undoing = await UPDATES_DRAW["updates-undoing.operator"]();
	assert.match(undoing, /1\.4\.3<svg[^]*?<\/svg>1\.4\.2/, "going from where it is to where it is going, not the end state as if it were done");
	assert.doesNotMatch(await UPDATES_DRAW["updates-stale.operator"](), /1\.5\.0<svg[^]*?<\/svg>1\.5\.0/, "no arrow between a version and itself");
});

test("what a canary runs as is true of the package each row is about, and of the page", async () => {
	const words = (page) => page.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");
	const rowOf = (text, name) => text.slice(text.indexOf(`${name} extension, staged`), text.indexOf("extension, staged", text.indexOf(`${name} extension, staged`) + name.length + 20));
	const page = async (triggers, role = "operator") => words(await updatesPage({ role, facts: { triggersDocument: { triggers } } }));
	const NONE = "No cron trigger that loads this package can run a canary here.";
	const leaves = { on: { type: "cron", id: "leaves" }, run: { maxCostUsd: 2, excludeExtensions: ["pi-lint"] } };
	const keeps = { on: { type: "cron", id: "keeps" }, run: { maxCostUsd: 3 } };
	// No cron trigger at all: no row offers one, and no sentence prices one.
	const none = await page([{ on: { type: "comment" }, run: {} }]);
	assert.ok(rowOf(none, "pi-lint").includes(NONE), rowOf(none, "pi-lint"));
	assert.doesNotMatch(rowOf(none, "pi-lint"), /A canary runs|the trigger you choose/);
	assert.match(none, /A canary runs as no cron trigger can/);
	// The one cron trigger leaves this package out: nothing for it, the row beside it priced, and the page's own line does not stand for both.
	const one = await page([leaves]);
	assert.ok(rowOf(one, "pi-lint").includes(NONE));
	assert.doesNotMatch(rowOf(one, "pi-lint"), /A canary runs|the automation you choose|automation 1/);
	assert.match(rowOf(one, "pi-test-runner"), /A canary runs one job of automation 1, up to \$2\.00/);
	assert.match(one, /A canary runs as automation 1, leaves, up to its \$2\.00 cap, unless it leaves that package out/);
	// Beside one that keeps it: the row names that one, and the page's line still holds of the first.
	const both = await page([leaves, keeps]);
	assert.match(rowOf(both, "pi-lint"), /A canary runs one job of automation 2, up to \$3\.00/);
	assert.match(rowOf(both, "pi-test-runner"), /A canary runs one paid job of the trigger you choose/);
	assert.match(both, /A canary runs as automation 1, leaves, up to its \$2\.00 cap, or 1 more, unless it leaves that package out/);
	// With none leaving anything out, the page's line has nothing to except.
	const plain = await page([keeps]);
	assert.match(plain, /A canary runs as automation 1, keeps, up to its \$3\.00 cap/);
	assert.doesNotMatch(plain, /unless it leaves/);
	// An agent's copy keeps that a trigger leaves something out and none of what, by the projection's rule, so its row says what holds without knowing.
	const agent = await page([leaves], "agent");
	for (const name of ["pi-lint", "pi-test-runner"]) {
		assert.match(rowOf(agent, name), /A canary runs one job of a cron trigger that loads this package, with this version for that job only\./, name);
		assert.doesNotMatch(rowOf(agent, name), /one job of automation 1/, name);
	}
	assert.match(agent, /A canary runs as automation 1, leaves, up to its \$2\.00 cap, unless it leaves that package out/);
	assert.match(rowOf(await page([keeps], "agent"), "pi-lint"), /A canary runs one job of automation 1, up to \$3\.00/, "and with nothing left out, it does know");
	// A viewer reads the same, with no button to say why there is none.
	const viewer = await page([leaves], "viewer");
	assert.doesNotMatch(rowOf(viewer, "pi-lint"), /A canary runs|the trigger you choose/);
	assert.ok(rowOf(viewer, "pi-lint").includes("Not tried yet."));
});

test("the banner about a host says which, why, and what to do, because the host table does not", async () => {
	const partial = await UPDATES_DRAW["updates-partial.operator"]();
	assert.match(partial, /mini2 cannot adopt: its overlay is read-only here\. Fix that there, or undo it/);
	assert.doesNotMatch(partial, /cannot: /);
	assert.match(await UPDATES_DRAW["updates-adopting-overdue.operator"](), /offline1 has not answered in a day/);
});

test("a viewer sees versions and results and no button; a read-only console shows none either", async () => {
	for (const name of ["updates-newer-available.viewer", "updates-canary-completed.viewer", "updates-adopted.viewer", "updates-adopting.viewer", "updates-partial.viewer", "updates-readonly.operator"]) {
		const page = await UPDATES_DRAW[name]();
		const panels = page.slice(page.indexOf('id="p-wupc-xall"'));
		assert.doesNotMatch(panels, /data-action="package-(canary|adopt|undo)"/, name);
	}
	assert.match(await UPDATES_DRAW["updates-newer-available.operator"](), /data-action="package-canary"/);
	assert.match(await UPDATES_DRAW["updates-canary-completed.operator"](), /data-action="package-adopt"/);
	assert.match(await UPDATES_DRAW["updates-adopted.operator"](), /data-action="package-undo"/);
});

test("a trigger that resumes its transcript is not offered: its next run would continue the candidate's work", async () => {
	const read = await readUpdates({ redis: fakeValkey(), staged: { packages: [] }, triggersDocument: { triggers: [{ on: { type: "cron", id: "a" }, run: { resume: true } }, { on: { type: "cron", id: "cmd" }, run: { command: "x" } }, { on: { type: "cron", id: "folio" }, run: { portfolio: true } }, { on: { type: "cron", id: "road" }, run: { roadmap: { project: "web" } } }, { on: { type: "cron", id: "off" }, run: { packages: false } }, { on: { type: "comment" }, run: {} }, { on: { type: "cron", id: "b" }, run: {} }] }, now: NOW });
	assert.deepEqual(read.triggers.map((t) => [t.index, t.id]), [[6, "b"]], "a roadmap trigger is not offered either (#1254); and it keeps the file's own index, which is what the preview takes");
});

test("a reviewed subscription adapter says why it has no button, and an operator gets none either", async () => {
	const page = await UPDATES_DRAW["updates-adapter.operator"]();
	assert.match(page, /reviewed subscription adapter/);
	assert.doesNotMatch(page.slice(page.indexOf('id="p-wupc-xall"')), /data-action="package-(canary|adopt)"/);
});

test("something newer after an Adopt can be tried, and the Adopt can still be undone from there", async () => {
	const page = await UPDATES_DRAW["updates-newer-after-adopt.operator"]();
	assert.match(page, /data-action="package-adopt"/);
	assert.match(page, /data-action="package-undo"/);
});

test("the page's facts come from what a deployment really holds: its manifest and its triggers file, through the real readers", async () => {
	const root = tempDir("updates-real-");
	mkdirSync(join(root, "pi-global", "packages"), { recursive: true });
	writeFileSync(join(root, "pi-global", "packages", "packages.json"), JSON.stringify({ stagedAt: "x", packages: [{ name: "pi-lint", version: "1.4.2", dir: "pi-lint--1.4.2--aaaaaaaa", from: "host" }] }));
	writeFileSync(join(root, "triggers.json"), JSON.stringify({ triggers: [{ on: { type: "cron", id: "nightly", pattern: "0 6 * * *" }, run: { kind: "local", folder: "/f", flow: "fix", task: "t", maxCostUsd: 2 } }] }));
	const look = { v: 1, host: "h", at: NOW, everyHours: 24, pi: {}, hostPi: {}, packages: [{ name: "pi-lint", version: "1.4.2", newest: "1.4.3", read: "ok" }] };
	const read = await readDeploymentUpdates({ redis: fakeValkey({ looks: [look] }), paths: { globalPiDir: join(root, "pi-global"), triggersPath: join(root, "triggers.json") }, pinned: "1.5.0", now: NOW });
	assert.equal(read.packages[0].name, "pi-lint", "a row has the name the actions look it up by");
	assert.equal(read.packages[0].version, "1.4.2");
	assert.equal(read.packages[0].state, "newer");
	assert.deepEqual(read.triggers, [{ index: 0, id: "nightly", capUsd: 2 }]);
	assert.deepEqual(readStaged({ globalPiDir: join(root, "nowhere") }), { packages: [], unreadable: false }, "nothing staged is not a fault");
	writeFileSync(join(root, "pi-global", "packages", "packages.json"), "{ not json");
	assert.deepEqual(readStaged({ globalPiDir: join(root, "pi-global") }), { packages: [], unreadable: true }, "a manifest that cannot be read is said");
	assert.equal(readTriggersDocument({ triggersPath: join(root, "absent.json") }), null);
});

test("a canary that ran on another host is found: its record is in the run mirror, not on this host's disk", async () => {
	const logsDir = tempDir("updates-fleet-records-");
	const sinceMs = NOW - 30 * 86400_000;
	const far = { jobId: "gh-far", host: "mini2", outcome: "completed", endedAt: new Date(NOW - 3600_000).toISOString(), tokens: { cost: 0.19 }, packageCanary: { name: "pi-lint", version: "1.4.3", load: "loaded" } };
	const mirrorOf = (rows, calls = {}) => ({
		zrevrangebyscore: async (...args) => { calls.range = args; return rows.map((r) => r?.jobId ?? "gh-expired"); },
		mget: async () => rows.map((r) => (r ? JSON.stringify(r) : null)),
		eval: async () => { calls.wrote = true; },
	});
	const calls = {};
	const read = await scanFleetRunRecords({ redis: mirrorOf([far, null], calls), logsDir, sinceMs, nowMs: NOW });
	assert.equal(canaryResultOf(read.records, "pi-lint", "1.4.3")?.state, "completed", "the record survives the read that shows it, with the word Adopt's gate asks for");
	assert.equal(read.partial, false);
	assert.equal(calls.range[2], `(${sinceMs}`, "the mirror is asked for the window, not for its newest whatever their age");
	assert.equal(calls.wrote, undefined, "a console page's read writes nothing, even past an expired row");

	const row = (records) => readUpdates({ redis: fakeValkey({ looks: [{ v: 1, host: "h", at: NOW, everyHours: 24, pi: {}, hostPi: {}, packages: [{ name: "pi-lint", version: "1.4.2", newest: "1.4.3", read: "ok" }] }] }), staged: { packages: [{ name: "pi-lint", version: "1.4.2", dir: "d", from: "pi-packages" }] }, records, now: NOW }).then((r) => r.packages[0].state);
	assert.equal(await row(read.records), "canary-completed", "so the row, and Adopt's gate reading the same row, see it");
	assert.equal(await row((await scanFleetRunRecords({ redis: null, logsDir, sinceMs, nowMs: NOW })).records), "newer", "the same deployment with this host's files alone: the defect, a canary that finished reading as never tried");

	// Both sources hold a run this host ran and mirrored, and it counts once.
	writeFileSync(join(logsDir, "gh-far.json"), JSON.stringify(far));
	writeFileSync(join(logsDir, "gh-near.json"), JSON.stringify({ jobId: "gh-near", endedAt: new Date(NOW - 7200_000).toISOString() }));
	const both = await scanFleetRunRecords({ redis: mirrorOf([far]), logsDir, sinceMs, nowMs: NOW });
	assert.deepEqual(both.records.map((r) => r.jobId), ["gh-far", "gh-near"]);

	// One host, no mirror: its own files are the whole answer, and nothing is in doubt.
	assert.deepEqual(await scanFleetRunRecords({ redis: mirrorOf([]), logsDir, sinceMs, nowMs: NOW }).then((r) => [r.records.length, r.partial]), [2, false]);
	assert.deepEqual(await scanFleetRunRecords({ redis: null, logsDir, sinceMs, nowMs: NOW }).then((r) => [r.records.length, r.partial]), [2, false]);

	// Each way a side goes missing is said, and keeps what the other side holds.
	const down = { zrevrangebyscore: async () => { throw new Error("down"); } };
	assert.deepEqual(await scanFleetRunRecords({ redis: down, logsDir, sinceMs, nowMs: NOW }).then((r) => [r.records.length, r.partial]), [2, true], "a mirror that did not answer");
	assert.deepEqual(await scanFleetRunRecords({ redis: mirrorOf([far]), logsDir, sinceMs, nowMs: NOW, limit: 1 }).then((r) => r.partial), true, "more in the window than the bound: the oldest are cut");
	const noFiles = { readdirSync: () => { throw Object.assign(new Error("no"), { code: "EACCES" }); } };
	assert.deepEqual(await scanFleetRunRecords({ redis: mirrorOf([far]), logsDir, sinceMs, nowMs: NOW, fs: noFiles }).then((r) => [r.records.map((x) => x.jobId), r.partial]), [["gh-far"], true], "this host's files unreadable");
});

test("a partial read of the runs is said only beside a row it could be wrong about", async () => {
	const said = async (facts) => String(updatesProblems({ data: { updates: await updatesFacts(facts) } })).includes("Some recent runs could not be read");
	assert.equal(await said({ recordsPartial: true }), true, "a row that reads not tried may have a canary behind it");
	assert.equal(await said({ recordsPartial: false }), false);
	const lintOnly = { packages: [{ name: "pi-lint", version: "1.4.2", dir: "d", from: "pi-packages" }] };
	assert.equal(await said({ recordsPartial: true, records: [UPDATES_CANARY_RECORD], staged: lintOnly }), false, "a canary on record is not in doubt");
	assert.equal(await said({ recordsPartial: true, redis: { down: true } }), false, "Valkey down has its own banner, and rows carry no newest to doubt");
});

test("the trials of other agents: not read is null, on Venues and on Updates, and never none (issue #1320)", async () => {
	assert.equal(await readAgentTrials(null), null);
	assert.equal(await readAgentTrials({ hgetall: async () => { throw new Error("down"); } }), null);
	assert.equal(await readAgentTrials({ hgetall: () => new Promise((resolve) => setTimeout(resolve, 400, {})) }, { timeoutMs: 20 }), null);
	assert.deepEqual(await readAgentTrials({ hgetall: async () => ({}) }), []);
	const venues = async (deps) => (await loadPageData("venues", {}, { snapshot: async () => ({}), ...deps }, { role: "viewer" })).agentTrials;
	assert.equal(await venues({ agentTrials: async () => { throw new Error("down"); } }), null);
	assert.equal(await venues({}), null);
	assert.deepEqual(await venues({ agentTrials: async () => [] }), []);
	const cli = readFileSync(new URL("../src/console/cli.mjs", import.meta.url), "utf8");
	assert.match(cli.slice(cli.indexOf("const pageDeps")), /\n\s+agentTrials: \(\) => m\.updatesView\.readAgentTrials\(redis\),/, "the pages' own reads hand Venues the trials");
});

test("the console reads Updates through that one composed read, with its own paths, and both of its actions use it", () => {
	const cli = readFileSync(new URL("../src/console/cli.mjs", import.meta.url), "utf8");
	assert.match(cli, /m\.updatesView\.readDeploymentUpdates\(\{[^}]*paths: side\.paths/s, "an actions' lookup and the page must read the same shapes");
	assert.match(cli, /updates: \(\{ within \} = \{\}\) => readUpdatesFacts\(\{ within \}\)/, "the page, under its load's deadline");
	assert.match(cli, /m\.readModel\.scanFleetRunRecords\(\{ redis,/, "a canary runs on whichever host took the job: this host's scan alone reads one on another host as never tried");
	assert.match(cli.slice(cli.indexOf("const readUpdatesFacts"), cli.indexOf("const pageDeps")), /records: history\.records, recordsPartial: history\.partial/, "the page must be told when that read was partial");
	assert.match(cli, /updates: \{ read: readUpdatesFacts,/, "the actions");
	assert.doesNotMatch(cli.slice(cli.indexOf("const readUpdatesFacts"), cli.indexOf("const pageDeps")), /readStagedPackages/, "that one is for display, and hands back strings");
});

test("pi's row: a stale host's word does not count beside a fresh one", () => {
	const stale = { stale: true, record: { pi: { read: "ok", newest: "1.6.0", checks: "passing" } } };
	const fresh = { stale: false, record: { pi: { read: "ok", newest: "1.5.0", checks: null } } };
	assert.equal(piRow({ pinned: "1.5.0", looks: { hosts: [stale, fresh] } }).state, "current");
});

test("an adopted row keeps its own canary and facts when nothing newer has been seen, whether or not anything is known", async () => {
	const adopted = { v: 1, generation: 5, name: "pi-lint", version: "1.4.3", op: "adopt", from: "1.4.2", by: "ops", at: NOW };
	for (const newest of ["1.4.3", "1.4.1", null]) {
		const look = { v: 1, host: "h", at: NOW, everyHours: 24, pi: {}, hostPi: {}, packages: [{ name: "pi-lint", version: "1.4.3", newest, read: newest ? "ok" : "unknown" }] };
		const read = await readUpdates({ redis: fakeValkey({ looks: [look], desiredRow: adopted }), staged: { packages: [{ ...pkg, version: "1.4.3" }] }, records: [rec()], pinned: "1.5.0", now: NOW });
		assert.equal(read.packages[0].canary?.jobId, "gh-1", String(newest));
	}
});

test("a look's view: only fresh hosts speak while any is fresh, and the newest version any of them saw leads", async () => {
	const look = (host, at, newest, pi = "1.5.0") => ({ v: 1, host, at, everyHours: 24, pi: { pinned: "1.5.0", newest: pi, read: "ok", checks: "passing" }, hostPi: {}, packages: [{ name: "pi-lint", version: "1.4.2", newest, read: "ok" }] });
	const staged = { packages: [{ name: "pi-lint", version: "1.4.2" }] };
	const old = NOW - 72 * 3_600_000;
	const mixed = await readUpdates({ redis: fakeValkey({ looks: [look("stale", old, "1.9.9"), look("fresh", NOW, "1.4.3")] }), staged, now: NOW, pinned: "1.5.0" });
	assert.equal(mixed.packages[0].newest, "1.4.3", "what a stale look saw is not what is newest");
	assert.equal(mixed.state, "looking");
	const disagree = await readUpdates({ redis: fakeValkey({ looks: [look("a", NOW, "1.4.3", "1.6.0"), look("b", NOW, "1.4.9", "1.7.0")] }), staged, now: NOW, pinned: "1.5.0" });
	assert.equal(disagree.packages[0].newest, "1.4.9");
	assert.equal(disagree.pi.newest, "1.7.0");
	const reversed = await readUpdates({ redis: fakeValkey({ looks: [look("b", NOW, "1.4.9", "1.7.0"), look("a", NOW, "1.4.3", "1.6.0")] }), staged, now: NOW, pinned: "1.5.0" });
	assert.equal(reversed.packages[0].newest, "1.4.9", "whichever host answered first");
});

test("a canary is offered only as a trigger that could run it: cron, serving staged packages", async () => {
	const page = await UPDATES_DRAW["updates-newer-available.operator"]();
	assert.match(page, /name="index"[^>]*value="2"/, "the fixture's one eligible trigger");
	assert.doesNotMatch(page, /nightly-off/, "a trigger that withholds staged packages is not offered");
});

test("third-party text is escaped where it is drawn", async () => {
	const page = await UPDATES_DRAW["updates-adopted.operator"]();
	const facts = await UPDATES_DRAW["updates-canary-completed.operator"]();
	assert.match(facts, /Fixes the &lt;b&gt;path&lt;\/b&gt; rule/);
	assert.doesNotMatch(facts, /<b>path<\/b>/);
	assert.doesNotMatch(page, /<b>path<\/b>/);
});

test("with no Valkey the page says unknown, not that all is well", async () => {
	const read = await readUpdates({ redis: null, staged: { packages: [pkg] }, pinned: "1.5.0", now: NOW });
	assert.equal(read.state, "unknown");
	assert.equal(read.pi.state, "unknown");
	assert.equal(read.packages[0].state, "unknown");
	assert.equal(read.desiredUnreadable, true);
});

test("the recent list is only what was applied, from rows that name a real package and version", async () => {
	const read = await readUpdates({ redis: null, staged: { packages: [] }, now: NOW, audit: [
		{ action: "write-applied", kind: "package-adopt", outcome: "ok", target: "pi-lint@1.4.3", actor: { name: "ops", role: "operator", session: null }, at: "2026-10-02T00:00:00.000Z" },
		{ action: "write", kind: "package-adopt", outcome: "ok", target: "not-applied@1.0.0", actor: { name: "ops", role: "operator", session: null }, at: "2026-10-03T00:00:00.000Z" },
		{ action: "write-applied", kind: "package-adopt", outcome: "failed", target: "failed@1.0.0", actor: { name: "ops", role: "operator", session: null }, at: "2026-10-03T00:00:00.000Z" },
		{ action: "write-applied", kind: "setting-set", outcome: "ok", target: "maxTurns@1.0.0", actor: { name: "ops", role: "operator", session: null }, at: "2026-10-03T00:00:00.000Z" },
		{ action: "write-applied", kind: "package-adopt", outcome: "ok", target: "<script>@1.0.0", actor: { name: "ops", role: "operator", session: null }, at: "2026-10-03T00:00:00.000Z" },
	] });
	assert.deepEqual(read.recent.map((r) => `${r.name}@${r.version}`), ["pi-lint@1.4.3"]);
	const canary = await readUpdates({ redis: null, staged: { packages: [] }, now: NOW, audit: [{ action: "write-applied", kind: "package-canary", outcome: "ok", target: "pi-lint@1.4.3" }] });
	assert.deepEqual(canary.recent, [], "a canary is not an adoption");
});

test("issue #1293 PR 6c: each host's row carries how its last pi update ended, read for the hosts whose look was read; a read that did not answer is not known, never none", async () => {
	const look = (host) => ({ v: 1, host, at: NOW, everyHours: 24, pi: {}, hostPi: { version: "1.8.0", tested: "1.8.0", state: "same", needles: "ok", extension: "ok" }, packages: [] });
	const looks = [look("mini1"), look("mini2")];
	const asked = [];
	const valkey = (piUpdate) => ({
		smembers: async (key) => (key === "updates:hosts" ? looks.map((l) => l.host) : []),
		mget: async (...keys) => {
			if (!keys[0].startsWith("updates:pi-update:")) return looks.map((l) => JSON.stringify(l));
			asked.push(keys);
			return piUpdate(keys);
		},
		get: async () => null,
		hgetall: async () => ({}),
	});
	const record = { v: 1, host: "mini1", at: NOW - 60_000, state: "updated", before: "1.7.0", after: "1.8.0" };
	const read = await readUpdates({ redis: valkey(() => [JSON.stringify(record), JSON.stringify({ ...record, host: "elsewhere" })]), staged: { packages: [] }, now: NOW });
	assert.deepEqual(asked.at(-1), ["updates:pi-update:mini1", "updates:pi-update:mini2"], "one read, for the hosts whose look was read");
	assert.deepEqual(read.hosts.map((h) => [h.name, h.update]), [["mini1", record], ["mini2", null]], "a record naming another host is no record of this one");
	const down = await readUpdates({ redis: valkey(() => { throw new Error("no answer"); }), staged: { packages: [] }, now: NOW });
	assert.deepEqual(down.hosts.map((h) => h.update), [null, null]);
	assert.equal(down.state, "looking", "the look still reads");
});

test("the Backup card: each host's record read in the same wave, another host's never taken, and a button only where a person may ask (#1322)", async () => {
	const looks = [{ v: 1, host: "mini1", at: NOW - 60_000, everyHours: 24, pi: {}, hostPi: {}, packages: [] }, { v: 1, host: "mini2", at: NOW - 60_000, everyHours: 24, pi: {}, hostPi: {}, packages: [] }];
	const record = { v: 1, host: "mini1", at: NOW, dir: true, backups: [{ id: "2026-12-01T080000Z", at: NOW - 86_400_000, scope: "full", release: "5.6.1", from: "mini1", entries: 4, bytes: 2048, withSessions: false, newer: false }], more: 0, unsafe: 0, last: null };
	const valkey = (backups) => ({
		smembers: async (key) => (key === "updates:hosts" ? looks.map((l) => l.host) : []),
		mget: async (...keys) => keys.map((k) => (k.startsWith("updates:h:") ? JSON.stringify(looks.find((l) => `updates:h:${l.host}` === k)) : k.startsWith("host:backups:") ? backups(k) : null)),
		get: async () => null,
		hgetall: async () => ({}),
	});
	const read = await readUpdates({ redis: valkey((k) => (k === "host:backups:mini1" ? JSON.stringify(record) : k === "host:backups:mini2" ? JSON.stringify({ ...record, host: "elsewhere" }) : null)), staged: { packages: [] }, now: NOW });
	assert.deepEqual(Object.keys(read.backups), ["mini1"], "a record naming another host is no record of this one");
	assert.equal(read.backups.mini1.backups[0].id, "2026-12-01T080000Z");
	const down = await readUpdates({ redis: valkey(() => { throw new Error("no answer"); }), staged: { packages: [] }, now: NOW });
	assert.equal(down.backups, null, "not answered is not known, never none");
	assert.equal(down.state, "looking");
	// Issue #1792: the page. A viewer and a read-only console read when each machine was copied, and get no way to a form.
	// `DRAWN` is the moment the page is drawn at.
	const facts = { redis: { backups: { mini1: { dir: true, backups: [{ id: "2026-12-01T080000Z", at: DRAWN - 86_400_000, scope: "full", release: "5.6.1", from: "mini1", entries: 4, bytes: 2048, withSessions: false, newer: false }], last: null } } } };
	const fleet = { snapshot: async () => ({ parked: [], doctorSelf: "mini1", active: [{ jobId: "a", host: "mini1" }, { jobId: "b", host: "build3" }], hostBudgets: [{ name: "mini1", hostRequests: 1 }] }), parkedCount: async () => 0 };
	const part = (html, id) => { const at = html.indexOf(`id="${id}"`); return at === -1 ? "" : html.slice(at, html.indexOf("</section>", at)); };
	const page = await backupPage({ fleet, facts });
	assert.match(part(page, "p-wbkc-can"), /aria-label="mini1: a copy on /);
	assert.match(part(page, "p-wbkc-can"), /href="\/settings\/backup\?now=mini1#p-wbkc-now"/);
	assert.match(part(page, "p-wbkc-list"), /href="\/settings\/backup\?back=mini1&amp;copy=2026-12-01T080000Z#p-wbkc-put">Restore<span class="sr"> 2026-12-01T080000Z on mini1<\/span>/);
	assert.doesNotMatch(page, /data-action="host-(?:backup|restore)"/, "nothing is sent from the page itself");
	const now = part(await backupPage({ fleet, facts, search: "?now=mini1" }), "p-wbkc-now");
	assert.match(now, /<form class="act" data-action="host-backup"[^>]*><input type="hidden" name="host" value="mini1">/);
	assert.match(now, /The 1 job there/, "of that machine alone");
	assert.match(now, /name="jobs" value="drain" checked/);
	assert.match(now, /<input type="checkbox" name="sessions">/);
	const put = part(await backupPage({ fleet, facts, search: "?back=mini1&copy=2026-12-01T080000Z" }), "p-wbkc-put");
	assert.match(put, /<form class="act" data-action="host-restore"/);
	assert.match(put, /name="backup" value="2026-12-01T080000Z"/, "a copy by its id alone");
	assert.match(put, /There is no Undo\./);
	assert.match(part(await backupPage({ fleet, facts, search: "?back=mini1&copy=2026-12-02T080000Z" }), "p-wbkc-put"), /That copy is not on mini1 any more\./);
	assert.match(part(await backupPage({ fleet, facts: { redis: { backups: { mini1: { ...facts.redis.backups.mini1, more: 21 } } } } }), "p-wbkc-xall"), /mini1, the newest 1 of 22</, "the table says the worker listed only some");
	for (const over of [{ role: "viewer" }, { readOnly: true }]) {
		for (const search of ["", "?now=mini1", "?back=mini1&copy=2026-12-01T080000Z"]) {
			const read = await backupPage({ ...over, fleet, facts, search });
			assert.doesNotMatch(read, /data-action="host-/, JSON.stringify({ over, search }));
			assert.match(part(read, "p-wbkc-list"), /mini1 with the queue/);
		}
	}
	assert.match(part(await backupPage({ readOnly: true, fleet, facts, search: "?now=mini1" }), "p-wbkc-now"), /This console is read-only, so it asks no machine for this\.[^]*<details class="fallback">/, "the command stays folded for a person on the host");
	// The security review of PR 11: a machine whose folder is not its account's own is copied nowhere, and says why.
	const unsafe = await backupPage({ fleet, facts: { redis: { backups: { mini1: { dir: true, dirUnsafe: true, backups: [], last: null } } } }, search: "?now=mini1" });
	assert.match(part(unsafe, "p-wbkc-can"), /another account can change its folder/);
	assert.doesNotMatch(unsafe, /data-action="host-backup"/);
	// What is not known is never "no copy".
	const unread = await backupPage({ fleet, facts: { redis: { down: true } } });
	assert.match(part(unread, "p-wbkc-can"), /could not be read/);
	assert.doesNotMatch(unread, /No copy yet|keeps none|no copy in these days/);
	assert.match(part(await backupPage({ fleet, facts: { redis: { backups: {} } } }), "p-wbkc-can"), /its worker says nothing of its copies/);
	// One that did not end well is said until a whole one was made since.
	const last = { op: "backup", backup: "2026-12-01T080000Z", state: "refused", reason: "jobs-running", at: DRAWN - 3_600_000, endedAt: DRAWN - 3_600_000, stoppedSec: null, entries: null };
	const failed = (at) => backupPage({ fleet, facts: { redis: { backups: { mini1: { ...facts.redis.backups.mini1, backups: [{ ...facts.redis.backups.mini1.backups[0], at }], last } } } } });
	assert.match(part(await failed(DRAWN - 86_400_000), "p-wbkc-can"), /refused [^]*its jobs still ran[^]*Try again/);
	assert.doesNotMatch(part(await failed(DRAWN - 60_000), "p-wbkc-can"), /refused/);
});

test("a run's ending in words: a changed manifest, a target folder that was there, and a run past its deadline (#1322, the security review)", async () => {
	const { lastRunText } = await import("../src/console/backup-words.mjs");
	const last = (over) => ({ op: "restore", backup: "2026-12-01T080000Z", state: "refused", reason: null, at: NOW - 120_000, endedAt: NOW - 60_000, stoppedSec: null, entries: null, ...over });
	assert.equal(lastRunText(last({ reason: "manifest-changed" }), NOW), "The last restore, of 2026-12-01T080000Z, was refused 1m ago: the backup's manifest changed after the preview, so nothing was put back: preview it again. Nothing changed.");
	assert.equal(lastRunText(last({ op: "backup", reason: "folder-exists" }), NOW), "The last backup, 2026-12-01T080000Z, was refused 1m ago: its folder was there already, so nothing was written into it. Nothing changed.");
	assert.match(lastRunText(last({ state: "unknown", reason: "interrupted", endedAt: null }), NOW), /or it ran past its deadline, before it said how it ended/);
	// One the command itself stopped (a signal, its deadline) started everything again, and says so.
	assert.equal(lastRunText(last({ op: "backup", state: "failed", reason: "interrupted" }), NOW), "The last backup, 2026-12-01T080000Z, failed 1m ago: it was stopped (a signal or its deadline) and started everything it had stopped again.");
	assert.match(lastRunText(last({ reason: "entry-changed" }), NOW), /a file of the backup changed after it was checked, so nothing more was put back/);
});
