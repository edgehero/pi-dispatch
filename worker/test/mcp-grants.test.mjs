// Issue #1264: the pickup of a job that names MCP servers its host is signed in to (REQ-MCP-HOST-SIGN-IN). The check, the grants and the
// store are the real ones over a stand-in vendor; what a job is refused, waits for or is handed is read off the processor.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createMcpAuthService } from "../src/mcp-auth.mjs";
import { parseOverlayMcp } from "../src/mcp-config.mjs";
import { mcpGrantsFor, mcpTokenEnv } from "../src/mcp-grants.mjs";
import { jobTakesMcpToken, makeMcpCheck, MCP_REFUSAL_COMMENT } from "../src/mcp-preflight.mjs";
import { InfraRetry, McpSignInHold, runJob } from "../src/processor.mjs";
import { explainReason } from "../src/reason-catalog.mjs";
import { MCP_URL, makePerson, makeVendor } from "./helpers/mcp-vendor.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const MIN = 60_000;
const oauth = await import("@earendil-works/pi-mcp/oauth");
const load = async () => ({ ...oauth, OAuthCallbackServer: { listen: async () => ({ waitForCallback: () => new Promise(() => {}), close: async () => {} }) } });
const notes = (more = {}) => ({ type: "http", url: MCP_URL, description: "Notes", signIn: { host: "mini1", ...more } });
const CAPS = ["mcp", "mcpSignIn", "credentialRefresh", "idleWatch"];

function world({ servers = { notes: notes() }, host = "mini1", vendor = makeVendor(), over = {} } = {}) {
	const overlay = tempDir("mcp-grants-overlay-");
	const storeDir = join(tempDir("mcp-grants-store-"), "mcp-auth");
	const w = { overlay, vendor, at: 1_800_000_000_000, calls: [], logs: [], comments: [], ran: [], redis: { spent: 0, back: 0 } };
	w.write = (next) => writeFileSync(join(overlay, "mcp.json"), JSON.stringify({ mcpServers: next }));
	w.write(servers);
	const read = () => parseOverlayMcp(JSON.stringify({ mcpServers: w.servers ?? servers })).servers;
	w.auth = createMcpAuthService({ readServers: read, storeDir, host, fetch: vendor.fetch, now: () => w.at, load });
	w.signIn = async (name = "notes") => w.auth.login(name, { interaction: makePerson(vendor).interaction });
	let n = 0;
	const redis = { incr: async () => { w.redis.spent += 1; return ++n; }, decr: async () => { w.redis.back += 1; return --n; }, expire: async () => {}, get: async () => null };
	w.deps = {
		redis, caps: { day: 10, week: null, month: null }, softHoldPct: null, blessedBackends: ["local"],
		mintToken: async () => { w.calls.push("mint"); return "tok"; },
		isDefaultBranchProtected: async () => true,
		imagePreflight: async (_job, facts) => { w.calls.push(["image", facts.mcpSignIn === true]); return { ok: true, image: "img", capabilities: CAPS }; },
		prepareWorkspace: async (_job, _token, options) => { w.calls.push("prepare"); w.prepared = options; await w.duringClone?.(); return { workspaceDir: "/w", jobDir: "/j" }; },
		runContainer: async (args) => { w.calls.push("container"); w.ran.push(args); return { code: 0, aborted: false }; },
		cleanup: async () => {}, comment: async (_j, text) => w.comments.push(text), log: (event, fields) => w.logs.push({ event, ...fields }), now: new Date("2026-07-16T10:00:00Z"),
		activityLimits: { idleMinutes: 15, stallMinutes: 240 }, requestStop: () => {},
		checkMcp: makeMcpCheck({ globalPiDir: overlay }),
		takesMcpToken: (job) => jobTakesMcpToken(job, { globalPiDir: overlay }),
		keepsMcpSignIn: (h) => h === host,
		mcpGrants: (names, options) => mcpGrantsFor(w.auth, names, options),
		currentMcpGrant: async () => null, watchMcpGrant: () => {},
		...over,
	};
	w.run = (job = {}) => runJob({ kind: "local", folder: "/srv/shop", flow: "f", task: "t", provider: "anthropic", model: "m", trigger: { id: "nightly", pattern: "0 3 * * *" }, mcp: ["notes"], ...job }, w.deps);
	return w;
}
/** Refused before anything was spent or prepared, its words naming no host, address or token. */
async function refused(w, reason, job) {
	const result = await w.run(job);
	assert.deepEqual([result.outcome, result.reason, result.budgetReserved], ["policy", reason, false]);
	assert.equal(w.redis.spent, 0);
	assert.ok(!w.calls.includes("mint") && !w.calls.includes("prepare") && !w.calls.includes("container"), JSON.stringify(w.calls));
	const line = w.logs.find((l) => l.event === "refused_mcp");
	assert.equal(line.reason, reason);
	assert.equal(w.comments.length, 1);
	assert.ok(w.comments[0].includes(MCP_REFUSAL_COMMENT[reason]));
	for (const secret of ["mini1", "mini2", "vendor.example", "access-token", "refresh-token"]) assert.ok(!w.comments[0].includes(secret), `${reason}: ${secret}`);
	assert.ok(explainReason(reason)?.sentence, `${reason}: said`);
	return result;
}

