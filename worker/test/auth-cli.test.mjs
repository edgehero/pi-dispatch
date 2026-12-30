import assert from "node:assert/strict";
import { test } from "node:test";
import { runAuth, authSelectAnswer } from "../src/auth-cli.mjs";
import { main } from "../src/cli.mjs";
import { configError, loadConfig } from "../src/config.mjs";
import { EXIT_POLICY } from "../src/exit-code.mjs";
import { loadNativeAnthropicAuth } from "../src/community-auth-helper.mjs";
import { LOGIN_USAGE, LOGIN_VERBS } from "../src/login-cli.mjs";
import { OPENAI_LOGIN_INSTRUCTIONS } from "../src/oauth-openai.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

function fixture() {
	const calls = [];
	const output = [];
	const row = { id: "claude", provider: "anthropic", ownerHost: "host1", active: true, accountGroup: "private-group", generation: 1 };
	const service = { auth: { login: async (id) => (calls.push(["login", id]), { credential: "private-token" }), logout: async (id) => calls.push(["logout", id]), status: async () => [row] }, runtime: { status: async () => ({ connections: [row] }), usage: async (id) => (calls.push(["usage", id]), { kind: "unavailable", reason: "auth-usage-unsupported" }) }, quota: { read: async () => ({ version: 3 }), grantOneTrial: async (...args) => (calls.push(["trial", ...args]), { ok: true }) } };
	const options = { write: (value) => output.push(value), writeErr: (value) => output.push(value), configure: () => service, configFn: () => ({ authConnectionsFile: "/policy.json", valkeyUrl: "redis://localhost", workerName: "host1" }), redisFn: () => ({ quit: async () => calls.push(["quit"]) }), interaction: { prompt() {}, notify() {} } };
	return { calls, output, options };
}
test("host login is real lifecycle dispatch, while its output contains only safe status", async () => {
	const { options, calls, output } = fixture();
	assert.equal(await runAuth(["login", "claude"], options), 0);
	assert.deepEqual(calls, [["login", "claude"], ["quit"]]);
	assert.doesNotMatch(output.join(""), /private-token|private-group|generation/);
	assert.match(output.join(""), /claude/);
});
test("issue #1046: a configuration error is said by its own words and exits as a refusal, not as auth-unavailable", async () => {
	for (const args of [["status"], ["usage", "claude"], ["login", "claude"]]) {
		const { options, calls, output } = fixture();
		options.configFn = () => { throw configError("PI_GLOBAL_PI_DIR does not exist: /nonexistent-pi-dir"); };
		assert.equal(await runAuth(args, options), EXIT_POLICY, args.join(" "));
		assert.equal(output.join(""), "error: PI_GLOBAL_PI_DIR does not exist: /nonexistent-pi-dir\n", args.join(" "));
		assert.deepEqual(calls, [], "nothing ran and no Valkey client was made");
	}
	// The real reader: a missing PI_GLOBAL_PI_DIR is the tagged error this path keys on, never a bare filesystem code.
	const { options, output } = fixture();
	options.configFn = loadConfig;
	const env = { PI_GLOBAL_PI_DIR: "/nonexistent-pi-dir-1046", PI_AUTH_CONNECTIONS_FILE: "/policy.json" };
	assert.equal(await runAuth(["status"], { ...options, env }), EXIT_POLICY);
	assert.match(output.join(""), /^error: PI_GLOBAL_PI_DIR does not exist: \/nonexistent-pi-dir-1046\n$/);
	// An untagged error keeps the old line.
	const untagged = fixture();
	untagged.options.configFn = () => { throw new Error("boom"); };
	assert.equal(await runAuth(["status"], untagged.options), 2);
	assert.equal(untagged.output.join(""), "Subscription authentication: auth-unavailable. Run auth status on the connection owner host.\n");
});
test("every command that changes a login is reached from the command line itself, and each usage text names it (#1751)", async () => {
	const said = async (...argv) => { const out = [], write = (chunk) => out.push(String(chunk)); const code = await main(argv, { PATH: process.env.PATH }, { write, writeErr: write, cwd: tempDir("pd-auth-verbs-") }); return { code, text: out.join("") }; };
	const { text } = await said("auth", "no-such-verb"), help = (await said("--help")).text;
	for (const verb of LOGIN_VERBS) {
		const got = await said("auth", verb);
		assert.equal(got.code, 2, verb); assert.equal(got.text, `${LOGIN_USAGE}\n`, `auth ${verb} answers with the login commands' own usage`);
		assert.ok(text.includes(` | ${verb} | `), `the short usage has ${verb}`); assert.match(help, new RegExp(`auth <[^>]*\\b${verb} [A-Z]`), `the help has ${verb}`);
	}
});

