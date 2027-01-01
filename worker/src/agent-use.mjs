/**
 * How full Antigravity is, Google's own agent, on each machine that is signed in to it (issue #1778, `DES-AGENT-USE-SHOWN`), for showing it.
 *
 * IT IS ANOTHER LIMIT THAN pi'S. On Google AI Ultra, apps such as pi have a month and Google's own agent has five hours and a week, on one account. So the two never
 * stand in one row, and no number here says anything of a login of pi-dispatch: which account Antigravity is signed in to, it does not say, and
 * neither does a page.
 *
 * THE PROGRAM IS ASKED, NEVER GOOGLE. Google forbids to use Antigravity's sign-in outside of it, so nothing here opens a token, a keyring or an
 * address. `agy login --status` says by its exit code whether somebody is signed in, and only then `agy usage --json` is run: a program that is
 * signed out could open a browser to sign in, on a machine nobody sits at.
 *
 * IT IS OFF UNTIL A PERSON NAMES THE PROGRAM (`PI_ANTIGRAVITY_BIN`). Until then the worker looks whether it is there and starts nothing (`findAntigravity`, issue #1841), so a page can
 * give the line that turns it on. That page is a person's: the path often holds the name of an account, and only an operator gets it (`text`, subscription-status.mjs).
 *
 * NO JOB READS IT and no job runs it: it is run by the worker, on the machine itself, for a page that is open, at most once in five minutes. A job of this agent
 * has a sign-in of its own, and that one is asked right before its start (`agent-runtime.mjs`).
 *
 * THE SIGN-IN OF THE JOBS ANSWERS TOO (issue #1896, `makeAgentJobsUse`), on a machine where a person made one in the console, and needs no program there and no setting. Its word is a field of its own (`<machine>:jobs`): the two may be two
 * accounts, so neither number is said of the other. An older release does not read that field.
 *
 * GOOGLE DOES NOT DOCUMENT THE FIELDS of the answer. `normalizeAntigravityUse` takes the shape that was seen, and any other is no number: a page
 * then says "not known", and never that there is room.
 */
import { spawn } from "node:child_process";
import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { AGENT_FAILED, AGENT_JOBS_USE_STATES, AGENT_OVERAGES, AGENT_USE_STATES } from "./plan-use-view.mjs";
import { PLAN_USE_FRESH_MS, PLAN_USE_KEEP_MS, PLAN_USE_LOOKED_KEY } from "./plan-use.mjs";
import { limitName, quotaReset } from "./subscription-quota.mjs";

export const AGENT_USE_KEY = "dispatch:agent-use";
export const AGENT_USE_BYTES = 64 * 1024;
const LIMITS = Object.freeze({ hosts: 64, windows: 16, answerBytes: 256 * 1024 }), RUN_MS = 20_000;
const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const WINDOWS = ["five-hour", "seven-day", "other"];
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const instant = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 253_402_300_799_999;
const orNull = (value) => (instant(value) ? value : null);

/** A path as a page may show it: whole, short, and nothing in it that a line of text can't hold. */
const pathOf = (value) => (typeof value === "string" && value.length <= 1024 && isAbsolute(value) && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value) ? value : null);
/** Whether a program that this account may run is at `path`. It is looked at, and never started. */
export function programAt(path, { stat = statSync, access = accessSync } = {}) {
	try {
		if (!stat(path).isFile()) return false;
		access(path, constants.X_OK);
		return true;
	} catch { return false; }
}
/** Where Antigravity's program is for the account of this worker, or null: where its own installer puts it, then on the search path. Nothing is started, and a folder of the path that is not a whole one is passed over. */
export function findAntigravity({ env = process.env, there = programAt } = {}) {
	// env-internal HOME, PATH: the account that runs the worker, and where it looks for programs.
	const folders = [join(env.HOME || homedir(), ".local", "bin"), ...String(env.PATH ?? "").split(":").filter((folder) => isAbsolute(folder)).slice(0, 64)];
	return folders.map((folder) => pathOf(join(folder, "agy"))).find((path) => path !== null && there(path)) ?? null;
}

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

/**
 * `run(bin, args)`: `{ code, stdout }`, code null where it did not run, not end in time or was stopped by `signal`. Never thrown: a path that is no program throws in Node at once.
 * Nothing it says of an error is kept: it may name the account.
 *
 * It leads a process group of its own, which is ended whole however it ended, as a health probe's is (health-probe.mjs): this program starts a server of its own beside it, and
 * one left behind every five minutes would fill the machine. `exit` is what counts and not `close`, since what it left behind can hold its output open.
 */
