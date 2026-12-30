import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseLogins, groupAt, validateLoginGroups, LOGIN_GROUP_HOURS_MAX } from "../src/login-limits.mjs";
import { DEFER_PASSED_WHYS } from "../src/defer-reasons.mjs";
import { LOGIN_PASSED, parseHow, parseLoginPin } from "../src/login-pins.mjs";
import { byRoom, loginStands, makeNextLogins, nextLogins } from "../src/login-next.mjs";
import { recordedLogins } from "../src/run-history.mjs";
import { roomLeft } from "../src/subscription-runtime.mjs";
import { loginCooldownsKey } from "../src/model-cooldowns.mjs";
import { boom, done, entry, heldTo, host, inProject } from "./helpers/login-host.mjs";
import { API, CLAUDE, HOUR, NOW, ROWS, refOf } from "./helpers/login-world.mjs";

// Issue #1778, REQ-LOGIN-LIMITS: a group that takes the login with the most room, its hours, and the reason a run keeps. The worker's own processor, stores
// and rules; the provider, its usage answers and the container are fakes.

const A = "claude-a", B = "claude-b", C = "claude-c";
const THIRD = { id: C, ...CLAUDE, root: "/opt/claude-c", digest: "c".repeat(64) };
const roomy = (more = {}) => ({ provider: "anthropic", logins: [A, B, C], prefer: "room", ...more });
/** A machine whose list has all three, `used` how full each login's five hours are, of a group that goes by room. */
async function claudes(used = {}, { group = roomy(), run = {}, ...more } = {}) {
	const w = await host({ rows: [...ROWS, THIRD], triggers: [entry({ onlyLogins: { anthropic: "team" }, ...run })], loginGroups: { team: group }, ...more });
	Object.assign(w.policy, { version: 2, next: { anthropic: { logins: [A, B, C], acceptsNextLoginTerms: true } } });
	Object.assign(w.used, used);
	return w;
}
const how = (out) => recordedLogins(out.records.at(-1).result.logins)[0].how;

test("a group says how it chooses, and anything nearly right is refused", () => {
	const load = (group) => validateLoginGroups({ team: group }).team;
	assert.deepEqual(load({ provider: "anthropic", logins: [A, B] }), { provider: "anthropic", logins: [A, B] }, "nothing is added to one that goes by its order");
	assert.equal(load(roomy()).prefer, "room");
	const night = { from: "22:00", to: "07:00", tz: "Europe/Amsterdam", days: ["mon", "tue"], first: B };
	assert.deepEqual(load(roomy({ hours: [night, { from: "07:00", to: "09:00", prefer: "order" }] })).hours, [night, { from: "07:00", to: "09:00", prefer: "order" }]);
	for (const [what, more, says] of [
		["another word", { prefer: "cheap" }, /prefer must be "room"/], ["its order said out loud", { prefer: "order" }, /or left out/], ["one login", { logins: [A] }, /nothing to compare/],
		["a provider that says nothing", { provider: "openai", logins: ["gpt-a", "gpt-b"] }, /does not say how much/], ["no hours in the list", { hours: [] }, /1 to 8/],
		["too many", { hours: Array.from({ length: LOGIN_GROUP_HOURS_MAX + 1 }, () => night) }, /1 to 8/], ["both", { hours: [{ ...night, prefer: "room" }] }, /not both/],
		["neither", { hours: [{ from: "22:00", to: "07:00" }] }, /not both/], ["a login that is not in it", { hours: [{ ...night, first: "claude-z" }] }, /own logins/],
		["a wrong time", { hours: [{ ...night, from: "25:00" }] }, /from/], ["a wrong zone", { hours: [{ ...night, tz: "Mars/Olympus" }] }, /tz/], ["a field nobody knows", { hours: [{ ...night, dateFrom: "2027-01-01" }] }, /nothing else/], ["one of the group", { always: true }, /nothing else/],
	]) assert.throws(() => load({ ...roomy(), ...more }), says, what);
	assert.throws(() => load({ provider: "openai", logins: ["gpt-a", "gpt-b"], hours: [{ from: "22:00", to: "07:00", prefer: "room" }] }), /does not say how much/, "for some hours no more than always");
	assert.equal(load({ provider: "openai", logins: ["gpt-a", "gpt-b"], hours: [{ from: "22:00", to: "07:00", first: "gpt-b" }] }).hours.length, 1);
});

