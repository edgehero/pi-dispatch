/** Which git this host has, and what of the worker needs a newer one. Pure: whoever asks runs `git --version` itself. */

/** The oldest git the checkpoint store accepts (issue #645), as `[major, minor]`. */
export const CHECKPOINT_GIT_MIN = Object.freeze([2, 32]);
/** The oldest git that merges without a work tree (`git merge-tree --write-tree`), which says that a change is the same (issue #1568, #1654). */
export const SAME_CHANGE_GIT_MIN = Object.freeze([2, 38]);

/** `[major, minor]` out of `git --version`'s answer (`git version 2.43.0`, `git version 2.39.3 (Apple Git-146)`), or null. */
export function parseGitVersion(text) {
	const m = /\bgit version (\d{1,4})\.(\d{1,4})/.exec(String(text ?? ""));
	return m ? [Number(m[1]), Number(m[2])] : null;
}

/** Whether `version` is older than `min`, both `[major, minor]`. */
export const gitOlderThan = (version, min) => version[0] < min[0] || (version[0] === min[0] && version[1] < min[1]);
