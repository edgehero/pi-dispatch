import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { SMOKE_CLAUDE_MODEL, SMOKE_CLAUDE_TOKEN, SMOKE_MODEL, SMOKE_SUBSCRIPTION_TOKEN, chatgptStandIn, fleetChatTurn, installSmokeSubscription, smokeClaudeAdapter } from "./fixtures/fleet-chat-smoke.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { trackPiRefreshes } from "./helpers/track-pi-refreshes.mjs";

/**
 * Issue #1191, the proof the fleet chat is built on: the REAL AI SDK harness with pi under it (`@ai-sdk/harness-pi`),
 * hosted by an outer pi session's `/fleet-chat` command as a resident's runner hosts it, on a loopback stand-in for a
 * provider, with the runner's meter and guard installed (fixtures/fleet-chat-smoke.mjs, which the image's conformance
 * script runs too). A turn's model calls are counted and priced; its one console tool goes out as a signed `call` and
 * comes back as a signed `result`; the parts stream as records and the turn ends `done`; pi's write, edit and shell
 * tools are never offered; a cap the next call would pass refuses it before the provider sees it.
 */
let pi;
let importError;
let harnessReady = true;
try {
	pi = await import("@earendil-works/pi-coding-agent");
	trackPiRefreshes(pi.ModelRuntime);
	await import("@ai-sdk/harness-pi");
} catch (error) {
	importError = error;
	harnessReady = false;
}
if (!harnessReady && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`the fleet chat proof is REQUIRED here but pi or the harness could not be imported.\n${importError}`);
const skip = harnessReady ? false : `pi or @ai-sdk/harness-pi not installed (node ${process.version}); CI runs these`;

test("a real harness turn under the runner's meter: a signed call answered by a signed result, the parts as records, done with the answer, no write or shell tool offered (#1191)", { skip, timeout: 60_000 }, async () => {
	const out = await fleetChatTurn({ pi, root: tempDir("fleet-chat-int-") });
	assert.deepEqual(out.errors, []);
	const { records, seen } = out;
	assert.equal(records[0].type, "ready");
	assert.deepEqual(records.map((x) => x.seq), records.map((_, i) => i + 1), "seq counts from 1 with no gap");
	const call = records.find((x) => x.type === "call");
	assert.deepEqual([call.payload.tool, call.payload.input, call.payload.turn], ["dispatch_runs", { state: "parked" }, "t0000001"]);
	const parts = records.filter((x) => x.type === "chunk").map((x) => x.payload.part.type);
	for (const want of ["start", "tool-input-available", "tool-output-available", "text-delta", "finish"]) assert.ok(parts.includes(want), `${want} streamed (${parts.join(",")})`);
	const done = records.at(-1);
	assert.equal(done.type, "done", JSON.stringify(done));
	assert.deepEqual([done.payload.turn, done.payload.conv, done.payload.saved], ["t0000001", "c0000001", true]);
	assert.ok(done.payload.message.parts.some((p) => p.type === "text" && p.text === "One run is parked: gh-4f21."), JSON.stringify(done.payload.message).slice(0, 400));
	// pi read the doc the setup carried, from /docs, outside the session's own folder.
	assert.match(seen[1].tool, /A resident is a long-running service/, seen[1].tool);
	// The third request carried the console tool's result, as the console gave it.
	assert.match(seen[2].tool, /gh-4f21/);
	assert.match(out.beat ?? "", /^fleet-chat \d{4}-/, "the command beat the resident's heartbeat");
	// What the model was offered: the console's tool and pi's reads, never a write, an edit or a shell.
	for (const req of seen) {
		assert.ok(req.tools.includes("dispatch_runs"));
		for (const never of ["write", "edit", "bash"]) assert.ok(!req.tools.includes(never), `${never} offered: ${req.tools.join(",")}`);
	}
	// Every call went through the runner's meter, priced.
	const row = out.meter.usageSnapshot()?.models.find((m) => m.model === SMOKE_MODEL);
	assert.equal(row?.calls, 3);
	assert.equal(row.input, 3200);
	assert.ok(out.meter.state.cost > 0);
	assert.ok(existsSync(join(out.stateDir, "c0000001.json")), "the conversation is kept for the next segment");
	assert.ok(out.logged.some((l) => l.event === "fleet_chat_ended"));
	assert.ok(JSON.parse(readFileSync(join(out.stateDir, "c0000001.json"), "utf8")));
});

test("a cap the next call would pass refuses it before the provider: the turn ends as words, nothing reached the stand-in (#1191)", { skip, timeout: 60_000 }, async () => {
	const out = await fleetChatTurn({ pi, root: tempDir("fleet-chat-cap-"), maxCostMicros: 200 });
	assert.equal(out.seen.length, 0, "nothing reached the provider");
	assert.deepEqual(out.stops, ["cost-cap"]);
	const last = out.records.at(-1);
	assert.ok(last.type === "fail" || (last.type === "done" && out.records.some((x) => x.type === "chunk" && x.payload.part.type === "error")), JSON.stringify(last));
});

