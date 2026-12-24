import assert from "node:assert/strict";
import { test } from "node:test";
import { makeHostOperations } from "../src/host-operations.mjs";
import { hostRequestOf, keptApart } from "../src/host-requests.mjs";
import { MACHINE_LIMITS, MACHINE_OPERATIONS, hostInputOf, validHostResult } from "../src/setup-contract.mjs";

// Issue #1361 (INT-HOST-REQUESTS): what a person asks of one machine, as a request, as an answer and at the door of the worker.

const at = 1_800_000_000_000;
const id = "a".repeat(32);
const INPUTS = {
	rename: { to: "worker-b" }, retire: { jobs: "move", deadlineMin: 30 }, "image-pull": { release: "5.8.1" }, "proxy-reload": {}, "proxy-rules": {},
	"service-log": { service: "worker" }, "venue-check": { venue: "local" }, "metrics-timer": { on: true, everyMin: 5 },
};
const confirm = { at, name: "worker-a" };
const request = (op, over = {}) => ({ version: 1, id, host: "worker-a", by: "alice", op, phase: "plan", input: INPUTS[op], ...over });

test("each operation has an input here, and one with anything more or other is refused", () => {
	assert.deepEqual(Object.keys(INPUTS).sort(), [...MACHINE_OPERATIONS].sort());
	for (const op of MACHINE_OPERATIONS) {
		assert.deepEqual(hostInputOf(op, INPUTS[op]), INPUTS[op], op);
		for (const extra of [{ path: "/etc" }, { command: "sh" }, { image: "evil/image:1" }]) assert.equal(hostInputOf(op, { ...INPUTS[op], ...extra }), null, `${op} ${JSON.stringify(extra)}`);
	}
	const bad = { rename: [{}, { to: "a:b" }, { to: "../x" }, { to: "run.json" }, { to: ["worker-b"] }], retire: [{ jobs: "cancel", deadlineMin: 5 }, { jobs: "none" }, { jobs: "none", deadlineMin: 0 }, { jobs: "none", deadlineMin: 241 }], "image-pull": [{}, { release: "latest" }, { release: "5.8.1@sha256" }, { release: "5.8.1/../x" }], "service-log": [{}, { service: "receiver" }], "venue-check": [{}, { venue: "--fix" }], "metrics-timer": [{ on: true }, { on: true, everyMin: 2 }, { on: false, everyMin: 5 }, { on: "yes" }] };
	for (const [op, inputs] of Object.entries(bad)) for (const input of inputs) assert.equal(hostInputOf(op, input), null, `${op} ${JSON.stringify(input)}`);
});

test("a person's confirm rides an apply alone, in its own closed shape", () => {
	for (const op of MACHINE_OPERATIONS) {
		assert.ok(hostRequestOf(request(op)).request, `${op} plans without one`);
		assert.equal(hostRequestOf(request(op, { input: { ...INPUTS[op], confirm } })).refused, "invalid-request", `${op}: a plan carries none`);
		const apply = hostRequestOf(request(op, { phase: "apply", expected: "b".repeat(64), input: { ...INPUTS[op], confirm } })).request;
		assert.deepEqual(apply.input.confirm, confirm);
		for (const bad of [true, {}, { at }, { ...confirm, by: "x" }, { at: "now", name: "worker-a" }]) assert.equal(hostRequestOf(request(op, { phase: "apply", expected: "b".repeat(64), input: { ...INPUTS[op], confirm: bad } })).refused, "invalid-request", JSON.stringify(bad));
	}
	assert.equal(keptApart(request("service-log", { phase: "apply" })), true, "the worker's own log is never kept in a job");
	assert.equal(keptApart(request("rename", { phase: "apply" })), false);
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
		const want = op === "service-log" ? "ready" : "machine-changing";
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
	for (const op of MACHINE_OPERATIONS) assert.equal((await busy.operations.plan(op, INPUTS[op])).reason, op === "service-log" ? "ready" : "upgrading", op);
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
		"metrics-timer": { before: { on: false, everyMin: null }, after: { on: true, everyMin: 5 }, manager: "systemd" },
	};
	const result = (op, plan) => ({ version: 1, id, op, phase: "plan", state: "planned", reason: "ready", digest: "d".repeat(64), plan });
	for (const op of MACHINE_OPERATIONS) {
		assert.equal(validHostResult(result(op, plans[op])), true, op);
		assert.equal(validHostResult(result(op, { ...plans[op], path: "/home/x" })), false, `${op}: an extra fact`);
		for (const key of Object.keys(plans[op])) assert.equal(validHostResult(result(op, { ...plans[op], [key]: "/etc/passwd: no such file" })), false, `${op}.${key}`);
	}
	for (const rows of [[{ what: "secrets", count: 1, names: [] }], [{ what: "queued", count: 0, names: [] }], [...bound, ...bound], [{ what: "queued", count: 1, names: ["a b\n"] }]]) assert.equal(validHostResult(result("rename", { ...plans.rename, bound: rows })), false, JSON.stringify(rows));
	assert.equal(validHostResult(result("service-log", { ...plans["service-log"], shown: { lines: Array(101).fill("x"), size: 1, cut: true, dropped: 0 } })), false, "a log is bounded");
});
