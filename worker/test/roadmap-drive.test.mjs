import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { DRIVE_BAR, compareStart, driveCandidate as candidateOf, driveTriggersOf, jobIssueRefOf, jobItemRefOf, makeDriveStore, makeWorkReader, servedMembersOf, shadowBar } from "../src/roadmap-drive.mjs";
import { makeCollectRoadmap } from "../src/roadmap-collect.mjs";
import { emptyRoadmap, roadmapId } from "../src/roadmap-plan.mjs";
import { parseTriggers } from "../src/triggers.mjs";

// Every item of Now counts here as someone's say-so put it there; what drive makes of one that is not is roadmap-edit.test.mjs's.
const driveCandidate = (asked) => candidateOf({ persons: new Set(asked.roadmap.lanes.now), ...asked });

// Issue #1254, drive's shadow: what drive would start, compared with what people start; nothing starts here.

const R = (n) => `github:acme/web#${n}`;
const parse = (entry) => parseTriggers(JSON.stringify({ triggers: [entry] }), "t.json");

test("only a label trigger opts in to a project's drive, never beside a command or a fan-out, and it may permit merging", () => {
	const label = { on: { type: "label", any: ["go"] }, run: { kind: "github", flow: "fix", roadmapDrive: { project: "web" } } };
	assert.deepEqual(parse(label)[0].run.roadmapDrive, { project: "web" });
	assert.deepEqual(driveTriggersOf(parse(label), "web").map((d) => d.index), [0]);
	assert.deepEqual(driveTriggersOf(parse(label), "api"), []);
	for (const [entry, why] of [
		[{ on: { type: "comment", contains: "/go" }, run: { kind: "github", flow: "fix", roadmapDrive: { project: "web" } } }, /only available on a label trigger/],
		[{ on: { type: "issue", action: ["closed"] }, run: { kind: "github", flow: "fix", roadmapDrive: { project: "web" } } }, /only available on a label trigger/],
		[{ on: { type: "cron", id: "x", schedule: "0 1 * * *" }, run: { kind: "local", folder: "/srv/x", flow: "fix", roadmapDrive: { project: "web" } } }, /only available on a label trigger/],
		[{ ...label, run: { ...label.run, roadmapDrive: { project: "web", more: 1 } } }, /must be \{ "project": "<id>" \}/],
		[{ ...label, run: { ...label.run, roadmapDrive: { project: "Web!" } } }, /must be a project id/],
		[{ ...label, run: { ...label.run, flow: undefined, command: "fix" } }, /beside run.command/],
		[{ ...label, run: { ...label.run, replicas: 3 } }, /beside run.replicas/],
	]) assert.throws(() => parse(entry), why);
	// Merging is the merge exceptions' alone (the owner, 8 Dec): a drive trigger may permit it, as any label trigger may.
	assert.equal(parseTriggers(JSON.stringify({ version: 17, triggers: [{ ...label, run: { ...label.run, mayMerge: true } }] }), "t.json")[0].run.mayMerge, true);
});