test("the hours that are on decide, the first of them, and end when they do", () => {
	const at = (time) => Date.parse(`2026-12-30T${time}:00Z`), group = roomy({ hours: [{ from: "22:00", to: "07:00", first: C }, { from: "06:00", to: "09:00", prefer: "order" }] });
	assert.deepEqual(groupAt(group, at("23:00")), { logins: [C, A, B], by: "hours", until: Date.parse("2026-12-31T07:00:00Z") });
	assert.deepEqual([groupAt(group, at("06:30")).by, groupAt(group, at("08:00")).by, groupAt(group, at("09:00")).by, groupAt(group).by], ["hours", "order", "room", "room"]);
	const said = (automation, project = null, now = at("23:00")) => { const { logins, prefer } = chooseLogins({ automation, project, groups: { team: group }, now }); return [logins.anthropic, prefer.anthropic]; };
	const team = { onlyLogins: { anthropic: "team" } };
	assert.deepEqual(said(team), [C, "hours"]);
	assert.deepEqual(said(team, null, at("12:00")), [A, "room"]);
	assert.deepEqual(said({ ...team, logins: { anthropic: B } }, null, at("12:00")), [B, undefined], "a login that is named is no group's to choose");
	assert.deepEqual(said({}, { ...team, logins: { anthropic: B } }, at("12:00")), [B, undefined]);
	assert.deepEqual(said(null, team), [C, "hours"]);
	assert.deepEqual(said(team, { logins: { anthropic: A }, onlyLogins: { anthropic: true } }), [A, undefined], "its project leaves one, and nothing was chosen");
	assert.deepEqual(said({ logins: { anthropic: A }, allowed: { anthropic: [A, B] }, prefer: { anthropic: "room" } }), [A, "room"], "a child goes by room as its parent did");
});

test("how much is left is of the tightest limit, less what is kept back, and not known from an old or a missing reading", () => {
	const status = (rows, fresh = true) => ({ fresh, windows: rows.map(([usedPercent, resetAt = NOW + HOUR]) => ({ usedPercent, resetAt })) });
	for (const [what, args, want] of [
		["the tightest", [status([[20], [70]]), null], 30], ["less the reserve", [status([[20], [70]]), 80], 10], ["within the reserve", [status([[90]]), 80], 0], ["no reset said", [status([[40, null]]), null], 60],
		["old", [status([[20]], false), null], null], ["one not measured", [status([[20], [null]]), null], null], ["one began again since", [status([[20, NOW - 1]]), null], null], ["no limits", [status([]), null], null], ["nothing", [null, null], null],
	]) assert.equal(roomLeft(...args, NOW), want, what);
	const rows = (o) => new Map(Object.entries(o).map(([id, left]) => [id, left === "full" ? { state: "full" } : { state: "room", left }]));
	assert.deepEqual(byRoom([A, B, C], rows({ [A]: 10, [B]: "full", [C]: 40 })), [C, A, B]);
	assert.deepEqual(byRoom([A, B, C], rows({ [A]: 40, [B]: 40, [C]: 40 })), [A, B, C], "its order where they are the same");
	for (const other of [{ [A]: 10, [B]: null, [C]: 40 }, { [A]: "full", [B]: "full", [C]: "full" }, { [A]: 0, [B]: 0, [C]: "full" }]) assert.equal(byRoom([A, B, C], rows(other)), null, JSON.stringify(other));
});

test("new work starts on the login with the most room, and its run says so", async () => {
	const w = await claudes({ [A]: 60, [B]: 20, [C]: 40 });
	const out = await w.pickup("anthropic");
	assert.deepEqual(out.logins, [[B]], JSON.stringify([out.end, out.logs]));
	assert.deepEqual(how(out), { by: "room", passed: [{ id: A, why: "less-room" }, { id: C, why: "less-room" }] });
	const pin = await w.pinned();
	assert.deepEqual([pin.logins.anthropic, pin.chosen.anthropic, pin.prefer, pin.how.anthropic], [B, A, { anthropic: "room" }, how(out)]);
	// The week is what is tight, and not the five hours.
	const own = await claudes({ [A]: 5, [B]: 10, [C]: 10 });
	assert.deepEqual((await own.pickup("anthropic")).logins, [[A]]);
	assert.deepEqual((await own.pinned()).how.anthropic.by, "room");
	const full = await claudes({ [A]: 100, [B]: 90, [C]: 70 });
	const passed = await full.pickup("anthropic");
	assert.deepEqual([passed.logins, how(passed).passed.map(({ id, why }) => [id, why])], [[[C]], [[A, "full"], [B, "less-room"]]]);
	assert.ok(how(passed).passed[0].until > NOW, "and when that one comes free");
	// A reserve counts: B is within the part that is kept back, though less full than A was above.
	const kept = await claudes({ [A]: 75, [B]: 85, [C]: 85 }, { reserve: 80 });
	assert.deepEqual((await kept.pickup("anthropic")).logins, [[A]]);
});

