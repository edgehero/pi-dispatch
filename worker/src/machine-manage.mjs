/**
 * What a person manages on one machine from any console (issue #1362, INT-HOST-REQUESTS), each a plan that only looks and an apply
 * bound to it. `machine-contract.mjs` has their shapes, `forge-connect.mjs` the one that connects a forge.
 *
 * settings-read   This machine's own settings: its `.env` and its settings.json, for the Settings pages. A secret, and every key no
 *                 browser may write, is named as set and never read out. The answer is kept apart, as a log's is.
 * bundle-try      One project's secret bundle, asked of its resolver here as a job's start would ask it. The answer names the
 *                 variables it gives, never a value: those are dropped as soon as their names are read.
 * updates-look    The daily look for newer packages, now. The worker's own child, one at a time; it publishes its result itself.
 * global-files    The persona, the skills and the model providers every job here gets (`PI_GLOBAL_PI_DIR`), read. A file that holds
 *                 what looks like a secret is named and not read out: it may not be there at all, and a page would show it.
 * global-write    One of them written or taken away, bound to the bytes the person saw. Refused where it would hold a secret, would
 *                 not load, or lies behind a link.
 * mcp-servers     (issue #1323) Entries put in the console's own list of MCP servers (`mcp.integrations.json`), and names taken out.
 *                 This machine merges them into the list it has, so what another person added meanwhile stays.
 */
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { dirname, join } from "node:path";
import { ENV_REGISTRY } from "./env-registry.mjs";
import { frontmatterOf } from "./flow-gate.mjs";
import { findLiteralSecret } from "./import-pi.mjs";
import { judgedEntries } from "./integrations.mjs";
import { MACHINE_LIMITS, skillName, textDigest } from "./machine-contract.mjs";
import { addedMcpText, MCP_ADDED_FILE_NAME, MCP_CONFIG_FILE_NAME, MCP_CONFIG_MAX_BYTES, parseAddedMcp, parseOverlayMcp } from "./mcp-config.mjs";
import { parseModelsJson } from "./models-json.mjs";
import { HOST_SET_KEYS } from "./runtime-settings.mjs";
import { deploymentServiceEnv } from "./service-env.mjs";

const hash = (v) => createHash("sha256").update(typeof v === "string" ? v : JSON.stringify(v)).digest("hex");
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });

/**
 * What a deployment's own files say of its settings, as a page may show them: `{ env, set, pending, unread, overlay }`, or null where its
 * `.env` is not to be trusted or did not read. `env` holds what may be shown, `set` the keys that have a value a page may not; `unread` the
 * keys whose line a service's loader may read differently, so they are neither set nor not set. `running` is the environment the worker
 * started with, and `pending` what its file says otherwise; null where it is not known, and then nothing is said to wait. `overlay()` is
 * its settings.json as read now (`{ overlay }` or `{ invalid }`). A machine answers with it, and a console reads its own machine by it.
 */
export function settingsShown({ dir, running = null, overlay, redact, fs = nodeFs, uid = process.geteuid?.(), platform = process.platform }) {
	const keys = Object.keys(ENV_REGISTRY);
	let read;
	try { read = deploymentServiceEnv({ env: {}, dir, keys, fs, uid, platform }); } catch { read = null; }
	if (!read || read.untrusted || read.unreadable) return null;
	const env = {}, set = [], pending = [];
	// A line its loader may read differently, and a key read by nobody here: neither set nor not set, so the page says "not known".
	const unread = [...new Set([...(read.unread ?? []).map((u) => u.key), ...(read.hazardSkipped ?? [])])].filter((key) => keys.includes(key));
	let left = MACHINE_LIMITS.logAnswerBytes - 32 * 1024;
	/** A value a page may show: no secret by its key, by its look or by what it holds, on one line, and with room left for it. */
	const shows = (entry, value) => !entry.secret && entry.class !== "never" && value.length <= MACHINE_LIMITS.settingMax && !/[\u0000-\u001f\u007f]/.test(value) && !/\/\/[^/\s]*@/.test(value) && redact(value) === value && (left -= Buffer.byteLength(JSON.stringify(value), "utf8")) >= 0;
	for (const key of keys) {
		const value = read.env?.[key];
		const entry = ENV_REGISTRY[key];
		const has = typeof value === "string" && value !== "";
		if (!has || unread.includes(key)) continue;
		// Only what the file says is waited for: a key it does not hold may come from the service itself, which no restart changes.
		if (running !== null && entry.component.includes("worker") && running[key] !== value) pending.push(key);
		if (shows(entry, value)) env[key] = value;
		else set.push(key);
	}
	let own = null;
	try { own = overlay(); } catch { own = null; }
	const file = own === null || own.invalid ? null : Object.fromEntries(HOST_SET_KEYS.filter((key) => Object.hasOwn(own.overlay ?? {}, key)).map((key) => [key, JSON.stringify(own.overlay[key])]).filter(([, text]) => text.length <= MACHINE_LIMITS.settingMax && redact(text) === text && (left -= Buffer.byteLength(JSON.stringify(text), "utf8")) >= 0));
	return { env, set, pending, unread, overlay: file };
}

