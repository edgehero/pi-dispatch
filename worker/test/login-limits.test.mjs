import assert from "node:assert/strict";
import { test } from "node:test";
import { capabilityTokens, serializeCaps } from "../src/capabilities.mjs";
import { buildContainerEnvAndSource } from "../src/env-allowlist.mjs";
import { needsLogin } from "../src/job-logins.mjs";
import { chooseLogins, LOGIN_GROUP_LOGINS_MAX, LOGIN_GROUPS_MAX, loginGroupNotes, loginGroupNoteText, narrowedLists, onlyLoginsAskedOf, parseOnlyLogins, validateLoginGroups } from "../src/login-limits.mjs";
import { makeNextLogins } from "../src/login-next.mjs";
import { loginPinKey, parseLoginPin, readLoginPin, writeLoginPin } from "../src/login-pins.mjs";
import { loginNeedsOf } from "../src/login-place.mjs";
import { NO_LOGINS } from "../src/login-runs.mjs";
import { gateSubjectOf } from "../src/merge-gate.mjs";
import { loginsRowDigest } from "../src/merge-policy.mjs";
import { makeMergeReview } from "../src/merge-review.mjs";
import { markModelCooldown } from "../src/model-failover.mjs";
import { parseProjects, projectsVersionFor } from "../src/projects.mjs";
import { normalizeSubscriptionQuotaError } from "../src/subscription-quota.mjs";
import { publishSubscriptionStatus } from "../src/subscription-status.mjs";
import { makeFindLogins } from "../src/triggers-file.mjs";
import { parseTriggersDocument, triggersFileVersionFor } from "../src/triggers.mjs";
import { at, boom, done, entry, heldTo, host, inProject, refusedBy, signedOut, waits } from "./helpers/login-host.mjs";
import { CHATGPT, HOUR, NOW, refOf, ROWS } from "./helpers/login-world.mjs";

const A = "chatgpt-a", B = "chatgpt-b", C = "chatgpt-c";
const LIST = { logins: [A, B, C], acceptsNextLoginTerms: true };
const group = (...logins) => ({ provider: "openai", logins });

/** A machine whose list of next logins has all three, `full(id)` one of them at its plan's limit. */
async function listed(options = {}, next = { openai: LIST }) {
	const w = await host({ rows: [...ROWS, { id: C, ...CHATGPT }], ...options });
	Object.assign(w.policy, { version: 2 }, next === null ? {} : { next });
	w.full = async (id, hours = 5) => w.quota.record(await w.identity("openai", id), normalizeSubscriptionQuotaError({ provider: "openai", code: "subscription_sharing_usage_limit_exceeded", status: 429, resetAt: w.clock.at + hours * HOUR }, { observedAt: w.clock.at }));
	return w;
}
const startsOn = (out, id, what) => assert.deepEqual(out.logins, [[id]], `${what ?? ""} ${JSON.stringify([out.end, out.logs])}`);
/** It waits for this very login, no other was asked for, and nothing was written down. */
async function waitsFor(out, w, id, what) {
	waits(out);
	assert.deepEqual([out.deferred.why, out.deferred.connection], ["subscription-quota", id], what);
	assert.equal(await w.pinned(), null, `${what}: nothing was decided`);
}