test("what drive would start: the first issue in Now that nothing works on, in a repository a drive trigger serves, while Now has room", () => {
	const roadmap = { ...emptyRoadmap("web"), lanes: { now: [R(1), R(2), R(3), R(4)], next: [], later: [], notPlanned: [] } };
	const item = (n, extra = {}) => ({ ref: R(n), member: "github:acme/web", kind: "issue", closes: [], ...extra });
	const facts = { items: [item(1), item(2), item(3), item(4), { ref: "github:acme/web#9", member: "github:acme/web", kind: "pr", closes: [R(2)] }] };
	const served = new Set(["github:acme/web"]);
	assert.deepEqual(driveCandidate({ roadmap, facts, busy: new Set([R(1)]), nowLimit: 3, servedMembers: served }), { would: R(3), reason: "next-in-now" }, "#1 runs, #2 has a pull request");
	assert.deepEqual(driveCandidate({ roadmap, facts, busy: new Set([R(1)]), nowLimit: 2, servedMembers: served }), { would: null, reason: "now-full" });
	assert.deepEqual(driveCandidate({ roadmap, facts, servedMembers: new Set() }), { would: null, reason: "no-trigger" });
	assert.deepEqual(driveCandidate({ roadmap: emptyRoadmap("web"), facts, servedMembers: served }), { would: null, reason: "now-empty" });
	assert.deepEqual(driveCandidate({ roadmap, facts: { items: [] }, servedMembers: served }), { would: null, reason: "nothing-to-start" }, "an item the read did not see is never started");
	assert.deepEqual(driveCandidate({ roadmap, facts: { items: facts.items.map((i) => ({ ...i, member: "github:acme/other" })) }, servedMembers: served }).reason, "nothing-to-start", "a repository no drive trigger serves");
	// An Azure trigger names its repository bare, a member's last segment; a work item belongs to its Azure project,
	// whichever repository read it, so a trigger on the project's second repository still serves it.
	const drives = [{ index: 0, trigger: { on: { type: "label" }, run: { kind: "azure", repository: "web", roadmapDrive: { project: "web" } } } }];
	const azureServed = servedMembersOf(drives, ["azure:Fabrikam/api", "azure:Fabrikam/web", "github:acme/web"]);
	assert.deepEqual([...azureServed], ["azure:Fabrikam/web"]);
	const azure = { ...emptyRoadmap("web"), lanes: { now: ["azure:Fabrikam#77"], next: [], later: [], notPlanned: [] } };
	assert.deepEqual(driveCandidate({ roadmap: azure, facts: { items: [{ ref: "azure:Fabrikam#77", member: "azure:Fabrikam/api", kind: "issue", closes: [] }] }, servedMembers: azureServed }), { would: "azure:Fabrikam#77", reason: "next-in-now" });
	assert.equal(driveCandidate({ roadmap: azure, facts: { items: [{ ref: "azure:Fabrikam#77", member: "azure:Fabrikam/api", kind: "issue", closes: [] }] }, servedMembers: new Set(["azure:Other/web"]) }).reason, "nothing-to-start");
});

test("a job's issue as the roadmap spells it; a person's start compared with the journal just before it; the shadow bar", () => {
	assert.equal(jobIssueRefOf({ kind: "github", repo: "acme/web", target: { type: "issue", number: 12 } }), R(12));
	assert.equal(jobIssueRefOf({ kind: "github", repo: "acme/web", target: { type: "pr", number: 12 } }), null);
	assert.equal(jobIssueRefOf({ kind: "azure", repo: "Fabrikam/web", azure: { project: "Fabrikam" }, target: { type: "issue", number: 77 } }), "azure:Fabrikam#77");
	const journal = [{ at: "2026-12-07T12:00:00.000Z", would: R(3) }, { at: "2026-12-07T10:00:00.000Z", would: R(2) }];
	assert.deepEqual(compareStart(journal, R(2), Date.parse("2026-12-07T11:00:00Z")), { started: R(2), would: R(2), same: true }, "the journal before the start, not after");
	assert.deepEqual(compareStart(journal, R(5), Date.parse("2026-12-07T13:00:00Z")), { started: R(5), would: R(3), same: false });
	assert.deepEqual(compareStart([], R(5), 0), { started: R(5), would: null, same: false });
	const rows = (same, other) => [...Array.from({ length: same }, () => ({ same: true })), ...Array.from({ length: other }, () => ({ same: false }))];
	assert.deepEqual(shadowBar(rows(9, 1)), { compared: 10, same: 9, met: true });
	assert.deepEqual(shadowBar(rows(8, 2)), { compared: 10, same: 8, met: false });
	assert.deepEqual(shadowBar(rows(9, 0)), { compared: 9, same: 9, met: false }, "ten starts at least");
	assert.equal(DRIVE_BAR.same, 9);
});

