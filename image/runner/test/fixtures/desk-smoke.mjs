/**
 * Offline proof of the `desk` capability (issue #1193) against the image's own runner code: a starter's `/desk` command,
 * hosted by a pi session as a resident's runner hosts it, its turn made by pi-durable over SQLite on the runner's own
 * model runtime with the meter and guard installed, on a loopback stand-in for a provider. Three cycles:
 *
 *   1. a turn under the cap: metered and priced, its answer the page `/pages/page.json` holds;
 *   2. a cap of 0: refused before the stand-in sees a request, and the page is the feed's numbers alone;
 *   3. a model off the list: refused before the stand-in sees a request, the same page.
 *
 * No provider, no credential, no network: the stand-in listens on 127.0.0.1 inside the process, which `--network none`
 * leaves. Run directly, as the image's conformance script runs it, it prints `desk capability holds`; the repository's
 * tests import `deskCycle` and judge the same.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createDeskCommand } from "../../src/desk.mjs";
import { createJobModelRuntime } from "../../src/model-runtime.mjs";
import { createPolicyGuard, createUsageMeter, installProcessUsageMeter } from "../../src/usage-meter.mjs";

export const DESK_SMOKE_MODEL = "m1";
/** A priced model on the stand-in, its output cap sent as max_tokens, so the meter can bound a call on loopback. */
const STUB_MODEL = { id: DESK_SMOKE_MODEL, name: DESK_SMOKE_MODEL, reasoning: false, input: ["text"], cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 1000, compat: { maxTokensField: "max_tokens" } };
const PAGE = { tone: "ok", summary: "One fix finished well today.", blocks: [{ type: "numbers", items: [{ label: "Finished well", value: 1 }] }, { type: "text", text: "acme/web#12 is fixed." }] };