test("the file's words are refused whole where they could be read as another limit", () => {
	const at = (raw, logins) => parseOnlyLogins(raw, logins, "x", "f");
	assert.deepEqual(at({ openai: true }, { openai: B }), { openai: true });
	assert.deepEqual(at({ openai: "batch" }, { anthropic: "claude-a" }), { openai: "batch" });
	for (const [what, raw, logins] of [
		["true, and no login beside it", { openai: true }, undefined], ["true, and another provider's login", { openai: true }, { anthropic: "claude-a" }],
		["a group and a login", { openai: "batch" }, { openai: B }], ["false", { openai: false }, { openai: B }], ["a list", { openai: [B] }, undefined],
		["no group's name", { openai: "Batch 1" }, undefined], ["a word of every object", { openai: "constructor" }, undefined], ["no provider with logins", { mistral: true }, undefined],
		["nothing", {}, undefined], ["not an object", ["openai"], undefined], ["null", null, undefined],
	]) assert.throws(() => at(raw, logins), { piDispatchConfig: true }, what);
	assert.deepEqual(validateLoginGroups(undefined), {});
	assert.deepEqual(validateLoginGroups({ batch: group(B, A) }), { batch: group(B, A) });
	for (const [what, raw] of [
		["no name", { "": group(A) }], ["a name with a capital", { Batch: group(A) }], ["another provider", { batch: { provider: "mistral", logins: [A] } }], ["no logins", { batch: group() }],
		["one twice", { batch: group(A, A) }], ["no id", { batch: group("a b") }], ["a field nobody knows", { batch: { ...group(A), always: true } }], ["an array", [group(A)]],
		["too many logins", { batch: group(...Array.from({ length: LOGIN_GROUP_LOGINS_MAX + 1 }, (_, i) => `l${i}`)) }],
		["too many groups", Object.fromEntries(Array.from({ length: LOGIN_GROUPS_MAX + 1 }, (_, i) => [`g${i}`, group(A)]))],
	]) assert.throws(() => validateLoginGroups(raw), { piDispatchConfig: true }, what);
	const file = (more, version = 28) => JSON.stringify({ version, triggers: [entry({ logins: { openai: B }, onlyLogins: { openai: true } })], ...more });
	const doc = parseTriggersDocument(file({ loginGroups: { batch: group(A) } }), "t.json");
	assert.deepEqual([doc.triggers[0].run.onlyLogins, doc.loginGroups], [{ openai: true }, { batch: group(A) }]);
	assert.throws(() => parseTriggersDocument(file({}, 27), "t.json"), /run\.onlyLogins needs triggers file version 28/, "an older release would run it without the limit");
	for (const key of ["logingroups", "loginGroup", "login_groups"]) assert.throws(() => parseTriggersDocument(file({ [key]: {} }), "t.json"), /did you mean "loginGroups"/, key);
	for (const key of ["onlylogins", "onlyLogin", "only-logins", "loginLimit"]) assert.throws(() => parseTriggersDocument(JSON.stringify({ version: 28, triggers: [entry({ logins: { openai: B }, [key]: { openai: true } })] }), "t.json"), /did you mean run\.onlyLogins/, key);
	// Beside its place it is no field anyone reads, so it is refused there and not dropped.
	for (const key of ["onlyLogins", "loginGroups", "limitLogins"]) {
		for (const doc of [{ version: 28, triggers: [{ ...entry({ logins: { openai: B } }), [key]: { openai: true } }] }, { version: 28, triggers: [entry({ [key]: { openai: true } })].map((one) => (key === "onlyLogins" ? { ...one, on: { ...one.on, onlyLogins: {} } } : one)) }, ...(key === "loginGroups" ? [] : [{ version: 28, triggers: [], [key]: {} }])]) assert.throws(() => parseTriggersDocument(JSON.stringify(doc), "t.json"), /onlyLogins/, `${key}: ${JSON.stringify(doc)}`);
		assert.throws(() => parseProjects(JSON.stringify({ version: 9, projects: [], [key]: {} }), "p.json"), /has no place there/, key);
	}
	for (const key of ["loginGroups", "limitLogins"]) assert.throws(() => parseProjects(JSON.stringify({ version: 9, projects: [{ id: "shop", members: ["github:org/repo"], [key]: {} }] }), "p.json"), /did you mean "onlyLogins"/, key);
	assert.equal(triggersFileVersionFor({ triggers: [entry()], loginGroups: { batch: group(A) } }), 1, "a group alone changes nothing an older release reads");
	assert.equal(triggersFileVersionFor({ triggers: [entry({ onlyLogins: { openai: "batch" } })] }), 28);
	const projects = (row, version) => parseProjects(JSON.stringify({ version, projects: [{ id: "shop", members: ["github:org/repo"], ...row }] }), "p.json");
	assert.deepEqual(projects({ onlyLogins: { openai: "batch" } }, 9)[0].onlyLogins, { openai: "batch" });
	assert.throws(() => projects({ onlyLogins: { openai: "batch" } }, 8), /onlyLogins needs "version": 9/);
	assert.throws(() => projects({ onlylogins: { openai: "batch" } }, 9), /did you mean "onlyLogins"/);
	assert.equal(projectsVersionFor([{ id: "shop", members: [], onlyLogins: { openai: "batch" } }]), 9);
});

test("an automation narrows what its project allows, in its own order, and never widens it", () => {
	const groups = { all: group(A, B, C), back: group(C, B), a: group(A), claude: { provider: "anthropic", logins: ["claude-a"] } };
	const says = (automation, project) => { const { logins, by, allowed, refused } = chooseLogins({ automation, project, groups }); return refused ?? [logins.openai, by.openai, allowed.openai]; };
	const only = (id) => ({ logins: { openai: id }, onlyLogins: { openai: true } }), named = (id) => ({ logins: { openai: id } }), of = (name) => ({ onlyLogins: { openai: name } });
	for (const [what, automation, project, want] of [
		["nobody says anything", null, null, [undefined, undefined, undefined]],
		["a choice alone is no limit", named(B), null, [B, "automation", undefined]],
		["the project's only login", null, only(B), [B, "project", [B]]],
		["the project's group starts with its first", {}, of("back"), [C, "project", [C, B]]],
		["one of the project's group", named(B), of("all"), [B, "automation", [A, B, C]]],
		["the automation's own only login", only(B), of("all"), [B, "automation", [B]]],
		["both groups: what both have, in the automation's order", of("back"), of("all"), [C, "automation", [C, B]]],
		["the project narrows a wider automation", of("all"), of("back"), [B, "automation", [B, C]]],
		["the automation's group over the project's plain choice", of("back"), named(A), [C, "automation", [C, B]]],
		["another login than the project's only one", named(A), only(B), "login-not-allowed"],
		["one held to another than the project's only one", only(A), only(B), "login-not-allowed"],
		["nothing in both", of("a"), of("back"), "login-not-allowed"],
		["a login outside the project's group", named(A), of("back"), "login-not-allowed"],
		["a group nobody has", of("gone"), null, "login-group-unknown"], ["the project's", named(A), of("gone"), "login-group-unknown"],
		["a group of another provider", of("claude"), null, "login-group-unknown"],
	]) assert.deepEqual(says(automation, project), want, what);
	assert.deepEqual(narrowedLists({ openai: LIST, anthropic: { logins: ["claude-a", "claude-b"] } }, { openai: [C, "gone", A] }), { openai: { ...LIST, logins: [C, A] }, anthropic: { logins: ["claude-a", "claude-b"] } }, "a group opens nothing the machine's list has not");
});

