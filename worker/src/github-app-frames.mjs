/**
 * `pi-dispatch setup github --frames`: the GitHub App made from the console's browser (issue #1265, closes `OQ-054`;
 * `INT-CONSOLE-SETUP-HOST`, "The GitHub App"; `DES-GH-APP-MANIFEST-SETUP`). The same manifest flow as `setup github`
 * (`github-app-setup.mjs`: its manifest, its form page, its conversion, its JWT), run as the console's child on the
 * console's own host and spoken in frames (`setup-contract.mjs`, `githubAppFrameOf`), so a person creates the App, writes
 * its key on the host, reads the installation back and sends sealed copies of the key to other hosts with buttons, each
 * behind its own preview and Confirm, and no terminal.
 *
 * THE LISTENER. node:http on 127.0.0.1, port 0, as `setup github`'s. Two paths and nothing else:
 *   GET /start/<door>   the self-submitting form that posts the manifest to GitHub, `?state=<state>` on its address.
 *                       `door` is 32 random bytes the console hands only to the person who confirmed Create on GitHub:
 *                       without it, any process on this host could read the form, and with it the `state`. Served with
 *                       no referrer (GitHub never sees the door) and a policy that lets the page post to GitHub alone,
 *                       ONCE, and only while no App was created and no conversion runs; a second ask is told so.
 *   GET /callback       GitHub's way back: `?code=<one-time code>&state=<state>`. The state must be this setup's (a
 *                       constant-time compare); the code is converted ONCE (`POST /app-manifests/{code}/conversions`),
 *                       and every callback after the first is refused as `code-used`, whatever code it carries. A
 *                       code or state that is no token is refused first, by the pasted address's own rule.
 * The loopback side answers a request addressed to `127.0.0.1:<port>` or `localhost:<port>` alone (421 otherwise), and a
 * callback with no state of this setup's is counted, never said: a page in any browser on this host can make one.
 * Where the console was reached on its local network (`lan`), the form is served on that address too, never the way back:
 * GitHub sends the browser to 127.0.0.1, which on another machine is that machine, and the person pastes the address the
 * browser ends on into the console, which hands it here (`callback`). It is judged as GitHub's own would be. The LAN side
 * closes once the form was served, or once GitHub created the App. Plain HTTP on a network, and whatever listens on the
 * browser's own 127.0.0.1 port, are the residuals `OQ-054` names; the console's preview says them on a LAN console.
 *
 * NOTHING SECRET LEAVES. The App's private key, its webhook and client secrets, GitHub's code, the `state` and the door
 * never reach a frame, a log or an error; the frames carry the App's id, slug and owner, plans of names and values that
 * are no secret, digests, and a sealed copy of the key for the one host and request it was sealed for. The key and the
 * webhook secret are written here (the key at 0600, never over a file; the secret only where the `.env` has none, as
 * `setup github` does), under the deployment's setup lock, after the person's second Confirm, bound to the plan's digest.
 *
 * It ends on `end`, on stdin's close, 10 minutes after the start with no App created, 30 minutes after the start in any
 * case, and on a conversion that failed (its code is spent): the listener closes and the key held is dropped.
 */
import * as nodeFs from "node:fs";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { buildFormPage, buildManifest, mintAppJwt } from "./github-app-setup.mjs";
import { ENV_WRITER_FS, readEnvAssignments, updateEnvFile } from "./env-file.mjs";
import { GITHUB_APP_LIMITS, HOST_LIMITS, githubAppKeysOf, githubAppStartOf, githubCallbackOf, githubCallbackQueryOf, sealedShape } from "./setup-contract.mjs";
import { acquireSetupLock, setupDeploymentIdentity } from "./setup-lock.mjs";
import { privateEnv } from "./setup-host.mjs";

