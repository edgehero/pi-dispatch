import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { entryExitCode } from "../src/cli.mjs";
import { resolveGitLabSelfId } from "@edgehero/pi-dispatch/gitlab-identity";
import { startReceiver as startReceiverReal } from "../src/start.mjs";

// Issue #464 (gate round 3): never this host's Valkey. Every boot here is judged as answering, unless a test judges it.
const startReceiver = (env, deps = {}) => startReceiverReal(env, { judgeValkey: async () => {}, ...deps });
import { tempDir } from "./helpers/temp-dir.mjs";

// The committed unified triggers file, addressed absolutely so loadReceiverConfig's real fs reads
// succeed regardless of the test runner's cwd. Every side-effecting collaborator (gh, Valkey, socket) is
// injected, so this suite touches none of them.
const TRIGGERS_PATH = fileURLToPath(new URL("../../deploy/triggers.json", import.meta.url));
const SECRET = "shh";

function baseEnv(overrides = {}) {
	return { WEBHOOK_SECRET: SECRET, PI_TRIGGERS_FILE: TRIGGERS_PATH, ...overrides };
}

const okAuth = async () => ({ selfId: 12345, source: "gh" });
const throwingAuth = async () => {
	throw Object.assign(new Error("no identity"), { piDispatchConfig: true });
};
const stubQueue = () => ({ add: async () => {}, close: async () => {} });

/**
 * A gitlab-only triggers file, written to a real temp path because `startReceiver` owns its own
 * `loadReceiverConfig` call and reads the filesystem itself (only the network/socket collaborators are
 * injectable). This is the deployment shape that could not boot at all before issue #99: no github rules,
 * so no `/` endpoint, so no webhook secret to supply and no `gh` CLI to install.
 */
