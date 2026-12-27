/**
 * `pi-dispatch auth add | edit | default | next | credit | credit-stop | credit-count | extra | extra-stop | remove | link | unlink` (issues #1605, #1606, #1640, #1642): a person's changes to this machine's logins, by the plan and
 * the apply the console asks the worker for (host-logins.mjs). It says what would change and asks; without a terminal it changes
 * nothing unless `--yes` was given.
 */
import { createInterface } from "node:readline/promises";
import { loadConfig } from "./config.mjs";
import { makeRedisClient, VALKEY_COMMAND_TIMEOUT_MS, parseConnection } from "./connection.mjs";
import { EXIT_POLICY } from "./exit-code.mjs";
import { readLiveHosts } from "./host-registry.mjs";
import { HOST_LOGIN_OPERATIONS, loginInputOf } from "./login-contract.mjs";
import { lockFileOf, wireLoginOperations } from "./login-wiring.mjs";
import { loginPlanLines, loginReasonWords } from "./login-words.mjs";
import { discoverHostQueuesReporting, makeQueue } from "./queue.mjs";
import { configuredSubscriptions, creditCounterOf } from "./subscription-config.mjs";

export const LOGIN_VERBS = Object.freeze(HOST_LOGIN_OPERATIONS.map((op) => op.slice("auth-".length)));
export const LOGIN_USAGE = [
	"usage: pi-dispatch auth add CONNECTION PROVIDER [--name TEXT] [--plan TEXT] [--client pi|CONNECTION] [--accept-terms]",
	"       pi-dispatch auth edit CONNECTION [--name TEXT | --no-name] [--plan TEXT | --no-plan]",
	"       pi-dispatch auth default CONNECTION",
	"       pi-dispatch auth next PROVIDER CONNECTION CONNECTION... --accept-terms",
	"       pi-dispatch auth next PROVIDER --off",
	"       pi-dispatch auth credit CONNECTION --usd AMOUNT --renews monthly|yearly --next-billing YYYY-MM-DD --no-paid-credits [--used-by marked|every] [--spent AMOUNT] [--key-slot NAME]",
	"       pi-dispatch auth credit-stop CONNECTION",
	"       pi-dispatch auth credit-count CONNECTION --spent AMOUNT",
	"       pi-dispatch auth extra CONNECTION --usd AMOUNT --on-my-bill",
	"       pi-dispatch auth extra-stop CONNECTION",
	"       pi-dispatch auth remove CONNECTION",
	"       pi-dispatch auth link CONNECTION PROVIDER --on MACHINE [--accept-terms]",
	"       pi-dispatch auth unlink CONNECTION",
	"       each asks before it changes anything; --yes answers for you",
].join("\n");
const TAKES = { add: ["--name", "--plan", "--client", "--accept-terms"], edit: ["--name", "--plan", "--no-name", "--no-plan"], default: [], next: ["--accept-terms", "--off"], credit: ["--usd", "--renews", "--next-billing", "--no-paid-credits", "--used-by", "--spent", "--key-slot"], "credit-stop": [], "credit-count": ["--spent"], extra: ["--usd", "--on-my-bill"], "extra-stop": [], remove: [], link: ["--on", "--accept-terms"], unlink: [] };
const VALUED = ["--name", "--plan", "--client", "--usd", "--renews", "--next-billing", "--used-by", "--spent", "--key-slot", "--on"];
/** A credit's flags as its input's fields. */
const CREDIT = { "--usd": "usd", "--renews": "renews", "--next-billing": "nextBilling", "--used-by": "usedBy", "--spent": "spent", "--key-slot": "key" };

/** The operation a command line asks for, `{ op, input, yes }`, or null where it is not one. */
export function loginAskOf([verb, ...args]) {
	if (!LOGIN_VERBS.includes(verb)) return null;
	const words = [];
	const flags = new Map();
	for (let i = 0; i < args.length; i++) {
		if (!args[i].startsWith("--")) { words.push(args[i]); continue; }
		const flag = args[i];
		if (flags.has(flag) || !(flag === "--yes" || TAKES[verb].includes(flag))) return null;
		if (VALUED.includes(flag) && args[i + 1] === undefined) return null;
		flags.set(flag, VALUED.includes(flag) ? args[++i] : true);
	}
	const text = (field) => (flags.has(`--no-${field}`) ? (flags.has(`--${field}`) ? { [field]: false } : { [field]: null }) : flags.has(`--${field}`) ? { [field]: flags.get(`--${field}`) } : {});
	const terms = flags.has("--accept-terms") ? { terms: true } : {};
	if (verb !== "next" && words.length !== (["add", "link"].includes(verb) ? 2 : 1)) return null;
	if (verb === "next" && (words.length === 0 || flags.has("--off") !== (words.length === 1) || (flags.has("--off") && flags.has("--accept-terms")))) return null;
	const op = `auth-${verb}`;
	const credit = () => ({ ...Object.fromEntries(Object.entries(CREDIT).filter(([flag]) => flags.has(flag)).map(([flag, field]) => [field, flags.get(flag)])), ...(flags.has("--no-paid-credits") || flags.has("--on-my-bill") ? { confirmed: true } : {}) });
	const input = loginInputOf(op, /^(credit|extra)/.test(verb) ? { connection: words[0], ...credit() } : verb === "next" ? { provider: words[0], logins: words.slice(1), ...terms }
		: verb === "link" ? { connection: words[0], provider: words[1], owner: flags.get("--on"), ...terms }
		: { connection: words[0], ...(verb === "add" ? { provider: words[1], ...text("name"), ...text("plan"), ...(flags.has("--client") ? { client: flags.get("--client") } : {}), ...terms } : verb === "edit" ? { ...text("name"), ...text("plan") } : {}) });
	return input === null ? null : { op, input, yes: flags.has("--yes") };
}

