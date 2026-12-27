/**
 * Doctor's merge grant lines (issue #834): whether the merge identity is set up as the worker will load it, and whether
 * every grant in `merge` mode can merge on this deployment (`mergeGrantChecks`, local only). Since issue #1228, when a
 * merge identity is set up, doctor also reads GitHub with it (`mergeGrantNetworkChecks`): whether it is installed on
 * each repository a merge-mode grant names, whether that repository's default branch is ready for merging, and a warning
 * for any repository the triggers file names whose default branch requires no approving review at all. Bounded: at
 * most `MERGE_DOCTOR_LIMIT` repositories, `MERGE_DOCTOR_MS` each, the rest counted as not checked. Since issue #1231 a
 * Forgejo grant is judged by Forgejo's identity, `FORGEJO_MERGE_TOKEN` (`forgejoMergeNetworkChecks`): its account, its
 * admin role on each repository a merge-mode grant names, and that default branch. Since issue #1250 a GitLab grant is
 * judged by GitLab's, `GITLAB_MERGE_TOKEN` (`gitlabMergeNetworkChecks`): its account, whether it may merge into each such
 * default branch, and whether that branch is ready.
 */
import { memberRepo } from "./roadmap-items.mjs";
import { Octokit } from "@octokit/rest";
import { loadForgejoMergeIdentity, loadGitLabMergeIdentity, loadMergeIdentity } from "./config.mjs";
import { forgejoBranchWord, gitlabBranchWord } from "./merge-gate-forges.mjs";
import * as forgejoReads from "./merge-gate-forgejo-reads.mjs";
import * as gitlabReads from "./merge-gate-gitlab-reads.mjs";
import { makeGitHubAuth } from "./get-token.mjs";
import { SAME_CHANGE_GIT_MIN, gitOlderThan, parseGitVersion } from "./git-version.mjs";
import { octokitLogOptions } from "./octokit-log.mjs";
import { branchWord } from "./merge-gate.mjs";
import * as gateReads from "./merge-gate-reads.mjs";
import { gitHubChangeLacks } from "./protected-change-forges.mjs";
import { classMode, modeClassesOf } from "./merge-grant.mjs";
import { PROTECTED_CHANGE_GATE } from "./protected-paths.mjs";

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

/** The grants doctor judges, from parsed triggers: `{ label, mode, only, repo }`, `mode` `merge` where any class asks for it and `only` those that do where not all. */
export function mergeGrantsOf(triggers, labelOf) {
	return triggers.map((t, index) => ({ t, index })).filter(({ t }) => t.run?.mergeGrant !== undefined)
		.map(({ t, index }) => ({ label: labelOf(t, index), kind: t.run.kind, ...modeSaid(t.run.mergeGrant), paths: t.run.mergeGrant.paths, classes: t.run.mergeGrant.classes ?? null, ...(t.run.mergeGrant.together === true && { together: true }), from: t.run.mergeGrant.from ?? ["cron"], repo: t.run.repository ?? t.on?.repo ?? null }));
}

/**
 * Issue #1654: a git too old to say that a new commit is still the change a review judged (merge-review.mjs `sameChange`), or one that did
 * not say its version. `labels` are the automations whose changes get a review. Nothing where git is new enough, and never a failure:
 * every review still runs, and what it costs is a review paid for again.
 */
export function sameChangeGitChecks({ labels, gitVersion }) {
	const version = parseGitVersion(gitVersion);
	const min = SAME_CHANGE_GIT_MIN.join(".");
	if (labels.length === 0 || (version !== null && !gitOlderThan(version, SAME_CHANGE_GIT_MIN))) return [];
	const costs = `when a new commit only brings the default branch in, each review of ${labels.join(", ")} runs again and is paid for again`;
	return [{ ok: false, warn: true, label: version === null ? `reviews: \`git --version\` did not answer, so whether git is ${min} or newer is not known. Below it, ${costs}` : `reviews: git ${version.join(".")} is older than ${min}: ${costs}`, fix: `install git ${min} or newer on the worker's PATH` }];
}

/** Which classes, where not all of them are. */
const onlyFor = (g) => (Array.isArray(g.only) ? ` for its ${g.only.join(" and ")} changes` : "");

