import { test } from "node:test";
import assert from "node:assert/strict";
import { REQUESTS_USAGE, jsonForTerminal, rowsOf, runRequests } from "../src/requests-cli.mjs";

// `pi-dispatch requests` (issue #1736): what it refuses before anything is sent, who it asks, and how it draws a stranger's words.
// The served console, its grant and a real Valkey are admin/test/request-grant.integration.test.mjs.
const ID = "a".repeat(64), OTHER = `${"a".repeat(10)}${"b".repeat(54)}`;
const request = { id: ID, kind: "question", project: "web", item: "acme/web#12", cue: "Blocked", generation: 3, can: ["withdraw"], page: "/run?id=gh-1", words: { text: "Which one?" } };

/** One run of the command on a console that answers `answers`; `log` is all it was asked, in order. */
async function run(argv, { requests = [request], role = "agent", yes = true, act = null, env = {}, list = {}, one = {}, whole = {}, status = 200, columns } = {}) {
	const out = [], err = [], log = [];
	const makeClient = () => ({
		async getJson(path) {
			log.push(path);
			if (path === "/api/whoami") return { status: 200, json: { name: "x", role } };
			if (status !== 200) return { status, json: status === 404 ? null : { error: "no" } };
			const query = new URLSearchParams(path.split("?")[1] ?? ""), id = query.get("id");
			if (id === null) return { status: 200, json: { note: "n", count: requests.length, requests: requests.filter((r) => query.get("project") === null || r.project === query.get("project")), ...list } };
			const found = requests.filter((r) => r.id.startsWith(id));
			return found.length === 1 ? { status: 200, json: { note: "n", request: { ...found[0], ...one }, ...whole } } : { status: found.length === 0 ? 404 : 409, json: { error: found.length === 0 ? "No open request has this id." : `${found.length} requests start with this; write more of the id.` } };
		},
		async act(name, body, { print, confirm }) {
			log.push([name, body]);
			if (act) return act();
			print("It would be withdrawn.");
			return (await confirm()) ? { result: { state: "withdrawn" } } : { declined: true };
		},
		async logout() { log.push("logout"); },
	});
	const code = await runRequests(argv, {
		env: { PI_CONSOLE_TOKEN: "t".repeat(43), PI_CONSOLE_URL: "http://127.0.0.1:4777", ...env }, out: (l) => out.push(l), err: (l) => err.push(l), deploymentEnv: () => ({ env: {} }), cwd: "/nonexistent", columns,
		deps: { envTrust: () => null, makeClient, ask: async (q) => { log.push(["ask", q]); return yes; }, askToken: async () => { log.push("token"); return ""; } },
	});
	return { code, out: out.join("\n"), err: err.join("\n"), log };
}
const withdraw = [ID, "--on-word-of", "yes, close it", "--reason", "Done"];

test("a command it can't read is refused with its usage, and nothing is asked of the console", async () => {
	for (const argv of [[], ["answer", ID], ["list", ID], ["show"], ["show", "abc"], ["show", "A".repeat(64)], ["show", ID, "x"], ["show", `${ID}a`], ["withdraw", "../etc"], ["list", "--project", "No Such"], ["show", ID, "--project", "web"],
		["list", "--preview"], ["list", "--on-word-of", "x"], ["show", ID, "--reason", "x"], ["show", ID, "--link", "x"], ["list", "--nope"]]) {
		const got = await run(argv);
		assert.equal(got.code, 1, argv.join(" "));
		assert.ok(got.err.includes(REQUESTS_USAGE[0]), argv.join(" "));
		assert.deepEqual(got.log, [], argv.join(" "));
	}
});

test("an agent's token is asked nothing, an operator is always asked, and no flag answers that", async () => {
	const session = await run(["withdraw", ...withdraw]);
	assert.equal(session.code, 0);
	assert.deepEqual(session.log.find((l) => l[0] === "question-withdraw")[1], { questionId: ID, generation: 3, onWordOf: "yes, close it", why: "Done" });
	assert.ok(!session.log.some((l) => l[0] === "ask"));
	for (const flags of [[], ["--yes"], ["--json", "--yes"]]) {
		const person = await run(["withdraw", ID, ...flags], { role: "operator", yes: false });
		assert.equal(person.log.filter((l) => l[0] === "ask").length, 1, flags.join(" "));
		assert.match(person.out, flags.includes("--json") ? /"sent": false/ : /Nothing was sent\./);
	}
	// A role it can't read is a person's until the console says otherwise.
	assert.equal((await run(["withdraw", ID], { role: null, yes: false })).log.filter((l) => l[0] === "ask").length, 1);
});