export const runAgent = (bin, args, { env = process.env, timeoutMs = RUN_MS, signal = null, spawnFn = spawn, hear = null } = {}) => new Promise((resolve) => {
	const none = { code: null, stdout: "" };
	if (signal?.aborted) return resolve(none);
	let child, bytes = 0, done = false, tail = null, said = "";
	const chunks = [];
	try { child = spawnFn(bin, args, { cwd: "/", env: environmentOf(env), stdio: ["ignore", "pipe", hear === null ? "ignore" : "pipe"], shell: false, detached: true, windowsHide: true }); } catch { return resolve(none); }
	const endGroup = () => { try { if (Number.isSafeInteger(child.pid)) process.kill(-child.pid, "SIGKILL"); } catch { /* It is gone, which is what this wants. */ } };
	// With no file left to open there is no pipe, and the error comes after this.
	if (!child.stdout) { child.on("error", () => {}); endGroup(); return resolve(none); }
	const finish = (answer) => {
		if (done) return;
		done = true;
		clearTimeout(timer);
		clearTimeout(tail);
		signal?.removeEventListener("abort", stop);
		endGroup();
		child.stdout.destroy();
		child.stderr?.destroy();
		resolve(answer);
	};
	const stop = () => finish(none), timer = setTimeout(stop, timeoutMs);
	signal?.addEventListener("abort", stop, { once: true });
	child.on("error", stop);
	child.stdout.on("error", stop);
	child.stderr?.on("error", () => {});
	child.stderr?.on("data", (chunk) => { if (said.length < 4096) said += chunk.toString("utf8").slice(0, 4096); });
	child.stdout.on("data", (chunk) => { bytes += chunk.length; if (bytes > LIMITS.answerBytes) stop(); else chunks.push(chunk); });
	child.on("exit", (code) => {
		if (done) return;
		// Its words come beside its end, so they get a moment. Only whether they hold `hear` is kept: they may name an account.
		if (code !== 0 && hear !== null) return void setTimeout(() => finish({ code, stdout: "", heard: hear.test(said) }), 50);
		if (code !== 0) return finish({ code, stdout: "" });
		endGroup();
		const answer = () => finish({ code: 0, stdout: Buffer.concat(chunks).toString("utf8") });
		if (child.stdout.readableEnded) return answer();
		child.stdout.once("end", answer);
		// Something it started outside its group may hold the pipe: what is there by then is the answer.
		tail = setTimeout(answer, 1000);
	});
});

/** How it says that nobody is signed in. */
const SIGNED_OUT = /not signed in/i;
/**
 * Ask the program on this machine. `{ state, overage, windows }`, `windows` null for an answer in another shape than the one that was seen, and never thrown.
 */
export async function readAntigravityUse({ bin, now = Date.now, run = runAgent, env = process.env, readFile = readFileSync, signal = null }) {
	// env-internal HOME: the folder of the account that runs the worker, where Antigravity keeps its own settings.
	let settings = "";
	try { settings = readFile(join(env.HOME || homedir(), ".gemini", "antigravity-cli", "settings.json"), "utf8"); } catch { /* It says nothing, so unknown. */ }
	const overage = overageOf(settings), signed = await run(bin, ["login", "--status"], { env, signal, hear: SIGNED_OUT });
	// It ends with 1 as well where Google did not answer whether its sign-in still counts, and says that in other words (seen with 1.6.7, issue #1843).
	if (signed.code === 1 && signed.heard !== false) return { state: "signed-out", overage, windows: null };
	if (signed.code !== 0) return { state: "failed", overage, windows: null };
	const got = await run(bin, ["usage", "--json"], { env, signal });
	if (got.code !== 0) return { state: "failed", overage, windows: null };
	let raw = null;
	try { raw = JSON.parse(got.stdout); } catch { return { state: "signed-in", overage, windows: null }; }
	return { state: "signed-in", overage, windows: normalizeAntigravityUse(raw, { observedAt: now() }) };
}

