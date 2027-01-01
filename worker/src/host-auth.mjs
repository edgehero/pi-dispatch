/**
 * A subscription connection's sign-in, sign-out, usage read and quota trial, done by the worker of the host that owns the
 * connection when a person asks from the console (issue #1293 PR 6b, `INT-HOST-REQUESTS`). The connection's credentials
 * live in that host's private auth store and are never copied between hosts: the console asks, the owner acts.
 *
 *   auth-logout   the host's own `auth.logout` (`auth-connections.mjs`), as `pi-dispatch auth logout` runs it there.
 *   auth-usage    the host's own usage read (`subscription-runtime.mjs` `usage`), which records a fresh observation in the
 *                 quota store; its answer is the windows it read (closed words, whole percents, reset times).
 *   auth-trial    one quota trial on an exhausted connection whose reset is unknown, as `pi-dispatch auth trial` grants it
 *                 (`grantOneTrial`, a person's, compare-and-set on the version it read).
 *   auth-login    a BOUNDED SESSION, since a sign-in takes minutes and a host request is answered in seconds:
 *     start       the worker's own child, `pi-dispatch auth login <connection> --frames` (`auth-login-frames.mjs`), one
 *                 at a time per host, killed at `HOST_LIMITS.loginBoundMs` (5 minutes) or when the console cancels, its
 *                 process group killed with it, and none once the worker is stopping (`worker-stopping`). The child ends
 *                 itself when its stdin ends (`auth-cli.mjs`), so one whose worker died with it, which nothing else
 *                 would kill where no cgroup holds it (launchd, a terminal), stops at once rather than at its own bound. Its frames (the provider's link, a device code, a notice by its id, the open question and
 *                 how it ended: never an answer) are published at `host:login:<host>:<session>` (`hostLoginKey`), the
 *                 record rewritten at each change with a TTL of the session's time left plus `loginKeepMs` (2 minutes),
 *                 and 2 minutes once it ends, so the console reads them by polling and nothing outlives the session by
 *                 more than that.
 *     answer      the person's answer to the session's open question (a pasted code, a callback address, a choice):
 *                 it may carry an authorization code, so it travels SEALED to this host's key (`INT-HOST-SEAL-KEY`) at
 *                 the apply alone, bound to the request, this host, the session and the question's number
 *                 (`loginSealKey`), opened here and written to the child's stdin as one JSON line, its buffer zeroed.
 *                 It is never in a plan, a result, the published record, a log line or an error.
 *     cancel      the session ended at once: a cancel line to the child, which says how it ended; its group killed after 2 seconds. A
 *                 worker that stops ends a session the same way (issue #1293 PR 6c), and waits for it, bounded.
 *
 *   mcp-login, mcp-logout (issue #1264)  this host's sign-in to an MCP server and its end. The session is the same one,
 *                 one at a time beside a subscription's, its child `pi-dispatch mcp login <server> --frames --expect
 *                 <digest>`. The link such a session may show has no fixed list to be held to, since each server names its
 *                 own vendor: it is held to `site`, the one origin the person's preview named, here and again by the
 *                 console that reads the record, and the digest ends a sign-in whose server names another by then.
 *
 *   agent-login, agent-logout (issue #1870)  this host's sign-in to an agent that is not pi, for its jobs, and its end. The same session once more, its child `pi-dispatch agent sign-in <agent> --frames`, which may take longer
 *                 (`HOST_LIMITS.agentLoginBoundMs`): the first one on a host makes an image. Refused while something runs that has a folder above the place where the sign-in is kept, and the child looks again before it keeps one.
 *
 * Each is a plan and an apply bound to the plan's digest; every dependency is injected (`start.mjs` wires the real ones).
 */
import { spawn as nodeSpawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { LOGIN_ASK_HINTS, LOGIN_LINK_ORIGINS, LOGIN_NOTICES } from "./auth-login-frames.mjs";
import { AUTH_STATES, HOST_LIMITS, INSTANT_MAX_MS, connectionName, loginOp } from "./setup-contract.mjs";
import { signInEndSaid } from "./sign-in-ends.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "./subscription-routes.mjs";

/** A sign-in session's published record (the family `host:*` already names, `docs/backup.md`): never an answer. */
export const hostLoginKey = (host, session) => `host:login:${host}:${session}`;
/** Which session this host runs now, for the worker that starts after one that was killed. Its own prefix: no session is named so. */
export const hostLoginNowKey = (host) => `host:login-now:${host}`;

/**
 * Takes back the record of a sign-in that ran when this host's last worker was killed (issue #1756). Its child died with its
 * input, and the record would offer a box that nothing reads until its time ran out. Only that session's record goes, so a
 * sign-in this worker starts meanwhile is not touched, nor is one that ended and still says how. A store that does not
 * answer leaves it to its time.
 */
export async function clearLeftLogin(redis, host) {
	try {
		const id = await redis.get(hostLoginNowKey(host));
		if (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)) return;
		const raw = await redis.get(hostLoginKey(host, id));
		if (typeof raw === "string" && JSON.parse(raw)?.state === "running") await redis.del(hostLoginKey(host, id));
	} catch { /* it runs out by itself */ }
}
/**
 * The binding's key name a sign-in's answer is sealed under (`INT-HOST-SEAL-KEY`'s additional data): the connection, the
 * session and the question's number, so an answer opens only for the one question it was typed for.
 */