const GITLAB_ONLY_TRIGGERS_PATH = (() => {
	const dir = tempDir("receiver-start-gitlab-only-");
	const path = join(dir, "triggers.json");
	writeFileSync(path, JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi:frontend"] }, run: { kind: "gitlab", flow: "gl-fix" } }] }), "utf8");
	return path;
})();

/** A gitlab-only env: the gitlab endpoint fully configured, and NOTHING naming github -- no secret, no source. */
function gitlabOnlyEnv(overrides = {}) {
	return {
		PI_TRIGGERS_FILE: GITLAB_ONLY_TRIGGERS_PATH,
		GITLAB_WEBHOOK_MODE: "token",
		GITLAB_WEBHOOK_SECRET: "gl-secret",
		GITLAB_TOKEN: "glpat-x",
		...overrides,
	};
}

/** The gitlab arm's injected collaborators, so the boot touches no GitLab instance. */
const gitlabFakes = {
	resolveGitLabSelfId: async () => 4242,
	makeResolveAuthority: () => async () => ({ authorized: true }),
};

/**
 * Run `fn` with `process.stdout.write` captured, returning the receiver's single-object log LINES parsed
 * back. `startReceiver` writes them itself (the sink is deliberately not injectable -- one line, one
 * object, one place), so capturing the stream is how a boot decision gets asserted.
 */
// The collector is INJECTED into the code under test, never installed over `process.stdout.write`.
// `node --test` runs each file in a child process that serialises its own results over that same stdout,
// so a helper holding a replacement across an `await` swallows the runner's result frames -- three tests
// in `worker/test/start-wiring.test.mjs` were reported as never existing at all, exit code 0 (issue #266).
async function bootLogLines(fn) {
	const chunks = [];
	const write = (chunk) => (chunks.push(String(chunk)), true);
	await fn(write);
	return chunks
		.join("")
		.split("\n")
		.filter((line) => line.startsWith("{"))
		.map((line) => JSON.parse(line));
}

/**
 * `startReceiver` with the watch closer drained before returning. Since issue #301 EVERY boot arms the
 * triggers watch -- including here, where `baseEnv` points `PI_TRIGGERS_FILE` at the repo's own
 * `deploy/triggers.json` -- so a call that does not drain leaves a real FSWatcher on a repo directory for
 * the life of the test process. Draining immediately is safe for everything this file asserts: the
 * handler and the server outlive the closer, only the watch dies. The tests that assert on the watch
 * itself pass their own `closers` and close by hand.
 */
async function startReceiverClosed(env, deps) {
	const closers = [];
	try {
		return await startReceiver(env, { ...deps, closers });
	} finally {
		for (const c of closers) c.close();
	}
}

/** A createServer fake that records the handler and the listen args and never opens a socket. */
function capturingServer() {
	const captured = {};
	const server = {
		listen: (port, bind, cb) => {
			captured.listen = { port, bind };
			cb?.();
			return server;
		},
		close: (cb) => cb?.(),
	};
	const createServer = (handler) => {
		captured.handler = handler;
		return server;
	};
	return { captured, createServer };
}

/** GitHub's `X-Hub-Signature-256` shape, computed the same way GitHub computes it. */
function sign(secret, raw) {
	return "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
}

/** EventEmitter-backed request mock: real streams are EventEmitters, so `on`/`emit` come for free. */
function mockReq({ method = "POST", headers = {} } = {}) {
	const req = new EventEmitter();
	req.method = method;
	req.headers = headers;
	req.destroyed = false;
	req.destroy = () => {
		req.destroyed = true;
	};
	return req;
}

/** Plain object response mock recording writeHead/statusCode/end -- no real socket. */
function mockRes() {
	return {
		statusCode: 0,
		writeHead(status, headers) {
			this.statusCode = status;
			this.headers = headers;
			return this;
		},
		end(body) {
			this.body = body;
			return this;
		},
	};
}

/** Drive a handler: attach synchronously, then feed the raw bytes and await completion. */
async function drive(handler, req, res, raw) {
	const done = handler(req, res);
	if (raw !== undefined) {
		req.emit("data", Buffer.from(raw, "utf8"));
		req.emit("end");
	}
	await done;
}

function headersFor(event, delivery, raw) {
	return {
		"content-type": "application/json",
		"x-hub-signature-256": sign(SECRET, raw),
		"x-github-event": event,
		"x-github-delivery": delivery,
	};
}

test("HARD-FAIL: an unresolvable identity rejects and NO server is ever created", async () => {
	const { captured, createServer } = capturingServer();
	const closers = [];
	await assert.rejects(
		startReceiver(baseEnv(), { makeAuth: throwingAuth, makeQueueFn: stubQueue, createServer, closers }),
		(e) => e.piDispatchConfig === true,
	);
	// The guard did not boot disarmed: without selfId neither the handler nor the listen happened.
	assert.equal(captured.handler, undefined, "the handler must never be built without selfId");
	assert.equal(captured.listen, undefined, "the receiver must never listen without the bot-loop guard");
	// And the watch never armed (issue #301): `closers.push(watchTriggers(...))` is deliberately the LAST
	// fallible step in the boot, so a refusal can never leave a closer with no one to drain it. This call
	// bypasses the draining helper on purpose -- an empty array is the assertion, and a helper that
	// drains would make it true by cleanup instead of by placement.
	assert.equal(closers.length, 0, "a refused boot must arm NOTHING: whatever sat here would be an FSWatcher no teardown reaches");
});

// Issue #464 (gate round 3): a refused receiver used to keep running and listening with a queue that could never
// connect. The Valkey is judged before the queue is built and before listen, by the rule every client applies.
test("a refused Valkey stops the receiver before its queue or its listen (exit 2), and nothing answering ends it (exit 1), never a dead queue (#464)", async () => {
	const refusal = Object.assign(new Error("the Valkey VALKEY_URL reaches is refused: [::1]:16583 is held by gx467l (uid 1511)"), { piDispatchConfig: true, valkeyRefused: true });
	for (const [err, config] of [[refusal, true], [new Error("nothing answers VALKEY_URL (127.0.0.1:6379), so whose Valkey it is cannot be judged yet"), false]]) {
		const { captured, createServer } = capturingServer();
		const asked = [];
		let queues = 0;
		await assert.rejects(
			startReceiverReal(baseEnv({ VALKEY_URL: "redis://localhost:16583" }), {
				makeAuth: okAuth,
				makeQueueFn: (...a) => (queues++, stubQueue(...a)),
				createServer,
				closers: [],
				judgeValkey: async (url, opts) => {
					asked.push([url, typeof opts.now]);
					throw err;
				},
			}),
			(e) => e === err && (e.piDispatchConfig === true) === config,
		);
		assert.deepEqual(asked, [["redis://localhost:16583", "function"]]);
		assert.equal(queues, 0, "no queue was built on it");
		assert.equal(captured.listen, undefined, "and nothing listens");
	}
});

test("happy path binds the configured host and port (defaults) and returns the server", async () => {
	const { captured, createServer } = capturingServer();
	const server = await startReceiverClosed(baseEnv(), { makeAuth: okAuth, makeQueueFn: stubQueue, createServer });
	assert.equal(captured.listen.bind, "0.0.0.0");
	assert.equal(captured.listen.port, 3000);
	assert.ok(server, "startReceiver returns the server for tests and keep-alive");
});

test("RECEIVER_PORT/RECEIVER_BIND overrides reach listen", async () => {
	const { captured, createServer } = capturingServer();
	await startReceiverClosed(baseEnv({ RECEIVER_PORT: "8080", RECEIVER_BIND: "127.0.0.1" }), {
		makeAuth: okAuth,
		makeQueueFn: stubQueue,
		createServer,
	});
	assert.equal(captured.listen.port, 8080);
	assert.equal(captured.listen.bind, "127.0.0.1");
});

test("the makeReceiver handler is wired to createServer and a signed delivery enqueues onto the stub queue", async () => {
	const { captured, createServer } = capturingServer();
	const adds = [];
	const queue = {
		add: async (name, data, opts) => {
			adds.push({ name, data, opts });
			return { id: opts?.jobId };
		},
		close: async () => {},
	};
	await startReceiverClosed(baseEnv(), { makeAuth: okAuth, makeQueueFn: () => queue, createServer });
	assert.equal(typeof captured.handler, "function", "the makeReceiver handler was passed to createServer");

	// Drive a real signed issues.labeled through the wired handler; the triggers file maps pi:frontend.
	const payload = {
		action: "labeled",
		sender: { id: 1 },
		repository: { full_name: "octo/repo" },
		issue: { number: 42, title: "T", body: "B", labels: [{ name: "pi:frontend" }] },
	};
	const raw = JSON.stringify(payload);
	const req = mockReq({ headers: headersFor("issues", "d-wired", raw) });
	const res = mockRes();
	await drive(captured.handler, req, res, raw);

	assert.equal(res.statusCode, 202);
	assert.equal(adds.length, 1);
	assert.equal(adds[0].data.kind, "github");
	assert.equal(adds[0].data.flow, "frontend-fix");
});

// --- the github arm is conditional, like the other three (issue #99) -------------------------------
//
// Before this, `makeAuth(cfg.github)` ran unconditionally at boot while the gitlab/forgejo/azure arms were
// each gated on their own config. With GITHUB_AUTH_SOURCE defaulting to `gh`, that meant a GitLab-only
// deployment had to have the GitHub CLI installed and logged in -- and a WEBHOOK_SECRET for an endpoint it
// never served -- or it could not start. Both directions are pinned: skipped when github is not served,
// still a hard-fail boot gate when it is.

test("a gitlab-only deployment boots without ever calling makeAuth, and says so in one log line", async () => {
	const { captured, createServer } = capturingServer();
	// An auth fake that FAILS the test if it is reached, rather than one that returns a stub: the property is
	// "never called", and a stub would let a silent regression (github arm still resolving identity) pass.
	const forbiddenAuth = async () => assert.fail("makeAuth must not be called on a deployment that serves no github");

	const lines = await bootLogLines(async (write) => {
		const server = await startReceiverClosed(gitlabOnlyEnv(), { write, makeAuth: forbiddenAuth, makeQueueFn: stubQueue, createServer, ...gitlabFakes });
		assert.ok(server, "the receiver boots and returns its server -- this deployment could not start at all before");
	});

	assert.equal(captured.listen.port, 3000, "it really listened, on the usual port");
	assert.equal(typeof captured.handler, "function");

	// The skip is EXPLICIT in the log, so an operator debugging "my label trigger does nothing" sees the
	// reason on the boot line instead of inferring it from an absent one.
	const skipped = lines.find((l) => l.event === "github_arm_skipped");
	assert.ok(skipped, `the skip must be logged; boot lines were: ${JSON.stringify(lines)}`);
	assert.match(skipped.reason, /github triggers/);
	assert.match(skipped.reason, /GITHUB_AUTH_SOURCE/, "the reason names both signals, which are the two ways out");
	assert.match(skipped.reason, /GITHUB_INGEST unset/, "and the setting that overrides them (issue #879), the third way out");
	assert.equal(lines.some((l) => l.event === "self_identity" && l.forge === undefined), false, "no github identity line, because no github identity was resolved");
	// The gitlab arm is untouched by any of this: its own identity resolution still ran, hard-fail as ever.
	assert.equal(lines.find((l) => l.event === "self_identity" && l.forge === "gitlab")?.id, 4242);
});

test("a github-serving deployment still HARD-FAILS when makeAuth throws -- no server, guard never disarmed", async () => {
	// The unchanged direction. `baseEnv()` reads the committed github triggers file, so servesGithub is true
	// and identity resolution is the boot gate it always was (the sibling test at the top of this file
	// asserts the same for the default env; this one states the coupling in servesGithub's terms).
	const { captured, createServer } = capturingServer();
	await assert.rejects(
		startReceiverClosed(baseEnv(), { makeAuth: throwingAuth, makeQueueFn: stubQueue, createServer }),
		(e) => e.piDispatchConfig === true,
	);
	assert.equal(captured.handler, undefined, "the handler must never be built without selfId");
	assert.equal(captured.listen, undefined, "the receiver must never listen without the bot-loop guard");
});

test("GITHUB_INGEST=poll boots a receiver whose triggers name github, resolves no GitHub identity, 404s `/`, and says why (issue #879)", async () => {
	// The deployment of docs/polling.md's "GitHub only" trap: GitHub polled, GitLab by webhook, one `.env`, one triggers
	// file holding both forges' rules, and the app source `setup github --no-webhook` writes. Before the setting this
	// refused to boot for want of a WEBHOOK_SECRET.
	const path = join(tempDir("receiver-start-polled-github-"), "triggers.json");
	writeFileSync(path, JSON.stringify({ triggers: [
		{ on: { type: "label", any: ["pi:frontend"] }, run: { kind: "gitlab", flow: "gl-fix" } },
		{ on: { type: "label", any: ["pi:frontend"] }, run: { kind: "github", flow: "frontend-fix" } },
	] }), "utf8");
	const env = gitlabOnlyEnv({ PI_TRIGGERS_FILE: path, GITHUB_INGEST: "poll", GITHUB_AUTH_SOURCE: "app", GITHUB_APP_ID: "1", GITHUB_APP_INSTALLATION_ID: "2", GITHUB_APP_PRIVATE_KEY_PATH: path });
	const { captured, createServer } = capturingServer();
	const lines = await bootLogLines((write) =>
		startReceiverClosed(env, { write, makeAuth: async () => assert.fail("no github arm under GITHUB_INGEST=poll"), makeQueueFn: stubQueue, createServer, ...gitlabFakes }),
	);
	const skipped = lines.find((l) => l.event === "github_arm_skipped");
	assert.ok(skipped, `the skip is logged; boot lines were: ${JSON.stringify(lines)}`);
	assert.match(skipped.reason, /GITHUB_INGEST=poll/, "the line names the rule that decided, not the inference it overrode");
	assert.match(skipped.reason, /pi-dispatch-receiver poll/);
	assert.equal(lines.find((l) => l.event === "self_identity" && l.forge === "gitlab")?.id, 4242, "the other forge's arm ran as ever");

	const payload = JSON.stringify({ action: "labeled", sender: { id: 1 }, repository: { full_name: "octo/repo" }, issue: { number: 42, labels: [{ name: "pi:frontend" }] } });
	const req = mockReq({ headers: headersFor("issues", "d-polled", payload) });
	req.url = "/";
	const res = mockRes();
	await drive(captured.handler, req, res, payload);
	assert.equal(res.statusCode, 404, "no GitHub route: a delivery nothing should send is refused as unrouted, not verified against a secret");
});

test("an explicit GITHUB_AUTH_SOURCE re-arms the boot gate even with no github triggers", async () => {
	// Explicit intent wins in the loader, and this is what that costs: the endpoint exists, so identity
	// resolution is mandatory again and an unresolvable one is still a refusal to boot.
	const { captured, createServer } = capturingServer();
	const env = gitlabOnlyEnv({ WEBHOOK_SECRET: SECRET, GITHUB_AUTH_SOURCE: "pat", GITHUB_PAT: "ghp_x" });
	await assert.rejects(
		startReceiverClosed(env, { makeAuth: throwingAuth, makeQueueFn: stubQueue, createServer, ...gitlabFakes }),
		(e) => e.piDispatchConfig === true,
	);
	assert.equal(captured.listen, undefined, "an armed github endpoint with no identity must not listen");
});

test("a github-free deployment 404s `/` -- the skipped identity resolution and the absent route are one decision", async () => {
	// The coupling, end to end through the real wiring: `selfId` is undefined here, so a mounted `/` would
	// run the bot-loop guard comparing every sender against undefined. The route must therefore be gone, and
	// this asserts it through the handler startReceiver actually built rather than through makeReceiver alone.
	const { captured, createServer } = capturingServer();
	await bootLogLines((write) =>
		startReceiverClosed(gitlabOnlyEnv(), { write, makeAuth: async () => assert.fail("no github arm here"), makeQueueFn: stubQueue, createServer, ...gitlabFakes }),
	);

	const payload = JSON.stringify({ action: "labeled", sender: { id: 1 }, repository: { full_name: "octo/repo" }, issue: { number: 42, labels: [{ name: "pi:frontend" }] } });
	const req = mockReq({ headers: headersFor("issues", "d-nogithub", payload) });
	req.url = "/";
	const res = mockRes();
	await drive(captured.handler, req, res, payload);
	assert.equal(res.statusCode, 404, "not 401: an endpoint that answers is an endpoint an operator can believe is armed");
});

test("the github closer resolver is built over the boot auth object's OWN mintToken and reaches the wired handler", async () => {
	// The wiring claim of issue #231, end to end through startReceiver: the SAME auth object that
	// hard-fail resolved selfId is what the closer resolver mints through -- identity and mint capability
	// are one credential decision, which is exactly why the receiver-side missing-resolver 503 is
	// unreachable in a wired receiver. The factory is injected (the DI convention every resolver build in
	// start.mjs follows) and handed a minter; the test proves that minter is the boot auth object's, by
	// watching the mint land there when a signed close delivery drives the handler startReceiver built.
	const dir = tempDir("receiver-start-close-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "issue", action: ["closed"], number: 40 }, run: { kind: "github", flow: "deploy" } }] }), "utf8");

	const { captured, createServer } = capturingServer();
	const mints = [];
	const auth = { selfId: 12345, source: "pat", mintToken: async (job) => (mints.push(job), "ghs_x") };
	const adds = [];
	const queue = { add: async (name, data, opts) => (adds.push({ name, data, opts }), { id: opts?.jobId }), close: async () => {} };
	const makeResolveGitHubAuthority = ({ mintToken }) =>
		async (repo, login) => {
			// The resolver the factory hands back mints through what it was given; a wiring that built it
			// over anything but auth.mintToken leaves `mints` empty and fails below.
			const token = await mintToken({ repo });
			assert.equal(token, "ghs_x", "the token is the boot auth object's answer");
			assert.equal(login, "closer-login", "the subset's sender.login reaches the resolver");
			return { authorized: true };
		};

	await bootLogLines((write) =>
		startReceiverClosed({ WEBHOOK_SECRET: SECRET, PI_TRIGGERS_FILE: triggersPath }, { write, makeAuth: async () => auth, makeQueueFn: () => queue, createServer, makeResolveGitHubAuthority }),
	);

	const payload = JSON.stringify({
		action: "closed",
		sender: { id: 7, login: "closer-login" },
		repository: { full_name: "octo/repo" },
		issue: { number: 40, title: "T", body: "B" },
	});
	const res = mockRes();
	await drive(captured.handler, mockReq({ headers: headersFor("issues", "d-close-wired", payload) }), res, payload);

	assert.equal(res.statusCode, 202, "the close one-shot fired through the wired resolver");
	assert.deepEqual(mints, [{ repo: "octo/repo", permissions: { metadata: "read" } }], "one mint, job-shaped, repo-scoped AND narrowed to metadata:read -- the lookup token must not be able to write");
	assert.equal(adds.length, 1);
	assert.equal(adds[0].data.flow, "deploy");
	assert.deepEqual(adds[0].data.trigger.sender, { id: 7 }, "the login served the lookup and never entered the job");
});

test("a config refusal exits 2, so a supervisor stops instead of restart-looping forever", () => {
	// The unit execs THIS file, not cli.mjs, so cli.mjs's entryExitCode -- and the reason it exists,
	// "a supervisor restarting on exit 2 would loop on a config that can never parse" -- never reached a
	// real deployment. Every receiver config error exited 1, and deploy/receiver.service pairs
	// Restart=on-failure with RestartSec=5 and (until #187) no RestartPreventExitStatus and no start
	// limit: an unbounded five-second loop, one JSON line per iteration, no failed-unit state to notice.
	//
	// Driven as a SUBPROCESS because an exit code is the whole assertion: the entry guard only runs when
	// this module is argv[1], which is exactly the path the unit takes and the path no in-process test
	// can reach. A refusal is answered before any socket or queue connection, so this costs no network.
	const dir = tempDir("pi-recv-exit-");
	const triggers = join(dir, "triggers.json");
	writeFileSync(triggers, JSON.stringify({ triggers: [{ on: { type: "label", any: ["x"] }, run: { kind: "gitlab", flow: "f", replicas: 99 } }] }));

	// BOUNDED (issue #373). `spawnSync` blocks this process's event loop, so a child that hangs instead of
	// refusing would hang the whole file: `npm test` sets no timeout at all, and a runner's own per-file
	// timeout is a timer on the very loop this call is blocking. The bound is the round's rule, 6x the
	// worst measured (13.4s once with two suites and test-count-check running beside it, against a usual
	// 0.2-0.5s), and it only ever costs time on the failure path. SIGKILL rather than the default SIGTERM
	// because `spawnSync` waits for the child to EXIT: a catchable signal lets a slow or hung shutdown
	// outlive the bound (measured, a 2s handler held a 300ms bound for 2.3s, and returned that child's own
	// status alongside the timeout, which is exactly why `r.error` is read BEFORE the status). It is not about
	// a handler turning a hang into a clean exit: this child refuses at config load, before any handler exists.
	const HANG_BOUND_MS = 80_000;
	const r = spawnSync(process.execPath, [fileURLToPath(new URL("../src/start.mjs", import.meta.url))], {
		env: { PATH: process.env.PATH, PI_TRIGGERS_FILE: triggers, WEBHOOK_SECRET: "s" },
		encoding: "utf8",
		timeout: HANG_BOUND_MS,
		killSignal: "SIGKILL",
	});

	assert.equal(r.error?.code, undefined, `the child must exit on its own; killed after ${HANG_BOUND_MS}ms means it hung instead of refusing`);
	assert.equal(r.status, 2, "a determinate config refusal is EXIT_POLICY, never the retryable 1");
	const line = JSON.parse(r.stderr.trim().split("\n").at(-1));
	assert.equal(line.event, "receiver_start_failed");
	assert.match(line.reason, /run\.replicas must be an integer/, "and the reason names the entry, not just the file");
});

test("a TRANSIENT identity failure at boot exits 1, so the supervisor brings the receiver back", async () => {
	// Issue #316, and this is the consequence that made it urgent rather than latent. Identity resolution
	// here is hard-fail by design, and every failure used to be tagged: a forge restarting, answering 502,
	// or refusing a connection during the seconds the receiver booted therefore produced EXIT_POLICY, which
	// deploy/receiver.service's RestartPreventExitStatus=2 deliberately leaves STOPPED. Nothing redelivers
	// a webhook to a process that is not listening, so the first signal was a human noticing that nothing
	// had run.
	//
	// Asserted through the pure resolver plus the pure mapping rather than a second subprocess: the two
	// halves are what a real boot composes, and neither needs a socket to be true.
	const transient = [
		["the instance refused the connection", async () => { throw new Error("connect ECONNREFUSED 10.0.0.5:443"); }],
		["the instance answered 502 mid-restart", async () => ({ ok: false, status: 502, headers: new Headers() })],
		["a proxy returned something that is not JSON", async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => { throw new Error("bad json"); } })],
	];
	for (const [name, fetchFn] of transient) {
		const err = await resolveGitLabSelfId({ apiUrl: "https://gl.internal", token: "glpat-x", fetchFn }).then(
			() => null,
			(e) => e,
		);
		assert.ok(err, `${name} must still fail closed -- an unresolved id disarms the bot-loop guard`);
		assert.equal(err.piDispatchConfig, undefined, `${name} is not a misconfiguration`);
		assert.equal(entryExitCode(err), 1, `${name} must exit 1, which Restart=on-failure brings back`);
	}

	// And the bound, in the same shape: the cases an operator really does have to fix still stop the
	// service, because restarting into an untrusted CA or a scope-less token only hides the message.
	const determinate = [
		["a private CA the host does not trust", async () => { throw new TypeError("fetch failed", { cause: new Error("unable to verify the first certificate") }); }],
		["a token that is not authorized", async () => ({ ok: false, status: 401, headers: new Headers() })],
	];
	for (const [name, fetchFn] of determinate) {
		const err = await resolveGitLabSelfId({ apiUrl: "https://gl.internal", token: "glpat-x", fetchFn }).then(
			() => null,
			(e) => e,
		);
		assert.equal(err?.piDispatchConfig, true, `${name} is the operator's to fix`);
		assert.equal(entryExitCode(err), 2, `${name} must stay stopped rather than restart-loop`);
	}
});

