import assert from "node:assert/strict";
import { test } from "node:test";
import { enqueueLateForgeJob } from "../src/queue.mjs";
import { runJob } from "../src/processor.mjs";
import { DRIVE_STOP_KEY, driveRealKey, makeDriveSwitch } from "../src/roadmap-drive.mjs";
import { loginsRowDigest } from "../src/merge-policy.mjs";
import { DRIVE_RUN_FIELDS, driveClaimsKey, driveJobFields, driveRunFields, driveScopeOf, makeDriveStarter } from "../src/roadmap-drive-start.mjs";
import { emptyRoadmap } from "../src/roadmap-plan.mjs";
import { parseTriggers } from "../src/triggers.mjs";

// Issue #1254, drive's real starts (`CONST-TRIGGER-AUTHOR-GATE` "Roadmap drive exception", PROPOSED for the owner's read).

const A = (n) => `github:acme/web#${n}`;
const TRIGGER = parseTriggers(JSON.stringify({ triggers: [{ on: { type: "label", any: ["go"] }, run: { kind: "github", flow: "fix", provider: "openai", model: "gpt-x", maxTurns: 12, progress: true, awaitInput: false, roadmapDrive: { project: "web" } } }] }), "/t.json")[0];
const DRIVES = [{ index: 0, trigger: TRIGGER }];
const roadmapOf = (now) => ({ ...emptyRoadmap("web"), lanes: { now, next: [], later: [], notPlanned: [] } });
const FACTS = { items: [{ ref: A(2), kind: "issue", member: "github:acme/web", closes: [] }, { ref: A(3), kind: "pr", member: "github:acme/web", closes: [] }], repos: [] };
const PROJECTS = [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "drive", nowLimit: 2, movesPerUpdate: 3 } }];
const AT = Date.parse("2026-12-07T12:00:00Z");

function fakeRedis(init = {}) {
	const kv = new Map(Object.entries(init));
	const hashes = new Map();
	const h = (k) => (hashes.has(k) ? hashes.get(k) : hashes.set(k, new Map()).get(k));
	return {
		kv,
		hashes,
		async get(k) { return kv.has(k) ? kv.get(k) : null; },
		async set(k, v) { kv.set(k, v); return "OK"; },
		async del(k) { return kv.delete(k) ? 1 : 0; },
		async incr(k) { kv.set(k, String(Number(kv.get(k) ?? 0) + 1)); return Number(kv.get(k)); },
		async hgetall(k) { return Object.fromEntries(h(k)); },
		async hsetnx(k, f, v) { if (h(k).has(f)) return 0; h(k).set(f, v); return 1; },
		async hset(k, f, v) { h(k).set(f, v); return 1; },
		async hdel(k, ...fs) { let n = 0; for (const f of fs) if (h(k).delete(f)) n += 1; return n; },
	};
}

function starter({ redis = fakeRedis({ [driveRealKey("web")]: JSON.stringify({ on: true, by: "ops", at: "x" }) }), current = { id: "0123456789abcdef", roadmap: roadmapOf([A(2)]), placed: { [A(2)]: "person" } }, pins = {}, item = { state: "open", title: "T", body: "B", labels: ["go"] }, paused = false, auditFails = false, enqueueFails = false, drives = DRIVES, busy = new Set(), readItem = null, readTimeoutMs = 15_000, projects = PROJECTS, planNeeds = undefined, readLinks = undefined } = {}) {
	const order = [];
	const queued = [];
	const notes = [];
	const s = makeDriveStarter({
		redis,
		store: { current: async () => current, pins: async () => pins },
		projects: () => projects,
		driveTriggers: () => drives,
		readItem: readItem ?? (async (scope, number) => (order.push(["read", scope.repo, number]), item)),
		busyRefs: async () => busy,
		readTimeoutMs,
		projectIdOf: async () => 42,
		enqueue: async (kind, fields) => {
			order.push(["enqueue", kind, fields.trigger.deliveryId]);
			if (enqueueFails === true || (typeof enqueueFails === "function" && enqueueFails())) throw Object.assign(new Error("x"), { code: "down" });
			queued.push(fields);
			return { jobId: `gh-${fields.trigger.deliveryId}` };
		},
		queuePaused: async () => paused,
		audit: { append: (row) => { order.push(["audit", row.outcome]); if (auditFails && row.outcome === "drive-start") throw new Error("disk"); } },
		note: async (scope, n, text) => notes.push([scope.repo, n, text]),
		now: () => AT,
		...(planNeeds && { planNeeds }),
		...(readLinks && { readLinks: async (member, ref) => (order.push(["links", member, ref]), readLinks(member, ref)) }),
	});
	return { s, redis, order, queued, notes };
}

