import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { makeBackendRegistry } from "../src/backend-registry.mjs";
import { makeImagePreflight } from "../src/image-preflight.mjs";
import { OBJECT_ALTERED } from "../src/git-hardening.mjs";
import { makeProcessor } from "../src/index.mjs";
import { modelCooldownKey } from "../src/model-cooldowns.mjs";

const NOW = Date.parse("2026-10-29T12:00:00Z");
function fixture({ roles = { default: { editor: "openai/first", explorer: "openai/small" } }, data = {}, limits = [], capabilities = ["exitAuth", "modelPolicy", "modelRoles"], stage = async () => {}, imagePreflight = async () => ({ ok: true, capabilities }), result = { code: 0, aborted: false }, readRoles = null, canaryBusy = undefined, subscription = false } = {}) {
	const events = [];
	const records = [];
	const comments = [];
	const logs = [];
	const store = new Map();
	const redis = {
		get: async (key) => store.get(key) ?? null,
		set: async (key, value) => { store.set(key, value); return "OK"; },
		incr: async (key) => { events.push("reserve"); const n = Number(store.get(key) ?? 0) + 1; store.set(key, String(n)); return n; },
		decr: async (key) => { const n = Number(store.get(key) ?? 0) - 1; store.set(key, String(n)); return n; },
		expire: async () => 1,
	};
	let map = roles;
	const processor = makeProcessor({ redis, cancelJob: () => {}, stopContainer: () => {}, now: () => NOW,
		getSettings: () => ({ provider: "openai", model: "default", maxTurns: 5, dailyCap: 10, concurrency: 3, softHoldPct: null }),
		readModelRoles: readRoles ?? (() => map), recordRun: (row) => records.push(row), scopedLimits: () => limits,
		deps: { canaryBusy, now: new Date(NOW), imagePreflight, subscriptionAuthRequired: async () => subscription, mintToken: async () => { events.push("mint"); return "token"; }, isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => { events.push("clone"); return { workspace: "/w", jobDir: "/j" }; }, stageModelRoleInputs: async (job, prepared) => { events.push({ stage: job }); return stage(job, prepared); },
			cleanup: async () => {}, comment: async (_job, text) => { comments.push(text); }, log: (event, fields) => logs.push([event, fields]), runContainer: async ({ job }) => { events.push({ run: job }); return result; } },
	});
	let seq = 0;
	return { events, records, comments, logs, store, setMap: (value) => { map = value; }, run: () => processor({ id: `roles-${++seq}`, moveToDelayed: async () => events.push("defer"), attemptsMade: 0, name: "github", data: { kind: "github", repo: "org/repo", model: "role:editor", ...data } }, "lock", new AbortController().signal) };
}

test("unknown role and provider conflict refuse before token, clone, snapshot or budget reservation", async () => {
	for (const [options, reason] of [[{ data: { model: "role:missing" } }, "model-role-unknown"], [{ data: { provider: "anthropic" } }, "model-role-provider-conflict"]]) {
		const f = fixture(options);
		assert.equal((await f.run()).reason, reason);
		assert.deepEqual(f.events, []);
	}
});

test("agents whose base commit holds something else than it says refuse the job once, free, by that name", async () => {
	const f = fixture({ stage: async () => { throw Object.assign(new Error("altered"), { code: OBJECT_ALTERED }); } });
	const got = await f.run();
	assert.deepEqual([got.outcome, got.reason, got.budgetReserved], ["policy", "repository-altered", false]);
	assert.ok(!f.events.includes("reserve") && !f.events.includes("defer") && !f.events.some((event) => event.run));
	assert.ok(f.logs.some(([event]) => event === "refused_repository_altered"));
});

test("next pickup rereads the map, snapshots the resolved list and records role with physical model", async () => {
	const f = fixture();
	assert.equal((await f.run()).outcome, "completed");
	f.setMap({ default: { editor: "openai/second", explorer: "openai/small" } });
	assert.equal((await f.run()).outcome, "completed");
	const runs = f.events.filter((event) => event.run).map((event) => event.run);
	assert.deepEqual(runs.map((job) => [job.modelRole, job.provider, job.model]), [["editor", "openai", "first"], ["editor", "openai", "second"]]);
	assert.deepEqual(runs[1].models, ["openai/second", "openai/small"]);
	assert.equal(f.records[0].result.modelRole, "editor");
	assert.equal(f.records[1].result.model, "second");
	assert.ok(f.events.findIndex((event) => event.stage) < f.events.indexOf("reserve"));
});

