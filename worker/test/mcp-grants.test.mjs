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
import { deferRecordOf, withDeferRecords } from "./helpers/defer-redis.mjs";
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
	const w = { overlay, vendor, servers: null, at: 1_800_000_000_000, calls: [], logs: [], comments: [], ran: [], redis: { spent: 0, back: 0 } };
	let written = servers;
	w.write = (next) => { written = next; writeFileSync(join(overlay, "mcp.json"), JSON.stringify({ mcpServers: next })); };
	w.write(servers);
	// One file for the check and the sign-ins, as on a host; `w.servers` is what it says by the time a token is asked for.
	const read = () => parseOverlayMcp(JSON.stringify({ mcpServers: w.servers ?? written })).servers;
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
		takesMcpToken: (job) => jobTakesMcpToken(job, { globalPiDir: overlay, host }),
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
	changed.write({ notes: notes({ scopes: ["read"] }) });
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
	assert.deepEqual(shared.calls, [["image", false]], "this host's image is not asked for a capability only the other host's needs");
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

test("a token is granted for the entry the job's document was made from: an edit between the two reads starts the job again", async () => {
	const w = world();
	await w.signIn();
	const { checkMcp } = w.deps;
	w.servers = { notes: notes() };
	// The document is read, then mcp.json sends the server elsewhere and back: the sign-in is for MCP_URL, the document says another.
	w.write({ notes: { ...notes(), url: "https://old-address.example/mcp" } });
	await assert.rejects(w.run(), InfraRetry);
	assert.equal(w.redis.spent, 0);
	assert.ok(!w.calls.includes("container"));
	w.write({ notes: notes() });
	assert.equal(checkMcp({ kind: "local", mcp: ["notes"] }).signInFor.length, 1);
	assert.equal((await w.run()).outcome !== "policy" && w.ran.length, 1);
	// And again just before the container, once the clone is done.
	w.duringClone = () => { w.servers = { notes: { ...notes(), url: "https://new-address.example/mcp" } }; };
	const spent = w.redis.spent - w.redis.back;
	await assert.rejects(w.run(), InfraRetry);
	assert.equal(w.ran.length, 1);
	assert.ok(w.redis.spent - w.redis.back <= spent + 1);
});

test("the grants asked for just before the container are held to the ones the job was admitted with", async () => {
	const w = world();
	await w.signIn();
	const asked = [];
	const real = w.deps.mcpGrants;
	w.deps.mcpGrants = (names, options) => { asked.push(options?.grants?.map(({ server, binding }) => ({ server, binding }))); return real(names, options); };
	await w.run();
	const want = w.deps.checkMcp({ kind: "local", mcp: ["notes"] }).signInFor;
	assert.deepEqual(asked, [want, want]);
});

// Through makeProcessor: index.mjs imports bullmq, so this skips below the node floor and is REQUIRED in CI, as
// processor-bundles.test.mjs's is.
let indexMod;
try {
	indexMod = await import("../src/index.mjs");
} catch (error) {
	if (process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw error;
}
const skip = indexMod ? false : "bullmq not installed";
const NOW = Date.UTC(2026, 11, 23, 12, 0);
async function throughQueue(w, { multiHost = false, attemptsMade = 0, attempts = 3, data = {} } = {}) {
	const { QUEUE } = await import("../src/queue.mjs");
	const redis = withDeferRecords({ incr: async () => 1, decr: async () => 0, expire: async () => {}, get: async () => null });
	const moves = [];
	const processor = indexMod.makeProcessor({
		cancelJob: () => {}, stopContainer: () => {}, redis, multiHost, hostName: "mini1", now: () => NOW, projects: () => [], recordRun: () => {}, timeoutMs: 100_000,
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }),
		deps: w.deps,
	});
	const job = { id: "cron-1", name: "local", queueName: QUEUE, attemptsMade, opts: { attempts }, data: { kind: "local", folder: "/srv/shop", flow: "f", task: "t", trigger: { id: "nightly" }, mcp: ["notes"], ...data }, moveToDelayed: async (ts) => moves.push(ts), updateData: async () => {} };
	const outcome = await processor(job, "tok", new AbortController().signal).catch((error) => error);
	return { outcome, moves, record: deferRecordOf(redis, "cron-1") };
}

test("a job that waits for the host that keeps its sign-in goes back to the shared queue, and says what it waits for", { skip }, async () => {
	const { NEVER_FITS_RECHECK_MS } = await import("../src/host-budget.mjs");
	const elsewhere = { servers: { notes: notes({ host: "mini2" }) } };
	const shared = await throughQueue(world(elsewhere), { multiHost: true });
	assert.equal(shared.outcome.name, "DelayedError");
	assert.deepEqual(shared.moves, [NOW + NEVER_FITS_RECHECK_MS]);
	assert.deepEqual([shared.record.why, shared.record.until], ["mcp-sign-in-host", NOW + NEVER_FITS_RECHECK_MS]);
	const alone = await throughQueue(world(elsewhere));
	assert.deepEqual([alone.outcome.reason, alone.moves], ["mcp-sign-in-other-host", []]);
});

test("a vendor that does not answer is said as the reason on a job's last try alone, and never ends a crashed run's recovery", { skip }, async () => {
	const w = world();
	await w.signIn();
	w.vendor.fail = (at) => (at.endsWith("/token") ? new Response("bad gateway", { status: 502 }) : null);
	w.at += 58 * MIN;
	const reason = async (options) => { const { outcome } = await throughQueue(w, options); return [outcome instanceof Error, outcome.reason]; };
	assert.deepEqual(await reason({ attemptsMade: 0 }), [true, "container-never-started"]);
	assert.deepEqual(await reason({ attemptsMade: 2 }), [false, "mcp-sign-in-unconfirmed"]);
	// A recovery has one attempt: a refusal would end the run and remove the checkpoint it was to go on from.
	assert.equal((await reason({ attempts: 1, data: { recoveryOf: "cron-0", recoveryAttempt: 1 } }))[0], true);
});