test("without a comparable reading of each it goes by its order, and a group that goes by its order never asks", async () => {
	const w = await claudes({ [A]: 60, [B]: 20, [C]: 10 }, { signIn: [A, B] });
	const out = await w.pickup("anthropic");
	assert.deepEqual(out.logins, [[A]], "C is signed out, so nobody knows");
	assert.equal(how(out).by, "order");
	const order = await claudes({ [A]: 60, [B]: 20 }, { group: { provider: "anthropic", logins: [A, B, C] } });
	const plain = await order.pickup("anthropic");
	assert.deepEqual([plain.logins, how(plain), (await order.pinned()).prefer], [[[A]], undefined, {}]);
	const moved = await claudes({ [A]: 100, [B]: 20 }, { group: { provider: "anthropic", logins: [A, B, C] } });
	const next = await moved.pickup("anthropic");
	assert.deepEqual([next.logins, how(next).by, how(next).passed.map(({ id, why }) => [id, why])], [[[B]], "order", [[A, "full"]]]);
});

test("a group opens no login: only what the machine's list has, and its project allows, is compared", async () => {
	const w = await claudes({ [A]: 60, [B]: 50, [C]: 5 });
	w.policy.next.anthropic.logins = [A, B];
	assert.deepEqual((await w.pickup("anthropic")).logins, [[B]]);
	const off = await claudes({ [A]: 60, [B]: 5 });
	delete off.policy.next;
	assert.deepEqual((await off.pickup("anthropic")).logins, [[A]], "no list, so nothing moves");
	const held = await claudes({ [A]: 60, [B]: 50, [C]: 5 }, { projects: [heldTo({ anthropic: "two" })], loginGroups: { team: roomy(), two: { provider: "anthropic", logins: [B, A] } } });
	const out = await held.pickup("anthropic");
	assert.deepEqual(out.logins, [[B]]);
	assert.deepEqual(how(out).passed, [{ id: A, why: "less-room" }, { id: C, why: "not-allowed" }]);
	const named = await claudes({ [A]: 60, [B]: 5 }, { run: { logins: { anthropic: A }, onlyLogins: undefined }, projects: [heldTo({ anthropic: "team" })] });
	{ const got = await named.pickup("anthropic"); assert.deepEqual(got.logins, [[A]], `its automation names one itself ${JSON.stringify([got.end, got.logs])}`); }
});

test("a job stays where its first container was asked for, and one that waits keeps its login while that has room", async () => {
	const w = await claudes({ [A]: 60, [B]: 20, [C]: 40 });
	let n = 0;
	const out = await w.pickup("anthropic", { container: async () => { n += 1; if (n > 1) return done(); Object.assign(w.used, { [A]: 1, [B]: 45, [C]: 1 }); w.clock.at += 10 * 60_000; return boom(); } });
	assert.deepEqual(out.logins, [[B], [B]], "a second try");
	const stands = (left) => async (_provider, id) => ({ state: left[id] === 0 ? "full" : "room", left: left[id], until: null });
	const asks = (left, keeps) => nextLogins({ logins: { anthropic: A }, lists: { anthropic: { logins: [A, B, C] } }, prefer: { anthropic: "room" }, keeps, providers: ["anthropic"], stands: stands(left), again: keeps ? ["anthropic"] : [] });
	assert.equal((await asks({ [A]: 10, [B]: 30, [C]: 31 }, { anthropic: B })).moved.anthropic.to, B, "two that are close take no turns");
	assert.equal((await asks({ [A]: 10, [B]: 0, [C]: 31 }, { anthropic: B })).moved.anthropic.to, C);
	assert.equal((await asks({ [A]: 90, [B]: 0, [C]: 31 }, { anthropic: B })).moved.anthropic.to, A, "back on its own, and written down");
});