test("the INFRA half of the mapping is untouched -- only a tagged config refusal becomes 2", () => {
	// The pair matters: mapping everything to 2 would stop a supervisor restarting a receiver whose Valkey
	// was merely down, which is exactly what Restart=on-failure exists for. Asserted against the pure
	// function rather than a second subprocess, because every infra failure a real boot could produce
	// (a dead queue, a bound port) is one where the process either RETRIES or serves -- there is no
	// infra path that exits promptly enough to spawn in a unit test without risking a hang.
	const config = Object.assign(new Error("bad triggers"), { piDispatchConfig: true });
	assert.equal(entryExitCode(config), 2);
	assert.equal(entryExitCode(new Error("ECONNREFUSED")), 1);
	assert.equal(entryExitCode(undefined), 1);
});

test("the triggers watch ARMS under test, and a shut-down watch writes NOTHING (issue #301)", async () => {
	// The pre-#301 shape muted this defect instead of closing it: the watch was armed only when
	// `createServer === http.createServer`, so under injection it never existed, nothing could leak, and
	// nothing could prove the arming line fires either. This is the receiver's copy of the worker's
	// "the live-edit watchers are CLOSED with the worker that armed them", with one difference worth
	// knowing when reading the assertions: `reloadTriggers` is SYNCHRONOUS, so the receiver has no
	// in-flight-reload window -- the closer's silence here comes from the closed FSWatcher and the
	// cancelled debounce, and `reloadLog`'s own gate is pinned by the worker's unit test.
	const dir = tempDir("receiver-watch-close-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi:x"] }, run: { kind: "gitlab", flow: "gl-f" } }] }));

	// ONE chunks array for the whole test, sliced rather than re-captured: the receiver holds the `write`
	// it booted with, so a second collector would prove silence vacuously by listening on the wrong wire.
	const chunks = [];
	const write = (chunk) => (chunks.push(String(chunk)), true);
	const parse = (from) => chunks.slice(from).join("").split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));

	const { captured, createServer } = capturingServer();
	const closers = [];
	await startReceiver(
		{ PI_TRIGGERS_FILE: triggersPath, GITLAB_WEBHOOK_MODE: "token", GITLAB_WEBHOOK_SECRET: "gl-secret", GITLAB_TOKEN: "glpat-x" },
		{ write, makeQueueFn: stubQueue, createServer, closers, ...gitlabFakes },
	);
	assert.ok(captured.handler, "booted");
	assert.ok(parse(0).some((l) => l.event === "triggers_watching"), "the canary must ARM the watch it claims to close");
	assert.equal(closers.length, 1, "the watch closer rides the injected closers array, the worker's extraClosers shape");

	// Before the close, the watch is REAL: an edit lands as a reload. This is the arming coverage the old
	// entry-point guard deleted, and it is also what keeps the silence assertion below honest -- the same
	// write on the same wire, first observed loud, then observed quiet.
	// SETTLE FIRST, so what follows is about the EDIT. The setup write above was made just before the boot
	// armed the watch, and on macOS that write is itself usually delivered AFTER arming: with no edit at all,
	// a reload still landed in 40 of 40 idle trials (and in 0 of 10 once a 2s gap was inserted before the
	// boot). Draining it here is what stops the assertion below from being satisfied by the setup write.
	//
	// The window is sized from that delivery, measured at the injected `write` rather than at this loop's own
	// 50ms tick: 156-170ms across 268 trials in four postures, and never late-but-present, because under
	// stress the setup write is LOST rather than delayed (40 of those 268, none arriving after 500ms). So
	// 500ms is about three times the worst arrival, and overrunning it costs a weaker claim, never a failure.
	// It is not free on Linux: inotify never delivers a write made before the watch armed (0 of 20 trials in
	// a node:23.5.0-bookworm container), so there this always runs to the deadline. That is the platform CI
	// runs on, and `contract-tests` runs the suite there. The settle is also NOT pinned by any
	// assertion: delete it and this stays green, because what it removes is a false PASS at idle, not a fail.
	const SETTLE_MS = 500;
	const settleBy = Date.now() + SETTLE_MS;
	while (!parse(0).some((l) => l.event === "triggers_reloaded") && Date.now() < settleBy) {
		await new Promise((resolve) => setTimeout(resolve, 50));
	}

	const beforeEdit = chunks.length;
	const edit = () => writeFileSync(triggersPath, `${JSON.stringify({ triggers: [] })}\n`);
	edit();
	// POLLED against a wall clock, not slept, and the SAME edit is RE-WRITTEN every second until the
	// reload lands (issue #373). The re-write is the fix, not padding: on macOS an edit made right after
	// arming can be LOST, not merely late, so a longer wait alone would have fixed nothing. libuv (1.49.2,
	// src/unix/fsevents.c) answers `fs.watch()` from `uv__fsevents_init`, which only queues the path and
	// signals its CoreFoundation thread; that thread destroys the LOOP's single FSEvents stream and builds a
	// new one covering every path that loop watches, starting from "now". An edit that lands before the new
	// stream is live is gone rather than late, and concurrent arming in the same loop reopens that window.
	// Measured against the real `startReceiver`, 40 trials per row, before the settle above existed, with the
	// edit written in the same tick the boot returned:
	//   idle, one boot at a time ............ 0 lost, reload at 163ms, but see the settle: at idle the setup
	//                                        write alone satisfies this, so the row measures delivery, not
	//                                        that the EDIT was seen
	//   idle, four boots in one process ..... 24 lost (no reload in 10s)
	//   two suites + test-count-check load .. 1 lost, one boot at a time -- this issue's failure
	//   with this re-write, every row ........ 0 lost, worst 1223ms (one re-write at most)
	// Linux's inotify registers before `fs.watch` returns, so there an edit can be late but not lost.
	// The ceiling is the round's rule, max(10s, 6x the worst observed) = 10s. Two limits worth stating.
	// What this proves is that the watch is LIVE and that writing the file reloads it, not that the first
	// edit after boot is seen, which no test can promise on macOS; the settle above is what keeps it about
	// this block's write rather than the setup write. And the re-write itself is not PINNED by any
	// assertion here: deleting it leaves this green on an idle machine, because loss needs concurrent
	// arming to reproduce. It earns its place in the measurements, not in a mutant.
	// The interval has a floor: each write restarts the loader's own 150ms debounce, so re-writing faster
	// than that starves the reload it is waiting for (measured: 100ms never lands, 200ms does).
	// Every write is the same content, and the closer cancels a pending debounce, so the silence half below
	// still observes the last write this block made, and nothing after it. That half keeps its fixed window,
	// because "nothing arrives" has no event to poll for.
	const ARRIVAL_CEILING_MS = 10_000;
	const REWRITE_EVERY_MS = 1000;
	const deadline = Date.now() + ARRIVAL_CEILING_MS;
	let rewriteAt = Date.now() + REWRITE_EVERY_MS;
	while (!parse(beforeEdit).some((l) => l.event === "triggers_reloaded") && Date.now() < deadline) {
		if (Date.now() >= rewriteAt) {
			edit();
			rewriteAt += REWRITE_EVERY_MS;
		}
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	assert.ok(
		parse(beforeEdit).some((l) => l.event === "triggers_reloaded"),
		`a live watch reloads within ${ARRIVAL_CEILING_MS}ms of repeated edits, or this test is asserting silence from a watch that never worked`,
	);

	for (const c of closers) c.close();

	const afterClose = chunks.length;
	writeFileSync(triggersPath, `${JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi:y"] }, run: { kind: "gitlab", flow: "gl-g" } }] })}\n`);
	await new Promise((resolve) => setTimeout(resolve, 600));
	assert.deepEqual(parse(afterClose), [], "a shut-down receiver's watch must write NOTHING: whatever lands here would land in a later test's capture");
});

