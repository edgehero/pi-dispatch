/**
 * Where a person's approval of a change to a protected file ends in a commit (issue #1571), one word per forge. A forge is on
 * only once its lab was run: until then its automations cannot turn this on, and a job there hands over its patch in words, as it
 * always did. GitHub is on; the reads and the push are written for Forgejo as well, and wait for its lab.
 */

/**
 * Whether the push of a workflow file with the merge App's own Workflows permission, the checks it starts, a take back and a head
 * that moved were measured on github.com: on 2026-12-24, on a private lab repository with a merge App of its own (`REQ-PROTECTED-CHANGE`,
 * "Measured"). Not measured: an approval on a branch whose rule wants its last push approved by somebody else, so that merge is a person's.
 */
export const PROTECTED_CHANGE_GITHUB_MEASURED = true;

const NOT_YET = "a person's approval cannot put the change on the branch there yet; a job hands over its patch in its own words, as before";

/** Why an approved change is not put on a branch of this forge, as the rest of a sentence, or null where it is. */
export function protectedChangeOff(kind) {
	if (kind === "github") return PROTECTED_CHANGE_GITHUB_MEASURED ? null : "it was not yet measured on GitHub, so it is off";
	return NOT_YET;
}

/**
 * The merge App's token for one push, on GitHub: one repository, Contents write, and Workflows write only where the change holds a
 * workflow file (docs.github.com, "Choosing permissions for a GitHub App": Contents for Git over HTTP, and Workflows as well for a file in
 * `.github/workflows`). `resolve` is the App's auth, looked up by the caller. Null where the App cannot give one: it is not installed on the
 * repository, or a person has not switched the permission on, since GitHub grants an installation token nothing its App does not hold.
 */
export async function gitHubChangeToken(resolve, { repo, workflows }) {
	try {
		return await (await resolve()).mintToken({ kind: "github", repo, permissions: { contents: "write", metadata: "read", ...(workflows ? { workflows: "write" } : {}) } });
	} catch (error) {
		if (error?.piDispatchConfig === true) return null;
		throw error;
	}
}

/**
 * What the merge App lacks to push such a change on GitHub, before anybody approves it: `no-app` where it cannot write to the repository at all,
 * `no-workflows` where only that permission is missing, or null. A look that gets no answer is null too: it says nothing it does not know, and the
 * push itself is the judge; `unread` hears of it, for doctor, which says so. `repo` null asks for the installation as a whole.
 */
export async function gitHubChangeLacks(resolve, { repo, workflows, unread = () => {} }) {
	let granted;
	try {
		granted = await (await resolve()).grantOn(repo);
	} catch (error) {
		if (error?.piDispatchConfig === true) return "no-app";
		unread();
		return null;
	}
	if (granted?.contents !== "write") return "no-app";
	return workflows && granted.workflows !== "write" ? "no-workflows" : null;
}