test("work that is held to one login waits for it, whichever way round, and no other pays (the case of issue #1778)", async () => {
	for (const [own, other] of [[B, A], [A, B]]) {
		for (const [what, setup] of [
			["the project", { projects: [heldTo({ openai: true }, { openai: own })] }],
			["the automation", { triggers: [entry({ logins: { openai: own }, onlyLogins: { openai: true } })] }],
			["a group of one", { projects: [heldTo({ openai: "client" })], loginGroups: { client: group(own) } }],
		]) {
			const w = await listed(setup);
			startsOn(await w.pickup("openai"), own, what);
			const full = await listed(setup);
			await full.full(own);
			await waitsFor(await full.pickup("openai"), full, own, `${what} ${own}`);
			assert.equal((await full.trialOf?.(other)) ?? null, null);
			// Its own machine's list is what moved it before: the same without the limit.
			const free = await listed({ projects: [inProject({ openai: own })] });
			await free.full(own);
			assert.notDeepEqual((await free.pickup("openai")).logins, [[own]], "without the limit it goes on with another");
			// And it starts on its own once there is room, not before.
			full.clock.at += 6 * HOUR;
			startsOn(await full.pickup("openai"), own, `${what}, later`);
		}
	}
});

test("a sign-in that is gone, a reserve and a reading nobody could make open no other login of a group either", async () => {
	const setup = { projects: [heldTo({ openai: "pair" })], loginGroups: { pair: group(B, C) } };
	const out = await listed(setup);
	await out.auth.logout(B);
	signedOut(await out.pickup("openai"), B);
	assert.equal(await out.pinned(), null);
	const claude = { projects: [heldTo({ anthropic: "both" })], loginGroups: { both: { provider: "anthropic", logins: ["claude-b", "claude-a"] } }, reserve: 80 };
	const reserve = await listed(claude, { anthropic: { logins: ["claude-a", "claude-b"], acceptsNextLoginTerms: true } });
	reserve.used["claude-b"] = 85;
	await reserve.runtime.usage("claude-b");
	waits(await reserve.pickup("anthropic"));
	assert.equal(await reserve.pinned(), null);
	const blind = await listed(claude, { anthropic: { logins: ["claude-a", "claude-b"], acceptsNextLoginTerms: true } });
	blind.auth.usage = async () => ({ kind: "unavailable", reason: "auth-usage-unsupported" });
	assert.deepEqual((await blind.pickup("anthropic")).logins, []);
	assert.equal(await blind.pinned(), null);
});

test("a group is used in its own order, and only where the machine's list has both logins", async () => {
	const setup = { projects: [heldTo({ openai: "batch" })], loginGroups: { batch: group(C, A) } };
	const w = await listed(setup);
	startsOn(await w.pickup("openai"), C, "its first");
	const next = await listed(setup);
	await next.full(C);
	startsOn(await next.pickup("openai"), A, "then its second, past B, which is on the machine's list between them");
	const pin = await next.pinned();
	assert.deepEqual([pin.why.openai, pin.allowed], ["next", { openai: [C, A] }]);
	const both = await listed(setup);
	await both.full(C, 5); await both.full(A, 2);
	const out = await both.pickup("openai");
	waits(out);
	assert.equal(out.deferred.connection, A, "it waits for the first of the group that comes free, and never names B, which has room");
	// A group with a login whose terms nobody read moves nothing.
	for (const list of [null, { openai: { ...LIST, logins: [A, B] } }]) {
		const off = await listed(setup, list);
		await off.full(C);
		await waitsFor(await off.pickup("openai"), off, C, "not on the machine's list");
	}
});

test("a choice its project does not allow, and a group nobody has, end the job by name before anything is asked", async () => {
	const project = heldTo({ openai: true }, { openai: B });
	refusedBy(await (await listed({ triggers: [entry({ logins: { openai: A } })], projects: [project] })).pickup("openai"), "login-not-allowed");
	refusedBy(await (await listed({ projects: [heldTo({ openai: "gone" })], loginGroups: {} })).pickup("openai"), "login-group-unknown");
	refusedBy(await (await listed({ projects: [heldTo({ openai: "claude" })], loginGroups: { claude: { provider: "anthropic", logins: ["claude-a"] } } })).pickup("openai"), "login-group-unknown");
	// A file that was never read here says nothing of its groups: the job waits, and is not told that its group is gone.
	const blind = await (await listed({ projects: [heldTo({ openai: "batch" })], file: "{" })).pickup("openai");
	waits(blind);
	assert.equal(blind.deferred.why, "login-choice");
	const none = await (await listed({ projects: [heldTo({ openai: "batch" })], file: null })).pickup("openai");
	waits(none);
	assert.equal(none.deferred.why, "login-choice");
});