test("only the explicit host trial command supplies person authority and the read state version", async () => {
	const { options, calls } = fixture();
	assert.equal(await runAuth(["trial", "claude"], options), 0);
	assert.equal(calls[0][0], "trial");
	// Issue #1605: any login this host keeps, the default or not; another host's is refused there.
	const row = (await options.configure().auth.status())[0];
	row.active = false;
	assert.equal(await runAuth(["trial", "claude"], options), 0);
	row.ownerHost = "host2";
	assert.equal(await runAuth(["trial", "claude"], options), 2);
	assert.equal(calls.filter(([kind]) => kind === "trial").length, 2);
	assert.deepEqual(calls[0][2], { expectedVersion: 3, actorKind: "person" });
});
test("unknown actions cannot reach authentication and unsupported usage is reported as unavailable", async () => {
	const { options, calls } = fixture();
	assert.equal(await runAuth(["refresh", "claude"], options), 2);
	assert.deepEqual(calls, []);
	assert.equal(await runAuth(["usage", "claude"], options), 2);
	assert.deepEqual(calls, [["usage", "claude"], ["quit"]]);
});

test("the OpenAI terminal login prints fixed remote-callback guidance without copying adapter instruction text", async () => {
	const { options, output } = fixture();
	const service = options.configure();
	const opened = [];
	service.auth.login = async (_id, { interaction }) => {
		interaction.notify({ type: "auth_url", url: "https://auth.openai.com/oauth/authorize?state=ephemeral", instructions: "private-adapter-instruction-canary" });
		interaction.notify({ type: "auth_url", url: "https://auth.openai.com.example.invalid/authorize", instructions: "another-private-canary" });
	};
	assert.equal(await runAuth(["login", "chatgpt"], { ...options, configure: () => service, interaction: null, openBrowserFn: url => opened.push(url) }), 0);
	assert.equal(output.filter(line => line.includes(OPENAI_LOGIN_INSTRUCTIONS)).length, 1);
	assert.match(output.join(""), /forward port 1455 to 127\.0\.0\.1:1455/);
	assert.match(output.join(""), /http:\/\/127\.0\.0\.1:1455\/auth\/callback/);
	assert.doesNotMatch(output.join(""), /private-adapter-instruction-canary|another-private-canary/);
	assert.equal(opened.length, 2);
});

test("the Google AI Ultra terminal login prints Google's notice in fixed words before the link, and the loopback guidance after it (#1397)", async () => {
	const { LOGIN_NOTICES } = await import("../src/auth-login-frames.mjs");
	const { GOOGLE_AI_ULTRA_LOGIN_INSTRUCTIONS } = await import("../src/oauth-google-ai-ultra.mjs");
	const { options, output } = fixture();
	const service = options.configure();
	const opened = [];
	service.auth.login = async (_id, { interaction }) => {
		await interaction.notify({ type: "notice", id: "google-unpaid-services" });
		await interaction.notify({ type: "notice", id: "a-notice-nobody-reviewed", text: "private-notice-canary" });
		await interaction.notify({ type: "info", message: "pi's own words, private-info-canary", links: [{ url: "https://evil.example/" }] });
		await interaction.notify({ type: "auth_url", url: "https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=s" });
		await interaction.notify({ type: "progress", message: "Finishing sign-in..." });
	};
	assert.equal(await runAuth(["login", "ultra"], { ...options, configure: () => service, interaction: null, openBrowserFn: (url) => opened.push(url) }), 0);
	const text = output.join("");
	const notice = LOGIN_NOTICES["google-unpaid-services"];
	assert.equal(notice.url, "https://ai.google.dev/gemini-api/terms#unpaid-services");
	const at = text.indexOf(`${notice.text} ${notice.label}: ${notice.url}\n`);
	assert.ok(at >= 0 && at < text.indexOf("Open the authorization page on this host: https://accounts.google.com/"), "the notice comes first");
	assert.ok(text.indexOf(GOOGLE_AI_ULTRA_LOGIN_INSTRUCTIONS) > text.indexOf("Open the authorization page"));
	assert.doesNotMatch(text, /private-notice-canary|private-info-canary|evil\.example|Finishing sign-in/);
	assert.deepEqual(opened, ["https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=s"], "only the sign-in link is opened, never the terms");
});