const API_ROOT = "https://api.github.com";
const USER_AGENT = "pi-dispatch-setup-github";
const hash = (value) => createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
/** The form page's one script, allowed by its hash and nothing else. */
const FORM_SCRIPT = 'document.getElementById("m").submit();';
const FORM_POLICY = `default-src 'none'; script-src 'sha256-${createHash("sha256").update(FORM_SCRIPT).digest("base64")}'; form-action https://github.com; base-uri 'none'; frame-ancestors 'none'`;
const PAGE_HEADERS = Object.freeze({ "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", connection: "close" });
/** What a person reads in the tab GitHub sent back, by outcome: plain words, never a value. */
const TAB_WORDS = Object.freeze({
	created: "GitHub created the App. Go back to the console to write its key on the host; you can close this tab.",
	"state-missing": "This address carries no state, so it is not GitHub's way back to this setup. Nothing was done.",
	"state-mismatch": "This address belongs to another setup, or to none, so it was refused. Nothing was done.",
	"code-missing": "This address carries no code from GitHub. Nothing was done.",
	"code-used": "GitHub's code for this setup was already taken. Go back to the console.",
	"conversion-failed": "GitHub did not turn its code into the App's credentials (a code works once, for an hour). Go back to the console and start again.",
	"conversion-unreachable": "GitHub could not be reached to finish the App. Go back to the console and start again.",
	"session-ended": "This setup has ended. Go back to the console and start again.",
	"form-opened": "GitHub's form for this setup was already opened, and it is served once. Go back to the tab it opened, or stop this setup in the console and start it again.",
});
const tabPage = (text) => `<!doctype html>\n<meta charset="utf-8">\n<title>pi-dispatch: GitHub App</title>\n<p>${text}</p>\n`;

/** The PEM as one `.env` line: its newlines written `\n`, the form `normalizeAppPrivateKey` reads back (config.mjs). */
export function flattenPem(pem) {
	return String(pem).trim().replace(/\r?\n/g, "\\n");
}

/** The default listener seam: an http server bound to `host` on a port of the kernel's choice. */
async function defaultListen(host, handler) {
	const { createServer } = await import("node:http");
	const server = createServer(handler);
	await new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, host, resolve);
	});
	// Closing stops new connections at once; a request in flight (the callback that ended the setup) still gets its page.
	return { port: server.address().port, close: () => { server.close(); server.closeIdleConnections?.(); } };
}

const sameToken = (a, b) => {
	const x = Buffer.from(String(a ?? ""), "utf8");
	const y = Buffer.from(String(b ?? ""), "utf8");
	return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
};

/**
 * One App's setup: `{ start, command, end, ended }`. `send(frame)` writes a frame; every effect is injected (the
 * listener, fetch, GitHub's root, the clock, the random source, the file system and the deployment folder), so the whole
 * flow runs offline in a test against a loopback GitHub.
 */
