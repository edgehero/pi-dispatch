import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { serializeCaps, capabilityTokens } from "../../src/capabilities.mjs";
import { readLoginPin, writeLoginPin } from "../../src/login-pins.mjs";
import { makeLoginDeps } from "../../src/login-runs.mjs";
import { InfraRetry } from "../../src/processor.mjs";
import { NOW, run, world } from "./login-world.mjs";
import { tempDir } from "./temp-dir.mjs";

// Issue #1605: a host of login-world.mjs with a triggers file, projects and the pickup's own login parts.

export const LABEL = { any: ["pi"] };
export const entry = (run = {}, on = { type: "label", ...LABEL }) => ({ on, run: { kind: "github", flow: "fix", ...run } });
/** A delivery's job of row 0 of the triggers file. */
export const delivery = (more = {}) => ({ flow: "fix", trigger: { deliveryId: "d1", receivedAt: new Date(NOW).toISOString(), matched: { index: 0, type: "label", label: "pi" } }, ...more });
export const boom = async () => { throw new InfraRetry("the machine", { reason: "container-never-started", budgetReserved: false }); };
export const done = async () => ({ code: 0, exitLineCode: 0, exitAuth: "verified", aborted: false });

/** A host with a triggers file, projects and the pickup's own login parts. `file` null for none. */
export async function host({ triggers = [entry()], file = undefined, projects = [], fleet = [], approvals = {}, questions = null, parked = null, auth, creditMarked, loginGroups, ...rest } = {}) {
	const w = await world(rest);
	w.redis.pexpire = async (key, ms) => (w.redis.store.has(key) ? (w.redis.ttls.set(key, ms), 1) : 0);
	const set = w.redis.set;
	w.redis.set = async (key, value, px, ms) => { await set(key, value); if (px === "PX") w.redis.ttls.set(key, ms); return "OK"; };
	// What a wait was recorded with, for the console: the last one of each pickup.
	w.redis.multi = () => { const chain = { del: () => chain, pexpire: () => chain, hset: (_key, fields) => { w.redis.deferred = { ...fields }; return chain; }, exec: async () => [] }; return chain; };
	w.triggersPath = join(tempDir("login-choice-"), "triggers.json");
	w.write = (list, version = 24, blocks = {}) => writeFileSync(w.triggersPath, typeof list === "string" ? list : JSON.stringify({ version, ...blocks, triggers: list }));
	if (file !== null) w.write(file ?? triggers, loginGroups === undefined && !triggers.some((one) => one.run?.onlyLogins) ? 24 : 28, loginGroups === undefined ? {} : { loginGroups });
	w.projects = projects;
	w.fleet = fleet;
	const deps = makeLoginDeps({
		redis: w.redis, host: rest.host ?? "h", auth: auth ?? w.auth, runtime: w.runtime, ...(creditMarked ? { creditMarked } : {}), triggersPath: w.triggersPath, projects: () => w.projects, now: () => w.clock.at, log: () => {},
		approvals: () => approvals, questions, readParkedInfo: () => parked, readFleet: async () => (w.fleet === null ? { unreachable: true } : { hosts: w.fleet }),
	});
	w.pickup = async (provider, { data, deps: more, ...options } = {}) => { w.redis.deferred = {}; const out = await run(w, provider, { data: delivery(data), deps: { ...deps, ...more }, ...options, options: { projects: () => w.projects, ...options.options } }); return { ...out, deferred: w.redis.deferred }; };
	w.pin = async (runId, logins, extra = {}) => writeLoginPin(w.redis, { runId, queuedAt: NOW, logins, ...extra });
	w.pinned = async (runId = "gh-1") => readLoginPin(w.redis, runId);
	return w;
}
export const inProject = (logins, member = "org/repo") => ({ id: "shop", name: null, members: [`github:${member}`], ...(logins && { logins }) });
/** The same, held to some of its logins (issue #1778). */
export const heldTo = (onlyLogins, logins) => ({ ...inProject(logins), onlyLogins });
export const at = (name, caps = [], staleMs = 1_000) => ({ name, staleMs, caps: serializeCaps(capabilityTokens({ backends: ["local"], labels: ["arch:arm64"], ...caps })) });
/** The same of a worker of a release that shows no logins: it says nothing of them. */
export const older = (name) => ({ name, staleMs: 1_000, caps: serializeCaps(capabilityTokens({ backends: ["local"] })) });
export const refusedBy = (out, reason) => { assert.deepEqual([out.end?.outcome, out.end?.reason, out.handed.length, out.minted], ["policy", reason, 0, 0], JSON.stringify([out.end, out.logs])); };
/** Signed out: it waits for a person, names the login, and nothing was started, spent or counted. */
export const signedOut = (out, id) => { waits(out); assert.deepEqual([out.deferred.why, out.deferred.connection], ["login-signed-out", id]); };
export const waits = (out) => { assert.equal(out.end?.name, "DelayedError", JSON.stringify(out.end)); assert.deepEqual([out.handed.length, out.minted, out.job.attemptsMade], [0, 0, 0], "no container, no token, no attempt"); };