test("the real shutdown drains the closers before it exits (source pin)", () => {
	// The shutdown lives behind `createServer === http.createServer` and ends in `process.exit(0)`, so no
	// in-process test can drive it without registering process-wide signal handlers -- the exact leak the
	// guard exists to prevent. Pinned against the source instead, the `wiring.test.mjs` SIGBREAK
	// precedent: the drain must sit between the router close and the exit, or a real stop leaks the watch
	// the boot armed.
	const src = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	const routerClose = src.indexOf("await router.close();");
	const drain = src.indexOf("for (const c of closers)");
	const exit = src.indexOf("process.exit(0);");
	assert.ok(routerClose > 0 && drain > 0 && exit > 0, "the three anchors must exist");
	assert.ok(routerClose < drain && drain < exit, "the closer drain runs after the handles close and before the exit");
	assert.match(src, /closers\.push\(watchTriggers\(/, "the watch closer must be REGISTERED, not merely returned");
	// The RETAINED handle is the whole of issue #301: `watch(dir, cb).unref?.()` kept nothing, so nothing
	// could ever close it. The behavioural test above cannot see this -- with the handle discarded, the
	// `closed` flag still delivers silence and every assertion stays green while the FSWatcher leaks -- so
	// the retention is pinned here, where the mutation has nowhere to hide.
	assert.match(src, /handles\.watcher = watch\(/, "the FSWatcher must be RETAINED on the handles bag the closer tears down");
});

// --- the transient-boot bound moves in-process (issue #318) ----------------------------------------
//
// #316 made a transient identity failure exit 1 so the supervisor restarts through a forge outage; the
// shipped unit then bounded that recovery at ~25 seconds while launchd and nssm bounded it not at all.
// These tests pin the replacement: the boot itself retries TRANSIENT identity failures inside
// RECEIVER_IDENTITY_RETRY_SECONDS, per arm, with the determinate path exactly as fast as before.

test("a TRANSIENT github identity failure at boot retries in-process, then serves (issue #318)", async () => {
	const { captured, createServer } = capturingServer();
	let calls = 0;
	const flakyAuth = async () => {
		calls++;
		if (calls < 3) throw new Error(`connect ECONNREFUSED 10.0.0.5:443 (attempt ${calls})`);
		return { selfId: 12345, source: "gh" };
	};
	let t = 0;
	const sleeps = [];
	const lines = await bootLogLines((write) =>
		startReceiverClosed(baseEnv(), {
			write,
			makeAuth: flakyAuth,
			makeQueueFn: stubQueue,
			createServer,
			now: () => t,
			sleep: async (ms) => {
				sleeps.push(ms);
				t += ms;
			},
		}),
	);
	assert.equal(calls, 3, "two transient failures, then the forge came back");
	assert.deepEqual(sleeps, [5_000, 10_000], "the documented gaps: RestartSec's 5s first, then doubling");
	assert.ok(captured.listen, "and the boot SERVED -- before #318 this deployment was on its way to a failed unit");
	const retries = lines.filter((l) => l.event === "identity_retry");
	assert.equal(retries.length, 2);
	assert.ok(retries.every((l) => l.forge === "github"), "the line names the arm that is retrying");
});

test("a tagged identity refusal never sleeps: the determinate path stays same-tick (issue #318)", async () => {
	// The sibling of the HARD-FAIL test at the top of this file, with the retry seams armed to explode:
	// retrying a misconfiguration only hides the message, and the subprocess exit-2 test in this file
	// stays sub-second only while this property holds.
	const { captured, createServer } = capturingServer();
	const closers = [];
	await assert.rejects(
		startReceiver(baseEnv(), {
			makeAuth: throwingAuth,
			makeQueueFn: stubQueue,
			createServer,
			closers,
			sleep: async () => assert.fail("a tagged refusal must never sleep"),
		}),
		(e) => e.piDispatchConfig === true,
	);
	assert.equal(captured.handler, undefined);
	assert.equal(captured.listen, undefined);
	assert.equal(closers.length, 0);
});

test("the retry wraps EACH arm: a gitlab retry re-resolves gitlab alone and rebuilds nothing (issue #318)", async () => {
	// The whole-boot alternative was rejected because every attempt would rebuild the queue and the
	// router (two live connections leaked per retry) and re-run arms that already answered. This pins the
	// grain: one github resolution, one queue build, two gitlab attempts -- and the operator-visible
	// order, where github's outcome still lands before gitlab's first failure.
	const dir = tempDir("receiver-retry-arms-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(
		triggersPath,
		JSON.stringify({
			triggers: [
				{ on: { type: "label", any: ["pi:x"] }, run: { kind: "github", flow: "gh-f" } },
				{ on: { type: "label", any: ["pi:y"] }, run: { kind: "gitlab", flow: "gl-f" } },
			],
		}),
		"utf8",
	);
	const env = { WEBHOOK_SECRET: SECRET, PI_TRIGGERS_FILE: triggersPath, GITLAB_WEBHOOK_MODE: "token", GITLAB_WEBHOOK_SECRET: "gl-secret", GITLAB_TOKEN: "glpat-x" };

	const { captured, createServer } = capturingServer();
	let authCalls = 0;
	let queueBuilds = 0;
	let gitlabCalls = 0;
	let t = 0;
	const sleeps = [];
	const lines = await bootLogLines((write) =>
		startReceiverClosed(env, {
			write,
			makeAuth: async () => (authCalls++, { selfId: 12345, source: "gh" }),
			makeQueueFn: (...args) => (queueBuilds++, stubQueue(...args)),
			createServer,
			resolveGitLabSelfId: async () => {
				gitlabCalls++;
				if (gitlabCalls === 1) throw new Error("502 mid-restart");
				return 4242;
			},
			makeResolveAuthority: () => async () => ({ authorized: true }),
			now: () => t,
			sleep: async (ms) => {
				sleeps.push(ms);
				t += ms;
			},
		}),
	);
	assert.equal(authCalls, 1, "the github arm resolved ONCE: a whole-boot retry would re-run it per attempt");
	assert.equal(queueBuilds, 1, "the queue was built ONCE: a whole-boot retry would leak a connection per attempt");
	assert.equal(gitlabCalls, 2);
	assert.deepEqual(sleeps, [5_000]);
	const githubIdentityAt = lines.findIndex((l) => l.event === "self_identity" && l.forge === undefined);
	const gitlabRetryAt = lines.findIndex((l) => l.event === "identity_retry" && l.forge === "gitlab");
	assert.ok(githubIdentityAt >= 0 && gitlabRetryAt >= 0, "both lines must exist for the order to mean anything");
	assert.ok(githubIdentityAt < gitlabRetryAt, "arms resolve in declaration order: hoisting them above the queue would reorder the first failure an operator sees");
	assert.ok(captured.listen, "and the boot served");
});

test("an exhausted window is still a refusal that arms NOTHING, and it maps to exit 1 (issue #318)", async () => {
	// The HARD-FAIL test's arm-last pin (`closers.length === 0`), extended to the refusal path this
	// change ADDED: a boot that spent its whole window must leave exactly as clean as one that refused
	// on its first tick, and its throw must stay untagged so the supervisor restarts into a fresh window.
	const { captured, createServer } = capturingServer();
	const closers = [];
	let t = 0;
	const sleeps = [];
	let err = null;
	const lines = await bootLogLines((write) =>
		startReceiver(baseEnv({ RECEIVER_IDENTITY_RETRY_SECONDS: "60" }), {
			write,
			makeAuth: async () => {
				throw new Error("connect ECONNREFUSED 10.0.0.5:443");
			},
			makeQueueFn: stubQueue,
			createServer,
			closers,
			now: () => t,
			sleep: async (ms) => {
				sleeps.push(ms);
				t += ms;
			},
		}).then(
			() => assert.fail("a forge that never answers must not produce a serving receiver"),
			(e) => (err = e),
		),
	);
	assert.ok(err);
	assert.equal(err.piDispatchConfig, undefined, "an exhausted transient window is still not a misconfiguration");
	assert.equal(entryExitCode(err), 1, "exit 1: the supervisor restarts into a FRESH window, so the default bounds one cycle, not recovery");
	assert.deepEqual(sleeps, [5_000, 10_000, 20_000, 25_000], "three doubling gaps, then a final gap CLAMPED so the last attempt lands at the 60s window's edge");
	assert.equal(captured.handler, undefined);
	assert.equal(captured.listen, undefined);
	assert.equal(closers.length, 0, "the arm-last invariant covers the NEW refusal path too");
	assert.equal(lines.at(-1)?.event, "identity_retry_exhausted", "the give-up is loud, with the window on the line");
});

test("a refusal AFTER the queue exists closes what the boot built, so the exit code is actually delivered (issue #318)", async () => {
	// Measured on main AND this branch, against a live Valkey: a gitlab 401 assigned process.exitCode 2
	// and the process was still alive 12 seconds later -- the queue's client held the loop, systemd
	// read "active (running)", and RestartPreventExitStatus was never consulted. issue #299's rule,
	// the receiver's copy: a boot that refuses stops what it built. Both refusal shapes this change
	// can produce below the queue must release the connections that would otherwise outlive them.
	// The queue fake records the 'error' swallow too: on a real BullMQ, a client error forwarded to a
	// listenerless Queue while the refusal path holds it is an uncaught crash that stomps the exit
	// code (measured), and only this wiring pin can go red in-process when the swallow is dropped --
	// the crash itself needs a real client and lives in the integration file.
	const makeCloseRecorders = () => {
		const closes = [];
		return {
			closes,
			makeQueueFn: () => ({ add: async () => {}, on: (ev) => closes.push(`listen:${ev}`), connection: { _client: { disconnect: () => closes.push("queue") } } }),
			makeForgeRouterFn: () => ({ close: async () => closes.push("router") }),
		};
	};

	// The tagged shape: a determinate gitlab refusal, same-tick.
	const tagged = makeCloseRecorders();
	await assert.rejects(
		startReceiver(gitlabOnlyEnv(), {
			write: () => true,
			makeQueueFn: tagged.makeQueueFn,
			makeForgeRouterFn: tagged.makeForgeRouterFn,
			createServer: capturingServer().createServer,
			resolveGitLabSelfId: async () => {
				throw Object.assign(new Error("GET /user returned 401"), { piDispatchConfig: true });
			},
			makeResolveAuthority: () => async () => ({ authorized: true }),
		}),
		(e) => e.piDispatchConfig === true,
	);
	assert.deepEqual(tagged.closes, ["listen:error", "queue", "router"], "a tagged refusal swallows the queue's error surface, then releases both handles in construction order");

	// The exhausted-transient shape: the window this change added, spent in full.
	const spent = makeCloseRecorders();
	let t = 0;
	await assert.rejects(
		startReceiver(gitlabOnlyEnv({ RECEIVER_IDENTITY_RETRY_SECONDS: "60" }), {
			write: () => true,
			makeQueueFn: spent.makeQueueFn,
			makeForgeRouterFn: spent.makeForgeRouterFn,
			createServer: capturingServer().createServer,
			resolveGitLabSelfId: async () => {
				throw new Error("connect ECONNREFUSED 10.0.0.5:443");
			},
			makeResolveAuthority: () => async () => ({ authorized: true }),
			now: () => t,
			sleep: async (ms) => {
				t += ms;
			},
		}),
		(e) => e.piDispatchConfig === undefined,
	);
	assert.deepEqual(spent.closes, ["listen:error", "queue", "router"], "an exhausted window releases both handles too -- exit 1 must actually REACH the supervisor for the fresh-window story to exist");
});

/** A forgejo-only boot (OQ-043): which token the author gate's resolver is built with, and what the boot line says. */
async function forgejoBoot(extraEnv) {
	const dir = tempDir("receiver-start-forgejo-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi:x"] }, run: { kind: "forgejo", flow: "fj-f" } }] }));
	const built = [];
	const identityTokens = [];
	const { createServer } = capturingServer();
	const lines = await bootLogLines((write) =>
		startReceiverClosed(
			{ PI_TRIGGERS_FILE: triggersPath, FORGEJO_URL: "http://192.168.1.52:3700", FORGEJO_WEBHOOK_SECRET: "fj-secret", FORGEJO_TOKEN: "job-token", FORGEJO_BOT_ID: "7", ...extraEnv },
			{
				write,
				makeQueueFn: stubQueue,
				createServer,
				resolveForgejoSelfId: async ({ token }) => (identityTokens.push(token), 7),
				makeResolveForgejoAuthority: (opts) => (built.push(opts), async () => ({ authorized: true })),
			},
		),
	);
	return { built, identityTokens, lines };
}

