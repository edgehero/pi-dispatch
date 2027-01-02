import { test } from "node:test";
import assert from "node:assert/strict";
import { FAILED_USAGE, REMOVE_WORDS, runFailed } from "../src/failed-cli.mjs";
import { main } from "../src/cli.mjs";

// `pi-dispatch failed` (issue #1885): what it refuses before anything is sent, what it sends, who it asks, and what it says is left.
// The served console and a real Valkey are admin/test/console-run-actions.integration.test.mjs.
const job = (id, over = {}) => ({ id, queue: "pi-jobs", kind: "github", item: "acme/web#4", flow: "fix", failedAt: "2026-12-30T10:20:30.000Z", reason: "worker-error", attempts: 2, laterRun: null, ...over });
const target = (jobId) => ({ jobId, queue: "pi-jobs", target: "acme/web#4" });

async function run(argv, { role = "agent", yes = true, list = { count: 1, jobs: [job("gh-1")] }, status = 200, targets = [target("gh-1")], rest = { more: 0, atLeast: false, unseen: 0, missing: [] }, result = null, lost = null, refusal = null, env = {} } = {}) {
	const out = [], err = [], log = [];
	const makeClient = () => ({
		async getJson(path) { log.push(path); return path === "/api/whoami" ? { status: 200, json: { role } } : { status, json: list }; },
		async act(name, body, { confirm }) {
			log.push([name, body]);
			if (refusal) return { refusal };
			if (!(await confirm({ targets, rest }))) return { declined: true };
			if (lost) throw lost;
			return { ok: true, result: result ?? { results: targets.map((t) => ({ jobId: t.jobId, ok: true })) } };
		},
		async logout() { log.push("logout"); },
	});
	const code = await runFailed(argv, { env: { PI_CONSOLE_TOKEN: "t".repeat(43), PI_CONSOLE_URL: "http://127.0.0.1:4777", ...env }, out: (l) => out.push(l), err: (l) => err.push(l), deploymentEnv: () => ({ env: {} }), cwd: "/nonexistent",
		deps: { envTrust: () => null, makeClient, ask: async (q) => { log.push(["ask", q]); return yes; }, askToken: async () => "" } });
	return { code, out: out.join("\n"), err: err.join("\n"), log };
}

test("a command it can't read is refused with its usage, and nothing is asked of the console", async () => {
	for (const argv of [[], ["show"], ["retry", "gh-1"], ["list", "gh-1"], ["list", "--all"], ["list", "--preview"], ["list", "--before", "2026-12-31"], ["remove"], ["remove", "gh-1", "--all"], ["remove", "--all", "--replaced"], ["remove", "gh 1"], ["remove", "../x"],
		["remove", "gh-1", "--before", "2026-12-31"], ["remove", "--all", "--before", "yesterday"], ["remove", "--all", "--before", "2026-02-30"], ["remove", "--all", "--nope"], ["remove", ...Array.from({ length: 101 }, (_, i) => `gh-${i}`)]]) {
		const got = await run(argv);
		assert.equal(got.code, 1, argv.join(" "));
		assert.ok(got.err.includes(FAILED_USAGE[0]), argv.join(" "));
		assert.deepEqual(got.log, [], argv.join(" "));
	}
});

test("each way to say which jobs is sent as the console takes it, and the session ends", async () => {
	for (const [argv, body] of [[["gh-1", "gh-2", "gh-1"], { jobIds: ["gh-1", "gh-2"] }], [["--replaced"], { replaced: true }], [["--all"], {}], [["--all", "--before", "2026-12-31"], { before: "2026-12-31" }], [["--replaced", "--before", "2026-12-31"], { replaced: true, before: "2026-12-31" }]]) {
		const got = await run(["remove", ...argv]);
		assert.equal(got.code, 0, got.err);
		assert.deepEqual(got.log, ["/api/whoami", ["remove-all-failed", body], "logout"]);
		assert.ok(got.out.includes(REMOVE_WORDS));
	}
});

