/**
 * `pi-dispatch doctor --check-pools --cap-usd <amount>` (issue #1108, INT-MODEL-POOL-CHECK-JOB): the paid check from a
 * host, after doctor's own lines. For every trigger row with a random pool it plans the calls as the console's preview
 * does (`planPoolCheck`): a candidate whose provider has a free read and whose key is the worker's own is left out, since
 * doctor just read it (`models.key-read`); one whose one call the cap cannot bound is left out and said. It queues one
 * reference job per call where the row's own jobs go (its `run.worker`'s queue, else the shared one), waits for each
 * result in the run mirror (`runs:rec:<id>`, whichever host ran it), and prints each candidate's line in the words the
 * Models page uses (`poolCheckLine`). Exit 0 when every check answered, 1 when one cannot run or did not finish in time,
 * 2 when nothing could be asked. `--cap-usd` is required: no flag, no spend.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { automationName } from "./automation-name.mjs";
import { pauseWindowsFilePath, TRIGGER_LOADER_ENV_KEYS } from "./config.mjs";
import { everythingPauseRefusal, loadPauseWindows } from "./pause-windows.mjs";
import { cliDeploymentEnv } from "./service-env.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { parseUsdMicros } from "./money.mjs";
import { CANNOT_RUN_STATES, KEY_READ_PROVIDERS, paidResultOf, planPoolCheck, poolCandidatesOf, poolCheckLine, poolRowDigest, POOL_CHECK_CAP_MAX_MICROS, usd } from "./model-pool-checks.mjs";
import { validateModelPools } from "./model-pools.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

/** The deployment keys this command reads: the trigger loader's, the overlay, and the free-read providers' keys (by name). */
export const CHECK_POOLS_ENV_KEYS = Object.freeze([...TRIGGER_LOADER_ENV_KEYS, "PI_GLOBAL_PI_DIR", "PI_FORWARD_ENV", "PI_PAUSE_WINDOWS_FILE", "OPENROUTER_API_KEY"]);
/** How long the command waits for every result: a check waits for a free job slot like a run. */
export const CHECK_POOLS_WAIT_MS = 10 * 60_000;

/** `--cap-usd <amount>` or `--cap-usd=<amount>`, required, at most a dollar. */
export function capFlag(flags) {
	const at = flags.findIndex((f) => f === "--cap-usd" || f.startsWith("--cap-usd="));
	const raw = at === -1 ? undefined : flags[at].startsWith("--cap-usd=") ? flags[at].slice("--cap-usd=".length) : flags[at + 1];
	if (raw === undefined || raw === "") return { problem: "--check-pools makes paid calls: name the most each may hold with --cap-usd <amount>, such as 0.05. Nothing was queued." };
	let micros;
	try { micros = parseUsdMicros(raw, "--cap-usd"); } catch { return { problem: `--cap-usd takes a dollar amount above 0, such as 0.05 (got ${JSON.stringify(raw)}). Nothing was queued.` }; }
	if (micros > POOL_CHECK_CAP_MAX_MICROS) return { problem: `--cap-usd is at most ${usd(POOL_CHECK_CAP_MAX_MICROS)}: one check is one short call. Nothing was queued.` };
	return { micros };
}

/** A row as a person knows it (issue #1359): its name with its row, or its row. */
const calledOf = (row, index) => automationName(row, index, () => null) === null ? `Row ${index + 1}` : `${automationName(row, index)} (row ${index + 1})`;

/**
 * Every row's plan: `{ index, row, queue, plan }` for each row with a random pool, its own or a shared one (issue #1683), whose every
 * version counts (`poolCandidatesOf`), its review's among them.
 */
