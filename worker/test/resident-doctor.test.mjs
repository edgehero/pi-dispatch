import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { doctorResidents, doctorResidentShare } from "../src/doctor.mjs";
import { grantsDirOf } from "../src/endpoint-grants.mjs";
import { GRANTS_TARGET } from "../src/egress-proxy-state.mjs";
import { renderPrivateInclude } from "../src/private-endpoints.mjs";
import { residentDoctorChecks } from "../src/resident-doctor.mjs";
import { makeResidentLease, readResidentLease } from "../src/resident-lease.mjs";
import * as residentState from "../src/resident-state.mjs";
import { RESIDENT_TICK_MS, makeResidentSupervisor } from "../src/resident-supervisor.mjs";
import { RESIDENT_REFUSAL_REASONS, validateResidents } from "../src/residents.mjs";

// Doctor's resident lines (issue #1136): one per resident this host serves, from its supervisor's status, refusals with
// their reason and the step that fixes it, and one line on the running proxy's residents' rules; nothing for a host
// that serves none.

const IMAGE = `ghcr.io/acme/triage@sha256:${"a".repeat(64)}`;
const entries = validateResidents(
	{
		triage: { purpose: "p", image: IMAGE, command: "/triage", folder: "/srv/triage", worker: "mini2", venue: "local" },
		labeler: { purpose: "p", image: IMAGE, command: "/label", folder: "/srv/labeler", worker: "mini2", venue: "local", heartbeat: false },
		other: { purpose: "p", image: IMAGE, command: "/other", folder: "/srv/other", worker: "mini3", venue: "podman" },
	},
	"t.json",
);
const status = (fields) => ({ v: 1, reason: null, host: "mini2", at: "2026-11-29T12:00:00.000Z", segment: null, heartbeatAgeMs: null, restarts: 0, spend: null, credentials: [], exchange: null, ...fields });

test("one line per resident this host serves: running with its segment, beat and restarts; refused with its reason and fix; a crash loop to resume (#1136)", () => {
	const read = {
		residents: [
			{ name: "triage", paused: null, status: status({ state: "running", segment: { number: 3, startedAt: "2026-11-29T00:00:00.000Z" }, heartbeatAgeMs: 12_000, restarts: 1 }) },
			{ name: "labeler", paused: { by: "mini2", at: "2026-11-29T11:00:00.000Z", kind: "crash-loop" }, status: status({ state: "crash-loop", reason: "crash-loop", restarts: 5 }) },
		],
		unreadable: null,
	};
	const checks = residentDoctorChecks({ entries, workerName: "mini2", read, egress: { ok: true } });
	assert.deepEqual(checks.map((c) => c.label), [
		"Resident triage: running, segment 3, heartbeat 12 s ago, 1 restart in the window",
		"Resident labeler: stopped as a crash loop (no heartbeat, 5 restarts in the window)",
		"Residents: the running egress proxy holds the residents' rules (a CONNECT to 443 of each resident's own hosts only)",
	]);
	assert.equal(checks[0].ok, true);
	assert.equal(checks[1].ok, false);
	assert.match(checks[1].fix, /pi-dispatch resident resume labeler/);
	const refused = residentDoctorChecks({ entries, workerName: "mini2", read: { residents: [{ name: "triage", paused: null, status: status({ state: "refused", reason: "credentials-not-built" }) }], unreadable: null }, egress: null });
	assert.equal(refused[0].label, "Resident triage: refused (credentials-not-built)");
	assert.match(refused[0].fix, /run this release on the entry's worker/);
	assert.match(refused[1].label, /^Resident labeler: no status from its worker in the last day$/);
});

test("a running resident whose egress grant does not hold gets a line of its own: since when, what failed, what it reaches meanwhile, and that its container keeps running (#1152)", () => {
	const read = (lost) => ({ residents: [{ name: "triage", paused: null, status: status({ state: "running", segment: { number: 3, startedAt: "2026-11-29T00:00:00.000Z" }, heartbeatAgeMs: 2_000, egress: { lost } }) }], unreadable: null });
	const off = residentDoctorChecks({ entries: { triage: entries.triage }, workerName: "mini2", read: read({ at: "2026-11-29T11:59:30.000Z", why: "grant-unreadable" }), egress: null });
	assert.deepEqual(off.map((c) => c.label), [
		"Resident triage: running, segment 3, heartbeat 2 s ago, 0 restarts in the window",
		"Resident triage: its egress grant has not held since 2026-11-29T11:59:30.000Z: the proxy's grant helper did not confirm its grant, and the proxy was taken off its network, so it reaches no host until a check writes its grant again; its container keeps running",
	]);
	assert.deepEqual([off[1].ok, off[1].warn], [false, true]);
	assert.match(off[1].fix, /every 30 s/);
	assert.doesNotMatch(off[1].fix, /keeper/, "nothing was left on the network");
	const blocked = residentDoctorChecks({ entries: { triage: entries.triage }, workerName: "mini2", read: read({ at: "2026-11-29T11:59:30.000Z", why: "grant-unreadable", detach: "blocked" }), egress: null });
	assert.match(blocked[1].label, /the detach gate refused to take the proxy off its network, so its requests pass as a job's do \(the egress allowlist's hosts, none of its private endpoints\)/);
	assert.match(blocked[1].fix, /resident_egress_detach_blocked/);
	assert.match(blocked[1].fix, /pi-dispatch-netns-keeper/);
	// No fact, no line: a status an older worker wrote, or one whose grant holds.
	assert.equal(residentDoctorChecks({ entries: { triage: entries.triage }, workerName: "mini2", read: { residents: [{ name: "triage", paused: null, status: status({ state: "running" }) }], unreadable: null }, egress: null }).length, 1);
});