function modeSaid(grant) {
	const merging = modeClassesOf(grant).filter((cls) => classMode(grant, cls) === "merge");
	return { mode: merging.length > 0 ? "merge" : "shadow", only: merging.length > 0 && merging.length < modeClassesOf(grant).length ? merging : null };
}

/** What a path pattern starts with before its first wildcard: two patterns can only meet where one's start is the other's too. */
const startOf = (glob) => glob.split(/[*?]/, 1)[0];
const canMeet = (a, b) => startOf(a).startsWith(startOf(b)) || startOf(b).startsWith(startOf(a));

/**
 * Issue #1315: the deployment's own floor in words, and each class path that no path of its grant can ever meet, so a person who mistyped one
 * learns that it sorts nothing. Whether two patterns meet is judged on their plain start alone, so only a sure miss is named.
 */
export function mergeClassChecks({ grants, floor = [] }) {
	const checks = [];
	if (floor.length > 0) checks.push({ ok: true, label: `merge floor: ${floor.length} path${floor.length === 1 ? "" : "s"} no grant merges (${floor.slice(0, 5).join(", ")}${floor.length > 5 ? `, and ${floor.length - 5} more` : ""}), beside what pi-dispatch itself leaves to a person` });
	for (const g of grants) {
		for (const [cls, globs] of Object.entries(g.classes ?? {})) {
			const dead = globs.filter((glob) => !g.paths.some((path) => canMeet(glob, path)));
			if (dead.length > 0) checks.push({ ok: false, warn: true, label: `${g.label}: its merge grant's class ${cls} lists ${dead.join(", ")}, which none of the grant's paths reaches, so it sorts nothing`, fix: "correct the path, or add it to the grant's paths too: a class only sorts what the paths let through (docs/merge-grant.md, Low, normal and person)" });
		}
	}
	return checks;
}

/**
 * Issue #1319: a grant that merges the parts of a change together, in a deployment with no project such a change could span. A warning: each change
 * then merges alone, as without it. `projects` as loaded, or null where they could not be read and nothing is said of them.
 */
export function mergeTogetherChecks({ grants, projects }) {
	const holds = grants.filter((g) => g.together);
	if (holds.length === 0 || projects === null || projects.some((p) => p.members.filter((m) => memberRepo(m) !== null).length > 1)) return [];
	return holds.map((g) => ({ ok: false, warn: true, label: `${g.label}: its merge grant holds the parts of a change together, but no project has two repositories, so each change merges alone`, fix: "put the repositories that change together in one project (docs/projects.md), or take together off the grant (docs/merge-grant.md)" }));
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
	// Issue #1359: the line that says whether this worker has a merge identity carries `about` ("identity", or "identity-none" where
	// a GitHub grant is declared and none is set up), which doctor.mjs turns into a named check id, so the console reads each worker's
	// answer on an automation's Merging tab by its id and never by its words.
	if (refused !== null) checks.push({ ok: false, label: `merge identity: ${refused} -- the worker refuses to start (exit 2)`, fix, about: "identity" });
	else if (identity === null && grants.some((g) => (g.kind ?? "github") === "github")) checks.push({ ok: true, label: "merge identity: none set up; a grant in shadow mode needs none, and in merge mode its runs are left merge-identity-missing", about: "identity-none" });
	else if (identity !== null) {
		checks.push({ ok: true, label: `merge identity set (MERGE_APP_ID ${identity.appId}), another App than the jobs' own`, about: "identity" });
		if (identity.privateKeyPath !== null) {
			const mode = modeOf(identity.privateKeyPath);
			if (Number.isSafeInteger(mode) && (mode & 0o077) !== 0) checks.push({ ok: false, warn: true, label: `merge identity key ${identity.privateKeyPath} is readable by other local users (mode ${(mode & 0o777).toString(8)}): it approves and merges wherever that App is installed`, fix: `chmod 600 ${identity.privateKeyPath}` });
		}
	}
	const merging = grants.filter((g) => g.mode === "merge" && (g.kind ?? "github") === "github");
	for (const g of merging) {
		if (refused === null && identity === null) checks.push({ ok: false, label: `${g.label}: its merge grant is in merge mode, and no merge identity is set up -- every run is left merge-identity-missing`, fix });
		else if ((env.GITHUB_AUTH_SOURCE ?? "gh") !== "app") checks.push({ ok: false, label: `${g.label}: its merge grant is in merge mode, and the jobs do not run as a GitHub App (GITHUB_AUTH_SOURCE is not app) -- every run is left merge-identity-missing`, fix: "set GITHUB_AUTH_SOURCE=app (`pi-dispatch setup github`), so a pull request is the jobs' App's and the merge identity's approval is another identity's" });
		else checks.push({ ok: true, label: `${g.label}: merge grant in merge mode${onlyFor(g)}${g.repo ? ` on ${g.repo}` : ""}; the gate reads the identity's installation and the branch's requirements before every merge` });
	}
	checks.push(...forgejoGrantChecks({ env, grants: grants.filter((g) => g.kind === "forgejo") }));
	checks.push(...gitlabGrantChecks({ env, grants: grants.filter((g) => g.kind === "gitlab" && g.mode === "merge") }));
	const shadow = grants.filter((g) => g.mode !== "merge").length;
	if (shadow > 0) checks.push({ ok: true, label: `${shadow} merge grant${shadow === 1 ? "" : "s"} in shadow mode: the gate records what it would do and merges nothing` });
	return checks;
}

