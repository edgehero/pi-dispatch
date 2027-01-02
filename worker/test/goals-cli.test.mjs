import { test } from "node:test";
import assert from "node:assert/strict";
import { GOALS_FILE_MAX_BYTES, GOALS_USAGE, goalsOfText, runGoals } from "../src/goals-cli.mjs";

// `pi-dispatch goals propose` (issue #1912): what it refuses before anything is sent, and what it sends.
// The served console, its grant and a real Valkey are admin/test/goals-propose.integration.test.mjs.
const WORD = ["--on-word-of", "yes, make both"];

/** One run of the command on a console that takes what it is sent; `log` is all it was asked, in order. */
async function run(argv, { act = null, files = {}, env = {}, role = "agent" } = {}) {
	const out = [], err = [], log = [];
	const makeClient = () => ({
		async getJson(path) { log.push(path); return { status: 200, json: { name: "x", role } }; },
		async act(name, body, { print, confirm }) {
			log.push([name, body]);
			if (act) return act();
			print("Propose 1 goal to rob");
			return (await confirm()) ? { result: { proposal: "s0123456789abcdef" } } : { declined: true };
		},
		async logout() { log.push("logout"); },
	});
	const fs = {
		statSync(path) { if (files[path] === undefined) throw Object.assign(new Error("no"), { code: "ENOENT" }); return { size: Buffer.byteLength(files[path]) }; },
		readFileSync: (path) => files[path],
	};
	const code = await runGoals(argv, {
		env: { PI_CONSOLE_TOKEN: "t".repeat(43), PI_CONSOLE_URL: "http://127.0.0.1:4777", ...env }, out: (l) => out.push(l), err: (l) => err.push(l), deploymentEnv: () => ({ env: {} }), cwd: "/nonexistent", fs,
		deps: { envTrust: () => null, makeClient, ask: async (q) => { log.push(["ask", q]); return true; }, askToken: async () => { log.push("token"); return ""; } },
	});
	return { code, out: out.join("\n"), err: err.join("\n"), log };
}
const sent = (got) => got.log.filter((l) => l[0] === "goals-propose").map((l) => l[1]);

test("a command it can't read is refused with its usage, and nothing is asked of the console", async () => {
	for (const argv of [[], ["make", "--name", "x", ...WORD], ["propose"], ["propose", ...WORD], ["propose", "--name", "x"], ["propose", "x", "--name", "x", ...WORD], ["propose", "--name", "x", "--nope", ...WORD], ["propose", "--from", "a.json"],
		["propose", "--from", "a.json", "--name", "x", ...WORD], ["propose", "--from", "a.json", "--helps", "#1", ...WORD], ["propose", "--from", "bad.json", ...WORD], ["propose", "--from", "none.json", ...WORD]]) {
		const got = await run(argv, { files: { "a.json": '[{"name":"x"}]', "bad.json": "{", "none.json": '{"goals":[]}' } });
		assert.equal(got.code, 1, argv.join(" "));
		assert.ok(got.err.includes(GOALS_USAGE[0]), argv.join(" "));
		assert.deepEqual(got.log, [], argv.join(" "));
	}
});

test("one goal is sent with the words it was given and no others, and every run ends its session", async () => {
	const got = await run(["propose", "--name", "Customers can pay by invoice", "--why", "So they can buy.", "--day", "2027-02-01", "--label", "invoices", "--project", "web", "--project", "api", "--helps", "g0123456789ab", ...WORD]);
	assert.equal(got.code, 0, got.err);
	assert.deepEqual(sent(got), [{ goals: [{ name: "Customers can pay by invoice", why: "So they can buy.", day: "2027-02-01", label: "invoices", projects: ["web", "api"], helps: ["g0123456789ab"] }], onWordOf: "yes, make both" }]);
	assert.deepEqual(sent(await run(["propose", "--name", "x", ...WORD])), [{ goals: [{ name: "x" }], onWordOf: "yes, make both" }]);
	assert.match(got.out, /Propose 1 goal to rob[^]*only once a person confirms it there/);
	assert.equal(got.log.at(-1), "logout");
	assert.ok(!got.log.some((l) => l[0] === "ask"), "the person confirms it on Goals, not here");
});

test("a file holds several goals, as a list or under goals, and one that is too large or not there is not sent", async () => {
	const goals = [{ name: "Invoices", helps: ["g0123456789ab"] }, { name: "VAT", helps: ["#1"] }];
	for (const text of [JSON.stringify(goals), JSON.stringify({ goals })]) assert.deepEqual(sent(await run(["propose", "--from", "a.json", ...WORD], { files: { "a.json": text } })), [{ goals, onWordOf: "yes, make both" }]);
	assert.deepEqual(goalsOfText("3").usage, goalsOfText("null").usage);
	for (const [files, why] of [[{ "a.json": " ".repeat(GOALS_FILE_MAX_BYTES + 1) }, /larger than 64 KB/], [{}, /could not be read \(ENOENT\)/]]) {
		const got = await run(["propose", "--from", "a.json", ...WORD], { files });
		assert.deepEqual([got.code, got.log], [1, []]);
		assert.match(got.err, why);
	}
});

test("a preview sends nothing, --json prints JSON alone, and a refusal is the console's own words without a control character", async () => {
	const seen = await run(["propose", "--name", "x", "--preview", ...WORD]);
	assert.deepEqual([seen.code, seen.out.split("\n").at(-1)], [0, "Only a preview: nothing was sent."]);
	assert.deepEqual(JSON.parse((await run(["propose", "--name", "x", "--preview", "--json", ...WORD])).out), { sent: false });
	const json = await run(["propose", "--name", "x", "--json", ...WORD]);
	assert.deepEqual(JSON.parse(json.out), { sent: true, proposal: "s0123456789abcdef", goals: 1, page: "/goals" });
	assert.match(json.err, /Propose 1 goal/);
	const no = await run(["propose", "--name", "x", ...WORD], { act: () => ({ refusal: "The grant \u001b[2Jdoes not\nlet it" }) });
	assert.equal(no.code, 1);
	assert.ok(!/[\u0000-\u0009\u000b-\u001f]/.test(no.err), JSON.stringify(no.err));
	assert.equal(no.log.at(-1), "logout");
});