test("terminal selection accepts native IDs and legacy values, rejecting every unoffered answer", () => {
	const native = { options: [{ id: "browser", label: "Browser" }, { id: "copy_code", label: "Copy code" }] };
	assert.equal(authSelectAnswer(native, "1"), "browser");
	assert.equal(authSelectAnswer(native, "2"), "copy_code");
	assert.equal(authSelectAnswer(native, "copy_code"), "copy_code");
	assert.equal(authSelectAnswer({ options: [{ value: "legacy" }] }, "1"), "legacy");
	for (const answer of ["0", "3", "999999999999999999999", "1.5", "", "private-sentinel"]) assert.throws(() => authSelectAnswer(native, answer), (error) => error.code === "auth-selection-invalid" && !error.message.includes(answer || "sentinel"));
	for (const options of [[], [{}], [{ id: false }]]) assert.throws(() => authSelectAnswer({ options }, "1"), /auth-selection-invalid/);
});

test("actual pinned native Anthropic login accepts terminal choice 2 and completes copy-code exchange", async () => {
	const instant = 1_800_000_000_000;
	let authorization, request, selectCount = 0;
	const oauth = loadNativeAnthropicAuth({ now: () => instant, fetch: async (url, options) => {
		assert.equal(url, "https://platform.claude.com/v1/oauth/token");
		request = JSON.parse(options.body);
		return Response.json({ access_token: "sk-ant-oat-terminal-fixture", refresh_token: "rotated-fixture", expires_in: 3600 });
	} });
	const { options, output } = fixture();
	const result = await runAuth(["login", "claude"], {
		...options, interaction: null, terminalInput: { isTTY: true }, terminalOutput: {},
		openBrowserFn(url) { authorization = new URL(url); },
		createPrompt() { return { async question() { selectCount++; return authorization ? `fixture-code#${authorization.searchParams.get("state")}` : "2"; }, close() {} }; },
		configure: () => ({ auth: { login: async (_id, { interaction, signal }) => {
			const credential = await oauth.login({ ...interaction, signal });
			assert.equal(credential.access, "sk-ant-oat-terminal-fixture");
			assert.equal(credential.expires, instant + 55 * 60_000);
		} }, runtime: { status: async () => ({ state: "ready", connections: [] }) } }),
	});
	assert.equal(result, 0);
	assert.match(output.join(""), /1\. Browser login \(default\)/);
	assert.match(output.join(""), /2\. Copy code login \(headless\)/);
	assert.doesNotMatch(output.join(""), /sk-ant-oat-terminal-fixture|rotated-fixture/);
	assert.equal(selectCount, 2);
	assert.equal(request.grant_type, "authorization_code");
	assert.equal(request.code, "fixture-code");
	assert.equal(request.redirect_uri, "https://platform.claude.com/oauth/code/callback");
});

test("logout reports remote revocation separately from local disconnected status", async () => {
	for (const confirmed of [true, false]) {
		const { options, output } = fixture();
		const configure = options.configure;
		options.configure = (...args) => {
			const service = configure(...args);
			service.auth.logout = async () => ({ id: "claude", state: "disconnected", remoteRevocationConfirmed: confirmed });
			return service;
		};
		assert.equal(await runAuth(["logout", "claude"], options), 0);
		const value = JSON.parse(output.join(""));
		assert.deepEqual(value.logout, { id: "claude", state: "disconnected", remoteRevocationConfirmed: confirmed });
		assert.doesNotMatch(output.join(""), /private-token|private-group|credential/);
	}
});

test("a failed quota-status read cannot erase completed local logout evidence", async () => {
	const { options, output } = fixture();
	const configure = options.configure;
	options.configure = (...args) => {
		const service = configure(...args);
		service.runtime.status = async () => { throw new Error("private status diagnostic"); };
		return service;
	};
	assert.equal(await runAuth(["logout", "claude"], options), 0);
	const value = JSON.parse(output.join(""));
	assert.equal(value.logout.state, "disconnected");
	assert.equal(value.logout.remoteRevocationConfirmed, false);
	assert.equal(value.partial, true);
	assert.doesNotMatch(output.join(""), /private status diagnostic|private-group/);
});