export const loginSealKey = ({ connection, session, ask }) => `${connection}/${session}/${ask}`;

export const LOGIN_RECORD_VERSION = 1;
const SESSION_RE = /^[a-f0-9]{32}$/;
const CODE_RE = /^[A-Z0-9-]{4,16}$/;
const FAILED_RE = /^(?:auth|mcp-auth|agent-auth|subscription)-[a-z-]{1,60}$/;
const LABEL_RE = /^[^\u0000-\u001f\u007f-\u009f]{1,60}$/;
const OUTPUT_MAX = 64 * 1024;
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });
/** How long a preview waits for an MCP server to say where to sign in: inside the console's own wait for a plan. */
const INSPECT_MS = 8_000;
/** An instant a `Date` can hold: past 8.64e15 ms `toISOString` throws, so a later one is no instant. */
const instant = (v) => Number.isSafeInteger(v) && v >= 0 && v <= INSTANT_MAX_MS;

const CANCELLED = Object.freeze({ t: "failed", code: "auth-login-cancelled" });
/**
 * One frame as the child wrote it, held to its shape again (`auth-login-frames.mjs` writes them; the console reads them
 * back through this too), or null: a link only to a provider's https sign-in page, a device code, a notice by its closed
 * id (issue #1397, `LOGIN_NOTICES`), a question (a select's numbered options, a text's hint), and how it ended (`done`
 * with the connection's state, `failed` with a closed code). `site` is an MCP server's sign-in site (issue #1264), then
 * the only origin a link may have.
 */
export function loginFrameShape(frame, site = null) {
	if (frame === null || typeof frame !== "object" || Array.isArray(frame)) return null;
	switch (frame.t) {
		case "link": {
			if (typeof frame.url !== "string" || frame.url.length > 2048 || !URL.canParse(frame.url)) return null;
			const url = new URL(frame.url);
			return url.protocol === "https:" && (site === null ? LOGIN_LINK_ORIGINS.includes(url.origin) : url.origin === site) ? { t: "link", url: frame.url } : null;
		}
		case "code":
			return typeof frame.code === "string" && CODE_RE.test(frame.code) ? { t: "code", code: frame.code } : null;
		case "notice":
			return typeof frame.id === "string" && Object.hasOwn(LOGIN_NOTICES, frame.id) ? { t: "notice", id: frame.id } : null;
		case "ask":
			if (frame.kind === "select" && Array.isArray(frame.options)) {
				const options = frame.options.slice(0, 8).filter((o) => Number.isSafeInteger(o?.n) && o.n >= 1 && o.n <= 8 && typeof o?.label === "string" && LABEL_RE.test(o.label)).map((o) => ({ n: o.n, label: o.label }));
				return options.length > 0 ? { t: "ask", kind: "select", options } : null;
			}
			return frame.kind === "text" ? { t: "ask", kind: "text", hint: LOGIN_ASK_HINTS.includes(frame.hint) ? frame.hint : "code" } : null;
		case "done":
			return { t: "done", state: AUTH_STATES.includes(frame.state) ? frame.state : "unknown", ...(signInEndSaid(frame.ends) === null ? {} : { ends: signInEndSaid(frame.ends) }) };
		case "failed":
			return { t: "failed", code: typeof frame.code === "string" && FAILED_RE.test(frame.code) ? frame.code : "auth-unavailable" };
		default:
			return null;
	}
}

/**
 * A published record read back (the console's read), or null where it is not one, or not the session and host asked
 * for: `{ v, host, session, connection, site, state, frames, ask, outcome, startedAt, endsAt, endedAt }`, the frames links,
 * codes and notices alone, `ask` the open question with its number, `outcome` the last frame once it ended.
 */