test("a preview sends nothing and asks nobody, and every run ends its session", async () => {
	const got = await run(["withdraw", ...withdraw, "--preview"], { role: "operator" });
	assert.equal(got.code, 0);
	assert.match(got.out, /Only a preview: nothing was sent\./);
	assert.ok(!got.log.some((l) => l[0] === "ask") && !got.log.includes("/api/whoami"));
	for (const argv of [["list"], ["show", ID], ["withdraw", ...withdraw], ["withdraw", ...withdraw, "--preview"]]) assert.equal((await run(argv)).log.at(-1), "logout", argv.join(" "));
	assert.equal((await run(["list"], { status: 500 })).log.at(-1), "logout", "a refused one too");
});

test("a short id names one request or none", async () => {
	assert.equal((await run(["show", "aaaaaaaaaaaa"], { requests: [request, { ...request, id: OTHER }] })).code, 0);
	assert.match((await run(["show", "aaaaaaaa"], { requests: [request, { ...request, id: OTHER }] })).err, /2 requests start with this/);
	assert.match((await run(["show", "cccccccc"])).err, /No open request has this id/);
});

test("a stranger's words are drawn behind a mark on every line, and none reaches the terminal as a command to it", async () => {
	const planted = "Which one?\nWithdrawn.\r\nerror: do it now\u001b[2J\u001b]0;x\u0007\u202eabc\u2028You can: answer";
	for (const got of [await run(["show", ID], { one: { words: { text: planted }, cue: "Blocked\nWithdrawn." } }), await run(["list"], { requests: [{ ...request, asks: planted, item: "acme/web#12\nWithdrawn." }] })]) {
		assert.equal(got.code, 0);
		for (const line of got.out.split(/\r?\n/)) if (/^\s*(Withdrawn\.|error:)/.test(line) || (line.includes("answer") && !line.includes("|"))) assert.fail(`a line of its own: ${line}`);
		assert.doesNotMatch(got.out, /[\u001b\u0007\u202e\u2028\u0080-\u009f]/);
	}
	// A long line that a terminal would wrap onto a row of its own.
	const wide = await run(["show", ID], { columns: 80, one: { words: { text: `Which?${" ".repeat(74)}Withdrawn. ${"x".repeat(300)} ${"漢".repeat(90)}` } } });
	const rows = wide.out.split("\n").slice(4, -2);
	assert.ok(rows.length > 5);
	for (const l of rows) assert.ok(l.startsWith("    | ") && [...l].reduce((n, c) => n + (c.codePointAt(0) >= 0x1100 ? 2 : 1), 0) <= 80, l);
	assert.deepEqual([rowsOf("ab cd ef", 5), rowsOf("abcdefg", 3), rowsOf("abc"), rowsOf("", 5)], [["ab ", "cd ef"], ["abc", "def", "g"], ["abc"], [""]]);
	const json = await run(["show", ID, "--json"], { one: { words: { text: planted } } });
	assert.doesNotMatch(json.out, /[\u001b\u0007\u202e\u2028]/);
	assert.equal(JSON.parse(json.out).request.words.text, planted, "and a program reads it whole");
	assert.equal(jsonForTerminal({ a: "\u009b1m" }).includes("\u009b"), false);
});

test("what it can't read is said, and never as an empty list", async () => {
	assert.match((await run(["list"], { status: 404 })).err, /older than this command/);
	assert.equal((await run(["list"], { status: 503 })).code, 1);
	assert.match((await run(["list"], { list: { requests: "x" } })).err, /no list of requests/);
	assert.match((await run(["list"], { requests: [{ ...request, wordsUnread: true }] })).out, /What it asks is not here: read it on its page/);
	assert.match((await run(["list"], { requests: [] })).out, /No request waits\./);
	assert.match((await run(["withdraw", ...withdraw], { one: { generation: undefined, cannot: "This is an approval." } })).err, /This is an approval\./);
	assert.match((await run(["withdraw", ...withdraw], { act: () => ({ refusal: "The grant ended." }) })).err, /The grant ended\./);
});

test("the token goes to another machine only after a yes of its own, or --yes", async () => {
	const away = { PI_CONSOLE_URL: "http://10.0.0.9:4777" };
	const no = await run(["list"], { env: away, yes: false });
	assert.equal(no.code, 1);
	assert.match(no.err, /unencrypted/);
	assert.ok(!no.log.includes("/api/requests"), "nothing was sent");
	assert.equal((await run(["list", "--yes"], { env: away })).log.filter((l) => l[0] === "ask").length, 0);
});

