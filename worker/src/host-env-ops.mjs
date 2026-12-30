/**
 * A host's own settings, changed when a person asked from the console (issue #1293, `INT-HOST-REQUESTS` `env-set`,
 * `env-unset`, `overlay-set`, `overlay-unset`; `INT-ENV-REGISTRY`). Two files, each written by the host itself through
 * its existing safe writer, never by the console over the network:
 *
 *   the `.env`      through `updateEnvFile` (a 0600 exclusive temp file, O_NOFOLLOW, the judged bytes re-checked before
 *                   the rename, the mode narrowed to the owner), for a key the registry classes `remote`, or `local`
 *                   where the console's own setup child asks (`origin: "child"`); a `never` key is refused here, and a
 *                   secret unless its value came sealed to this host's key (`secret: true`, `INT-HOST-SEAL-KEY`): a
 *                   sealed value for a key that is no secret is refused too (`key-not-secret`).
 *   settings.json   through `writeOverlay` (`HOST_SET_KEYS`, its refusal of a file it cannot read, the file it read
 *                   re-checked before the rename), applied by the worker at the next job's start with no restart.
 *
 * Each is a plan first: the key's state now (its value, for a key that is not a secret), the value it would get, judged
 * by the registry's parser and then by the worker's own `loadConfig` over the environment the worker would start with,
 * so a value the worker would refuse at boot is refused here as `invalid-value`, its text never echoed. The plan's digest
 * binds the file's bytes (never exposed), so an apply over a file that changed since the preview is `plan-stale`.
 */
import * as nodeFs from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { ENV_VALUE_UNWRITABLE, ENV_WRITER_FS, planEnvEdit, updateEnvFile } from "./env-file.mjs";
import { delimitedList, workerName } from "./config.mjs";
import { judgeScript } from "./script-roots.mjs";
import { ownPaths, runRootProblem } from "./run-roots.mjs";
import { deploymentServiceEnv } from "./service-env.mjs";
import { envChangeWidens, envKeyOf, envKeyOrSlotOf, envValueProblem } from "./env-registry.mjs";
import { privateEnv } from "./setup-host.mjs";
import { HOST_SET_KEYS, readOverlayDocument, settingsVersionFor, validateOverlay, writeOverlay } from "./runtime-settings.mjs";
import { HOST_PERSON_KEYS, HOST_PERSON_TEXT_MAX, labelsFromText } from "./host-labels.mjs";
import { isNoLimit } from "./no-limit.mjs";