export function parseLoginRecord(raw, { host, session } = {}) {
	let r;
	try { r = typeof raw === "string" && raw.length <= OUTPUT_MAX ? JSON.parse(raw) : null; } catch { return null; }
	if (r === null || typeof r !== "object" || r.v !== LOGIN_RECORD_VERSION || r.host !== host || r.session !== session || !SESSION_RE.test(String(r.session)) || !connectionName(r.connection)) return null;
	if (!["running", "done", "failed"].includes(r.state) || !instant(r.startedAt) || !instant(r.endsAt) || !(r.endedAt === null || instant(r.endedAt))) return null;
	if (!Array.isArray(r.frames) || r.frames.length > HOST_LIMITS.loginFramesMax) return null;
	const site = r.site ?? null;
	if (site !== null && (typeof site !== "string" || site.length > 300 || !URL.canParse(site) || new URL(site).protocol !== "https:" || new URL(site).origin !== site)) return null;
	const frames = r.frames.map((frame) => loginFrameShape(frame, site));
	if (frames.some((f) => f === null || !["link", "code", "notice"].includes(f.t))) return null;
	let ask = null;
	if (r.ask !== null) {
		const shaped = loginFrameShape({ ...r.ask, t: "ask" });
		if (shaped === null || !Number.isSafeInteger(r.ask?.n) || r.ask.n < 1 || r.ask.n > HOST_LIMITS.loginAsksMax || r.state !== "running") return null;
		ask = { n: r.ask.n, ...shaped };
	}
	let outcome = null;
	if (r.outcome !== null) {
		outcome = loginFrameShape(r.outcome);
		if (outcome === null || (outcome.t !== "done" && outcome.t !== "failed")) return null;
	}
	if ((r.state === "running") !== (outcome === null) || (r.state === "done") !== (outcome?.t === "done")) return null;
	return { v: LOGIN_RECORD_VERSION, host: r.host, session: r.session, connection: r.connection, site, state: r.state, frames, ask, outcome, startedAt: r.startedAt, endsAt: r.endsAt, endedAt: r.endedAt };
}

/**
 * This host's sign-in sessions, one at a time: `{ start(connection), openAsk(session), answer(session, ask, text),
 * cancel(session), stateOf(session), busy(), close() }`. `publish(key, json, ttlMs)` writes the record (a `SET ... PX`);
 * a publish that fails is one log line and never stops the session. The child is the worker's own CLI entry with the
 * worker's own environment and folder; its stderr is not read (it can name nothing but a closed code), its stdout is
 * read for frames alone, bounded at 64 KiB. `mcpChanged()` publishes this host's row, which says its MCP sign-ins: called before
 * the record says one is done, since the page then tells the person to reload.
 */
/** How long a stopping worker waits for a killed sign-in child to be reaped (issue #1293 PR 6c), the bound on that wait. */
const CLOSE_REAP_MS = 2_000;

