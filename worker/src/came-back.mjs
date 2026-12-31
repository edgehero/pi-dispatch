/**
 * It came back (issue #1698, `DES-SAME-TASK`, `REQ-SAME-TASK`): a task that was fixed before and is made again. What was tried goes along with the new one, so
 * whoever works on it reads that first, and it is counted: the second time, pi looks for the cause before it changes anything.
 *
 * WHAT WAS TRIED is a list, oldest first, of the tasks it was before: each its reference, its title, when it ended, and the pull request that ended it with
 * that one's title (`triedOf`). A person reads it whole on the page.
 *
 * WHAT GOES IN THE NEW TASK'S TEXT (`cameBackText`) is links and dates alone. A title and a pull request's title come from the forge, where a stranger may
 * have written them, so neither is ever put in a text that a model reads. A run follows the links as it follows any in a task.
 *
 * HOW LONG IT IS KNOWN. A fault comes back after months, so what the new task came from has a key of its own, kept a year (`CAME_BACK_KEPT_MS`), where a
 * task's record goes 35 days after its last change. The new one's names all of them, so nothing is lost when an older one's goes.
 *
 * A leaf the console bundles: no forge client here.
 */
import { doneWhenPlace, withCodeClosed } from "./finish-line.mjs";
import { LOCAL_ITEM_RE, localShort } from "./local-item.mjs";
import { CAME_BACK_KEPT_MS } from "./retention.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { WORK_PREFIX, workTitleOf } from "./work-record.mjs";

export const cameBackKey = (item, prefix = WORK_PREFIX) => `${prefix}back:${item}`;
/** The most of what was tried that is kept: past it the first stays, which says since when, and the newest. */
export const CAME_BACK_MAX = 10;
/** From how many times on pi is asked for the cause first, and from how many the person is asked whether pi starts at all. */
export const CAUSE_FIRST = 2;
export const ASKED_FIRST = 3;
/** The line It came back puts under Done when, which a person sees there and may change. */
export const CAME_BACK_DONE = "A test fails without the fix and passes with it.";