test("the hours of a group put its login first, and what a run chains goes by room as it did", async () => {
	const time = (ms) => new Date(ms).toISOString().slice(11, 16), now = { from: time(NOW - HOUR), to: time(NOW + HOUR) };
	const w = await claudes({ [A]: 10, [B]: 60 }, { group: roomy({ hours: [{ ...now, first: B }] }) });
	const out = await w.pickup("anthropic");
	assert.deepEqual([out.logins, how(out)], [[[B]], { by: "hours", passed: [] }]);
	const full = await claudes({ [A]: 10, [B]: 100 }, { group: roomy({ hours: [{ ...now, first: B }] }) });
	const next = await full.pickup("anthropic");
	assert.deepEqual([next.logins, how(next).by, how(next).passed[0].why], [[[A]], "order", "full"], "the hours put another one first");
	const parent = await claudes({ [A]: 60, [B]: 20, [C]: 40 });
	await parent.pickup("anthropic");
	Object.assign(parent.used, { [B]: 90, [C]: 5 });
	parent.clock.at += 10 * 60_000;
	const child = await parent.pickup("anthropic", { id: "child", data: { trigger: undefined, parentJobId: "gh-1", loginsAsked: { anthropic: A } } });
	assert.deepEqual([child.logins, how(child).by], [[[C]], "room"]);
});

test("a reason is ids and words of a closed list, and a pin or a record with another one is not read as one", () => {
	const good = { by: "room", passed: [{ id: A, why: "full", until: NOW }, { id: C, why: "not-allowed" }] };
	assert.deepEqual(parseHow(good), good);
	assert.deepEqual(parseHow({ ...good, note: "x", passed: [{ ...good.passed[0], note: "someone@example.com" }] }), { by: "room", passed: [good.passed[0]] }, "rebuilt");
	for (const bad of [null, {}, { ...good, by: "whim" }, { by: "room" }, { by: "room", passed: [{ id: "someone@example.com", why: "full" }] }, { by: "room", passed: [{ id: A, why: "it said no" }] }, { by: "room", passed: [{ id: A, why: "full", until: "soon" }] }, { by: "room", passed: Array.from({ length: 17 }, () => good.passed[1]) }]) assert.equal(parseHow(bad), null, JSON.stringify(bad));
	const row = { provider: "anthropic", id: B, why: "next" };
	assert.deepEqual(recordedLogins([{ ...row, how: good }]), [{ ...row, how: good }]);
	assert.deepEqual(recordedLogins([{ ...row, how: { by: "whim" } }]), [row], "who paid stays");
	assert.ok(Object.isFrozen(LOGIN_PASSED) && typeof parseLoginPin === "function");
});

test("a wait and a run have the same words for why it is no other login", () => {
	assert.deepEqual([...DEFER_PASSED_WHYS], [...LOGIN_PASSED]);
});

const clockOf = (ms) => new Date(ms).toISOString().slice(11, 16);
const child = { trigger: undefined, parentJobId: "gh-1", loginsAsked: { anthropic: A } };
const POOL = [refOf("anthropic"), "anthropic/claude-sonnet-5-5"];
const pooled = { data: { provider: undefined, model: undefined, models: POOL, modelSelection: { strategy: "random", candidates: POOL }, modelSelectionGeneration: "12345678-1234-4234-8234-123456789abc" }, deps: { randomInt: (n) => n - 1, checkFailoverCandidate: async () => null } };

test("what a run chains stays on the login its automation named, whatever group a project has", async () => {
	const named = { run: { logins: { anthropic: A }, onlyLogins: undefined } };
	const w = await claudes({ [A]: 60, [B]: 5, [C]: 40 }, { ...named, projects: [inProject()] });
	assert.deepEqual((await w.pickup("anthropic")).logins, [[A]]);
	w.projects = [heldTo({ anthropic: "team" })];
	assert.deepEqual((await w.pickup("anthropic", { id: "child", data: child })).logins, [[A]], "its project got a group since");
	const x = await claudes({ [A]: 60, [B]: 5, [C]: 40 }, { ...named, projects: [{ ...heldTo({ anthropic: "team" }), id: "other", members: ["github:org/other"] }] });
	await x.pickup("anthropic");
	assert.deepEqual((await x.pickup("anthropic", { id: "child", data: { ...child, repo: "org/other" } })).logins, [[A]], "in a repository of another project");
	const said = (automation) => chooseLogins({ automation, project: { onlyLogins: { anthropic: "team" } }, groups: { team: roomy() } }).prefer;
	assert.deepEqual([said({ logins: { anthropic: A }, allowed: {} }), said({ logins: { anthropic: A }, allowed: { anthropic: [A, B] }, prefer: { anthropic: "room" } })], [{}, { anthropic: "room" }]);
});