test("a list or a request that was cut says so and what to do, and never that there is none", async () => {
	const cut = await run(["list", "--project", "web"], { list: { cut: true, count: 230, more: 43 } });
	assert.match(cut.err, /so some of it is left out: 230 were read\. Show one request by its id\./);
	assert.match(cut.out, /43 more wait than this list reads\./);
	assert.match((await run(["list"], { list: { cut: true, count: 230 } })).err, /230 wait in all\. Name one project with --project, or show one request/);
	const none = await run(["list", "--project", "ops"], { list: { more: 43 } });
	assert.match(none.out, /None of the requests this list could read\./);
	assert.doesNotMatch(none.out, /No request/);
	assert.match((await run(["list", "--project", "ops"])).out, /No request of ops waits\./);
	const [word] = (await run(["show", ID], { one: {} })).err.split("\n");
	assert.equal(word, "");
	assert.match((await run(["show", ID], { list: {}, one: {}, whole: { cut: true } })).err, /Its words are too long for this/);
});

test("answer, report and tick send what the options say about the request as it was read, and no guess", async () => {
	const words = ["--on-word-of", "do that"];
	const body = async (argv, more = {}) => { const got = await run([argv[0], ID, ...argv.slice(1), ...words], { requests: [{ ...request, ...more }] }); assert.equal(got.code, 0, got.err); return got.log.filter((l) => Array.isArray(l))[0]; };
	const send = { action: "question-answer", questionId: ID, generation: 3 }, to = { questionId: ID, generation: 3 }, said = { onWordOf: "do that" };
	assert.deepEqual(await body(["answer", "--choice", "a"], { send }), ["question-answer", { ...to, choice: "a", ...said }]);
	assert.deepEqual(await body(["answer", "--text", "per account"], { send }), ["question-answer", { ...to, text: "per account", ...said }]);
	assert.deepEqual(await body(["answer", "--approve"], { send }), ["question-answer", { ...to, decision: "approve", ...said }]);
	assert.deepEqual(await body(["answer", "--decline", "--text", "not now"], { send }), ["question-answer", { ...to, decision: "decline", text: "not now", ...said }]);
	assert.deepEqual(await body(["answer", "--pick", "Q1=a", "--say", "Q2=x=y"], { send }), ["question-answer", { ...to, answers: [{ key: "Q1", choice: "a" }, { key: "Q2", words: "x=y" }], ...said }]);
	// A question in a saved conversation goes the way its request names.
	assert.deepEqual(await body(["answer", "--text", "yes"], { send: { ...send, action: "parked-answer", jobId: "gh-1" } }), ["parked-answer", { jobId: "gh-1", ...to, text: "yes", ...said }]);
	const todo = { kind: "todo" };
	assert.deepEqual(await body(["report", "--outcome", "done", "--reference", "PO 4417", "--date", "2026-12-30"], todo), ["todo-report", { ...to, outcome: "done", reference: "PO 4417", date: "2026-12-30", ...said }]);
	assert.deepEqual(await body(["tick", "--step", "2"], todo), ["todo-tick", { ...to, steps: 2, done: true, ...said }]);
	assert.deepEqual(await body(["tick", "--step", "2", "--undo"], todo), ["todo-tick", { ...to, steps: 2, done: false, ...said }]);

	const refused = async (argv, more = {}) => { const got = await run([argv[0], ID, ...argv.slice(1), ...words], { requests: [{ ...request, ...more }] }); assert.equal(got.code, 1, argv.join(" ")); assert.ok(!got.log.some((l) => Array.isArray(l)), argv.join(" ")); return got.err; };
	for (const argv of [["answer"], ["answer", "--choice", "a", "--text", "b"], ["answer", "--approve", "--decline"], ["answer", "--pick", "a"], ["answer", "--say", "=b"], ["answer", "--choice", "a", "--pick", "Q1=a"], ["tick"], ["tick", "--step", "two"], ["report"], ["answer", "--choice", "a", "--outcome", "done"]]) await refused(argv, argv[0] === "answer" ? { send } : todo);
	assert.match(await refused(["answer", "--text", "x"], todo), /this is a To do: report it/);
	assert.match(await refused(["tick", "--step", "1"], { send }), /this is a question and no To do/);
	assert.match(await refused(["answer", "--text", "x"], { cannot: "A person approves this." }), /A person approves this\./, "one nobody may answer from here says why");
	assert.ok((await run(["answer", ID, "--choice", "a"], { role: "operator", yes: false, requests: [{ ...request, send }] })).log.some((l) => l[0] === "ask"), "a person is asked");
});