test("an agent's token is asked nothing, an operator is always asked, and no flag answers that", async () => {
	for (const flags of [[], ["--yes"], ["--json", "--yes"]]) {
		const person = await run(["remove", "--all", ...flags], { role: "operator", yes: false });
		assert.deepEqual(person.log.filter((l) => l[0] === "ask"), [["ask", "Remove it? [y/N] "]], flags.join(" "));
		assert.equal(person.code, 0);
		if (flags.includes("--json")) assert.deepEqual(JSON.parse(person.out).removed, []); else assert.match(person.out, /Nothing was removed\.$/);
	}
	assert.equal((await run(["remove", "--all"], { role: null, yes: false })).log.filter((l) => l[0] === "ask").length, 1, "a role it can't read is a person's");
	const preview = await run(["remove", "--all", "--preview"]);
	assert.match(preview.out, /^This would remove: 1 failed job\n {2}gh-1 {2}acme\/web#4\n[^]*Only a preview: nothing was removed\.$/);
});

test("what stays, what is left and what is not known is said, in words and in --json", async () => {
	const some = { targets: [target("gh-1"), target("gh-2"), target("gh-3")], rest: { more: 12, atLeast: true, unseen: 0, missing: ["gh-9"] }, result: { results: [{ jobId: "gh-1", ok: true }, { jobId: "gh-2", ok: false, reason: "it changed\u001b[2J" }, { jobId: "gh-3", ok: false, partial: true }], warning: "tracking-incomplete" } };
	const got = await run(["remove", "--all"], some);
	assert.equal(got.code, 0);
	assert.match(got.out, /Left alone, as no failed job now: gh-9\nAt least 12 more match: one removal takes 100 at most, so run this again for them\./);
	assert.match(got.out, /Removed 1 failed job\.\nStays: gh-2, which changed since or could not be removed \(it changed[^\u001b]*\)\nNot known: gh-3 may be gone or not\./);
	assert.match(got.err, /do not do this again/);
	const json = JSON.parse((await run(["remove", "--all", "--json"], some)).out);
	assert.deepEqual([json.removed, json.stayed.map((s) => [s.id, s.unconfirmed === true]), json.left], [["gh-1"], [["gh-2", false], ["gh-3", true]], { more: 12, atLeast: true, missing: ["gh-9"] }]);
	assert.match((await run(["remove", "--replaced"], { rest: { more: 0, unseen: 1, missing: [] } })).out, /1 older failed job was not looked at\./);
	const none = await run(["remove", "gh-1"], { result: { results: [{ jobId: "gh-1", ok: false, reason: "no" }] } });
	assert.equal(none.code, 1, "nothing went");
	assert.equal((await run(["remove", "--all"], { refusal: "no failed job matches; nothing to do" })).err, "error: no failed job matches; nothing to do");
});

test("an answer that never came after the console was told to remove is not known, and said as that; before it nothing was removed", async () => {
	const lost = Object.assign(new Error("the console at 127.0.0.1:4777 did not answer POST /api/actions/remove-all-failed/confirm within 15 s"), { name: "ConsoleError" });
	const got = await run(["remove", "--all", "--json"], { lost });
	assert.equal(got.code, 1);
	assert.match(got.err, /within 15 s\. Not known: these jobs may be gone or not\. Look with pi-dispatch failed list before you do this again/);
	assert.deepEqual(JSON.parse(got.out), { removed: null, unconfirmed: ["gh-1"] });
	assert.ok(got.log.includes("logout"));
});

test("the list says each job, whether a later run did it, and how many it does not show", async () => {
	const got = await run(["list"], { list: { count: 7, more: 5, jobs: [job("gh-1", { laterRun: "gh-8" }), job("gh-2", { reason: null, item: null, attempts: 1 })] } });
	assert.match(got.out, /^gh-1 {2}acme\/web#4 {2}fix {2}failed 2026-12-30 10:20 UTC\n {4}worker-error, 2 attempts\. Done since by gh-8\.\ngh-2 {2}no item[^\n]*\n {4}no reason on record, 1 attempt\. No later run that did it was found\.\n5 more failed, older than these\.$/);
	assert.match((await run(["list"], { list: { count: 1, laterRunsUnread: true, jobs: [job("gh-1", { laterRun: undefined })] } })).out, /Whether a later run did it could not be read\./);
	assert.match((await run(["list"], { list: { count: 2, jobs: [job("gh-1", { reason: null, reasonHeld: true }), job("gh-2", { reason: null, reasonUnread: true })] } })).out, /its reason is for a person to read, 2 attempts[^]*its reason could not be read, 2 attempts/);
	assert.equal((await run(["list"], { list: { count: 0, jobs: [] } })).out, "No failed job.");
	assert.match((await run(["list"], { status: 404, list: null })).err, /older than this command/);
	assert.match((await run(["list"], { status: 403, list: { error: "no viewer" } })).err, /no viewer/);
	assert.ok(!(await run(["list"], { list: { count: 1, jobs: [job("gh-1", { item: "a\u001b[2Jb" })] } })).out.includes("\u001b"));
});

test("a console on another machine is asked about before the token goes there", async () => {
	const env = { PI_CONSOLE_URL: "http://192.0.2.7:4790" };
	const no = await run(["list"], { env, yes: false });
	assert.equal(no.code, 1);
	assert.match(no.err, /not on this machine[^]*not signed in; nothing was sent/);
	assert.deepEqual(no.log.map((l) => l[0]), ["ask"]);
	assert.equal((await run(["list", "--yes"], { env, yes: false })).code, 0);
});

test("pi-dispatch names the command in its help", async () => {
	const lines = [];
	await main(["--help"], {}, { write: (t) => lines.push(t), writeErr: () => {} });
	for (const usage of FAILED_USAGE) assert.ok(lines.join("").includes(usage), usage);
});
