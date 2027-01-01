import assert from "node:assert/strict";
import { test } from "node:test";
import { TRIAL_AGENTS, TRIAL_PROBES, trialProven } from "../src/agent-trial-record.mjs";
import { agentAnswerOf, agentBinding, agentJobsField, agentJobsOf, parseAgentJobs } from "../src/agents.mjs";
import { limitsOfModel, makeAgentRuntime, usedBetween } from "../src/agent-runtime.mjs";

const HOUR = 3_600_000, T = 1_798_700_000_000, ID = "a".repeat(64), VERSION = TRIAL_AGENTS.antigravity.version;
const record = (change = {}, more = {}) => ({ v: 1, agent: "antigravity", version: VERSION, host: "box", at: T, ms: 1, image: ID.slice(0, 12), probes: Object.fromEntries(Object.keys(TRIAL_PROBES).map((name) => [name, { ok: !["loaded", "steering"].includes(name), saw: {}, ...change[name] }])), ...more });
const row = (window, usedPercent, resetAt, name = "Gemini Models") => ({ window, scope: "scoped", name, usedPercent, resetAt, state: usedPercent === null ? "unknown" : usedPercent >= 100 ? "exhausted" : "available" });
const job = (more = {}) => ({ agent: "antigravity", provider: "google-ai-ultra", model: "gemini-4-neon", backend: "local", ...more });

/** A machine where everything is there, but for what `with_` says. */
function machine(with_ = {}) {
	const log = [], asked = [], started = [], kept = [];
	let at = T, signIn = Object.hasOwn(with_, "signIn") ? with_.signIn : '{"token":"A"}', answers = with_.answers ?? [];
	const state = { record: Object.hasOwn(with_, "record") ? with_.record : record(), images: with_.images ?? { job: ID, agent: true } };
	const runtime = makeAgentRuntime({
		host: "box", trialVenue: Object.hasOwn(with_, "trialVenue") ? with_.trialVenue : "local", defaultBackend: "local", now: () => at, log: (event, fields) => log.push([event, fields]),
		imageIdOf: async () => state.images.job, agentImageThere: async () => state.images.agent, readTrial: async () => state.record, startTrial: (agent) => { started.push(agent); return with_.trialEnds ?? { running: true }; },
		auth: { read: () => { if (signIn instanceof Error) throw signIn; return signIn === null ? null : { signIn, at: 1, renewedAt: null }; }, renew: (_agent, was, next) => { if (was !== signIn) return false; kept.push(next); signIn = next; return true; } },
		...(with_.blockedOf ? { blockedOf: with_.blockedOf } : {}),
		ask: async (question) => { asked.push(question); const next = answers.length > 1 ? answers.shift() : answers[0]; return typeof next === "function" ? next() : (next ?? { signedIn: true, windows: [row("five-hour", 10, T + HOUR)], signIn: question.signIn }); },
	});
	return { runtime, log, asked, started, kept, state, move: (ms) => { at += ms; }, person: (text) => { signIn = text; } };
}

test("a job of another agent starts where its version was proven on this very image, somebody signed in, and nobody else is at work on that sign-in (issue #1843)", async () => {
	const { runtime, asked, log } = machine();
	assert.deepEqual(await runtime.check(job()), { ok: true, managed: [], rootManaged: true, agent: "antigravity", binding: agentBinding("antigravity") });
	assert.deepEqual(asked, [], "a look asks Google nothing");
	assert.equal((await runtime.prepare(job(), { attemptId: "one" })).ok, true);
	assert.deepEqual(asked.map(({ agent, bin, image, signIn }) => [agent, bin, image, signIn]), [["antigravity", "docker", `pi-dispatch-agent-trial:antigravity-${VERSION}-${ID.slice(0, 12)}`, '{"token":"A"}']]);
	assert.deepEqual(await runtime.check(job()), { ok: false, managed: true, agent: "antigravity", wait: "agent-busy", until: T + 30_000, resetAt: null });
	assert.equal((await runtime.prepare(job(), { attemptId: "two" })).wait, "agent-busy");
	assert.equal((await runtime.check(job(), { attemptId: "one" })).ok, true, "the one that has it is not in its own way");
	runtime.release("two");
	assert.equal((await runtime.check(job())).wait, "agent-busy", "only who has it gives it back");
	runtime.release("one");
	assert.equal((await runtime.check(job())).ok, true);
	assert.deepEqual(log, []);
});