// Issue #1233: which candidate each role took on this host reached only the worker's log; the run record carries it.
test("a role of candidates: the run record carries which candidate each role took, the class and the roles left out (#1233)", async () => {
	const f = fixture({ roles: { default: { editor: { candidates: ["openai/not-a-model", "openai/gpt-5.6-luna"] }, explorer: { candidates: ["openai/gpt-5.6-sol"] }, reader: { candidates: ["openai/not-a-model"] } } } });
	assert.equal((await f.run()).outcome, "completed");
	assert.deepEqual(f.records[0].result.roleChoice, { main: "openai/gpt-5.6-luna", cls: "api", chosen: { editor: "openai/gpt-5.6-luna", explorer: "openai/gpt-5.6-sol" }, omitted: ["reader"] });
	assert.ok(f.logs.some(([event]) => event === "model_roles_chosen"), "the log line stays");
	// A map with no candidates resolves as before, and the record says nothing of a choice.
	const plain = fixture();
	assert.equal((await plain.run()).outcome, "completed");
	assert.equal(Object.hasOwn(plain.records[0].result, "roleChoice"), false);
});

// Issue #1298: a role's candidate that is cooling down gives way to the next one of its class, in the real pickup.
test("a cooling role candidate gives way to the next one this host holds of its class; the run and its log say which", async () => {
	const f = fixture({ roles: { default: { editor: { candidates: ["openai/gpt-5.6-luna", "openai/gpt-5.6-sol"] } } } });
	f.store.set(modelCooldownKey("openai/gpt-5.6-luna"), JSON.stringify({ kind: "rate-limited", until: NOW + 600_000 }));
	assert.equal((await f.run()).outcome, "completed");
	assert.deepEqual(f.records[0].result.roleChoice, { main: "openai/gpt-5.6-sol", cls: "api", chosen: { editor: "openai/gpt-5.6-sol" }, omitted: [] });
	assert.deepEqual(f.logs.find(([event]) => event === "model_roles_moved")?.[1].moved, [{ role: "editor", from: "openai/gpt-5.6-luna", to: "openai/gpt-5.6-sol", why: "cooldown" }]);
	// A candidate whose model dollar window is full gives way too, judged against the job's own cost cap (#1298 review).
	const { parseScopedLimits, modelDollarRows } = await import("../src/scoped-limits.mjs");
	const { dayKey } = await import("../src/budget.mjs");
	const limits = parseScopedLimits(JSON.stringify({ version: 2, limits: [{ scope: "model:openai/gpt-5.6-luna", dayUsd: "0.5" }] }), "limits.json");
	const windowed = fixture({ roles: { default: { editor: { candidates: ["openai/gpt-5.6-luna", "openai/gpt-5.6-sol"] } } }, limits, data: { maxCostUsd: "1" } });
	windowed.store.set(dayKey(new Date(NOW), modelDollarRows(limits, ["openai/gpt-5.6-luna"])[0].keyPrefix), "0");
	assert.equal((await windowed.run()).outcome, "completed");
	assert.deepEqual(windowed.logs.find(([event]) => event === "model_roles_moved")?.[1].moved, [{ role: "editor", from: "openai/gpt-5.6-luna", to: "openai/gpt-5.6-sol", why: "window" }], "a 1 dollar cap does not fit a 0.5 dollar day");
	// A resumed session keeps its model whatever the cooldown says.
	const resumed = fixture({ roles: { default: { editor: { candidates: ["openai/gpt-5.6-luna", "openai/gpt-5.6-sol"] } } }, data: { resume: true } });
	resumed.store.set(modelCooldownKey("openai/gpt-5.6-luna"), JSON.stringify({ kind: "rate-limited", until: NOW + 600_000 }));
	await resumed.run();
	assert.equal(resumed.logs.some(([event]) => event === "model_roles_moved"), false);
});