export function makeGithubAppSession({ send, dir, fs = { ...nodeFs, ...ENV_WRITER_FS }, uid = process.geteuid?.(), fetchFn = fetch, apiRoot = API_ROOT, listen = defaultListen, random = randomBytes, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, limits = GITHUB_APP_LIMITS } = {}) {
	let start = null;
	let keysOf = null;
	let state = null;
	let door = null;
	let port = null;
	const servers = [];
	let app = null;
	let converting = false;
	let written = false;
	let refusals = 0;
	// The form is served once per door, and only while no App was created and no conversion runs (security review of
	// #1265): a form served again would hand out the state for the whole setup.
	let formServed = false;
	let lanServer = null;
	// Callbacks to the listener that carried no state of this setup's: counted, never said (any page in a browser on this
	// host can ask the listener for one, and each would take a place the person's own refusals need).
	let strays = 0;
	let over = null;
	const timers = [];
	const enders = [];

	const answer = (ref, s, reason, extra = {}) => send({ t: "answer", ref, state: s, reason, ...extra });

	async function finish(reason) {
		if (over !== null) return;
		over = reason;
		for (const t of timers) clearTimer(t);
		// The key and the secrets held go with the setup: nothing keeps them past its end.
		app = null;
		for (const s of servers) {
			try {
				s.close();
			} catch {
				/* already closed */
			}
		}
		send({ t: "ended", reason });
		for (const resolve of enders.splice(0)) resolve(reason);
	}

	/** GitHub's way back, from the browser or pasted: judged, then converted once. */
	async function handleCallback({ code, state: given }) {
		if (over !== null) return { reason: "session-ended" };
		if (typeof given !== "string" || given === "") return { reason: "state-missing" };
		if (!sameToken(given, state)) return { reason: "state-mismatch" };
		if (typeof code !== "string" || code === "") return { reason: "code-missing" };
		// Once: the first callback that carries this setup's state takes the conversion, and every later one is refused,
		// whether it replays the same code or brings another.
		if (converting || app !== null) return { reason: "code-used" };
		converting = true;
		let response;
		try {
			response = await fetchFn(`${apiRoot}/app-manifests/${encodeURIComponent(code)}/conversions`, { method: "POST", headers: { accept: "application/vnd.github+json", "user-agent": USER_AGENT }, signal: AbortSignal.timeout(limits.githubMs) });
		} catch {
			await finish("conversion-unreachable");
			return { reason: "conversion-unreachable" };
		}
		let body = null;
		try {
			body = response.status === 201 ? JSON.parse(await response.text()) : (await response.text().catch(() => ""), null);
		} catch {
			body = null;
		}
		const ok = body && Number.isSafeInteger(body.id) && body.id > 0 && typeof body.slug === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(body.slug) && typeof body.pem === "string" && /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(body.pem);
		if (!ok || over !== null) {
			await finish("conversion-failed");
			return { reason: over === "conversion-failed" ? "conversion-failed" : "session-ended" };
		}
		const owner = typeof body.owner?.login === "string" && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(body.owner.login) ? body.owner.login : null;
		const htmlUrl = typeof body.html_url === "string" && body.html_url.startsWith("https://github.com/") && body.html_url.length <= 256 && URL.canParse(body.html_url) ? body.html_url : `https://github.com/apps/${body.slug}`;
		app = { id: body.id, slug: body.slug, owner, htmlUrl, pem: body.pem, webhookSecret: typeof body.webhook_secret === "string" && body.webhook_secret !== "" ? body.webhook_secret : null };
		const facts = { id: app.id, slug: app.slug, owner, htmlUrl };
		closeLan();
		send({ t: "created", app: facts });
		return { app: facts };
	}

	/** The LAN side has one use, the form: it closes once the form was served or GitHub created the App. */
	function closeLan() {
		if (lanServer === null) return;
		try {
			lanServer.close();
		} catch {
			/* already closed */
		}
		lanServer = null;
	}

	function handler(lanSide) {
		return (req, res) => {
			const page = (status, text, headers = {}) => {
				res.writeHead(status, { "content-type": "text/html; charset=utf-8", ...PAGE_HEADERS, ...headers });
				res.end(text);
			};
			let url;
			try {
				url = new URL(req.url, "http://127.0.0.1");
			} catch {
				return page(400, tabPage("Not an address this setup answers."));
			}
			if (req.method !== "GET") return page(405, tabPage("Not an address this setup answers."));
			// The loopback side answers its own name alone (security review of #1265): a page another site serves, asking
			// through a name it made point here, is no browser GitHub sent back.
			if (!lanSide && ![`127.0.0.1:${port}`, `localhost:${port}`].includes(String(req.headers.host ?? "").toLowerCase())) return page(421, tabPage("Not an address this setup answers."));
			const parts = url.pathname.split("/");
			if (parts.length === 3 && parts[1] === "start" && over === null && sameToken(parts[2], door)) {
				if (formServed || app !== null || converting) return page(410, tabPage(TAB_WORDS["form-opened"]));
				formServed = true;
				const postTarget = `${start.org ? `https://github.com/organizations/${encodeURIComponent(start.org)}/settings/apps/new` : "https://github.com/settings/apps/new"}?state=${encodeURIComponent(state)}`;
				const manifest = buildManifest({ name: start.name, redirectUrl: `http://127.0.0.1:${port}/callback`, webhookUrl: start.shape === "webhook" ? start.webhookUrl : undefined, mergeIdentity: start.shape === "merge-identity" });
				page(200, buildFormPage(manifest, postTarget), { "content-security-policy": FORM_POLICY });
				closeLan();
				return;
			}
			// GitHub's way back is on the loopback listener alone: a LAN side never takes a code.
			if (!lanSide && url.pathname === "/callback") {
				// The pasted address's own rule (`githubCallbackQueryOf`): a code or a state that is no token is refused here
				// too, before a state is compared or GitHub is asked.
				const judged = githubCallbackQueryOf(url.searchParams);
				// Said to the console only for a callback that carries this setup's own state: any other is a stray, counted.
				const states = url.searchParams.getAll("state");
				const ours = states.length === 1 && sameToken(states[0], state);
				(judged.refusal ? Promise.resolve({ reason: judged.refusal }) : handleCallback(judged)).then((got) => {
					if (got.app) return page(200, tabPage(TAB_WORDS.created));
					if (!ours) strays += 1;
					else if (refusals < limits.refusalsKept && !["conversion-failed", "conversion-unreachable"].includes(got.reason)) {
						refusals += 1;
						send({ t: "refused", reason: got.reason });
					}
					return page(got.reason === "code-used" ? 409 : 400, tabPage(TAB_WORDS[got.reason] ?? TAB_WORDS["session-ended"]));
				}, () => page(500, tabPage(TAB_WORDS["session-ended"])));
				return;
			}
			return page(404, tabPage("Not an address this setup answers."));
		};
	}

	/** The `.env` this setup writes into, judged by the setup child's own judge (`privateEnv`): the owner's file, 0600. */
	function readEnv() {
		const read = privateEnv(dir, { fs, uid });
		return read.refusal ? { refusal: "env-unsafe" } : { path: read.path, text: String(read.bytes), digest: read.digest, identity: read.identity };
	}

	/** What the write would do: the key file's name and the `.env` lines, each before and after, never a secret. */
	function planWrite() {
		if (app === null) return { refusal: over === null ? "not-created" : "session-ended" };
		if (written) return { refusal: "key-file-exists" };
		if (setupDeploymentIdentity(dir, { fs, uid }) === null) return { refusal: "unsafe-deployment" };
		const env = readEnv();
		if (env.refusal) return env;
		const merge = start.shape === "merge-identity";
		const pemFile = `${merge ? "merge-app" : "github-app"}-${app.slug}.pem`;
		const pemPath = join(dir, pemFile);
		if (fs.existsSync(pemPath)) return { refusal: "key-file-exists" };
		const names = [keysOf.id, keysOf.path, keysOf.inline, "GITHUB_AUTH_SOURCE", "GITHUB_INGEST", "WEBHOOK_SECRET"];
		const now = readEnvAssignments(env.text, names);
		const valueOf = (k) => (typeof now[k]?.value === "string" && now[k].value !== "" ? now[k].value : null);
		// An inline key beside a key file is a refusal at the worker's start (`loadGitHubAuth`): the file this writes would
		// be the second.
		if (valueOf(keysOf.inline) !== null) return { refusal: "key-file-exists" };
		const side = (v) => (v === null ? { set: false, value: null } : { set: true, value: v });
		const lines = [];
		const line = (key, after) => lines.push({ key, before: side(valueOf(key)), after: side(after) });
		if (!merge) line("GITHUB_AUTH_SOURCE", "app");
		line(keysOf.id, String(app.id));
		line(keysOf.path, pemPath);
		// Issue #879, as `setup github` decides it: no webhook writes `poll`; a webhook over an earlier `poll` writes `both`.
		const ingest = merge ? null : start.shape === "no-webhook" ? "poll" : valueOf("GITHUB_INGEST") === "poll" ? "both" : null;
		if (ingest !== null) line("GITHUB_INGEST", ingest);
		const webhookSecret = start.shape !== "webhook" || app.webhookSecret === null ? "none" : valueOf("WEBHOOK_SECRET") === null ? "write" : "kept";
		const plan = { pemFile, lines, ingest, webhookSecret };
		return { plan, pemPath, digest: hash({ env: env.digest, identity: env.identity, dir, pemFile, appId: app.id, lines, webhookSecret }) };
	}

	async function write(expected) {
		const lock = acquireSetupLock(dir, { fs, uid });
		if (lock.refusal) return { state: "refused", reason: lock.refusal };
		try {
			const planned = planWrite();
			if (planned.refusal) return { state: "refused", reason: planned.refusal };
			if (planned.digest !== expected) return { state: "refused", reason: "plan-stale" };
			try {
				// `wx`: an exclusive create, which never follows a link and never writes over a file: a key there may be the
				// only copy of a credential still in use.
				fs.writeFileSync(planned.pemPath, app.pem, { flag: "wx", mode: 0o600 });
			} catch {
				return { state: "refused", reason: "key-file-exists" };
			}
			written = true;
			// Which lines landed, by name, so a write that stopped part way says which it wrote and which it did not.
			const done = [];
			try {
				for (const l of planned.plan.lines) {
					updateEnvFile(join(dir, ".env"), l.key, l.after.value, { fs, narrow: true, overwrite: true });
					done.push(l.key);
				}
				// Never over a secret the `.env` holds: the receiver and the hooks already configured verify with it.
				if (planned.plan.webhookSecret === "write") {
					updateEnvFile(join(dir, ".env"), "WEBHOOK_SECRET", app.webhookSecret, { fs, narrow: true });
					done.push("WEBHOOK_SECRET");
				}
			} catch {
				return { state: "partial", reason: "env-unsafe", written: done };
			}
			return { state: "applied", reason: "ready" };
		} finally {
			lock.release?.();
		}
	}

	/** The installations GitHub lists for the App, read with its own JWT, and the installation id the `.env` holds now. */
	async function planInstallation() {
		if (app === null) return { refusal: over === null ? "not-created" : "session-ended" };
		if (!written) return { refusal: "not-written" };
		let jwt;
		try {
			jwt = mintAppJwt(app.id, app.pem, Math.floor(Number(now()) / 1000));
		} catch {
			return { refusal: "installations-unreachable" };
		}
		let list;
		try {
			const res = await fetchFn(`${apiRoot}/app/installations`, { headers: { authorization: `Bearer ${jwt}`, accept: "application/vnd.github+json", "user-agent": USER_AGENT }, signal: AbortSignal.timeout(limits.githubMs) });
			const text = await res.text();
			if (res.status !== 200) return { refusal: "installations-unreachable" };
			list = JSON.parse(text);
		} catch {
			return { refusal: "installations-unreachable" };
		}
		if (!Array.isArray(list)) return { refusal: "installations-unreachable" };
		const installations = list.filter((i) => Number.isSafeInteger(i?.id) && i.id > 0).map((i) => ({ id: i.id, account: typeof i.account?.login === "string" && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(i.account.login) ? i.account.login : null }));
		if (installations.length === 0) return { refusal: "installations-none" };
		const env = readEnv();
		if (env.refusal) return env;
		const current = readEnvAssignments(env.text, [keysOf.inst])[keysOf.inst]?.value;
		const shown = installations.slice(0, limits.installationsListed);
		const plan = { installations: shown, more: installations.length - shown.length, current: typeof current === "string" && current !== "" ? { set: true, value: current } : { set: false, value: null } };
		return { plan, ids: installations.map((i) => i.id), digest: hash({ env: env.digest, identity: env.identity, ids: installations.map((i) => i.id).sort((a, b) => a - b) }) };
	}

	async function writeInstallation({ id, expected }) {
		const lock = acquireSetupLock(dir, { fs, uid });
		if (lock.refusal) return { state: "refused", reason: lock.refusal };
		try {
			const planned = await planInstallation();
			if (planned.refusal) return { state: "refused", reason: planned.refusal };
			if (planned.digest !== expected) return { state: "refused", reason: "plan-stale" };
			if (!Number.isSafeInteger(id) || !planned.ids.includes(id)) return { state: "refused", reason: "installation-unknown" };
			try {
				const saved = updateEnvFile(join(dir, ".env"), keysOf.inst, String(id), { fs, narrow: true, overwrite: true });
				return { state: saved.changed ? "applied" : "unchanged", reason: "ready" };
			} catch {
				return { state: "unknown", reason: "env-unsafe" };
			}
		} finally {
			lock.release?.();
		}
	}

	/**
	 * The key sealed to another host's published key for one request (`INT-HOST-SEAL-KEY`): only once it is written here,
	 * only as this shape's inline key, only for `env-set`.
	 */
	async function seal({ sealKey, sealKeyId, binding }) {
		if (app === null) return { refusal: over === null ? "not-created" : "session-ended" };
		if (!written) return { refusal: "not-written" };
		if (binding === null || typeof binding !== "object" || binding.key !== keysOf.inline || binding.op !== "env-set") return { refusal: "seal-refused" };
		const value = Buffer.from(flattenPem(app.pem), "utf8");
		try {
			if (value.length > HOST_LIMITS.secretValueMax) return { refusal: "seal-refused" };
			const { sealForHost } = await import("./host-seal.mjs");
			const sealed = sealForHost({ sealKey, sealKeyId, binding: { id: binding.id, host: binding.host, key: binding.key, op: binding.op, requestedAt: binding.requestedAt }, value, random });
			return sealedShape(sealed) ? { sealed } : { refusal: "seal-refused" };
		} catch {
			return { refusal: "seal-refused" };
		} finally {
			value.fill(0);
		}
	}

	return {
		/** Bind the listener and answer the start with `open`: the form's address with its door, and the port. */
		async start(ref, input) {
			start = githubAppStartOf(input);
			if (start === null) {
				answer(ref, "refused", "invalid-request");
				await finish("invalid-request");
				return;
			}
			keysOf = githubAppKeysOf(start.shape);
			state = random(32).toString("base64url");
			door = random(32).toString("base64url");
			try {
				const loop = await listen("127.0.0.1", handler(false));
				servers.push(loop);
				port = loop.port;
				let openUrl = `http://127.0.0.1:${port}/start/${door}`;
				if (start.lan) {
					lanServer = await listen(start.lan, handler(true));
					servers.push(lanServer);
					openUrl = `http://${start.lan}:${lanServer.port}/start/${door}`;
				}
				const startedAt = Number(now());
				timers.push(setTimer(() => { if (app === null) finish("callback-timeout"); }, limits.callbackMs));
				timers.push(setTimer(() => finish("session-timeout"), limits.sessionMs));
				for (const t of timers) t?.unref?.();
				answer(ref, "applied", "ready", { open: { url: openUrl, port, expiresAt: startedAt + limits.callbackMs } });
			} catch {
				answer(ref, "refused", "listen-failed");
				await finish("listen-failed");
			}
		},
		/** One command after the start, answered by its `ref`. */
		async command(msg) {
			const ref = msg.ref;
			if (over !== null) return answer(ref, "refused", "session-ended");
			if (Object.hasOwn(msg, "callback")) {
				const judged = githubCallbackOf(msg.callback, port);
				if (judged.refusal) return answer(ref, "refused", judged.refusal);
				const got = await handleCallback(judged);
				return got.app ? answer(ref, "applied", "ready", { app: got.app }) : answer(ref, "refused", got.reason);
			}
			if (msg.plan === "write") {
				const planned = planWrite();
				return planned.refusal ? answer(ref, "refused", planned.refusal) : answer(ref, "planned", "ready", { plan: planned.plan, digest: planned.digest });
			}
			if (msg.plan === "installation") {
				const planned = await planInstallation();
				return planned.refusal ? answer(ref, "refused", planned.refusal) : answer(ref, "planned", "ready", { plan: planned.plan, digest: planned.digest });
			}
			if (msg.write && typeof msg.write === "object" && typeof msg.write.expected === "string") {
				const got = await write(msg.write.expected);
				return answer(ref, got.state, got.reason, got.written ? { written: got.written } : {});
			}
			if (msg.installation && typeof msg.installation === "object" && typeof msg.installation.expected === "string") {
				const got = await writeInstallation(msg.installation);
				return answer(ref, got.state, got.reason);
			}
			if (msg.seal && typeof msg.seal === "object") {
				const got = await seal(msg.seal);
				return got.refusal ? answer(ref, "refused", got.refusal) : answer(ref, "applied", "ready", { sealed: got.sealed });
			}
			if (msg.end === true) {
				answer(ref, "applied", "ready");
				return finish("cancelled");
			}
			return answer(ref, "refused", "invalid-request");
		},
		end: (reason) => finish(reason),
		ended: () => new Promise((resolve) => {
			if (over !== null) resolve(over);
			else enders.push(resolve);
		}),
		/** For a test: the listener's port, and how many stray callbacks it counted and did not say. */
		port: () => port,
		strays: () => strays,
	};
}