// ── issue #867: auth's Valkey client has a command bound, and a Valkey failure is one plain line ─────────────────────

/** The fixture with a client of its own: what it was built with, its listeners, and whether it was asked to QUIT. */
function valkeyFixture(status) {
	const { output, options } = fixture();
	const client = { built: null, listeners: {}, quit: 0, disconnected: 0 };
	options.redisFn = (url, opts) => {
		client.built = { url, opts };
		return { on: (event, fn) => (client.listeners[event] = fn), quit: async () => void client.quit++, disconnect: () => void client.disconnected++ };
	};
	const configure = options.configure;
	options.configure = (...args) => {
		const service = configure(...args);
		service.runtime.status = status(client);
		service.quota.grantOneTrial = async () => status(client)();
		return service;
	};
	options.configFn = () => ({ authConnectionsFile: "/policy.json", valkeyUrl: "redis://127.0.0.1:6379", workerName: "host1" });
	return { output, options, client };
}
const lostAnswer = () => Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT", valkeyMayStillRun: true });
const down = "is it running? (`pi-dispatch up` in the deployment folder starts it)";

test("auth's Valkey client has the command bound and an error listener, so an outage prints no stack trace (#867)", async () => {
	const { VALKEY_COMMAND_TIMEOUT_MS } = await import("../src/connection.mjs");
	const { options, client } = valkeyFixture(() => async () => ({ connections: [] }));
	assert.equal(await runAuth(["status"], options), 0);
	assert.deepEqual(client.built, { url: "redis://127.0.0.1:6379", opts: { commandTimeoutMs: VALKEY_COMMAND_TIMEOUT_MS, disconnectTimeoutMs: 0 } });
	assert.equal(typeof client.listeners.error, "function");
	assert.equal(client.quit, 1, "a run Valkey answered still ends with QUIT");
});