/** What a run goes on with is in stores a worker holds: here a job that goes on and has no login written down is one nobody can tell. */
async function sourceOf(job) {
	const data = job.data ?? {};
	if (typeof data.recoveryOf === "string" && data.recoveryOf !== "") return { runId: data.recoveryOf };
	return ["approvalRequestId", "questionAnswer", "questionContinuation", "parkedReply", "resume"].some((key) => data[key] !== undefined) ? { newer: true } : null;
}

export async function runLoginEdit(args, { env = process.env, write = (value) => process.stdout.write(value), writeErr = (value) => process.stderr.write(value), configFn = loadConfig, redisFn = makeRedisClient, queueFn = makeQueue, input = process.stdin, output = process.stdout, createPrompt = createInterface, now = Date.now, wire = wireLoginOperations } = {}) {
	const ask = loginAskOf(args);
	if (ask === null) { writeErr(`${LOGIN_USAGE}\n`); return EXIT_POLICY; }
	let redis;
	const queues = [];
	try {
		const config = configFn(env);
		if (!config.authConnectionsFile) { writeErr("Set PI_AUTH_CONNECTIONS_FILE to this machine's connections file first (docs/subscription-auth.md).\n"); return EXIT_POLICY; }
		redis = redisFn(config.valkeyUrl, { commandTimeoutMs: VALKEY_COMMAND_TIMEOUT_MS, disconnectTimeoutMs: 0 });
		// What needs Valkey says so itself, by its closed word; without a listener ioredis prints a stack trace per attempt.
		redis?.on?.("error", () => {});
		const auth = configuredSubscriptions({ config, redis: null, now }).auth;
		const open = (name) => { const queue = queueFn(parseConnection(config.valkeyUrl, { failFast: true }), { ...(name ? { name } : {}), metaWrite: false }); queue.on?.("error", () => {}); queues.push(queue); return queue; };
		const operations = wire({
			config, redis, auth, counter: creditCounterOf({ config, redis, now }), sourceOf, now,
			queues: async () => {
				const found = await discoverHostQueuesReporting(redis);
				if (found.incomplete) throw new Error("the queues could not be listed");
				return [undefined, ...found.names].map(open);
			},
			fleet: () => readLiveHosts(redis, { now: () => new Date(now()), prune: false }),
			// The worker reads the file at each use and publishes what it keeps at its next beat.
			changed: async () => {},
		});
		const host = config.workerName;
		const connection = ask.input.connection ?? null;
		const said = (got) => {
			writeErr(`${loginReasonWords(got.reason, { host, connection, plan: got.plan }) ?? ({ "setup-busy": "Something else changes this deployment now. Try again when it is done.", "setup-lock-stale": `A setup step or a change that was cut short left its lock. Remove ${lockFileOf(config.authConnectionsFile)}, then ask again.`, "plan-stale": "The connections file changed meanwhile, so nothing was written. Look at it and ask again.", "invalid-value": "A name is 1 to 60 characters on one line, a plan 1 to 40, and a list holds 2 to 16 different logins.", "unsafe-deployment": "The folder of the connections file is not one this account alone can write, so nothing was changed." }[got.reason] ?? `Nothing was changed (${got.reason}).`)}\n`);
			return EXIT_POLICY;
		};
		const got = await operations.plan(ask.op, ask.input);
		if (got.state === "unchanged") { write("It is so already. Nothing was changed.\n"); return 0; }
		if (got.state !== "planned") return said(got);
		write(`${loginPlanLines(ask.op, got.plan, { host }).join(".\n")}.\n`);
		if (!ask.yes) {
			if (!input.isTTY) { writeErr("Nothing was changed. Ask again with --yes to do it.\n"); return EXIT_POLICY; }
			const prompt = createPrompt({ input, output });
			let answer;
			try { answer = await prompt.question("Do this? Type yes: "); } finally { prompt.close(); }
			if (answer.trim().toLowerCase() !== "yes") { write("Nothing was changed.\n"); return EXIT_POLICY; }
		}
		const done = await operations.apply(ask.op, ask.input, got.digest);
		if (done.state !== "applied") return said(done);
		if (ask.op === "auth-credit" && got.plan.keyState !== "ok") write(`Its key is not here yet: put it in ${got.plan.after.key} in this deployment's .env, which only this account may read. No restart is needed.\n`);
		write(ask.op === "auth-add" ? `Done. Sign it in: pi-dispatch auth login ${connection}\n` : "Done.\n");
		return 0;
	} catch (error) {
		const code = typeof error?.code === "string" && /^auth-[a-z-]+$/.test(error.code) ? error.code : null;
		writeErr(error?.piDispatchConfig === true ? `error: ${error.message}\n` : code !== null ? `The connections file was not read: ${code}. Repair it, then ask again.\n` : "Nothing was changed: the change could not be prepared. pi-dispatch doctor says what is wrong here.\n");
		return error?.transient === true ? 1 : EXIT_POLICY;
	} finally {
		await Promise.allSettled(queues.map((queue) => queue.close?.()));
		redis?.disconnect?.();
	}
}