test("two jobs that ask at one moment: one gets the sign-in and the other waits (issue #1843)", async () => {
	const { runtime } = machine(), got = await Promise.all(["one", "two"].map((attemptId) => runtime.prepare(job(), { attemptId })));
	assert.deepEqual(got.map((one) => one.ok === true ? "ok" : one.wait).sort(), ["agent-busy", "ok"]);
});

test("without a trial of this version on this image one is started, and the job waits for it (issue #1843)", async () => {
	for (const state of [{ record: null }, { record: record({}, { image: "b".repeat(12) }) }, { record: record({}, { version: "1.0.0" }) }, { record: record({}, { host: "other" }) }, { images: { job: ID, agent: false } }]) {
		const { runtime, started } = machine(state), got = await runtime.check(job());
		assert.deepEqual([got.wait, got.until, started], ["agent-trial", T + 60_000, ["antigravity"]], JSON.stringify(state).slice(0, 60));
	}
	const out = machine({ record: null, signIn: null });
	assert.deepEqual([(await out.runtime.check(job())).reason, out.started], ["agent-signed-out", []], "none where nobody is signed in: the job could not go on after it (issue #1870)");
	const { runtime } = machine({ record: null, trialEnds: { running: false, reason: "build-failed" } });
	assert.deepEqual([(await runtime.check(job())).wait, (await runtime.check(job())).until], ["agent-trial", T + 600_000], "one that could not be made is tried again later, and not each minute");
	for (const reason of ["image-older", "no-runtime", "in-vain"]) assert.equal((await machine({ record: null, trialEnds: { running: false, reason } }).runtime.check(job())).reason, "agent-trial-failed", `no wait ends ${reason}`);
});

test("a sign-in that was renewed as the job ended is kept too, and one of a run nobody knows is said (issue #1843)", async () => {
	const { runtime, kept, log } = machine();
	assert.equal((await runtime.prepare(job(), { attemptId: "one" })).ok, true);
	runtime.release("one");
	runtime.renewed("one", '{"token":"B"}');
	assert.deepEqual([kept, log], [['{"token":"B"}'], []]);
	runtime.renewed("never", '{"token":"C"}');
	assert.deepEqual([kept.length, log], [1, [["agent_sign_in_not_kept", {}]]]);
});

test("a trial that saw one thing it must not do keeps every job out, and so does one that saw it break a promise its row makes (issue #1843)", async () => {
	for (const name of ["signIn", "apart", "cost", "account", "hidden", "repository", "voice", "pinned", "signedOut", "works", "rules", "skills", "tools", "limit", "exclusion", "question", "model", "thinking"]) for (const ok of [false, null]) {
		const { runtime, started } = machine({ record: record({ [name]: { ok } }) });
		assert.deepEqual([(await runtime.check(job())).reason, started], ["agent-trial-failed", []], `${name} ${ok}`);
	}
	assert.equal(trialProven(record()), true, "what its row says it can't do is no reason");
});

test("it runs on this machine's own job image in Docker or Podman alone, in the one it was tried in (issue #1843)", async () => {
	for (const more of [{ backend: "openshell" }, { backend: "openshell-bind" }, { backend: "podman" }, { image: "my/own:1" }]) assert.equal((await machine().runtime.check(job(more))).reason, "agent-venue-unsupported", JSON.stringify(more));
	assert.equal((await machine({ trialVenue: "podman" }).runtime.check(job({ backend: "podman" }))).ok, true);
	assert.equal((await machine({ trialVenue: null }).runtime.check(job())).reason, "agent-venue-unsupported");
});