test("a Valkey failure in auth is one plain line naming Valkey, by what failed, and exits 1 (#867)", async () => {
	const cases = [
		// A status read whose answer was lost on a Valkey that stopped answering.
		[["status"], () => async () => { throw lostAnswer(); }, `Subscription authentication: Valkey at redis://127.0.0.1:6379 did not answer (Command timed out). Run \`pi-dispatch auth status\` once it answers: ${down}\n`],
		// A client that never connected: the timeout says only that nothing answered, the client's own error says why.
		[["status"], (client) => async () => { client.listeners.error(new Error("nothing answers VALKEY_URL (127.0.0.1:6379), so whose Valkey it is cannot be judged yet")); throw Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT" }); }, `Subscription authentication: Valkey at redis://127.0.0.1:6379 did not answer (nothing answers VALKEY_URL (127.0.0.1:6379), so whose Valkey it is cannot be judged yet). Run \`pi-dispatch auth status\` once it answers: ${down}\n`],
		// After a login, which sends nothing to Valkey: the login finished, and the status read is what failed.
		[["login", "claude"], () => async () => { throw lostAnswer(); }, `Subscription authentication: the login finished, but Valkey at redis://127.0.0.1:6379 did not answer (Command timed out). Run \`pi-dispatch auth status\` once it answers: ${down}\n`],
		// Valkey's own refusal, quoted.
		[["status"], () => async () => { throw Object.assign(new Error("NOPERM User default has no permissions to run the 'get' command"), { name: "ReplyError", command: { name: "get" } }); }, "Subscription authentication: Valkey at redis://127.0.0.1:6379 refused GET (NOPERM User default has no permissions to run the 'get' command).\n"],
	];
	for (const [args, status, line] of cases) {
		const { output, options, client } = valkeyFixture(status);
		assert.equal(await runAuth(args, options), 1, line);
		assert.equal(output.join(""), line);
		assert.deepEqual([client.quit, client.disconnected], [0, 1], "no QUIT to wait out one more bound on a Valkey that stopped answering");
	}
	// A provider's request that timed out is no Valkey failure, whatever its code says.
	const { output, options } = valkeyFixture(() => async () => { throw Object.assign(new Error("connect ETIMEDOUT 203.0.113.9:443"), { code: "ETIMEDOUT" }); });
	assert.equal(await runAuth(["status"], options), 2);
	assert.equal(output.join(""), "Subscription authentication: auth-unavailable. Run auth status on the connection owner host.\n");
});

test("on real clients, auth against a closed port or a Valkey that never answers ends at its bound with the line and no stack trace (#867)", { timeout: 30_000 }, async () => {
	const { spawn } = await import("node:child_process");
	const { createServer } = await import("node:net");
	const sockets = new Set();
	const silent = createServer((s) => (sockets.add(s), s.on("error", () => {}), s.on("data", () => {})));
	await new Promise((r) => silent.listen(0, "127.0.0.1", r));
	const closed = createServer();
	await new Promise((r) => closed.listen(0, "127.0.0.1", r));
	const closedPort = closed.address().port;
	await new Promise((r) => closed.close(r));
	// In a process of its own, since ioredis prints "Unhandled error event" with console.error, which this one shares.
	const script = `
		const { runAuth } = await import(${JSON.stringify(new URL("../src/auth-cli.mjs", import.meta.url).href)});
		const { makeRedisClient } = await import(${JSON.stringify(new URL("../src/connection.mjs", import.meta.url).href)});
		process.exitCode = await runAuth(["status"], {
			configFn: () => ({ authConnectionsFile: "/policy.json", valkeyUrl: process.env.AUTH_TEST_URL, workerName: "h" }),
			configure: ({ redis }) => ({ runtime: { status: async () => { await redis.get("quota"); return { connections: [] }; } } }),
			// runAuth's own bound, made short for the test; a client runAuth asks for without one keeps none.
			redisFn: (url, opts) => makeRedisClient(url, opts?.commandTimeoutMs ? { ...opts, commandTimeoutMs: 400 } : opts),
		});`;
	const run = (url) => new Promise((resolve) => {
		const started = performance.now();
		const child = spawn(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, AUTH_TEST_URL: url }, stdio: ["ignore", "pipe", "pipe"] });
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		child.stderr.on("data", (d) => (out += d));
		const killer = setTimeout(() => child.kill("SIGKILL"), 15_000);
		child.on("close", (code) => (clearTimeout(killer), resolve({ code, out, took: performance.now() - started })));
	});
	try {
		for (const [url, said] of [[`redis://127.0.0.1:${closedPort}`, `nothing answers VALKEY_URL (127.0.0.1:${closedPort}), so whose Valkey it is cannot be judged yet`], [`redis://127.0.0.1:${silent.address().port}`, "Command timed out"]]) {
			const { code, out, took } = await run(url);
			assert.doesNotMatch(out, /Unhandled error event|\n\s+at /, out);
			assert.equal(out, `Subscription authentication: Valkey at ${url} did not answer (${said}). Run \`pi-dispatch auth status\` once it answers: ${down}\n`);
			assert.equal(code, 1);
			// The bound, plus the time it takes to start a node process and load the worker's modules.
			assert.ok(took < 8000, `${url}: ended at its bound (${Math.round(took)} ms)`);
		}
	} finally {
		for (const s of sockets) s.destroy();
		silent.close();
	}
});

test("auth trial says the grant may or may not have been made only when its compare-and-set was sent and lost its answer (#867)", async () => {
	// The trial reads the quota row (a GET), then writes it with a compare-and-set (EVAL), each through runAuth's client.
	// A GET lost before the write means the write was never sent, so nothing is said of a grant.
	const run = async (lost) => {
		const { output, options } = fixture();
		const sent = [];
		options.redisFn = () => ({
			on() {},
			quit: async () => {},
			disconnect() {},
			get: async () => { sent.push("GET"); if (lost === "GET") throw lostAnswer(); return null; },
			eval: async () => { sent.push("EVAL"); if (lost === "EVAL") throw lostAnswer(); return 1; },
		});
		options.configFn = () => ({ authConnectionsFile: "/policy.json", valkeyUrl: "redis://127.0.0.1:6379", workerName: "host1" });
		const configure = options.configure;
		options.configure = ({ redis, ...rest }) => {
			const service = configure({ redis, ...rest });
			service.quota.read = async () => (await redis.get("quota"), { version: 3 });
			service.quota.grantOneTrial = async () => ((await redis.eval("cas", 1, "quota")), { ok: true });
			return service;
		};
		const code = await runAuth(["trial", "claude"], options);
		return { code, said: output.join(""), sent };
	};
	assert.deepEqual(await run("GET"), { code: 1, said: `Subscription authentication: Valkey at redis://127.0.0.1:6379 did not answer (Command timed out). Run \`pi-dispatch auth status\` once it answers: ${down}\n`, sent: ["GET"] });
	assert.deepEqual(await run("EVAL"), { code: 1, said: `Subscription authentication: Valkey at redis://127.0.0.1:6379 did not answer (Command timed out). The trial grant may or may not have been made. Run \`pi-dispatch auth status\` once it answers: ${down}\n`, sent: ["GET", "EVAL"] });
	// Both answered: the trial is granted, and nothing is said of Valkey.
	assert.deepEqual(await run(null), { code: 0, said: (await run(null)).said, sent: ["GET", "EVAL"] });
	assert.doesNotMatch((await run(null)).said, /Valkey/);
});

