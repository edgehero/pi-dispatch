/** Issue #1762: a machine hears of what happens on its forge (setup-listen.mjs). No service, network or forge is used. */
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { SETUP_LISTEN_FILE, readSetupListen, runSetupListen, setupListenOf } from "../src/setup-listen.mjs";
import { newSetupReady, writeSetupReady } from "../src/setup-ready.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const AT = Date.UTC(2026, 11, 29, 9), DIGEST = "b".repeat(64);
function machine({ repos = undefined, envText = "GITHUB_INGEST=poll\n", yes = true, worker = "ready", answers = {} } = {}) {
	const dir = tempDir("pd-listen-"), calls = [];
	chmodSync(dir, 0o700);
	writeFileSync(join(dir, ".env"), envText, { mode: 0o600 });
	if (yes) { const doc = newSetupReady({ at: AT, by: "owner" }); doc.parts.worker = { state: worker }; writeSetupReady(dir, doc); }
	const setupHost = async (request) => {
		calls.push(`${request.operation} ${request.phase}`);
		const told = answers[request.operation];
		if (request.phase === "plan") return told ?? { state: "planned", plan: { digest: DIGEST } };
		assert.equal(request.expected, DIGEST);
		return { state: "applied", reason: "ready" };
	};
	return { dir, calls, env: () => readFileSync(join(dir, ".env"), "utf8"), run: (r = repos) => runSetupListen({ input: r === undefined ? null : [JSON.stringify({ repos: r })], cwd: dir, env: {}, platform: "linux", now: () => AT, pid: 7, out: () => {}, setupHost }), doc: () => readSetupListen(dir) };
}

test("GitHub's poller goes with the receiver, and both services start with the new key", async () => {
	const m = machine();
	assert.equal(await m.run(), 0);
	assert.match(m.env(), /^POLL_WITH_RECEIVER=1$/m);
	assert.deepEqual(m.calls, ["setup-receiver-install plan", "setup-receiver-install apply", "setup-worker-restart plan", "setup-worker-restart apply"]);
	assert.deepEqual(m.doc(), { v: 1, at: AT, pid: null, state: "ready" });
	assert.equal(statSync(join(m.dir, SETUP_LISTEN_FILE)).mode & 0o777, 0o600);
});

test("a deployment that takes webhooks, or that said no to it, gets no poller", async () => {
	for (const envText of ["GITHUB_INGEST=webhook\n", "GITLAB_TOKEN=x\n", "GITHUB_INGEST=poll\nPOLL_WITH_RECEIVER=\n"]) {
		const m = machine({ envText });
		assert.equal(await m.run(), 0);
		assert.equal(m.env(), envText);
	}
});

test("a receiver that is there already starts again", async () => {
	const m = machine({ answers: { "setup-receiver-install": { state: "refused", reason: "service-exists" } } });
	assert.equal(await m.run(), 0);
	assert.deepEqual(m.calls.slice(1, 3), ["setup-receiver-restart plan", "setup-receiver-restart apply"]);
});

test("a step that fails is said, and the next is not tried", async () => {
	const m = machine({ answers: { "setup-receiver-install": { state: "refused", reason: "missing-receiver" } } });
	assert.equal(await m.run(), 1);
	assert.deepEqual([m.doc().state, m.doc().reason], ["failed", "receiver"]);
	assert.deepEqual(m.calls, ["setup-receiver-install plan"]);
	const busy = machine({ answers: { "setup-worker-restart": { state: "refused", reason: "setup-busy" } } });
	assert.equal(await busy.run(), 1);
	assert.equal(busy.doc().reason, "busy");
});

test("without the yes, or before the worker is there, nothing is touched", async () => {
	const none = machine({ yes: false });
	assert.equal(await none.run(), 2);
	assert.equal(existsSync(join(none.dir, SETUP_LISTEN_FILE)), false);
	const early = machine({ worker: "to-do" });
	assert.equal(await early.run(), 1);
	for (const m of [none, early]) { assert.deepEqual(m.calls, []); assert.equal(m.env(), "GITHUB_INGEST=poll\n"); }
	assert.equal(setupListenOf({ v: 1, at: 1, state: "odd" }), null);
});

test("it hears of the repositories that were picked alone, changes its own list later, and never a person's", async () => {
	const m = machine();
	assert.equal(await m.run(["acme/web", "acme/docs"]), 0);
	assert.match(m.env(), /^POLL_REPOS=acme\/web,acme\/docs$/m);
	assert.equal(m.doc().repos, "acme/web,acme/docs");
	assert.equal(await m.run(["acme/web"]), 0);
	assert.match(m.env(), /^POLL_REPOS=acme\/web$/m);
	assert.equal(await m.run(), 0);
	assert.match(m.env(), /^POLL_REPOS=acme\/web$/m, "nothing said of it: the list stays");
	assert.equal(m.doc().repos, "acme/web");
	assert.equal(await m.run(null), 0);
	assert.doesNotMatch(m.env(), /^POLL_REPOS=\S/m, "all of them again: its own list goes");
	assert.equal(m.doc().repos, undefined);
	const theirs = machine({ envText: "GITHUB_INGEST=poll\nPOLL_REPOS=acme/mine\n" });
	for (const repos of [["acme/web"], null]) { assert.equal(await theirs.run(repos), 0); assert.match(theirs.env(), /^POLL_REPOS=acme\/mine$/m); }
	const odd = machine();
	await odd.run(["acme/web\nPI_MAX_DAY_USD=9"]);
	assert.doesNotMatch(odd.env(), /POLL_REPOS|PI_MAX/);
});