test("in a resident that holds a ChatGPT subscription, a turn answers and the harness registers no provider of its own for openai, so the guard stays clear (#1245)", { skip, timeout: 60_000 }, async () => {
	// Found on a real worker: the harness turned the subscription's OPENAI_API_KEY into a custom `openai` provider, the
	// guard refused it, and every turn failed `auth-adapter-conflicting`, whatever model the chat itself used.
	const subscription = installSmokeSubscription(pi);
	let out;
	try {
		out = await fleetChatTurn({ pi, root: tempDir("fleet-chat-sub-"), subscription });
		assert.equal(subscription.guard.admitted("openai"), true, "the subscription is still admitted after the turn");
	} finally {
		subscription.uninstall();
	}
	assert.deepEqual(out.errors, []);
	const done = out.records.at(-1);
	assert.equal(done?.type, "done", JSON.stringify(done));
	assert.ok(done.payload.message.parts.some((p) => p.type === "text" && p.text === "One run is parked: gh-4f21."));
	assert.equal(out.meter.usageSnapshot()?.models.find((m) => m.model === SMOKE_MODEL)?.calls, 3, "every call metered");
});

test("in a resident on a ChatGPT subscription, a turn on the ChatGPT model goes to the Responses route with the subscription's token as its bearer, metered (#1245)", { skip, timeout: 60_000 }, async () => {
	const standIn = chatgptStandIn("One run is parked: gh-4f21.");
	const subscription = installSmokeSubscription(pi);
	const fetchBefore = globalThis.fetch;
	globalThis.fetch = standIn.fetch;
	let out;
	try {
		out = await fleetChatTurn({ pi, root: tempDir("fleet-chat-chatgpt-"), subscription, model: "openai/gpt-5.4-mini" });
		assert.equal(subscription.guard.admitted("openai"), true);
	} finally {
		globalThis.fetch = fetchBefore;
		subscription.uninstall();
	}
	assert.deepEqual(out.errors, []);
	const done = out.records.at(-1);
	assert.equal(done?.type, "done", JSON.stringify(done));
	assert.ok(done.payload.message.parts.some((p) => p.type === "text" && p.text === "One run is parked: gh-4f21."), JSON.stringify(done.payload.message.parts));
	assert.ok(standIn.seen.length >= 1, "the Responses route was asked");
	for (const req of standIn.seen) assert.deepEqual(req, { model: "gpt-5.4-mini", bearer: `Bearer ${SMOKE_SUBSCRIPTION_TOKEN}` });
	assert.equal(out.seen.length, 0, "nothing reached the stand-in");
	assert.equal(out.meter.usageSnapshot()?.models.find((m) => m.model === "gpt-5.4-mini")?.calls, standIn.seen.length, "every call metered");
});

test("in a resident on a Claude subscription, a turn on the Claude model runs through the approved adapter with the subscription's token, metered; a runtime made after the chat ends gets no copy (#1245)", { skip, timeout: 60_000 }, async () => {
	const adapter = await smokeClaudeAdapter("One run is parked: gh-4f21.");
	const subscription = installSmokeSubscription(pi, { adapter });
	let out;
	try {
		out = await fleetChatTurn({ pi, root: tempDir("fleet-chat-claude-"), subscription, model: `anthropic/${SMOKE_CLAUDE_MODEL}` });
		assert.equal(subscription.guard.admitted("anthropic"), true, "the subscription is still admitted after the turn");
		const later = await pi.ModelRuntime.create({ modelsPath: null, allowModelNetwork: false, credentials: { async read() {}, async list() { return []; }, async modify() {}, async delete() {} } });
		const model = later.getModels("anthropic").find((m) => m.id === SMOKE_CLAUDE_MODEL);
		assert.throws(() => later.streamSimple(model, { messages: [] }, {}), /auth-adapter-conflicting/, "the copies end with the chat's harness");
	} finally {
		subscription.uninstall();
	}
	assert.deepEqual(out.errors, []);
	const done = out.records.at(-1);
	assert.equal(done?.type, "done", JSON.stringify(done));
	assert.ok(done.payload.message.parts.some((p) => p.type === "text" && p.text === "One run is parked: gh-4f21."), JSON.stringify(done.payload.message.parts));
	assert.ok(adapter.calls.length >= 1, "the adapter answered");
	for (const call of adapter.calls) assert.deepEqual(call, { model: SMOKE_CLAUDE_MODEL, apiKey: SMOKE_CLAUDE_TOKEN });
	assert.equal(out.seen.length, 0, "nothing reached the stand-in");
	assert.equal(out.meter.usageSnapshot()?.models.find((m) => m.model === SMOKE_CLAUDE_MODEL)?.calls, adapter.calls.length, "every call metered");
});

test("the image declares fleetChat, and verify-image.sh proves it with the baked runner's own turn, offline (#1191)", () => {
	const docker = readFileSync(fileURLToPath(new URL("../../Dockerfile", import.meta.url)), "utf8");
	const script = readFileSync(fileURLToPath(new URL("../../verify-image.sh", import.meta.url)), "utf8");
	assert.match(docker, /LABEL dev\.pi-dispatch\.capabilities="[^"\n]*\bfleetChat\b/);
	assert.match(script, /\n\t\t\tfleetChat\)[\s\S]*?--network none[\s\S]*?fleet-chat-smoke\.mjs[\s\S]*?fleet chat capability holds/);
});