test("a kept update in drive mode journals what drive would start; keep mode journals nothing; a queue that cannot be read is said", async () => {
	const dir = tempDir("roadmap-drive-");
	const outbox = (plan) => { const d = join(dir, `o${Math.random().toString(36).slice(2)}`); mkdirSync(d); writeFileSync(join(d, "roadmap.json"), JSON.stringify(plan)); return d; };
	const items = [1, 2].map((n) => ({ ref: R(n), member: "github:acme/web", kind: "issue", number: n, blockedBy: [], blocks: [], parent: null, children: [], closes: [] }));
	const lists = new Map();
	const redis = { lpush: async (k, v) => { lists.set(k, [v, ...(lists.get(k) ?? [])]); }, ltrim: async (k, a, b) => { lists.set(k, (lists.get(k) ?? []).slice(a, b + 1)); }, lrange: async (k, a, b) => (lists.get(k) ?? []).slice(a, b + 1) };
	const driveStore = makeDriveStore({ redis });
	const run = async (mode, busyRefs) => {
		const s = { current: null, proposal: null, last: null, pins: {} };
		const store = { current: async () => s.current, proposal: async () => s.proposal, last: async () => s.last, pins: async () => s.pins, write: async (p, { roadmap }) => { s.current = { id: roadmapId(roadmap), roadmap }; return { outcome: "applied", id: s.current.id }; }, setProposal: async () => ({ outcome: "applied" }), clearProposal: async () => ({ outcome: "unchanged" }), setLast: async () => {}, setItems: async () => {} };
		const projects = () => [{ id: "web", members: ["github:acme/web"], roadmap: { mode, nowLimit: 2, movesPerUpdate: 3, alone: ["reorder", "next-later", "add-later"] } }];
		const collect = makeCollectRoadmap({ store, projects, readItems: async () => ({ items, repos: [{ member: "github:acme/web", state: "read" }], cut: false }), checkRoadmapFlag: () => "web", driveStore, driveTriggers: () => [{ index: 0, trigger: { on: { type: "label" }, run: { kind: "github", roadmapDrive: { project: "web" } } } }], busyRefs, now: () => Date.parse("2026-12-07T12:00:00Z") });
		// Into Now is a request in keep and drive mode alike, so a stored roadmap that already has #1 and #2 in Now is used.
		s.current = { id: roadmapId({ ...emptyRoadmap("web"), lanes: { now: [R(1), R(2)], next: [], later: [], notPlanned: [] } }), roadmap: { ...emptyRoadmap("web"), lanes: { now: [R(1), R(2)], next: [], later: [], notPlanned: [] } } };
		return collect({ job: { id: "j1" }, prepared: { outboxDir: outbox({ version: 1, basis: s.current.id, lanes: { now: [R(2), R(1)] } }) }, project: "web" });
	};
	assert.equal((await run("keep", async () => new Set())).outcome, "applied");
	assert.deepEqual(await driveStore.journalRows("web"), [], "keep mode has no drive");
	await run("drive", async () => new Set([R(2)]));
	assert.deepEqual((await driveStore.journalRows("web")).map((r) => [r.would, r.reason]), [[R(1), "next-in-now"]], "#2, now first, is being worked; #1 is next");
	await run("drive", async () => { throw new Error("down"); });
	assert.deepEqual((await driveStore.journalRows("web"))[0].reason, "queue-unread");
});

