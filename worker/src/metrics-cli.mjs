/**
 * `pi-dispatch metrics [--out <file>] [--valkey-url <url>]` (issue #1312, INT-METRICS-FILE): the deployment's metrics,
 * printed, or written to one file for a Prometheus textfile collector. READ-ONLY toward Valkey and the logs; nothing is
 * sent anywhere and no port is opened. metrics.mjs has the numbers and their rules; this file only reads.
 *
 * WHOLE OR NOT AT ALL. The text is made first and written by rename, 0644, so a scraper never sees half a file. A
 * registry, a queue list or a queue that did not answer is exit 1 and the old file stays, so a dashboard sees its age
 * grow. A run mirror, touch index or outcome store that did not answer costs only its own numbers, which are left out
 * with `pidispatch_evidence_complete` 0.
 *
 * It runs from a timer with no shell around it, so everything it needs of the deployment comes from the `.env` in the
 * working folder, by the rule every other command reads it by (`cliDeploymentEnv`).
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CAPACITY_ENV_KEYS, deploymentFacts } from "./capacity-cli.mjs";
import { readCapacityRecords } from "./capacity-records.mjs";
import { METRIC_QUEUE_STATES, METRIC_REPORT_DAYS, METRIC_RUN_WINDOWS, metricsOf, metricsText } from "./metrics.mjs";
import { DOLLAR_ENV_NAMES } from "./money.mjs";

const USAGE = "pi-dispatch metrics [--out <file>] [--valkey-url <url>]";
/** How long each group of reads may take: a timer runs this as often as once a minute. */
const READ_TIMEOUT_MS = 5_000;

export const METRICS_ENV_KEYS = Object.freeze([...CAPACITY_ENV_KEYS, "PI_OUTCOMES", "PI_SUBSCRIPTIONS_FILE", "PI_SETTINGS_FILE", "PI_GLOBAL_PI_DIR", ...Object.values(DOLLAR_ENV_NAMES)]);

/** Settle within `ms` or reject: these clients queue a command while offline, so a bare await can hang for ever. */
function within(promise, ms) {
	let timer;
	return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("no answer in time")), ms); })]).finally(() => clearTimeout(timer));
}

/** Run the command. Returns the exit code. Every collaborator is a seam with the production default. */
export async function runMetrics(args, { env = process.env, cwd = process.cwd(), write = (chunk) => process.stdout.write(chunk), errWrite = (chunk) => process.stderr.write(chunk), now = () => Date.now(), deploymentEnv = (e) => ({ env: e }), valkeyRefusal = async () => null, pickUrls, makeClient, makeQueueFn, timeoutMs = READ_TIMEOUT_MS, writeFile } = {}) {
	const fail = (message) => (errWrite(`error: ${message}\n`), 1);
	let values;
	try {
		({ values } = parseArgs({ args, allowPositionals: false, options: { out: { type: "string" }, "valkey-url": { type: "string" } } }));
	} catch (error) {
		return fail(`${error.message}\n  usage: ${USAGE}`);
	}
	if (values.out === "") return fail(`--out needs a file\n  usage: ${USAGE}`);

	const deployment = deploymentEnv(env, METRICS_ENV_KEYS);
	if (deployment.problem) return fail(deployment.problem);
	const facts = await deploymentFacts(deployment.env);
	if (facts.problem) return fail(facts.problem);
	const { killSwitchValkeyUrls, makeRedisClient, parseConnection, urlShown } = await import("./connection.mjs");
	const picked = (pickUrls ?? killSwitchValkeyUrls)({ env, cwd, flagUrl: values["valkey-url"] ?? null });
	if (picked.error) return fail(picked.error);
	if (picked.note) errWrite(`warning: ${picked.note}\n`);
	if (picked.urls.length > 1) return fail(`${picked.disagreement}: metrics are of one deployment. Say which: pi-dispatch metrics --valkey-url <url>`);
	const url = picked.urls[0];
	const refused = await valkeyRefusal(url, env);
	if (refused) return fail(`Valkey at ${urlShown(url)} refused: ${refused}`);

	const nowMs = now();
	const redis = (makeClient ?? makeRedisClient)(url, { disconnectTimeoutMs: 0 });
	redis.on?.("error", () => {});
	try {
		const found = await readDeployment({ redis, url, nowMs, timeoutMs, makeQueueFn, parseConnection });
		if (found.problem) return fail(`could not read Valkey at ${urlShown(url)}: ${found.problem}${values.out ? ". The old file is left as it was" : ""}`);
		const text = metricsText(metricsOf({ nowMs, ...found, credits: await readCredits({ redis, hosts: found.hosts, timeoutMs }), ...(await readHistory({ redis, url, nowMs, timeoutMs, facts, env: deployment.env, cwd })) }));
		if (values.out === undefined) {
			write(text);
			return 0;
		}
		const path = resolve(cwd, values.out);
		try {
			(writeFile ?? (await import("./egress-cli.mjs")).writeByRename)(path, text);
		} catch (error) {
			return fail(`could not write ${path} (${error?.code ?? "error"})${error?.code === "ENOENT" ? `: ${dirname(path)} is not there` : ""}. An old file is left as it was`);
		}
		return 0;
	} finally {
		redis.disconnect?.();
	}
}