export function makeHostLogins({ host, cliPath, cwd, env = process.env, execPath = process.execPath, spawn = nodeSpawn, publish = async () => {}, mcpChanged = async () => {}, agentChanged = async () => {}, agentEnded = () => {}, now = Date.now, random = randomBytes, setTimer = setTimeout, clearTimer = clearTimeout, boundMs = HOST_LIMITS.loginBoundMs, agentBoundMs = HOST_LIMITS.agentLoginBoundMs, keepMs = HOST_LIMITS.loginKeepMs, killGraceMs = 2000, platform = process.platform, killGroup = (pid, sig) => process.kill(-pid, sig), log = () => {} } = {}) {
	let current = null;
	// Set by `close()` (the worker stopping): no sign-in starts after it, since a child started then would outlive the worker
	// (security review of #1293 PR 6b: a start waiting in its status read while the closers ran spawned after them).
	let closed = false;
	const grouped = platform !== "win32";

	function recordOf(s) {
		const ask = s.ask === null ? null : { n: s.ask.n, kind: s.ask.kind, ...(s.ask.kind === "select" ? { options: s.ask.options } : { hint: s.ask.hint }) };
		return { v: LOGIN_RECORD_VERSION, host, session: s.id, connection: s.connection, ...(s.site === null ? {} : { site: s.site }), state: s.state, frames: s.frames, ask, outcome: s.outcome, startedAt: s.startedAt, endsAt: s.endsAt, endedAt: s.endedAt };
	}
	function push(s) {
		const ttlMs = s.state === "running" ? Math.max(1, s.endsAt - Number(now())) + keepMs : keepMs;
		// Named once, for a next worker (`clearLeftLogin`): its time is the session's from the start.
		if (!s.named) { s.named = true; void Promise.resolve().then(() => publish(hostLoginNowKey(host), s.id, ttlMs)).catch(() => {}); }
		return Promise.resolve().then(() => publish(hostLoginKey(host, s.id), JSON.stringify(recordOf(s)), ttlMs)).catch(() => log("host_login_unpublished", { session: s.id }));
	}
	function kill(s) {
		if (s.closed) return;
		try {
			if (grouped && Number.isSafeInteger(s.child.pid) && s.child.pid > 0) killGroup(s.child.pid, "SIGKILL");
			else s.child.kill?.("SIGKILL");
		} catch { /* gone already */ }
	}
	function finish(s, outcome) {
		if (s.state !== "running") return;
		s.state = outcome.t === "done" ? "done" : "failed";
		s.outcome = outcome;
		s.ask = null;
		s.endedAt = Number(now());
		clearTimer(s.timer);
		log("host_login_ended", { session: s.id, connection: s.connection, state: s.state, code: outcome.t === "failed" ? outcome.code : null });
		if (s.op === "agent-login") agentEnded();
		const changed = { "mcp-login": mcpChanged, "agent-login": agentChanged }[s.op];
		if (changed !== undefined && s.state === "done") void Promise.resolve().then(changed).catch(() => {}).then(() => push(s));
		else push(s);
		// A child that wrote its last frame exits on its own; one that does not, within the grace, is killed.
		const later = setTimer(() => kill(s), killGraceMs);
		later?.unref?.();
	}

	/** `mcp` (issue #1264): `{ site, expect }` where `connection` is an MCP server's name, null for a subscription's. `agent` (issue #1870): `{ expect }` where it is an agent's, the place its sign-in is to be kept. */
	function start(connection, { mcp = null, agent = null } = {}) {
		if (!connectionName(connection)) return { refusal: "invalid-request" };
		if (closed) return { refusal: "worker-stopping" };
		if (current?.state === "running") return { refusal: "login-busy" };
		if (typeof cliPath !== "string" || typeof cwd !== "string") return { refusal: "unsupported" };
		const id = random(16).toString("hex");
		let child;
		try {
			child = spawn(execPath, [cliPath, ...(agent ? ["agent", "sign-in", connection, "--frames", "--expect", agent.expect] : mcp ? ["mcp", "login", connection, "--frames", "--expect", mcp.expect] : ["auth", "login", connection, "--frames"])], { cwd, env, stdio: ["pipe", "pipe", "ignore"], ...(grouped ? { detached: true } : {}) });
		} catch {
			return { refusal: "process-failed" };
		}
		const at = Number(now()), within = agent ? agentBoundMs : boundMs;
		let exited;
		const s = { id, op: agent ? "agent-login" : mcp ? "mcp-login" : "auth-login", connection, site: mcp?.site ?? null, child, frames: [], ask: null, asks: 0, state: "running", outcome: null, startedAt: at, endsAt: at + within, endedAt: null, timer: null, bytes: 0, buffer: "", closed: false, cancelled: false, done: new Promise((resolve) => { exited = resolve; }) };
		current = s;
		child.stdout?.setEncoding?.("utf8");
		child.stdout?.on?.("data", (chunk) => {
			s.bytes += chunk.length;
			if (s.bytes > OUTPUT_MAX) {
				finish(s, { t: "failed", code: "auth-login-output-too-long" });
				kill(s);
				return;
			}
			s.buffer += chunk;
			let nl;
			let changed = false;
			while ((nl = s.buffer.indexOf("\n")) >= 0) {
				const line = s.buffer.slice(0, nl);
				s.buffer = s.buffer.slice(nl + 1);
				let parsed;
				try { parsed = JSON.parse(line); } catch { continue; }
				const frame = loginFrameShape(parsed, s.site);
				if (frame === null || s.state !== "running") continue;
				if (frame.t === "done" || frame.t === "failed") { finish(s, frame.t === "failed" && s.cancelled ? CANCELLED : frame); continue; }
				if (frame.t === "ask") {
					s.asks += 1;
					// The CLI ends a login past its asks itself (`LOGIN_ASKS_MAX`); one that asks on anyway is ended here.
					if (s.asks > HOST_LIMITS.loginAsksMax) { finish(s, { t: "failed", code: "auth-login-too-many-asks" }); kill(s); continue; }
					s.ask = { n: s.asks, ...frame };
					changed = true;
				} else if (s.frames.length < HOST_LIMITS.loginFramesMax) {
					s.frames.push(frame);
					changed = true;
				}
			}
			if (changed && s.state === "running") push(s);
		});
		child.stdin?.on?.("error", () => {});
		child.on?.("error", () => finish(s, { t: "failed", code: "auth-unavailable" }));
		child.on?.("close", () => {
			s.closed = true;
			exited();
			finish(s, s.cancelled ? CANCELLED : { t: "failed", code: "auth-unavailable" });
		});
		s.timer = setTimer(() => {
			finish(s, { t: "failed", code: "auth-login-timeout" });
			kill(s);
		}, within);
		s.timer?.unref?.();
		log("host_login_started", { session: id, connection });
		push(s);
		return { session: id };
	}

	/** The session's open question, `{ connection, session, ask, kind }`, or a closed refusal. */
	function openAsk(session) {
		const s = current;
		if (!s || s.id !== session || s.state !== "running") return { refusal: "login-gone" };
		if (s.ask === null) return { refusal: "login-not-asking" };
		return { op: s.op, connection: s.connection, session: s.id, ask: s.ask.n, kind: s.ask.kind };
	}

	/** The answer to question `ask`, written to the child as one line. The caller holds the text only as long as this call. */
	function answer(session, ask, text) {
		const s = current;
		if (!s || s.id !== session || s.state !== "running") return { refusal: "login-gone" };
		if (s.ask === null || s.ask.n !== ask) return { refusal: "login-not-asking" };
		const trimmed = typeof text === "string" ? text.trim() : "";
		if (trimmed === "" || trimmed.length > HOST_LIMITS.loginAnswerMax || /[\u0000-\u001f\u007f]/.test(trimmed)) return { refusal: "invalid-value" };
		try {
			s.child.stdin.write(`${JSON.stringify({ answer: trimmed })}\n`);
		} catch {
			finish(s, { t: "failed", code: "auth-unavailable" });
			kill(s);
			return { refusal: "process-failed" };
		}
		s.ask = null;
		push(s);
		return { ok: true };
	}

	function cancel(session) {
		const s = current;
		if (!s || s.id !== session) return { refusal: "login-gone" };
		if (s.state !== "running") return { unchanged: true };
		stop(s);
		return { ok: true };
	}
	/**
	 * Ask the child to stop, and let it say how it ended (issue #1756): the new sign-in may be written just then, and "cancelled" would be untrue of
	 * it. One that says nothing within the grace is ended here.
	 */
	function stop(s) {
		if (s.cancelled) return;
		s.cancelled = true;
		try { s.child.stdin?.write?.(`${JSON.stringify({ cancel: true })}\n`); } catch { /* ended below */ }
		if (s.ask !== null) { s.ask = null; push(s); }
		const late = setTimer(() => { finish(s, CANCELLED); kill(s); }, killGraceMs);
		late?.unref?.();
	}

	return {
		start,
		openAsk,
		answer,
		cancel,
		/** `{ connection, running }` of the session named, or null where it is not this host's current one. */
		stateOf: (session) => (current && current.id === session ? { op: current.op, connection: current.connection, running: current.state === "running" } : null),
		busy: () => current?.state === "running",
		/**
		 * The worker stopping. Issue #1293 (PR 6c): the graceful stop every child of the worker gets, in this child's own
		 * terms. A SIGTERM would end it at once (it has no handler), so it is asked the way a person's Cancel asks: the
		 * cancel line, on which `auth-login-frames.mjs` ends the login as cancelled and exits; then its own grace
		 * (`killGraceMs`, 2 s) and only then its group's SIGKILL, each wait bounded, well inside the worker's
		 * `CHILD_STOP_GRACE_MS` and the units' 30 s. The worker's stop awaits it, so the worker does not exit first.
		 */
		async close() {
			closed = true;
			const s = current;
			if (!s || s.closed) return;
			if (s.state === "running") stop(s);
			const within = (ms) => new Promise((resolve) => {
				const t = setTimeout(() => resolve(false), ms);
				s.done.then(() => { clearTimeout(t); resolve(true); });
			});
			if (await within(killGraceMs)) return;
			finish(s, CANCELLED);
			kill(s);
			await within(CLOSE_REAP_MS);
		},
	};
}