test("issue #1310: an item the starter finds blocked, reading its blockers alone, waits, and drive tries the next of Now", async () => {
	const dir = tempDir("roadmap-drive-");
	const outbox = (plan) => { const d = join(dir, `o${Math.random().toString(36).slice(2)}`); mkdirSync(d); writeFileSync(join(d, "roadmap.json"), JSON.stringify(plan)); return d; };
	// #1 is blocked by acme/lib#5, a repository the project does not hold; #2 by nothing.
	const items = [1, 2].map((n) => ({ ref: R(n), member: "github:acme/web", kind: "issue", number: n, blockedBy: n === 1 ? ["github:acme/lib#5"] : [], blocks: [], parent: null, children: [], closes: [] }));
	const lists = new Map();
	const redis = { lpush: async (k, v) => { lists.set(k, [v, ...(lists.get(k) ?? [])]); }, ltrim: async (k, a, b) => { lists.set(k, (lists.get(k) ?? []).slice(a, b + 1)); }, lrange: async (k, a, b) => (lists.get(k) ?? []).slice(a, b + 1) };
	const driveStore = makeDriveStore({ redis });
	const asked = [];
	const run = async (open) => {
		const empty = { ...emptyRoadmap("web"), lanes: { now: [R(1), R(2)], next: [], later: [], notPlanned: [] } };
		const s = { current: { id: roadmapId(empty), roadmap: empty }, proposal: null, last: null, pins: {} };
		const store = { current: async () => s.current, proposal: async () => s.proposal, last: async () => s.last, pins: async () => s.pins, write: async (p, { roadmap }) => { s.current = { id: roadmapId(roadmap), roadmap }; return { outcome: "applied", id: s.current.id }; }, setProposal: async () => ({ outcome: "applied" }), clearProposal: async () => ({ outcome: "unchanged" }), setLast: async () => {}, setItems: async () => {} };
		const projects = () => [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "drive", nowLimit: 2, movesPerUpdate: 3, alone: ["reorder", "next-later", "add-later"] } }];
		// The starter as it answers: acme/lib#5 read alone, open or closed.
		const driveStarter = { release: async () => {}, start: async ({ would }) => { asked.push(would); return would === R(1) && open ? { outcome: "blocked", ref: would, on: ["github:acme/lib#5"] } : { outcome: "started", ref: would, jobId: `gh-${would}` }; } };
		const collect = makeCollectRoadmap({ store, projects, readItems: async () => ({ items, repos: [{ member: "github:acme/web", state: "read" }], cut: false }), checkRoadmapFlag: () => "web", driveStore, driveTriggers: () => [{ index: 0, trigger: { on: { type: "label" }, run: { kind: "github", roadmapDrive: { project: "web" } } } }], busyRefs: async () => new Set(), driveStarter, now: () => Date.parse("2026-12-07T12:00:00Z") });
		return collect({ job: { id: "j1" }, prepared: { outboxDir: outbox({ version: 1, basis: s.current.id, lanes: { now: [R(1), R(2)] } }) }, project: "web" });
	};
	await run(true);
	assert.deepEqual(asked, [R(1), R(2)]);
	assert.deepEqual((await driveStore.journalRows("web")).map((r) => [r.would, r.reason, r.start]), [[R(2), "next-in-now", "started"]]);
	asked.length = 0;
	await run(false);
	assert.deepEqual(asked, [R(1)], "closed there, #1 starts first");
});

