import assert from "node:assert/strict";
import * as fs from "node:fs";
import { readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeEndpointSet } from "../src/machine-endpoints.mjs";
import { validHostResult } from "../src/setup-contract.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1362 (INT-HOST-REQUESTS `endpoint-set`): a model server or a private device declared from any console, on real files.

const OLLAMA = { host: "10.0.0.7", port: 11434, slots: 2, keyless: true };
const BOARD = { host: "10.0.0.20", port: 8443, slots: null, keyless: false };
function world(t, { model = null, priv = null, ...over } = {}) {
	const dir = tempDir("pd-endpoints-");
	const at = { model: join(dir, "model-endpoints.json"), private: join(dir, "private-endpoints.json") };
	writeFileSync(join(dir, "model-endpoints.conf"), "");
	if (model !== null) writeFileSync(at.model, typeof model === "string" ? model : JSON.stringify({ version: 1, endpoints: model }));
	if (priv !== null) writeFileSync(at.private, JSON.stringify({ version: 1, endpoints: priv }));
	const did = [];
	const op = makeEndpointSet({
		host: "a", dir, config: { valkeyUrl: "redis://127.0.0.1:6400" }, fs,
		lock: () => { did.push("lock"); return { release: () => did.push("release") }; },
		render: async () => { did.push("render"); return true; }, reload: async () => { did.push("reload"); return "done"; }, ...over,
	});
	const said = (phase, got) => { assert.equal(validHostResult({ version: 1, id: "a".repeat(32), op: "endpoint-set", phase, ...got }), true, JSON.stringify(got)); return got; };
	const set = async (list, id, endpoint) => {
		const plan = said("plan", await op.plan({ list, id, endpoint }));
		return plan.state === "planned" ? { ...said("apply", await op.apply({ list, id, endpoint }, plan.digest)), shown: plan.plan } : plan;
	};
	return { dir, at, op, set, did, rows: (list) => JSON.parse(readFileSync(at[list], "utf8")).endpoints };
}

test("an endpoint is added, changed and taken away in this machine's own file, its rules made and its proxy asked to read them", async (t) => {
	const w = world(t, { model: [{ id: "old", host: "10.0.0.9", port: 8080, slots: 1 }] });
	assert.deepEqual((await w.set("model", "ollama", OLLAMA)).shown, { list: "model", id: "ollama", before: null, after: OLLAMA });
	assert.deepEqual(w.did, ["lock", "render", "release", "reload"], "the reload takes the lock itself, so it comes after");
	assert.deepEqual(w.rows("model"), [{ id: "old", host: "10.0.0.9", port: 8080, slots: 1 }, { id: "ollama", host: "10.0.0.7", port: 11434, slots: 2, keyless: true }], "what was there stays as it was written");
	assert.deepEqual((await w.set("model", "old", { host: "10.0.0.9", port: 8080, slots: 3, keyless: false })).shown.before, { host: "10.0.0.9", port: 8080, slots: 1, keyless: false });
	assert.deepEqual(w.rows("model").map((e) => [e.id, e.slots]), [["old", 3], ["ollama", 2]], "a changed one keeps its place");
	assert.equal((await w.set("model", "old", null)).state, "applied");
	assert.deepEqual(w.rows("model").map((e) => e.id), ["ollama"]);
	assert.equal((await w.set("model", "old", null)).state, "unchanged");
	assert.equal((await w.set("model", "ollama", OLLAMA)).state, "unchanged");
	// A file that was never made is made, and a private device takes no bound where it is given none.
	assert.equal((await w.set("private", "dev-board", BOARD)).state, "applied");
	assert.deepEqual(w.rows("private"), [{ id: "dev-board", host: "10.0.0.20", port: 8443 }]);
});