test("the label job drive queues is the drive trigger's: its run fields as the receiver carries them, drive's provenance, and the forge's own scope", async () => {
	assert.deepEqual(driveRunFields(TRIGGER.run), { flow: "fix", provider: "openai", model: "gpt-x", maxTurns: 12, progress: true }, "an unarmed switch stays absent, as the receiver's build leaves it");
	assert.ok(!DRIVE_RUN_FIELDS.includes("command") && !DRIVE_RUN_FIELDS.includes("mayMerge") && !DRIVE_RUN_FIELDS.includes("replicas"));
	const scope = await driveScopeOf({ member: "github:acme/web", ref: A(2) });
	const fields = driveJobFields({ trigger: TRIGGER, index: 0, scope, number: 2, item: { title: "T", body: "B", labels: ["go"] }, project: "web", roadmapId: "0123456789abcdef", deliveryId: "roadmap-drive-web-2-1" });
	assert.deepEqual(fields.target, { type: "issue", number: 2, title: "T", body: "B" });
	assert.deepEqual(fields.trigger, { event: "issues", action: "roadmap-drive", deliveryId: "roadmap-drive-web-2-1", sender: {}, matched: { index: 0, type: "label" } });
	assert.deepEqual([fields.startedBy, fields.roadmapDrive], ["roadmap-drive", { project: "web", roadmap: "0123456789abcdef" }]);
	// The queue's own field list takes it, and stamps the version an older worker defers on.
	assert.match(fields.loginsRow, /^[a-f0-9]{64}$/);
	assert.deepEqual(fields.loginsRow, loginsRowDigest(TRIGGER), "which row it was (issue #1605)");
	const added = [];
	const { jobId } = await enqueueLateForgeJob({ add: async (name, data, opts) => added.push({ name, data, opts }) }, "github", fields);
	assert.equal(jobId, "gh-roadmap-drive-web-2-1");
	assert.equal(added[0].data.loginsRow, fields.loginsRow);
	assert.deepEqual([added[0].data.startedBy, added[0].data.roadmapDrive, added[0].data.dataVersion], ["roadmap-drive", { project: "web", roadmap: "0123456789abcdef" }, 18]);
	for (const bad of [{ startedBy: "someone" }, { roadmapDrive: { project: "web", roadmap: "0123456789abcdef", extra: 1 } }, { roadmapDrive: undefined }, { replicas: 2 }]) {
		await assert.rejects(enqueueLateForgeJob({ add: async () => {} }, "github", { ...fields, ...bad }), /roadmap-drive-invalid/, JSON.stringify(bad));
	}
	assert.deepEqual(await driveScopeOf({ member: "gitlab:acme/sub/web", ref: "gitlab:acme/sub/web#4", projectIdOf: async (p) => (p === "acme/sub/web" ? 7 : null) }), { kind: "gitlab", repo: "acme/sub/web", projectId: 7 });
	assert.deepEqual(await driveScopeOf({ member: "azure:Fabrikam/api", ref: "azure:Fabrikam#77", trigger: { run: { repository: "web" } } }), { kind: "azure", repo: "Fabrikam/web", azure: { project: "Fabrikam", repository: "web" } });
	const azure = async (ref) => (await driveScopeOf({ member: "azure:Fleet/shop", ref, trigger: { run: { repository: "shop" } } })).repo;
	assert.deepEqual([await azure("azure:fleet#42"), await azure("azure:Fleet#42"), await azure("azure:FLEET#42")], ["Fleet/shop", "Fleet/shop", "FLEET/shop"], "a reference of the board is in lower case, and the window goes by the name as it is written");
	assert.equal(await driveScopeOf({ member: "gitlab:acme/web", ref: "gitlab:acme/web#4", projectIdOf: async () => null }), null, "no project id read: no start");
});