/**
 * Forgejo's local lines (issue #1231): a merge-mode grant needs `FORGEJO_MERGE_TOKEN`, and a label or issue grant needs it
 * even in shadow mode, since only a repository admin reads an issue author's permission.
 */
function forgejoGrantChecks({ env, grants }) {
	if (grants.length === 0) return [];
	let identity = null;
	try { identity = loadForgejoMergeIdentity(env); } catch (error) { return [{ ok: false, label: `forgejo merge identity: ${error?.message ?? "refused"} -- the worker refuses to start (exit 2)`, fix: FORGEJO_FIX }]; }
	const checks = [];
	for (const g of grants) {
		if (g.mode === "merge") {
			checks.push(identity === null
				? { ok: false, label: `${g.label}: its Forgejo merge grant is in merge mode, and FORGEJO_MERGE_TOKEN is unset -- every run is left merge-identity-missing`, fix: FORGEJO_FIX }
				: { ok: true, label: `${g.label}: Forgejo merge grant in merge mode${onlyFor(g)}${g.repo ? ` on ${g.repo}` : ""}; the gate reads the identity's account, its admin role and the branch before every merge` });
		} else if (identity === null && g.from.some((t) => t !== "cron")) {
			checks.push({ ok: false, warn: true, label: `${g.label}: a Forgejo ${g.from.join("/")} grant reads its issue author's permission with FORGEJO_MERGE_TOKEN, which is unset -- every run is left unknown`, fix: FORGEJO_FIX });
		}
	}
	return checks;
}

const FORGEJO_FIX = "set FORGEJO_MERGE_TOKEN to a write:repository and read:user token of a second Forgejo account that is an admin of each repository whose grants merge (docs/merge-grant.md, Forgejo)";

/** GitLab's local lines (issue #1250): a merge-mode grant needs `GITLAB_MERGE_TOKEN`. In shadow mode every read is the jobs' token's. */
function gitlabGrantChecks({ env, grants }) {
	if (grants.length === 0) return [];
	let identity = null;
	try { identity = loadGitLabMergeIdentity(env); } catch (error) { return [{ ok: false, label: `gitlab merge identity: ${error?.message ?? "refused"} -- the worker refuses to start (exit 2)`, fix: GITLAB_FIX }]; }
	return grants.map((g) => (identity === null
		? { ok: false, label: `${g.label}: its GitLab merge grant is in merge mode, and GITLAB_MERGE_TOKEN is unset -- every run is left merge-identity-missing`, fix: GITLAB_FIX }
		: { ok: true, label: `${g.label}: GitLab merge grant in merge mode${onlyFor(g)}${g.repo ? ` on ${g.repo}` : ""}; the gate reads the identity's account and the branch before every merge` }));
}

const GITLAB_FIX = "set GITLAB_MERGE_TOKEN to an api token of a second GitLab account that is a Maintainer of each project whose grants merge (docs/merge-grant.md, On GitLab)";

