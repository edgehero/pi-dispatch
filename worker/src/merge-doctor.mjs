/**
 * Doctor's merge grant lines (issue #834): whether the merge identity is set up as the worker will load it, and whether
 * every grant in `merge` mode can merge on this deployment (`mergeGrantChecks`, local only). Since issue #1228, when a
 * merge identity is set up, doctor also reads GitHub with it (`mergeGrantNetworkChecks`): whether it is installed on
 * each repository a merge-mode grant names, whether that repository's default branch is ready for merging, and a warning
 * for any repository the triggers file names whose default branch requires no approving review at all. Bounded: at
 * most `MERGE_DOCTOR_LIMIT` repositories, `MERGE_DOCTOR_MS` each, the rest counted as not checked.
 */
import { Octokit } from "@octokit/rest";
import { loadMergeIdentity } from "./config.mjs";
import { makeGitHubAuth } from "./get-token.mjs";
import { octokitLogOptions } from "./octokit-log.mjs";
import { branchWord } from "./merge-gate.mjs";
import * as gateReads from "./merge-gate-reads.mjs";

export const MERGE_DOCTOR_LIMIT = 5;
export const MERGE_DOCTOR_MS = 10_000;

/** What a branch word means on a doctor line. */
const BRANCH_LINE = Object.freeze({
	ready: "ready: it requires an approving review, dismisses stale approvals and names its checks",
	"no-review": "requires no approving review",
	"stale-kept": "keeps approvals after a push",
	"no-checks": "names no required checks",
	"code-owners": "requires a code owner's review, which the merge identity cannot give",
	unknown: "could not be read",
});

/** The grants doctor judges, from parsed triggers: `{ label, mode, repo }`. */
export function mergeGrantsOf(triggers, labelOf) {
	return triggers.map((t, index) => ({ t, index })).filter(({ t }) => t.run?.mergeGrant !== undefined)
		.map(({ t, index }) => ({ label: labelOf(t, index), mode: t.run.mergeGrant.mode, repo: t.run.repository ?? t.on?.repo ?? null }));
}

/**
 * The lines: the identity's settings (refused as the worker refuses them, its key file kept private), and a FAILURE for
 * a grant in merge mode the deployment cannot honor, since every run of it is left for a person.
 */
export function mergeGrantChecks({ env, grants, fileExists, modeOf = () => null }) {
	const checks = [];
	let identity = null;
	let refused = null;
	try { identity = loadMergeIdentity(env, fileExists); } catch (error) { refused = error?.message ?? "refused"; }
	const fix = "run `pi-dispatch setup github --merge-identity` -- it makes the second App and writes MERGE_APP_* (docs/merge-grant.md)";
	if (refused !== null) checks.push({ ok: false, label: `merge identity: ${refused} -- the worker refuses to start (exit 2)`, fix });
	else if (identity !== null) {
		checks.push({ ok: true, label: `merge identity set (MERGE_APP_ID ${identity.appId}), another App than the jobs' own` });
		if (identity.privateKeyPath !== null) {
			const mode = modeOf(identity.privateKeyPath);
			if (Number.isSafeInteger(mode) && (mode & 0o077) !== 0) checks.push({ ok: false, warn: true, label: `merge identity key ${identity.privateKeyPath} is readable by other local users (mode ${(mode & 0o777).toString(8)}): it approves and merges wherever that App is installed`, fix: `chmod 600 ${identity.privateKeyPath}` });
		}
	}
	const merging = grants.filter((g) => g.mode === "merge");
	for (const g of merging) {
		if (refused === null && identity === null) checks.push({ ok: false, label: `${g.label}: its merge grant is in merge mode, and no merge identity is set up -- every run is left merge-identity-missing`, fix });
		else if ((env.GITHUB_AUTH_SOURCE ?? "gh") !== "app") checks.push({ ok: false, label: `${g.label}: its merge grant is in merge mode, and the jobs do not run as a GitHub App (GITHUB_AUTH_SOURCE is not app) -- every run is left merge-identity-missing`, fix: "set GITHUB_AUTH_SOURCE=app (`pi-dispatch setup github`), so a pull request is the jobs' App's and the merge identity's approval is another identity's" });
		else checks.push({ ok: true, label: `${g.label}: merge grant in merge mode${g.repo ? ` on ${g.repo}` : ""}; the gate reads the identity's installation and the branch's requirements before every merge` });
	}
	const shadow = grants.length - merging.length;
	if (shadow > 0) checks.push({ ok: true, label: `${shadow} merge grant${shadow === 1 ? "" : "s"} in shadow mode: the gate records what it would do and merges nothing` });
	return checks;
}

/**
 * The GitHub lines (issue #1228). Reads with the merge identity, minted read only for one repository at a time. Never
 * throws: every failure is a line. `seams` replace the App auth and the request for the tests; no test reaches GitHub.
 */