/** A promise raced against `ms`: its answer, or a throw marked `bound`. */
function bounded(promise, ms) {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(Object.assign(new Error("auth call did not answer"), { bound: true })), ms);
		timer.unref?.();
		Promise.resolve(promise).then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
	});
}

/** A usage window as the answer carries it: closed words, a whole percent, a reset time. */
function windowOf(w) {
	const used = typeof w?.usedPercent === "number" && Number.isFinite(w.usedPercent) && w.usedPercent >= 0 && w.usedPercent <= 10_000 ? Math.round(w.usedPercent) : null;
	return { window: ["five-hour", "seven-day", "monthly"].includes(w?.window) ? w.window : "other", scope: w?.scope === "account" ? "account" : w?.scope === "scoped" ? "scoped" : "unknown", usedPercent: used, resetAt: instant(w?.resetAt) ? w.resetAt : null, state: ["available", "exhausted"].includes(w?.state) ? w.state : "unknown" };
}

/**
 * The four auth operations' plan and apply (`host-operations.mjs` delegates to them). `auth` is this host's subscription
 * service as five seams, null where the host configures no connection (`auth-unconfigured`): `status()` its safe rows,
 * `logout(id, { signal })`, `usage(id, { signal })`, `quota(row)` the quota status read for the row's identity, and
 * `grantTrial(row, expectedVersion)`. `logins` is `makeHostLogins`' (null: a start is `unsupported`, and no session is
 * this host's); `seal` the host's opener (null: `no-seal-key`, since no answer could be opened). `mcp` is the host's
 * sign-ins to MCP servers (issue #1264, `mcp-auth-config.mjs`: `status`, `inspect`, `logout`), null without an overlay. `agents`
 * is its sign-ins to agents that are not pi (issue #1870, `agentSignIns`), null where it runs no job in Docker or Podman.
 */