/** A promise, or `{ timedOut: true }` after `ms`. */
function withinMs(promise, ms) {
	let timer;
	const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve({ timedOut: true }), ms); });
	return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

/**
 * Forgejo's lines (issue #1231), read with `FORGEJO_MERGE_TOKEN`: its account (never the jobs'), and for each repository a
 * merge-mode Forgejo grant names, whether that account is an admin there and whether the default branch is ready. Never
 * throws; bounded as GitHub's. `fetchFn` is replaced in the tests; no test reaches Forgejo.
 */
export async function forgejoMergeNetworkChecks({ env, grants, fetchFn = fetch, read = forgejoReads, limit = MERGE_DOCTOR_LIMIT, deadlineMs = MERGE_DOCTOR_MS }) {
	let identity = null;
	try { identity = loadForgejoMergeIdentity(env); } catch { return []; }
	const apiUrl = (env.FORGEJO_URL ?? "").trim();
	const repos = [...new Set(grants.filter((g) => g.kind === "forgejo" && g.mode === "merge" && typeof g.repo === "string").map((g) => g.repo))];
	if (identity === null || apiUrl === "" || repos.length === 0) return [];
	const request = read.makeForgejoRequest({ apiUrl, token: identity.token, fetchFn, timeoutMs: deadlineMs });
	let user;
	try { user = await withinMs(request("GET", "/user"), deadlineMs); } catch (error) { user = { status: error?.status ?? null }; }
	if (user?.timedOut) return [{ ok: false, warn: true, label: `forgejo merge identity: Forgejo did not answer within ${deadlineMs / 1000} s, so no repository was checked` }];
	if (!Number.isSafeInteger(user?.id)) return [{ ok: false, label: `forgejo merge identity: FORGEJO_MERGE_TOKEN's account could not be read (GET /user${user?.status ? ` answered ${user.status}` : " failed"}); the gate refuses an identity it cannot tell from the jobs' -- every Forgejo merge-mode run is left merge-identity-missing`, fix: FORGEJO_FIX }];
	// The jobs' account as the worker resolves it: FORGEJO_BOT_ID, else FORGEJO_TOKEN's own account (forgejo-identity.mjs).
	let jobsId = String(env.FORGEJO_BOT_ID ?? "").trim() || null;
	const jobsToken = String(env.FORGEJO_TOKEN ?? "").trim();
	if (jobsId === null && jobsToken !== "") {
		try {
			const jobs = await withinMs(read.makeForgejoRequest({ apiUrl, token: jobsToken, fetchFn, timeoutMs: deadlineMs })("GET", "/user"), deadlineMs);
			if (Number.isSafeInteger(jobs?.id)) jobsId = String(jobs.id);
		} catch { jobsId = null; }
	}
	const who = typeof user.login === "string" ? user.login : user.id;
	if (jobsId !== null && String(user.id) === jobsId) return [{ ok: false, label: "forgejo merge identity: FORGEJO_MERGE_TOKEN is the jobs' own account: the gate refuses it -- every Forgejo merge-mode run is left merge-identity-missing", fix: FORGEJO_FIX }];
	const checks = [jobsId === null
		? { ok: false, warn: true, label: `forgejo merge identity: account ${who}, and the jobs' account could not be read to tell them apart (FORGEJO_BOT_ID unset, and FORGEJO_TOKEN's account unread); the worker refuses an identity that is the jobs' own`, fix: "set FORGEJO_BOT_ID to the jobs' account id" }
		: { ok: true, label: `forgejo merge identity: account ${who}, not the jobs' own` }];
	for (const repo of repos.slice(0, limit)) checks.push(forgejoLineOf(repo, await withinMs(judge(repo), deadlineMs), deadlineMs));
	if (repos.length > limit) checks.push({ ok: true, label: `forgejo merge identity: ${repos.length - limit} more repositor${repos.length - limit === 1 ? "y" : "ies"} not checked (doctor reads at most ${limit})` });
	return checks;

	async function judge(repo) {
		try {
			const [owner, name] = repo.split("/");
			const data = await request("GET", `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`);
			if (data?.permissions?.admin !== true) return { admin: false };
			const branch = typeof data.default_branch === "string" && data.default_branch !== "" ? data.default_branch : null;
			if (branch === null) return { admin: true, word: "unknown" };
			return { admin: true, branch, word: forgejoBranchWord(await read.branchRequirementsOf({ request, admin: request, repo, branch })) };
		} catch (error) {
			return { unread: error?.status ?? null };
		}
	}
}