test("forgejo: FORGEJO_PERMISSION_TOKEN, when set, is the ONLY token the author gate's lookup uses (OQ-043)", async () => {
	const { built, identityTokens, lines } = await forgejoBoot({ FORGEJO_PERMISSION_TOKEN: " admin-read-token " });
	assert.equal(built.length, 1);
	assert.equal(built[0].token, "admin-read-token", "the lookup asks with the admin account's read:repository token, trimmed");
	assert.equal(built[0].tokenVar, "FORGEJO_PERMISSION_TOKEN", "so a 403 names the variable whose account must be the admin");
	assert.deepEqual(identityTokens, ["job-token"], "identity stays FORGEJO_TOKEN's: it is the account the jobs post as");
	const line = lines.find((l) => l.event === "forgejo_permission_token");
	assert.deepEqual(line, { event: "forgejo_permission_token", source: "FORGEJO_PERMISSION_TOKEN" });
	assert.equal(JSON.stringify(lines).includes("admin-read-token"), false, "names, never values");
});

test("forgejo: unset or blank, the lookup falls back to FORGEJO_TOKEN and the boot line says so", async () => {
	for (const extra of [{}, { FORGEJO_PERMISSION_TOKEN: "   " }]) {
		const { built, lines } = await forgejoBoot(extra);
		assert.equal(built[0].token, "job-token");
		assert.equal(built[0].tokenVar, "FORGEJO_TOKEN");
		assert.equal(lines.find((l) => l.event === "forgejo_permission_token")?.source, "FORGEJO_TOKEN");
	}
});