test("issue #1321: an item whose machine is gone, or whose machine's queue is paused, is passed over as a blocked one is, and the row names it", async () => {
	const lists = new Map();
	const redis = { lpush: async (k, v) => { lists.set(k, [v, ...(lists.get(k) ?? [])]); }, ltrim: async () => {}, lrange: async (k, a, b) => (lists.get(k) ?? []).slice(a, b + 1) };
	const driveStore = makeDriveStore({ redis });
	const items = [1, 2, 3].map((n) => ({ ref: R(n), member: "github:acme/web", kind: "issue", number: n, blockedBy: [], blocks: [], parent: null, children: [], closes: [] }));
	const run = async (says) => {
		const dir = tempDir("roadmap-drive-");
		const roadmap = { ...emptyRoadmap("web"), lanes: { now: [R(1), R(2), R(3)], next: [], later: [], notPlanned: [] } };
		const current = { id: roadmapId(roadmap), roadmap };
		writeFileSync(join(dir, "roadmap.json"), JSON.stringify({ version: 1, basis: current.id, lanes: { now: [R(1), R(2), R(3)] } }));
		const store = { current: async () => current, proposal: async () => null, last: async () => null, pins: async () => ({}), write: async () => ({ outcome: "applied", id: current.id }), setProposal: async () => ({ outcome: "applied" }), clearProposal: async () => ({ outcome: "unchanged" }), setLast: async () => {}, setItems: async () => {}, items: async () => null };
		const asked = [];
		const driveStarter = { release: async () => {}, start: async ({ would }) => { asked.push(would); return { ref: would, ...says[would] }; } };
		const collect = makeCollectRoadmap({ store, projects: () => [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "drive", nowLimit: 3, movesPerUpdate: 3, alone: [] } }], readItems: async () => ({ items, repos: [{ member: "github:acme/web", state: "read" }], cut: false }), checkRoadmapFlag: () => "web", driveStore, driveTriggers: () => [{ index: 0, trigger: { on: { type: "label" }, run: { kind: "github", roadmapDrive: { project: "web" } } } }], driveStarter, now: () => Date.parse("2026-12-23T12:00:00Z") });
		await collect({ job: { id: "j1" }, prepared: { outboxDir: dir }, project: "web" });
		return { asked, row: (await driveStore.journalRows("web"))[0] };
	};
	const both = await run({ [R(1)]: { outcome: "machine-away" }, [R(2)]: { outcome: "machine-paused" }, [R(3)]: { outcome: "started", jobId: "gh-3" } });
	assert.deepEqual(both.asked, [R(1), R(2), R(3)]);
	assert.deepEqual([both.row.would, both.row.reason, both.row.start, both.row.passed], [R(3), "next-in-now", "started", [{ ref: R(1), start: "machine-away" }, { ref: R(2), start: "machine-paused" }]]);
	const none = await run({ [R(1)]: { outcome: "machine-away" }, [R(2)]: { outcome: "machine-away" }, [R(3)]: { outcome: "blocked", on: [R(9)] } });
	assert.deepEqual([none.row.would, none.row.reason, none.row.waits], [null, "waits-for-machine", { ref: R(1), on: [] }]);
	// The kill switch holds all of Now, so nothing after it is asked.
	assert.deepEqual((await run({ [R(1)]: { outcome: "paused" } })).asked, [R(1)]);
});

test("what is not a person's start is never compared: a replica, a continuation, a console answer, a parked reply, a duplicate notice", async () => {
	const { driveSkipsJob } = await import("../src/roadmap-drive.mjs");
	const base = { kind: "github", repo: "acme/web", target: { type: "issue", number: 12 }, trigger: { matched: { index: 0 } } };
	assert.equal(driveSkipsJob(base), false);
	assert.equal(driveSkipsJob({ ...base, replica: 1 }), false, "the first replica is the start");
	for (const extra of [{ replica: 2 }, { questionContinuation: { id: "q" } }, { approvalRequestId: "a" }, { console: { by: "ops" } }, { parkedReply: true }, { duplicateOf: "gh-1" }]) assert.equal(driveSkipsJob({ ...base, ...extra }), true, JSON.stringify(extra));
	// A local command's label entry refuses the field too, never loads it silently.
	assert.throws(() => parseTriggers(JSON.stringify({ triggers: [{ on: { type: "label", forge: "github", id: "l1", any: ["go"] }, run: { kind: "local", folder: "/srv/x", worker: "build3", command: "tidy", roadmapDrive: { project: "web" } } }] }), "t.json"), /roadmapDrive/);
});

test("a job names its pull or merge request as the roadmap spells it, and its issue as before (#1363)", () => {
	const pull = (data) => jobItemRefOf({ ...data, target: { type: "pull_request", number: 7 } });
	assert.deepEqual([pull({ kind: "github", repo: "acme/web" }), pull({ kind: "forgejo", repo: "acme/web" }), pull({ kind: "gitlab", repo: "acme/sub/web" }), pull({ kind: "azure", repo: "Fabrikam/web", azure: { project: "Fabrikam", repository: "web" } })], ["github:acme/web#7", "forgejo:acme/web#7", "gitlab:acme/sub/web!7", "azure:Fabrikam/web!7"]);
	assert.deepEqual([pull({ kind: "local", repo: "x" }), pull({ kind: "azure", repo: "Fabrikam/web" }), jobItemRefOf(null), jobItemRefOf({ kind: "github", repo: "acme/web", target: { type: "pull_request", number: 0 } })], [null, null, null, null]);
	const issue = { kind: "github", repo: "acme/web", target: { type: "issue", number: 12 } };
	assert.equal(jobItemRefOf(issue), jobIssueRefOf(issue));
	assert.equal(jobIssueRefOf({ ...issue, target: { type: "pull_request", number: 12 } }), null, "drive's own reads count issues, as before");
});

