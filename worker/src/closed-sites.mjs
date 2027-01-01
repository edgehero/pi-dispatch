/**
 * The sites that were closed to the runs of one task (issue #1745, REQ-QUESTION-LIFECYCLE), noted on a To do as it is asked: a person who is
 * asked to look something up or to write to somebody then sees that pi was not let in, also where the agent does not say so.
 *
 * WHAT IS COUNTED is what the egress proxy refused (`egress-refusals.mjs`), and nothing an agent says: how often, in how many of the task's
 * runs, in the last 7 days. A site the agent names itself (`egressHosts`) stands in the same list, with a count of 0 where no run was refused it.
 * A host part of which was hidden is left out: nobody could open it.
 *
 * WHERE THE NAME COMES FROM decides whether a page may put a site first. A stranger who writes a name into an issue can have pi try it, be
 * refused, and so have pi-dispatch itself invite a person to open it. So `from` says where it was found, and only four places are safe
 * (`closedSiteTrusted`): a file of the default branch, which only who may write there wrote; the comment that started the run, which only who
 * may start one wrote; what a person sent with an answer to a To do; and the issue's own text where its author may write to the repository and
 * is a person. ANYTHING ELSE IS A STRANGER'S: an issue of somebody else, one that pi opened, a page pi read, a name it made up, a forge that did
 * not answer. It is never guessed, and a site is then still named, last, with what is known of it.
 *
 * WHAT pi-dispatch WROTE IS NOBODY'S WORD (`personWords`): a run that goes on after an answer starts from a comment pi-dispatch built, which quotes
 * the steps the agent wrote. A name a stranger brought would come back through it as a person's.
 *
 * It imports leaves alone, since the question's record holds its list to this module's shape and the console's bundle takes that record.
 */
import { egressListed, egressNameProblem } from "./egress-names.mjs";

/** The most sites a To do names, and how far back they were counted. */
export const CLOSED_SITES_MAX = 6;
export const CLOSED_SITES_DAYS = 7;
/** Why one was closed, of the refusals a person can do something about (`REFUSAL_REASONS`). A `blocked-` one has no button. */
export const CLOSED_SITE_REASONS = Object.freeze(["unlisted", "blocked-everyone", "blocked-project"]);
const RUNS_READ_MAX = 40;
const PATH_MAX = 200;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const count = (value) => Number.isSafeInteger(value) && value >= 0;
/** A name of a person or a file as one line with nothing nobody sees. */
const plain = (value, max) => typeof value === "string" && value !== "" && value.length <= max && /^[^\p{C}\p{Zl}\p{Zp}]+$/u.test(value);

function fromOk(from) {
	if (from === null) return true;
	if (!isObject(from)) return false;
	const keys = Object.keys(from).sort().join();
	if (from.kind === "file") return keys === "kind,line,path" && plain(from.path, PATH_MAX) && Number.isSafeInteger(from.line) && from.line >= 1;
	if (from.kind === "comment" || from.kind === "answer") return keys === "kind" || (keys === "by,kind" && plain(from.by, 100));
	if (from.kind !== "issue" || ![true, false, null].includes(from.writes) || (from.by !== undefined && !plain(from.by, 100)) || (from.self !== undefined && (from.self !== true || from.writes !== null))) return false;
	return Object.keys(from).every((key) => ["kind", "by", "writes", "self"].includes(key)) && Object.hasOwn(from, "writes");
}

function automationOk(automation) {
	return isObject(automation) && Object.keys(automation).length === 1 && plain(automation.mark ?? automation.id, 200);
}

/** Whether `list` is one this module made: `[{ host, count, runs, at, reason, from, automation? }]`, 1 to `CLOSED_SITES_MAX`, no host twice. */
export function closedSitesOk(list) {
	return Array.isArray(list) && list.length >= 1 && list.length <= CLOSED_SITES_MAX && new Set(list.map((site) => site?.host)).size === list.length && list.every((site) =>
		isObject(site) && Object.keys(site).every((key) => ["host", "count", "runs", "at", "reason", "from", "automation"].includes(key)) && egressNameProblem(site.host, { list: "block" }) === null && site.host === site.host.toLowerCase() &&
		count(site.count) && count(site.runs) && (site.at === null || count(site.at)) && CLOSED_SITE_REASONS.includes(site.reason) && fromOk(site.from) && (site.automation === undefined || automationOk(site.automation)));
}

/** Whether a site's name is known to come from somebody who may start a job here. Not known is no. */
export const closedSiteTrusted = (site) => ["file", "comment", "answer"].includes(site.from?.kind) || (site.from?.kind === "issue" && site.from.writes === true);