/** A person's request for this machine's settings, answered with what `settingsShown` says of them. */
export function makeSettingsRead({ host, dir, running = {}, overlay, redact, fs = nodeFs, uid = process.geteuid?.(), platform = process.platform }) {
	const digest = hash({ op: "settings-read", host });
	const plan = (shown = null) => ({ shown });
	return {
		plan: async () => ({ state: "planned", reason: "ready", digest, plan: plan() }),
		async apply(_input, expected) {
			if (expected !== digest) return refused("plan-stale");
			const shown = settingsShown({ dir, running, overlay, redact, fs, uid, platform });
			return shown === null ? refused("env-unsafe") : { state: "applied", reason: "ready", effects: ["read-settings"], plan: plan(shown) };
		},
	};
}

/**
 * `bundles()` answers this machine's bindings as its triggers file has them, `{ id: { project, resolver, ref, ... } }`, or throws where it
 * does not read; `resolve(binding)` is the job's own resolver (`secret-bundles.mjs`), names and values, of which the names alone go on.
 */
export function makeBundleTry({ host, bundles, resolve }) {
	const look = ({ bundle }) => {
		let all;
		try { all = bundles(); } catch { return refused("bundles-unread"); }
		if (!Object.hasOwn(all ?? {}, bundle)) return refused("bundle-unknown");
		return { binding: { id: bundle, ...all[bundle] }, digest: hash({ op: "bundle-try", host, bundle, bound: all[bundle] }) };
	};
	const plan = (bundle, shown = null) => ({ bundle, shown });
	return {
		async plan(input) { const got = look(input); return got.state ? got : { state: "planned", reason: "ready", digest: got.digest, plan: plan(input.bundle) }; },
		async apply(input, expected) {
			const got = look(input);
			if (got.state) return got;
			if (got.digest !== expected) return refused("plan-stale");
			let read;
			try { read = await resolve(got.binding); } catch { read = { unreachable: true }; }
			const names = read?.ok === true ? Object.keys(read.vars ?? {}).sort() : [];
			const state = read?.ok === true ? "ok" : read?.reserved !== undefined ? "reserved" : read?.profileUnknown !== undefined ? "resolver-unknown" : read?.ambiguous !== undefined ? "resolver-twice" : read?.unreachable ? "unreachable" : "refused";
			const listed = names.filter((name) => /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name)).slice(0, MACHINE_LIMITS.bundleNames);
			return { state: "applied", reason: "ready", effects: ["try-bundle"], plan: plan(input.bundle, { state, names: listed, more: names.length - listed.length }) };
		},
	};
}

/** `runs()` the worker's own runner of the look, or null where this machine does not look (`PI_UPDATES_LOOK`). */
export function makeUpdatesLook({ host, runs }) {
	const digest = hash({ op: "updates-look", host });
	const plan = () => ({ state: "planned", reason: "ready", digest, plan: { running: runs()?.isRunning?.() === true } });
	return {
		plan: async () => (runs() ? plan() : refused("look-off")),
		async apply(_input, expected) {
			const look = runs();
			if (!look) return refused("look-off");
			if (expected !== digest) return refused("plan-stale");
			if (look.isRunning()) return { state: "unchanged", reason: "running" };
			void Promise.resolve(look.runOnce()).catch(() => {});
			return look.isRunning() ? { state: "applied", reason: "ready", effects: ["start-look"] } : refused("process-failed");
		},
	};
}

const PERSONA = "APPEND_SYSTEM.md";
const MODELS = "models.json";
/** Where one of the files lies in the overlay. `name` is a skill's folder, held to the contract's charset before it comes here. */
const placeOf = (dir, { file, name }) => join(dir, ...(file === "skill" ? ["skills", name, "SKILL.md"] : [file === "persona" ? PERSONA : MODELS]));