test("a start: the audit row first, then the claim's job, then the item's note; a second start of the same entry finds its claim", async () => {
	const { s, order, queued, notes, redis } = starter();
	const got = await s.start({ project: "web", would: A(2), facts: FACTS });
	assert.deepEqual([got.outcome, got.jobId], ["started", "gh-roadmap-drive-web-2-1"]);
	assert.deepEqual(order.map((o) => o[0]), ["read", "audit", "enqueue"], "read fresh, recorded before it is queued");
	assert.equal(queued[0].trigger.deliveryId, "roadmap-drive-web-2-1");
	assert.equal(notes.length, 1);
	assert.match(notes[0][2], /roadmap drive started a run/);
	assert.equal((await s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "claimed");
	await s.release("web");
	assert.deepEqual(Object.keys(await redis.hgetall(driveClaimsKey("web"))), [A(2)], "the backstop leaves the claim of an item in Now; what frees one is the store's write (issue #1363)");
	assert.equal((await s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "claimed");
});

test("every check holds again before a start, and any that fails starts nothing", async () => {
	const off = fakeRedis();
	assert.equal((await starter({ redis: off }).s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "off");
	const stopped = fakeRedis({ [driveRealKey("web")]: JSON.stringify({ on: true }), [DRIVE_STOP_KEY]: JSON.stringify({ by: "bot", role: "agent" }) });
	assert.equal((await starter({ redis: stopped }).s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "stopped");
	assert.equal((await starter({ paused: true }).s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "paused");
	assert.equal((await starter({ drives: [] }).s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "no-trigger");
	assert.equal((await starter().s.start({ project: "web", would: A(3), facts: FACTS })).outcome, "not-open", "a pull request is never started");
	assert.equal((await starter({ item: { state: "closed", title: "", body: "", labels: [] } }).s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "not-open", "closed on the forge since the read");
	assert.equal((await starter({ current: { id: "0123456789abcdef", roadmap: roadmapOf([]), placed: {} } }).s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "not-in-now");
	const flow = { id: "0123456789abcdef", roadmap: roadmapOf([A(2)]), placed: { [A(2)]: "roadmap-job" } };
	assert.equal((await starter({ current: flow }).s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "not-a-persons", "only the flow's update put it in Now");
	assert.equal((await starter({ current: flow, pins: { [A(2)]: "now" } }).s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "started", "a pin to Now is a say-so");
	// The owner's decision, 8 Dec: what a job or a resident puts in Now counts, held by the same checks as a person's.
	for (const kind of ["job", "resident", "agent"]) assert.equal((await starter({ current: { ...flow, placed: { [A(2)]: kind } } }).s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "started", `a ${kind}'s item in Now`);
	const unrecorded = starter({ auditFails: true });
	assert.equal((await unrecorded.s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "unrecorded");
	assert.equal(unrecorded.queued.length, 0, "a start that cannot be recorded does not happen");
	assert.deepEqual(await unrecorded.redis.hgetall(driveClaimsKey("web")), {}, "and its claim goes");
	// A job that may or may not have been queued keeps its claim and its delivery id: the next try asks the queue for the
	// same job, whose id is the guard, never for a second one.
	let fail = true;
	const unqueued = starter({ enqueueFails: () => fail });
	assert.equal((await unqueued.s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "unread");
	assert.deepEqual(unqueued.order.filter((o) => o[0] === "audit").map((o) => o[1]), ["drive-start", "drive-start-failed"]);
	fail = false;
	assert.equal((await unqueued.s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "started");
	assert.deepEqual(unqueued.order.filter((o) => o[0] === "enqueue").map((o) => o[2]), ["roadmap-drive-web-2-1", "roadmap-drive-web-2-1"], "the same delivery id both times");
	assert.equal((await unqueued.s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "claimed", "once queued, claimed");
	// What is being worked is read again just before the claim, and Now's limit counts it as it is now.
	assert.equal((await starter({ busy: new Set([A(2)]) }).s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "busy", "a person started it since the update's read");
	const full = { id: "0123456789abcdef", roadmap: roadmapOf([A(2), A(5), A(6)]), placed: { [A(2)]: "person", [A(5)]: "person", [A(6)]: "person" } };
	assert.equal((await starter({ current: full, busy: new Set([A(5), A(6)]) }).s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "now-full");
	// A malformed stop is a stop; a forge read that hangs starts nothing.
	assert.equal((await starter({ redis: fakeRedis({ [driveRealKey("web")]: JSON.stringify({ on: true }), [DRIVE_STOP_KEY]: "1" }) }).s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "stopped");
	assert.equal(JSON.stringify(await makeDriveSwitch({ redis: fakeRedis({ [DRIVE_STOP_KEY]: "1" }) }).stopped()), JSON.stringify({ malformed: true }), "and the console reads it as one");
	assert.equal((await starter({ readItem: () => new Promise(() => {}), readTimeoutMs: 20 }).s.start({ project: "web", would: A(2), facts: FACTS })).outcome, "unread");
	// An Azure work item's state is unread (null): open when the update's whole read held it, never when the read was cut.
	const azureProjects = [{ id: "web", members: ["azure:Fabrikam/web"], roadmap: { mode: "drive", nowLimit: 2 } }];
	const azureDrives = parseTriggers(JSON.stringify({ triggers: [{ on: { type: "label", any: ["go"] }, run: { kind: "azure", flow: "fix", repository: "web", roadmapDrive: { project: "web" } } }] }), "/t.json").map((trigger, index) => ({ index, trigger }));
	const azureFacts = (cut) => ({ items: [{ ref: "azure:Fabrikam#7", kind: "issue", member: "azure:Fabrikam/web", closes: [] }], repos: [{ member: "azure:Fabrikam/web", state: "read" }], cut });
	const azureCurrent = { id: "0123456789abcdef", roadmap: roadmapOf(["azure:Fabrikam#7"]), placed: { "azure:Fabrikam#7": "person" } };
	const azure = (cut) => starter({ projects: azureProjects, drives: azureDrives, current: azureCurrent, item: { state: null, title: "T", body: "B", labels: [] } }).s.start({ project: "web", would: "azure:Fabrikam#7", facts: azureFacts(cut) });
	assert.equal((await azure(false)).outcome, "started");
	assert.equal((await azure(true)).outcome, "not-open");
	const advise = makeDriveStarter({ redis: fakeRedis({ [driveRealKey("web")]: JSON.stringify({ on: true }) }), store: {}, projects: () => [{ ...PROJECTS[0], roadmap: { mode: "keep" } }], driveTriggers: () => DRIVES, readItem: async () => { throw new Error("never read"); }, enqueue: async () => { throw new Error("never"); }, audit: { append() {} } });
	assert.equal((await advise.start({ project: "web", would: A(2), facts: FACTS })).outcome, "off", "out of drive mode");
});

test("the switch: on is a person's per project, stop holds every project until resumed", async () => {
	const redis = fakeRedis();
	const sw = makeDriveSwitch({ redis });
	assert.equal(await sw.state("web"), null);
	await sw.turnOn("web", "ops", "2026-12-07T12:00:00Z");
	assert.deepEqual(await sw.state("web"), { on: true, by: "ops", at: "2026-12-07T12:00:00Z" });
	await sw.stop("bot", "agent", "t");
	assert.deepEqual(await sw.stopped(), { by: "bot", role: "agent", at: "t" });
	await sw.resume();
	assert.equal(await sw.stopped(), null);
	await sw.turnOff("web");
	assert.equal(await sw.state("web"), null);
});

test("a run drive queued starts only while drive may still start it, asked at pickup before any spend; its record says drive started it", async () => {
	const job = { kind: "github", repo: "acme/web", provider: "openai", model: "gpt-x", maxTurns: 8, target: { type: "issue", number: 2 }, trigger: { deliveryId: "roadmap-drive-web-2-1", matched: { index: 0, type: "label" } }, startedBy: "roadmap-drive", roadmapDrive: { project: "web", roadmap: "0123456789abcdef" } };
	let ran = 0;
	const deps = (check) => ({
		redis: { incr: async () => 1, decr: async () => 0, incrby: async () => 1, decrby: async () => 0, eval: async () => [0, 0], expire: async () => {}, get: async () => null },
		caps: { day: 10, week: null, month: null },
		softHoldPct: null,
		scopedLedgers: [],
		mintToken: async () => "tok",
		isDefaultBranchProtected: async () => true,
		prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j" }),
		runContainer: async () => ((ran += 1), { code: 0, aborted: false }),
		collectChain: async () => ({ enqueued: 0, refused: 0 }),
		cleanup: async () => {},
		comment: async () => {},
		log: () => {},
		now: new Date(AT),
		...(check !== undefined && { checkDriveStart: check }),
	});
	assert.deepEqual([(await runJob(job, deps(async () => false))).reason, ran], ["roadmap-drive-off", 0]);
	assert.deepEqual([(await runJob(job, deps(async () => { throw new Error("x"); }))).reason, ran], ["roadmap-drive-off", 0], "a read that fails is a no");
	assert.deepEqual([(await runJob(job, deps())).reason, ran], ["roadmap-drive-off", 0], "unwired: no drive job starts");
	assert.equal((await runJob(job, deps(async () => true))).outcome, "completed");
	assert.equal(ran, 1);
	const { startedBy, ...personJob } = job;
	void startedBy;
	delete personJob.roadmapDrive;
	assert.equal((await runJob(personJob, deps(async () => false))).outcome, "completed", "a person's label job is never asked");
	const { buildRecord } = await import("../src/run-history.mjs");
	const at = { startedAt: "2026-12-07T12:00:00.000Z", endedAt: "2026-12-07T12:01:00.000Z", result: { outcome: "completed" } };
	const record = buildRecord({ job: { id: "gh-roadmap-drive-web-2-1", name: "github", data: job }, ...at });
	assert.deepEqual([record.startedBy, record.roadmapDrive], ["roadmap-drive", { project: "web", roadmap: "0123456789abcdef" }]);
	const plain = buildRecord({ job: { id: "gh-d1", name: "github", data: personJob }, ...at });
	assert.equal("startedBy" in plain || "roadmapDrive" in plain, false, "every other record is what it was");
});

test("issue #1310: the starter reads what blocks the item again before its claim, and starts nothing while one is open", async () => {
	// The forge's own "blocked by", open in the read: nothing is claimed, read or queued.
	const linked = { ...FACTS, items: [{ ...FACTS.items[0], blockedBy: [A(9)] }, { ref: A(9), kind: "issue", member: "github:acme/web", closes: [] }, FACTS.items[1]] };
	const one = starter();
	assert.deepEqual([(await one.s.start({ project: "web", would: A(2), facts: linked })).outcome, one.queued.length, one.redis.hashes.size], ["blocked", 0, 0]);
	// What a plan says it needs, which the forge's read does not hold: open while it is among the open items, closed once done.
	const needs = async () => new Map([[A(2), [A(1)]]]);
	const two = starter({ planNeeds: needs });
	assert.equal((await two.s.start({ project: "web", would: A(2), facts: { ...FACTS, items: [...FACTS.items, { ref: A(1), kind: "issue", member: "github:acme/web", closes: [] }] } })).outcome, "blocked");
	assert.equal((await two.s.start({ project: "web", would: A(2), facts: { ...FACTS, done: [{ ref: A(1) }] } })).outcome, "started");
});

test("issue #1310: before its claim the starter reads each blocker alone: one in another repository, one long closed, one reopened, a link added since", async () => {
	const lib = "github:acme/lib#5";
	const states = new Map();
	// The forge now: an open item answers its own links, a closed one says so, one this host cannot read throws.
	const forgeNow = (links = {}) => async (member, ref) => {
		if (states.get(ref) === "throws") throw Object.assign(new Error("x"), { status: 404 });
		if (states.get(ref) === "closed") return { closed: true };
		return { item: { ref, member, kind: "issue", blockedBy: links[ref] ?? [] } };
	};
	const read = (blockedBy, repos = [{ member: "github:acme/web", state: "read" }]) => ({ ...FACTS, items: [{ ...FACTS.items[0], blockedBy }, FACTS.items[1]], repos });
	// A blocker in a repository the project does not hold: open there, so nothing starts; closed there, the item starts.
	states.set(lib, "open");
	const one = starter({ readLinks: forgeNow() });
	assert.deepEqual(await one.s.start({ project: "web", would: A(2), facts: read([lib]) }), { outcome: "blocked", ref: A(2), on: [lib] });
	assert.deepEqual([one.queued.length, one.redis.hashes.size], [0, 0]);
	assert.deepEqual(one.order.filter(([k]) => k === "links"), [["links", "github:acme/web", A(2)], ["links", "github:acme/lib", lib]], "the item through its member, the blocker through its own repository");
	states.set(lib, "closed");
	assert.equal((await starter({ readLinks: forgeNow() }).s.start({ project: "web", would: A(2), facts: read([lib]) })).outcome, "started");
	// One this host cannot read is not known to be closed, and waits.
	states.set(lib, "throws");
	assert.equal((await starter({ readLinks: forgeNow() }).s.start({ project: "web", would: A(2), facts: read([lib]) })).outcome, "blocked");
	// A project whose read is never whole: acme/web#1 closed 20 days ago, kept in the forge's link, read alone as closed.
	states.set(A(1), "closed");
	assert.equal((await starter({ readLinks: forgeNow() }).s.start({ project: "web", would: A(2), facts: read([A(1)], [{ member: "github:acme/web", state: "read", cut: true }]) })).outcome, "started");
	// The reopen race: the read was whole and no longer held acme/web#1, so it judged it closed; it was reopened since.
	states.set(A(1), "open");
	assert.equal((await starter({ readLinks: forgeNow() }).s.start({ project: "web", would: A(2), facts: read([A(1)]) })).outcome, "blocked");
	// A link a person added since the read: the item's own links as they are now count too.
	states.set(A(7), "open");
	assert.deepEqual(await starter({ readLinks: forgeNow({ [A(2)]: [A(7)] }) }).s.start({ project: "web", would: A(2), facts: read([]) }), { outcome: "blocked", ref: A(2), on: [A(7)] });
});

test("issue #1310: links not read whole are a wait: GitHub's 21st blocker past its first 20, and a Forgejo or GitLab links read that failed", async () => {
	const { readRoadmapItem } = await import("../src/roadmap-items.mjs");
	const { ITEM_QUERY, ISSUES_QUERY, githubRoadmapItemReader, githubRoadmapReader } = await import("../src/roadmap-items-github.mjs");
	const { forgejoRoadmapItemReader } = await import("../src/roadmap-items-forgejo.mjs");
	const { gitlabRoadmapItemReader } = await import("../src/roadmap-items-gitlab.mjs");
	// GitHub, as its GraphQL answers: the first 20 of 21 blockers listed, all closed, and their count; the 21st, open, unlisted.
	for (const q of [ITEM_QUERY, ISSUES_QUERY]) assert.match(q, /blockedBy\(first: 20\) \{ totalCount nodes/);
	const blockers = Array.from({ length: 21 }, (_, i) => 100 + i);
	const node = (number, state) => ({ __typename: "Issue", number, state, updatedAt: "2026-12-20T00:00:00Z", parent: null, subIssues: { nodes: [] }, blocking: { nodes: [] }, blockedBy: { totalCount: number === 2 ? 21 : 0, nodes: number === 2 ? blockers.slice(0, 20).map((n) => ({ number: n, repository: { nameWithOwner: "acme/web" } })) : [] } });
	const request = async (route, { variables: { number } }) => ({ status: 200, data: { data: { repository: { issueOrPullRequest: node(number, number === 2 || number === 120 ? "OPEN" : "CLOSED") } } } });
	const github = (member, ref) => readRoadmapItem({ member, ref, readerFor: () => githubRoadmapItemReader({ request }) });
	assert.equal((await github("github:acme/web", A(2))).item.linksUnread, true);
	// Issue #1319: an error beside the data hides a parent in a repository the token does not reach: it is said, and is no wait of its own.
	const partly = githubRoadmapItemReader({ request: async () => ({ status: 200, data: { data: { repository: { issueOrPullRequest: node(3, "OPEN") } }, errors: [{ type: "FORBIDDEN" }] } }) });
	const hidden = (await readRoadmapItem({ member: "github:acme/web", ref: A(3), readerFor: () => partly })).item;
	assert.deepEqual([hidden.familyUnread, hidden.linksUnread], [true, undefined]);
	const read = { ...FACTS, items: [{ ...FACTS.items[0], blockedBy: blockers.slice(0, 20).map(A) }, FACTS.items[1]], repos: [{ member: "github:acme/web", state: "read" }] };
	const many = starter({ readLinks: github });
	assert.deepEqual(await many.s.start({ project: "web", would: A(2), facts: read }), { outcome: "blocked", ref: A(2), on: ["its links unread"] });
	assert.equal(many.queued.length, 0);
	// The list read says the same of an issue whose blockers it did not list whole.
	const list = githubRoadmapReader({ request: async () => ({ status: 200, data: { data: { repository: { issues: { pageInfo: { hasNextPage: false }, nodes: [{ ...node(2, "OPEN"), title: "T", author: null }] }, pullRequests: { pageInfo: { hasNextPage: false }, nodes: [] } } } } }) });
	assert.equal((await list("acme/web", { limit: 10 })).items[0].linksUnread, true);
	// An answer with no count: a full first page may hold more, and is not read whole; one under it is.
	const noCount = (count) => async () => ({ status: 200, data: { data: { repository: { issueOrPullRequest: { ...node(2, "OPEN"), blockedBy: { nodes: blockers.slice(0, count).map((n) => ({ number: n, repository: { nameWithOwner: "acme/web" } })) } } } } } });
	assert.equal((await readRoadmapItem({ member: "github:acme/web", ref: A(2), readerFor: () => githubRoadmapItemReader({ request: noCount(20) }) })).item.linksUnread, true);
	assert.equal((await readRoadmapItem({ member: "github:acme/web", ref: A(2), readerFor: () => githubRoadmapItemReader({ request: noCount(19) }) })).item.linksUnread, undefined);
	// Forgejo: the issue answers, its /dependencies does not. GitLab: its /links does not. Neither is taken for no links.
	const forgejo = forgejoRoadmapItemReader({ request: async (method, path) => {
		if (/\/issues\/2$/.test(path)) return { number: 2, state: "open", updated_at: "2026-12-20T00:00:00Z" };
		if (/\/dependencies/.test(path)) throw Object.assign(new Error("x"), { status: 500 });
		if (/\/blocks/.test(path)) return [];
		return { internal_tracker: { enable_issue_dependencies: true } };
	} });
	assert.equal((await readRoadmapItem({ member: "forgejo:acme/web", ref: "forgejo:acme/web#2", readerFor: () => forgejo })).item.linksUnread, true);
	const gitlab = gitlabRoadmapItemReader({ request: async (method, path) => {
		if (/\/links$/.test(path)) throw Object.assign(new Error("x"), { status: 502 });
		if (/\/issues\/2$/.test(path)) return { iid: 2, state: "opened", updated_at: "2026-12-20T00:00:00Z" };
		return { data: { project: { workItems: { nodes: [] } } } };
	} });
	assert.equal((await readRoadmapItem({ member: "gitlab:acme/web", ref: "gitlab:acme/web#2", readerFor: () => gitlab })).item.linksUnread, true);
	// The starter takes such an answer for the item's own links now: it waits.
	const failed = starter({ readLinks: async (member, ref) => ({ item: { ref, member, kind: "issue", blockedBy: [], linksUnread: true } }) });
	assert.deepEqual(await failed.s.start({ project: "web", would: A(2), facts: { ...FACTS, repos: [{ member: "github:acme/web", state: "read" }] } }), { outcome: "blocked", ref: A(2), on: ["its links unread"] });
	// A links read that answered whole is no wait.
	assert.equal((await starter({ readLinks: async (member, ref) => ({ item: { ref, member, kind: "issue", blockedBy: [] } }) }).s.start({ project: "web", would: A(2), facts: { ...FACTS, repos: [{ member: "github:acme/web", state: "read" }] } })).outcome, "started");
});
