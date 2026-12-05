/**
 * Doctor's merge grant lines (issue #834): whether the merge identity is set up as the worker will load it, and whether
 * every grant in `merge` mode can merge on this deployment. Nothing here reads GitHub: whether the identity is installed
 * on a repository and what its default branch requires are read by the gate itself before every merge, and each run's
 * page shows them (`facts.identity`, `facts.branch`).
 */
import { loadMergeIdentity } from "./config.mjs";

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