/** The program's own words for the limits it has. One it adds later is shown by its group's name alone, since nobody here knows how long it is. */
const ANTIGRAVITY_WINDOWS = Object.freeze({ "5h": "five-hour", weekly: "seven-day" });
/** How much of a limit is used, or null where the answer has no share: a full one may leave its zero out, so no share is never room. Any part that is left is under 100. */
function usedOf(left) {
	if (typeof left !== "number" || !(left >= 0 && left <= 1)) return null;
	return left === 0 ? 100 : Math.min(99.99, Number(((1 - left) * 100).toFixed(2)));
}
/**
 * The limits of an answer, `[{ window, scope, name, usedPercent, resetAt, state }]` as a plan's are (plan-use.mjs), or null where it is not the shape that was seen.
 *
 * Google names no field on its page (https://antigravity.google/docs/cli/commands/usage/), so this is what 1.6.6 answered on a Google AI Ultra account (2026-12-30, `OQ-066`):
 * `command.data.groups`, each with a `name` and its `buckets` of `{ window: "weekly" | "5h", remaining_fraction, reset_time }`. Every limit is of a group of models and none of the whole account.
 * One that nobody used has no reset: its `reset_time` is a week or five hours from the question, later each time, or is not there. The first use sets it, however small: one short question left 0.99974686 of the five hours.
 */
export function normalizeAntigravityUse(raw, { observedAt }) {
	const groups = object(raw) && raw.status === "SUCCESS" && raw.command?.name === "usage" ? raw.command.data?.groups : null;
	// The whole answer or nothing: a group or a limit that can't be read may be the full one, and what stands beside it would read as all there is.
	if (!Array.isArray(groups) || groups.length === 0 || !groups.every((group) => object(group) && Array.isArray(group.buckets) && group.buckets.length > 0 && group.buckets.every(object))) return null;
	if (groups.reduce((sum, group) => sum + group.buckets.length, 0) > LIMITS.windows) return null;
	return groups.flatMap((group) => group.buckets.map((bucket) => {
		const usedPercent = usedOf(bucket.remaining_fraction), window = typeof bucket.window === "string" && Object.hasOwn(ANTIGRAVITY_WINDOWS, bucket.window) ? ANTIGRAVITY_WINDOWS[bucket.window] : "other";
		return { window, scope: "scoped", name: limitName(group.name), usedPercent, resetAt: bucket.remaining_fraction === 1 ? null : quotaReset(bucket.reset_time, observedAt), state: stateOf(usedPercent) };
	}));
}

const stateOf = (usedPercent, said) => (usedPercent === null ? (said === "exhausted" ? "exhausted" : "unknown") : usedPercent >= 100 ? "exhausted" : "available");
const windowOf = (row) => (!object(row) || !WINDOWS.includes(row.window) || row.usedPercent !== null && !(Number.isFinite(row.usedPercent) && row.usedPercent >= 0 && row.usedPercent <= 100) ? null
	: { window: row.window, scope: "scoped", name: limitName(row.name), usedPercent: row.usedPercent, resetAt: orNull(row.resetAt), state: stateOf(row.usedPercent, row.state) });
const readingOf = (said) => (object(said) && instant(said.observedAt) && Array.isArray(said.windows) ? { observedAt: said.observedAt, windows: said.windows.slice(0, LIMITS.windows).map(windowOf).filter((row) => row !== null), models: [] } : null);
/** Whether a stored word can be one at all: `{ at, said }`, or null. */
function wordOf(raw, now) {
	if (typeof raw !== "string" || Buffer.byteLength(raw) > AGENT_USE_BYTES) return null;
	const value = JSON.parse(raw), said = value?.antigravity;
	return value?.version !== 1 || !instant(value.at) || now !== null && now - value.at > PLAN_USE_KEEP_MS || !object(said) ? null : said;
}
/** One machine's stored word, rebuilt field by field, or null for one that is damaged, of another version or past its time. */
export function parseAgentUse(raw, { now = null } = {}) {
	try {
		const said = wordOf(raw, now);
		if (said === null || !AGENT_USE_STATES.includes(said.state)) return null;
		const reading = readingOf(said.reading), path = pathOf(said.path), found = pathOf(said.found);
		return {
			state: said.state, overage: AGENT_OVERAGES.includes(said.overage) ? said.overage : "unknown", reading, askedAt: orNull(said.askedAt), failedAt: orNull(said.failedAt),
			...(said.state === "failed" && AGENT_FAILED.includes(said.why) ? { why: said.why } : {}), ...(path === null ? {} : { path }), ...(found === null ? {} : { found }),
		};
	} catch { return null; }
}
/** The field of a machine's word about the sign-in of its jobs. No machine's name has a colon, so it is no machine's. */
export const agentJobsUseField = (host) => `${host}:jobs`;
/** The same of the sign-in of its jobs, `{ state, since, reading, askedAt, failedAt }`, `since` when that sign-in was made. */
export function parseAgentJobsUse(raw, { now = null } = {}) {
	try {
		const said = wordOf(raw, now);
		if (said === null || !AGENT_JOBS_USE_STATES.includes(said.state) || !instant(said.since)) return null;
		return { state: said.state, since: said.since, reading: readingOf(said.reading), askedAt: orNull(said.askedAt), failedAt: orNull(said.failedAt) };
	} catch { return null; }
}
/** Every machine that has Antigravity, `{ host: { antigravity, antigravityJobs } }`, each where there is such a word, one that is off with them. */
export async function readAgentUse(redis, { now = Date.now } = {}) {
	const at = now(), all = (await redis.hgetall(AGENT_USE_KEY)) ?? {};
	const hosts = [...new Set(Object.keys(all).map((field) => field.replace(/:jobs$/, "")))].filter((host) => SAFE.test(host)).slice(0, LIMITS.hosts);
	const rows = hosts.map((host) => [host, parseAgentUse(all[host], { now: at }), parseAgentJobsUse(all[agentJobsUseField(host)], { now: at })]).filter(([, own, jobs]) => own !== null || jobs !== null);
	return Object.fromEntries(rows.map(([host, own, jobs]) => [host, { ...(own === null ? {} : { antigravity: own }), ...(jobs === null ? {} : { antigravityJobs: jobs }) }]));
}