/** One Forgejo repository's line: each fails where a merge-mode grant there cannot merge. */
function forgejoLineOf(repo, outcome, deadlineMs) {
	if (outcome.timedOut) return { ok: false, warn: true, label: `forgejo merge identity: ${repo} did not answer within ${deadlineMs / 1000} s, so its branch was not checked` };
	if (outcome.unread !== undefined) return { ok: false, label: `forgejo merge identity: ${repo} could not be read with FORGEJO_MERGE_TOKEN (${outcome.unread ?? "no answer"}), and a merge-mode grant names it`, fix: FORGEJO_FIX };
	if (!outcome.admin) return { ok: false, label: `forgejo merge identity: its account is not an admin of ${repo}: only an admin reads the rule that protects a branch and an issue author's permission, so every run there is left unknown`, fix: "make the merge identity's account an admin collaborator of that repository" };
	const where = `${repo}${outcome.branch ? `'s ${outcome.branch}` : "'s default branch"}`;
	if (outcome.word === "ready") return { ok: true, label: `forgejo merge identity: an admin of ${repo}, and ${where} is ${BRANCH_LINE.ready}` };
	return { ok: false, label: `forgejo merge identity: ${where} ${BRANCH_LINE[outcome.word] ?? BRANCH_LINE.unknown}, so a merge-mode grant there merges nothing (branch-not-ready)`, fix: "protect the default branch with at least one required approval, dismiss stale approvals, and enable its status checks (docs/merge-grant.md, Forgejo)" };
}

/**
 * GitLab's lines (issue #1250), read with `GITLAB_MERGE_TOKEN`: its account (never the jobs'), and for each project a merge-mode
 * GitLab grant names, whether that account may merge into the default branch and whether that branch is ready. The jobs'
 * account is `GITLAB_TOKEN`'s own: whether it could land a change there is half of what ready means. Never throws; bounded as
 * GitHub's. `fetchFn` is replaced in the tests; no test reaches GitLab.
 */
export async function gitlabMergeNetworkChecks({ env, grants, fetchFn = fetch, read = gitlabReads, limit = MERGE_DOCTOR_LIMIT, deadlineMs = MERGE_DOCTOR_MS }) {
	let identity = null;
	try { identity = loadGitLabMergeIdentity(env); } catch { return []; }
	const repos = [...new Set(grants.filter((g) => g.kind === "gitlab" && g.mode === "merge" && typeof g.repo === "string").map((g) => g.repo))];
	if (identity === null || repos.length === 0) return [];
	const apiUrl = (env.GITLAB_URL ?? "").trim() || undefined;
	const requestOf = (token) => read.makeGitLabRequest({ apiUrl, token, fetchFn, timeoutMs: deadlineMs });
	const accountOf = async (token) => {
		try { return await withinMs(requestOf(token)("GET", "/user"), deadlineMs); } catch (error) { return { status: error?.status ?? null }; }
	};
	const jobsToken = String(env.GITLAB_TOKEN ?? "").trim();
	const [user, jobs] = await Promise.all([accountOf(identity.token), jobsToken === "" ? null : accountOf(jobsToken)]);
	if (user?.timedOut) return [{ ok: false, warn: true, label: `gitlab merge identity: GitLab did not answer within ${deadlineMs / 1000} s, so no project was checked` }];
	if (!Number.isSafeInteger(user?.id)) return [{ ok: false, label: `gitlab merge identity: GITLAB_MERGE_TOKEN's account could not be read (GET /user${user?.status ? ` answered ${user.status}` : " failed"}); the gate refuses an identity it cannot tell from the jobs' -- every GitLab merge-mode run is left merge-identity-missing`, fix: GITLAB_FIX }];
	const jobsId = Number.isSafeInteger(jobs?.id) ? jobs.id : null;
	const who = typeof user.username === "string" ? user.username : user.id;
	if (jobsId === user.id) return [{ ok: false, label: "gitlab merge identity: GITLAB_MERGE_TOKEN is the jobs' own account: the gate refuses it -- every GitLab merge-mode run is left merge-identity-missing", fix: GITLAB_FIX }];
	const checks = [jobsId === null
		? { ok: false, warn: true, label: `gitlab merge identity: account ${who}, and the jobs' account could not be read with GITLAB_TOKEN to tell them apart, nor whether it could land a change itself; the worker refuses an identity that is the jobs' own`, fix: "set GITLAB_TOKEN as the worker has it, then run doctor again" }
		: { ok: true, label: `gitlab merge identity: account ${who}, not the jobs' own` }];
	checks.push(...await Promise.all(repos.slice(0, limit).map(async (repo) => gitlabLineOf(repo, await withinMs(judge(repo), deadlineMs), deadlineMs))));
	if (repos.length > limit) checks.push({ ok: true, label: `gitlab merge identity: ${repos.length - limit} more project${repos.length - limit === 1 ? "" : "s"} not checked (doctor reads at most ${limit})` });
	return checks;

	async function judge(repo) {
		const request = requestOf(identity.token);
		try {
			const branch = await read.defaultBranchOf({ request, repo });
			if (branch === null) return { unread: true };
			const rules = await read.branchRequirementsOf({ request, repo, branch, selfId: jobsId, mergerId: user.id });
			return { branch, merges: rules?.mergerCanMerge ?? null, word: jobs?.is_admin === true ? "jobs-can-merge" : gitlabBranchWord(rules) };
		} catch (error) {
			return { unread: true, status: error?.status ?? null };
		}
	}
}

