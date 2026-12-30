/** Issue #1762: a machine that is in the fleet gets a password of its own for Valkey (valkey-own.mjs). No Valkey is asked: `signsIn` is given. */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { updateEnvFile } from "../src/env-file.mjs";
import { hostSealOpener, loadHostSealKey, sealForHost } from "../src/host-seal.mjs";
import { VALKEY_OWN_SEAL_KEY } from "../src/machine-contract.mjs";
import { HOST_LIMITS, validHostResult } from "../src/setup-contract.mjs";
import { makeValkeyOwn, urlWithUser } from "../src/valkey-own.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const at = 1_800_000_000_000, id = "c".repeat(32), USER = "machine-ab12cd34", PASSWORD = "p".repeat(43), SHARED = "shared-password-of-all";
const ok = (phase, got) => { assert.equal(validHostResult({ version: 1, id, op: "valkey-own", phase, ...got }), true, JSON.stringify(got)); return got; };

function world({ env = `VALKEY_URL=redis://10.0.0.5:6379/2\nVALKEY_PASSWORD=${SHARED}\n`, signsIn = async () => true, here = false, managed = true, processEnv = {}, breaks = null } = {}) {
	const dir = fs.realpathSync(tempDir("valkey-own-"));
	fs.writeFileSync(join(dir, ".env"), env, { mode: 0o600 });
	const { key } = loadHostSealKey({ dir }), calls = [];
	let writes = 0;
	const seen = { ...fs, renameSync: (from, to) => { if (String(to).endsWith("/.env") && ++writes === breaks) throw Object.assign(new Error("full"), { code: "ENOSPC" }); return fs.renameSync(from, to); } };
	const op = makeValkeyOwn({
		host: "mini2", managed, now: () => at, seal: hostSealOpener(key), valkeyHere: async () => here, signsIn: async (...a) => { calls.push(["signs in", ...a]); return signsIn(...a); },
		envFile: { dir, fs: seen, uid: process.geteuid?.(), platform: process.platform, processEnv, bootCheck: null },
		receiver: null, restart: { schedule: (o) => { calls.push(["restart", o.mode]); return true; } },
	});
	const seal = (value = PASSWORD, over = {}) => sealForHost({ sealKey: key.sealKey, sealKeyId: key.keyId, binding: { id, host: "mini2", key: VALKEY_OWN_SEAL_KEY, op: "valkey-own", requestedAt: at, ...over }, value });
	const run = async ({ value, over, expected } = {}) => { const plan = ok("plan", await op.plan({ user: USER })); return plan.state === "planned" ? ok("apply", await op.apply({ user: USER, sealed: seal(value, over) }, expected ?? plan.digest, { id, host: "mini2", requestedAt: at })) : plan; };
	return { op, run, seal, calls, env: () => fs.readFileSync(join(dir, ".env"), "utf8") };
}

test("the pair is tried first, then written, and the worker starts again once its jobs are done", async () => {
	const w = world(), got = await w.run();
	assert.deepEqual([got.state, got.effects], ["applied", ["write-env", "restart-scheduled"]]);
	assert.deepEqual(w.calls, [["signs in", `redis://${USER}@10.0.0.5:6379/2`, PASSWORD], ["restart", "drained"]]);
	assert.match(w.env(), new RegExp(`^VALKEY_URL=redis://${USER}@10\\.0\\.0\\.5:6379/2$`, "m"));
	assert.match(w.env(), new RegExp(`^VALKEY_PASSWORD=${PASSWORD}$`, "m"));
	assert.doesNotMatch(w.env(), new RegExp(SHARED));
	assert.doesNotMatch(JSON.stringify(got), new RegExp(PASSWORD), "no answer names it");
});

test("a pair that Valkey does not take, one sealed for something else, or an old look changes nothing", async () => {
	for (const [o, r, reason] of [[{ signsIn: async () => false }, {}, "valkey-unknown"], [{}, { over: { key: "SOME_KEY" } }, "seal-invalid"], [{}, { over: { host: "mini3" } }, "seal-invalid"], [{}, { value: "short" }, "seal-invalid"], [{}, { expected: "d".repeat(64) }, "plan-stale"]]) {
		const w = world(o), before = w.env(), got = await w.run(r);
		assert.deepEqual([got.state, got.reason], ["refused", reason]);
		assert.equal(w.env(), before, reason);
		assert.ok(!w.calls.some(([c]) => c === "restart"));
	}
	const w = world(), plan = await w.op.plan({ user: USER });
	assert.equal((await w.op.apply({ user: USER }, plan.digest, { id, host: "mini2", requestedAt: at })).reason, "invalid-request");
});