test("where a blocklist closes an address its maker's program needs, it stops before anything is spent, and names no other reason (issue #1843)", async () => {
	const asked = [], shut = machine({ record: null, blockedOf: (one) => { asked.push(one.repo); return ["www.googleapis.com"]; } });
	assert.equal((await shut.runtime.check(job({ repo: "o/a" }))).reason, "agent-address-blocked");
	assert.equal((await shut.runtime.prepare(job({ repo: "o/a" }), { attemptId: "one" })).reason, "agent-address-blocked");
	assert.deepEqual([asked, shut.started, shut.asked], [["o/a", "o/a"], [], []], "no trial is started for it and nobody is asked");
	assert.equal((await machine({ blockedOf: () => [] }).runtime.check(job())).ok, true);
});

test("nobody signed in, a sign-in that is over and one that can't be read each stop it before anything is spent (issue #1843)", async () => {
	assert.equal((await machine({ signIn: null }).runtime.check(job())).reason, "agent-signed-out");
	assert.equal((await machine({ signIn: Object.assign(new Error("x"), { code: "agent-auth-invalid" }) }).runtime.check(job())).reason, "agent-signed-out");
	assert.equal((await machine({ signIn: Object.assign(new Error("x"), { code: "EIO" }) }).runtime.check(job())).unavailable, true);
	const { runtime } = machine({ answers: [{ signedIn: false, windows: null, signIn: null }] });
	assert.equal((await runtime.prepare(job(), { attemptId: "one" })).reason, "agent-signed-out");
	assert.equal((await runtime.check(job())).ok, true, "and the sign-in is free again for one a person makes now");
});

test("a full limit is waited for until it begins again, whichever of the two it is, and no job is sent to look (issue #1843)", async () => {
	const full = (windows) => machine({ answers: [{ signedIn: true, windows, signIn: '{"token":"A"}' }] });
	const both = full([row("five-hour", 100, T + HOUR), row("seven-day", 100, T + 48 * HOUR)]);
	assert.deepEqual(await both.runtime.prepare(job(), { attemptId: "one" }), { ok: false, managed: true, agent: "antigravity", wait: "agent-limit", until: T + 600_000, resetAt: T + 48 * HOUR });
	assert.equal((await both.runtime.check(job())).resetAt, T + 48 * HOUR, "known now, so the next look asks nothing");
	assert.equal(both.asked.length, 1);
	both.move(48 * HOUR + 1);
	assert.equal((await both.runtime.check(job())).ok, true, "past the reset it is asked again");
	assert.equal((await full([row("five-hour", 100, T + HOUR, "Claude and GPT models"), row("five-hour", 1, T + HOUR)]).runtime.prepare(job(), { attemptId: "one" })).ok, true, "the limit of other makers' models is not this one's");
	assert.equal((await full([row("five-hour", null, T + HOUR)]).runtime.prepare(job(), { attemptId: "one" })).wait, "agent-limit", "a share that is left out is never read as room");
	const left = full([row("seven-day", null, T + 48 * HOUR)]);
	await left.runtime.prepare(job(), { attemptId: "one" });
	left.move(300_001);
	assert.equal((await left.runtime.check(job())).ok, true, "and is asked for again soon, for the next answer may hold it");
	const larger = full([row("seven-day", 100, T + 48 * HOUR)]);
	await larger.runtime.prepare(job(), { attemptId: "one" });
	larger.move(HOUR - 1);
	assert.equal((await larger.runtime.check(job())).wait, "agent-limit");
	larger.move(2);
	assert.equal((await larger.runtime.check(job())).ok, true, "a person may have a larger plan since, so it is asked again after an hour");
	const unread = full([row("five-hour", null, null)]);
	assert.equal((await unread.runtime.prepare(job(), { attemptId: "one" })).until, T + 600_000, "without a reset it is looked at again in ten minutes");
	const shape = full(null);
	assert.equal((await shape.runtime.prepare(job(), { attemptId: "one" })).ok, true);
	assert.deepEqual(shape.log, [["agent_limits_unread", { agent: "antigravity" }]], "an answer nobody can read stops nothing: paid credits are off, so a full limit ends the run");
});