/** The live machines and every queue's counts: whole, or `{ problem }`. A count nobody read is never a zero. */
async function readDeployment({ redis, url, nowMs, timeoutMs, makeQueueFn, parseConnection }) {
	const { readLiveHosts } = await import("./host-registry.mjs");
	const { closeWithin, discoverHostQueuesReporting, fleetQueueNames, makeQueue, unionQueueNames } = await import("./queue.mjs");
	const [fleet, existing] = await Promise.all([
		readLiveHosts(redis, { now: () => nowMs, timeoutMs, prune: false }).catch((error) => ({ unreachable: error?.message ?? "unreadable" })),
		discoverHostQueuesReporting(redis, { timeoutMs }),
	]);
	const short = fleet.unreachable ?? fleet.incomplete ?? existing.incomplete ?? null;
	if (short) return { problem: `the machines and queues were not read whole (${short})` };
	const names = unionQueueNames(fleetQueueNames(fleet.hosts), existing.names);
	const queues = [];
	try {
		for (const name of names) queues.push((makeQueueFn ?? makeQueue)({ ...parseConnection(url, { failFast: true }), disconnectTimeout: 0 }, { name, metaWrite: false }));
		for (const q of queues) q.on?.("error", () => {});
		const counts = await Promise.all(queues.map((q) => within(q.getJobCounts(...METRIC_QUEUE_STATES), timeoutMs)));
		return { hosts: fleet.hosts, queues: names.map((name, i) => ({ name, counts: counts[i] })) };
	} catch (error) {
		return { problem: `a queue did not answer (${error?.message ?? "error"})` };
	} finally {
		await Promise.all(queues.map((q) => closeWithin(q, 500)));
	}
}

/** The credit each login's plan includes, as its machine published it (issue #1606). Null where that did not answer; `whole` is every machine's own word. */
async function readCredits({ redis, hosts, timeoutMs }) {
	const { readSubscriptionStatus } = await import("./subscription-status.mjs");
	const { CREDIT_PROVIDERS, creditSaid } = await import("./plan-credit.mjs");
	try {
		const status = await readSubscriptionStatus(redis, hosts.map((h) => h.name), { timeoutMs });
		const able = status.connections.filter((row) => CREDIT_PROVIDERS.includes(row.provider));
		const rows = able.filter((row) => row.state !== "other-host").flatMap((row) => { const said = creditSaid(row.credit ?? null); return said === null ? [] : [{ login: row.id, host: row.ownerHost, amountMicros: said.amount, spentMicros: said.spent, setAsideMicros: said.reserved, leftMicros: said.left === null ? null : Math.max(0, said.left) }]; });
		return { rows, whole: !status.missing && able.every((row) => row.credit !== undefined) };
	} catch {
		return null;
	}
}