const holdsSecret = (file, text, redact) => {
	if (redact(text) !== text) return true;
	const parsed = file === "models" ? parseModelsJson(text) : {};
	return parsed.value !== undefined && findLiteralSecret(parsed.value) !== null;
};
/** Why a text may not be this file, or null: what a job could not load is refused here, not found by the next job. A console asks it at the preview, the machine again at the apply. */
export function globalTextProblem({ file, name }, text, { redact }) {
	if (Buffer.byteLength(text, "utf8") > MACHINE_LIMITS.globalTextBytes || text.trim() === "" || text.includes("\u0000")) return "global-invalid";
	if (holdsSecret(file, text, redact)) return "global-secret";
	if (file === "models" && parseModelsJson(text).error) return "global-invalid";
	if (file === "skill") {
		const lines = frontmatterOf(Buffer.from(text, "utf8"))?.lines ?? [];
		const said = (key) => lines.map((line) => new RegExp(`^${key}:[ \\t]*(\\S.*)$`).exec(line)?.[1].trim().replace(/^(["'])(.*)\1$/, "$2")).find((v) => v !== undefined) ?? null;
		if (said("description") === null || (said("name") !== null && said("name") !== name)) return "global-invalid";
	}
	return null;
}

/** What a flag or a variable is named for whose value is a secret: its last word, `--api-key` and `--token`, never `--token-env` or `--key-file`. */
const SECRET_WORDS = new Set(["password", "passwd", "pwd", "token", "secret", "key", "apikey", "credential", "credentials", "pat"]);
const namesSecret = (name) => SECRET_WORDS.has(name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase().split(/[^a-z]+/).filter(Boolean).at(-1));
/** Options that take a credential and do not say so in their last word, and headers that carry one. */
const CREDENTIAL_FLAGS = new Set(["auth", "bearer", "user", "authorization", "cookie"]);
const HEADER_SECRET_RE = /auth|key|token|secret|cookie|passw|credential/i;
const literal = (value) => value !== "" && !value.includes("${");
/** Twenty letters and digits in one run, both among them: the shape of a key nobody has a rule for. Words joined by `_` or `-` are a name. */
const UUID = /\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/i;
const opaque = (text) => UUID.test(text) || (text.replace(/\$\{[^}]*\}/g, " ").match(/[A-Za-z0-9]{20,}/g) ?? []).some((run) => /[0-9]/.test(run) && /[A-Za-z]/.test(run));
/** Whether a command's arguments or an address's path hold a value where a reference (`${NAME}`) belongs. */
function typedSecret({ url, args = [], description = "" }) {
	if (opaque(String(description))) return true;
	// The references first: an address, once parsed, writes them in percent codes.
	if (url !== undefined) return opaque(new URL(url.replace(/\$\{[^}]*\}/g, "-")).pathname);
	return args.some((arg, i) => {
		const pair = /^-{0,2}([A-Za-z][\w.-]*)=(.*)$/.exec(arg);
		const header = /^([A-Za-z][\w-]*):\s*(\S.*)$/.exec(arg);
		if (header && HEADER_SECRET_RE.test(header[1]) && literal(header[2])) return true;
		if (pair) return (namesSecret(pair[1]) && literal(pair[2])) || opaque(arg);
		const next = args[i + 1];
		return opaque(arg) || (/^--?[A-Za-z]/.test(arg) && (namesSecret(arg) || CREDENTIAL_FLAGS.has(arg.replace(/^-+/, "").toLowerCase())) && next !== undefined && !/^(?:--[A-Za-z][\w-]*(?:=.*)?|-[A-Za-z]+)$/.test(next) && literal(next));
	});
}
/** Whether an entry the overlay's rules took holds what looks like a secret. Its headers and its environment are references by those rules, and `Bearer ${NAME}` only looks like a key. */
export const entryHoldsSecret = (entry, redact) => { const said = JSON.stringify({ ...entry, headers: undefined, env: undefined }); return redact(said) !== said || typedSecret(entry); };
const ordered = (v) => (v !== null && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, ordered(v[k])])) : Array.isArray(v) ? v.map(ordered) : v);
const same = (a, b) => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));