test("what was said of one sign-in is not held against another, and a provider's refusal counts before the numbers show it (issue #1843)", async () => {
	const full = machine({ answers: [{ signedIn: true, windows: [row("seven-day", 100, T + 48 * HOUR)], signIn: '{"token":"B"}' }] });
	await full.runtime.prepare(job(), { attemptId: "one" });
	assert.equal((await full.runtime.check(job())).wait, "agent-limit", "also after it renewed it");
	full.person('{"token":"ANOTHER"}');
	assert.equal((await full.runtime.check(job())).ok, true);

	const late = machine();
	await late.runtime.prepare(job(), { attemptId: "one" });
	late.runtime.refused("one"); late.runtime.refused("nobody"); late.runtime.release("one");
	assert.deepEqual(await late.runtime.check(job()), { ok: false, managed: true, agent: "antigravity", wait: "agent-limit", until: T + 600_000, resetAt: null });
	late.move(600_001);
	assert.equal((await late.runtime.check(job())).ok, true, "then it is asked again");
});

test("a program that does not answer is a fault of the moment, and gives the sign-in back (issue #1843)", async () => {
	for (const answer of [{ signedIn: null, windows: null, signIn: null }, () => { throw new Error("no"); }]) {
		const { runtime } = machine({ answers: [answer] }), got = await runtime.prepare(job(), { attemptId: "one" });
		assert.deepEqual([got.ok, got.unavailable], [false, true]);
		assert.equal((await runtime.check(job())).ok, true);
	}
});

test("a sign-in that is renewed while it is asked is kept, and never over one a person made since (issue #1843)", async () => {
	const { runtime, kept, person } = machine({ answers: [{ signedIn: true, windows: [], signIn: '{"token":"B"}' }] });
	await runtime.prepare(job(), { attemptId: "one" });
	assert.deepEqual([kept, runtime.signInFor("one")], [['{"token":"B"}'], '{"token":"B"}']);
	runtime.renewed("one", '{"token":"C"}');
	assert.deepEqual([kept.at(-1), runtime.signInFor("one")], ['{"token":"C"}', '{"token":"C"}']);
	person('{"token":"PERSON"}');
	runtime.renewed("one", '{"token":"D"}');
	assert.equal(kept.at(-1), '{"token":"C"}');
	assert.equal(runtime.signInFor("two"), null, "a job that has not the sign-in gets none");
});

test("what a run used is the difference of two answers, in shares of the plan (issue #1843)", async () => {
	const { runtime } = machine({ answers: [{ signedIn: true, windows: [row("five-hour", 10, T + HOUR), row("seven-day", 0, null)], signIn: "" }, { signedIn: true, windows: [row("five-hour", 12.5, T + HOUR), row("seven-day", 0.4, T + 9 * HOUR)], signIn: "" }] });
	await runtime.prepare(job(), { attemptId: "one" });
	assert.deepEqual(await runtime.used("one"), [{ window: "five-hour", used: 2.5, after: 12.5 }, { window: "seven-day", used: 0.4, after: 0.4 }]);
	assert.equal(await runtime.used("two"), null);
	assert.deepEqual(usedBetween([row("five-hour", 90, T + HOUR)], [row("five-hour", 3, T + 6 * HOUR)]), [{ window: "five-hour", used: 3, after: 3 }], "a limit that began again counts from nothing");
	assert.deepEqual(usedBetween([row("five-hour", 5, T + HOUR)], [row("five-hour", 4.99, T + HOUR)]), [{ window: "five-hour", used: 0, after: 4.99 }]);
	assert.equal(usedBetween(null, [row("five-hour", 5, T)]), null);
	assert.equal(usedBetween([row("five-hour", null, T)], [row("five-hour", 5, T)]), null);
	assert.deepEqual(limitsOfModel([row("five-hour", 1, T, "Claude and GPT models"), row("five-hour", 2, T, "Gemini Models")], "gemini-4-neon").map((r) => r.usedPercent), [2]);
	assert.equal(limitsOfModel([row("five-hour", 1, T, "Everything")], "gemini-4-neon").length, 1, "groups of another name all count");
});