test("a job is handed the current access token of the server it names, renewed first when it is due, and nothing else of the sign-in", async () => {
	const w = world();
	await w.signIn();
	w.at += 55 * MIN;
	const result = await w.run();
	assert.equal(result.reason ?? null, null);
	assert.deepEqual(w.calls[0], ["image", true], "the image is asked for the capability");
	const [args] = w.ran;
	assert.deepEqual(args.mcpGrants.map((g) => [g.server, g.token, g.generation]), [["notes", "access-token-2", 2]]);
	assert.deepEqual(mcpTokenEnv(args.mcpGrants), { PI_DISPATCH_MCP_TOKEN_NOTES: "access-token-2" });
	assert.equal(typeof args.credentialRefresh.mcpCurrent, "function");
	assert.equal(args.activityWatch.keepWallClock, true, "until the container's own run arms the renewal");
	assert.match(w.prepared.mcp?.servers?.notes?.headers?.Authorization ?? JSON.stringify(w.prepared), /PI_DISPATCH_MCP_TOKEN_NOTES/);
	const everything = JSON.stringify([w.ran, w.prepared, w.logs, result]);
	for (const secret of ["refresh-token", "client-"]) assert.ok(!everything.includes(secret), secret);
	assert.ok(!JSON.stringify([w.logs, w.prepared, result]).includes("access-token"), "the token itself only in what the container is given");
});

test("a job naming no such server asks nothing of the sign-ins and is called as it always was", async () => {
	const w = world({ over: { mcpGrants: () => assert.fail("asked"), keepsMcpSignIn: () => assert.fail("asked") } });
	await w.run({ mcp: undefined });
	assert.deepEqual(w.calls[0], ["image", false]);
	assert.equal(Object.hasOwn(w.ran[0], "mcpGrants"), false);
});

test("nobody signed in, the vendor ended it, or the entry changed: refused before anything is spent, each with its own reason", async () => {
	await refused(world(), "mcp-sign-in-needed");
	const ended = world();
	await ended.signIn();
	ended.vendor.refresh.clear();
	ended.at += 55 * MIN;
	await refused(ended, "mcp-sign-in-ended");
	const changed = world();
	await changed.signIn();
	changed.servers = { notes: notes({ scopes: ["read"] }) };
	await refused(changed, "mcp-sign-in-changed");
});

test("a vendor that does not answer costs nothing while the token serves; without one the job is retried, and told why at its last try", async () => {
	const w = world();
	await w.signIn();
	w.vendor.fail = (at) => (at.endsWith("/token") ? new Response("bad gateway", { status: 502 }) : null);
	w.at += 53 * MIN;
	await w.run();
	assert.equal(w.ran[0].mcpGrants[0].token, "access-token-1", "7 minutes are left of it");
	w.at += 5 * MIN;
	await assert.rejects(w.run(), (error) => error instanceof InfraRetry && error.reason === "container-never-started" && error.budgetReserved === false);
	w.comments = []; w.logs.length = 0; w.calls.length = 0; w.redis.spent = 0;
	w.deps.lastTry = true;
	await refused(w, "mcp-sign-in-unconfirmed");
});

test("another host's sign-in: the job goes back for that host on a shared queue, and is refused where only this host takes it", async () => {
	const w = world({ servers: { notes: notes({ host: "mini2" }) } });
	await refused(w, "mcp-sign-in-other-host");
	const shared = world({ servers: { notes: notes({ host: "mini2" }) }, over: { bundleProfileDeferrable: true } });
	await assert.rejects(shared.run(), (error) => error instanceof McpSignInHold && error.mcpSignInHold === true);
	assert.deepEqual([shared.comments, shared.redis.spent, shared.calls.includes("prepare")], [[], 0, false]);
	const split = world({ servers: { notes: notes(), other: { ...notes({ host: "mini2" }), url: "https://other.example/mcp" } } });
	await refused(split, "mcp-sign-in-split", { mcp: ["notes", "other"] });
});

test("a venue with no way to renew a token is refused, and an image without the capability never reaches a container", async () => {
	const w = world({ over: { blessedBackends: ["openshell"] } });
	await refused(w, "mcp-sign-in-venue", { kind: "github", folder: undefined, repo: "acme/shop", target: { type: "issue", number: 7 } });
	const old = world({ over: { imagePreflight: async () => ({ ok: true, image: "img", capabilities: ["mcp"] }) } });
	await old.signIn();
	await assert.rejects(old.run(), InfraRetry, "a preflight that was not asked is not trusted either");
	assert.equal(old.ran.length, 0);
});

test("signed out while the workspace was cloned: this attempt never starts and is not charged, and a sign-in renewed meanwhile is the one handed over", async () => {
	const w = world();
	await w.signIn();
	w.duringClone = () => w.auth.logout("notes");
	await assert.rejects(w.run(), (error) => error.reason === "container-never-started" && error.budgetReserved === false);
	assert.deepEqual([w.ran.length, w.redis.spent, w.redis.back], [0, w.redis.back, w.redis.spent], "what was reserved was given back");
	assert.ok(w.redis.spent > 0, "it was reserved: the workspace comes after");
	const again = world();
	await again.signIn();
	again.duringClone = async () => { again.at += 55 * MIN; await again.auth.snapshot("notes"); };
	await again.run();
	assert.equal(again.ran[0].mcpGrants[0].token, "access-token-2");
});