test("every identity arm rides retryIdentity, and no bare identity await remains (source pin, issue #318)", () => {
	// Cheaper than building forgejo/azure boot fixtures, and it kills the mutation the behavioural tests
	// cannot see: ONE arm quietly unwrapped, its three siblings still green.
	const startSrc = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	const pollerSrc = readFileSync(new URL("../src/poller.mjs", import.meta.url), "utf8");
	assert.equal(startSrc.match(/await retryIdentity\(/g)?.length, 4, "all four serve arms retry: github, gitlab, forgejo, azure");
	assert.ok(/await retryIdentity\(/.test(pollerSrc), "the poller's boot gate retries too -- a pure-polling deployment loses work to a stopped process just as surely");
	assert.ok(!/await makeAuth\(/.test(startSrc), "the bare github await must stay gone");
	assert.ok(!/await resolveSelfIdFn\(/.test(startSrc), "the bare gitlab await must stay gone");
	assert.ok(!/await resolveForgejoSelfIdFn\(/.test(startSrc), "the bare forgejo await must stay gone");
	assert.ok(!/await resolveAzureSelfIdFn\(/.test(startSrc), "the bare azure await must stay gone");
});

test("a GitHub rule reloaded into a receiver that started without `/` is said loudly, and `/` still 404s until a restart (issue #879)", async () => {
	// A fresh scaffold no longer sets GITHUB_AUTH_SOURCE and `up` writes a secret, so a deployment can start with no
	// GitHub route and get its first GitHub rule from the console while it runs. The reload takes the rule and cannot
	// arm `/` (a boot decision, DES-TRIGGER-OUTSIDE-PI), so it must say so: GitHub does not resend what a 404 refused.
	// The edit is made from inside identity resolution, issue #386's deterministic window, so the reload is not left
	// to a file watch's timing. Under GITHUB_INGEST=poll the same reload is silent: the poller serves the rule.
	for (const ingest of [undefined, "poll"]) {
		const dir = tempDir("receiver-github-unserved-");
		const triggersPath = join(dir, "triggers.json");
		const gitlabRule = { on: { type: "label", any: ["pi:frontend"] }, run: { kind: "gitlab", flow: "gl-fix" } };
		const githubRule = { on: { type: "label", any: ["pi:frontend"] }, run: { kind: "github", flow: "frontend-fix" } };
		writeFileSync(triggersPath, JSON.stringify({ triggers: [gitlabRule] }));
		const chunks = [];
		const write = (chunk) => (chunks.push(String(chunk)), true);
		const { captured, createServer } = capturingServer();
		const closers = [];
		await startReceiver(
			{ PI_TRIGGERS_FILE: triggersPath, WEBHOOK_SECRET: SECRET, GITLAB_WEBHOOK_MODE: "token", GITLAB_WEBHOOK_SECRET: "gl-secret", GITLAB_TOKEN: "glpat-x", ...(ingest ? { GITHUB_INGEST: ingest } : {}) },
			{
				write, makeQueueFn: stubQueue, createServer, closers, ...gitlabFakes,
				makeAuth: async () => assert.fail("no GitHub arm: the boot saw no GitHub rule"),
				resolveGitLabSelfId: async () => {
					writeFileSync(triggersPath, JSON.stringify({ triggers: [gitlabRule, githubRule] }));
					return 4242;
				},
			},
		);
		for (const c of closers) c.close?.();
		const seen = chunks.join("").split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
		assert.ok(seen.some((l) => l.event === "triggers_reloaded"), `${ingest}: the rule was reloaded`);
		const unserved = seen.find((l) => l.event === "github_rules_unserved");
		if (ingest === "poll") {
			assert.equal(unserved, undefined, "the poller serves it, and `/` is meant to be absent");
			continue;
		}
		assert.ok(unserved, `the line is said; boot lines were: ${JSON.stringify(seen)}`);
		assert.equal(unserved.rules, 1);
		assert.match(unserved.reason, /restart it to take GitHub webhooks/);
		assert.match(unserved.reason, /GITHUB_INGEST=poll/);
		assert.doesNotMatch(JSON.stringify(unserved), /frontend|pi:/, "fixed words and a count, nothing from the file");
		const payload = JSON.stringify({ action: "labeled", sender: { id: 1 }, repository: { full_name: "octo/repo" }, issue: { number: 42, labels: [{ name: "pi:frontend" }] } });
		const req = mockReq({ headers: headersFor("issues", "d-unserved", payload) });
		req.url = "/";
		const res = mockRes();
		await drive(captured.handler, req, res, payload);
		assert.equal(res.statusCode, 404, "the route is still absent: what the line says is true");
	}
});

test("serve refuses a watch source whose secret is unset at its start, and keeps one added live out of the rules it runs (issue #994)", async () => {
	// `serve` answers POST /watch/<source> and verifies each push with the source's secret, so it alone judges the
	// secret (it loads as the command that listens); the poller and the watch collector load the same file without it.
	const dir = tempDir("receiver-watch-secret-");
	const triggersPath = join(dir, "triggers.json");
	const gitlabRule = { on: { type: "label", any: ["pi:frontend"] }, run: { kind: "gitlab", flow: "gl-fix" } };
	const sources = (...names) => Object.fromEntries(names.map(([name, secretEnv]) => [name, { verify: "hmac-sha256", secretEnv, maxPerDay: 10 }]));
	writeFileSync(triggersPath, JSON.stringify({ watchSources: sources(["prod", "WATCH_PROD"]), triggers: [gitlabRule] }));
	const env = gitlabOnlyEnv({ PI_TRIGGERS_FILE: triggersPath });
	let served = false;
	await assert.rejects(
		startReceiver(env, { makeQueueFn: stubQueue, createServer: () => ((served = true), capturingServer().createServer()), ...gitlabFakes, write: () => true }),
		(e) => e.piDispatchConfig === true && e.message === "watch: a configured source secret is missing",
	);
	assert.equal(served, false, "refused before any server exists");

	// Set, it starts; a source added while it resolves its identity, whose secret is unset, is refused by the reload and
	// the running rules are kept, so the new source answers 404 rather than a push nobody can verify.
	const chunks = [];
	const { captured, createServer } = capturingServer();
	const closers = [];
	await startReceiver(
		{ ...env, WATCH_PROD: "prod-secret" },
		{
			write: (chunk) => (chunks.push(String(chunk)), true), makeQueueFn: stubQueue, createServer, closers, ...gitlabFakes,
			resolveGitLabSelfId: async () => {
				writeFileSync(triggersPath, JSON.stringify({ watchSources: sources(["prod", "WATCH_PROD"], ["alt", "WATCH_ALT"]), triggers: [gitlabRule] }));
				return 4242;
			},
		},
	);
	for (const c of closers) c.close?.();
	const seen = chunks.join("").split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
	const refused = seen.filter((l) => l.event === "triggers_reload_invalid");
	assert.deepEqual(refused.map((l) => [l.reason, l.kept]), [["watch: a configured source secret is missing", true]], JSON.stringify(seen));
	assert.ok(!seen.some((l) => l.event === "triggers_reloaded"), "the edit was not taken");
	const req = mockReq({ headers: { "content-type": "application/json" } });
	req.url = "/watch/alt";
	const res = mockRes();
	await drive(captured.handler, req, res, "{}");
	assert.equal(res.statusCode, 404, "the running rules have no source alt");
});

test("an edit that lands DURING THE BOOT is picked up, not left for the next one (issue #386)", async () => {
	// THE REAL WINDOW, and the correction of a first attempt that measured the wrong one. This service loads
	// its triggers at the top of `startReceiver` and arms the watch LAST, behind identity resolution that
	// retries for up to RECEIVER_IDENTITY_RETRY_SECONDS -- so the race is everything in between, and on
	// macOS an edit inside it is LOST rather than late: libuv recreates the process's single FSEvents stream
	// from "now", so an edit before the new stream is live is never delivered.
	//
	// The edit is made from INSIDE identity resolution, which is where that window actually is. A baseline
	// taken where the watch arms passes a test that edits just before arming and fails this one: measured on
	// the real boot, it closed 0.4ms and left 50 to 300ms of a slow identity open, seconds under retries.
	const dir = tempDir("receiver-boot-race-");
	const triggersPath = join(dir, "triggers.json");
	const before = JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi:before"] }, run: { kind: "gitlab", flow: "gl-before" } }] });
	const after = JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi:after"] }, run: { kind: "gitlab", flow: "gl-after" } }] });
	writeFileSync(triggersPath, before);

	const chunks = [];
	const write = (chunk) => (chunks.push(String(chunk)), true);
	const events = () => chunks.join("").split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));

	const added = [];
	const { captured, createServer } = capturingServer();
	const closers = [];
	await startReceiver(
		{ PI_TRIGGERS_FILE: triggersPath, GITLAB_WEBHOOK_MODE: "token", GITLAB_WEBHOOK_SECRET: "gl-secret", GITLAB_TOKEN: "glpat-x" },
		{
			write,
			makeQueueFn: () => ({ add: async (name, data) => added.push({ name, data }), close: async () => {} }),
			createServer,
			closers,
			...gitlabFakes,
			// The operator edits while the boot is still resolving who it is.
			resolveGitLabSelfId: async () => {
				writeFileSync(triggersPath, after);
				return 4242;
			},
		},
	);
	for (const c of closers) c.close?.();
	assert.ok(captured.handler, "booted");
	const seen = events();
	assert.ok(seen.some((l) => l.event === "triggers_reread_after_arming"), "the re-read is SAID, so an operator can see the race was lost and repaired");
	assert.ok(seen.some((l) => l.event === "triggers_reloaded"), "and the file is actually reloaded");

	// THE STATE, NOT THE LINE, and the two are not the same claim: a reload that logs and rebinds nothing
	// passes every assertion above. A review pass built exactly that mutant -- `reloadTriggers(env, {...cfg})`
	// writes the new triggers onto a COPY -- and it shipped green against the first version of this test,
	// whose closing assertion was an alternation that could only ever match the line already asserted.
	// So: drive a real webhook through the wired handler and require the trigger written DURING THE BOOT to
	// be the one that enqueues.
	const raw = JSON.stringify({
		object_kind: "issue",
		user: { id: 7, username: "dev" },
		project: { id: 42, path_with_namespace: "group/sub/proj", default_branch: "main" },
		object_attributes: { iid: 5, title: "T", description: "B", action: "update", labels: [{ title: "pi:after" }] },
		changes: { labels: { previous: [], current: [{ title: "pi:after" }] } },
	});
	const req = new EventEmitter();
	req.url = "/gitlab";
	req.method = "POST";
	req.headers = { "content-type": "application/json", "x-gitlab-event": "Issue Hook", "webhook-id": "wh-race", "x-gitlab-token": "gl-secret" };
	req.destroy = () => {};
	const res = { statusCode: 0, headersSent: false, writeHead(c) { this.statusCode = c; this.headersSent = true; }, end() {} };
	const done = captured.handler(req, res);
	req.emit("data", Buffer.from(raw, "utf8"));
	req.emit("end");
	await done;
	assert.equal(res.statusCode, 202, "the label added during the boot is LIVE, not merely logged as reloaded");
	assert.equal(added.length, 1, "and it enqueued");
	assert.equal(added[0].data.flow, "gl-after", "with the flow the mid-boot edit named");
});

test("a boot that did NOT lose the race stays silent and reloads nothing (issue #386)", async () => {
	// The other half, and the reason the re-read compares bytes instead of simply reloading: a quiet boot
	// must not pay for a race it did not lose, and must not log a line that would teach an operator to
	// ignore the one above.
	const dir = tempDir("receiver-boot-quiet-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi:x"] }, run: { kind: "gitlab", flow: "gl-f" } }] }));

	const chunks = [];
	const write = (chunk) => (chunks.push(String(chunk)), true);
	const { captured, createServer } = capturingServer();
	const closers = [];
	await startReceiver(
		{ PI_TRIGGERS_FILE: triggersPath, GITLAB_WEBHOOK_MODE: "token", GITLAB_WEBHOOK_SECRET: "gl-secret", GITLAB_TOKEN: "glpat-x" },
		{ write, makeQueueFn: stubQueue, createServer, closers, ...gitlabFakes },
	);
	for (const c of closers) c.close?.();
	assert.ok(captured.handler, "booted");
	const text = chunks.join("");
	assert.doesNotMatch(text, /triggers_reread_after_arming/, "an unchanged file says nothing");
	assert.doesNotMatch(text, /triggers_reloaded/, "and reloads nothing");
});