/** An OpenAI chat-completions stand-in that answers every request with the page, and counts the requests. */
export async function startDeskStub() {
	const seen = [];
	const server = createServer((req, res) => {
		let body = "";
		req.on("data", (d) => (body += d));
		req.on("end", () => {
			const json = JSON.parse(body || "{}");
			seen.push({ messages: (json.messages ?? []).length, model: json.model });
			const base = { id: `d${seen.length}`, object: "chat.completion.chunk", created: 1, model: DESK_SMOKE_MODEL };
			res.writeHead(200, { "content-type": "text/event-stream" });
			for (const c of [
				{ ...base, choices: [{ index: 0, delta: { role: "assistant", content: JSON.stringify(PAGE) } }] },
				{ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
				{ ...base, choices: [], usage: { prompt_tokens: 900, completion_tokens: 60, total_tokens: 960 } },
			]) res.write(`data: ${JSON.stringify(c)}\n\n`);
			res.end("data: [DONE]\n\n");
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return { seen, base: `http://127.0.0.1:${server.address().port}/api/v1`, close: () => new Promise((resolve) => server.close(resolve)) };
}

/**
 * One desk cycle end to end: `{ page, seen, meter, stops, logged, errors, root }`. `pi` is the pinned pi-coding-agent
 * module; `maxCostMicros` and `allowedModels` are the meter's and the guard's, as a segment's are.
 */
export async function deskCycle({ pi, maxCostMicros = 5_000_000, allowedModels = null, model = `deskstub/${DESK_SMOKE_MODEL}`, root = mkdtempSync(join(tmpdir(), "desk-smoke-")) } = {}) {
	const dirs = { skillRoot: join(root, "starter"), stateDir: join(root, "state", "desk"), feedDir: join(root, "feed"), pagesDir: join(root, "pages"), inboxDir: join(root, "inbox") };
	for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
	mkdirSync(join(dirs.skillRoot, "board"), { recursive: true });
	writeFileSync(join(dirs.skillRoot, "board", "SKILL.md"), "---\nname: board\ndescription: a board for the smoke\n---\n\n# Board\n\nShow what finished today.\n");
	const ts = new Date().toISOString();
	writeFileSync(join(dirs.feedDir, `${ts.slice(0, 10)}.jsonl`), [{ v: 1, ts, event: "started", jobId: "j1", target: { repo: "github:acme/web", type: "issue", number: 12 } }, { v: 1, ts, event: "ended", jobId: "j1", outcome: "completed", costMicros: 120000, settledMicros: 120000, target: { repo: "github:acme/web", type: "issue", number: 12 } }].map((l) => JSON.stringify(l)).join("\n") + "\n");
	const stub = await startDeskStub();
	writeFileSync(join(root, "models.json"), JSON.stringify({ providers: { deskstub: { baseUrl: stub.base, apiKey: "stub-key", api: "openai-completions", models: [STUB_MODEL] } } }));
	const runtime = await createJobModelRuntime({ ModelRuntime: pi.ModelRuntime, agentDir: root, modelsPath: join(root, "models.json") });
	const stops = [];
	const logged = [];
	const log = (event, fields) => logged.push({ event, fields });
	const meter = createUsageMeter({ maxTokens: null, maxCostMicros, allowedModels, rootSessionId: "outer", onStop: (r) => stops.push(r) });
	const installed = await installProcessUsageMeter({ ModelRuntime: pi.ModelRuntime, runtime, meter, guard: createPolicyGuard({ maxCostMicros, allowedModels, log, env: {} }), log });
	assert.equal(installed.ok, true, JSON.stringify(logged));
	const pagePath = join(dirs.pagesDir, "page.json");
	const command = createDeskCommand({ modelRuntime: runtime, meter: installed, model, questions: true, log, dirs, wait: async () => {}, stopped: () => existsSync(pagePath) });
	const settingsManager = pi.SettingsManager.inMemory({});
	const resourceLoader = new pi.DefaultResourceLoader({ cwd: root, agentDir: root, settingsManager, noContextFiles: true, noSkills: true, noExtensions: true, extensionFactories: command.factories });
	await resourceLoader.reload();
	const { session } = await pi.createAgentSession({ cwd: root, agentDir: root, modelRuntime: runtime, settingsManager, sessionManager: pi.SessionManager.inMemory(root), resourceLoader });
	const errors = [];
	session.extensionRunner.onError((e) => errors.push(`${e.event}: ${e.error?.message ?? e.error}`));
	try {
		await session.prompt("/desk board every=10");
	} finally {
		session.dispose();
		installed.uninstall();
		await stub.close();
	}
	return { page: existsSync(pagePath) ? JSON.parse(readFileSync(pagePath, "utf8")) : null, seen: stub.seen, meter, stops, logged, errors, root, durable: existsSync(join(dirs.stateDir, "durable.sqlite")) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const pi = await import("@earendil-works/pi-coding-agent");
	const runs = [];
	try {
		const ok = await deskCycle({ pi });
		runs.push(ok);
		assert.deepEqual(ok.errors, []);
		assert.equal(ok.seen.length, 1, "one turn");
		assert.equal(ok.page?.summary, PAGE.summary, "the page is the model's answer");
		assert.ok(ok.durable, "pi-durable kept the turn in /state/desk");
		const row = ok.meter.usageSnapshot()?.models.find((m) => m.model === DESK_SMOKE_MODEL);
		assert.equal(row?.calls, 1, "the turn metered");
		assert.ok(row.cost > 0, "and priced");
		const capped = await deskCycle({ pi, maxCostMicros: 0 });
		runs.push(capped);
		assert.equal(capped.seen.length, 0, "a cap of 0 refuses before a request");
		assert.equal(capped.page?.summary, "All quiet today.", "the feed's own summary");
		assert.ok(capped.page?.blocks?.[0]?.type === "numbers", "the page is the feed's numbers");
		const unlisted = await deskCycle({ pi, allowedModels: [{ provider: "openai", model: "gpt-5.5" }] });
		runs.push(unlisted);
		assert.equal(unlisted.seen.length, 0, "a model off the list is refused before a request");
		assert.ok(unlisted.page?.blocks?.[0]?.type === "numbers");
		process.stdout.write("desk capability holds\n");
	} finally {
		for (const r of runs) rmSync(r.root, { recursive: true, force: true });
	}
}