test("both lines go in one write, so a full disk leaves the pair that still gets in", async () => {
	const w = world({ breaks: 1 }), before = w.env(), got = await w.run();
	assert.deepEqual([got.state, got.reason], ["refused", "process-failed"], "the file is as it was, so nobody has to wonder");
	assert.equal(w.env(), before);
	assert.ok(!w.calls.some(([c]) => c === "restart"));
	const once = world({ breaks: 2 });
	assert.equal((await once.run()).state, "applied", "there is no second write to fail");
});

test("a password that stands in the file twice is refused by name, before anything is written", async () => {
	const w = world({ env: `VALKEY_URL=redis://10.0.0.5:6379\nVALKEY_PASSWORD=${SHARED}\nVALKEY_PASSWORD=${SHARED}\n` }), before = w.env(), got = await w.run();
	assert.deepEqual([got.state, got.reason], ["refused", "env-unsafe"]);
	assert.equal(w.env(), before);
	assert.ok(!w.calls.some(([c]) => c === "restart"));
});

test("a request that waited too long is not carried out", async () => {
	const w = world(), before = w.env(), plan = await w.op.plan({ user: USER });
	for (const requestedAt of [at - HOST_LIMITS.requestTtlMs - 1, at + HOST_LIMITS.aheadMs + 1, undefined]) assert.equal((await w.op.apply({ user: USER, sealed: w.seal(PASSWORD, { requestedAt: requestedAt ?? at }) }, plan.digest, { id, host: "mini2", requestedAt })).reason, "expired");
	assert.equal(w.env(), before);
});

test("a machine with a way in of its own, Valkey's own machine, and one whose service reads another place are left alone", async () => {
	for (const [o, reason] of [[{ env: "VALKEY_URL=redis://me@10.0.0.5:6379\nVALKEY_PASSWORD=x\n" }, "valkey-shadowed"], [{ env: "VALKEY_PASSWORD=x\n" }, "valkey-shadowed"], [{ here: true }, "holds-valkey"], [{ here: null }, "valkey-unknown"], [{ managed: false }, "not-managed"], [{ processEnv: { VALKEY_URL: "redis://10.9.9.9:6379" } }, "valkey-shadowed"]]) {
		const w = world(o), before = w.env(), got = await w.run();
		assert.deepEqual([got.state, got.reason], ["refused", reason]);
		assert.equal(w.env(), before);
	}
	assert.equal(urlWithUser("rediss://10.0.0.5:6380/1", USER), `rediss://${USER}@10.0.0.5:6380/1`);
	assert.equal(urlWithUser("not a url", USER), null);
});

test("a second line that cannot be written holds back the first, and the refusal is its own", async () => {
	const dir = tempDir("own-also-"), path = join(dir, ".env"), before = "VALKEY_URL=redis://10.0.0.5:6379\n";
	fs.writeFileSync(path, before, { mode: 0o600 });
	assert.throws(() => updateEnvFile(path, "VALKEY_URL", "redis://me@10.0.0.5:6379", { overwrite: true, also: [["VALKEY_PASSWORD", "two\nlines"]] }), /contains a newline/);
	assert.equal(fs.readFileSync(path, "utf8"), before);
	assert.deepEqual(fs.readdirSync(dir), [".env"]);
	// Where only the second line changes it is still written.
	assert.equal(updateEnvFile(path, "VALKEY_URL", "redis://10.0.0.5:6379", { overwrite: true, also: [["VALKEY_PASSWORD", "its-own"]] }).changed, true);
	assert.equal(fs.readFileSync(path, "utf8"), `${before}VALKEY_PASSWORD=its-own\n`);
	// A password that stands there twice is refused by the check of the second line alone.
	const twice = "VALKEY_URL=redis://10.0.0.5:6379\nVALKEY_PASSWORD=a\nVALKEY_PASSWORD=b\n";
	fs.writeFileSync(path, twice);
	assert.throws(() => updateEnvFile(path, "VALKEY_URL", "redis://me@10.0.0.5:6379", { overwrite: true, also: [["VALKEY_PASSWORD", "its-own"]] }), /refusing to edit/);
	assert.equal(fs.readFileSync(path, "utf8"), twice);
});