// ---- the job lifecycle feed (issue #1136) --------------------------------------------------------------------------------

test("issue #1136: a PI_LIFECYCLE_FEED the switch refuses stops the boot as a configuration error before any queue is built", async () => {
	let queues = 0;
	const { createServer } = capturingServer();
	await assert.rejects(
		startReceiverClosed(baseEnv({ PI_LIFECYCLE_FEED: "yes" }), { makeAuth: okAuth, makeQueueFn: () => (queues++, stubQueue()), createServer }),
		(e) => e.piDispatchConfig === true && /PI_LIFECYCLE_FEED/.test(e.message),
	);
	assert.equal(queues, 0);
});

test("issue #1136: an injected feed reaches the wired handler, an injected reaper runs at boot, and its timer closes with the receiver", async () => {
	const lines = [];
	const lifecycleFeed = { write: (event, fields) => (lines.push([event, fields]), true) };
	let passes = 0;
	const reapLifecycleFeed = async () => void (passes += 1);
	const { captured, createServer } = capturingServer();
	const closers = [];
	await startReceiver(baseEnv(), { makeAuth: okAuth, makeQueueFn: stubQueue, createServer, closers, lifecycleFeed, reapLifecycleFeed, write: () => true });
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(passes, 1, "one boot pass");
	const raw = JSON.stringify({ action: "labeled", sender: { id: 1 }, repository: { full_name: "octo/repo" }, issue: { number: 42, title: "T", body: "B", labels: [{ name: "unrelated" }] } });
	const res = mockRes();
	await drive(captured.handler, mockReq({ headers: headersFor("issues", "d-feed", raw) }), res, raw);
	assert.equal(res.statusCode, 204);
	assert.deepEqual(lines, [["dropped", { reason: "no-allowlisted-label", forge: "github", target: { repo: "github:octo/repo", type: "issue", number: 42 } }]]);
	assert.ok(closers.length >= 2, "the watch and the reaper's timer");
	for (const c of closers) c.close?.();
});