export function planPools(rows, { modelPools = {}, capMicros, env, builtinModel, overlay, boundModelOf, checkCallBoundMicros, declaredKeyName, candidatesOf }) {
	const forwardEnv = String(env.PI_FORWARD_ENV ?? "").split(",").map((n) => n.trim()).filter(Boolean);
	return rows.flatMap((row, index) => {
		const candidates = row?.run ? poolCandidatesOf(row.run, modelPools) : { work: [], review: [] };
		const asked = [...new Set([...candidates.work, ...candidates.review])];
		if (asked.length === 0) return [];
		const queue = typeof row.run.worker === "string" && WORKER_NAME_RE.test(row.run.worker) ? `pi-jobs@${row.run.worker}` : "pi-jobs";
		const plan = planPoolCheck(asked, {
			capMicros,
			settled: (ref) => {
				const { provider } = splitModelEntry(ref) ?? {};
				if (!KEY_READ_PROVIDERS.includes(provider)) return null;
				if (candidates.work.includes(ref) && declaredKeyName({ provider, secrets: row.run.secrets, secretFiles: row.run.secretFiles }, { forwardEnv, candidatesOf }) !== null) return null;
				// env-internal OPENROUTER_API_KEY: pi's provider key variable (docs/provider-keys.md), asked here only for whether it is set.
				return typeof env.OPENROUTER_API_KEY === "string" && env.OPENROUTER_API_KEY !== "" ? "doctor's free key read above speaks for it (models.key-read)" : null;
			},
			boundOf: (ref) => {
				const parsed = splitModelEntry(ref);
				const model = parsed ? boundModelOf({ provider: parsed.provider, id: parsed.model }, { builtinModel, overlay }) : null;
				return model ? checkCallBoundMicros(model) : null;
			},
		});
		return [{ index, row, queue, plan }];
	});
}