/** One GitLab project's line: each fails where a merge-mode grant there cannot merge. */
function gitlabLineOf(repo, outcome, deadlineMs) {
	if (outcome.timedOut) return { ok: false, warn: true, label: `gitlab merge identity: ${repo} did not answer within ${deadlineMs / 1000} s, so its branch was not checked` };
	if (outcome.unread) return { ok: false, label: `gitlab merge identity: ${repo} could not be read with GITLAB_MERGE_TOKEN${outcome.status ? ` (${outcome.status})` : ""}, and a merge-mode grant names it`, fix: GITLAB_FIX };
	const where = `${repo}'s ${outcome.branch}`;
	if (outcome.merges === false) return { ok: false, label: `gitlab merge identity: its account may not merge into ${where}, so every merge there is refused (merge-refused)`, fix: "make the merge identity's account a Maintainer of the project, and allow Maintainers to merge under Settings > Repository > Protected branches" };
	if (outcome.word === "ready") return outcome.merges === true
		? { ok: true, label: `gitlab merge identity: may merge into ${where}, which is ready: the jobs' account can land nothing there, and pipelines must succeed` }
		: { ok: false, warn: true, label: `gitlab merge identity: ${where} is ready, and whether its account may merge there could not be read` };
	return { ok: false, label: `gitlab merge identity: ${where} ${GITLAB_BRANCH_LINE[outcome.word] ?? BRANCH_LINE.unknown}, so a merge-mode grant there merges nothing (branch-not-ready)`, fix: "protect the default branch so that only Maintainers merge and no one pushes, keep the jobs' account a Developer, and turn on Pipelines must succeed (Settings > Merge requests)" };
}
const GITLAB_BRANCH_LINE = Object.freeze({
	"jobs-can-merge": "lets the jobs' account merge or push, or that account administers this GitLab",
	"no-checks": "takes a merge while its pipelines fail (Pipelines must succeed is off)",
});

/**
 * The GitHub lines (issue #1228). Reads with the merge identity, minted read only for one repository at a time. Never
 * throws: every failure is a line. `seams` replace the App auth and the request for the tests; no test reaches GitHub.
 */
