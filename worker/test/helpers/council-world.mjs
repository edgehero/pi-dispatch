// Issue #1240: a council's world for tests, all of it in this process: the store on an in-memory Valkey, the two request stores as
// plain maps, and a runtime wired to them with an injected clock.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COUNCIL_DECISIONS_MIN } from "../../src/council-count.mjs";
import { makeCouncilStore, utcDay } from "../../src/council-record.mjs";
import { makeCouncilRuntime } from "../../src/council-runtime.mjs";
import { parseCouncilSettings } from "../../src/council-settings.mjs";
import { agreed, approval, hex, NOW, outputOf, question } from "./council-fixtures.mjs";
import { fakeCouncilRedis } from "./council-redis.mjs";
import { tempDir } from "./temp-dir.mjs";

export { agreed, approval, convention, hex, NOW, oneClass, outputOf, question } from "./council-fixtures.mjs";
export const BASE = "b".repeat(40);

export const COUNCIL = Object.freeze({
	mode: "shadow", notes: "Keep API behaviour documented.", decisionModel: "openrouter/typesafe/jev-1.13",
	members: [{ role: "risk", model: "anthropic/claude-opus-5-5", looksFor: "what cannot be undone" }, { role: "cost", model: "openrouter/openai/gpt-5.2" }],
	mandate: { classes: ["convention"], gates: ["budget-raise"] },
});
export const settingsOf = (over = {}) => parseCouncilSettings({ ...COUNCIL, ...over }, "council", "/p.json");

