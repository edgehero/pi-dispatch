// Issue #1241: what `pi-dispatch status` and doctor say of a council that may decide (council-status.mjs), each reason it is in shadow all the same in its own words.
import assert from "node:assert/strict";
import { test } from "node:test";
import { councilDecideKey, councilOf, makeCouncilSwitches } from "../src/council-decide.mjs";
import { COUNCIL_SHADOW_WHY, councilCapChecks, councilChecks, councilsThatNeverStart, readCouncilStatus } from "../src/council-status.mjs";
import { fakeCouncilRedis } from "./helpers/council-redis.mjs";
import { hex, NOW, settingsOf } from "./helpers/council-world.mjs";

const project = (over = {}) => ({ id: "api", members: ["github:acme/api"], council: settingsOf({ mode: "decide" }), ...over });
async function world() {
	const redis = fakeCouncilRedis();
	const switches = makeCouncilSwitches({ redis, now: () => NOW });
	const records = Array.from({ length: 10 }, (_, i) => ({ id: hex(`r${i}`), at: NOW - i, ...councilOf(project()), settles: true, look: true, outcomes: ["would-settle"], person: { agreed: true } }));
	assert.equal((await switches.open({ project: project(), records, by: "ops", uncapped: [] })).ok, true);
	const read = (projects = [project()]) => readCouncilStatus({ redis, projects, now: () => NOW });
	return { redis, switches, read, miss: (id) => switches.count({ project: "api", id: hex(id), at: NOW + 1, agreed: false, ...councilOf(project()) }) };
}

test("one row for each council its file lets decide: that it does, or the one reason it does not", async () => {
	const w = await world();
	assert.deepEqual(await w.read([project(), { id: "web", members: ["github:acme/web"], council: settingsOf({ mode: "shadow" }) }, { id: "docs", members: [] }]), [{ project: "api", now: "decide", why: null, lately: 0, of: 10 }], "a council in shadow by its file is none of these");
	const why = async (projects) => (await w.read(projects))[0].why;
	assert.equal(await why([project({ members: ["github:acme/api", "github:acme/web"] })]), "changed");
	const copy = w.redis.strings.get(councilDecideKey("api"));
	await w.miss("m1");
	await w.miss("m2");
	assert.equal(await why(), "off");
	w.redis.strings.set(councilDecideKey("api"), copy);
	assert.equal(await why(), "older");
	w.redis.strings.set(councilDecideKey("api"), JSON.stringify({ v: 9 }));
	assert.equal(await why(), "newer");
	w.redis.get = w.redis.mget = w.redis.eval = async () => { throw new Error("down"); };
	assert.deepEqual(await w.read(), [{ project: "api", now: "shadow", why: "unread", lately: null, of: 10 }], "what nobody could read is shadow, and said");
});

test("a council that its own cap never lets start is said, in shadow as well, with the amount it needs; one nobody can price is not", async () => {
	const member = (role, model) => ({ role, model });
	const large = [member("risk", "anthropic/claude-opus-5-5"), member("cost", "openai/gpt-5.2")];
	const small = [member("risk", "anthropic/claude-haiku-5-5"), member("cost", "google/gemini-3.8-flash")];
	const of = (id, over) => ({ id, members: [], council: settingsOf({ mode: "shadow", maxCostUsd: "0.30", ...over }) });
	const got = await councilsThatNeverStart([of("large", { members: large }), of("small", { members: small }), of("advise", { members: large, mode: "advise", maxCostUsd: "0.10" }), of("advised", { members: large, mode: "advise" }), of("off", { members: large, mode: "off" }), of("enough", { members: large, maxCostUsd: "1.25" }), { id: "none", members: [] }, of("unknown", { members: [member("a", "nobody/knows"), member("b", "anthropic/claude-opus-5-5")] })], null);
	assert.deepEqual(got.map(({ project, mode, capUsd }) => [project, mode, capUsd]), [["large", "shadow", "0.30"], ["advise", "advise", "0.10"]], "an advice asks no member anything before it votes, so it starts on less");
	// The amount named is one it starts on, and a cent less is not.
	const need = got[0].needsUsd;
	assert.match(need, /^0\.\d\d$/);
	const less = (Number(need) - 0.01).toFixed(2);
	assert.deepEqual((await councilsThatNeverStart([of("at", { members: large, maxCostUsd: need }), of("under", { members: large, maxCostUsd: less })], null)).map(({ project }) => project), ["under"]);
	const [line] = councilCapChecks(got);
	assert.deepEqual([line.ok, line.warn], [false, true]);
	assert.ok(line.label.startsWith(`Project large's council never starts: its cap is $0.30, and its models need $${need} before the first vote.`) && line.fix.includes(`at least ${need}`), line.label);
});

test("doctor's lines: fine where it decides or nobody switched it on, a warning with what to do for everything else, and one for a run with no dollar cap", () => {
	const row = (over) => ({ project: "api", now: "shadow", why: "off", lately: 0, of: 10, ...over });
	const [decides] = councilChecks([row({ now: "decide", why: null, lately: 3 })]);
	assert.deepEqual(decides, { ok: true, label: "Project api's council decides: it settled 3 of the 10 requests it may settle in 24 hours" });
	assert.match(councilChecks([row({ now: "decide", why: null, lately: 10 })])[0].label, /it settled 10 of the 10 requests it may settle in 24 hours, so the next ones come to you$/);
	for (const why of Object.keys(COUNCIL_SHADOW_WHY)) {
		const [check] = councilChecks([row({ why })]);
		assert.match(check.label, /^Project api's council is in shadow, so every request comes to you, although its file lets it decide: /);
		assert.deepEqual([check.ok, check.warn, typeof check.fix], why === "off" ? [true, undefined, "undefined"] : [false, true, "string"], why);
	}
	const [, uncapped] = councilChecks([row()], { uncapped: [2, 5] });
	assert.match(uncapped.label, /^Triggers 2, 5 ask questions a council could answer, and a run may go on there at no dollar cap/);
	assert.match(uncapped.fix, /run\.maxCostUsd.*PI_MAX_COST_USD.*run\.council: false/);
	assert.deepEqual([councilChecks([], { uncapped: [2] }), councilChecks([row()], { uncapped: null }).length], [[], 1], "nothing where no council may decide, and nothing nobody could read");
});