/**
 * The CLI's frames mode: commands from `input`, one JSON line each (the first must be the start), frames to `out`, one
 * line each. Exits 0 once the setup ended.
 */
export async function runGithubAppFrames({ input = process.stdin, out = (line) => process.stdout.write(line), deps = {} } = {}) {
	const send = (frame) => out(`${JSON.stringify(frame)}\n`);
	const session = makeGithubAppSession({ send, dir: deps.dir ?? process.cwd(), ...deps });
	const rl = createInterface({ input, crlfDelay: Infinity });
	let started = false;
	// Commands run one at a time, in order: a write and a seal never cross.
	let chain = Promise.resolve();
	rl.on("line", (line) => {
		if (line.length > 64 * 1024) return;
		let msg;
		try {
			msg = JSON.parse(line);
		} catch {
			return;
		}
		if (msg === null || typeof msg !== "object" || !Number.isSafeInteger(msg.ref) || msg.ref < 0) return;
		if (!started) {
			started = true;
			chain = chain.then(() => (msg.start !== undefined ? session.start(msg.ref, msg.start) : session.start(msg.ref, null)));
			return;
		}
		chain = chain.then(() => session.command(msg)).catch(() => send({ t: "answer", ref: msg.ref, state: "unknown", reason: "process-failed" }));
	});
	// A console that went away ends the setup: nobody is left to confirm a write.
	rl.on("close", () => {
		chain = chain.then(() => session.end("cancelled"));
	});
	await session.ended();
	rl.close();
	await chain.catch(() => {});
	return 0;
}
