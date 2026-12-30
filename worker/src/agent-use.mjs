/**
 * How full Antigravity is, Google's own agent, on each machine that is signed in to it (issue #1778, `DES-AGENT-USE-SHOWN`), for showing it.
 *
 * IT IS ANOTHER LIMIT THAN pi'S. Google gives apps such as pi a month and its own agent five hours and a week, on one account. So the two never
 * stand in one row, and no number here says anything of a login of pi-dispatch: which account Antigravity is signed in to, it does not say, and
 * neither does a page.
 *
 * THE PROGRAM IS ASKED, NEVER GOOGLE. Google forbids to use Antigravity's sign-in outside of it, so nothing here opens a token, a keyring or an
 * address. `agy login --status` says by its exit code whether somebody is signed in, and only then `agy usage --json` is run: a program that is
 * signed out could open a browser to sign in, on a machine nobody sits at.
 *
 * NO JOB READS IT and no job runs it: it is run by the worker, on the machine itself, for a page that is open, at most once in five minutes. What a job
 * would do with a number is part of the switch that lets a job run with this agent, and none does.
 *
 * GOOGLE DOES NOT DOCUMENT THE FIELDS of the answer. `normalizeAntigravityUse` takes the shape that was seen, and any other is no number: a page
 * then says "not known", and never that there is room.
 */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { AGENT_OVERAGES, AGENT_USE_STATES } from "./plan-use-view.mjs";
import { PLAN_USE_FRESH_MS, PLAN_USE_KEEP_MS, PLAN_USE_LOOKED_KEY } from "./plan-use.mjs";
import { limitName } from "./subscription-quota.mjs";

export const AGENT_USE_KEY = "dispatch:agent-use";
export const AGENT_USE_BYTES = 64 * 1024;
const LIMITS = Object.freeze({ hosts: 64, windows: 16, answerBytes: 256 * 1024 }), RUN_MS = 20_000;
const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const WINDOWS = ["five-hour", "seven-day", "other"];
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const instant = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 253_402_300_799_999;
const orNull = (value) => (instant(value) ? value : null);

/** What of the worker's environment the program gets: where its sign-in is kept, and nothing that is a key. With a Gemini API key it would answer for another account, or bill. */
const PASSED = ["HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "PATH", "TMPDIR", "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "DBUS_SESSION_BUS_ADDRESS", "HTTPS_PROXY", "https_proxy", "NO_PROXY", "no_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR"];
const environmentOf = (env) => ({ ...Object.fromEntries(PASSED.filter((name) => env[name] !== undefined).map((name) => [name, env[name]])), AGY_CLI_DISABLE_AUTO_UPDATE: "1", NO_COLOR: "1" });

/**
 * Whether the program itself was told to use credits. Its own file alone, whose `false` is a person's word. Where it says nothing the program takes over
 * what the desktop app was set to, and that is not written there: unknown, and never off.
 */
export function overageOf(text) {
	try {
		const said = JSON.parse(text)?.useG1Credits;
		return said === true ? "on" : said === false ? "off" : "unknown";
	} catch { return "unknown"; }
}

/** `run(bin, args)`: `{ code, stdout }`, code null where it did not run or not end in time. Nothing it says of an error is kept: it may name the account. */
export const runAgent = (bin, args, { env = process.env, timeoutMs = RUN_MS } = {}) => new Promise((resolve) => {
	const child = execFile(bin, args, { cwd: "/", env: environmentOf(env), timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: LIMITS.answerBytes, windowsHide: true, encoding: "utf8" },
		(error, stdout) => resolve({ code: error === null ? 0 : typeof error.code === "number" && !error.killed ? error.code : null, stdout: error === null ? stdout : "" }));
	// It waits for an answer nobody gives where it asks something, so what it reads is empty from the start.
	child.stdin?.on("error", () => {});
	child.stdin?.end();
});

/**
 * Ask the program on this machine. `{ state, overage, windows }`, `windows` null for an answer in another shape than the one that was seen, and never thrown.
 */
export async function readAntigravityUse({ bin, now = Date.now, run = runAgent, env = process.env, readFile = readFileSync }) {
	// env-internal HOME: the folder of the account that runs the worker, where Antigravity keeps its own settings.
	let settings = "";
	try { settings = readFile(join(env.HOME || homedir(), ".gemini", "antigravity-cli", "settings.json"), "utf8"); } catch { /* It says nothing, so unknown. */ }
	const overage = overageOf(settings), signed = await run(bin, ["login", "--status"], { env });
	if (signed.code === 1) return { state: "signed-out", overage, windows: null };
	if (signed.code !== 0) return { state: "failed", overage, windows: null };
	const got = await run(bin, ["usage", "--json"], { env });
	if (got.code !== 0) return { state: "failed", overage, windows: null };
	let raw = null;
	try { raw = JSON.parse(got.stdout); } catch { return { state: "signed-in", overage, windows: null }; }
	return { state: "signed-in", overage, windows: normalizeAntigravityUse(raw) };
}

