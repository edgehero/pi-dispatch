import assert from "node:assert/strict";
import { test } from "node:test";
import { makeHostOperations } from "../src/host-operations.mjs";
import { hostRequestOf, keptApart } from "../src/host-requests.mjs";
import { MACHINE_LIMITS, MACHINE_LOOKS, MACHINE_OPERATIONS, hostInputOf, textDigest, validHostResult } from "../src/setup-contract.mjs";

// Issue #1361 (INT-HOST-REQUESTS): what a person asks of one machine, as a request, as an answer and at the door of the worker.

const at = 1_800_000_000_000;
const id = "a".repeat(32);
const INPUTS = {
	rename: { to: "worker-b" }, retire: { jobs: "move", deadlineMin: 30 }, "image-pull": { release: "5.8.1" }, "proxy-reload": {}, "proxy-rules": {},
	"service-log": { service: "worker" }, "venue-check": { venue: "local" }, "agent-try": { agent: "antigravity" }, "metrics-timer": { on: true, everyMin: 5 },
	"settings-read": {}, "bundle-try": { bundle: "web-prod" }, "updates-look": {}, "global-files": {}, "global-write": { file: "skill", name: "triage", was: null, becomes: textDigest("x") },
	"mcp-servers": { set: { docs: { type: "http", url: "https://mcp.example.com/mcp", description: "Docs" } }, remove: ["old"] },
	"endpoint-set": { list: "model", id: "ollama", endpoint: { host: "10.0.0.7", port: 11434, slots: 2, keyless: true } },
	"forge-connect": { forge: "gitlab", url: "https://gitlab.example.com" }, "valkey-own": { user: "machine-ab12cd34" }, "issue-writers": { repos: ["github:acme/web", "gitlab:acme/team/api"] },
};
/** What rides an apply of it alone, beside the confirm. */
const SEALED = { v: 1, keyId: "a".repeat(16), epk: "A".repeat(43), nonce: "A".repeat(16), ct: "A".repeat(60) };
const WITH = { "global-write": { text: "x" }, "forge-connect": { sealed: SEALED }, "valkey-own": { sealed: SEALED } };
const confirm = { at, name: "worker-a" };
const request = (op, over = {}) => ({ version: 1, id, host: "worker-a", by: "alice", op, phase: "plan", input: INPUTS[op], ...over });

