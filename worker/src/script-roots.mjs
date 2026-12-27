/**
 * The folders this machine's own scripts may live in (`PI_SCRIPT_ROOTS`, issue #1362, `DES-SCRIPT-ROOTS`): the failure script
 * (`PI_ON_FAILURE`), the one for what waits for a person (`PI_ON_NEEDS_PERSON`, issue #1326), the wait checks (`PI_WAIT_PROFILES`) and the health probes (`PI_HEALTH_PROBES`, issue #1316), which the worker
 * runs outside every sandbox, as its own account.
 *
 * Unset is as it always was: each is written in this machine's `.env` alone, and nothing here judges them. Set, a person may choose
 * them from any console, and every one, wherever it was written, must stand up to `scriptProblem`: at the save, and again before
 * each run, since a file is swapped or opened up long after somebody chose it. The variable itself is changed on this
 * machine alone (`env-registry.mjs`, class `local`): a bound widened from the surface it bounds is no bound.
 *
 * Secret resolvers keep `PI_SECRET_RESOLVER_ROOTS`, a list of its own: a folder of notification scripts is no reason to resolve secrets there.
 */
import * as nodeFs from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { envelopeInsideJobPaths } from "./envelope.mjs";
import { scriptsExposed } from "./private-store-boundary.mjs";
import { withinRoots } from "./secret-profiles.mjs";

/**
 * Why a script may not run here. `script-outside`: its real path is in none of the folders. `script-not-runnable`: not there, no file,
 * or not executable. `script-writable`: another account can change it, a folder above it, or a second name of it.
 * `script-job-reach`: a job can write where it lies, so a job could choose what this machine runs.
 */
export const SCRIPT_REASONS = Object.freeze(["script-outside", "script-not-runnable", "script-writable", "script-job-reach"]);
/** At most this many folders are read, and this many scripts of them named to a person. */
export const SCRIPT_ROOTS_MAX = 8;

const real = (fs, path) => (fs.realpathSync.native ?? fs.realpathSync)(path);

/**
 * Whether only this account or root can change what `path` names: the file or folder, and every folder above it. A folder that
 * everyone may write in is no danger with the sticky bit, where nobody renames what another owns. Windows has no such bits to read.
 */
function onlyOurs(path, { fs, uid, platform }) {
	if (platform === "win32") return true;
	for (let at = path, first = true; ; first = false) {
		const st = fs.statSync(at);
		if (st.uid !== uid && st.uid !== 0) return false;
		if ((st.mode & 0o022) !== 0 && (first || (st.mode & 0o1000) === 0)) return false;
		if (first && st.isFile() && st.nlink > 1) return false;
		const up = dirname(at);
		if (up === at) return true;
		at = up;
	}
}

/**
 * `{ path }`, the real path to run, or `{ problem }` with a reason of `SCRIPT_REASONS`. `jobPaths` is what a job can write to
 * (`scriptJobPaths`), and one that cannot be said (`null`) is no script's all-clear.
 */
export function judgeScript(script, { roots, jobPaths, fs = nodeFs, uid = process.geteuid?.(), platform = process.platform }) {
	let path;
	try {
		path = real(fs, script);
		const st = fs.statSync(path);
		if (!st.isFile() || (st.mode & 0o111) === 0) return { problem: "script-not-runnable" };
	} catch {
		return { problem: "script-not-runnable" };
	}
	const folders = roots.flatMap((root) => { try { return isAbsolute(root) ? [real(fs, root)] : []; } catch { return []; } });
	if (!folders.some((folder) => folder !== path && withinRoots(path, [folder]))) return { problem: "script-outside" };
	try {
		if (!onlyOurs(path, { fs, uid, platform })) return { problem: "script-writable" };
		const paths = typeof jobPaths === "function" ? jobPaths() : jobPaths;
		if (!paths || envelopeInsideJobPaths(path, paths, { realpathSync: (p) => real(fs, p), statSync: fs.statSync }) !== null) return { problem: "script-job-reach" };
	} catch {
		return { problem: "script-job-reach" };
	}
	return { path };
}