/**
 * What a person wrote themselves of what `job` started from, `{ kind, body, by? }`, or null for nothing: the comment on the forge that started it,
 * or with `answered`, the record of the question it goes on from, the words and the sites a person sent to a To do. No answer to another question,
 * whose words may be a draft of the agent's, and nothing a console or pi-dispatch put in the comment's place.
 */
export function personWords(job, answered = null) {
	const answer = answered?.answer;
	if (answered !== null) return isObject(answer?.report) ? { kind: "answer", body: [...(answer.report.hosts ?? []), answer.text ?? ""].join("\n"), by: answer.by } : null;
	const { comment, matched, sender } = job?.trigger ?? {};
	if (matched?.type !== "comment" || typeof comment?.body !== "string" || ["console", "answerDraft", "questionContinuation", "questionAnswer", "approvalRequestId", "approvalDecision", "purpose"].some((key) => job[key] !== undefined && job[key] !== null)) return null;
	return { kind: "comment", body: comment.body, by: sender?.login };
}

/**
 * Whether an issue's text vouches for a site by who opened it, as `textOf`'s `{ writes, self? }`: `can` whether they may write here, `author` and `self`
 * the ids of them and of the account pi works with. That account may write here too, and an issue pi opened holds what it copied out of anybody's: so
 * it is not known, as where either id is, and `self` says why. ON A PERSON'S OWN ACCOUNT pi and that person are one account, and nothing the forge
 * says tells their issues apart: theirs vouch for nothing then, and the page says whose account it is. REJECTED: trusting them, since a stranger's name that pi copied would invite.
 */
export function issueVouches({ can, author = null, self = null }) {
	if (can !== true) return { writes: can };
	if (author === null || self === null) return { writes: null };
	return String(author) === String(self) ? { writes: null, self: true } : { writes: true };
}

/**
 * Whether `text` names `host`, by itself or in an address, and not as a part of a longer name. A wide name (`.example.com`) is named by its dot alone:
 * a file that names `example.com` vouches for that site, and not for all that is under it.
 */
export function namesHost(text, host) {
	if (typeof text !== "string" || typeof host !== "string" || host === "") return false;
	return new RegExp(`(?<![a-z0-9_.-])${host.replace(/[.\\]/g, "\\$&")}(?![a-z0-9_-]|\\.[a-z0-9_])`, "i").test(text);
}

/** The first line of `text` that names `host`, as `linesIn` answers for a command: `{ from, to }`, or null. */
export function hostLineIn(text, host) {
	const at = String(text).split(/\r?\n/).findIndex((line) => namesHost(line, host));
	return at === -1 ? null : { from: at + 1, to: at + 1 };
}

/**
 * `text` without what it quotes, since a person who quotes somebody did not write that: each line that begins with `>` with the ones right under it, which a
 * forge draws in the same quote, also in a list; GitLab's block between two lines of `>>>`; a `<blockquote>`; and all from where GitHub put the text of the
 * discussion an issue was made from, whose writer is not the one who pressed the button. One that is not closed quotes all that is left. A quote with
 * no mark at all, as in some mails, can't be told from a person's own words.
 */
export function ownWords(text) {
	let block = false, quote = false;
	const marked = String(text).replace(/<div\b[^>]{0,200}discussions-op-text[^]*$/i, "").replace(/<blockquote\b(?:(?!<\/blockquote)[^])*(?:<\/blockquote\s*>|$)/gi, "\n");
	return marked.split(/\r?\n/).filter((line) => {
		const said = line.trim().replace(/^(?:(?:[-*+]|\d{1,9}[.)]|\[[ xX]\])\s+)+/, "");
		if (said === ">>>") { block = !block; quote = false; return false; }
		quote = said.startsWith(">") || (quote && said !== "");
		return !block && !quote;
	}).join("\n");
}

/**
 * What was refused to the runs, added up a host: `[{ host, count, runs, at, reason, automation? }]`, the most often first. `perRun` is one list of
 * `readRunRefusals` a run. A run of before its count was kept counts once a host.
 */
export function closedToRuns(perRun) {
	const byHost = new Map();
	for (const rows of perRun) {
		const seen = new Set();
		for (const row of rows) {
			if (row.hidden || !CLOSED_SITE_REASONS.includes(row.reason) || egressNameProblem(row.host, { list: "block" }) !== null) continue;
			const host = row.host.toLowerCase();
			const had = byHost.get(host) ?? { host, count: 0, runs: 0, at: null, reason: row.reason };
			had.count += Math.max(1, row.count ?? 1);
			if (!seen.has(host)) had.runs += 1;
			seen.add(host);
			// The latest says how it is closed, and which automation's list the run that met it had.
			if (had.at === null || (row.last ?? 0) >= had.at) {
				had.at = row.last ?? had.at;
				had.reason = row.reason;
				if (automationOk(only(row.automation))) had.automation = only(row.automation);
			}
			byHost.set(host, had);
		}
	}
	return [...byHost.values()].sort((a, b) => b.count - a.count || (b.at ?? 0) - (a.at ?? 0) || a.host.localeCompare(b.host, "en"));
}
/** The part of a row's automation that names it for certain (`automationCertain`). */
const only = (automation) => (typeof automation?.mark === "string" ? { mark: automation.mark } : typeof automation?.id === "string" ? { id: automation.id } : null);