test("a pool that drew and waits draws again when the hours of its group turn, and is not ended by the clock", async () => {
	const night = { from: clockOf(NOW + HOUR), to: clockOf(NOW + 3 * HOUR), first: C };
	const w = await claudes({ [A]: 85, [B]: 10, [C]: 10 }, { reserve: 80, group: { provider: "anthropic", logins: [A, B, C], hours: [night] } });
	delete w.policy.next;
	const held = await w.pickup("anthropic", pooled);
	assert.deepEqual([held.end?.name, held.deferred.why, held.deferred.connection], ["DelayedError", "subscription-reserve", A]);
	w.clock.at += HOUR + 60_000;
	const out = await w.pickup("anthropic", pooled);
	assert.deepEqual([out.logins, how(out)], [[[C]], { by: "hours", passed: [] }], JSON.stringify([out.end, out.logs]));
	// The same where the list had moved it for room before, and its container was never asked for.
	const moved = await claudes({ [A]: 50, [B]: 10, [C]: 50 }, { group: roomy({ hours: [night] }) });
	await moved.pickup("anthropic", { ...pooled, deps: { ...pooled.deps, imagePreflight: async () => { throw new Error("not now"); } }, attempts: 1 });
	assert.equal((await moved.pinned()).logins.anthropic, B);
	moved.clock.at += HOUR + 60_000;
	const next = await moved.pickup("anthropic", pooled);
	assert.deepEqual(next.logins, [[C]], JSON.stringify([next.end, next.logs]));
});

test("a draw nothing ran on keeps no job from the next login, whichever hours it was made in", async () => {
	const fails = { ...pooled, deps: { ...pooled.deps, imagePreflight: async () => { throw new Error("not now"); } }, attempts: 1 }, order = (hours) => ({ provider: "anthropic", logins: [A, B, C], hours: [hours] });
	for (const group of [order({ from: clockOf(NOW - HOUR), to: clockOf(NOW + HOUR), first: C }), roomy({ hours: [{ from: clockOf(NOW - HOUR), to: clockOf(NOW + HOUR), first: C }] })]) {
		const w = await claudes({ [A]: 100, [B]: 10, [C]: 10 }, { group });
		await w.pickup("anthropic", fails);
		w.clock.at += HOUR + 60_000;
		const out = await w.pickup("anthropic", pooled);
		assert.deepEqual(out.logins, [[B]], JSON.stringify([group.prefer, out.end, out.deferred, out.logs]));
	}
	// The other way round: drawn on the first, and the one the hours put first now is full.
	const x = await claudes({ [A]: 10, [B]: 10, [C]: 100 }, { group: order({ from: clockOf(NOW + HOUR), to: clockOf(NOW + 3 * HOUR), first: C }) });
	await x.pickup("anthropic", fails);
	x.clock.at += HOUR + 60_000;
	assert.deepEqual((await x.pickup("anthropic", pooled)).logins, [[A]]);
	// Which login a draw is on can't be read for a moment: nothing starts, and the next look has it on the one with room.
	const z = await claudes({ [A]: 100, [B]: 10, [C]: 10 }, { group: order({ from: clockOf(NOW - HOUR), to: clockOf(NOW + HOUR), first: C }) });
	await z.pickup("anthropic", fails);
	z.clock.at += HOUR + 60_000;
	const reads = z.runtime.inspectPolicy;
	z.runtime.inspectPolicy = async () => ({ ok: false, reason: "auth-store-unavailable", unavailable: true });
	const waits = await z.pickup("anthropic", pooled);
	assert.deepEqual([waits.logins, waits.end?.reason], [[], "container-never-started"], JSON.stringify([waits.end, waits.logs]));
	z.runtime.inspectPolicy = reads; z.clock.at += 60_000;
	assert.deepEqual((await z.pickup("anthropic", pooled)).logins, [[B]]);
	// And where no hours turned: the draw is given up and made again there, as in a group without hours (issue #1751).
	const y = await claudes({ [A]: 10, [B]: 10, [C]: 10 }, { group: order({ from: clockOf(NOW + 5 * HOUR), to: clockOf(NOW + 6 * HOUR), first: C }) });
	await y.pickup("anthropic", fails);
	y.used[A] = 100; y.clock.at += 6 * 60_000;
	const goes = await y.pickup("anthropic", pooled);
	assert.deepEqual(goes.logins, [[B]], JSON.stringify([goes.end, goes.logs]));
});