export async function mergeGrantNetworkChecks({ env, grants, repositories = [], fileExists, makeAuth = makeGitHubAuth, requestFor = (token) => new Octokit({ auth: token, ...octokitLogOptions(() => {}) }).request, read = gateReads, limit = MERGE_DOCTOR_LIMIT, deadlineMs = MERGE_DOCTOR_MS }) {
	let identity = null;
	try { identity = loadMergeIdentity(env, fileExists); } catch { return []; }
	if (identity === null) return [];
	const merging = new Set(grants.filter((g) => g.mode === "merge" && typeof g.repo === "string").map((g) => g.repo));
	// A merge-mode grant's repository first, then the others the file names, each once.
	const all = [...merging, ...repositories.filter((r) => !merging.has(r))].filter((r, i, list) => typeof r === "string" && list.indexOf(r) === i);
	if (all.length === 0) return [];
	// The App's own reads happen here too, so they are held to the same deadline as each repository's.
	const within = (promise) => {
		let timer;
		const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve({ timedOut: true }), deadlineMs); });
		return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
	};
	let auth;
	try {
		auth = await within(makeAuth(identity, {}));
		if (auth?.timedOut) return [{ ok: false, warn: true, label: `merge identity: its App did not answer within ${deadlineMs / 1000} s, so no repository's branch was checked` }];
	} catch (error) { return [{ ok: false, warn: true, label: `merge identity: its App could not be reached to read GitHub (${error?.piDispatchConfig ? "refused" : "unavailable"}), so no repository's branch was checked` }]; }
	const checks = [];
	for (const repo of all.slice(0, limit)) {
		const forGrant = merging.has(repo);
		checks.push(lineOf(repo, forGrant, await within(judgeRepo(repo)), deadlineMs));
	}
	if (all.length > limit) checks.push({ ok: true, label: `merge identity: ${all.length - limit} more repositor${all.length - limit === 1 ? "y" : "ies"} not checked (doctor reads at most ${limit})` });
	return checks;

	async function judgeRepo(repo) {
		let token;
		try { token = await auth.mintToken({ kind: "github", repo, permissions: { contents: "read", administration: "read", metadata: "read" } }); }
		catch (error) { return { installed: false, refused: error?.piDispatchConfig === true }; }
		try {
			const request = requestFor(token);
			const branch = await read.defaultBranchOf({ request, repo });
			if (branch === null) return { installed: true, word: "unknown" };
			const rules = await read.branchRequirementsOf({ request, repo, branch });
			const classic = await read.classicProtectionOf({ request, repo, branch });
			return { installed: true, branch, word: branchWord(read.strictestRequirements(rules, classic)) };
		} catch {
			return { installed: true, word: "unknown" };
		}
	}
}

/** One repository's line: a merge-mode grant's fails where it cannot merge; any other only warns on a branch with no review. */
function lineOf(repo, forGrant, outcome, deadlineMs) {
	const fix = "require an approving review on the default branch, dismiss stale approvals and name its required checks (a ruleset or a classic rule); docs/merge-grant.md";
	if (outcome.timedOut) return { ok: false, warn: true, label: `merge identity: ${repo} did not answer within ${deadlineMs / 1000} s, so its branch was not checked` };
	// A mint GitHub did not refuse (a 5xx, a timeout) is no verdict on the installation: said as such, never "not installed".
	if (!outcome.installed && !outcome.refused) return { ok: false, warn: true, label: `merge identity: a token for ${repo} could not be minted (GitHub did not answer), so its branch was not checked` };
	if (!outcome.installed) {
		return forGrant
			? { ok: false, label: `merge identity: not installed on ${repo}, or without a permission doctor reads with, and a merge-mode grant names it: every run there is left merge-identity-missing`, fix: "install the merge identity's App on that repository with Contents and Pull requests write, Administration and Metadata read (its settings, Install App)" }
			: { ok: true, label: `merge identity: not installed on ${repo}, so its default branch's protection was not read` };
	}
	const where = `${repo}${outcome.branch ? `'s ${outcome.branch}` : "'s default branch"}`;
	if (forGrant) {
		if (outcome.word === "ready") return { ok: true, label: `merge identity: installed on ${repo}, and ${where} is ${BRANCH_LINE.ready}` };
		return { ok: false, label: `merge identity: ${where} ${BRANCH_LINE[outcome.word] ?? BRANCH_LINE.unknown}, so a merge-mode grant there merges nothing (branch-not-ready)`, fix };
	}
	if (outcome.word === "no-review") return { ok: false, warn: true, label: `${where} requires no approving review: a job's token can merge its own green pull request there today, grant or not`, fix };
	return { ok: true, label: `merge identity: ${where} ${BRANCH_LINE[outcome.word] ?? BRANCH_LINE.unknown}` };
}