test("a running resident whose egress check could not read the proxy gets a line of its own: since when, that no check can confirm or restore its grant, and that its container keeps running, beside a lost grant's line (#1158)", () => {
	const read = (fields) => ({ residents: [{ name: "triage", paused: null, status: status({ state: "running", segment: { number: 3, startedAt: "2026-11-29T00:00:00.000Z" }, heartbeatAgeMs: 2_000, ...fields }) }], unreadable: null });
	const unread = residentDoctorChecks({ entries: { triage: entries.triage }, workerName: "mini2", read: read({ egressUnread: { since: "2026-11-29T11:59:30.000Z" } }), egress: null });
	assert.deepEqual(unread.map((c) => c.label), [
		"Resident triage: running, segment 3, heartbeat 2 s ago, 0 restarts in the window",
		"Resident triage: its egress grant has gone unconfirmed since 2026-11-29T11:59:30.000Z: its egress check could not inspect the proxy (removed, or its runtime not answering), so no check can confirm or restore its grant until one inspects the proxy again; its container keeps running",
	]);
	assert.deepEqual([unread[1].ok, unread[1].warn], [false, true]);
	assert.match(unread[1].fix, /every 30 s/);
	// Beside a grant found lost before it: both are said, the loss first.
	const both = residentDoctorChecks({ entries: { triage: entries.triage }, workerName: "mini2", read: read({ egress: { lost: { at: "2026-11-29T11:59:00.000Z", why: "grant-unreadable" } }, egressUnread: { since: "2026-11-29T11:59:30.000Z" } }), egress: null });
	assert.equal(both.length, 3);
	assert.match(both[1].label, /^Resident triage: its egress grant has not held since 2026-11-29T11:59:00\.000Z: /);
	assert.match(both[2].label, /^Resident triage: its egress grant has gone unconfirmed since 2026-11-29T11:59:30\.000Z: /);
});

