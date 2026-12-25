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
 */
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { dirname, join } from "node:path";
import { ENV_REGISTRY } from "./env-registry.mjs";
import { frontmatterOf } from "./flow-gate.mjs";
import { findLiteralSecret } from "./import-pi.mjs";
import { MACHINE_LIMITS, skillName, textDigest } from "./machine-contract.mjs";
import { parseModelsJson } from "./models-json.mjs";
import { HOST_SET_KEYS } from "./runtime-settings.mjs";
import { deploymentServiceEnv } from "./service-env.mjs";

const hash = (v) => createHash("sha256").update(typeof v === "string" ? v : JSON.stringify(v)).digest("hex");
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });

/** `running` is the environment this worker started with, `overlay()` its settings.json as read now (`{ overlay }` or `{ invalid }`). */
export function makeSettingsRead({ host, dir, running = {}, overlay, redact, fs = nodeFs, uid = process.geteuid?.(), platform = process.platform }) {
	const digest = hash({ op: "settings-read", host });
	const plan = (shown = null) => ({ shown });
	const keys = Object.keys(ENV_REGISTRY);
	return {
		plan: async () => ({ state: "planned", reason: "ready", digest, plan: plan() }),
		async apply(_input, expected) {
			if (expected !== digest) return refused("plan-stale");
			let read;
			try { read = deploymentServiceEnv({ env: {}, dir, keys, fs, uid, platform }); } catch { read = null; }
			if (!read || read.untrusted || read.unreadable) return refused("env-unsafe");
			const env = {}, set = [], pending = [];
			let left = MACHINE_LIMITS.logAnswerBytes - 32 * 1024;
			/** A value a page may show: no secret by its key, by its look or by what it holds, on one line, and with room left for it. */
			const shows = (entry, value) => !entry.secret && entry.class !== "never" && value.length <= MACHINE_LIMITS.settingMax && !/[\u0000-\u001f\u007f]/.test(value) && !/\/\/[^/\s]*@/.test(value) && redact(value) === value && (left -= Buffer.byteLength(JSON.stringify(value), "utf8")) >= 0;
			for (const key of keys) {
				const value = read.env?.[key];
				const entry = ENV_REGISTRY[key];
				const has = typeof value === "string" && value !== "";
				if (entry.component.includes("worker") && (has ? running[key] !== value : typeof running[key] === "string" && running[key] !== "")) pending.push(key);
				if (!has) continue;
				if (shows(entry, value)) env[key] = value;
				else set.push(key);
			}
			let own = null;
			try { own = overlay(); } catch { own = null; }
			const file = own === null || own.invalid ? null : Object.fromEntries(HOST_SET_KEYS.filter((key) => Object.hasOwn(own.overlay ?? {}, key)).map((key) => [key, JSON.stringify(own.overlay[key])]).filter(([, text]) => text.length <= MACHINE_LIMITS.settingMax && redact(text) === text && (left -= Buffer.byteLength(JSON.stringify(text), "utf8")) >= 0));
			return { state: "applied", reason: "ready", effects: ["read-settings"], plan: plan({ env, set, pending, overlay: file }) };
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
					const why = got.bytes > max || size > left ? "large" : holdsSecret(place.file, got.text, redact) ? "secret" : null;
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
						fs.mkdirSync(dirname(got.path), { recursive: true, mode: 0o755 });
						const tmp = `${got.path}.${random(6).toString("hex")}.tmp`;
						try {
							fs.writeFileSync(tmp, input.text, { mode: 0o644, flag: "wx" });
							fs.renameSync(tmp, got.path);
						} catch (error) {
							try { fs.unlinkSync(tmp); } catch { /* never made */ }
							throw error;
						}
					}
					return { state: "applied", reason: "ready", effects: ["write-global"], plan: got.plan };
				} catch {
					return refused("process-failed");
				} finally {
					held?.release?.();
				}
			},
		},
	};
}