test("auth logout keeps its evidence on a Valkey failure, says Valkey's line, and does not wait out a QUIT (#867)", async () => {
	const { output, options, client } = valkeyFixture(() => async () => { throw lostAnswer(); });
	assert.equal(await runAuth(["logout", "claude"], options), 0, "the logout itself is done");
	const [line, ...json] = output;
	assert.equal(line, `Subscription authentication: the logout finished, but Valkey at redis://127.0.0.1:6379 did not answer (Command timed out). Run \`pi-dispatch auth status\` once it answers: ${down}\n`);
	assert.deepEqual(JSON.parse(json.join("")).logout, { id: "claude", state: "disconnected", remoteRevocationConfirmed: false });
	assert.deepEqual([client.quit, client.disconnected], [0, 1]);
});

test("auth's line quotes no outage that ended before it: the client's error is forgotten when it goes ready (#867)", async () => {
	const { output, options } = valkeyFixture((client) => async () => {
		client.listeners.error(new Error("connect ECONNREFUSED 127.0.0.1:6379"));
		client.listeners.ready();
		throw lostAnswer();
	});
	assert.equal(await runAuth(["status"], options), 1);
	assert.equal(output.join(""), `Subscription authentication: Valkey at redis://127.0.0.1:6379 did not answer (Command timed out). Run \`pi-dispatch auth status\` once it answers: ${down}\n`);
});

