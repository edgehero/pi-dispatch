import assert from "node:assert/strict";
import { test } from "node:test";
import { REATTACH_FAILURES } from "../src/endpoint-grants.mjs";
import { makeProcessor } from "../src/index.mjs";
import { EGRESS_PROXY_LOST_TEXT } from "../src/reason-catalog.mjs";
import { EGRESS_LOST_REASONS, buildRecord, recordedEgressProxy } from "../src/run-history.mjs";

/**
 * Issue #1147: what a running job's egress check did reaches its run record as `egressProxy`, `{ reattached, lost? }`, so
 * a run whose proxy went away and was not put back says so, and its network errors are not read as the agent's own.
 */

const NOW = Date.parse("2026-11-30T12:00:00Z");
const LOST_AT = NOW - 60_000;

function processorWith(answer) {
	const records = [];
	const processor = makeProcessor({ redis: { get: async () => null, set: async () => "OK", incr: async () => 1, decr: async () => 0, expire: async () => 1 }, cancelJob: () => {}, stopContainer: () => {}, now: () => NOW,
		getSettings: () => ({ provider: "openai", model: "plain", maxTurns: 5, dailyCap: 10, concurrency: 3, softHoldPct: null }), readModelRoles: () => ({}), recordRun: (row) => records.push(row),
		deps: { now: new Date(NOW), imagePreflight: async () => ({ ok: true, capabilities: ["exitAuth", "modelPolicy"] }), subscriptionAuthRequired: async () => false, mintToken: async () => "token", isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({ workspace: "/w", jobDir: "/j" }), cleanup: async () => {}, comment: async () => {}, log: () => {}, runContainer: async () => answer } });
	const run = () => processor({ id: "gh-egress-1", moveToDelayed: async () => {}, attemptsMade: 0, name: "github", data: { kind: "github", repo: "org/repo" } }, "lock", new AbortController().signal);
	return { run, records };
}

test("the check's facts ride from the run's answer to its record, rebuilt; a run the check never touched carries none", async () => {
	const lost = processorWith({ code: 1, aborted: false, egressProxy: { reattached: 2, lost: { at: LOST_AT, why: "connect" } } });
	await lost.run().catch(() => {});
	assert.equal(lost.records.length, 1);
	const row = lost.records[0];
	assert.deepEqual((row.result ?? row.error).egressProxy, { reattached: 2, lost: { at: LOST_AT, why: "connect" } });
	assert.deepEqual(buildRecord(row).egressProxy, { reattached: 2, lost: { at: new Date(LOST_AT).toISOString(), why: "connect" } });
	const back = processorWith({ code: 0, aborted: false, egressProxy: { reattached: 1 } });
	await back.run();
	assert.deepEqual(buildRecord(back.records[0]).egressProxy, { reattached: 1 });
	const quiet = processorWith({ code: 0, aborted: false });
	await quiet.run();
	assert.equal(Object.hasOwn(buildRecord(quiet.records[0]), "egressProxy"), false);
});

test("the record keeps a count and a closed word with an instant, and nothing else", () => {
	assert.deepEqual(recordedEgressProxy({ reattached: 0, lost: { at: LOST_AT, why: "grant-unreadable" } }), { reattached: 0, lost: { at: new Date(LOST_AT).toISOString(), why: "grant-unreadable" } });
	assert.deepEqual(recordedEgressProxy({ reattached: 3, extra: "x" }), { reattached: 3 });
	for (const bad of [null, "x", [], { reattached: -1 }, { reattached: 1.5 }, { reattached: 0 }, { reattached: 0, lost: { at: LOST_AT, why: "the proxy said no" } }, { reattached: 0, lost: { at: "soon", why: "connect" } }]) {
		assert.equal(recordedEgressProxy(bad), null, JSON.stringify(bad));
	}
	assert.deepEqual(recordedEgressProxy({ reattached: 1, lost: { at: LOST_AT, why: "nope" } }), { reattached: 1 }, "a word outside the list is dropped, the count kept");
	// A proxy no check could read is not a proxy that left: `proxy-unread` is never a `lost` word, and is kept as `unread`.
	assert.equal(recordedEgressProxy({ reattached: 0, lost: { at: LOST_AT, why: "proxy-unread" } }), null);
	assert.deepEqual(recordedEgressProxy({ reattached: 0, unread: { at: LOST_AT } }), { reattached: 0, unread: { at: new Date(LOST_AT).toISOString() } });
	assert.deepEqual(recordedEgressProxy({ reattached: 0, lost: { at: LOST_AT, why: "grant-unreadable", detach: "blocked" } }).lost, { at: new Date(LOST_AT).toISOString(), why: "grant-unreadable", detach: "blocked" });
	assert.deepEqual(recordedEgressProxy({ reattached: 0, lost: { at: LOST_AT, why: "grant-unreadable", detach: "maybe" } }).lost, { at: new Date(LOST_AT).toISOString(), why: "grant-unreadable" }, "an unknown detach word goes alone");
	// Read back from a file, the instant is the ISO text the record wrote.
	assert.deepEqual(recordedEgressProxy({ reattached: 0, lost: { at: "2026-11-30T11:59:00.000Z", why: "connect" } }), { reattached: 0, lost: { at: "2026-11-30T11:59:00.000Z", why: "connect" } });
});

test("every word a lost proxy is recorded with has the run page's sentence, and `proxy-unread` is none of them", () => {
	assert.deepEqual(Object.keys(EGRESS_PROXY_LOST_TEXT).sort(), [...EGRESS_LOST_REASONS].sort());
	assert.deepEqual([...EGRESS_LOST_REASONS, "proxy-unread"].sort(), [...REATTACH_FAILURES].sort());
	for (const text of Object.values(EGRESS_PROXY_LOST_TEXT)) assert.match(text, /^[a-z][^.]*[a-z)]$/);
});

test("docs/reasons.md lists every word a lost proxy is recorded with, and no other", async () => {
	const { readFileSync } = await import("node:fs");
	const doc = readFileSync(new URL("../../docs/reasons.md", import.meta.url), "utf8");
	const section = doc.split("\n## Egress proxy lost reasons\n")[1]?.split("\n## ")[0] ?? "";
	const words = [...section.matchAll(/^\| `([a-z-]+)` \|/gm)].map((m) => m[1]);
	assert.deepEqual(words.sort(), [...EGRESS_LOST_REASONS].sort());
});