test("unsupported role image refuses before token mint and clone", async () => {
	const imagePreflight = makeImagePreflight({ image: "pi-job:test", spawnFn: () => {
		const child = new EventEmitter(); child.stdout = new EventEmitter();
		queueMicrotask(() => { child.stdout.emit("data", "sha256:abc|1.4.0|github|exitAuth,modelPolicy"); child.emit("close", 0); });
		return child;
	} });
	const f = fixture({ imagePreflight });
	assert.equal((await f.run()).reason, "job-image-model-roles-unsupported");
	assert.deepEqual(f.events, []);
});

test("a tool exclusion on an image whose role child would keep the tool refuses free, and only where a child can start, through the real pickup", async () => {
	const image = (capabilities) => makeImagePreflight({ image: "pi-job:test", spawnFn: () => {
		const child = new EventEmitter(); child.stdout = new EventEmitter();
		queueMicrotask(() => { child.stdout.emit("data", `sha256:abc|1.5.0|github|${capabilities}`); child.emit("close", 0); });
		return child;
	} });
	const older = "exitAuth,modelPolicy,modelRoles,excludeTools";
	const removes = { data: { excludeTools: ["bash"] } };
	const refused = fixture({ ...removes, imagePreflight: image(older) });
	const record = await refused.run();
	assert.equal(record.reason, "job-image-load-exclusions-unsupported");
	assert.deepEqual(refused.events, [], "before the mint, the clone, the snapshot and the reservation");
	const noMap = fixture({ data: { ...removes.data, provider: "openai", model: "small" }, roles: {}, imagePreflight: image("exitAuth,modelPolicy,excludeTools") });
	assert.equal((await noMap.run()).outcome, "completed", "no map, so no child: this image still runs it");
	assert.equal(noMap.events.find((event) => event.run).run.modelRoles, undefined, "the premise: the field the row reads");
	const noExclusion = fixture({ imagePreflight: image(older) });
	assert.equal((await noExclusion.run()).outcome, "completed", "a child with nothing to lose is not asked about");
	const noMachinery = fixture({ ...removes, imagePreflight: image("exitAuth,modelPolicy,excludeTools") });
	assert.equal((await noMachinery.run()).reason, "job-image-model-roles-unsupported", "an image with no role machinery is refused for that, in its own words");
	const fresh = fixture({ ...removes, imagePreflight: image(`${older},loadExclusions`) });
	assert.equal((await fresh.run()).outcome, "completed");
});

// The real preflight over an image inspect that declares `capabilities`.
const labelledImage = (capabilities) => makeImagePreflight({ image: "pi-job:test", spawnFn: () => {
	const child = new EventEmitter(); child.stdout = new EventEmitter();
	queueMicrotask(() => { child.stdout.emit("data", `sha256:abc|1.6.0|github|${capabilities}`); child.emit("close", 0); });
	return child;
} });

// The preflight as the worker wires it: the backend registry's, over one venue whose preflight is `preflight`.
const throughRegistry = (preflight) => makeBackendRegistry({ defaultName: "local", bundles: [{
	name: "local", imagePreflight: preflight, egressPreflight: async () => ({ ok: true }), stopContainer: async () => {}, reap: async () => ({ reaped: true }),
	runContainer: async () => assert.fail("the processor's own runContainer runs the job"), neverStartedExits: [125, 126, 127],
	containerName: (id) => `pi-job-${id}`, listJobContainers: async () => [], containerGone: async () => true,
}] }).imagePreflight;

test("a subscription job with a role map on an image that would start its child as a separate pi process refuses free, through the real pickup (#946)", async () => {
	const image = labelledImage;
	const older = "exitAuth,modelPolicy,modelRoles,subscriptionAuth";
	const refused = fixture({ subscription: true, imagePreflight: image(older) });
	assert.equal((await refused.run()).reason, "job-image-subscription-roles-unsupported");
	assert.deepEqual(refused.events, [], "before the mint, the clone, the snapshot and the reservation");
	const apiKey = fixture({ imagePreflight: image(older) });
	assert.equal((await apiKey.run()).outcome, "completed", "an API-key job's role child is a pi process on every image");
});