test("a pool, a role's helper model and another provider keep to it too", async () => {
	const w = await listed({ projects: [heldTo({ openai: true }, { openai: B })] });
	await w.full(B);
	// A pool of both providers draws the one whose login has room, and the full one never brings another login in.
	const pool = [refOf("openai"), refOf("anthropic")];
	const data = { provider: undefined, model: undefined, models: pool, modelSelection: { strategy: "random", candidates: pool }, modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" };
	startsOn(await w.pickup("openai", { data }), "claude-a", "a pool");
	assert.equal((await w.pinned()).logins.openai, B, "and what it notes of the other one is the login it is held to");
	w.redis.store.delete(loginPinKey("gh-1"));
	const helper = await w.pickup("anthropic", { data: { auxiliaryModels: [refOf("openai")], models: [refOf("anthropic"), refOf("openai")], maxCostUsd: 5 } });
	assert.deepEqual(helper.logins, [], "its helper's plan is full, and the main model's room does not help");
	assert.equal((await w.pinned())?.logins.openai ?? null, null);
	const other = await listed({ projects: [heldTo({ openai: true }, { openai: B })] });
	await other.full(B);
	startsOn(await other.pickup("anthropic"), "claude-a", "a job of another provider has nothing to do with it");
});

test("a change of the limit counts for a job in line and for one that was moved and has not started, and not for one that ran", async () => {
	const w = await listed({ projects: [inProject({ openai: B })] });
	await w.full(B);
	const moved = { why: { openai: "next" }, chosen: { openai: B }, host: "h", moved: { openai: { from: B, why: "project" } } };
	await w.pin("gh-1", { openai: A }, moved);
	w.projects = [heldTo({ openai: true }, { openai: B })];
	const out = await w.pickup("openai");
	waits(out);
	assert.equal(out.deferred.connection, B, "back on its own, and it waits there");
	const same = await listed({ projects: [heldTo({ openai: "pair" })], loginGroups: { pair: group(B, A) } });
	await same.full(B);
	await same.pin("gh-1", { openai: A }, moved);
	startsOn(await same.pickup("openai"), A, "a limit that has both leaves the move as it is");
	// The one that has its note without a move started there, and stays: login and payer never change under a run.
	const ran = await listed({ projects: [heldTo({ openai: true }, { openai: B })] });
	await ran.pin("gh-1", { openai: A }, { why: { openai: "next" }, chosen: { openai: B } });
	startsOn(await ran.pickup("openai"), A, "a later attempt");
});

test("a limit that comes while the job is being prepared is met before its container starts, also where a key was going to pay", async () => {
	const held = [heldTo({ openai: true }, { openai: B })];
	for (const comes of [true, false]) {
		const w = await listed({ projects: [inProject({ openai: B })] });
		await w.full(B);
		const out = await w.pickup("openai", { deps: { mintToken: async () => { if (comes) w.projects = held; return "token"; } } });
		if (!comes) { startsOn(out, A, "without the change it moves, so the change is what holds it"); continue; }
		assert.equal(out.handed.length, 0, JSON.stringify([out.end, out.logs]));
		assert.deepEqual([out.deferred.why, out.deferred.connection], ["subscription-quota", B]);
	}
	const keyed = await listed({ bindings: { anthropic: "claude-a" }, projects: [inProject(null)] });
	startsOn(await keyed.pickup("openai", { deps: { mintToken: async () => { keyed.projects = held; return "token"; } } }), B, "no default, so a key was going to pay");
});

test("a job that had no container is still in line: a limit set since reaches it, and one that ran keeps its login", async () => {
	const held = [heldTo({ openai: true }, { openai: B })];
	const boomed = await listed({ projects: [inProject(null)] });
	let n = 0;
	const out = await boomed.pickup("openai", { container: async () => { n += 1; if (n === 1) { boomed.projects = held; return boom(); } return done(); } });
	assert.deepEqual(out.logins, [[A], [B]], "its first container never started");
	assert.equal((await boomed.pinned()).fresh, undefined, "and now it did");
	const same = await listed({ projects: [inProject(null)] });
	n = 0;
	assert.deepEqual((await same.pickup("openai", { container: async () => { n += 1; return n === 1 ? boom() : done(); } })).logins, [[A], [A]], "with no limit nothing changes");
	// A conversation too old to resume is new work, written down before any container.
	const reply = { data: { parkedReply: true, resume: true, target: { type: "pull_request", number: 1 } }, deps: { isParked: () => true, sessionsDir: "/s", prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j", session: { resume: false } }) } };
	const w = await listed({ parked: { runId: "first", at: NOW - 60_000 }, projects: [inProject(null)] });
	await w.pin("first", { openai: C, anthropic: "claude-a" });
	await w.full(A);
	await w.pickup("openai", reply);
	assert.deepEqual([(await w.pinned()).logins.openai, (await w.pinned()).fresh], [A, true]);
	assert.equal((await w.pickup("openai", reply)).deferred.connection, A);
	w.projects = held;
	startsOn(await w.pickup("openai", reply), B, "held to B meanwhile");
	assert.throws(() => { const got = parseLoginPin(JSON.stringify({ v: 1, runId: "x", queuedAt: 1, logins: {}, why: {}, chosen: {}, host: null, fresh: "yes" })); if (got.invalid) throw new Error("invalid"); }, /invalid/);
});

test("an automation that is edited or deleted while its job is prepared, or before a second try, ends no job that has its login already", async () => {
	const other = entry({ logins: { openai: C } }, { type: "label", any: ["other"] }), edited = entry({}, { type: "label", any: ["changed"] });
	for (const [what, rows] of [["edited", [edited, other]], ["deleted", [other]]]) {
		const early = await listed({ triggers: [entry({}), other] });
		startsOn(await early.pickup("openai", { deps: { mintToken: async () => { early.write(rows, 28); return "token"; } } }), A, `${what} while it was prepared`);
		const late = await listed({ triggers: [entry({}), other] });
		let n = 0;
		assert.deepEqual((await late.pickup("openai", { container: async () => { n += 1; if (n === 1) { late.write(rows, 28); return boom(); } return done(); } })).logins, [[A], [A]], `${what} before its second try`);
		refusedBy(await late.pickup("openai", { id: "gh-new" }), "login-automation-changed");
	}
	// What it was held to when it got its login stands, and so does its project's limit of now.
	const own = await listed({ triggers: [entry({ logins: { openai: B }, onlyLogins: { openai: true } }), other], projects: [inProject(null)] });
	let n = 0;
	const out = await own.pickup("openai", { container: async () => { n += 1; if (n > 1) return done(); own.write([other], 28); await own.full(B); return boom(); } });
	assert.deepEqual([out.logins, out.deferred?.connection], [[[B]], B], "A has room, and is not for it");
	const shut = await listed({ triggers: [entry({}), other], projects: [inProject(null)] });
	n = 0;
	const after = await shut.pickup("openai", { container: async () => { n += 1; if (n > 1) return done(); shut.write([other], 28); shut.projects = [heldTo({ openai: true }, { openai: B })]; return boom(); } });
	assert.deepEqual(after.logins, [[A], [B]], "its project holds it to B meanwhile");
	// A limit that was met once stays, though its automation goes: written down, and never the login or the key of before.
	const holdB = { logins: { openai: B }, onlyLogins: { openai: true } }, relabelled = { type: "label", any: ["changed"] };
	for (const [what, last, more] of [["deleted", [other], {}], ["another label", [entry(holdB, relabelled), other], {}], ["deleted, where a key was to pay", [other], { bindings: { anthropic: "claude-a" } }], ["another label, where a key was to pay", [entry(holdB, relabelled), other], { bindings: { anthropic: "claude-a" } }]]) {
		const w = await listed({ triggers: [entry({}), other], ...more });
		n = 0;
		const first = await w.pickup("openai", { container: async () => { n += 1; if (n > 1) return done(); w.write([entry(holdB), other], 28); await w.full(B); return boom(); } });
		assert.deepEqual([first.logins.length, first.deferred?.connection], [1, B], `${what}: held to B, which is full`);
		w.write(last, 28);
		const then = await w.pickup("openai");
		if (what.startsWith("deleted")) assert.deepEqual([then.handed.length, then.deferred?.connection], [0, B], what);
		else refusedBy(then, "login-automation-changed");
	}
	// The limit and another label in one save: nobody can say whose the limit is, so it is not passed over.
	for (const more of [{}, { bindings: { anthropic: "claude-a" } }]) {
		const once = await listed({ triggers: [entry({}), other], ...more });
		n = 0;
		const saved = await once.pickup("openai", { container: async () => { n += 1; if (n > 1) return done(); once.write([entry(holdB, relabelled), other], 28); return boom(); } });
		assert.deepEqual([saved.logins.length, saved.end?.reason], [1, "login-automation-changed"]);
		const early = await listed({ triggers: [entry({}), other], ...more });
		assert.equal((await early.pickup("openai", { deps: { mintToken: async () => { early.write([entry(holdB, relabelled), other], 28); return "token"; } } })).handed.length, 0);
	}
	// A group that lost the job's login while it waited, and one whose list of next logins had moved it.
	const grouped = await listed({ triggers: [entry({ onlyLogins: { openai: "batch" } }), other], loginGroups: { batch: group(A, B) } });
	n = 0;
	await grouped.pickup("openai", { container: async () => { n += 1; if (n > 1) return done(); grouped.write([entry({ onlyLogins: { openai: "batch" } }), other], 28, { loginGroups: { batch: group(B) } }); await grouped.full(B); return boom(); } });
	assert.deepEqual([(await grouped.pinned()).logins.openai, (await grouped.pinned()).allowed], [A, { openai: [B] }], "the limit is written down, and the login it was given stays its own");
	grouped.write([entry({ onlyLogins: { openai: "batch" } }, relabelled), other], 28, { loginGroups: { batch: group(B) } });
	refusedBy(await grouped.pickup("openai"), "login-automation-changed");
	// A limit that is taken away again gives the job its own login back, or its key, whoever set it.
	for (const bindings of [undefined, { anthropic: "claude-a" }]) for (const by of ["automation", "project"]) {
		const more = bindings === undefined ? {} : { bindings }, w = await listed({ triggers: [entry({}), other], projects: [inProject(null)], ...more });
		const hold = (on) => { if (by === "project") w.projects = [on ? heldTo({ openai: true }, { openai: B }) : inProject(null)]; else w.write([entry(on ? holdB : {}), other], on ? 28 : undefined); };
		n = 0;
		const held = await w.pickup("openai", { container: async () => { n += 1; if (n > 1) return done(); hold(true); await w.full(B); return boom(); } });
		assert.equal(held.deferred?.connection, B, by);
		hold(false);
		const back = await w.pickup("openai");
		assert.deepEqual([back.handed.length, back.logins], [1, held.logins], `${by}: where it first was`);
	}
	// Given A, held to B, and held to A again while the try on B is prepared: B is not started, though A is what the job has.
	for (const by of ["automation", "project", "group"]) {
		const w = await listed({ triggers: [entry(by === "group" ? { onlyLogins: { openai: "batch" } } : {}), other], projects: [inProject(null)], ...(by === "group" ? { loginGroups: { batch: group(A) } } : {}) });
		const hold = (id) => {
			if (by === "project") w.projects = [heldTo({ openai: true }, { openai: id })];
			else if (by === "group") w.write([entry({ onlyLogins: { openai: "batch" } }), other], 28, { loginGroups: { batch: group(id) } });
			else w.write([entry({ logins: { openai: id }, onlyLogins: { openai: true } }), other], 28);
		};
		n = 0;
		const got = await w.pickup("openai", { container: async () => { n += 1; if (n > 1) return done(); hold(B); return boom(); }, deps: { mintToken: async () => { if (n === 1) hold(A); return "token"; } } });
		assert.deepEqual([got.logins, got.end?.name], [[[A]], "InfraRetry"], by);
		assert.deepEqual((await w.pickup("openai")).logins, [[A]], by);
	}
	// One lost read just before its container is one more try, and no end.
	{
		const w = await listed({ triggers: [entry({}), other] });
		let armed = false;
		const get = w.redis.get.bind(w.redis);
		w.redis.get = async (key) => { if (armed && key === loginPinKey("gh-1")) { armed = false; throw new Error("read ECONNRESET"); } return get(key); };
		const got = await w.pickup("openai", { deps: { mintToken: async () => { armed = true; return "token"; } } });
		assert.deepEqual([armed, got.end?.name, got.handed.length], [false, "InfraRetry", 0]);
		assert.equal((await w.pickup("openai")).handed.length, 1);
	}
	// The parent's own record went between its two tries.
	const child = await listed();
	await child.pin("parent", { openai: C }, { why: { openai: "automation" }, chosen: { openai: C } });
	n = 0;
	assert.deepEqual((await child.pickup("openai", { data: { trigger: undefined, parentJobId: "parent", loginsAsked: { openai: C } }, container: async () => { n += 1; if (n > 1) return done(); child.redis.store.delete(loginPinKey("parent")); return boom(); } })).logins, [[C], [C]]);
});

test("a run that starts afresh on the login it had takes its limit with it, for what it chains", async () => {
	const w = await listed({ triggers: [entry({ logins: { openai: B }, onlyLogins: { openai: true } })], parked: { runId: "first", at: NOW - 60_000 }, projects: [inProject(null)] });
	await w.pin("first", { openai: B, anthropic: "claude-a", "google-ai-ultra": null }, { chosen: { openai: B }, why: { openai: "automation" } });
	await w.pickup("openai", { data: { parkedReply: true, resume: true, target: { type: "pull_request", number: 1 } }, deps: { isParked: () => true, sessionsDir: "/s", prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j", session: { resume: false } }) } });
	assert.deepEqual((await w.pinned()).allowed, { openai: [B] });
	await w.full(B);
	const child = await w.pickup("openai", { id: "child", data: { trigger: undefined, parentJobId: "gh-1", loginsAsked: { openai: B } } });
	assert.deepEqual([child.handed.length, child.deferred.connection], [0, B], "A has room, and is not for it");
});

test("a merge review is held to its project's logins, and to what its automation is held to", async () => {
	const grant = { paths: ["docs/**"], maxFiles: 10, maxLines: 300, review: { flow: "review", maxCostUsd: "0.30" } }, [provider, model] = refOf("openai").split("/");
	const cron = (run) => ({ on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", flow: "tidy-docs", task: "Fix links.", provider, model, models: [refOf("openai")], maxCostUsd: "1", mergeGrant: grant, ...run } });
	const job = { id: "repeat:docs:1", data: { kind: "github", repo: "acme/web", cron: true, flow: "tidy-docs", task: "Fix links.", trigger: { id: "docs", pattern: "0 3 * * *" } } };
	const record = { jobId: job.id, outcome: "completed", endedAt: "2026-12-05T03:10:00.000Z", loaded: { runner: "reported", at: "ready", flow: { tier: "repo" }, problems: { failed: 0 } } };
	const review = async ({ run = {}, full = null, ...more }) => {
		const w = await listed(more);
		w.write([cron(run)], 28);
		if (full) await w.full(full);
		const head = "a".repeat(40), mergeReview = { subject: { ...gateSubjectOf(job, record), head }, head, base: "b".repeat(40), pullRequest: 5 };
		const real = makeMergeReview({ triggersPath: w.triggersPath, now: () => 7, store: { setReview: async () => true, reviewOf: async () => null, placedOf: async () => null, markReviewMissed: async () => 0 }, enqueueStep: async () => {}, mint: async () => "token" });
		return w.pickup("openai", { data: { kind: "merge-review", mergeReview, repo: undefined, provider: undefined, model: undefined, models: undefined, target: undefined, trigger: undefined }, deps: { mergeReview: real } });
	};
	const file = await listed();
	const findReview = (rows, more) => { file.write(rows, 28); return makeFindLogins({ triggersPath: file.triggersPath })({ mergeReview: { subject: { ...gateSubjectOf(job, record), ...more } } }); };
	const projects = [{ ...heldTo({ openai: true }, { openai: B }), members: ["github:acme/web"] }], held = { logins: { openai: B }, onlyLogins: { openai: true } };
	startsOn(await review({ projects }), B, "the project");
	startsOn(await review({ projects, bindings: { anthropic: "claude-a" } }), B, "and no key where there is no default");
	startsOn(await review({ run: held }), B, "the automation, with no project");
	const waiting = await review({ run: held, full: B });
	assert.deepEqual([waiting.handed.length, waiting.deferred.connection], [0, B]);
	startsOn(await review({ run: { logins: { openai: B } } }), A, "a choice that is no limit stays the automation's own work's");
	assert.deepEqual([findReview([cron({}), entry({ logins: { openai: C } })], {}), findReview([entry({ logins: { openai: C } })], {}), findReview([entry(held)], {}), findReview([entry({ logins: { openai: C } })], { type: undefined, trigger: undefined })], [{}, {}, { changed: true, held: true }, {}],
		"an automation that is gone is a doubt only where one has a limit");
});

test("a machine with no connections file pays for no held work with its key: not a pool's draw, not a fallback, not a decision", async () => {
	const none = { subscriptionRuntime: null, subscriptionAuthRequired: async () => false, subscriptionProviders: async () => [], checkProviderCredential: () => ({ ok: true }) };
	const [O, N] = [refOf("openai"), refOf("anthropic")], list = [N, O];
	const machine = async () => { const w = await host({ host: "h2", auth: NO_LOGINS, projects: [heldTo({ openai: true }, { openai: B })] }); w.fleet = [at("h", { logins: [{ provider: "openai", id: B }] }), at("h2")]; return w; };
	const asks = async (w, provider, data, more) => w.pickup(provider, { queueName: "pi-jobs", options: { multiHost: true }, data: { maxCostUsd: 5, ...data }, deps: { ...none, ...more } });
	const pool = { provider: undefined, model: undefined, models: list, modelSelection: { strategy: "random", candidates: list }, modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" };
	for (const pick of [0, 1]) assert.deepEqual((await asks(await machine(), "openai", pool, { randomInt: () => pick })).handed.map(({ job }) => job.provider), ["anthropic"], "openai is not drawn here");
	const cooled = await machine();
	await markModelCooldown(cooled.redis, N, { kind: "quota-exhausted", resetAt: NOW + HOUR }, { now: () => cooled.clock.at, login: null });
	assert.equal((await asks(cooled, "anthropic", { models: list, fallbackModels: [O] })).handed.length, 0, "its fallback is no way out");
	const logins = { openai: B }, why = { openai: "project" };
	for (const role of ["watchDecisionModel", "questionGroupModel", "answerDecisionModel"]) assert.deepEqual(loginNeedsOf({ provider: "anthropic", [role]: { provider: "openai", id: "x" } }, { logins, why, pinned: false }).must, [{ provider: "openai", id: B }], role);
	// The last wall, whatever was asked before it.
	const env = (more) => buildContainerEnvAndSource({ provider: "openai", model: "gpt-6.1-sol", maxTurns: 1, jobId: "j", hostEnv: { OPENAI_API_KEY: "sk-key", ANTHROPIC_API_KEY: "sk-ant" }, ...more }).env;
	assert.equal(env().OPENAI_API_KEY, "sk-key");
	const held = (provider) => needsLogin({ logins }, provider);
	for (const more of [{}, { provider: "anthropic", model: "x", secondaryProvider: "openai" }, { provider: "anthropic", model: "x", auxiliaryModels: ["openai/gpt-6.1-sol"] }]) assert.throws(() => env({ ...more, needsLogin: held }), /held to a login of openai, and an API key does not stand in for it/);
	assert.equal(needsLogin({ logins, payers: { openai: "credit" } }, "openai"), false, "that login's own credit is its key to give");
	assert.deepEqual([needsLogin({ logins: { openai: null } }, "openai"), needsLogin({}, "openai")], [false, false]);
});

test("two machines: the group's login on the other one is reached, and never one outside it", async () => {
	const rows = [ROWS[2], { ...ROWS[3], ownerHost: "h2" }];
	const machine = async (setup, more) => { const w = await host({ rows, bindings: { openai: A }, ...setup, ...more }); Object.assign(w.policy, { version: 2, next: { openai: { ...LIST, logins: [A, B] } } }); w.full = async (id) => w.quota.record(await w.identity("openai", id), normalizeSubscriptionQuotaError({ provider: "openai", code: "subscription_sharing_usage_limit_exceeded", status: 429, resetAt: w.clock.at + 5 * HOUR }, { observedAt: w.clock.at })); return w; };
	const both = async (setup) => {
		const one = await machine(setup), two = await machine(setup, { host: "h2", redis: one.redis });
		one.fleet = two.fleet = [at("h", { logins: [{ provider: "openai", id: A }] }), at("h2", { logins: [{ provider: "openai", id: B }] })];
		await publishSubscriptionStatus(one.redis, "h2", two.runtime); await publishSubscriptionStatus(one.redis, "h", one.runtime);
		return { one, two };
	};
	const shared = { queueName: "pi-jobs", options: { multiHost: true } };
	const pair = await both({ projects: [heldTo({ openai: "pair" })], loginGroups: { pair: group(A, B) } });
	await pair.one.full(A);
	assert.equal((await pair.one.pickup("openai", shared)).deferred.owner, "h2");
	startsOn(await pair.two.pickup("openai", shared), B, "the other machine of the group");
	const strict = await both({ projects: [heldTo({ openai: true }, { openai: A })] });
	await strict.one.full(A);
	for (const w of [strict.one, strict.two, strict.one]) {
		const out = await w.pickup("openai", shared);
		waits(out);
		assert.equal(out.deferred.connection ?? A, A);
		assert.equal(await w.pinned(), null, "and neither machine moves it");
	}
});

test("a chained job is held to what its parent was, whatever became of the group, and an older release waits", async () => {
	const w = await listed({ loginGroups: { batch: group(A) } });
	await w.pin("parent", { openai: C }, { why: { openai: "automation" }, chosen: { openai: C }, allowed: { openai: [C, B] } });
	const child = { trigger: undefined, parentJobId: "parent", loginsAsked: { openai: C }, onlyLoginsAsked: { openai: true } };
	await w.full(C);
	startsOn(await w.pickup("openai", { data: child }), B, "the second of its parent's");
	const raw = JSON.parse(w.redis.store.get(loginPinKey("parent")));
	assert.equal(raw.v, 2, "written so that an earlier release holds the child");
	await w.pin("plain", { openai: C }, { chosen: { openai: C } });
	assert.equal(JSON.parse(w.redis.store.get(loginPinKey("plain"))).v, 1, "and one with no limit as it always was");
	assert.deepEqual((await readLoginPin(w.redis, "plain")).allowed, {});
	for (const bad of [{ ...raw, v: 1 }, { ...raw, allowed: { openai: [] } }, { ...raw, allowed: { openai: "x" } }, { ...raw, allowed: undefined }]) assert.deepEqual(parseLoginPin(JSON.stringify(bad)), { invalid: true });
	const gone = await listed();
	refusedBy(await gone.pickup("openai", { data: { ...child, loginsAsked: undefined } }), "login-pin-missing");
});

test("a job in line finds its own automation again by what it says of its limit", async () => {
	const strict = entry({ logins: { openai: B }, onlyLogins: { openai: true } }), plain = entry({ logins: { openai: B } });
	assert.equal(loginsRowDigest(strict), loginsRowDigest(plain), "the limit is no part of which row it is");
	const w = await listed({ triggers: [plain, strict] });
	await w.full(B);
	const data = { loginsAsked: { openai: B }, onlyLoginsAsked: { openai: true }, loginsRow: loginsRowDigest(strict) };
	await waitsFor(await w.pickup("openai", { data }), w, B, "the strict one of two that are alike");
	const gone = await listed({ triggers: [entry({ flow: "other" })] });
	refusedBy(await gone.pickup("openai", { data: { onlyLoginsAsked: { openai: "batch" }, loginsRow: loginsRowDigest(strict) } }), "login-automation-changed");
	assert.equal(onlyLoginsAskedOf({ onlyLoginsAsked: { openai: 1 } }), undefined);
	assert.equal(serializeCaps(capabilityTokens({ backends: ["local"] })).includes("only"), false);
});

test("a group that nobody has, or of another provider, is said of the file, by automation, and an automation that is off says nothing", () => {
	const groups = { own: { provider: "openai", logins: ["chatgpt-a"] } };
	const rows = [{ run: { onlyLogins: { openai: "own", anthropic: true } } }, { run: { onlyLogins: { anthropic: "own" } } }, { run: { onlyLogins: { openai: "gone" } } }, { off: true, run: { onlyLogins: { openai: "gone" } } }, { run: {} }];
	const notes = loginGroupNotes(rows, groups, (entry) => entry.off === true);
	assert.deepEqual(notes, [{ index: 1, provider: "anthropic", group: "own" }, { index: 2, provider: "openai", group: "gone" }]);
	assert.equal(loginGroupNoteText(notes[1], (index) => `automation ${index}`), "automation 2: no group of openai logins is named gone in loginGroups, so its jobs are refused as login-group-unknown before anything is spent");
});

test("a held job goes to no other login before paid extra usage either, and to the one its group names (issues #1751 and #1778)", async () => {
	const full = { ok: false, wait: "subscription-quota", status: { state: "exhausted", until: Date.now() + 3_600_000 } }, room = { ok: true, managed: [{ provider: "anthropic" }] };
	const FABLE = "anthropic/claude-fable-5-2", LOGINS = ["claude-a", "claude-b", "claude-c"];
	const moves = async (allowed) => {
		const wrote = [];
		const next = makeNextLogins({ lists: async () => ({ anthropic: { logins: LOGINS } }), keeps: async () => true, ownerOf: async () => "mini1", readUsage: async () => true, write: async (_job, to) => { wrote.push(to.logins.anthropic); },
			check: async (one) => (one.model === "claude-fable-5-2" && one.logins.anthropic === "claude-a" ? full : room) });
		const source = { logins: { anthropic: "claude-a" }, why: {}, ...(allowed ? { allowed: { anthropic: allowed } } : {}) };
		await next.beforePaid({ id: "gh-1", data: {}, attemptsMade: 0 }, source, { base: { provider: "anthropic", model: "claude-fable-5-2" }, asked: { mains: new Map([["anthropic", [FABLE, "anthropic/claude-opus-5-6"]]]), aux: new Map() } });
		return wrote;
	};
	assert.deepEqual(await moves(null), ["claude-b"], "free, it goes on with the next of the list");
	assert.deepEqual(await moves(["claude-a"]), [], "only this login");
	assert.deepEqual(await moves(["claude-a", "claude-c"]), ["claude-c"], "a group");
});