const hash = (value) => createHash("sha256").update(typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest("hex");
const refused = (reason) => ({ refusal: reason });

/** The overlay keys whose value is a whole number (`maxTurns` or the word that lifts it); the rest are kept as the string a person typed. */
const OVERLAY_INT_KEYS = Object.freeze(["maxTurns", "dailyCap", "weeklyCap", "monthlyCap", "maxTokens", "dailyTokenCap", "concurrency", "softHoldPct"]);
/** What an overlay value shown back may be: a short line, nothing else. */
const shown = (value) => (value === null ? null : Array.isArray(value) ? value.join(", ") : String(value));
/** How long a typed value may be: a machine's labels and its description are longer than any other setting (issue #1321). */
const typedMax = (key) => (HOST_PERSON_KEYS.includes(key) ? HOST_PERSON_TEXT_MAX : 128);

/** The key that names the folders of this machine's own scripts (`DES-SCRIPT-ROOTS`). */
const FOLDERS = "PI_SCRIPT_ROOTS";

/**
 * The `.env` change a person asked for, planned: `{ refusal }`, or `{ entry, key, before, after, widens, unchanged, read,
 * unset }` where `before` and `after` are the file's value and the new one (null for unset). `bootCheck(env)` throws for
 * an environment the worker refuses to start on; it is asked of the process's environment with the change and without,
 * so only a refusal the change brings counts.
 */
export function planEnvChange({ op, key, value, dir, fs = nodeFs, uid = process.geteuid?.(), platform = process.platform, processEnv = {}, bootCheck = null, jobPaths = null, ownPathsNow = null, origin = "queue", secret = false }) {
	// Issue #1293 (PR 5): a sealed value may name a provider's API key slot too; a plain one only the registry's keys.
	const entry = secret ? envKeyOrSlotOf(key) : envKeyOf(key);
	if (!entry) return refused("key-unknown");
	// Issue #1361: the machine's own name has one door, a rename (`machine-rename.mjs`), which moves what goes by it.
	const rename = origin === "rename" && key === "PI_WORKER_NAME" && op === "env-set";
	// And a machine that has no name gets one from its own console alone: the one it already goes by, so nothing moves.
	const naming = origin === "child" && key === "PI_WORKER_NAME" && op === "env-set";
	// And where Valkey listens: its own plan (valkey-listen.mjs), in the setup child alone.
	const listen = origin === "valkey-listen" && key === "PI_VALKEY_LISTEN";
	// Issue #1762: and the two that hold this machine's own way into Valkey, by `valkey-own.mjs` alone, which tried them first.
	const own = origin === "valkey-own" && op === "env-set" && (key === "VALKEY_URL" || key === "VALKEY_PASSWORD");
	if (entry.class === "never" && !rename && !naming && !listen && !own) return refused("key-never");
	if (entry.secret && !secret) return refused("key-secret");
	if (secret && (!entry.secret || (origin !== "queue" && !own) || op !== "env-set")) return refused("key-not-secret");
	const unset = op === "env-unset";
	// A secret's plan has no value yet (it comes sealed with the apply alone): its slot is read, and nothing judged of it.
	const slotOnly = secret && value === null;
	if (!unset && !slotOnly && envValueProblem(key, value, { secret }) !== null) return refused("invalid-value");
	const read = privateEnv(dir, { fs, uid });
	if (read.refusal) return refused("env-unsafe");
	let declared;
	try {
		declared = deploymentServiceEnv({ env: {}, dir, keys: [key, ...(entry.scripts ? [FOLDERS] : [])], fs, uid, platform });
	} catch {
		return refused("env-unsafe");
	}
	if (!declared || declared.untrusted || declared.unreadable || declared.hazardSkipped?.length || declared.unread?.length) return refused("env-unsafe");
	// Issue #1362: a script of this machine is chosen from another console only where its own `PI_SCRIPT_ROOTS` names folders, as its
	// next start reads them. Every other `local` key is this machine's console's alone.
	const roots = entry.scripts ? delimitedList(declared.env?.[FOLDERS] ?? processEnv[FOLDERS]) : [];
	if (entry.class === "local" && origin !== "child" && roots.length === 0) return refused("key-local");
	const before = typeof declared.env?.[key] === "string" ? declared.env[key] : null;
	// A secret's slot is set where it holds a value (whitespace included), as a provider key's is; nothing of it leaves here.
	if (slotOnly) return { entry, key, secret: true, slotSet: before !== null && before !== "", before: null, after: null, unset: false, widens: entry.widens !== null, unchanged: false, read };
	const after = unset ? null : value;
	// Judged here and again before each run; a folder list that leaves out a script in use would silence it, so that one is moved first.
	if (after !== null && (roots.length > 0 || key === FOLDERS)) {
		const inUse = () => ["PI_ON_FAILURE", "PI_ON_NEEDS_PERSON", "PI_WAIT_PROFILES", "PI_HEALTH_PROBES"].flatMap((name) => {
			const set = deploymentServiceEnv({ env: {}, dir, keys: [name], fs, uid, platform })?.env?.[name];
			return typeof set === "string" && set !== "" ? envKeyOf(name).scripts(set) : [];
		});
		try {
			for (const script of entry.scripts ? entry.scripts(after) : inUse()) {
				const { problem } = judgeScript(script, { roots: entry.scripts ? roots : delimitedList(after), jobPaths, fs, uid, platform });
				if (problem) return refused(problem);
			}
		} catch {
			return refused("env-unsafe");
		}
	}
	// Issue #1362: a folder the change adds for runs is judged by the machine it lies on (`run-roots.mjs`).
	if (after !== null && key === "PI_DISPATCH_RUN_ROOTS") {
		const had = delimitedList(before ?? "");
		const added = delimitedList(after).filter((folder) => !had.includes(folder));
		try {
			const own = added.length > 0 ? (ownPathsNow?.() ?? ownPaths({ env: processEnv, dir })) : [];
			for (const folder of added) { const problem = runRootProblem(folder, { own, fs }); if (problem) return refused(problem); }
		} catch {
			return refused("folder-own-files");
		}
	}
	if (naming && (before || processEnv[key])) return refused("key-never");
	if (naming && value !== workerName({})) return refused("invalid-value");
	// The worker's own boot judgement of the environment it would start with: one the change makes it refuse is refused
	// here, before anything is written, and one it already refused is not blamed on this change.
	if (typeof bootCheck === "function" && entry.component.includes("worker")) {
		const next = { ...processEnv };
		if (after === null) delete next[key];
		else next[key] = after;
		const fails = (env) => { try { bootCheck(env); return false; } catch { return true; } };
		if (fails(next) && !fails(processEnv)) return refused("invalid-value");
	}
	let edit;
	try {
		edit = planEnvEdit(read.bytes, read.path, key, after ?? "", { overwrite: true, platform, unset });
	} catch (error) {
		return refused(error?.code === ENV_VALUE_UNWRITABLE ? "invalid-value" : "env-unsafe");
	}
	if (edit.error) return refused("env-unsafe");
	if (secret) return { entry, key, secret: true, slotSet: before !== null && before !== "", before: null, after, unset, widens: entry.widens !== null, unchanged: !edit.changed, read };
	return { entry, key, before, after, unset, widens: envChangeWidens(key, before, after), unchanged: !edit.changed, read };
}

/**
 * Write a planned `.env` change, the judged bytes re-checked at the read and again at the rename (`plan-stale` when the
 * file moved since), as the setup child writes a provider key: `{ state, reason }`.
 */
export function writeEnvChange(planned, { dir, fs = nodeFs, uid = process.geteuid?.(), platform = process.platform, also = [] }) {
	const before = planned.read;
	const expected = () => {
		const now = privateEnv(dir, { fs, uid });
		if (now.refusal || hash(now.identity) !== hash(before.identity) || now.digest !== before.digest) throw Object.assign(new Error("stale env input"), { code: "SETUP_STALE" });
	};
	const guarded = { ...ENV_WRITER_FS, ...fs, readFileSync(p, ...args) {
		if (p !== before.path) return fs.readFileSync(p, ...args);
		// The writer transforms exactly the judged bytes: re-reading the path could copy a competing edit.
		expected();
		return Buffer.from(before.bytes);
	}, renameSync(from, to) {
		expected();
		fs.renameSync(from, to);
	} };
	try {
		const saved = updateEnvFile(before.path, planned.key, planned.after ?? "", { fs: guarded, platform, narrow: true, overwrite: true, unset: planned.unset, also });
		return saved.changed ? { state: "applied", reason: "ready" } : { state: "unchanged", reason: "ready" };
	} catch (error) {
		if (error?.code === "SETUP_STALE") return { state: "refused", reason: "plan-stale" };
		// A write that failed, as on a full disk, and a file that is as it was: that is no change, and is said as one.
		try { expected(); return { state: "refused", reason: "process-failed" }; } catch { return { state: "unknown", reason: "process-failed" }; }
	}
}

/**
 * The half made copy an edit of the `.env` left beside it when its process ended (`updateEnvFile` refuses every later edit over one),
 * taken away. Only for a caller that holds the setup lock and has that very edit's journal (issue #1361): nobody else edits then. Only
 * this account's own file; the `.env` itself still stands whole, since the copy takes its place in one step.
 */
export function dropCutEnvEdit({ dir, fs = nodeFs, uid = process.geteuid?.() }) {
	try {
		const path = `${fs.realpathSync(join(dir, ".env"))}.tmp`;
		const st = fs.lstatSync(path);
		if (st.isFile() && st.uid === uid && st.nlink === 1 && (st.mode & 0o022) === 0) fs.unlinkSync(path);
	} catch { /* none there, or not ours: the edit itself says so */ }
}

/**
 * The env facts a plan shows: the key, its value now and after (null for unset), and whether the change widens. A
 * secret's sides are set or not set alone, never a value (`secretFacts`).
 */
export function envFacts(planned) {
	if (planned.secret === true) return { key: planned.key, before: { set: planned.slotSet === true, value: null }, after: { set: true, value: null }, widens: planned.widens === true };
	return { key: planned.key, before: { set: planned.before !== null, value: planned.before }, after: { set: planned.after !== null, value: planned.after }, widens: planned.widens === true };
}

/**
 * What a plan of a `.env` change binds: the file's bytes and identity, the key and the value, never shown. A secret's
 * plan has no value to bind (it comes sealed with the apply): the slot it saw set or not, in place of it.
 */
export function envDigestInputs(planned) {
	if (planned.secret === true) return { env: planned.read.digest, identity: planned.read.identity, key: planned.key, secret: true, slotSet: planned.slotSet === true };
	return { env: planned.read.digest, identity: planned.read.identity, key: planned.key, after: planned.after === null ? null : hash(planned.after), unset: planned.unset };
}

/**
 * The overlay change a person asked for, planned: `{ refusal }` or `{ key, before, after, unchanged, path, read,
 * candidate }`. A file the reader refuses is never written over (`settings-invalid`), its fix being the file's.
 */
export function planOverlayChange({ op, key, value, path, fs = nodeFs }) {
	if (!HOST_SET_KEYS.includes(key)) return refused("key-unknown");
	const unset = op === "overlay-unset";
	let typed = null;
	if (!unset) {
		if (typeof value !== "string" || value === "" || value.trim() !== value || value.length > typedMax(key) || /[\u0000-\u001f\u007f]/.test(value)) return refused("invalid-value");
		if (key === "maxTurns" && isNoLimit(value)) typed = value;
		else if (OVERLAY_INT_KEYS.includes(key)) {
			if (!/^[0-9]{1,12}$/.test(value)) return refused("invalid-value");
			typed = Number(value);
		} else if (key === "hostLabels") typed = labelsFromText(value);
		else typed = value;
	}
	const read = readOverlayDocument(path, { fs });
	if (read.invalid) return refused("settings-invalid");
	const candidate = { ...read.overlay };
	if (unset) delete candidate[key];
	else candidate[key] = typed;
	// Judged with the version the writer will stamp (issue #1456): a value that needs one is no fault of the value.
	if (validateOverlay({ ...candidate, version: settingsVersionFor(candidate) }).invalid) return refused("invalid-value");
	const before = Object.hasOwn(read.overlay, key) ? shown(read.overlay[key]) : null;
	const after = unset ? null : shown(typed);
	return { key, before, after, unchanged: before === after, path, read, candidate };
}

/** Write a planned overlay change through `writeOverlay`, the file it read re-checked before the rename. */
export function writeOverlayChange(planned, { fs = nodeFs } = {}) {
	const got = writeOverlay(planned.path, planned.candidate, { fs, carry: planned.read.carry, expect: [{ path: planned.path, text: planned.read.text }] });
	if (got.ok) return { state: "applied", reason: "ready" };
	return /changed after this change was built|could not be read/.test(String(got.invalid ?? "")) ? { state: "refused", reason: "plan-stale" } : { state: "unknown", reason: "process-failed" };
}

/** The settings file this host's worker reads: its `PI_SETTINGS_FILE` or the account default, against its folder. */
export function overlayPathOf(settingsFile, dir) {
	return resolve(dir, settingsFile);
}