test("each operation has an input here, and one with anything more or other is refused", () => {
	assert.deepEqual(Object.keys(INPUTS).sort(), [...MACHINE_OPERATIONS].sort());
	for (const op of MACHINE_OPERATIONS) {
		assert.deepEqual(hostInputOf(op, INPUTS[op]), INPUTS[op], op);
		for (const extra of [{ path: "/etc" }, { command: "sh" }, { image: "evil/image:1" }]) assert.equal(hostInputOf(op, { ...INPUTS[op], ...extra }), null, `${op} ${JSON.stringify(extra)}`);
	}
	const bad = { rename: [{}, { to: "a:b" }, { to: "../x" }, { to: "run.json" }, { to: ["worker-b"] }], retire: [{ jobs: "cancel", deadlineMin: 5 }, { jobs: "none" }, { jobs: "none", deadlineMin: 0 }, { jobs: "none", deadlineMin: 241 }], "image-pull": [{}, { release: "latest" }, { release: "5.8.1@sha256" }, { release: "5.8.1/../x" }], "service-log": [{}, { service: "receiver" }], "venue-check": [{}, { venue: "--fix" }], "agent-try": [{}, { agent: "pi" }, { agent: "constructor" }, { agent: "antigravity", version: "9.9.9" }], "metrics-timer": [{ on: true }, { on: true, everyMin: 2 }, { on: false, everyMin: 5 }, { on: "yes" }], "bundle-try": [{}, { bundle: "../x" }, { bundle: "" }], "global-write": [{ file: "persona", was: null, becomes: null }, { file: "skill", name: "../x", was: null, becomes: textDigest("x") }, { file: "skill", was: null, becomes: textDigest("x") }, { file: "persona", name: "x", was: null, becomes: textDigest("x") }, { file: "/etc/passwd", was: null, becomes: textDigest("x") }],
		"mcp-servers": [{}, { set: {}, remove: [] }, { set: { "Bad name": {} }, remove: [] }, { set: { docs: "x" }, remove: [] }, { set: { docs: {} }, remove: ["docs"] }, { set: {}, remove: ["a", "a"] }, { set: { docs: { description: "x".repeat(25_000) } }, remove: [] }],
		"endpoint-set": [{}, { list: "model", id: "ollama" }, { list: "other", id: "a", endpoint: null }, { list: "model", id: "A b", endpoint: null }, ...[{ host: "a b" }, { port: 0 }, { port: 70000 }, { slots: 65 }, { slots: 0 }, { keyless: "yes" }, { path: "/etc" }].map((over) => ({ list: "model", id: "ollama", endpoint: { host: "10.0.0.7", port: 11434, slots: 2, keyless: true, ...over } }))],
		"issue-writers": [{}, { repos: [] }, { repos: "github:acme/web" }, { repos: ["acme/web"] }, { repos: ["github:../x"] }, { repos: ["github:acme/web", "github:acme/web"] }, { repos: Array.from({ length: 17 }, (_, i) => `github:acme/r${i}`) }],
		"valkey-own": [{}, { user: "default" }, { user: "machine-AB12CD34" }, { user: "machine-ab12cd34", sealed: "x" }, { user: "machine-ab12cd34", password: "x" }],
		"forge-connect": [{ forge: "gitlab" }, { forge: "bitbucket", url: "https://x.example" }, { forge: "gitlab", url: "https://user:pw@x.example" }, { forge: "gitlab", url: "https://x.example?a=1" }, { forge: "gitlab", url: "file:///etc/passwd" }, { forge: "gitlab", url: "https://x.example", botId: "5" }, { forge: "forgejo", url: "https://x.example", botId: "0" }] };
	for (const [op, inputs] of Object.entries(bad)) for (const input of inputs) assert.equal(hostInputOf(op, input), null, `${op} ${JSON.stringify(input)}`);
});

test("a person's confirm rides an apply alone, in its own closed shape", () => {
	for (const op of MACHINE_OPERATIONS) {
		assert.ok(hostRequestOf(request(op)).request, `${op} plans without one`);
		assert.equal(hostRequestOf(request(op, { input: { ...INPUTS[op], confirm } })).refused, "invalid-request", `${op}: a plan carries none`);
		const apply = hostRequestOf(request(op, { phase: "apply", expected: "b".repeat(64), input: { ...INPUTS[op], ...WITH[op], confirm } })).request;
		assert.deepEqual(apply.input.confirm, confirm);
		for (const bad of [true, {}, { at }, { ...confirm, by: "x" }, { at: "now", name: "worker-a" }]) assert.equal(hostRequestOf(request(op, { phase: "apply", expected: "b".repeat(64), input: { ...INPUTS[op], ...WITH[op], confirm: bad } })).refused, "invalid-request", JSON.stringify(bad));
	}
	assert.equal(keptApart(request("service-log", { phase: "apply" })), true, "the worker's own log is never kept in a job");
	assert.equal(keptApart(request("rename", { phase: "apply" })), false);
	for (const op of ["settings-read", "bundle-try", "global-files", "global-write"]) assert.equal(keptApart(request(op, { phase: "apply" })), true, op);
	for (const op of ["forge-connect", "valkey-own"]) assert.equal(keptApart(request(op, { phase: "apply", input: { ...INPUTS[op], sealed: SEALED } })), true, op);
});

test("a token and a file's text ride their apply alone, and the text is the one the person saw", () => {
	const apply = (op, input) => hostRequestOf(request(op, { phase: "apply", expected: "b".repeat(64), input: { ...input, confirm } }));
	for (const op of Object.keys(WITH)) {
		assert.equal(hostRequestOf(request(op, { input: { ...INPUTS[op], ...WITH[op] } })).refused, "invalid-request", `${op}: a plan would leave it in Valkey`);
		assert.equal(apply(op, INPUTS[op]).refused, "invalid-request", `${op}: an apply without it`);
		assert.ok(apply(op, { ...INPUTS[op], ...WITH[op] }).request, op);
	}
	assert.equal(apply("global-write", { ...INPUTS["global-write"], text: "y" }).refused, "invalid-request", "another text than was shown");
	const gone = { file: "persona", was: textDigest("x"), becomes: null };
	assert.ok(apply("global-write", gone).request, "a file taken away has no text");
	assert.equal(apply("global-write", { ...gone, text: "x" }).refused, "invalid-request");
});