test("a resident another worker holds the lease of is said from the lease, not from a status row: held by another worker name, or by one of two workers that carry this one, with the holder's own status lines beside it (#1153)", () => {
	const at = (lease, over = {}) => residentDoctorChecks({ entries: { triage: entries.triage }, workerName: "mini2", read: { residents: [{ name: "triage", paused: null, status: status({ state: "running", host: lease.host, ...over }), lease }], unreadable: null }, egress: null });
	assert.deepEqual(at({ generation: 3, host: "mini3" })[0], { ok: false, warn: true, label: "Resident triage: its lease is held by mini3, not by mini2, the worker its entry names", fix: "the worker named mini3 keeps it while its own triggers file names it there: give both workers the same triggers file, and mini3 lets it go on its next tick" });
	assert.deepEqual(at({ generation: 3, host: "mini2", twin: true })[0], { ok: false, warn: true, label: "Resident triage: two workers carry the name mini2, and the one without its lease starts nothing", fix: "give each host its own PI_WORKER_NAME, then restart both workers" });
	assert.equal(at({ generation: 3, host: "mini2" })[0].ok, true, "its own worker holds it");
	// The holder's own crash loop and lost egress grant are still said, after the warning.
	const lost = { lost: { at: "2026-11-29T11:59:30.000Z", why: "grant-unwritable" } };
	for (const lease of [{ generation: 3, host: "mini3" }, { generation: 3, host: "mini2", twin: true }]) {
		const labels = at(lease, { state: "crash-loop", reason: "crash-loop", restarts: 3, egress: lost }).map((c) => c.label);
		assert.equal(labels.length, 3, JSON.stringify(labels));
		assert.match(labels[1], /^Resident triage: stopped as a crash loop/);
		assert.match(labels[2], /^Resident triage: its egress grant has not held since/);
	}
	// No status row, or one the holder did not write: the lease alone says where it runs, and nothing else is said of it.
	const unsaid = residentDoctorChecks({ entries: { triage: entries.triage }, workerName: "mini2", read: { residents: [{ name: "triage", paused: null, status: null, lease: { generation: 3, host: "mini3" } }], unreadable: null }, egress: null });
	assert.deepEqual(unsaid.map((c) => c.label), ["Resident triage: its lease is held by mini3, not by mini2, the worker its entry names"]);
	const earlier = residentDoctorChecks({ entries: { triage: entries.triage }, workerName: "mini2", read: { residents: [{ name: "triage", paused: null, status: status({ state: "running", host: "mini2" }), lease: { generation: 3, host: "mini3" } }], unreadable: null }, egress: null });
	assert.equal(earlier.length, 1, "a row the earlier holder wrote says nothing of now");
});