test("what the worker would not load is never written, each with its reason", async (t) => {
	const w = world(t, { model: [{ id: "ollama", host: "10.0.0.7", port: 11434, slots: 2 }], priv: [{ id: "dev-board", host: "10.0.0.20", port: 8443 }] });
	const why = async (...a) => (await w.set(...a)).reason;
	assert.equal(await why("model", "x", { ...OLLAMA, port: 6400 }), "endpoint-invalid", "the job queue's own port");
	assert.equal(await why("model", "x", { ...OLLAMA, port: 3128 }), "endpoint-invalid", "the proxy's own port");
	assert.equal(await why("model", "x", { ...OLLAMA, slots: null }), "endpoint-invalid", "a model server has slots");
	assert.equal(await why("private", "x", { ...BOARD, port: 443 }), "endpoint-invalid");
	assert.equal(await why("model", "x", OLLAMA), "endpoint-taken", "one address under two names");
	assert.equal(await why("private", "ollama", BOARD), "endpoint-taken", "one name in both files");
	assert.equal(await why("model", "x", { host: "10.0.0.20", port: 8443, slots: 1, keyless: false }), "endpoint-taken", "a private device every job could reach");
	assert.deepEqual(w.did, [], "none of them got as far as the lock");
});

test("a file that does not load, or is a link, is never written over", async (t) => {
	const bad = world(t, { model: "{ not json" });
	assert.equal((await bad.set("model", "ollama", OLLAMA)).reason, "endpoints-unread");
	assert.equal((await bad.set("private", "dev-board", BOARD)).reason, "endpoints-unread", "the rule across both needs both");
	assert.equal(readFileSync(bad.at.model, "utf8"), "{ not json");
	const link = world(t);
	writeFileSync(join(link.dir, "elsewhere.json"), JSON.stringify({ version: 1, endpoints: [] }));
	symlinkSync(join(link.dir, "elsewhere.json"), link.at.model);
	assert.equal((await link.set("model", "ollama", OLLAMA)).reason, "endpoints-unread");
	const newer = world(t, { model: JSON.stringify({ version: 2, endpoints: [] }) });
	assert.equal((await newer.set("model", "ollama", OLLAMA)).reason, "endpoints-unread");
});

test("rules that cannot be made put the file back, and a proxy that does not take them is said", async (t) => {
	let answers = [false, true];
	const w = world(t, { model: [{ id: "old", host: "10.0.0.9", port: 8080, slots: 1 }], render: async () => answers.shift() });
	const was = readFileSync(w.at.model, "utf8");
	assert.equal((await w.set("model", "ollama", OLLAMA)).reason, "endpoint-not-rendered");
	assert.equal(readFileSync(w.at.model, "utf8"), was);
	answers = [false, true];
	const none = world(t, { render: async () => answers.shift() });
	assert.equal((await none.set("model", "ollama", OLLAMA)).state, "refused");
	assert.equal(fs.existsSync(none.at.model), false, "a file that was not there is not left behind");
	answers = [false, false];
	const half = await w.set("model", "ollama", OLLAMA);
	assert.deepEqual([half.state, half.reason], ["partial", "endpoint-not-rendered"], "neither the new rules nor the old ones could be made");
	const shut = world(t, { reload: async () => "failed" });
	const got = await shut.set("model", "ollama", OLLAMA);
	assert.deepEqual([got.state, got.reason, shut.rows("model").length], ["partial", "egress-reload-failed", 1]);
	assert.deepEqual((await world(t, { reload: async () => "none" }).set("model", "ollama", OLLAMA)).effects, ["write-endpoints"], "no proxy runs: it reads them when it starts");
});

test("a file that changed after the preview is left alone", async (t) => {
	const w = world(t, { model: [] });
	const plan = await w.op.plan({ list: "model", id: "ollama", endpoint: OLLAMA });
	writeFileSync(w.at.private, JSON.stringify({ version: 1, endpoints: [{ id: "dev-board", host: "10.0.0.20", port: 8443 }] }));
	assert.equal((await w.op.apply({ list: "model", id: "ollama", endpoint: OLLAMA }, plan.digest)).reason, "plan-stale");
	assert.deepEqual(w.rows("model"), []);
});

test("a folder whose proxy has no rules file is refused before anything is written, and says which command makes it", async (t) => {
	const w = world(t);
	unlinkSync(join(w.dir, "model-endpoints.conf"));
	assert.equal((await w.set("model", "ollama", OLLAMA)).reason, "endpoint-no-rules");
	assert.equal(fs.existsSync(w.at.model), false);
});
