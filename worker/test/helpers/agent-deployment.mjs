import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeProcessor } from "../../src/index.mjs";
import { makeLastValidTriggers, makeReadModelAgents, makeReadModelPools } from "../../src/model-pools-file.mjs";
import { makeFindAgent } from "../../src/triggers-file.mjs";
import { modelSelectionRedis } from "./model-selection-redis.mjs";
import { tempDir } from "./temp-dir.mjs";

const NOW = 1_800_000_000_000;

/** The real pickup over a real triggers file. */
export function deployment({ modelAgents, modelPools, run, deps = {}, processor: more = {} }) {
	const triggersPath = join(tempDir("pi-model-agents-"), "triggers.json"), write = (agents, own = {}, pools = modelPools) => writeFileSync(triggersPath, JSON.stringify({ version: 29, ...(agents ? { modelAgents: agents } : {}), ...(pools ? { modelPools: pools } : {}), triggers: [{ on: { type: "label", any: ["fix"] }, run: { kind: "github", flow: "fix", maxCostUsd: "2", ...run, ...own } }] }));
	write(modelAgents);
	const lastValid = makeLastValidTriggers({ triggersPath }), ran = [], records = [], logs = [], redis = modelSelectionRedis();
	lastValid.look();
	const processor = makeProcessor({
		...more,
		redis, cancelJob: () => {}, stopContainer: () => {}, now: () => NOW, readModelPools: makeReadModelPools({ triggersPath, lastValid }), readModelAgents: makeReadModelAgents({ triggersPath, lastValid }), findAgent: makeFindAgent({ triggersPath, lastValid }),
		getSettings: () => ({ provider: "google-ai-ultra", model: "gemini-4-neon", maxTurns: 5, dailyCap: 100, concurrency: 3, softHoldPct: null }),
		modelEndpoints: () => [], overlayModels: () => null, recordRun: (record) => records.push(record),
		deps: { log: (event, fields) => logs.push([event, fields]), mintToken: async () => "token", isDefaultBranchProtected: async () => true, prepareWorkspace: async () => ({ workspace: "/w", jobDir: "/j" }), runContainer: async ({ job }) => (ran.push(job), { code: 0, aborted: false }), cleanup: async () => {}, comment: async () => {}, checkModelSelectionPolicy: async () => ({ ok: true }), imagePreflight: async () => ({ ok: true, capabilities: ["exitAuth", "modelPolicy", "modelFailover", "costCap"] }), now: new Date(NOW), checkFailoverCandidate: async () => null, ...deps },
	});
	const go = (id, data = {}, more = {}) => processor({ queueName: "github", name: "github", id, timestamp: NOW, attemptsMade: 0, data: { kind: "github", repo: "acme/web", flow: "fix", maxCostUsd: "2", ...run, target: { type: "issue", number: 7 }, trigger: { matched: { index: 0, type: "label", label: "fix" }, deliveryId: id, sender: { login: "x", type: "User" } }, ...data }, updateData: async () => {}, moveToDelayed: async () => {}, ...more }, "lock", new AbortController().signal);
	return { go, write, redis, ran, records, logs, triggersPath };
}