test("a job that waits for a full login looks again when the hours of its group turn", async () => {
	const w = await claudes({ [A]: 100 }, { group: { provider: "anthropic", logins: [A, B, C], hours: [{ from: clockOf(NOW + HOUR), to: clockOf(NOW + 3 * HOUR), first: C }] } });
	delete w.policy.next;
	const out = await w.pickup("anthropic");
	assert.deepEqual([out.deferred.why, out.deferred.connection], ["subscription-quota", A]);
	assert.ok(out.deferred.until <= NOW + HOUR + 60_000 && out.deferred.resetAt > out.deferred.until, JSON.stringify(out.deferred));
	const group = roomy({ hours: [{ from: "22:00", to: "07:00", first: C }] }), at = (time) => Date.parse(`2026-12-30T${time}:00Z`), turns = (time) => chooseLogins({ automation: { onlyLogins: { anthropic: "team" } }, groups: { team: group }, now: at(time) }).turnsAt;
	assert.deepEqual([turns("12:00"), turns("23:00")], [at("22:00"), Date.parse("2026-12-31T07:00:00Z")]);
	assert.equal(Object.hasOwn(chooseLogins({ automation: { onlyLogins: { anthropic: "team" } }, groups: { team: roomy() }, now: at("12:00") }), "turnsAt"), false);
});

test("a login its provider just refused for this model has no room, and one that is moved there does not stay", async () => {
	const cool = (w, id, refs) => { for (const ref of refs) w.redis.store.set(loginCooldownsKey(ref), new Map([[id, JSON.stringify({ kind: "rate-limited", until: NOW + 3 * HOUR })]])); };
	const w = await claudes({ [A]: 60, [B]: 20, [C]: 40 });
	cool(w, B, [refOf("anthropic")]);
	const out = await w.pickup("anthropic");
	assert.deepEqual([out.logins, how(out)], [[[C]], { by: "room", passed: [{ id: A, why: "less-room" }, { id: B, why: "cooling" }] }], JSON.stringify([out.end, out.logs]));
	const pool = await claudes({ [A]: 60, [B]: 20, [C]: 40 });
	cool(pool, B, [POOL[0]]);
	assert.deepEqual((await pool.pickup("anthropic", pooled)).logins, [[B]], "one of its models is free there");
});

test("each other login is said to be what it is: as much, later in the order, signed out, or on no list", async () => {
	const why = (out) => how(out).passed.map((one) => [one.id, one.why]);
	const keptOn = async (left) => (await nextLogins({ logins: { anthropic: A }, lists: { anthropic: { logins: [A, B] } }, prefer: { anthropic: "room" }, keeps: { anthropic: B }, providers: ["anthropic"], again: ["anthropic"], stands: async (_, id) => ({ state: "room", left: left[id] }) })).how.anthropic;
	assert.deepEqual([await keptOn({ [A]: 40, [B]: 40 }), (await keptOn({ [A]: 30, [B]: 40 })).by], [{ by: "kept", passed: [] }, "room"], "one it is kept on is not said to come before one that has as much");
	const tie = await (await claudes({ [A]: 40, [B]: 40, [C]: 60 })).pickup("anthropic");
	assert.deepEqual([tie.logins, how(tie).by, why(tie)], [[[A]], "room", [[B, "as-much"], [C, "less-room"]]]);
	const out = await (await claudes({ [A]: 60, [B]: 20 }, { signIn: [A, B] })).pickup("anthropic");
	assert.deepEqual([out.logins, how(out).by, why(out)], [[[A]], "order", [[B, "later"], [C, "signed-out"]]], "B did say how much it has");
	const none = await claudes({ [A]: 60, [B]: 20 });
	delete none.policy.next;
	const alone = await none.pickup("anthropic");
	assert.deepEqual([alone.logins, how(alone)], [[[A]], { by: "order", passed: [{ id: B, why: "not-listed" }, { id: C, why: "not-listed" }] }]);
	const stands = (left) => async (_provider, id) => ({ state: "room", left: left[id], until: null });
	const kept = await nextLogins({ logins: { anthropic: A }, lists: { anthropic: { logins: [A, B, C] } }, prefer: { anthropic: "room" }, keeps: { anthropic: B }, providers: ["anthropic"], stands: stands({ [A]: 10, [B]: 3, [C]: 95 }), again: ["anthropic"] });
	assert.deepEqual([kept.moved.anthropic.to, kept.how.anthropic], [B, { by: "kept", passed: [] }]);
});

