/**
 * What a folder of `PI_DISPATCH_RUN_ROOTS` may be, judged by the machine it lies on before the list is saved (issue #1362,
 * `DES-AGENT-LIMITS`). A run edits such a folder in place, and an agent may start one, so none may hold, or lie in, what this machine
 * keeps for itself: the deployment's folder with its `.env`, a folder or file a setting names, or an account's own keys.
 *
 * Only a folder the change ADDS is judged: one that is already there was somebody's choice at this machine, and taking another away
 * must not wait for it.
 */
import * as nodeFs from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ENV_REGISTRY } from "./env-registry.mjs";

/** `folder-missing`: no such folder here. `folder-own-files`: it holds, or lies in, pi-dispatch's own files or an account's keys. */
export const RUN_ROOT_REASONS = Object.freeze(["folder-missing", "folder-own-files"]);
/** Where an account keeps its keys, under its home folder. */
const HOME_KEYS = Object.freeze([".ssh", ".aws", ".azure", ".config", ".docker", ".gnupg", ".kube", ".netrc", ".npmrc", ".git-credentials", ".pi", ".pi-dispatch"]);
const PLACE = /_(?:FILE|DIR|PATH|ROOTS)$/;
/**
 * Where the machine and its account keep what they run or read by themselves: programs, services that start alone, a shell's own files.
 * A run that edits one edits what this machine does next. In the home folder that is every hidden folder, `Library` and `bin`.
 */
const SYSTEM = Object.freeze(["/bin", "/sbin", "/lib", "/usr", "/etc", "/boot", "/System", "/Library", "/opt/homebrew"]);
const HOME_OWN = (name) => name.startsWith(".") || name === "Library" || name === "bin";
const PACKAGE = join(dirname(fileURLToPath(import.meta.url)), "..");
/** The node that runs this worker: its own folder and its library, and not all that stands beside them (`~/bin/node` is no claim on the home folder). */
const nodeFolders = (execPath) => [dirname(execPath), join(dirname(dirname(execPath)), "lib", "node_modules")];

/** The paths this machine keeps for itself, from the environment its worker starts with and the folders `config` resolved. */
export function ownPaths({ env = {}, dir, config = null, home = homedir(), execPath = process.execPath }) {
	const named = Object.keys(ENV_REGISTRY).filter((key) => PLACE.test(key) && key !== "PI_DISPATCH_RUN_ROOTS").flatMap((key) => (typeof env[key] === "string" ? env[key].split(key.endsWith("_ROOTS") ? delimiter : "\0") : []));
	// Where this worker looks for a program by its name. npm's own are a project's, and say nothing about the machine.
	// env-internal PATH: where this machine finds its own programs, which no folder of an agent may hold.
	const programs = (env.PATH ?? "").split(delimiter).filter((p) => isAbsolute(p) && !/[\\/]node_modules[\\/]\.bin[\\/]?$/.test(p));
	const resolved = config === null ? [] : Object.entries(config).filter(([key, value]) => typeof value === "string" && /(?:Dir|File|Path)$/.test(key)).map(([, value]) => value);
	return [...new Set([dir, PACKAGE, ...nodeFolders(execPath), ...programs, ...SYSTEM, ...named, ...resolved, ...HOME_KEYS.map((name) => join(home, name))].map((p) => (typeof p === "string" ? p.trim() : "")).filter(isAbsolute))];
}

const identity = (st) => `${st.dev}:${st.ino}`;
/** The identities of what `path` names and of every folder above it; of its nearest folder that is there where it is not. */
function upwards(path, fs) {
	const out = new Set();
	let at = path;
	for (;;) {
		try { at = (fs.realpathSync.native ?? fs.realpathSync)(at); break; } catch (error) {
			if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR") throw error;
			const up = dirname(at);
			if (up === at) return out;
			at = up;
		}
	}
	for (;;) {
		out.add(identity(fs.statSync(at)));
		const up = dirname(at);
		if (up === at) return out;
		at = up;
	}
}

/** Null where a run may be started in `folder` and under it, else a reason of `RUN_ROOT_REASONS`. What cannot be read is no all-clear. */
export function runRootProblem(folder, { own, home = homedir(), fs = nodeFs }) {
	let self, above;
	try {
		const st = fs.statSync(folder);
		if (!st.isDirectory()) return "folder-missing";
		self = identity(st);
		above = upwards(folder, fs);
	} catch {
		return "folder-missing";
	}
	try {
		const real = fs.realpathSync.native ?? fs.realpathSync;
		const inHome = relative(real(home), real(folder)).split(sep)[0];
		if (inHome !== ".." && HOME_OWN(inHome)) return "folder-own-files";
	} catch {
		return "folder-own-files";
	}
	try {
		for (const path of own) {
			let there = null;
			try { there = fs.statSync(path); } catch (error) { if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR") throw error; }
			if (there?.isDirectory() && above.has(identity(there))) return "folder-own-files";
			if (upwards(path, fs).has(self)) return "folder-own-files";
		}
	} catch {
		return "folder-own-files";
	}
	return null;
}