/**
 * `sitesFor({ item, runId, named, words, issue })`: the list a To do on `item` is asked with, or undefined for none. `named` are the hosts the
 * agent asked for itself, `words` what a person wrote themselves (`personWords`), `issue` whether the item is an issue and no change.
 * Never throws, and what did not answer leaves a site without an origin, never the To do unasked.
 *   - `refused(runIds)`: one list of rows a run, over the last 7 days, read after the proxies were asked once more, since a run that just ended was
 *     refused up to 10 seconds before anybody counted it;
 *   - `runsOf(item, since)`: the ids of the task's runs that ended since then;
 *   - `textOf(item)`: `{ title, text, by, writes, self? }` of the issue as its forge has it now, the last two as `issueVouches` says them;
 *   - `anySite(item)`: whether the task's project reaches every public site (issue #1876). Then no site is named for a person to open, only the ones a
 *     person blocks, which have no button;
 *   - `filesOf(item, hosts)`: a Map from a host to `{ path, from }`, of the default branch.
 */
export function makeClosedSites({ refused, runsOf, textOf, filesOf, anySite = () => false, now = () => Date.now(), log = () => {} }) {
	const read = async (what, ask, otherwise) => {
		try {
			return (await ask()) ?? otherwise;
		} catch (error) {
			log("closed_sites_unread", { what, code: typeof error?.code === "string" ? error.code : "error" });
			return otherwise;
		}
	};
	return async function sitesFor({ item, runId = null, named = [], words = null, issue = true }) {
		const runs = await read("runs", () => runsOf(item, now() - CLOSED_SITES_DAYS * 86_400_000), []);
		const ids = [...new Set([...(runId === null ? [] : [runId]), ...runs])].slice(0, RUNS_READ_MAX);
		const counted = closedToRuns(await read("refused", () => refused(ids), []));
		const open = await read("any-site", async () => anySite(item), false);
		const asked = named.map((host) => host.toLowerCase());
		// What the agent asks for goes first, with what was counted of it: a host it asks for by a wider name (`.example.com`) with all under it.
		const wide = (host) => counted.filter((site) => egressListed([host], site.host) !== null);
		const sites = [...asked.map((host) => {
			const under = wide(host);
			const { host: _, ...first } = under[0] ?? { count: 0, runs: 0, at: null, reason: "unlisted" };
			return { host, ...first, count: under.reduce((sum, site) => sum + site.count, 0) };
		}), ...counted.filter((site) => !asked.some((host) => egressListed([host], site.host) !== null))].filter((site) => !open || site.reason !== "unlisted").slice(0, CLOSED_SITES_MAX);
		if (sites.length === 0) return undefined;
		const found = new Map();
		if (words !== null) for (const site of sites) if (namesHost(ownWords(words.body), site.host)) found.set(site.host, { kind: words.kind, ...(plain(words.by, 100) ? { by: words.by } : {}) });
		const left = () => sites.filter((site) => found.get(site.host) === undefined || found.get(site.host).writes !== undefined);
		if (issue && left().length > 0) {
			const said = await read("issue", () => textOf(item), null);
			// One who may write vouches for what they wrote and not for what they quote: a name that stands in a quote alone has no origin that is known.
			if (said !== null) for (const site of left()) if (namesHost(`${said.title}\n\n${said.writes === true ? ownWords(said.text) : said.text}`, site.host)) found.set(site.host, { kind: "issue", ...(plain(said.by, 100) ? { by: said.by } : {}), writes: typeof said.writes === "boolean" ? said.writes : null, ...(said.self === true && typeof said.writes !== "boolean" ? { self: true } : {}) });
		}
		const unsafe = left().filter((site) => found.get(site.host)?.writes !== true);
		if (unsafe.length > 0) {
			const files = await read("files", () => filesOf(item, unsafe.map((site) => site.host)), new Map());
			for (const site of unsafe) {
				const file = files.get(site.host);
				if (file && plain(file.path, PATH_MAX)) found.set(site.host, { kind: "file", path: file.path, line: file.from });
			}
		}
		const out = sites.map((site) => ({ ...site, from: found.get(site.host) ?? null }));
		if (closedSitesOk(out)) return out;
		log("closed_sites_invalid", {});
		return undefined;
	};
}
