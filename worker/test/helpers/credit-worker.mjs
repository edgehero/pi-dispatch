import { Redis } from "ioredis";
import { buildRecord } from "../../src/run-history.mjs";
import { M, credited, ranFor } from "./credited-host.mjs";

// Issue #1606: one worker process of a host with a credit, for the tests that need two of them or one that is killed. It takes one JSON
// argument, says "ready", starts its job at the first byte on its stdin, says "started" from inside its container with what its Valkey holds
// by then, and says how the job ended. `store` is what the Valkey of the worker before it held, `pins` the notes of runs that began on the credit
// and may have worked. No network, no provider, no real container.
const { at, options, job = {}, store = [], usd, holdMs, clock = 0, recovering = false, pins = [], tried = 0 } = JSON.parse(process.argv[2]);
const valkey = new Redis(process.env.VALKEY_TEST_URL);
const say = (what) => process.stdout.write(`${JSON.stringify(what)}\n`);
const w = await credited({ valkey, at, ...options });
for (const [key, value] of store) if (/^dispatch:job-logins:/.test(key)) w.redis.store.set(key, value);
w.clock.at += clock;
for (const runId of pins) await w.pin(runId, { [options.provider ?? "openai"]: w.id }, { payers: { [options.provider ?? "openai"]: "credit" }, ran: true });
const manifest = { v: 1, seq: 4, attempt: 1, host: "h", kind: "live", at: 1, venue: "local", piVersion: "1.2.0", provider: "openai", model: "gpt-6.1-sol", transcript: { bytes: 1, sha256: "0".repeat(64) }, workspace: { commit: "c".repeat(40), baseSha: "b".repeat(40), objectFormat: "sha1", partial: false } };
const ledger = { claimSlot: async () => "new", nextSeq: async () => 1, settleCrashed: async () => ({ settled: [] }), remove: async () => ({ ok: true }), reserveHold: async () => ({ allowed: true, hold: { keys: [] } }), releaseHold: async () => ({ moved: true, statuses: [] }), settleHold: async () => ({ moved: true, statuses: [] }) };
const durable = options.run?.recover !== true ? {} : {
	hostName: "h", runBudgetLedger: ledger, enqueueRecovery: async () => ({ enqueued: false }), readCheckpointPointer: async () => (recovering ? { v: 1, host: "h", hostQueue: null, seq: 4, attempt: 1, at: 1, jobDir: "job-abc" } : null), removeCheckpointPointer: async () => true,
	workspaceCheckpointer: { primeBase: async () => ({ ok: true }), readManifest: async () => (recovering ? { ok: true, manifest, transcriptPath: "/store/transcript.jsonl" } : { absent: true }), restore: async () => ({ written: 1, removed: 0 }), baseSourceUrl: () => "file:///store/repo.git", remove: async () => ({ removed: true }) },
	imagePreflight: async () => ({ ok: true, piVersion: "1.2.0", imageDigest: `sha256:${"d".repeat(64)}`, capabilities: ["exitAuth", "modelPolicy", "modelRoles", "modelFailover", "subscriptionAuth", "costCap", "recover"] }),
	prepareWorkspace: async () => ({ workspace: "/j/workspace", workspaceDir: "/j/workspace", jobDir: "/j", sha: "b".repeat(40) }), baseHasExtensions: async () => false, resetTrustPaths: async () => ({ deleted: 0, written: 0 }),
	stageRecovered: async () => ({ hostDir: "/j/session", key: null, resume: true, reason: "recovered", bytes: 1 }),
};
say({ ready: true });
await new Promise((go) => { process.stdin.once("data", go); });
const out = await w.start({
	data: { ...(options.run?.recover ? { recover: true } : {}), ...job }, deps: durable, attempts: tried + 1, attemptsMade: tried, id: recovering ? "gh-1.r1" : "gh-1",
	container: async (args) => {
		say({ started: args.planCredit ?? null, recovering: args.recovering === true, logins: (args.subscriptionAuth ?? []).map((one) => one.connectionId), store: [...w.redis.store].filter(([, value]) => typeof value === "string") });
		await new Promise((go) => { setTimeout(go, holdMs); });
		return ranFor(usd, options.run?.maxCostUsd)(args);
	},
});
const record = out.records.at(-1) ? buildRecord(out.records.at(-1)) : null;
say({ ended: out.end?.outcome ?? out.end?.name, reason: out.end?.reason ?? null, message: out.end?.message ?? null, why: out.deferred.why ?? null, credit: out.deferred.credit ?? null, started: out.handed.length, paid: (record?.planCredit?.settledMicros ?? 0) / M, logs: [...out.logs, ...w.logs].map(([event]) => event) });
process.stdin.destroy();
valkey.disconnect();