export async function mergeGrantNetworkChecks({ env, grants, repositories = [], fileExists, makeAuth = makeGitHubAuth, requestFor = (token) => new Octokit({ auth: token, ...octokitLogOptions(() => {}) }).request, read = gateReads, limit = MERGE_DOCTOR_LIMIT, deadlineMs = MERGE_DOCTOR_MS }) {
	let identity = null;
	try { identity = loadMergeIdentity(env, fileExists); } catch { return []; }
	if (identity === null) return [];
	const merging = new Set(grants.filter((g) => g.mode === "merge" && (g.kind ?? "github") === "github" && typeof g.repo === "string").map((g) => g.repo));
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

const CHANGE_FIX = "docs/merge-grant.md, \"Changes to protected files\"";

/** The automations that name the gate `protected-change` on GitHub (issue #1571), from parsed triggers: `{ label, repo }`, `repo` null where it names none. */
export function changeGatesOf(triggers, labelOf) {
	return triggers.flatMap((t, index) => (t.run?.kind === "github" && Array.isArray(t.run.gates) && t.run.gates.includes(PROTECTED_CHANGE_GATE) ? [{ label: labelOf(t, index), repo: t.run.repository ?? t.on?.repo ?? null }] : []));
}

/**
 * Whether the merge App can put a change a person approved on the branch, for each repository such an automation names (issue #1571): a warning, since
 * its other work goes on and the page then gives the person the patch. Read with the App's own JWT, so no token is made. Never throws; bounded as above.
 */
export async function changeGateChecks({ env, gates, fileExists, makeAuth = makeGitHubAuth, limit = MERGE_DOCTOR_LIMIT, deadlineMs = MERGE_DOCTOR_MS }) {
	if (gates.length === 0) return [];
	let identity = null;
	try { identity = loadMergeIdentity(env, fileExists); } catch { return []; }
	const named = (list) => list.map((g) => g.label).join(", ");
	const warn = (label, fix = CHANGE_FIX) => ({ ok: false, warn: true, label, fix });
	const lost = "a change to a protected file that a person approves is not put on the branch; they get the patch to push by hand";
	if (identity === null) return [warn(`${named(gates)}: names the gate protected-change, and no merge identity is set up -- ${lost}`, `run \`pi-dispatch setup github --merge-identity\`, and give that App Workflows: Read and write; ${CHANGE_FIX}`)];
	if ((env.GITHUB_AUTH_SOURCE ?? "gh") !== "app") return [warn(`${named(gates)}: names the gate protected-change, and the jobs do not run as a GitHub App (GITHUB_AUTH_SOURCE is not app) -- ${lost}`, "set GITHUB_AUTH_SOURCE=app (`pi-dispatch setup github`)")];
	const repos = [...new Set(gates.map((g) => g.repo))];
	const auth = makeAuth(identity, {});
	auth.catch(() => {});
	const checks = [];
	for (const repo of repos.slice(0, limit)) {
		const who = named(gates.filter((g) => g.repo === repo));
		const where = repo === null ? "its installation" : repo;
		let known = true;
		const lacks = await withinMs(gitHubChangeLacks(() => auth, { repo, workflows: true, unread: () => { known = false; } }), deadlineMs);
		if (!known || lacks?.timedOut) checks.push(warn(`merge identity: GitHub did not answer what it may do on ${where}, so whether it can push an approved change to a protected file is not known (${who})`, "run doctor again"));
		else if (lacks === "no-app") checks.push(warn(`merge identity: cannot write to ${where}, and ${who} names the gate protected-change -- ${lost}`, `install the merge App there with Contents: Read and write, and Workflows: Read and write for workflow files; ${CHANGE_FIX}`));
		else if (lacks === "no-workflows") checks.push(warn(`merge identity: has no Workflows permission on ${where}, and ${who} names the gate protected-change -- a change to a file under .github/workflows that a person approves is not put on the branch; they get the patch to push by hand`, `set Workflows: Read and write in the merge App's settings on GitHub, then accept it on the App's installation; ${CHANGE_FIX}`));
		else checks.push({ ok: true, label: `merge identity: can push an approved change to a protected file on ${where}, a workflow file too (${who})` });
	}
	if (repos.length > limit) checks.push({ ok: true, label: `merge identity: ${repos.length - limit} more repositor${repos.length - limit === 1 ? "y" : "ies"} of the gate protected-change not checked (doctor reads at most ${limit})` });
	return checks;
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
