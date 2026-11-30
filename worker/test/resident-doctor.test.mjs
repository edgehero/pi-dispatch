import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { doctorResidents, doctorResidentShare } from "../src/doctor.mjs";
import { grantsDirOf } from "../src/endpoint-grants.mjs";
import { GRANTS_TARGET } from "../src/egress-proxy-state.mjs";
import { renderPrivateInclude } from "../src/private-endpoints.mjs";
import { residentDoctorChecks } from "../src/resident-doctor.mjs";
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

test("every closed refusal reason has a fix; the proxy line says egress-off and egress-not-ready apart; a host serving none says nothing (#1136)", () => {
	for (const reason of RESIDENT_REFUSAL_REASONS) {
		const [line] = residentDoctorChecks({ entries: { triage: entries.triage }, workerName: "mini2", read: { residents: [{ name: "triage", paused: null, status: status({ state: "refused", reason }) }], unreadable: null }, egress: null });
		assert.doesNotMatch(line.fix, /docs\/reasons\.md/, `${reason} has its own fix`);
	}
	// dollar-cap names every window a segment's reservation goes through: the deployment's, the folder's scoped row, the
	// project's row and the model's row.
	const [capped] = residentDoctorChecks({ entries: { triage: entries.triage }, workerName: "mini2", read: { residents: [{ name: "triage", paused: null, status: status({ state: "refused", reason: "dollar-cap" }) }], unreadable: null }, egress: null });
	for (const row of [/PI_DAILY_COST_USD/, /scoped row/, /project's row/, /model's row/]) assert.match(capped.fix, row);
	const off = residentDoctorChecks({ entries: { triage: entries.triage }, workerName: "mini2", read: { residents: [], unreadable: null }, egress: { ok: false, reason: "egress-off" } });
	assert.equal(off.at(-1).label, "Residents: refused while PI_EGRESS=0");
	const stale = residentDoctorChecks({ entries: { triage: entries.triage }, workerName: "mini2", read: { residents: [], unreadable: null }, egress: { ok: false, reason: "egress-not-ready", why: "include-predates-residents" } });
	assert.match(stale.at(-1).label, /does not hold the residents' rules \(include-predates-residents\), so no resident starts/);
	assert.match(stale.at(-1).fix, /pi-dispatch egress render/);
	assert.deepEqual(residentDoctorChecks({ entries, workerName: "mini9", read: null, egress: { ok: true } }), [], "not even the proxy line");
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
	const model = validateResidents({ triage: { purpose: "p", image: IMAGE, command: "/triage", folder: "/srv/triage", worker: "mini2", venue: "local", models: ["openrouter/nace-ai/drex-max"], dayHoldUsd: "4" }, labeler: { purpose: "p", image: IMAGE, command: "/label", folder: "/srv/labeler", worker: "mini2", venue: "local", heartbeat: false } }, "t.json");
	const read = (spend) => ({ residents: [{ name: "triage", paused: null, status: status({ state: "running" }) }, { name: "labeler", paused: null, status: status({ state: "running" }) }], unreadable: null, spend });
	const lines = residentDoctorChecks({ entries: model, workerName: "mini2", read: read({ triage: { day: "2026-11-30", settledMicros: 1_250_000, heldMicros: 500_000 } }), egress: null });
	assert.deepEqual(lines.map((l) => l.label), ["Resident triage: running, 0 restarts in the window", "Resident triage: today (UTC 2026-11-30) hold $4.00, settled $1.25, held $0.50", "Resident labeler: running, no heartbeat, 0 restarts in the window"], "one spend line, for the model side only");
	assert.equal(lines[1].ok, true);
	const unread = residentDoctorChecks({ entries: model, workerName: "mini2", read: read({ triage: { day: "2026-11-30", unreadable: "ETIMEDOUT" } }), egress: null });
	assert.equal(unread[1].label, "Resident triage: today's spend against its $4.00 day hold could not be read");
	assert.equal(unread[1].warn, true);
	const none = residentDoctorChecks({ entries: model, workerName: "mini2", read: { residents: [], unreadable: null }, egress: null });
	assert.equal(none.filter((l) => l.label.startsWith("Resident triage")).length, 2, "with no status from its worker, still its spend line");
});