export function makeAuthOperations({ host, auth = null, mcp = null, mcpChanged = async () => {}, agents = null, agentChanged = async () => {}, logins = null, seal = null, now = Date.now, callMs = HOST_LIMITS.authCallMs, boundMs = HOST_LIMITS.loginBoundMs, agentBoundMs = HOST_LIMITS.agentLoginBoundMs } = {}) {
	const provider = (row) => (SUBSCRIPTION_ROUTE_PROVIDERS.includes(row.provider) ? row.provider : null);
	const stateOf = (row) => (AUTH_STATES.includes(row.state) ? row.state : "unknown");
	/** What a plan binds of a connection: which one, its provider and adapter, its owner; never a credential. */
	const binding = (row) => ({ id: row.id, provider: row.provider ?? null, adapter: row.adapter ?? null, ownerHost: row.ownerHost ?? null });

	/** The connection's safe row on this host, or a closed refusal: none configured, none of that id, another host's. */
	async function rowOf(connection) {
		if (!auth) return { refusal: "auth-unconfigured" };
		let rows;
		try { rows = await bounded(auth.status(), callMs); } catch { return { refusal: "unavailable" }; }
		const row = (Array.isArray(rows) ? rows : []).find((r) => r?.id === connection) ?? null;
		if (!row) return { refusal: "auth-connection-unknown" };
		if (row.ownerHost !== host || row.state === "other-host") return { refusal: "auth-other-host" };
		return { row };
	}

	/** The server's row on this host, or a closed refusal. */
	function mcpRowOf(server) {
		if (!mcp) return { refusal: "mcp-auth-server-unknown" };
		let rows;
		try { rows = mcp.status(); } catch { return { refusal: "unavailable" }; }
		const named = rows.filter((r) => r.server === server);
		const row = named.find((r) => r.state !== "other-host") ?? named[0] ?? null;
		if (!row) return { refusal: "mcp-auth-server-unknown" };
		return row.state === "other-host" ? { refusal: "auth-other-host" } : { row };
	}
	async function mcpStartPlan(input) {
		const got = mcpRowOf(input.connection);
		if (got.refusal) return refused(got.refusal);
		if (got.row.state === "left-over") return refused("mcp-auth-server-unknown");
		if (!logins) return refused("unsupported");
		if (!seal) return refused("no-seal-key");
		// Asked before the server is: a sign-in under way answers at once.
		if (logins.busy() === true) return refused("login-busy");
		let seen;
		try { seen = await bounded(mcp.inspect(input.connection, { signal: AbortSignal.timeout(INSPECT_MS) }), INSPECT_MS + 500); }
		catch (error) { return refused(["mcp-auth-discovery-failed", "mcp-auth-address-refused", "mcp-auth-server-unknown"].includes(error?.code) ? error.code : "unavailable"); }
		const plan = { step: "start", connection: input.connection, where: seen.where, state: seen.state, site: seen.site, tokenSite: seen.tokenSite, client: seen.client, revocable: seen.revocable, scopes: seen.scopes === null ? null : seen.scopes.length, boundSec: Math.round(boundMs / 1000), busy: false };
		return { plan, mcp: { site: seen.site, expect: seen.expect }, digest: hash({ op: "mcp-login", step: "start", host, expect: seen.expect, boundMs, keyId: seal.keyId }) };
	}
	function mcpLogoutPlan(input) {
		const got = mcpRowOf(input.connection);
		if (got.refusal) return refused(got.refusal);
		const { row } = got;
		if (row.state === "unavailable") return refused("unavailable");
		const plan = { connection: input.connection, where: row.where, state: row.state, revocable: row.revocable };
		if (row.state === "disconnected") return { state: "unchanged", reason: "ready", plan };
		// Bound to WHICH sign-in, not to its last renewal: one renewed while the person reads is still the one they end.
		return { plan, digest: hash({ op: "mcp-logout", host, connection: input.connection, state: row.state === "connected" || row.state === "refresh-uncertain" ? "held" : row.state, signedInAt: row.signedInAt }) };
	}

	/** Since when a person is signed in to this agent for the jobs here, null where nobody is, or a closed refusal. `broken` is one that is there and can't be used: it counts as none, and a sign-out takes it away. */
	function agentRowOf(agent) {
		if (!agents) return { refusal: "agent-no-runtime" };
		if (!agents.knows(agent)) return { refusal: "agent-unknown" };
		try { return { since: agents.since(agent), broken: false }; } catch (error) { return error?.code === "agent-auth-invalid" ? { since: null, broken: true } : { refusal: "unavailable" }; }
	}
	async function agentStartPlan(input) {
		const got = agentRowOf(input.connection);
		if (got.refusal) return refused(got.refusal);
		if (!logins) return refused("unsupported");
		if (!seal) return refused("no-seal-key");
		if (logins.busy() === true) return refused("login-busy");
		if (agents.exposed()) return refused("agent-auth-exposed");
		const plan = { step: "start", connection: input.connection, since: got.since, boundSec: Math.round(agentBoundMs / 1000), busy: false };
		let above;
		try { above = await bounded(agents.above(), INSPECT_MS); } catch { return refused("unavailable"); }
		if (above.length > 0) return refused("agent-auth-at-work", { plan: { ...plan, above: [...new Set(above)].slice(0, HOST_LIMITS.jobsListed) } });
		return { plan, digest: hash({ op: "agent-login", step: "start", host, agent: input.connection, since: got.since, boundMs: agentBoundMs, keyId: seal.keyId }) };
	}
	function agentLogoutPlan(input) {
		const got = agentRowOf(input.connection);
		if (got.refusal) return refused(got.refusal);
		const plan = { connection: input.connection, since: got.since };
		if (got.since === null && !got.broken) return { state: "unchanged", reason: "ready", plan };
		// Bound to which sign-in it is, not to its last renewal, as an MCP server's.
		return { plan, digest: hash({ op: "agent-logout", host, agent: input.connection, since: got.since }) };
	}

	async function loginPlan(op, input) {
		if (input.step === "start") {
			if (op === "mcp-login") return mcpStartPlan(input);
			if (op === "agent-login") return agentStartPlan(input);
			const got = await rowOf(input.connection);
			if (got.refusal) return refused(got.refusal);
			if (!logins) return refused("unsupported");
			// The answer to whatever the provider asks travels sealed: a host with no seal key could open none.
			if (!seal) return refused("no-seal-key");
			const plan = { step: "start", connection: input.connection, provider: provider(got.row), state: stateOf(got.row), boundSec: Math.round(boundMs / 1000), busy: logins.busy() === true };
			if (plan.busy) return refused("login-busy", { plan });
			return { plan, digest: hash({ op: "auth-login", step: "start", host, connection: binding(got.row), args: ["auth", "login", input.connection, "--frames"], boundMs, keyId: seal.keyId }) };
		}
		// No sessions on this host at all: whatever was named is not running here.
		if (!logins) return refused("login-gone");
		if (input.step === "answer") {
			const open = logins.openAsk(input.session);
			if (open.refusal) return refused(open.refusal);
			if (open.connection !== input.connection || open.op !== op) return refused("login-gone");
			if (open.ask !== input.ask) return refused("login-not-asking");
			if (!seal) return refused("no-seal-key");
			return { plan: { step: "answer", connection: input.connection, session: input.session, ask: open.ask, kind: open.kind }, digest: hash({ op, step: "answer", host, session: input.session, ask: open.ask, kind: open.kind, keyId: seal.keyId }) };
		}
		const state = logins.stateOf(input.session);
		if (!state || state.connection !== input.connection || state.op !== op) return refused("login-gone");
		const plan = { step: "cancel", connection: input.connection, session: input.session, running: state.running };
		if (!state.running) return { state: "unchanged", reason: "ready", plan };
		return { plan, digest: hash({ op, step: "cancel", host, session: input.session }) };
	}

	async function connectionPlan(op, input) {
		const got = await rowOf(input.connection);
		if (got.refusal) return refused(got.refusal);
		const row = got.row;
		const base = { connection: input.connection, provider: provider(row) };
		if (op === "auth-logout") {
			const plan = { ...base, state: stateOf(row) };
			// Signing out bumps the connection's generation, so a sign-in between the preview and the confirm is stale.
			const digest = hash({ op, host, connection: binding(row), state: plan.state, generation: Number.isSafeInteger(row.generation) ? row.generation : null });
			return plan.state === "disconnected" ? { state: "unchanged", reason: "ready", plan } : { row, plan, digest };
		}
		if (op === "auth-usage") return { row, plan: { ...base, state: stateOf(row) }, digest: hash({ op, host, connection: binding(row) }) };
		// auth-trial: any login this host keeps (issue #1605: a job may run on one that is not the default), exhausted with an unknown
		// reset and no trial waiting, as `grantOneTrial` itself requires.
		let quota;
		try { quota = await bounded(auth.quota(row), callMs); } catch { return refused("unavailable"); }
		const windows = Array.isArray(quota?.windows) ? quota.windows : [];
		const blocked = quota?.blockedUnknownReset === true && !windows.some((w) => w?.state === "exhausted" && w?.resetAt !== null && w?.resetAt !== undefined);
		const plan = { ...base, blocked, trialAvailable: quota?.trialAvailable === true };
		if (!plan.blocked || plan.trialAvailable) return { state: "unchanged", reason: "trial-not-needed", plan };
		return { row, quota, plan, digest: hash({ op, host, connection: binding(row), accountGroup: row.accountGroup ?? null, generation: Number.isSafeInteger(row.generation) ? row.generation : null, blocked, trialAvailable: plan.trialAvailable }) };
	}

	const planOf = (op, input) => (loginOp(op) ? loginPlan(op, input) : op === "mcp-logout" ? mcpLogoutPlan(input) : op === "agent-logout" ? agentLogoutPlan(input) : connectionPlan(op, input));

	/** A sign-in's answer, opened for this request and this question, written to the child; the buffer zeroed after. */
	function sendAnswer(op, input, meta) {
		// Fresh or refused: the stamp it is sealed under is the request's own, and one past a request's two minutes (or ahead
		// of this host's clock past its skew) is a copied request put back.
		const at = Number(now());
		if (!Number.isSafeInteger(meta?.requestedAt) || at - meta.requestedAt > HOST_LIMITS.requestTtlMs || meta.requestedAt - at > HOST_LIMITS.aheadMs) return refused("expired");
		const opened = seal.open(input.sealed, { id: meta?.id, host: meta?.host, key: loginSealKey(input), op, requestedAt: meta.requestedAt });
		if (!opened?.value) return refused("seal-invalid");
		try {
			let text;
			try { text = opened.value.toString("utf8"); } catch { return refused("seal-invalid"); }
			const sent = logins.answer(input.session, input.ask, text);
			text = null;
			if (sent.refusal) return refused(sent.refusal);
			return { state: "applied", reason: "ready", effects: ["send-login-answer"] };
		} finally {
			opened.value.fill(0);
		}
	}

	return {
		async plan(op, input) {
			const got = await planOf(op, input);
			if (got.state === "refused" || got.state === "unchanged") return got;
			return { state: "planned", reason: "ready", digest: got.digest, plan: got.plan };
		},
		async apply(op, input, expected, meta = {}) {
			const got = await planOf(op, input);
			if (got.state === "refused") return got;
			if (got.state === "unchanged") return { state: "unchanged", reason: got.reason, plan: got.plan };
			if (got.digest !== expected) return refused("plan-stale");
			if (loginOp(op)) {
				// An answer carries its sealed value; a start and a cancel never do.
				if ((input.step === "answer") !== (input.sealed !== undefined)) return refused("invalid-request");
				if (input.step === "answer") return sendAnswer(op, input, meta);
				if (input.step === "cancel") {
					const done = logins.cancel(input.session);
					if (done.refusal) return refused(done.refusal);
					return done.unchanged ? { state: "unchanged", reason: "ready" } : { state: "applied", reason: "ready", effects: ["stop-login"] };
				}
				const started = logins.start(input.connection, got.mcp ? { mcp: got.mcp } : op === "agent-login" ? { agent: { expect: agents.place() } } : {});
				if (started.refusal) return refused(started.refusal, started.refusal === "login-busy" ? { plan: { ...got.plan, busy: true } } : {});
				return { state: "applied", reason: "ready", effects: ["start-login"], plan: { ...got.plan, session: started.session } };
			}
			if (op === "mcp-logout") {
				let out;
				// The signal ends a vendor that does not answer, never the sign-out: this host forgets the sign-in first.
				try { out = await bounded(mcp.logout(input.connection, { signal: AbortSignal.timeout(callMs) }), callMs + 1000); }
				catch { return { state: "unknown", reason: "unavailable" }; }
				await Promise.resolve().then(mcpChanged).catch(() => {});
				return { state: "applied", reason: "ready", effects: ["sign-out"], plan: { ...got.plan, state: "disconnected", revoked: typeof out.revoked === "boolean" ? out.revoked : null } };
			}
			if (op === "agent-logout") {
				// Google is told nothing: it lists the access until the person ends it there, and the console says where.
				try { agents.drop(input.connection); } catch { return { state: "unknown", reason: "unavailable" }; }
				await Promise.resolve().then(agentChanged).catch(() => {});
				return { state: "applied", reason: "ready", effects: ["sign-out"], plan: { ...got.plan, since: null } };
			}
			if (op === "auth-logout") {
				let out;
				try {
					out = await bounded(auth.logout(input.connection, { signal: AbortSignal.timeout(callMs) }), callMs + 1000);
				} catch (error) {
					if (error?.code === "auth-owner-host") return refused("auth-other-host");
					if (error?.code === "auth-connection-missing") return refused("auth-connection-unknown");
					// The store's write may have landed before the revocation call: whether it signed out is not known.
					return { state: "unknown", reason: "unavailable" };
				}
				return { state: "applied", reason: "ready", effects: ["sign-out"], plan: { ...got.plan, state: "disconnected", revoked: out?.remoteRevocationConfirmed === true } };
			}
			if (op === "auth-usage") {
				let out;
				try {
					out = await bounded(auth.usage(input.connection, { signal: AbortSignal.timeout(callMs) }), callMs + 1000);
				} catch {
					return refused("usage-unavailable");
				}
				if (out?.kind !== "observation") return refused(out?.reason === "auth-usage-unsupported" ? "auth-usage-unsupported" : "usage-unavailable");
				const q = out.quota ?? {};
				const windows = (Array.isArray(q.windows) ? q.windows : []).slice(0, HOST_LIMITS.usageWindowsMax).map(windowOf);
				return { state: "applied", reason: "ready", effects: ["read-usage"], plan: { ...got.plan, observedAt: instant(q.observedAt) ? q.observedAt : null, quota: ["available", "exhausted"].includes(q.state) ? q.state : "unknown", windows } };
			}
			// auth-trial: granted on the version read now, as the CLI does; a write that lost to another is said as stale.
			let out;
			try {
				const fresh = await bounded(auth.quota(got.row), callMs);
				out = await bounded(auth.grantTrial(got.row, fresh?.version), callMs);
			} catch {
				return { state: "unknown", reason: "unavailable" };
			}
			if (out?.ok === true) return { state: "applied", reason: "ready", effects: ["grant-trial"], plan: { ...got.plan, trialAvailable: true } };
			return refused(out?.reason === "subscription-stale-state" ? "plan-stale" : "unavailable");
		},
	};
}
