import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { forkAskOf } from "../src/fork-job.mjs";
import { forkPolicyDigest, makeCheckForkPolicy } from "../src/fork-policy.mjs";

const entry = { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", resume: true, models: ["anthropic/claude-haiku-4-5"] } };
const job = { kind: "github", flow: "fix", trigger: { matched: { index: 0, type: "comment" } } };
test("a queued fork loses authority after any normalized trigger policy change", () => {
	const path = join(tempDir("pi-fork-policy-"), "triggers.json");
	const write = (e) => writeFileSync(path, JSON.stringify({ triggers: [e] }));
	write(entry);
	const first = forkPolicyDigest({ triggersPath: path, job });
	assert.equal(first.ok, true);
	const queued = { ...job, forkPolicy: first.digest };
	const check = makeCheckForkPolicy({ triggersPath: path });
	assert.deepEqual(check(queued), { ok: true });
	write({ ...entry, run: { ...entry.run, maxTurns: 1 } });
	assert.deepEqual(check(queued), { refused: "fork-trigger-changed" });
	write(entry);
	assert.deepEqual(check(queued), { ok: true });
	writeFileSync(path, "broken");
	assert.deepEqual(check(queued), { refused: "fork-trigger-unavailable" });
});
test("missing, replaced or foreign trigger identity refuses rather than retaining stale policy", () => {
	const fs = { readFileSync: () => JSON.stringify({ triggers: [entry] }) };
	for (const changed of [{ ...job, kind: "gitlab" }, { ...job, trigger: { matched: { index: 1, type: "comment" } } }, { ...job, trigger: { matched: { index: 0, type: "label" } } }, { ...job, trigger: undefined }]) {
		assert.ok(forkPolicyDigest({ triggersPath: "/triggers", job: changed, fs }).refused);
	}
});

test("two forks are one request when the run, the point, the message, the model and the thinking level are the same, and the key holds no word of it (issue #1360)", () => {
	const asked = { provider: "anthropic", model: "m", thinkingLevel: "high", fork: { id: "a".repeat(32), fromJob: "gh-1", fromEntry: "u1", position: "before", message: "SECRET words" } };
	const ask = forkAskOf(asked);
	assert.match(ask, /^[0-9a-f]{32}$/);
	assert.equal(forkAskOf({ ...asked, maxTurns: 4, fork: { ...asked.fork, id: "b".repeat(32) } }), ask, "its own id makes it no other request");
	const others = [{ provider: "other" }, { model: "n" }, { thinkingLevel: undefined }, ...[{ fromJob: "gh-2" }, { fromEntry: "u2" }, { position: "at" }, { message: "SECRET word" }, { message: undefined }].map((over) => ({ fork: { ...asked.fork, ...over } }))];
	assert.equal(new Set([ask, ...others.map((over) => forkAskOf({ ...asked, ...over }))]).size, others.length + 1);
	assert.equal(forkAskOf({ ...asked, fork: { ...asked.fork, message: "" } }), forkAskOf({ ...asked, fork: { ...asked.fork, message: undefined } }), "no message is no message");
});

test("issue #1683: a fork of a run that drew from a shared pool is not held to this worker's own list, one from a pool of its own is", () => {
	const at = (modelSelection) => {
		const fs = { readFileSync: () => JSON.stringify({ version: 27, triggers: [{ ...entry, run: { kind: "github", flow: "fix", modelSelection } }] }) };
		const queued = { ...job, provider: "openai", model: "a", models: ["openai/a"], forkPolicy: forkPolicyDigest({ triggersPath: "/t.json", job, fs }).digest };
		return makeCheckForkPolicy({ triggersPath: "/t.json", allowedModels: ["openai/other"], fs })(queued);
	};
	assert.deepEqual(at({ strategy: "random", pool: "strong" }), { ok: true });
	assert.deepEqual(at({ strategy: "random", candidates: ["openai/a"] }), { refused: "model-not-allowed" });
});

test("issue #1619: the worker hands both checks of a pool its own allowed list", () => {
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	for (const check of ["makeCheckForkPolicy", "makeCheckModelSelectionPolicy"]) assert.ok(start.includes(`${check}({ triggersPath: onceTriggersFile, allowedModels: config.allowedModels })`), check);
});