/**
 * The limits of an answer, `[{ window, scope, name, usedPercent, resetAt, state }]` as a plan's are (plan-use.mjs), or null where it is not the shape that was seen.
 * Google's page says a row holds a group of models, a limit, how much is left (a percentage or a count) and when it starts again, and names no field
 * (https://antigravity.google/docs/cli/commands/usage/). Until an answer of a signed-in account was recorded (`OQ-066`) no shape is known, so there is no number:
 * a guess that reads a full limit as an empty one is worse than none.
 */
export const normalizeAntigravityUse = () => null;

const stateOf = (usedPercent, said) => (usedPercent === null ? (said === "exhausted" ? "exhausted" : "unknown") : usedPercent >= 100 ? "exhausted" : "available");
const windowOf = (row) => (!object(row) || !WINDOWS.includes(row.window) || row.usedPercent !== null && !(Number.isFinite(row.usedPercent) && row.usedPercent >= 0 && row.usedPercent <= 100) ? null
	: { window: row.window, scope: "scoped", name: limitName(row.name), usedPercent: row.usedPercent, resetAt: orNull(row.resetAt), state: stateOf(row.usedPercent, row.state) });
/** One machine's stored word, rebuilt field by field, or null for one that is damaged, of another version or past its time. */
export function parseAgentUse(raw, { now = null } = {}) {
	try {
		if (typeof raw !== "string" || Buffer.byteLength(raw) > AGENT_USE_BYTES) return null;
		const value = JSON.parse(raw), said = value?.antigravity;
		if (value?.version !== 1 || !instant(value.at) || now !== null && now - value.at > PLAN_USE_KEEP_MS || !object(said) || !AGENT_USE_STATES.includes(said.state)) return null;
		const reading = object(said.reading) && instant(said.reading.observedAt) && Array.isArray(said.reading.windows)
			? { observedAt: said.reading.observedAt, windows: said.reading.windows.slice(0, LIMITS.windows).map(windowOf).filter((row) => row !== null), models: [] } : null;
		return { state: said.state, overage: AGENT_OVERAGES.includes(said.overage) ? said.overage : "unknown", reading, askedAt: orNull(said.askedAt), failedAt: orNull(said.failedAt) };
	} catch { return null; }
}
/** Every machine that has Antigravity, `{ host: { antigravity } }`, one that is off with them. */
export async function readAgentUse(redis, { now = Date.now } = {}) {
	const at = now(), fields = Object.entries((await redis.hgetall(AGENT_USE_KEY)) ?? {}).filter(([host]) => SAFE.test(host)).slice(0, LIMITS.hosts);
	return Object.fromEntries(fields.map(([host, raw]) => [host, parseAgentUse(raw, { now: at })]).filter(([, row]) => row !== null).map(([host, row]) => [host, { antigravity: row }]));
}

/**
 * This machine's word, kept up to date. `tick()` runs beside the published status and asks the program only while somebody looks. A machine without the
 * program takes its old word away, so a page does not show an agent that was removed.
 */
export function makeAgentUse({ redis, host, bin, read = readAntigravityUse, now = Date.now, log = () => {} }) {
	if (!SAFE.test(host)) throw new Error("invalid agent use host");
	let row = null, loaded = false, busy = null, written = 0;
	const recent = (then, at) => then !== null && then <= at && at - then <= PLAN_USE_FRESH_MS;
	const save = async () => {
		written = now();
		await redis.hset(AGENT_USE_KEY, host, JSON.stringify({ version: 1, at: written, antigravity: row }));
		await redis.pexpire(AGENT_USE_KEY, PLAN_USE_KEEP_MS);
	};
	async function round() {
		if (bin === null) { if (!loaded) await redis.hdel(AGENT_USE_KEY, host); loaded = true; return; }
		if (!loaded) { row = parseAgentUse(await redis.hget(AGENT_USE_KEY, host)); loaded = true; }
		const looked = await redis.get(PLAN_USE_LOOKED_KEY), at = now();
		if (looked === null || looked === undefined || recent(row?.askedAt ?? null, at)) {
			// Each hour while nothing changes, so the word of a machine that runs does not end.
			if (row !== null && at - written >= 3_600_000) await save();
			return;
		}
		// Before the program is asked, so a worker that stops half way does not ask twice.
		row = { state: "failed", overage: "unknown", reading: null, failedAt: null, ...row, askedAt: at };
		await save();
		const got = await read({ bin, now });
		// A signed-out one keeps no number: who signs in next may be somebody else, and the program does not say who.
		const reading = got.windows !== null ? { observedAt: now(), windows: got.windows, models: [] } : got.state === "signed-out" ? null : row.reading;
		row = { state: got.state, overage: got.overage, reading, askedAt: at, failedAt: got.state === "failed" || got.state === "signed-in" && got.windows === null ? at : null };
		await save();
	}
	return { tick: () => { busy ??= round().catch(() => log("agent_use_unavailable", {})).finally(() => { busy = null; }); return busy; } };
}