test("a machine says how it stands with an agent in closed words, and to say so starts no trial and asks the program nothing (issue #1843)", async () => {
	const stands = async (with_) => { const { runtime, asked, started } = machine(with_), said = await runtime.standing("antigravity"); assert.deepEqual([asked, started], [[], []]); return said; };
	assert.deepEqual(await stands({}), { state: "ready", venue: "local", since: 1 });
	for (const [with_, state] of [[{ record: null }, "trial-needed"], [{ images: { job: ID, agent: false } }, "trial-needed"], [{ images: { job: null } }, "trial-needed"], [{ record: record({ cost: { ok: false } }) }, "trial-failed"], [{ signIn: null }, "signed-out"], [{ signIn: Object.assign(new Error("x"), { code: "agent-auth-invalid" }) }, "signed-out"], [{ blockedOf: () => ["a.example"] }, "address-blocked"]]) assert.deepEqual(await stands(with_), { state, venue: "local", ...(state === "signed-out" ? {} : { since: 1 }) }, state);
	// Issue #1870: a person has to sign in, and a trial comes by itself, so that is said first. One that failed is no reason to sign in.
	assert.equal((await stands({ record: null, signIn: null })).state, "signed-out");
	assert.deepEqual(await stands({ record: record({ cost: { ok: false } }), signIn: null }), { state: "trial-failed", venue: "local" });
	assert.deepEqual(await stands({ trialVenue: null }), { state: "no-venue", venue: null });
});

test("what a machine said is read back through closed words alone, and answers a job as its runtime would (issue #1843)", async () => {
	for (const since of [0, 1_800_000_000_000]) assert.deepEqual(parseAgentJobs(agentJobsField({ antigravity: { state: "ready", venue: "local", since } })).antigravity, { state: "ready", venue: "local", since });
	for (const since of [-1, 1.5, "1", null, 9e15]) assert.deepEqual(agentJobsOf({ antigravity: { state: "ready", venue: "local", since } }).antigravity, { state: "ready", venue: "local" });
	const field = agentJobsField({ antigravity: { state: "ready", venue: "podman", account: "me@example.com" }, pi: { state: "ready" }, other: { state: "ready" } });
	assert.equal(field, '{"antigravity":{"state":"ready","venue":"podman"}}');
	assert.deepEqual(parseAgentJobs(field), { antigravity: { state: "ready", venue: "podman" } });
	assert.deepEqual([agentJobsField(null), parseAgentJobs(""), parseAgentJobs(undefined), parseAgentJobs("[]"), parseAgentJobs("{"), parseAgentJobs('{"antigravity":{"state":"new"}}')], ["", null, null, null, null, {}]);
	for (const [with_, state] of [[{}, "ready"], [{ record: record({ cost: { ok: false } }) }, "trial-failed"], [{ signIn: null }, "signed-out"], [{ record: null }, "trial-needed"], [{ blockedOf: () => ["a.example"] }, "address-blocked"], [{ trialVenue: null }, "no-venue"]]) {
		const { runtime } = machine(with_), real = await runtime.check(job()), read = agentAnswerOf({ antigravity: await runtime.standing("antigravity") }, "antigravity", "local");
		assert.deepEqual([read.ok, read.reason, read.wait, read.binding], [real.ok, real.reason, real.wait, real.binding], state);
	}
	assert.equal(agentAnswerOf({}, "antigravity", "local"), null);
	assert.equal(agentAnswerOf(null, "antigravity", "local"), null);
});

test("a page learns how full the limits are by the sign-in of the jobs, and it starts no trial and counts nobody as at work (issue #1896)", async () => {
	const { runtime, asked, started, log } = machine({ answers: [{ signedIn: true, windows: [row("five-hour", 10, T + HOUR)], signIn: null }] }), order = [];
	assert.deepEqual(runtime.known("antigravity"), { since: 1, heard: null }, "nobody asked yet");
	assert.deepEqual(await runtime.limits("antigravity", { before: async () => { order.push(asked.length); } }), { state: "signed-in", windows: [row("five-hour", 10, T + HOUR)] });
	assert.deepEqual([order, asked.map(({ bin, image, signIn }) => [bin, image, signIn])], [[0], [["docker", `pi-dispatch-agent-trial:antigravity-${VERSION}-${ID.slice(0, 12)}`, '{"token":"A"}']]], "it says that it asks before it asks");
	assert.deepEqual(runtime.known("antigravity"), { since: 1, heard: { at: T, windows: [row("five-hour", 10, T + HOUR)] } });
	assert.equal((await runtime.prepare(job(), { attemptId: "one" })).ok, true, "the sign-in is free again");
	assert.deepEqual([started, log], [[], []]);
});

