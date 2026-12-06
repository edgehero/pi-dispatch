// Issue #1234: who stopped a resident with a stored pause, in words that fit, and the pause row's `for`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FLEET_CHAT_PAUSE_BY, RESIDENT_PAUSE_KINDS, parsePausedRow, residentPauseKindWords, residentPauseWords, setResidentPaused } from "../src/resident-state.mjs";

const AT = "2026-12-06T13:08:00.000Z";

test("the words name the fleet chat and whom it acted for, a person by name, and the worker's pauses as before (#1234)", () => {
	assert.equal(FLEET_CHAT_PAUSE_BY, "fleet-chat");
	assert.equal(residentPauseWords({ by: "fleet-chat", for: "rob", at: AT, kind: "person" }), "the fleet chat's pause, for rob");
	assert.equal(residentPauseWords({ by: "fleet-chat", at: AT, kind: "person" }), "the fleet chat's pause", "a row an older console wrote holds no for");
	assert.equal(residentPauseWords({ by: "fleet-chat", for: "rob", at: AT, kind: "person" }, { names: false }), "the fleet chat's pause", "a viewer reads no name");
	assert.equal(residentPauseWords({ by: "alice", at: AT, kind: "person" }), "a person's pause, by alice");
	assert.equal(residentPauseWords({ by: "alice", at: AT, kind: "person" }, { names: false }), "a person's pause");
	assert.equal(residentPauseWords({ by: "mini3", at: AT, kind: "exit-2" }), "it exited 2, a refusal a restart would not change, by mini3");
	assert.equal(residentPauseWords({ by: "mini3", at: AT, kind: "crash-loop" }), "a crash loop: it failed more often than its restart window allows, by mini3");
	// Only a person's pause is ever the fleet chat's: a worker named fleet-chat that stopped a crash loop is that worker.
	assert.equal(residentPauseWords({ by: "fleet-chat", at: AT, kind: "crash-loop" }), "a crash loop: it failed more often than its restart window allows, by fleet-chat");
	assert.equal(residentPauseKindWords("later"), "a pause of a kind this console does not know");
	// On the tool path a sentence reaches a model: whom the fleet chat acted for is left out, `by` is said as before.
	assert.equal(residentPauseWords({ by: "fleet-chat", for: "rob", at: AT, kind: "person" }, { forName: false }), "the fleet chat's pause");
	assert.equal(residentPauseWords({ by: "alice", at: AT, kind: "person" }, { forName: false }), "a person's pause, by alice");
});

test("a pause row keeps its for, drops a for that is no name but never the pause, and an older reader still reads it as a pause (#1234)", () => {
	const text = JSON.stringify({ by: "fleet-chat", at: AT, kind: "person", for: "rob" });
	assert.deepEqual(parsePausedRow(text), { by: "fleet-chat", at: AT, kind: "person", for: "rob" });
	assert.deepEqual(parsePausedRow({ by: "fleet-chat", at: AT, kind: "person", for: "a\nb" }), { by: "fleet-chat", at: AT, kind: "person" });
	assert.deepEqual(parsePausedRow({ by: "fleet-chat", at: AT, kind: "person", for: "x".repeat(129) }), { by: "fleet-chat", at: AT, kind: "person" });
	// The kind stays person: the rule 5.5.x's parser holds (its body as it was), which reads an unknown kind as no pause.
	const older = (value) => {
		const raw = typeof value === "string" ? JSON.parse(value) : value;
		if (raw === null || typeof raw !== "object" || !["person", "exit-2", "crash-loop"].includes(raw.kind) || typeof raw.at !== "string" || typeof raw.by !== "string" || raw.by === "" || raw.by.length > 128) return null;
		return { by: raw.by, at: raw.at, kind: raw.kind };
	};
	assert.deepEqual(older(text), { by: "fleet-chat", at: AT, kind: "person" }, "an older worker still holds the resident");
	assert.deepEqual(RESIDENT_PAUSE_KINDS, ["person", "exit-2", "crash-loop"], "no new kind an older worker would read as no pause");
});

test("setResidentPaused stores for beside by, and refuses a for that is no name (#1234)", async () => {
	const writes = [];
	const redis = { hsetnx: async (key, field, value) => (writes.push([key, field, value]), 1), hset: async (key, field, value) => (writes.push([key, field, value]), 1) };
	const out = await setResidentPaused(redis, "labeler", { by: "fleet-chat", kind: "person", for: "rob", ifAbsent: true, now: () => Date.parse(AT) });
	assert.deepEqual(out, { ok: true, row: { by: "fleet-chat", at: AT, kind: "person", for: "rob" } });
	assert.equal(writes[0][2], JSON.stringify({ by: "fleet-chat", at: AT, kind: "person", for: "rob" }));
	await assert.rejects(() => setResidentPaused(redis, "labeler", { by: "fleet-chat", kind: "person", for: "a\u0007b" }), /a pause's for is a name/);
	const plain = await setResidentPaused(redis, "labeler", { by: "alice", kind: "person", now: () => Date.parse(AT) });
	assert.deepEqual(plain.row, { by: "alice", at: AT, kind: "person" }, "no for unless one is given");
});