/**
 * Where a job can write on this machine, for `judgeScript`: the folders jobs run in and are given (`envelopeJobPaths`), and pi-dispatch's
 * own stores that hold what a job wrote (its workspace, its kept run, its sandbox, a resident's folder, its artifacts).
 */
export function scriptJobPaths(paths, config) {
	return {
		...paths,
		runRoots: (paths.runRoots ?? []).filter((root) => typeof root === "string" && isAbsolute(root)),
		cronFolders: [...(paths.cronFolders ?? []), config.jobsDir, config.sandboxDir, config.residentsDir, config.artifactsDir, config.logsDir, config.sessionsDir].filter((p) => typeof p === "string" && p !== ""),
	};
}

/**
 * The path to run, or null, for the runners' own probe (`realExecutablePath`, `realProbePath`): judged where this machine has folders, else as it
 * always was. A script that is refused is a line in the log with its reason, never its path.
 */
export function makeScriptGate({ roots, jobPaths, probe, log = () => {}, ...io }) {
	if (!Array.isArray(roots) || roots.length === 0) return probe;
	return (script) => {
		const { path = null, problem } = judgeScript(script, { roots, jobPaths, ...io });
		if (problem) try { log("script_refused", { reason: problem }); } catch { /* the caller must never throw over a log */ }
		return path;
	};
}

const DOCTOR_WORDS = Object.freeze({
	"script-outside": ["is in none of the folders PI_SCRIPT_ROOTS names", "move it into one of them, or add its folder to PI_SCRIPT_ROOTS on this machine"],
	"script-not-runnable": ["is not an executable file", "put the script there and make it executable (chmod 700)"],
	"script-writable": ["can be changed by another account", "make this account or root the owner of the script and of every folder above it, take write access from group and others (chmod go-w), and leave it no second hard link"],
	"script-job-reach": ["lies where a job can write", "move the scripts out of every folder that jobs run in, that a trigger names or that pi-dispatch keeps runs in"],
});

/**
 * Doctor's lines on this machine's scripts: none without `PI_SCRIPT_ROOTS`. The folders are a fact; a script in use that may not run
 * is a failure, since the failure script stays silent, a job that waits on a check is refused and a target goes unmeasured. A line that
 * failed is published, so it names a script by its setting and its name, never by its path. doctor.mjs names the fact by its mark.
 */
export function scriptDoctorChecks({ roots, onFailure = null, onNeedsPerson = null, waitProfiles = {}, healthProbes = {}, jobPaths, jobFolders = [], ...io }) {
	if (roots.length === 0) return [];
	const out = [{ ok: true, about: "folders", label: `PI_SCRIPT_ROOTS: a person may choose the two notification scripts, the wait checks and the health probes from any console, in ${roots.join(", ")}` }];
	const used = [...(onFailure === null ? [] : [["The failure script (PI_ON_FAILURE)", onFailure, "it is not run, so nobody hears of a failure"]]), ...(onNeedsPerson === null ? [] : [["The script for what waits for a person (PI_ON_NEEDS_PERSON)", onNeedsPerson, "it is not run, so nobody hears that something waits"]]), ...Object.keys(waitProfiles).sort().map((name) => [`Wait check ${name}`, waitProfiles[name], "every job that waits on it is refused before it spends"]), ...Object.keys(healthProbes).sort().map((name) => [`Health probe ${name}`, healthProbes[name], "a target that names it is not known here"])];
	for (const [what, script, costs] of used) {
		const { problem } = judgeScript(script, { roots, jobPaths, ...io });
		if (problem) out.push({ ok: false, label: `${what} ${DOCTOR_WORDS[problem][0]}, so ${costs}`, fix: DOCTOR_WORDS[problem][1] });
	}
	const refused = [...new Set(jobFolders)].filter((folder) => { try { return scriptsExposed(folder, roots, { fs: io.fs ?? nodeFs }); } catch { return true; } }).length;
	if (refused > 0) out.push({ ok: false, label: `${refused} ${refused === 1 ? "folder that automations work in holds, or lies" : "folders that automations work in hold, or lie"} in, a folder PI_SCRIPT_ROOTS names, so every job there is refused before it starts`, fix: "give the scripts a folder of their own, outside every folder jobs work in" });
	return out;
}