test("the work as it is now: queued, running and delayed jobs of each queue and the open questions; whole or not at all (#1363)", async () => {
	const job = (n, type = "issue") => ({ data: { kind: "github", repo: "acme/web", target: { type, number: n } } });
	const asked = [];
	const queue = (now, delayed = []) => ({ getJobs: async (states, from, to) => { asked.push([states.join(), to - from + 1]); return states.includes("delayed") ? delayed : now; } });
	const question = (n) => ({ kind: "github", repo: "acme/web", target: { type: "issue", number: n } });
	const questions = ({ ids = ["a", "b"], total = ids.length, records = new Map([["a", question(4)], ["b", null]]), open = {}, many = {} } = {}) => () => ({ openIds: async () => ({ ok: true, ids, total, ...open }), readMany: async () => ({ ok: true, records, ...many }) });
	const read = (over = {}) => makeWorkReader({ queues: async () => [queue([job(1), job(9, "pull_request")], [job(2)]), queue([job(3), undefined])], questions: questions(), ...over })();
	assert.deepEqual([...await read()].sort(), [R(1), R(2), R(3), R(4)]);
	assert.deepEqual(asked.slice(0, 2), [["active,waiting,prioritized,paused", 1000], ["delayed", 1000]]);
	const all = { refOf: jobItemRefOf };
	assert.deepEqual([...await read(all)].sort(), [R(1), R(2), R(3), R(4), R(9)]);
	// Neither answers for a store that did not.
	for (const bad of [{ open: { error: "timeout" } }, { many: { error: "timeout" } }, { many: { refused: "state-invalid" } }]) for (const over of [{}, all]) await assert.rejects(read({ ...over, questions: questions(bad) }), /could not be read/, JSON.stringify(bad));
	await assert.rejects(read({ queues: () => [{ getJobs: async () => { throw new Error("no answer"); } }] }), /no answer/);
	// A read at its bound, more open questions than it held, and one a newer release wrote: nobody is told that an item is free.
	const long = Array.from({ length: 1000 }, (_, i) => job(i + 1));
	for (const over of [{ queues: () => [queue(long)] }, { queues: () => [queue([], long)] }, { questions: questions({ total: 3 }) }, { questions: questions({ records: new Map([["a", { newer: true, id: "a" }]]) }) }, { questions: questions({ open: { ids: undefined, refused: "limit-invalid" } }) }]) {
		for (const who of [{}, all]) await assert.rejects(read({ ...who, ...over }), /not be read whole/);
	}
	assert.deepEqual([...await read({ ...all, queues: () => [queue([])], questions: questions({ ids: [], records: new Map() }) })], []);
});

test("an item whose job waits for its machine to come back is being worked, though no list of its queue holds the job (#1363, #1422)", async () => {
	const lost = { ...{ id: "gh-7", timestamp: 5 }, data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 7 } } };
	const row = (over = {}) => JSON.stringify({ v: 1, host: "mini", queue: "pi-jobs", id: "gh-7", born: 5, attemptsMade: 0, at: 1, began: 1, cause: "disk-full", container: "c", venue: "docker", ...over });
	const queue = (raw) => ({ name: "pi-jobs", getJobs: async () => [], getJob: async (id) => (id === lost.id ? lost : null), client: Promise.resolve({ smembers: async () => ["mini"], hgetall: async () => ({ f: raw }) }) });
	const read = (raw) => makeWorkReader({ queues: () => [queue(raw)], questions: () => ({ openIds: async () => ({ ids: [], total: 0 }) }) })();
	assert.deepEqual([...await read(row())], [R(7)]);
	assert.deepEqual([...await read(row({ cancelled: true }))], [], "one a person cancelled keeps nothing back");
});
