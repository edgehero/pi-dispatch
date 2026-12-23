/**
 * Where a person's approval of a change to a protected file ends in a commit (issue #1571), one word per forge. A forge is on
 * only once its lab was run: until then its automations cannot turn this on, and a job there hands over its patch in words, as it
 * always did. GitHub is the first, and the reads and the push are written for it and for Forgejo.
 */

/**
 * Whether the push of a workflow file with the merge App's own Workflows permission, the checks it starts, a take back and a head
 * that moved were measured on github.com. They were not: they are written from GitHub's documentation and tested against a real
 * git server that stands in for it. Set true by the round that ran the lab (docs/merge-grant.md, "Changes to protected files").
 */
export const PROTECTED_CHANGE_GITHUB_MEASURED = false;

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