/**
 * This machine's word, kept up to date. `tick()` runs beside the published status and asks the program only while somebody looks. Where no setting names it, `find` says whether it is on
 * the machine, which starts nothing. A machine without the program takes its old word away, so a page does not show an agent that was removed. `close()` ends the program where it is at work, so a worker that stops leaves none behind.
 */
export function makeAgentUse({ redis, host, bin, read = readAntigravityUse, find = findAntigravity, there = programAt, now = Date.now, log = () => {} }) {
	if (!SAFE.test(host)) throw new Error("invalid agent use host");
	const stopping = new AbortController();
	let row = null, loaded = false, busy = null, written = 0, sought = null;
	const recent = (then, at) => then !== null && then <= at && at - then <= PLAN_USE_FRESH_MS;
	const save = async (next = row) => {
		const at = now();
		await redis.hset(AGENT_USE_KEY, host, JSON.stringify({ version: 1, at, antigravity: next }));
		await redis.pexpire(AGENT_USE_KEY, PLAN_USE_KEEP_MS);
		[row, written] = [next, at];
	};
	async function round() {
		if (bin === null) {
			if (recent(sought, now())) return;
			const path = find();
			if (path === null) { if (!loaded || row !== null) await redis.hdel(AGENT_USE_KEY, host); row = null; }
			else if (row?.path !== path || now() - written >= 3_600_000) await save({ state: "off", overage: "unknown", reading: null, askedAt: null, failedAt: null, path });
			// Only once Valkey has it: a look whose word was not kept is one nobody was told of, so the next round looks again.
			sought = now();
			loaded = true;
			return;
		}
		if (!loaded) { row = parseAgentUse(await redis.hget(AGENT_USE_KEY, host)); loaded = true; }
		const looked = await redis.get(PLAN_USE_LOOKED_KEY), at = now();
		if (looked === null || looked === undefined || recent(row?.askedAt ?? null, at)) {
			// Each hour while nothing changes, so the word of a machine that runs does not end.
			if (row !== null && at - written >= 3_600_000) await save();
			return;
		}
		// Before the program is asked, so a worker that stops half way does not ask twice.
		const before = row?.state === "off" ? null : row;
		if (!there(bin)) {
			const found = find();
			row = { state: "failed", overage: "unknown", reading: before?.reading ?? null, askedAt: at, failedAt: at, why: "not-there", path: bin, ...(found === null ? {} : { found }) };
			await save();
			return;
		}
		row = { state: "failed", overage: "unknown", reading: null, failedAt: null, ...before, askedAt: at };
		await save();
		// Whatever it throws is no answer, and is stored as one: a page would go on saying "not read yet" of a program that can't run.
		const got = await Promise.resolve().then(() => read({ bin, now, signal: stopping.signal })).catch(() => ({ state: "failed", overage: "unknown", windows: null }));
		if (stopping.signal.aborted) return;
		// A signed-out one keeps no number: who signs in next may be somebody else, and the program does not say who.
		const reading = got.windows !== null ? { observedAt: now(), windows: got.windows, models: [] } : got.state === "signed-out" ? null : row.reading;
		row = { state: got.state, overage: got.overage, reading, askedAt: at, failedAt: got.state === "failed" || got.state === "signed-in" && got.windows === null ? at : null, ...(got.state === "failed" ? { why: "no-answer", path: bin } : {}) };
		await save();
	}
	return { close: () => stopping.abort(), tick: () => { if (stopping.signal.aborted) return Promise.resolve(); busy ??= round().catch(() => log("agent_use_unavailable", {})).finally(() => { busy = null; }); return busy; } };
}