const FORGE_REF_RE = /^(github|gitlab|forgejo|azure):[^#!\s\p{Cc}\p{Cf}]{1,250}#[1-9][0-9]{0,9}$/u;
const FORGE_NAMES = Object.freeze({ github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo", azure: "Azure DevOps" });
/** The last moment a date can be: past it a day has no name. */
const DAYS_END = 8.64e15;
const isLocal = (ref) => LOCAL_ITEM_RE.test(ref);
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** One of what was tried, rebuilt from its closed fields: `{ ref, title, at, pr?, change? }`, `at` null where nobody knows when it ended. Null for anything else. */
export function triedOf(v, redact = undefined) {
	if (!isObject(v) || typeof v.ref !== "string" || !(FORGE_REF_RE.test(v.ref) || isLocal(v.ref))) return null;
	const title = workTitleOf(v.title, redact);
	if (title === null || !(v.at === null || v.at === undefined || (Number.isSafeInteger(v.at) && v.at > 0 && v.at <= DAYS_END))) return null;
	if (v.pr !== undefined && (!Number.isSafeInteger(v.pr) || v.pr < 1 || isLocal(v.ref))) return null;
	const change = v.pr === undefined ? null : workTitleOf(v.change, redact);
	return { ref: v.ref, title, at: v.at ?? null, ...(v.pr !== undefined && { pr: v.pr }), ...(change !== null && { change }) };
}

/** A list of them, as an ask, a plan and the key hold it: 1 to `CAME_BACK_MAX`, each task once. Null for anything else, which nothing acts on. */
export function triedListOf(v, redact = undefined) {
	if (!Array.isArray(v) || v.length === 0 || v.length > CAME_BACK_MAX) return null;
	const list = v.map((one) => triedOf(one, redact));
	return list.includes(null) || new Set(list.map((t) => t.ref.toLowerCase())).size !== list.length ? null : list;
}

/** What was tried once `last` came back too: what it came from itself, then it. */
export function triedWith(earlier, last) {
	const list = [...earlier.filter((t) => t.ref.toLowerCase() !== last.ref.toLowerCase()), last];
	return list.length <= CAME_BACK_MAX ? list : [list[0], ...list.slice(1 - CAME_BACK_MAX)];
}

// ---- its words -----------------------------------------------------------------------------------------------------------

/** "once", "twice", "3 times": how often it came back. At the most that is kept, nobody knows whether it was more. */
export const timesText = (tried) => (tried.length === 1 ? "once" : tried.length === 2 ? "twice" : `${tried.length >= CAME_BACK_MAX ? "at least " : ""}${tried.length} times`);
const dayText = (at) => /^\S+ 0?(\d+ \w+ \d+)/.exec(new Date(at).toUTCString())[1];

/** A task and its pull request as a text for `member` names them, which its forge makes links of: `#12` and `!12` on the same repository, else with the repository. */
function namesOf({ ref, pr }, member) {
	// As a page writes it, `web-3`: `web#3` is what GitLab makes a link of, to issue 3 of a repository of that name.
	if (isLocal(ref)) return { task: `${localShort(ref)}, a task of pi-dispatch`, pr: null };
	const [, kind, path, number] = /^([a-z]+):(.+)#([0-9]+)$/.exec(ref);
	const own = memberRepo(member);
	// A work item of Azure DevOps goes by its project alone, whichever of its repositories the task is for.
	const home = (repo) => (kind === "azure" ? repo.split("/")[0] : repo).toLowerCase();
	const same = own !== null && own.kind === kind && home(own.repo) === home(path);
	const name = (n) => `${same ? "" : path}${n}${own?.kind === kind ? "" : ` on ${FORGE_NAMES[kind]}`}`;
	return { task: name(`#${number}`), pr: pr === undefined ? null : name(`${kind === "gitlab" || kind === "azure" ? "!" : "#"}${pr}`) };
}

/**
 * The part of the new task's text that says it came back, for a task on `member` (or on a folder, null). No title in it, and no word that would close the old
 * task when a pull request repeats the line.
 */
export function cameBackText(tried, member = null) {
	const rows = tried.map((t) => {
		const { task, pr } = namesOf(t, member);
		const ended = t.at === null ? "" : `, ${isLocal(t.ref) ? "applied" : "closed"} on ${dayText(t.at)}`;
		return `- ${task}${ended}${pr === null ? "" : `${t.at === null ? "," : ""} with pull request ${pr}`}`;
	});
	const lead = tried.length === 1 ? "This was solved before, and it is back. Read what was changed then before you change anything." : `This was solved ${timesText(tried)} before, and it is back. Look for the cause first: find out why each of these did not hold, and say so with your change.`;
	return `## It came back\n\n${lead}\n\n${rows.join("\n")}`;
}

/** `body` with that part in it: before Done when, which stays the last thing it says. */
export function withCameBack(body, tried, member = null) {
	const text = cameBackText(tried, member);
	const own = withCodeClosed(body ?? "");
	const lines = own.split("\n");
	const end = doneWhenPlace(own)?.at ?? lines.length;
	return [lines.slice(0, end).join("\n").trim(), text, lines.slice(end).join("\n").trim()].filter((part) => part !== "").join("\n\n");
}

// ---- where it is kept ----------------------------------------------------------------------------------------------------

/** What each task came from, over one Valkey client. Neither throws: a task is made and shown without it. */
export function makeCameBack({ redis, prefix = WORK_PREFIX, redact = undefined }) {
	return {
		/** `item` came back from `tried`: "ok", or `{ error }`. */
		async note(item, tried) {
			const list = triedListOf(tried, redact);
			if (typeof item !== "string" || list === null) return { error: "tried-invalid" };
			try {
				await redis.set(cameBackKey(item.toLowerCase(), prefix), JSON.stringify({ v: 1, tried: list }), "PX", CAME_BACK_KEPT_MS);
				return "ok";
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/** What `item` came from itself, oldest first: `{ tried }`, empty for a task that is no such one, or `{ error }`. */
		async of(item) {
			try {
				const kept = JSON.parse((await redis.get(cameBackKey(item.toLowerCase(), prefix))) ?? "null");
				return { tried: (kept?.v === 1 ? triedListOf(kept.tried, redact) : null) ?? [] };
			} catch (error) {
				return error instanceof SyntaxError ? { tried: [] } : { error: error?.code ?? "valkey" };
			}
		},
	};
}