/** The run records, the counters and the reports. Never throws: what did not answer is evidence that is not whole. */
async function readHistory({ redis, url, nowMs, timeoutMs, facts, env, cwd }) {
	const { logsDir, retentionDays, localHost, runMirrorMaxRuns: indexMax } = facts;
	const { DOLLAR_SETTING_KEYS } = await import("./money.mjs");
	const { deploymentWindowsAt, dollarWindowCaps, valkeyEndpointTag } = await import("./dollar-budget.mjs");
	const { outcomesEnabled, settingsFilePath } = await import("./config.mjs");
	const { readZeroTouch } = await import("./zero-touch.mjs");
	const { readOutcomes } = await import("./outcomes.mjs");
	const at = deploymentWindowsAt(nowMs);
	const { caps, capsUnread } = await deploymentCaps({ env, settingsFile: settingsFilePath(env), DOLLAR_SETTING_KEYS, dollarWindowCaps });
	const { subscriptions, pricing, unread: plansUnread } = await declaredPlans(resolve(cwd, env.PI_SUBSCRIPTIONS_FILE || "subscriptions.json"));
	let enabled = true;
	try { enabled = outcomesEnabled(env); } catch { /* a value the worker refuses to start with; its outcomes say so */ }
	const common = { redis, logsDir, retentionDays, localHost, indexMax, now: () => nowMs, timeoutMs };
	const sinceMs = Math.min(nowMs - METRIC_RUN_WINDOWS["7d"], at.week.startMs, at.month.startMs);
	const counter = caps?.day === null || caps?.day === undefined ? null : await within(redis.get(at.day.key), timeoutMs).then((raw) => (raw === null ? 0 : Number(raw)), () => null);
	const report = async (read, days) => ({ days, report: await read({ ...common, windowDays: days }).catch(() => null) });
	const [read, touch, outcomes] = await Promise.all([
		readCapacityRecords({ redis, logsDir, retentionDays, localHost, indexMax, timeoutMs, nowMs, sinceMs }),
		Promise.all(METRIC_REPORT_DAYS.map((days) => report(readZeroTouch, days))),
		Promise.all(METRIC_REPORT_DAYS.map((days) => report((o) => readOutcomes({ ...o, enabled }), days))),
	]);
	return { read, touch, outcomes, localHost, valkeyTag: valkeyEndpointTag(url), caps, capsUnread: capsUnread || plansUnread, dayCounterRead: Number.isFinite(counter), subscriptions, pricing };
}

/** The deployment's dollar caps as a job start reads them: the console's settings over the environment. */
async function deploymentCaps({ env, settingsFile, DOLLAR_SETTING_KEYS, dollarWindowCaps }) {
	const { readOverlay, resolveSettings } = await import("./runtime-settings.mjs");
	const fromEnv = Object.fromEntries(DOLLAR_SETTING_KEYS.map((key) => [key, env[DOLLAR_ENV_NAMES[key]] || null]));
	try {
		const resolved = resolveSettings(fromEnv, existsSync(settingsFile) ? readOverlay(settingsFile) : { overlay: {} });
		if (resolved.invalid) return { caps: null, capsUnread: true };
		return { caps: dollarWindowCaps(Object.fromEntries(DOLLAR_SETTING_KEYS.map((key) => [key, resolved[key] ?? null]))), capsUnread: false };
	} catch {
		return { caps: null, capsUnread: true };
	}
}

/** The declared plans, and the rate tables only where there is a plan to price: loading them costs more than the rest. */
async function declaredPlans(path) {
	let text;
	try {
		text = readFileSync(path, "utf8");
	} catch (error) {
		return { subscriptions: [], unread: error?.code !== "ENOENT" };
	}
	try {
		const { parseSubscriptions } = await import("./subscriptions.mjs");
		const { subscriptions } = parseSubscriptions(text, path);
		return { subscriptions, unread: false, ...(subscriptions.length > 0 ? { pricing: await import("./pricing.mjs") } : {}) };
	} catch {
		return { subscriptions: [], unread: true };
	}
}