test("a page's question and a job never use the sign-in at one moment (issue #1896)", async () => {
	let answer;
	const { runtime, asked } = machine({ answers: [() => new Promise((resolve) => { answer = () => resolve({ signedIn: true, windows: [row("five-hour", 10, T + HOUR)], signIn: '{"token":"B"}' }); }), undefined] });
	const page = runtime.limits("antigravity");
	while (answer === undefined) await new Promise(setImmediate);
	let over = false;
	const start = runtime.prepare(job(), { attemptId: "one" }).then((got) => { over = true; return got; });
	for (let i = 0; i < 20; i += 1) await new Promise(setImmediate);
	assert.deepEqual([over, asked.length], [false, 1], "the job waits for the answer, and is not put off");
	assert.deepEqual((await runtime.limits("antigravity")).state, "busy", "and a second page asks nothing beside it");
	answer();
	assert.equal((await page).state, "signed-in");
	assert.equal((await start).ok, true);
	assert.deepEqual(asked.map((one) => one.signIn), ['{"token":"A"}', '{"token":"B"}'], "the job has the sign-in that the question renewed");
	let sure = 0;
	assert.deepEqual([(await runtime.limits("antigravity", { before: async () => { sure += 1; } })).state, asked.length, sure], ["busy", 2, 0], "while a job has it no page asks, nor says that it did");
	runtime.release("one");
	assert.equal((await runtime.limits("antigravity")).state, "signed-in");
});

test("where no number can come a page is told why, and nothing is asked (issue #1896)", async () => {
	const said = async (with_) => { const at = machine(with_); let sure = 0; const got = await at.runtime.limits("antigravity", { before: async () => { sure += 1; } }); return [got.state, got.windows, at.asked.length, at.started.length, sure]; };
	assert.deepEqual(await said({ trialVenue: null }), ["closed", null, 0, 0, 0]);
	assert.deepEqual(await said({ blockedOf: () => ["oauth2.googleapis.com"] }), ["closed", null, 0, 0, 0]);
	assert.deepEqual(await said({ record: record({ cost: { ok: false } }) }), ["closed", null, 0, 0, 0]);
	assert.deepEqual(await said({ images: { job: null, agent: true } }), ["not-tried", null, 0, 0, 0]);
	assert.deepEqual(await said({ images: { job: ID, agent: false } }), ["not-tried", null, 0, 0, 0]);
	assert.deepEqual(await said({ record: null }), ["signed-in", [row("five-hour", 10, T + HOUR)], 1, 0, 1], "the image is there since somebody signed in with it, so it need not wait for the first job");
	assert.deepEqual((await said({ signIn: null }))[0], "gone");
	assert.deepEqual((await said({ answers: [{ signedIn: false, windows: null, signIn: null }] }))[0], "signed-out");
	for (const answer of [null, { signedIn: null, windows: null, signIn: null }, () => { throw new Error("no"); }]) assert.deepEqual((await said({ answers: [answer === null ? () => null : answer] })).slice(0, 2), ["failed", null]);
	assert.deepEqual([machine({ signIn: null }).runtime.known("antigravity"), machine({ signIn: new Error("read by another") }).runtime.known("antigravity")], [null, null]);
});

test("a page's number takes no refusal away, and one of another sign-in is not said of this one (issue #1896)", async () => {
	const { runtime, person } = machine();
	await runtime.prepare(job(), { attemptId: "one" });
	runtime.refused("one");
	runtime.release("one");
	assert.equal((await runtime.check(job())).wait, "agent-limit");
	assert.equal((await runtime.limits("antigravity")).state, "signed-in");
	assert.equal((await runtime.check(job())).wait, "agent-limit", "the numbers run behind the refusal");
	person('{"token":"Z"}');
	assert.equal(runtime.known("antigravity").heard, null);
	assert.equal((await runtime.check(job())).ok, true);
});