/** The operations with one fake a machine operation, and what each was asked. */
function door(over = {}) {
	const asked = [];
	const one = (op) => ({ plan: async (input) => { asked.push([op, "plan", input]); return { state: "planned", reason: "ready", digest: "c".repeat(64) }; }, apply: async (input, expected, meta) => { asked.push([op, "apply", input, expected, meta]); return { state: "applied", reason: "ready" }; } });
	const operations = makeHostOperations({ host: "worker-a", machine: Object.fromEntries(MACHINE_OPERATIONS.map((op) => [op, one(op)])), now: () => at, ...over });
	return { operations, asked };
}

test("an apply without a fresh confirm for this very machine reaches nothing", async () => {
	const { operations, asked } = door();
	for (const op of MACHINE_OPERATIONS) {
		for (const [why, c] of [["none", undefined], ["another machine", { at, name: "worker-b" }], ["an old one", { at: at - MACHINE_LIMITS.confirmMs - 1, name: "worker-a" }], ["one from later", { at: at + 60_000, name: "worker-a" }]]) {
			assert.equal((await operations.apply(op, { ...INPUTS[op], ...(c ? { confirm: c } : {}) }, "c".repeat(64), {})).reason, "not-confirmed", `${op}: ${why}`);
		}
	}
	assert.deepEqual(asked, []);
	for (const op of MACHINE_OPERATIONS) assert.equal((await operations.apply(op, { ...INPUTS[op], confirm }, "c".repeat(64), { by: "alice" })).state, "applied");
	assert.deepEqual(asked.map(([op, , input]) => [op, input]), MACHINE_OPERATIONS.map((op) => [op, INPUTS[op]]), "the operation never sees the confirm");
});

test("a worker that has none of them says so, and while a machine leaves only a look goes on", async () => {
	const none = makeHostOperations({ host: "worker-a", now: () => at });
	for (const op of MACHINE_OPERATIONS) {
		assert.equal((await none.plan(op, INPUTS[op])).reason, "unsupported");
		assert.equal((await none.apply(op, { ...INPUTS[op], confirm }, "c".repeat(64))).reason, "unsupported");
	}
	const { operations } = door({ changing: () => true });
	for (const op of MACHINE_OPERATIONS) {
		const want = MACHINE_LOOKS.includes(op) ? "ready" : "machine-changing";
		assert.equal((await operations.plan(op, INPUTS[op])).reason, want, op);
		assert.equal((await operations.apply(op, { ...INPUTS[op], confirm }, "c".repeat(64))).reason, want, op);
	}
	for (const [op, input] of [["worker-restart", { mode: "now" }], ["backup", {}], ["upgrade", { release: "9.9.9" }], ["env-set", { key: "PI_MAX_TURNS", value: "5", restart: "later" }], ["disk-clean", {}]]) {
		assert.equal((await operations.plan(op, input)).reason, "machine-changing", op);
		assert.equal((await operations.apply(op, input, "c".repeat(64))).reason, "machine-changing", op);
	}
});

test("neither a rename nor a retirement starts beside an upgrade or a child that runs the worker's own files", async () => {
	const upgrade = () => ({ plan: async () => ({}), apply: async () => ({}), state: () => ({ running: { to: "9.9.9" } }) });
	const busy = door({ upgrade });
	for (const op of MACHINE_OPERATIONS) assert.equal((await busy.operations.plan(op, INPUTS[op])).reason, MACHINE_LOOKS.includes(op) ? "ready" : "upgrading", op);
	const canary = door({ canary: { running: () => true } });
	for (const op of MACHINE_OPERATIONS) assert.equal((await canary.operations.plan(op, INPUTS[op])).reason, ["rename", "retire"].includes(op) ? "running" : "ready", op);
});

