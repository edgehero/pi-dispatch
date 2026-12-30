/**
 * What the console's pages read of a machine that gets ready by itself (issue #1762): `setup-ready.json` and `setup-listen.json`, held to their
 * shape. `setup-ready.mjs` and `setup-listen.mjs` write them. A LEAF of its own, since those two can start a worker and run doctor, and the
 * console bundles everything it can reach (`console-bundle.test.mjs`).
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";

const instant = (v) => Number.isSafeInteger(v) && v >= 0;
export const SETUP_READY_FILE = "setup-ready.json";
/** The four a machine needs, in the order the page counts them. */
export const SETUP_READY_PARTS = Object.freeze(["queue", "proxy", "worker", "image"]);
export const SETUP_READY_STATES = Object.freeze(["to-do", "working", "ready", "failed"]);
/** Why a part did not start, a closed list: the page has a sentence for each. `engine` is Docker or Podman itself not answering. */
export const SETUP_READY_REASONS = Object.freeze(["engine", "queue", "proxy", "worker", "image", "busy", "stopped"]);
/** What it saw is kept for the page's fold: the last of what `up` printed, without a key. */
export const SAW_MAX = 2000;
const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;
/** The file held to its shape: `{ v, yes: { at, by }, at, pid, engine, parts, saw }`, or null for anything else. */
export function setupReadyOf(raw) {
	if (raw === null || typeof raw !== "object" || raw.v !== 1 || !instant(raw.yes?.at) || !NAME_RE.test(raw.yes?.by ?? "")) return null;
	const parts = {};
	for (const name of SETUP_READY_PARTS) {
		const part = raw.parts?.[name];
		if (!SETUP_READY_STATES.includes(part?.state)) return null;
		const done = Number.isSafeInteger(part.done) && Number.isSafeInteger(part.of) && part.done >= 0 && part.done <= part.of && part.of <= 1000 ? { done: part.done, of: part.of } : {};
		parts[name] = { state: part.state, ...(part.state === "failed" ? { reason: SETUP_READY_REASONS.includes(part.reason) ? part.reason : name } : {}), ...done };
	}
	return { v: 1, yes: { at: raw.yes.at, by: raw.yes.by }, at: instant(raw.at) ? raw.at : raw.yes.at, pid: Number.isSafeInteger(raw.pid) && raw.pid > 0 ? raw.pid : null, engine: raw.engine === "podman" ? "podman" : "docker", parts, saw: typeof raw.saw === "string" ? raw.saw.slice(-SAW_MAX) : "" };
}
/** This account's own file and nobody else's to write, or null. */
export function readSetupReady(dir, { fs = nodeFs, uid = process.geteuid?.() } = {}) {
	try {
		const path = join(dir, SETUP_READY_FILE), st = fs.lstatSync(path);
		if (!st.isFile() || st.uid !== uid || (st.mode & 0o022) || st.size > 16_384) return null;
		return setupReadyOf(JSON.parse(fs.readFileSync(path, "utf8")));
	} catch { return null; }
}
export const setupReadyDone = (doc) => SETUP_READY_PARTS.every((name) => doc?.parts?.[name]?.state === "ready");

export const SETUP_LISTEN_FILE = "setup-listen.json";
export const SETUP_LISTEN_STATES = Object.freeze(["working", "ready", "failed"]);
export const SETUP_LISTEN_REASONS = Object.freeze(["busy", "settings", "receiver", "worker"]);
export const REPOS_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}(?:,[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}){0,11}$/;

export function setupListenOf(raw) {
	if (raw === null || typeof raw !== "object" || raw.v !== 1 || !instant(raw.at) || !SETUP_LISTEN_STATES.includes(raw.state)) return null;
	return { v: 1, at: raw.at, pid: Number.isSafeInteger(raw.pid) && raw.pid > 0 ? raw.pid : null, state: raw.state, ...(typeof raw.repos === "string" && REPOS_RE.test(raw.repos) ? { repos: raw.repos } : {}), ...(raw.state === "failed" ? { reason: SETUP_LISTEN_REASONS.includes(raw.reason) ? raw.reason : "receiver" } : {}) };
}
/** This account's own file and nobody else's to write, or null. */
export function readSetupListen(dir, { fs = nodeFs, uid = process.geteuid?.() } = {}) {
	try {
		const path = join(dir, SETUP_LISTEN_FILE), st = fs.lstatSync(path);
		if (!st.isFile() || st.uid !== uid || (st.mode & 0o022) || st.size > 4096) return null;
		return setupListenOf(JSON.parse(fs.readFileSync(path, "utf8")));
	} catch { return null; }
}