test("a job that started and waits again says nothing of the logins that were full at its start", async () => {
	const w = await claudes({ [A]: 100, [B]: 20, [C]: 100 });
	const first = await w.pickup("anthropic", { container: async () => { w.used[B] = 100; w.used[A] = 1; w.used[C] = 1; w.clock.at += 10 * 60_000; return boom(); } });
	assert.deepEqual(first.logins, [[B]]);
	assert.deepEqual([first.deferred.why, first.deferred.connection, first.deferred.passed ?? null], ["subscription-quota", B, null], JSON.stringify(first.deferred));
});

test("a time no page can say is in no reason, and there are never more than a pin takes", async () => {
	assert.equal(parseHow({ by: "order", passed: [{ id: A, why: "full", until: Number.MAX_SAFE_INTEGER }] }), null);
	const ids = Array.from({ length: 30 }, (_, i) => `claude-${i}`), stands = async (_provider, id) => (id === ids[0] ? { state: "room", left: 50 } : { state: "full", until: Number.MAX_SAFE_INTEGER });
	const { how: said } = await nextLogins({ logins: { anthropic: ids[0] }, lists: { anthropic: { logins: ids } }, prefer: { anthropic: "room" }, providers: ["anthropic"], stands });
	assert.ok(parseHow(said.anthropic) !== null && said.anthropic.passed.length === 16);
});

test("a job that may use what is kept back compares every login by all it has left", async () => {
	const w = await claudes({ [A]: 90, [B]: 75, [C]: 79 }, { reserve: 80 });
	const { makeSubscriptionRuntime } = await import("../src/subscription-runtime.mjs"), row = (id) => w.policy.connections.find((one) => one.id === id);
	const granted = makeSubscriptionRuntime({ auth: w.auth, quota: w.quota, now: () => w.clock.at, quotaReservePercent: 80, reserveGranted: async () => true, lookup: (provider) => API[provider], packageRootFor: (_adapter, id) => ({ root: row(id).root, digest: row(id).digest }) });
	for (const id of [A, B, C]) await granted.usage(id);
	const refs = [refOf("anthropic")], base = { provider: "anthropic", model: refs[0].split("/")[1], models: refs }, asked = { mains: new Map([["anthropic", refs]]), aux: new Map() };
	const left = [];
	for (const id of [A, B, C]) left.push((await loginStands(base, "anthropic", id, { ...asked, check: (job) => granted.check(job) })).left);
	assert.deepEqual(left, [10, 25, 21]);
});

test("who asks for a move is told apart by the source it gets back: the very same where no login moved (issues #1751 and #1778)", async () => {
	const full = { ok: false, wait: "subscription-quota", status: { state: "exhausted", until: NOW + HOUR } }, room = { ok: true, managed: [{ provider: "anthropic" }] };
	const asked = { base: { provider: "anthropic", model: "claude-fable-5-2" }, asked: { mains: new Map([["anthropic", ["anthropic/claude-fable-5-2", "anthropic/claude-opus-5-6"]]]), aux: new Map() } };
	const next = (fullOn) => makeNextLogins({ lists: async () => ({ anthropic: { logins: [A, B] } }), keeps: async () => true, ownerOf: async () => "mini1", readUsage: async () => true, write: async () => {},
		check: async (one) => (one.model === "claude-fable-5-2" && fullOn.includes(one.logins.anthropic) ? full : room) });
	const job = { id: "gh-1", data: {}, attemptsMade: 0 }, source = { logins: { anthropic: A }, why: {}, allowed: { anthropic: [A, B] }, how: {} };
	assert.equal(await next([A, B]).beforePaid(job, source, asked), source, "each is full for it: it stays, and is not taken up again for nothing");
	assert.equal(await next([]).beforePaid(job, source, asked), source);
	const moved = await next([A]).beforePaid(job, source, asked);
	assert.deepEqual([moved.logins.anthropic, moved.moved.anthropic.part], [B, true]);
	const back = await next([A]).putBack(job, moved);
	assert.equal(back.logins.anthropic, A);
	assert.equal(await next([A]).putBack(job, back), back, "and one that is back already is not put back again");
});