/** `redact(text)` doctor's rule for what looks like a secret (this deployment's own values and every known token's shape). */
export function makeGlobalFiles({ host, dir, fs = nodeFs, uid = process.geteuid?.(), redact, lock = () => ({ release() {} }), random = randomBytes }) {
	const max = MACHINE_LIMITS.globalTextBytes;
	/** `{ text, digest, bytes }`, null where it is not there, or throws where it is no plain file of ours. */
	function read(path) {
		let st;
		try { st = fs.lstatSync(path); } catch (error) { if (error?.code === "ENOENT") return null; throw error; }
		if (!st.isFile() || st.nlink !== 1 || st.size > 1024 * 1024) throw Object.assign(new Error("not a plain file"), { code: "UNSAFE" });
		const text = fs.readFileSync(path, "utf8");
		return { text, digest: textDigest(text), bytes: Buffer.byteLength(text, "utf8") };
	}
	/** The folder itself and those under it on the way to a file are real folders of ours: a link would lead the write elsewhere. */
	function plainFolders(path) {
		for (let at = dirname(path); ; at = dirname(at)) {
			let st = null;
			try { st = fs.lstatSync(at); } catch (error) { if (error?.code !== "ENOENT" || at === dir) throw error; }
			if (st !== null && (!st.isDirectory() || (uid !== undefined && st.uid !== uid) || (st.mode & 0o022) !== 0)) throw Object.assign(new Error("unsafe folder"), { code: "UNSAFE" });
			if (at === dir) return;
		}
	}
	const readDigest = hash({ op: "global-files", host, dir });

	/** `text` over the file at `path`, whole or not at all: a new file of ours renamed over it, so a link there is replaced, never followed. */
	function put(path, text) {
		fs.mkdirSync(dirname(path), { recursive: true, mode: 0o755 });
		const tmp = `${path}.${random(6).toString("hex")}.tmp`;
		try {
			fs.writeFileSync(tmp, text, { mode: 0o644, flag: "wx" });
			fs.renameSync(tmp, path);
		} catch (error) {
			try { fs.unlinkSync(tmp); } catch { /* never made */ }
			throw error;
		}
	}

	/** What `mcp-servers` would write, or why not. Its `before` are the entries it replaces or takes out, for Undo. */
	function listed({ set, remove }) {
		if (!dir) return refused("no-overlay-dir");
		const path = join(dir, MCP_ADDED_FILE_NAME);
		let had, own;
		try {
			if (!fs.lstatSync(dir).isDirectory()) return refused("no-overlay-dir");
			plainFolders(path);
			had = read(path);
			own = read(join(dir, MCP_CONFIG_FILE_NAME));
		} catch (error) {
			return refused(error?.code === "ENOENT" ? "no-overlay-dir" : "global-unsafe");
		}
		let there = {}, theirs = {}, taken;
		try {
			if (had !== null) { parseAddedMcp(had.text); there = JSON.parse(had.text).mcpServers ?? {}; }
			// Both lists refuse a name that stands in both, so one that is there is never added here.
			const read = own === null ? { servers: {}, refused: [] } : parseOverlayMcp(own.text);
			theirs = read.servers;
			taken = [...Object.keys(theirs), ...read.refused.map((r) => r.name)];
		} catch {
			return refused("mcp-list-unread");
		}
		if (Object.keys(set).length > 0 && judgedEntries(set).problem) return refused("global-invalid");
		if (Object.values(set).some((entry) => entryHoldsSecret(entry, redact))) return refused("global-secret");
		if (Object.keys(set).some((name) => taken.includes(name))) return refused("mcp-name-taken");
		const added = Object.keys(set).filter((name) => !Object.hasOwn(there, name)).sort();
		const changed = Object.keys(set).filter((name) => Object.hasOwn(there, name) && !same(there[name], set[name])).sort();
		const removed = remove.filter((name) => Object.hasOwn(there, name)).sort();
		if (added.length + changed.length + removed.length === 0) return { state: "unchanged", reason: "ready" };
		const text = addedMcpText(had?.text ?? null, { set, remove: removed });
		if (Buffer.byteLength(text, "utf8") > MCP_CONFIG_MAX_BYTES) return refused("global-invalid");
		// An entry a hand wrote with a key in it is refused by every reader, and is not read out here either.
		const before = Object.fromEntries([...changed, ...removed].map((name) => [name, there[name]]).filter(([name, entry]) => !judgedEntries({ [name]: entry }).problem && !entryHoldsSecret(entry, redact)));
		// Whose host is still used by a server that stays, in either list: closing it would cut that one off.
		const hostOf = (entry) => { try { return new URL(entry.url).hostname; } catch { return null; } };
		const stay = new Set([...Object.entries(there).filter(([name]) => !removed.includes(name)).map(([, entry]) => entry), ...Object.values(theirs)].map(hostOf));
		const stays = [...new Set(removed.map((name) => hostOf(there[name])))].filter((name) => name !== null && stay.has(name)).slice(0, 16);
		return { path, text, plan: { added, changed, removed, before, stays }, digest: hash({ op: "mcp-servers", host, dir, was: had?.digest ?? null, own: own?.digest ?? null, set: ordered(set), removed }) };
	}

	function planned(input) {
		if (!dir) return refused("no-overlay-dir");
		const path = placeOf(dir, input);
		let before;
		try {
			if (!fs.lstatSync(dir).isDirectory()) return refused("no-overlay-dir");
			plainFolders(path);
			before = read(path);
		} catch (error) {
			return refused(error?.code === "ENOENT" ? "no-overlay-dir" : "global-unsafe");
		}
		if ((before?.digest ?? null) !== input.was) return refused("plan-stale");
		if (input.becomes === null) {
			if (input.file === "skill" && fs.readdirSync(dirname(path)).length > 1) return refused("skill-holds-more");
		} else if (input.text !== undefined) {
			const problem = globalTextProblem(input, input.text, { redact });
			if (problem) return refused(problem);
		}
		return { path, plan: { file: input.file, name: input.name ?? null, before: before === null ? null : { bytes: before.bytes }, after: input.becomes === null ? "gone" : "written" }, digest: hash({ op: "global-write", host, dir, file: input.file, name: input.name ?? null, was: input.was, becomes: input.becomes }) };
	}

	return {
		"global-files": {
			plan: async () => (dir ? { state: "planned", reason: "ready", digest: readDigest, plan: { shown: null } } : refused("no-overlay-dir")),
			async apply(_input, expected) {
				if (!dir) return refused("no-overlay-dir");
				if (expected !== readDigest) return refused("plan-stale");
				let left = MACHINE_LIMITS.logAnswerBytes - 16 * 1024;
				const shownOf = (place) => {
					let got;
					try { got = read(placeOf(dir, place)); } catch { return { bytes: null, digest: null, text: null, why: "unsafe" }; }
					if (got === null) return null;
					const size = Buffer.byteLength(JSON.stringify(got.text), "utf8");
					const why = got.bytes > max || size > left ? "large" : holdsSecret(place.file, got.text, redact) ? "secret" : place.file === "models" && parseModelsJson(got.text).error ? "invalid" : null;
					if (why === null) left -= size;
					return { bytes: got.bytes, digest: got.digest, text: why === null ? got.text : null, why };
				};
				try {
					fs.readdirSync(dir);
				} catch {
					return refused("no-overlay-dir");
				}
				const persona = shownOf({ file: "persona" }), models = shownOf({ file: "models" });
				let names = [];
				try { names = fs.readdirSync(join(dir, "skills"), { withFileTypes: true }).filter((e) => e.isDirectory() && skillName(e.name)).map((e) => e.name).sort(); } catch { names = []; }
				const skills = [];
				for (const name of names) {
					if (skills.length >= MACHINE_LIMITS.skillsListed) break;
					const got = shownOf({ file: "skill", name });
					if (got !== null) skills.push({ name, ...got });
				}
				return { state: "applied", reason: "ready", effects: ["read-global"], plan: { shown: { persona, models, skills, more: Math.max(0, names.length - MACHINE_LIMITS.skillsListed) } } };
			},
		},
		"global-write": {
			async plan(input) { const got = planned(input); return got.state ? got : { state: "planned", reason: "ready", digest: got.digest, plan: got.plan }; },
			async apply(input, expected) {
				const held = lock();
				if (held?.refusal) return refused(held.refusal);
				try {
					const got = planned(input);
					if (got.state) return got;
					if (got.digest !== expected) return refused("plan-stale");
					if (input.becomes === null) {
						fs.unlinkSync(got.path);
						if (input.file === "skill") try { fs.rmdirSync(dirname(got.path)); } catch { /* a file made there meanwhile stays */ }
					} else {
						put(got.path, input.text);
					}
					return { state: "applied", reason: "ready", effects: ["write-global"], plan: got.plan };
				} catch {
					return refused("process-failed");
				} finally {
					held?.release?.();
				}
			},
		},
		"mcp-servers": {
			async plan(input) { const got = listed(input); return got.state ? got : { state: "planned", reason: "ready", digest: got.digest, plan: got.plan }; },
			async apply(input, expected) {
				const held = lock();
				if (held?.refusal) return refused(held.refusal);
				try {
					const got = listed(input);
					if (got.state) return got;
					if (got.digest !== expected) return refused("plan-stale");
					put(got.path, got.text);
					return { state: "applied", reason: "ready", effects: ["write-mcp-list"], plan: got.plan };
				} catch {
					return refused("process-failed");
				} finally {
					held?.release?.();
				}
			},
		},
	};
}