test("each plan is read back through its own closed facts: a path, a text or an unknown word is no answer", () => {
	const bound = [{ what: "queued", count: 7, names: ["gh-1", "gh-2"] }];
	const plans = {
		rename: { to: "worker-b", bound: [], automations: 2, receiver: "restart", console: false, manager: "systemd" },
		retire: { jobs: "move", deadlineMin: 30, bound, proxies: ["docker"], timer: true, receiver: true, console: false, manager: "launchd", failed: 2 },
		"image-pull": { release: "5.8.1", venues: ["docker"], present: false, setting: { kind: "official", value: "ghcr.io/edgehero/pi-job:5.8.0" }, repoint: true, running: false, last: { at, release: "5.8.0", state: "refused", reason: "pull-failed" } },
		"proxy-reload": { proxies: ["docker"] },
		"proxy-rules": { proxies: ["docker"], own: 1, added: 2, removed: 0, fresh: ["acl refused http_status 403"], gone: [], yours: [], jobs: [{ id: "gh-1", ageSec: 9 }], jobsMore: 0 },
		"service-log": { service: "worker", source: "journal", shown: null },
		"venue-check": { venue: "local", running: false, boundSec: 300, last: null },
		"agent-try": { agent: "antigravity", version: "1.6.7", running: false, boundSec: 1500, last: null },
		"metrics-timer": { before: { on: false, everyMin: null }, after: { on: true, everyMin: 5 }, manager: "systemd" },
		"settings-read": { shown: { env: { PI_CONCURRENCY: "3" }, set: ["GITHUB_TOKEN"], pending: [], unread: [], overlay: { dailyCap: "20" } } },
		"bundle-try": { bundle: "web-prod", shown: { state: "ok", names: ["DATABASE_URL"], more: 0 } },
		"updates-look": { running: false },
		"global-files": { shown: { persona: { bytes: 1, digest: "a".repeat(64), text: "x", why: null }, models: null, skills: [{ name: "triage", bytes: 9, digest: "b".repeat(64), text: null, why: "secret" }], more: 0 } },
		"global-write": { file: "skill", name: "triage", before: { bytes: 4 }, after: "written" },
		"mcp-servers": { added: ["docs"], changed: [], removed: ["old"], before: { old: { type: "http", url: "https://mcp.example.com/old", description: "Old" } }, stays: ["mcp.example.com"] },
		"endpoint-set": { list: "private", id: "dev-board", before: null, after: { host: "10.0.0.20", port: 8443, slots: null, keyless: false } },
		"forge-connect": { forge: "gitlab", keepsHook: false, url: { before: null, after: "https://gitlab.example.com" }, token: false, hook: true, receiver: "restart", managed: true, account: "pi-bot" },
		"valkey-own": { user: "machine-ab12cd34" },
		"issue-writers": { rows: [{ repo: "github:acme/web", who: "anyone" }, { repo: "azure:acme/p/r", who: "members" }] },
	};
	const result = (op, plan) => ({ version: 1, id, op, phase: "plan", state: "planned", reason: "ready", digest: "d".repeat(64), plan });
	for (const op of MACHINE_OPERATIONS) {
		assert.equal(validHostResult(result(op, plans[op])), true, op);
		assert.equal(validHostResult(result(op, { ...plans[op], path: "/home/x" })), false, `${op}: an extra fact`);
		for (const key of Object.keys(plans[op])) assert.equal(validHostResult(result(op, { ...plans[op], [key]: "/etc/passwd: no such file\n" })), false, `${op}.${key}`);
	}
	for (const rows of [[{ what: "secrets", count: 1, names: [] }], [{ what: "queued", count: 0, names: [] }], [...bound, ...bound], [{ what: "queued", count: 1, names: ["a b\n"] }]]) assert.equal(validHostResult(result("rename", { ...plans.rename, bound: rows })), false, JSON.stringify(rows));
	assert.equal(validHostResult(result("service-log", { ...plans["service-log"], shown: { lines: Array(101).fill("x"), size: 1, cut: true, dropped: 0 } })), false, "a log is bounded");
});