test("every closed refusal reason has a fix; the proxy line says egress-off and egress-not-ready apart; a host serving none says nothing (#1136)", () => {
	for (const reason of RESIDENT_REFUSAL_REASONS) {
		const [line] = residentDoctorChecks({ entries: { triage: entries.triage }, workerName: "mini2", read: { residents: [{ name: "triage", paused: null, status: status({ state: "refused", reason }) }], unreadable: null }, egress: null });
		assert.doesNotMatch(line.fix, /docs\/reasons\.md/, `${reason} has its own fix`);
	}
	// dollar-cap names every window a segment's reservation goes through: the deployment's, the folder's scoped row, the
	// project's row and the model's row.
	const [capped] = residentDoctorChecks({ entries: { triage: entries.triage }, workerName: "mini2", read: { residents: [{ name: "triage", paused: null, status: status({ state: "refused", reason: "dollar-cap" }) }], unreadable: null }, egress: null });
	for (const row of [/PI_DAILY_COST_USD/, /scoped row/, /project's row/, /model's row/]) assert.match(capped.fix, row);
	// Issue #1397: since the plan's job path a resident on a Google AI Ultra plan runs, so its capability refusal has the
	// words every resident's has, and no plan-only sentence is left.
	const capability = (models) => residentDoctorChecks({ entries: { triage: { ...entries.triage, models } }, workerName: "mini2", read: { residents: [{ name: "triage", paused: null, status: status({ state: "refused", reason: "auth-capability-unsupported" }) }], unreadable: null }, egress: null })[0].fix;
	for (const models of [["google-ai-ultra/gemini-4-hydrogen"], ["anthropic/claude-opus-5-5"]]) assert.equal(capability(models), "its models and its subscription connection do not fit together: check auth-connections.json and the entry's models");
	const off = residentDoctorChecks({ entries: { triage: entries.triage }, workerName: "mini2", read: { residents: [], unreadable: null }, egress: { ok: false, reason: "egress-off" } });
	assert.equal(off.at(-1).label, "Residents: refused while PI_EGRESS=0");
	const stale = residentDoctorChecks({ entries: { triage: entries.triage }, workerName: "mini2", read: { residents: [], unreadable: null }, egress: { ok: false, reason: "egress-not-ready", why: "include-predates-residents" } });
	assert.match(stale.at(-1).label, /does not hold the residents' rules \(include-predates-residents\), so no resident starts/);
	assert.match(stale.at(-1).fix, /pi-dispatch egress render/);
	assert.deepEqual(residentDoctorChecks({ entries, workerName: "mini9", read: null, egress: { ok: true } }), [], "not even the proxy line");
});

test("issue #1761: doctor warns once where the residents' folder is in the temporary folder, and only for one with pages, questions or messages", async () => {
	const said = async (entry, env) => (await doctorResidents({ seams: { readResidents: async () => ({ residents: [], unreadable: null }), residentEgressReady: async () => ({ ok: true }) }, env, url: "redis://x", residents: { triage: { ...entries.triage, ...entry } }, localHost: "mini2" })).filter((c) => /temporary folder/.test(c.label));
	const plain = { pages: undefined, messages: undefined };
	assert.deepEqual((await said({ ...plain, pages: { questions: true } }, {})).map((c) => [c.ok, c.warn]), [[false, true]], "the default folder");
	assert.equal((await said({ ...plain, messages: { people: true } }, {})).length, 1);
	assert.equal((await said(plain, {})).length, 0, "nothing of it is only there");
	assert.equal((await said({ ...plain, pages: { questions: true } }, { PI_RESIDENTS_DIR: "/srv/pi-dispatch/residents" })).length, 0);
});

test("doctorResidents reads the statuses of this host's residents only, through its seams, bounded, and asks the proxy per venue they name (#1136)", async () => {
	const asked = [];
	const checks = await doctorResidents({
		seams: { readResidents: async (args) => (asked.push(args), { residents: [{ name: "triage", paused: null, status: status({ state: "running" }) }], unreadable: null }), residentEgressReady: async (venue) => (asked.push(venue), { ok: true }) },
		env: {},
		url: "redis://127.0.0.1:6590",
		residents: entries,
		localHost: "mini2",
	});
	assert.deepEqual(asked, [{ url: "redis://127.0.0.1:6590", names: ["triage", "labeler"] }, "local"]);
	assert.equal(checks.length, 3);
	const slow = await doctorResidents({ seams: { readResidents: () => new Promise(() => {}), residentsTimeoutMs: 10, residentEgressReady: async () => ({ ok: true }) }, env: {}, url: "redis://x", residents: entries, localHost: "mini2" });
	assert.match(slow[0].label, /its status could not be read/);
	assert.deepEqual(await doctorResidents({ seams: { readResidents: () => assert.fail("not asked") }, env: {}, url: "redis://x", residents: entries, localHost: "mini9" }), []);
});

test("docs/reasons.md's resident table names exactly the closed refusal reasons, under the heading the docs link (#1136)", async () => {
	const { readFileSync } = await import("node:fs");
	const doc = readFileSync(new URL("../../docs/reasons.md", import.meta.url), "utf8");
	const section = doc.slice(doc.indexOf("\n## Resident refusal reasons\n"));
	assert.ok(section.length > 100, "the section is there");
	const body = section.slice(1).split("\n## ")[0];
	const rows = [...body.matchAll(/^\| `([a-z0-9-]+)` \|/gm)].map((m) => m[1]);
	assert.deepEqual([...rows].sort(), [...RESIDENT_REFUSAL_REASONS].sort());
});

test("doctor's default proxy read, on a good host: the probe grant written in the deployment's grant folder and read back by the shipped helper, so the residents' line passes (#1136)", async () => {
	const cwd = tempDir("resident-doctor-");
	const grants = grantsDirOf(cwd, "docker");
	mkdirSync(grants, { recursive: true });
	const helper = readFileSync(new URL("../../deploy/egress-endpoint-grant", import.meta.url), "utf8").replace(`grants=${GRANTS_TARGET}`, `grants=${grants}`);
	const rules = "http_port 3128\ninclude /etc/pi-dispatch/private/private-endpoints.conf\nhttp_access allow CONNECT allowed\n";
	const asked = [];
	const spawn = (bin, args) => {
		asked.push([bin, ...args].join(" "));
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stdout.setEncoding = () => {};
		child.kill = () => {};
		const answer = (code, stdout = "") =>
			queueMicrotask(() => {
				if (stdout) child.stdout.emit("data", stdout);
				child.emit("close", code);
			});
		child.stdin = {
			on: () => {},
			write: () => {},
			end: (input = "") => {
				if (!(args[0] === "exec" && args.includes("--user"))) return;
				const res = spawnSync("bash", ["-c", helper], { input, encoding: "utf8" });
				answer(res.status ?? 1, res.stdout);
			},
		};
		if (args[0] === "exec" && args.includes("--user")) return child;
		if (args[0] === "exec") answer(0, args.at(-1).endsWith("squid.conf") ? rules : renderPrivateInclude([]));
		else answer(1);
		return child;
	};
	const checks = await doctorResidents({ seams: { readResidents: async () => ({ residents: [], unreadable: null }), spawn, cwd }, env: {}, url: "redis://127.0.0.1:6590", residents: { triage: entries.triage }, localHost: "mini2" });
	assert.deepEqual(checks.at(-1), { ok: true, label: "Residents: the running egress proxy holds the residents' rules (a CONNECT to 443 of each resident's own hosts only)" });
	assert.ok(asked.some((a) => a.startsWith("docker exec -i --user proxy")), "the helper was asked");
	assert.deepEqual(readdirSync(grants), [], "the probe grant is gone");
	// Browser setup writes nothing: no probe, and no proxy line.
	const setup = await doctorResidents({ seams: { readResidents: async () => ({ residents: [], unreadable: null }), spawn: () => assert.fail("no runtime call"), cwd, setupReadOnly: true }, env: {}, url: "redis://x", residents: { triage: entries.triage }, localHost: "mini2" });
	assert.ok(!setup.some((c) => /^Residents:/.test(c.label)));
});

test("doctor's residents' share: every assigned resident not stored as paused, every assigned one when the pauses could not be read (#1136)", () => {
	const share = doctorResidentShare(entries, "mini2", { residents: [{ name: "labeler", paused: { by: "x", at: "2026-11-29T12:00:00.000Z", kind: "person" }, status: null }], unreadable: null });
	assert.deepEqual(share, { memMiB: 1024, cpuCenti: 50, count: 1, names: ["triage"], assigned: 2, basis: "stored" });
	assert.deepEqual(doctorResidentShare(entries, "mini2", null), { memMiB: 2048, cpuCenti: 100, count: 2, names: ["triage", "labeler"], assigned: 2, basis: "assigned" });
	assert.equal(doctorResidentShare(entries, "mini9", null).assigned, 0);
});

test("a model-side resident gets one more line: today's hold, what its segments settled and what the running one holds; a ledger that could not be read is said (#1136)", () => {
	const model = validateResidents({ triage: { purpose: "p", image: IMAGE, command: "/triage", folder: "/srv/triage", worker: "mini2", venue: "local", models: ["openrouter/nace-ai/drex-max-v2"], dayHoldUsd: "4" }, labeler: { purpose: "p", image: IMAGE, command: "/label", folder: "/srv/labeler", worker: "mini2", venue: "local", heartbeat: false } }, "t.json");
	const read = (spend) => ({ residents: [{ name: "triage", paused: null, status: status({ state: "running" }) }, { name: "labeler", paused: null, status: status({ state: "running" }) }], unreadable: null, spend });
	const lines = residentDoctorChecks({ entries: model, workerName: "mini2", read: read({ triage: { day: "2026-11-30", settledMicros: 1_250_000, heldMicros: 500_000 } }), egress: null });
	assert.deepEqual(lines.map((l) => l.label), ["Resident triage: running, 0 restarts in the window", "Resident triage: today (UTC 2026-11-30) hold $4.00, settled $1.25, held $0.50", "Resident labeler: running, no heartbeat, 0 restarts in the window"], "one spend line, for the model side only");
	assert.equal(lines[1].ok, true);
	// Issue #1889: a day a crash took says so, and one that was used up does not.
	const dayLine = (over) => residentDoctorChecks({ entries: model, workerName: "mini2", read: read({ triage: { day: "2026-11-30", settledMicros: 4_000_000, heldMicros: 0, crashedMicros: 3_000_000, spent: false, ...over } }), egress: null })[1].label;
	assert.equal(dayLine(), "Resident triage: today (UTC 2026-11-30) hold $4.00, settled $4.00, held $0.00, counted as spent after a crash, AI off until 00:00 UTC");
	assert.equal(dayLine({ spent: true }), "Resident triage: today (UTC 2026-11-30) hold $4.00, settled $4.00, held $0.00");
	const unread = residentDoctorChecks({ entries: model, workerName: "mini2", read: read({ triage: { day: "2026-11-30", unreadable: "ETIMEDOUT" } }), egress: null });
	assert.equal(unread[1].label, "Resident triage: today's spend against its $4.00 day hold could not be read");
	assert.equal(unread[1].warn, true);
	// Issue #1218: a running segment says what it signs in with, before its day line.
	const segment = { number: 3, startedAt: "2026-11-30T09:00:00.000Z" };
	const withLogin = (login) => residentDoctorChecks({ entries: model, workerName: "mini2", read: { residents: [{ name: "triage", paused: null, status: status({ state: "running", segment, ...(login ? { login } : {}) }) }], unreadable: null, spend: { triage: { day: "2026-11-30", settledMicros: 0, heldMicros: 0 } } }, egress: null }).map((l) => l.label);
	assert.equal(withLogin({ providers: ["anthropic"], notional: true })[1], "Resident triage: model login, the anthropic subscription, included in the subscription (counted at list price against its day hold, never billed)");
	assert.equal(withLogin({ providers: ["openai-codex"], notional: false })[1], "Resident triage: model login, the openai-codex subscription, with paid extra usage (calls past what the subscription includes are billed, within its day hold)");
	assert.equal(withLogin(null)[1], "Resident triage: model login, an API key or a local model (no subscription sign-in in this segment)");
	const none = residentDoctorChecks({ entries: model, workerName: "mini2", read: { residents: [], unreadable: null }, egress: null });
	assert.equal(none.filter((l) => l.label.startsWith("Resident triage")).length, 2, "with no status from its worker, still its spend line");
});

// ── live Valkey: doctor through its own read (issue #1153) ──────────────────────────────────────────────────────────

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("resident-doctor tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the lease and the note are read from real Valkey";
const T0 = Date.parse("2026-11-30T12:00:00.000Z");

/** A client on the suite's never-flushed database 0, its URL for doctor's own read, and a name of its own. */
async function liveWorld() {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const liveUrl = new URL(url);
	liveUrl.pathname = "/0";
	const redis = makeRedisClient(liveUrl.toString());
	redis.on("error", () => {});
	const name = `d${randomBytes(6).toString("hex")}`;
	const residents = validateResidents({ [name]: { purpose: "p", image: IMAGE, command: "/x", folder: "/srv/x", worker: "mini2", venue: "local", heartbeat: false } }, "t.json");
	// Doctor on mini2, reading Valkey through its own default read.
	const doctor = async () => (await doctorResidents({ seams: { residentEgressReady: async () => ({ ok: true }) }, env: {}, url: liveUrl.toString(), residents, localHost: "mini2" }))[0];
	const done = async () => {
		const keys = await redis.keys(`resident:*:${name}`);
		if (keys.length > 0) await redis.del(...keys);
		await redis.hdel("resident:paused", name);
		await redis.quit();
	};
	return { redis, name, residents, doctor, done };
}

/**
 * A supervisor of `host` for the world's resident, on the shared clock, its state wired as the worker wires it. `clock.t`
 * is its wall clock and `clock.m`, where set, its monotonic one (the same as the wall clock otherwise).
 */
function supervisorOf(world, host, clock) {
	const { redis } = world;
	// A container that ends when it is stopped, with the runner's own SIGTERM exit.
	const running = [];
	const run = () => {
		let end;
		const done = new Promise((resolve) => {
			end = resolve;
		});
		running.push(() => end({ code: 143, line: null, verified: false, error: null }));
		return { done, kill() {} };
	};
	return makeResidentSupervisor({
		entries: () => world.residents,
		workerName: "mini2",
		host,
		venues: { local: { options: async () => ({}), run, stop: async () => (running.splice(0).forEach((end) => end()), { stopped: true }), listContainers: async () => [], listNetworks: async () => [] } },
		leaseFor: (n) => makeResidentLease({ redis, name: n, host, now: () => clock.t }),
		readLease: (n) => readResidentLease(redis, n),
		state: {
			readPauses: () => residentState.readResidentPauses(redis),
			setPaused: (n, f) => residentState.setResidentPaused(redis, n, f),
			writeStatus: residentState.writeResidentStatus,
			pushSegment: residentState.pushResidentSegment,
			noteElsewhere: (n, f) => residentState.writeResidentElsewhereNote(redis, n, f),
		},
		egress: { armed: true, ready: async () => ({ ok: true }), open: async () => ({ ok: true }), close: async () => {}, reattach: async () => ({ ok: true, reattached: false }) },
		records: { open: () => ({ segment: 1 }), close() {}, current: () => null, read: () => null },
		audit: { append() {} },
		isPaused: async () => false,
		residentsDir: tempDir("resident-doctor-live-"),
		maxTurns: 30,
		now: () => clock.t,
		monotonic: () => clock.m ?? clock.t,
		timers: { setInterval: () => null, clearInterval: () => {} },
	});
}

test("live Valkey: doctor says a lease another worker name holds, read from the lease, while that worker runs it (#1153)", { skip }, async () => {
	const w = await liveWorld();
	try {
		const other = makeResidentLease({ redis: w.redis, name: w.name, host: "mini3" });
		await other.acquire();
		await residentState.writeResidentStatus(other, w.name, { state: "running", host: "mini3", at: new Date().toISOString(), segment: { number: 2, startedAt: new Date().toISOString() }, heartbeatAgeMs: null, restarts: 0 });
		const line = await w.doctor();
		assert.equal(line.label, `Resident ${w.name}: its lease is held by mini3, not by mini2, the worker its entry names`);
		assert.equal(line.warn, true);
		await other.release();
	} finally {
		await w.done();
	}
});

test("live Valkey: two live workers of one name, the holder renewing: doctor says so once the holder's token has held past the lease TTL, and not before (#1153)", { skip }, async () => {
	const w = await liveWorld();
	const clock = { t: T0 };
	const a = supervisorOf(w, "mini2", clock);
	const b = supervisorOf(w, "mini2", clock);
	try {
		await a.boot();
		await b.boot();
		assert.deepEqual([a.snapshot()[0].state, b.snapshot()[0].state], ["running", "elsewhere"]);
		const seen = [];
		for (let i = 1; i <= 8; i++) {
			clock.t = T0 + i * RESIDENT_TICK_MS;
			await a.tick();
			await b.tick();
			seen.push([i * RESIDENT_TICK_MS, /two workers carry the name mini2/.test((await w.doctor()).label)]);
		}
		// The note's first sight of the holder is b's boot: past 35 s of the same token renewed, it is a second worker.
		assert.deepEqual(seen, [[5_000, false], [10_000, false], [15_000, false], [20_000, false], [25_000, false], [30_000, false], [35_000, true], [40_000, true]]);
		const note = residentState.parseResidentElsewhereNote(await w.redis.get(residentState.residentElsewhereKey(w.name)));
		assert.equal(note.host, "mini2");
		assert.notEqual(await w.redis.get(residentState.residentStatusKey(w.name)), null, "the holder's status stands");
	} finally {
		await a.stop();
		await b.stop();
		await w.done();
	}
});

test("live Valkey: a worker's own restart never reads as two workers: its old lease, never renewed, lapses inside the TTL and the new process takes it (#1153)", { skip }, async () => {
	const w = await liveWorld();
	const clock = { t: T0 };
	try {
		// The process that died: its lease was last renewed at T0, and nobody renews it again.
		const old = makeResidentLease({ redis: w.redis, name: w.name, host: "mini2", now: () => clock.t });
		await old.acquire();
		const oldToken = old.value().split(":")[2];
		const fresh = supervisorOf(w, "mini2", clock);
		clock.t = T0 + 1_000;
		await fresh.boot();
		for (let t = T0 + 1_000 + RESIDENT_TICK_MS; t < T0 + 30_000; t += RESIDENT_TICK_MS) {
			clock.t = t;
			await fresh.tick();
			assert.doesNotMatch((await w.doctor()).label, /two workers carry/, `at ${t - T0} ms`);
		}
		const note = residentState.parseResidentElsewhereNote(await w.redis.get(residentState.residentElsewhereKey(w.name)));
		assert.equal(note.holder, oldToken, "the new process saw its old lease every tick and noted it");
		// Its TTL runs out 30 s after that last renew (Valkey's own expiry, here at the shared clock's 30 s).
		await w.redis.del(old.key);
		clock.t = T0 + 31_000;
		await fresh.tick();
		assert.equal(fresh.snapshot()[0].state, "running");
		assert.doesNotMatch((await w.doctor()).label, /two workers carry|held by/);
		await fresh.stop();
	} finally {
		await w.done();
	}
});

test("live Valkey: the noting worker's wall clock stepping never reads a restart as two workers, and never stops the note: the 35 s are its monotonic clock's (#1153)", { skip }, async () => {
	for (const step of [40_000, -40_000]) {
		const w = await liveWorld();
		const clock = { t: T0, m: 0 };
		try {
			const old = makeResidentLease({ redis: w.redis, name: w.name, host: "mini2", now: () => clock.t });
			await old.acquire();
			const fresh = supervisorOf(w, "mini2", clock);
			clock.t = T0 + 1_000;
			clock.m = 1_000;
			await fresh.boot();
			clock.t = T0 + 6_000;
			clock.m = 6_000;
			await fresh.tick();
			// The host's wall clock steps (NTP, a VM resumed) while 5 s pass: the old lease is still inside its 30 s.
			clock.t = T0 + 6_000 + step + 5_000;
			clock.m = 11_000;
			await fresh.tick();
			assert.doesNotMatch((await w.doctor()).label, /two workers carry/, `a restart is never two workers (step ${step} ms)`);
			const note = residentState.parseResidentElsewhereNote(await w.redis.get(residentState.residentElsewhereKey(w.name)));
			assert.deepEqual([note.at, note.seenMs], [new Date(clock.t).toISOString(), 10_000], `the note is written at every tick, its time seen the monotonic clock's (step ${step} ms)`);
			await w.redis.del(old.key);
			await fresh.stop();
		} finally {
			await w.done();
		}
	}
});