test("issue #1136: a PI_LOG_RETENTION_DAYS the worker would refuse keeps the feed's default retention and says so by name, never refusing the boot", async () => {
	const { lifecycleRetentionDays, LIFECYCLE_RETENTION_DEFAULT_DAYS } = await import("../src/config.mjs");
	const said = [];
	assert.equal(lifecycleRetentionDays({ PI_LOG_RETENTION_DAYS: "thirty" }, { log: (event, fields) => said.push([event, fields]) }), LIFECYCLE_RETENTION_DEFAULT_DAYS);
	assert.deepEqual(said, [["lifecycle_retention_invalid", { setting: "PI_LOG_RETENTION_DAYS", days: 30 }]]);
	assert.equal(lifecycleRetentionDays({ PI_LOG_RETENTION_DAYS: "7" }), 7);
	assert.equal(lifecycleRetentionDays({ PI_LOG_RETENTION_DAYS: "0" }), 0, "0 keeps everything, as the worker reads it");
	assert.equal(lifecycleRetentionDays({}), 30);
	assert.equal(lifecycleRetentionDays({ PI_LOG_RETENTION_DAYS: "-1" }, { log: () => { throw new Error("log"); } }), 30, "a logger that throws stops nothing");
	// Through the boot: the receiver starts and serves, and its log names the setting, never the value.
	const out = [];
	const { createServer } = capturingServer();
	const closers = [];
	await startReceiver(baseEnv({ PI_LOG_RETENTION_DAYS: "thirty" }), { makeAuth: okAuth, makeQueueFn: stubQueue, createServer, closers, lifecycleFeed: { write: () => true }, reapLifecycleFeed: async () => {}, write: (chunk) => (out.push(String(chunk)), true) });
	const text = out.join("");
	assert.match(text, /"event":"lifecycle_retention_invalid","setting":"PI_LOG_RETENTION_DAYS","days":30/);
	assert.doesNotMatch(text, /thirty/);
	for (const c of closers) c.close?.();
});

test("#1762: the receiver hands its log to the look at Valkey, so a machine's own password that is not back yet is waited for", async () => {
	const lines = [];
	await assert.rejects(startReceiverReal(baseEnv(), { write: (line) => lines.push(JSON.parse(line)), closers: [], judgeValkey: async (_url, opts) => { opts.log("valkey_own_password_refused", { user: "machine-0a1b2c3d" }); throw new Error("enough"); }, makeAuth: okAuth }), /enough/);
	assert.ok(lines.some((l) => l.event === "valkey_own_password_refused" && l.user === "machine-0a1b2c3d"));
});

test("#1762: a machine's own password that Valkey does not know yet is asked again, by the receiver's own look and not only by one a test gives it", { skip: process.env.VALKEY_TEST_URL ? false : "no VALKEY_TEST_URL" }, async () => {
	const lines = [], at = new URL(process.env.VALKEY_TEST_URL), enough = new Error("enough");
	const env = { VALKEY_URL: `redis://machine-0a1b2c3d@${at.host}`, VALKEY_PASSWORD: "nobody-has-this" };
	await assert.rejects(startReceiverReal(baseEnv(env), { write: (line) => lines.push(JSON.parse(line)), closers: [], sleep: async () => { throw enough; }, makeAuth: okAuth }), (e) => e === enough);
	assert.ok(lines.some((l) => l.event === "valkey_own_password_refused"), JSON.stringify(lines));
});