test("on a real client, a trial's compare-and-set whose connection drops under it may or may not have been made (issue #843)", { timeout: 15_000 }, async () => {
	// The client is `makeRedisClient`'s bounded one, whose mark goes by what was written: the EVAL was on the socket when
	// the connection went, so Valkey may have run it, and the line says so. The read before it was answered.
	const { createServer } = await import("node:net");
	const { makeRedisClient } = await import("../src/connection.mjs");
	const sockets = new Set();
	const heard = [];
	const server = createServer((socket) => {
		sockets.add(socket);
		socket.on("error", () => {});
		socket.on("data", (data) => {
			const text = String(data);
			heard.push(text);
			if (/\r\neval\r\n/i.test(text)) return void socket.destroy();
			socket.write("+OK\r\n".repeat(text.match(/(?:^|\r\n)\*\d+\r\n/g)?.length ?? 0));
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const url = `redis://127.0.0.1:${server.address().port}`;
	try {
		const { output, options } = fixture();
		options.configFn = () => ({ authConnectionsFile: "/policy.json", valkeyUrl: url, workerName: "host1" });
		// runAuth's own bound, made short for the test.
		options.redisFn = (to, opts) => makeRedisClient(to, { ...opts, commandTimeoutMs: 300, context: {}, judge: async () => ({ host: "127.0.0.1", servername: null, pinned: null }) });
		const configure = options.configure;
		options.configure = ({ redis, ...rest }) => {
			const service = configure({ redis, ...rest });
			service.quota.read = async () => (await redis.get("quota"), { version: 3 });
			service.quota.grantOneTrial = async () => ((await redis.eval("cas", 1, "quota")), { ok: true });
			return service;
		};
		assert.equal(await runAuth(["trial", "claude"], options), 1);
		assert.equal(output.join(""), `Subscription authentication: Valkey at ${url} did not answer (Command timed out). The trial grant may or may not have been made. Run \`pi-dispatch auth status\` once it answers: ${down}\n`);
		assert.equal(heard.join("").match(/\r\neval\r\n/gi).length, 1, "the compare-and-set was never sent a second time");
	} finally {
		for (const s of sockets) s.destroy();
		server.close();
	}
});


test("a browser sign-in (login --frames): the link and code as frames, a question asked in the console's words and answered from stdin, the outcome a last frame, never a token (#1193)", async () => {
	const { PassThrough } = await import("node:stream");
	const { LOGIN_ASKS_MAX, loginAskOf, loginFrameOf } = await import("../src/auth-login-frames.mjs");
	const stdin = new PassThrough();
	const out = [];
	const asked = [];
	const service = {
		auth: {
			login: async (_id, { interaction }) => {
				await interaction.notify({ type: "auth_url", url: "https://auth.openai.com/oauth/authorize?client_id=x" });
				await interaction.notify({ type: "auth_url", url: "https://evil.example/phish" });
				await interaction.notify({ type: "device_code", code: "ABCD-1234" });
				const pasted = await interaction.prompt({ type: "text", message: "Paste the redirect URL" });
				asked.push(pasted);
				const plan = await interaction.prompt({ type: "select", message: "Which plan?", options: [{ id: "plus", label: "Plus‮ evil" }, { id: "pro", label: "Pro" }] });
				asked.push(plan);
				return { state: "connected", credential: "private-token" };
			},
		},
		runtime: { status: async () => assert.fail("nothing is read once it is stored: a slow Valkey would hold up the word that it is (#1756)") },
	};
	const lines = () => out.join("").split("\n").filter(Boolean).map((l) => JSON.parse(l));
	const run = runAuth(["login", "chatgpt", "--frames"], { write: (v) => out.push(v), writeErr: () => {}, configure: () => service, configFn: () => ({ authConnectionsFile: "/p.json", valkeyUrl: "redis://localhost", workerName: "h" }), redisFn: () => ({ quit: async () => {} }), terminalInput: stdin });
	await new Promise((r) => setTimeout(r, 20));
	stdin.write(`${JSON.stringify({ answer: "http://127.0.0.1:1455/auth/callback?code=c&state=s" })}\n`);
	await new Promise((r) => setTimeout(r, 20));
	stdin.write(`${JSON.stringify({ answer: "2" })}\n`);
	assert.equal(await run, 0);
	const frames = lines();
	assert.deepEqual(frames.map((f) => f.t), ["link", "code", "ask", "ask", "done"], "the phishing link is never relayed");
	assert.equal(frames[0].url, "https://auth.openai.com/oauth/authorize?client_id=x");
	assert.deepEqual(frames[2], { t: "ask", kind: "text", hint: "callback-url" });
	assert.deepEqual(frames[3].options, [{ n: 1, label: "Plus evil" }, { n: 2, label: "Pro" }], "a label cleaned of its controls");
	assert.deepEqual(frames.at(-1), { t: "done", state: "connected" });
	assert.deepEqual(asked, ["http://127.0.0.1:1455/auth/callback?code=c&state=s", "pro"]);
	assert.doesNotMatch(out.join(""), /private-token/);
	assert.equal(loginFrameOf({ type: "auth_url", url: "http://claude.ai/x" }), null, "https only");
	assert.equal(loginFrameOf({ type: "device_code", code: "<script>" }), null);
	assert.deepEqual(loginAskOf({ type: "text", message: "Paste the code" }), { t: "ask", kind: "text", hint: "code" });
	// A cancel ends the login with its own code, as a last frame.
	const stdin2 = new PassThrough();
	const out2 = [];
	const cancelled = runAuth(["login", "claude", "--frames"], { write: (v) => out2.push(v), writeErr: () => {}, configure: () => ({ auth: { login: async (_id, { interaction }) => interaction.prompt({ type: "text", message: "code" }) } }), configFn: () => ({ authConnectionsFile: "/p.json", valkeyUrl: "redis://localhost", workerName: "h" }), redisFn: () => ({ quit: async () => {} }), terminalInput: stdin2 });
	await new Promise((r) => setTimeout(r, 20));
	stdin2.write(`${JSON.stringify({ cancel: true })}\n`);
	assert.equal(await cancelled, 2);
	assert.deepEqual(JSON.parse(out2.join("").trim().split("\n").at(-1)), { t: "failed", code: "auth-login-cancelled" });
	assert.ok(LOGIN_ASKS_MAX >= 2);
	assert.equal(await runAuth(["logout", "claude", "--frames"], { writeErr: () => {} }), 2, "frames are a login's alone");
});

test("a frames login whose stdin ends (its worker or console gone) is aborted at once and its process exits 2 seconds on, whatever the provider's flow does; its own end arms nothing (security review of #1293 PR 6b)", async () => {
	const { PassThrough } = await import("node:stream");
	const config = () => ({ authConnectionsFile: "/p.json", valkeyUrl: "redis://localhost", workerName: "h" });
	// A provider flow that ignores its signal and never settles: a device code still being polled.
	const stdin = new PassThrough();
	const out = [];
	const exits = [];
	const timers = [];
	let signal = null;
	const run = runAuth(["login", "claude", "--frames"], { write: (v) => out.push(v), writeErr: () => {}, configure: () => ({ auth: { login: (_id, opts) => { signal = opts.signal; return new Promise(() => {}); } } }), configFn: config, redisFn: () => ({ quit: async () => {} }), terminalInput: stdin, exitProcess: (code) => exits.push(code), setTimer: (fn, ms) => { timers.push({ fn, ms }); return { unref() {} }; } });
	await new Promise((r) => setTimeout(r, 20));
	stdin.end();
	await new Promise((r) => setTimeout(r, 20));
	assert.equal(out.length, 0, "a login that hears the abort says itself how it ended");
	timers[0].fn();
	assert.equal(await run, 2);
	assert.deepEqual(JSON.parse(out.join("").trim().split("\n").at(-1)), { t: "failed", code: "auth-login-cancelled" });
	assert.equal(signal.aborted, true, "the provider's flow is told to stop");
	assert.deepEqual(timers.map((t) => t.ms), [1000, 2000]);
	assert.deepEqual(exits, [], "not yet");
	timers[1].fn();
	assert.deepEqual(exits, [2], "and the process ends whatever its flow left running");
	// A login that finished closes its own reader: no abort, no exit armed.
	const done = new PassThrough();
	const later = [];
	const ok = await runAuth(["login", "claude", "--frames"], { write: () => {}, writeErr: () => {}, configure: () => ({ auth: { login: async () => ({}) }, runtime: { status: async () => ({ connections: [{ id: "claude", state: "connected" }] }) } }), configFn: config, redisFn: () => ({ quit: async () => {} }), terminalInput: done, exitProcess: (code) => later.push(code), setTimer: (fn, ms) => { later.push(ms); return { unref() {} }; } });
	assert.equal(ok, 0);
	done.end();
	await new Promise((r) => setTimeout(r, 20));
	assert.deepEqual(later, [], "the input ending after the login is over arms nothing");
});

test("a cancel once the code was sent: the login says itself how it ended, and one whose sign-in is written is done (#1756)", async () => {
	const { PassThrough } = await import("node:stream");
	const run = async (login) => {
		const stdin = new PassThrough(), out = [];
		const ended = runAuth(["login", "claude", "--frames"], { write: (v) => out.push(v), writeErr: () => {}, configure: () => ({ auth: { login }, runtime: { status: () => new Promise(() => {}) } }), configFn: () => ({ authConnectionsFile: "/p.json", valkeyUrl: "redis://localhost", workerName: "h" }), redisFn: () => ({ quit: async () => {} }), terminalInput: stdin });
		await new Promise((r) => setTimeout(r, 20));
		stdin.write(`${JSON.stringify({ answer: "code" })}\n`);
		await new Promise((r) => setTimeout(r, 20));
		stdin.write(`${JSON.stringify({ cancel: true })}\n`);
		await ended;
		return JSON.parse(out.join("").trim().split("\n").at(-1));
	};
	let asked = null;
	const exchange = (hears) => async (_id, { interaction, signal }) => {
		asked = interaction;
		await interaction.prompt({ type: "text", message: "code" });
		await new Promise((resolve, reject) => { setTimeout(resolve, 80); if (hears) signal.addEventListener("abort", () => reject(signal.reason), { once: true }); });
		return { id: "claude", state: "connected", loginEnds: { basis: "expected", from: 5, to: 9 } };
	};
	assert.deepEqual(await run(exchange(true)), { t: "failed", code: "auth-login-cancelled" }, "the exchange is stopped");
	assert.deepEqual(await run(exchange(false)), { t: "done", state: "connected", ends: { basis: "expected", from: 5, to: 9 } }, "it was too late, and until when goes with it");
	assert.equal(asked.codePage, true, "a sign-in from the console takes the page that shows a code");
});