export async function runCheckPools(flags, env, { write = (s) => process.stdout.write(s), writeErr = (s) => process.stderr.write(s), cwd = process.cwd(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, waitMs = CHECK_POOLS_WAIT_MS, pollMs = 2_000, deps = {} } = {}) {
	const cap = capFlag(flags);
	if (cap.problem) { writeErr(`pi-dispatch doctor: ${cap.problem}\n`); return 2; }
	const deployment = (deps.deploymentEnv ?? cliDeploymentEnv)(env, CHECK_POOLS_ENV_KEYS, { cwd });
	if (deployment.problem) { writeErr(`pi-dispatch doctor: ${deployment.problem}. Nothing was queued.\n`); return 2; }
	// Issue #1604: a pause window over everything holds these checks too, so none is queued to wait unseen until it ends.
	let windows = null;
	try { windows = loadPauseWindows({ pauseWindowsFile: pauseWindowsFilePath(deployment.env) || null }); } catch { windows = null; }
	const paused = everythingPauseRefusal(windows, now());
	if (paused) { writeErr(`pi-dispatch doctor: ${paused}. Nothing was queued.\n`); return 2; }
	const { triggersPath } = await import("./doctor.mjs");
	const path = triggersPath(deployment.env, cwd);
	let rows;
	let modelPools = {};
	try { ({ triggers: rows, modelPools } = JSON.parse((deps.readFile ?? readFileSync)(path, "utf8")) ?? {}); } catch { rows = null; }
	try { modelPools = validateModelPools(modelPools); } catch { modelPools = {}; }
	if (!Array.isArray(rows)) { writeErr(`pi-dispatch doctor: the triggers file at ${path} could not be read. Nothing was queued.\n`); return 2; }
	const catalog = deps.catalog ?? (await import("./model-catalog.mjs"));
	const { readOverlayModels } = await import("./model-endpoints.mjs");
	const { declaredKeyName } = await import("./provider-key.mjs");
	const { providerKeyNames } = await import("./provider-key-names.mjs");
	let overlay = null;
	try { overlay = deployment.env.PI_GLOBAL_PI_DIR ? readOverlayModels(deployment.env.PI_GLOBAL_PI_DIR) : null; } catch { overlay = null; }
	const plans = planPools(rows, { modelPools, capMicros: cap.micros, env: deployment.env, builtinModel: catalog.builtinModel, overlay, boundModelOf: catalog.boundModelOf, checkCallBoundMicros: catalog.checkCallBoundMicros, declaredKeyName, candidatesOf: providerKeyNames });
	write("\nModel pool checks (paid, one short call each):\n");
	if (plans.length === 0) { write("  No trigger has a random model pool. Nothing was queued.\n"); return 0; }
	const jobs = [];
	for (const { index, row, plan } of plans) {
		const called = calledOf(row, index);
		if (plan.refusal) { write(`  ${called}: ${plan.refusal}. Nothing was queued for it.\n`); continue; }
		for (const line of plan.left) write(`  ${called}: ${line}\n`);
		for (const call of plan.calls) write(`  ${called}: ${call.ref}, at most ${usd(call.bound)}, held as ${usd(plan.capMicros)}\n`);
	}
	const wanted = plans.filter((p) => !p.plan.refusal && p.plan.calls.length > 0);
	if (wanted.length === 0) { write("  No call is needed or can be bounded. Nothing was queued.\n"); return 0; }
	const { cliValkeyUrl, makeRedisClient, parseConnection } = await import("./connection.mjs");
	const { makeQueue, enqueueModelPoolCheckJob } = await import("./queue.mjs");
	const { runRecordKey } = await import("./run-mirror.mjs");
	const { sanitizeJobId } = await import("./run-history.mjs");
	const url = cliValkeyUrl(env, { cwd });
	const nonce = (deps.randomHex ?? (() => randomBytes(16).toString("hex")))();
	try {
		for (const { index, row, queue: name, plan } of wanted) {
			const queue = (deps.makeQueue ?? makeQueue)(deps.connection ?? parseConnection(url, { failFast: true }), { name });
			try {
				for (const [n, call] of plan.calls.entries()) {
					// A check of the same model that waits or runs already is the one waited for: none is queued beside it.
					const asked = `model-pool-check-${nonce}-${jobs.length}`;
					const jobId = await enqueueModelPoolCheckJob(queue, { index, candidate: call.ref, rowDigest: poolRowDigest(row), capMicros: plan.capMicros }, { jobId: asked });
					jobs.push({ jobId, there: jobId !== asked, index, ref: call.ref, provider: splitModelEntry(call.ref).provider, n });
				}
			} finally { await queue.close().catch(() => {}); }
		}
	} catch (error) {
		writeErr(`pi-dispatch doctor: the checks could not all be queued (${error?.message ?? error}); ${jobs.length} were: ${jobs.map((j) => j.jobId).join(", ") || "none"}\n`);
		return 1;
	}
	const there = jobs.filter((j) => j.there).length;
	const queued = jobs.length - there;
	write(`  Queued ${queued} check${queued === 1 ? "" : "s"}${there === 0 ? "" : `; ${there} ${there === 1 ? "was" : "were"} in line or running already, with the cap ${there === 1 ? "it was" : "they were"} queued with`}; waiting up to ${Math.round(waitMs / 60_000)} minutes for a free job slot and the results.\n`);
	const redis = deps.redis ?? makeRedisClient(url, { failFast: true, disconnectTimeoutMs: 0 });
	const results = new Map();
	const until = now() + waitMs;
	try {
		while (results.size < jobs.length && now() < until) {
			for (const job of jobs) {
				if (results.has(job.jobId)) continue;
				let text = null;
				try { text = await redis.get(runRecordKey(sanitizeJobId(job.jobId))); } catch { text = null; }
				if (typeof text !== "string") continue;
				let record;
				try { record = JSON.parse(text); } catch { continue; }
				if (record?.outcome === "policy") { results.set(job.jobId, { refused: record.reason ?? "refused" }); continue; }
				const paid = paidResultOf(record);
				if (paid) results.set(job.jobId, { paid: { ...paid, stale: false } });
			}
			if (results.size < jobs.length) await sleep(pollMs);
		}
	} finally { if (!deps.redis) redis.disconnect?.(); }
	let bad = false;
	for (const job of jobs) {
		const got = results.get(job.jobId);
		if (!got) { bad = true; write(`  ✗ ${calledOf(rows[job.index], job.index)}: ${job.ref}: no result within the wait (${job.jobId}); is a worker running for its queue?\n`); continue; }
		if (got.refused) { bad = true; write(`  ✗ ${calledOf(rows[job.index], job.index)}: ${job.ref}: refused before any call (${got.refused})\n`); continue; }
		const line = poolCheckLine({ provider: job.provider, paid: got.paid });
		const cannot = CANNOT_RUN_STATES.includes(line.state);
		if (cannot) bad = true;
		write(`  ${cannot ? "✗" : "✓"} ${calledOf(rows[job.index], job.index)}: ${job.ref}: ${line.text}. ${line.how}\n`);
	}
	return bad ? 1 : 0;
}