/** How long a worker that stops waits for a question that is out: the program may have renewed the sign-in, and only the answer has it. */
const LAST_ANSWER_MS = 20_000;
/**
 * What this machine's jobs can use (issue #1896), by the sign-in a person made for them. `known()` says who is signed in and what was heard last, and `limits({ before })` asks (`agent-runtime.mjs`). A number that a job's own question brought is shown as it is, so a
 * machine at work is asked no more often for it. It asks while somebody looks, once in five minutes, and a sign-in that was made since is asked at the next look. Who signs out takes its numbers along.
 */
export function makeAgentJobsUse({ redis, host, known, limits, now = Date.now, log = () => {} }) {
	if (!SAFE.test(host)) throw new Error("invalid agent use host");
	const field = agentJobsUseField(host);
	let row = null, loaded = false, busy = null, written = 0, stopped = false;
	const recent = (then, at) => then !== null && then <= at && at - then <= PLAN_USE_FRESH_MS;
	const save = async (next) => {
		const at = now();
		await redis.hset(AGENT_USE_KEY, field, JSON.stringify({ version: 1, at, antigravity: next }));
		await redis.pexpire(AGENT_USE_KEY, PLAN_USE_KEEP_MS);
		[row, written] = [next, at];
	};
	const drop = async () => { if (!loaded || row !== null) await redis.hdel(AGENT_USE_KEY, field); [row, loaded] = [null, true]; };
	async function round() {
		const have = known();
		if (have === null) return drop();
		if (!loaded) { row = parseAgentJobsUse(await redis.hget(AGENT_USE_KEY, field)); loaded = true; }
		// Another sign-in may be another account.
		let next = row?.since === have.since ? row : { state: "signed-in", since: have.since, reading: null, askedAt: null, failedAt: null };
		const hear = (heard) => { if (heard !== null && heard.at > (next.reading?.observedAt ?? -1)) next = { ...next, state: "signed-in", reading: { observedAt: heard.at, windows: heard.windows, models: [] }, askedAt: Math.max(heard.at, next.askedAt ?? 0), failedAt: null }; };
		hear(have.heard);
		if (next !== row) await save(next);
		const looked = await redis.get(PLAN_USE_LOOKED_KEY), at = now();
		if (looked === null || looked === undefined || recent(next.askedAt, at)) {
			if (at - written >= 3_600_000) await save(next);
			return;
		}
		// Before the program is asked, so a worker that stops half way does not ask twice.
		const got = await limits({ before: () => save({ ...next, askedAt: at }) }).catch(() => ({ state: "failed", windows: null })), since = known()?.since ?? null;
		if (since === null || got.state === "closed") return drop();
		// Somebody signed in again meanwhile: what was said is the other's, and the next round asks this one.
		if (since !== have.since) return;
		// A job has the sign-in, and its own question brings a number.
		if (got.state === "busy" || got.state === "gone") return void (row !== next && await save(next));
		if (got.state === "not-tried") return void (next.state !== "not-tried" && await save({ ...next, state: "not-tried" }));
		const reading = got.windows !== null ? { observedAt: now(), windows: got.windows, models: [] } : got.state === "signed-out" ? null : next.reading;
		await save({ ...next, state: got.state, reading, askedAt: at, failedAt: got.state === "failed" || got.state === "signed-in" && got.windows === null ? at : null });
	}
	const tick = () => { if (stopped) return Promise.resolve(); busy ??= round().catch(() => log("agent_use_unavailable", {})).finally(() => { busy = null; }); return busy; };
	return { tick, close: async () => { stopped = true; let late; await Promise.race([busy, new Promise((resolve) => { late = setTimeout(resolve, LAST_ANSWER_MS); })]); clearTimeout(late); } };
}