/** The whole world. `projects[0].council` is the live settings, `runtime` any seam given instead; `requests` the two stores' records by id; `jobs` what was queued. */
export function councilWorld({ settings = settingsOf(), decisions = COUNCIL_DECISIONS_MIN, project = "api", at = NOW, runtime = {} } = {}) {
	const redis = fakeCouncilRedis();
	const clock = { at };
	const store = makeCouncilStore({ redis, now: () => clock.at });
	const requests = { approval: new Map(), question: new Map() };
	for (const record of [question()]) requests.question.set(record.id, record);
	for (const record of [approval()]) requests.approval.set(record.requestId, record);
	const projects = [{ id: project, members: ["github:acme/api", "github:acme/billing"], council: settings }];
	const jobs = new Map();
	const logs = [];
	const world = {
		redis, clock, store, requests, projects, jobs, logs, states: new Map(), policy: { ok: true, digest: "d" }, questionPolicy: { ok: true }, policyAsked: [], off: false, offAsked: [], standing: [], minted: [], gitCalls: [], readable: { approval: true, question: true }, enqueueFails: false, item: { title: "Rate limits", body: "Teams ask for limits.", state: "open", comments: [{ author: "lee", at: new Date(NOW - 60_000).toISOString(), body: "Per account please." }], older: 0 },
		files: { "AGENTS.md": "Use npm test.", "README.md": "# API" },
	};
	const read = (kind, field) => ({ read: async (id) => { if (!world.readable[kind]) return { error: "timeout" }; const record = requests[kind].get(id); return { ok: true, [field]: record === undefined ? null : structuredClone(record) }; } });
	world.runtime = makeCouncilRuntime({
		store, projects: () => projects, approvals: read("approval", "request"), questions: read("question", "record"), approvalPolicy: async () => world.policy, councilOff: (ask) => { world.offAsked.push(ask); return world.off; }, questionPolicy: (ask) => { world.policyAsked.push(ask); return world.questionPolicy; },
		standingAnswers: () => { if (world.standing instanceof Error) throw world.standing; return world.standing; },
		mint: async (source) => { world.minted.push(source); return "ghs_host_only_token"; },
		remoteUrlFor: (source) => `https://github.com/${source.repo}.git`,
		selfId: (kind) => world.selfIds?.[kind] ?? null,
		readItem: async (ask) => { world.asked = ask; if (world.item instanceof Error) throw world.item; return world.item; },
		resolveClassifier: async (ref) => (world.classifier === undefined ? { ...ref, type: "classifier", api: "typesafe-system-one", cost: { input: 0.04, output: 0 } } : world.classifier),
		enqueue: async (reference, jobId) => { if (world.enqueueFails) throw new Error("queue"); jobs.set(jobId, { id: jobId, data: { kind: "council", council: reference } }); await world.queued?.(); },
		jobState: async (jobId) => world.states.get(jobId) ?? (jobs.has(jobId) ? "waiting" : "missing"),
		git: async (_dir, args, { env } = {}) => {
			const call = args.slice(args.findIndex((a) => ["init", "remote", "fetch", "ls-tree", "show", "ls-remote"].includes(a)));
			world.gitCalls.push({ call, token: env?.GIT_ASKPASS_TOKEN });
			if (world.gitFails && ["fetch", "ls-remote"].includes(call[0])) throw new Error(`${call[0]} failed`);
			if (call[0] === "ls-remote") return world.head ?? `${BASE}\tHEAD\n`;
			if (call[0] === "ls-tree") { const text = world.files[call[4]]; return text === undefined ? "" : `${world.modes?.[call[4]] ?? "100644"} blob ${"c".repeat(40)} ${String(Buffer.byteLength(text)).padStart(7)}\t${call[4]}\n`; }
			if (call[0] === "show" && world.showFails) throw new Error("show failed");
			return call[0] === "show" ? world.files[call[1].split(":")[1]] : "";
		},
		askpass: () => { const dir = tempDir("pd-council-askpass-"); world.askpassDir = dir; return { dir, path: join(dir, "askpass.sh") }; },
		env: { PATH: "/usr/bin" }, now: () => clock.at, log: (event, fields) => logs.push([event, fields]), ...runtime,
	});
	world.seedDecisions = async (n, over = {}) => { for (let i = 0; i < n; i++) redis.zsets.set(`council:d:${project}`, new Map([...(redis.zsets.get(`council:d:${project}`) ?? []), [JSON.stringify({ at: at - 1000 - i, kind: "question", class: "convention", choice: "per-key", label: "Per API key", by: "person", who: hex("ops"), ask: `Earlier ask ${i}`, said: null, runId: `gh-${i}`, ...over }), at - 1000 - i]])); };
	/** Dollars the project's day has spent already, in micros. */
	world.spend = (micros) => { const key = `council:day:${project}:${utcDay(at)}`; redis.hashes.set(key, new Map([...(redis.hashes.get(key) ?? []), ["spent", String(micros)]])); };
	/** The issue as the asking run's own job held it, which is what the forge still shows unless a test moves `item`. */
	world.given = { title: "Rate limits", body: "Teams ask for limits." };
	/** Ask a council about a request, as a park does. */
	world.ask = (request = { kind: "question", id: hex("q"), generation: 1 }, over = {}) => world.runtime.afterPark({ job: { kind: "github", target: { type: "issue", number: 131, ...world.given } }, project, baseSha: BASE, request, ...over });
	/** One job as the worker runs it: pickup, prepare, hold, the container's result, collect and the refusal after it. */
	world.run = async (output = outputOf(agreed()), { during = null, reason = "stop", containerRan = true, usage = { costUsd: 0.05 }, result = null, beforeHold = null } = {}) => {
		const [jobId, job] = [...jobs].at(-1);
		const resolved = await world.runtime.resolve(job.data, jobId);
		if (!resolved.data) return { resolved };
		const jobDir = tempDir("pd-council-job-");
		mkdirSync(join(jobDir, "outbox"), { recursive: true });
		const prepared = await world.runtime.prepare(resolved.data, { jobDir });
		if (prepared.outcome) { await world.runtime.refused(resolved.data, prepared); return { resolved, prepared, held: { result: prepared } }; }
		if (beforeHold) await beforeHold();
		const held = await world.runtime.hold(resolved.data);
		if (held.result) { await world.runtime.refused(resolved.data, held.result); return { resolved, prepared, held }; }
		if (during) await during();
		if (output !== null) {
			const bytes = JSON.stringify(output);
			writeFileSync(join(prepared.outboxDir, "council.json"), bytes);
			prepared.councilDigest = hex(bytes);
		}
		prepared.councilReason = reason;
		const collected = await world.runtime.collect({ job: resolved.data, prepared, containerRan, usage });
		if (result) await world.runtime.refused(resolved.data, result);
		return { resolved, prepared, held, collected };
	};
	world.ready = (async () => { await world.seedDecisions(decisions); return world; })();
	return world.ready;
}