test("the same refusal through the backend registry the worker wires, which once dropped the preflight's options (#1179)", async () => {
	// The test above hands the processor the venue's preflight itself. The worker hands it the registry's, which passed the
	// job alone, so in production the preflight read `subscriptionAuthRequired: false` and this job ran, spent, and then
	// stopped at its first child.
	const older = "exitAuth,modelPolicy,modelRoles,subscriptionAuth";
	const refused = fixture({ subscription: true, imagePreflight: throughRegistry(labelledImage(older)) });
	assert.equal((await refused.run()).reason, "job-image-subscription-roles-unsupported");
	assert.deepEqual(refused.events, [], "before the mint, the clone, the snapshot and the reservation");
	assert.equal((await fixture({ subscription: true, imagePreflight: throughRegistry(labelledImage(`${older},subscriptionRoles`)) }).run()).outcome, "completed");
	// An image without subscription authentication at all: the preflight now refuses it itself, and the record and the
	// comment are the ones the processor's own check gave when the preflight never heard of the subscription.
	const noAuth = "exitAuth,modelPolicy,modelRoles";
	const viaPreflight = fixture({ subscription: true, imagePreflight: throughRegistry(labelledImage(noAuth)) });
	const viaBackstop = fixture({ subscription: true, imagePreflight: (job) => labelledImage(noAuth)(job) });
	const [preflightRecord, backstopRecord] = [await viaPreflight.run(), await viaBackstop.run()];
	assert.equal(preflightRecord.reason, "job-image-subscription-auth-unsupported");
	assert.deepEqual(preflightRecord, backstopRecord);
	assert.deepEqual(viaPreflight.comments, viaBackstop.comments);
	assert.equal(viaPreflight.comments.length, 1);
	assert.deepEqual(viaPreflight.logs.filter(([event]) => event.startsWith("refused_image")), viaBackstop.logs.filter(([event]) => event.startsWith("refused_image")));
	assert.equal(viaPreflight.logs.filter(([event]) => event === "refused_image_subscription_auth_unsupported").length, 1);
	assert.deepEqual([viaPreflight.events, viaBackstop.events], [[], []]);
});

test("invalid base agent snapshot refuses before the count reservation and container", async () => {
	const f = fixture({ stage: async () => { throw Object.assign(new Error("invalid agent"), { piDispatchConfig: true }); } });
	assert.equal((await f.run()).reason, "model-agents-invalid");
	assert.equal(f.events.includes("reserve"), false);
	assert.equal(f.events.some((event) => event.run), false);
});


test("transient snapshot failure retries without count reservation or container", async () => {
	const f = fixture({ stage: async () => { throw Object.assign(new Error("read failed"), { code: "EIO" }); } });
	await assert.rejects(f.run, { name: "InfraRetry", reason: "container-never-started" });
	assert.equal(f.events.includes("reserve"), false);
	assert.equal(f.events.some((event) => event.run), false);
});


test("completed parent retains verified local agent refusal telemetry without becoming failed", async () => {
	const modelRoles = { refusals: [{ agentHash: "a".repeat(64), reason: "unknown-role" }] };
	const f = fixture({ result: { code: 0, exitLineCode: 0, exitAuth: "verified", aborted: false, modelRoles } });
	assert.equal((await f.run()).outcome, "completed");
	assert.deepEqual(f.records[0].result.modelRoles, modelRoles);
	const unsigned = fixture({ result: { code: 0, exitLineCode: 0, aborted: false, modelRoles } });
	await unsigned.run();
	assert.equal(unsigned.records[0].result.modelRoles, undefined);
});


test("a malformed first role file refuses without spending while an I/O failure retries", async () => {
	const malformed = fixture({ readRoles: () => { throw Object.assign(new Error("invalid role file"), { piDispatchConfig: true, modelSelectionReason: "model-roles-invalid" }); } });
	assert.equal((await malformed.run()).reason, "model-roles-invalid");
	assert.deepEqual(malformed.events, []);
	const unreadable = fixture({ readRoles: () => { throw new Error("temporarily unreadable"); } });
	await assert.rejects(unreadable.run, { name: "InfraRetry" });
	assert.deepEqual(unreadable.events, []);
});


test("canary exclusion defers ordinary jobs before model reads, mint, clone or reserves", async () => {
	const f = fixture({ canaryBusy: async () => true, readRoles: () => assert.fail("exclusive lease must precede role admission") });
	await assert.rejects(f.run, { name: "DelayedError" });
	assert.deepEqual(f.events, ["defer"]);
});
