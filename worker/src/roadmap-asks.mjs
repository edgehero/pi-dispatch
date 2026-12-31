/**
 * A person's ask of the host that keeps a project's roadmap (issue #1294, the add half, `INT-ROADMAP-STATE`): add an item
 * the last read does not hold (one opened since, or one past the read's bound), or make a new issue on one of the
 * project's repositories and add it. The console holds no forge credential and only the host that serves the project's
 * roadmap trigger reads its forges (roadmap-cadence.mjs, "only the serving host"), so the console writes the ask and that
 * host takes it on its roadmap tick: it reads the one item (and for a make opens the issue first, with its own forge
 * identity), keeps its facts beside the last read's, and places it as the person's move, audited as theirs.
 *
 * ONE KEY A PROJECT, `roadmap:<p>:asks` (`roadmapKeys(p).asks`): a hash of ask id to the ask as JSON, every write one Lua
 * compare and set of that one field (`SWAP_SCRIPT`), which also sets the key to expire `ROADMAP_ASK_KEEP_MS` after it.
 * An ask is `pending` until a host claims it by swapping in `taken` (so two hosts, or two ticks of one, never act on one
 * ask), then `placed`, `refused` or `unknown`; one no host takes within `ROADMAP_ASK_MS` is `expired` ("no host took it").
 *
 * THE PERSON'S WORDS ARE TRANSIENT. A make's title and body are the person's own words, written on the forge by the host;
 * the ask holds them only until it is settled or expires (each settle and each expiry writes the ask again without them),
 * and the whole key goes `ROADMAP_ASK_KEEP_MS` after its last write, so an expired ask's words that no write took out are
 * gone by then. Nothing here, in the facts, the log or the audit file, ever holds the forge's text of an item.
 *
 * NEVER TWICE ON A FORGE. A make is claimed before its create call and never retried: an answer that does not say the
 * issue was refused (a timeout, a server error, a body without a number) settles the ask `unknown` ("not known whether
 * it was made"), and the person looks on the forge. The new reference is written to the ask, and to the audit file, before
 * the item is placed, so a host that stops between the two still left a record of what it made.
 */
import { randomBytes } from "node:crypto";
import { memberRepo } from "./roadmap-items.mjs";
import { planPersonMove } from "./roadmap-person.mjs";
import { ROADMAP_LANES, ROADMAP_REF_RE, positionsOf } from "./roadmap-plan.mjs";
import { roadmapKeys } from "./roadmap-store.mjs";
import { hiddenCharacter } from "./unseen.mjs";

/** How long a host has to take an ask; past it the ask is `expired`: no host took it. */
export const ROADMAP_ASK_MS = 15 * 60_000;
/** How long the asks key outlives its last write: a settled ask's answer stays this long for the page to show. */
export const ROADMAP_ASK_KEEP_MS = 30 * 60_000;
/** The most asks one project's key holds at once, pending and settled. */
export const ROADMAP_ASKS_MAX = 10;
/**
 * What a GitHub App token the worker mints to make an item may do (#1294): open an issue in that one repository and read
 * its metadata, nothing else. `mintToken` narrows only an App's token; a PAT or the gh CLI's is used as it is.
 */
export const ROADMAP_MAKE_GITHUB_PERMISSIONS = Object.freeze({ issues: "write", metadata: "read" });
/** A new item's title: one line of 1 to this many characters. */
export const ROADMAP_ASK_TITLE_MAX = 256;
/** The same on a member's own forge: a work item's title on Azure DevOps holds 255, counted as UTF-16 does. */
export const titleMaxOf = (member) => (memberRepo(member)?.kind === "azure" ? 255 : ROADMAP_ASK_TITLE_MAX);
/** A new item's description: at most this many bytes of UTF-8. */
export const ROADMAP_ASK_BODY_MAX_BYTES = 8192;
export const ROADMAP_ASK_KINDS = Object.freeze(["add", "make"]);
export const ROADMAP_ASK_STATES = Object.freeze(["pending", "taken", "placed", "refused", "unknown", "expired"]);
/** The states an ask is settled in: its answer is kept, the person's words are not. */
export const ROADMAP_ASK_SETTLED = Object.freeze(["placed", "refused", "unknown", "expired"]);
/** The forges a make reaches. Azure DevOps' is written from its documented API and met by no lab yet, which its preview says. */
export const ROADMAP_MAKE_FORGES = Object.freeze(["github", "gitlab", "forgejo", "azure"]);

export const ROADMAP_ASK_NO_HOST = "no host took it within 15 minutes: the host that keeps this roadmap may be stopped, or of an earlier release";
export const ITEM_COMMENT_AZURE_UNTESTED = "Azure DevOps is not tested yet: the comment is written by its documented API, which no test here has met. If it answers otherwise, that is said and nothing is written twice";
export const ITEM_MAKE_AZURE_UNTESTED = "Azure DevOps is not tested yet: the work item is made from its documented API, which no test here has met. If it answers otherwise, that is said and nothing is made twice";

const ASK_ID_RE = /^[a-f0-9]{16}$/;
const MEMBER_RE = /^(github|gitlab|forgejo|azure):(.+)$/;
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const iso = (ms) => new Date(ms).toISOString();
const codeOf = (error) => (typeof error?.code === "string" ? error.code : "error");

/** The members of a project that are forge repositories, `{ member, kind, repo }`. */
function repoMembers(members) {
	return (Array.isArray(members) ? members : []).map((member) => {
		const m = MEMBER_RE.exec(typeof member === "string" ? member : "");
		return m ? { member, kind: m[1], repo: m[2] } : null;
	}).filter(Boolean);
}

/**
 * Item `number` of member `m` as the roadmap spells it (`INT-ROADMAP-ITEMS`): `pull` true for a pull or merge request,
 * false for an issue or work item, null for either (GitHub and Forgejo number both from one sequence, so `#` names either).
 */
function refOn(m, number, pull) {
	if (m.kind === "azure") return pull === true ? `azure:${m.repo}!${number}` : `azure:${m.repo.split("/")[0]}#${number}`;
	if (m.kind === "gitlab") return `gitlab:${m.repo}${pull === true ? "!" : "#"}${number}`;
	return `${m.kind}:${m.repo}#${number}`;
}

/** A new issue's reference on `member`, as the roadmap and the work records spell it: an Azure work item belongs to its project. */
export function newItemRef(member, number) {
	const m = memberRepo(member);
	return m === null || !Number.isSafeInteger(number) || number <= 0 ? null : refOn(m, number, false);
}

/** Whether `path` (as a person wrote it, maybe nothing) names member `m`: its whole path, or its last part. */
function pathNames(m, path) {
	if (path === "") return true;
	const p = path.toLowerCase();
	const r = m.repo.toLowerCase();
	if (p === r) return true;
	// An Azure member is project/repository: either names it, and a work item belongs to the project.
	if (m.kind === "azure") return r.split("/").includes(p);
	return !p.includes("/") && r.split("/").at(-1) === p;
}

const NUMBER_RE = /^[1-9][0-9]{0,9}$/;
const decoded = (s) => {
	try {
		return decodeURIComponent(s);
	} catch {
		return s;
	}
};

/** A forge address as `{ path, kinds, pull, number, azure? }`, or null for one this does not know. */
function addressParts(text) {
	let url;
	try {
		url = new URL(text);
	} catch {
		return null;
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") return null;
	const seg = url.pathname.split("/").filter((s) => s !== "").map(decoded);
	// GitLab: <group>/<sub>/<project>/-/issues/<iid>, /-/work_items/<iid> (an issue's newer address), /-/merge_requests/<iid>.
	const dash = seg.indexOf("-");
	if (dash > 0 && ["issues", "work_items", "merge_requests"].includes(seg[dash + 1]) && NUMBER_RE.test(seg[dash + 2] ?? "")) return { path: seg.slice(0, dash).join("/"), kinds: ["gitlab"], pull: seg[dash + 1] === "merge_requests", number: Number(seg[dash + 2]) };
	// Azure DevOps: <org>/<project>/_workitems/edit/<id>, and <org>/<project>/_git/<repo>/pullrequest/<id>.
	const wi = seg.indexOf("_workitems");
	if (wi >= 1 && seg[wi + 1] === "edit" && NUMBER_RE.test(seg[wi + 2] ?? "")) return { path: seg[wi - 1], kinds: ["azure"], pull: false, number: Number(seg[wi + 2]), azure: "project" };
	const git = seg.indexOf("_git");
	if (git >= 1 && seg[git + 2] === "pullrequest" && NUMBER_RE.test(seg[git + 3] ?? "")) return { path: `${seg[git - 1]}/${seg[git + 1]}`, kinds: ["azure"], pull: true, number: Number(seg[git + 3]), azure: "repo" };
	// GitHub (`/pull/`) and Forgejo (`/pulls/`): <owner>/<repo>/issues/<n> is either's.
	if (seg.length >= 4 && ["issues", "pull", "pulls"].includes(seg[2]) && NUMBER_RE.test(seg[3])) return { path: `${seg[0]}/${seg[1]}`, kinds: seg[2] === "pull" ? ["github"] : seg[2] === "pulls" ? ["forgejo"] : ["github", "forgejo"], pull: seg[2] === "issues" ? null : true, number: Number(seg[3]) };
	return null;
}

/**
 * The item a person named, against the project's members (issue #1294, the Add box and `dispatch_roadmap_add`): `#1589`,
 * `repo#1589`, `owner/repo#1589`, `kind:owner/repo#1589` (`!` for a GitLab merge request or an Azure pull request), or a
 * forge address (GitHub's issues and pull, GitLab's issues, work items and merge requests, Forgejo's issues and pulls,
 * Azure DevOps' work items and pull requests), matched by its path, never its host. `repository`, when given, is the
 * member it must be on. Answers `{ refs: [{ ref, member }] }`, more than one where it could be an item of several
 * repositories (the caller asks which), or `{ refusal }`.
 */
export function itemsNamed(text, members, { repository = null } = {}) {
	const said = typeof text === "string" ? text.trim() : "";
	if (said === "" || said.length > 300) return { refusal: "name the item as #1589, repo#1589, owner/repo#1589 or github:owner/repo#1589, or paste its address" };
	const all = repoMembers(members);
	if (repository !== null && !all.some((m) => m.member === repository)) return { refusal: `${repository} is not one of the project's repositories` };
	let path;
	let kinds;
	let pull;
	let number;
	let azure = null;
	if (/^https?:\/\//i.test(said)) {
		const parts = addressParts(said);
		if (parts === null) return { refusal: "that address is not one of an issue, a pull or merge request or a work item on GitHub, GitLab, Forgejo or Azure DevOps" };
		({ path, kinds, pull, number } = parts);
		azure = parts.azure ?? null;
	} else {
		const m = /^(?:(github|gitlab|forgejo|azure):)?([^\s#!]*)([#!])([1-9][0-9]{0,9})$/u.exec(said);
		if (!m) return { refusal: "name the item as #1589, repo#1589, owner/repo#1589 or github:owner/repo#1589, or paste its address" };
		path = m[2];
		kinds = m[1] ? [m[1]] : ["github", "gitlab", "forgejo", "azure"];
		pull = m[3] === "!" ? true : null;
		number = Number(m[4]);
	}
	const fits = all.filter((m) => kinds.includes(m.kind) && (repository === null || m.member === repository)).filter((m) => {
		if (azure === "project") return m.repo.split("/")[0].toLowerCase() === path.toLowerCase();
		if (azure === "repo") return m.repo.toLowerCase() === path.toLowerCase();
		return pathNames(m, path);
	});
	const refs = [];
	for (const m of fits) {
		// A GitLab or Azure `#` is an issue or work item; on GitHub and Forgejo `#` and `!` name one sequence.
		const ref = refOn(m, number, m.kind === "gitlab" || m.kind === "azure" ? pull === true : pull);
		if (ROADMAP_REF_RE.test(ref) && !refs.some((r) => r.ref === ref)) refs.push({ ref, member: m.member });
	}
	if (refs.length === 0) return { refusal: `${said} names no repository of this project (${all.map((m) => m.member).join(", ") || "it has none on a forge"})` };
	return { refs };
}

/**
 * Why `words`, what a person wrote in `field`, cannot be taken because they hold a character nobody sees (issue #1242), named as `field`
 * and never echoed; null where they hold none. A line's end and a tab are seen; a control character has a refusal of its own.
 */
export function unseenIn(field, words) {
	const character = typeof words === "string" ? hiddenCharacter(words.replace(/[\r\t]/g, "")) : null;
	return character === null || /^U\+00[01789]/.test(character) ? null : `${field} holds a character nobody sees (${character}), so nobody could read all of it; take it out`;
}

/**
 * A line GitLab reads as a command (`/close`, `/label ~x`) and carries out by the account that writes it, in an issue's text and in a comment alike: that command, or null.
 * It acts only on a name of its own at the start of a line, with nothing right after it, so a path such as `/api/health` is none.
 */
const gitlabCommandIn = (text) => /^[ \t]*(\/[a-z_]+)(?=\s|$)/im.exec(text)?.[1] ?? null;

/**
 * A new item's title and description as a person wrote them, held to what the host writes (issue #1294): `{ title, body }`
 * (the title trimmed, the body's line ends as `\n`, null for none) or `{ refusal }`. Neither holds a character the person cannot see,
 * since every run on the item reads them (issue #1242); gaps stay, which a code block is made of. `stored`: an ask that was taken before
 * that was refused is still carried out. `commands`: whether a line GitLab carries out is refused, which one stored is not for, nor a draft a person still reads and may change.
 */
export function makeFieldsOf({ title, body, member }, { stored = false, commands = !stored } = {}) {
	const unseen = stored ? null : unseenIn("title", title) ?? unseenIn("body", body);
	if (unseen !== null) return { refusal: unseen };
	const max = titleMaxOf(member);
	const refusal = `title must be the new item's title, one line of 1 to ${max} characters${max === ROADMAP_ASK_TITLE_MAX ? "" : " on Azure DevOps"}`;
	if (typeof title !== "string") return { refusal };
	const t = title.trim();
	if (t === "" || (max === ROADMAP_ASK_TITLE_MAX ? [...t].length : t.length) > max || /\p{Cc}/u.test(t)) return { refusal };
	if (body === undefined || body === null || body === "") return { title: t, body: null };
	if (typeof body !== "string") return { refusal: "body must be text, at most 8 KiB" };
	const b = body.replace(/\r\n?/g, "\n");
	if (Buffer.byteLength(b, "utf8") > ROADMAP_ASK_BODY_MAX_BYTES) return { refusal: `body must be at most 8 KiB (${ROADMAP_ASK_BODY_MAX_BYTES} bytes); it is ${Buffer.byteLength(b, "utf8")}` };
	if (/[\p{Cc}]/u.test(b.replace(/[\n\t]/g, ""))) return { refusal: "body holds a control character; it may hold line breaks and tabs" };
	const command = commands && memberRepo(member)?.kind === "gitlab" ? gitlabCommandIn(b) : null;
	if (command !== null) return { refusal: `body holds a line that GitLab carries out as a command, ${command}: start that line with another character` };
	return { title: t, body: b.trim() === "" ? null : b };
}

/** An ask as stored, read back: the ask, or null for one this release does not read (left alone, never acted on). */
export function askOf(text) {
	let a;
	try {
		a = JSON.parse(text);
	} catch {
		return null;
	}
	if (!plain(a) || a.v !== 1 || !ASK_ID_RE.test(a.id ?? "") || !ROADMAP_ASK_KINDS.includes(a.kind) || !ROADMAP_ASK_STATES.includes(a.state)) return null;
	if (!Number.isFinite(Date.parse(a.at ?? "")) || typeof a.member !== "string" || !MEMBER_RE.test(a.member) || !ROADMAP_LANES.includes(a.lane)) return null;
	if (typeof a.by !== "string" || a.by === "" || a.by.length > 128 || (a.role !== "person" && a.role !== "agent")) return null;
	const places = [a.position, a.above, a.below].filter((x) => x !== null && x !== undefined);
	if (places.length > 1 || (a.position !== null && a.position !== undefined && (!Number.isSafeInteger(a.position) || a.position < 1))) return null;
	if ([a.above, a.below].some((r) => r !== null && r !== undefined && !ROADMAP_REF_RE.test(r))) return null;
	if (a.kind === "add" && !ROADMAP_REF_RE.test(a.ref ?? "")) return null;
	if (a.kind === "make" && a.state === "pending" && makeFieldsOf({ title: a.title, body: a.body, member: a.member }, { stored: true }).refusal) return null;
	return a;
}

/** An ask without the person's words: what is kept once it is taken past its make, settled or expired. */
const wordless = (a) => {
	const { title, body, ...rest } = a;
	return rest;
};

/**
 * KEYS: the asks hash. ARGV: ask id, the value it must hold now ("" for none), the value to set ("" to delete), the key's
 * expiry in ms, the most asks it holds. 1 when swapped, 0 when the ask is not as read, -1 when a new ask finds it full.
 */
const SWAP_SCRIPT = `
local cur = redis.call('HGET', KEYS[1], ARGV[1])
if (cur or '') ~= ARGV[2] then return 0 end
if ARGV[3] == '' then
  redis.call('HDEL', KEYS[1], ARGV[1])
else
  if not cur and redis.call('HLEN', KEYS[1]) >= tonumber(ARGV[5]) then return -1 end
  redis.call('HSET', KEYS[1], ARGV[1], ARGV[3])
end
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return 1`;

/**
 * The asks of every project over one Valkey client (`hgetall`, `eval`). `rows(p)` answers each stored ask as `{ id, raw,
 * ask }` (`ask` null for one this release does not read), `list(p)` the asks it reads, oldest first. `swap` is the one
 * write. `add(p, fields)` tidies the key first (an ask past its window expires, a settled one past its keep goes) and
 * adds a pending ask: `{ outcome: "added", ask }` or `{ outcome: "full" }`. Throws only on infrastructure.
 */
export function makeRoadmapAsks({ redis, now = Date.now, newId = () => randomBytes(8).toString("hex") }) {
	const key = (p) => roadmapKeys(p).asks;
	async function rows(p) {
		const hash = (await redis.hgetall(key(p))) ?? {};
		return Object.entries(hash).map(([id, raw]) => ({ id, raw, ask: askOf(raw) })).sort((a, b) => Date.parse(a.ask?.at ?? "") - Date.parse(b.ask?.at ?? ""));
	}
	async function swap(p, id, before, after) {
		const got = Number(await redis.eval(SWAP_SCRIPT, 1, key(p), id, before ?? "", after ?? "", String(ROADMAP_ASK_KEEP_MS), String(ROADMAP_ASKS_MAX)));
		return got === 1 ? "swapped" : got === -1 ? "full" : "lost";
	}
	async function tidy(p) {
		const at = now();
		for (const row of await rows(p)) {
			const a = row.ask;
			if (a === null) continue;
			const next = tidied(a, at);
			if (next !== a) await swap(p, row.id, row.raw, next === null ? "" : JSON.stringify(next));
		}
	}
	return {
		rows,
		swap,
		tidy,
		async list(p) {
			return (await rows(p)).map((r) => r.ask).filter(Boolean);
		},
		async add(p, fields) {
			await tidy(p);
			const ask = { v: 1, id: newId(), ...fields, at: iso(now()), state: "pending" };
			if (askOf(JSON.stringify(ask)) === null) throw Object.assign(new Error("an ask that does not read back"), { code: "invalid" });
			let out = await swap(p, ask.id, "", JSON.stringify(ask));
			// Full: the bound is for asks still in hand. A settled ask is kept only so the page can show its answer, so the
			// oldest settled one makes room, one at a time; only asks still pending or taken refuse a new one.
			while (out === "full") {
				const settled = (await rows(p)).find((r) => r.ask !== null && r.ask.state !== "pending" && r.ask.state !== "taken");
				if (!settled) break;
				await swap(p, settled.id, settled.raw, "");
				out = await swap(p, ask.id, "", JSON.stringify(ask));
			}
			return out === "swapped" ? { outcome: "added", ask } : { outcome: out === "full" ? "full" : "lost" };
		},
	};
}

/**
 * What tidying does to one ask at `at`: an ask pending past `ROADMAP_ASK_MS` expires ("no host took it"), one taken and
 * not settled within it is `unknown` (its host stopped before it said), a settled one past `ROADMAP_ASK_KEEP_MS` goes
 * (null); else the ask itself. Each settled shape holds none of the person's words.
 */
export function tidied(a, at) {
	if (a.state === "pending" && at - Date.parse(a.at) > ROADMAP_ASK_MS) return { ...wordless(a), state: "expired", settledAt: iso(at), result: { sentence: ROADMAP_ASK_NO_HOST } };
	if (a.state === "taken" && at - Date.parse(a.takenAt ?? a.at) > ROADMAP_ASK_MS) return { ...wordless(a), state: "unknown", settledAt: iso(at), result: { sentence: `the host that took it (${a.host ?? "a host"}) stopped before it said what became of it${a.made ? `; it had made ${a.made}` : ""}: look on the forge before asking again`, ...(a.made && { ref: a.made }) } };
	if (ROADMAP_ASK_SETTLED.includes(a.state) && at - Date.parse(a.settledAt ?? a.at) > ROADMAP_ASK_KEEP_MS) return null;
	return a;
}

/** A make's answer that says the issue was not made: refused before anything was sent, or a 4xx (a 408 is no answer). */
export function makeRefused(error) {
	return error?.notSent === true || (Number.isSafeInteger(error?.status) && error.status >= 400 && error.status < 500 && error.status !== 408);
}

const links = (list) => (Array.isArray(list) ? list.filter((r) => typeof r === "string") : []);

/**
 * The host's side (issue #1294): `take(project)` claims each pending ask of a project whose roadmap trigger this host
 * serves, and acts on it. `asks` is `makeRoadmapAsks`'s, `store` the roadmap store, `projects()` the live parsed
 * projects.json; `readItem(member, ref)` answers `readRoadmapItem`'s `{ item } | { closed } | { missing } | { noReader }`
 * (throws when the forge did not answer), `makeItem(member, { title, body })` answers `{ number }` (throws with the HTTP
 * `status`, or `notSent`, when it did not make one). Never throws for one ask: each is settled, or left taken with a log
 * line when Valkey stops answering (and then tidied to `unknown`).
 */
export function makeRoadmapAskTaker({ asks, store, projects = () => [], readItem, makeItem, host = "worker", now = () => Date.now(), log = () => {} }) {
	async function act(project, entry, held) {
		let current = held;
		const a = held.ask;
		const writer = { kind: a.role === "agent" ? "agent" : "person", by: a.by };
		const settle = async (state, result) => {
			const next = { ...wordless(current.ask), state, settledAt: iso(now()), result };
			const out = await asks.swap(project, a.id, current.raw, JSON.stringify(next));
			log(out === "swapped" ? "roadmap_ask_settled" : "roadmap_ask_unsettled", { project, ask: a.id, kind: a.kind, state });
			return next;
		};
		if (!(Array.isArray(entry.members) && entry.members.includes(a.member))) return settle("refused", { sentence: `${a.member} is no longer a repository of ${project}; nothing was ${a.kind === "make" ? "made" : "added"}` });
		const m = memberRepo(a.member);
		let ref = a.ref ?? null;
		let made = null;
		if (a.kind === "make") {
			// The audit row first, as every roadmap write: a make that cannot be recorded is not made.
			try {
				store.record({ at: iso(now()), project, outcome: "make", ask: a.id, member: a.member, writer });
			} catch {
				return settle("refused", { sentence: "the roadmap's audit file could not be written, so nothing was made" });
			}
			let got;
			try {
				got = await makeItem(a.member, { title: a.title, body: a.body ?? null });
			} catch (error) {
				const status = Number.isSafeInteger(error?.status) ? error.status : null;
				const refused = makeRefused(error);
				try {
					store.record({ at: iso(now()), project, outcome: refused ? "make-refused" : "make-unknown", ask: a.id, member: a.member, ...(status !== null && { status }), writer });
				} catch (e) {
					log("roadmap_audit_unwritten", { project, code: codeOf(e) });
				}
				log("roadmap_ask_make_failed", { project, ask: a.id, status, refused });
				if (refused) return settle("refused", { sentence: error?.notSent === true ? `this host could not reach ${a.member} with its own forge identity, so nothing was made` : `${a.member} refused to make the issue (HTTP ${status}); nothing was made` });
				// Never asked again: the issue may be there.
				return settle("unknown", { sentence: `not known whether ${a.member} made the issue (${status !== null ? `HTTP ${status}` : "no answer"}): look on the forge before asking again; nothing was placed` });
			}
			const number = Number(got?.number);
			if (!Number.isSafeInteger(number) || number <= 0) return settle("unknown", { sentence: `${a.member} answered with no issue number, so it is not known whether it made the issue: look on the forge before asking again; nothing was placed` });
			made = newItemRef(a.member, number);
			ref = made;
			try {
				store.record({ at: iso(now()), project, outcome: "made", ref, ask: a.id, member: a.member, writer });
			} catch (e) {
				log("roadmap_audit_unwritten", { project, code: codeOf(e) });
			}
			// The new reference before it is placed, and the person's words out: they are on the forge now.
			const next = { ...wordless(current.ask), made };
			const raw = JSON.stringify(next);
			if ((await asks.swap(project, a.id, current.raw, raw)) !== "swapped") {
				log("roadmap_ask_unrecorded", { project, ask: a.id });
				return null;
			}
			current = { ask: next, raw };
		}
		const was = made ? `made ${made} on ${a.member}, but ` : "";
		const not = made ? "it was not placed" : "nothing was placed";
		let item = null;
		try {
			const got = await readItem(a.member, ref);
			if (got?.closed) return settle("refused", { sentence: `${was}${ref} is closed on the forge, and only an open item goes on the roadmap; ${not}`, ...(made && { ref }) });
			if (got?.missing) return settle("refused", { sentence: made ? `${was}${ref} could not be found to read back; ${not}` : `${ref} is no item of ${a.member}; ${not}`, ...(made && { ref }) });
			if (got?.item) item = got.item;
			else if (!made) return settle("refused", { sentence: `this host does not read ${m?.kind ?? "that forge"}; ${not}` });
		} catch (error) {
			const status = Number.isSafeInteger(error?.status) ? ` (HTTP ${error.status})` : "";
			// A just-made issue is open whatever its read said; an item added by its reference must be read.
			if (!made) return settle("refused", { sentence: `${ref} could not be read on the forge${status}; ${not}: try again` });
			log("roadmap_ask_unread", { project, ask: a.id, code: codeOf(error) });
		}
		// Its facts beside the last read's (no title, no author, no text), so the person's move judges it open.
		const at = now();
		let facts;
		try {
			const prior = await store.items(project);
			const base = prior && !prior.corrupt && Array.isArray(prior.items) ? prior : { at: iso(at), cut: true, repos: [], items: [] };
			const before = base.items.find((i) => i?.ref === ref) ?? null;
			const fact = {
				ref,
				member: a.member,
				kind: item?.kind === "pr" ? "pr" : "issue",
				draft: item?.draft === true,
				updatedAt: Number.isFinite(item?.updatedAt) ? item.updatedAt : null,
				blockedBy: links(item?.blockedBy),
				blocks: links(item?.blocks),
				parent: typeof item?.parent === "string" ? item.parent : null,
				children: links(item?.children),
				closes: links(item?.closes),
				entered: Number.isFinite(before?.entered) ? before.entered : a.lane === "notPlanned" ? null : at,
			};
			facts = { ...base, items: [...base.items.filter((i) => i?.ref !== ref), fact] };
			await store.setItems(project, facts);
		} catch (error) {
			log("roadmap_ask_facts_unwritten", { project, ask: a.id, code: codeOf(error) });
			return settle("refused", { sentence: `${was}Valkey did not answer keeping ${ref}'s facts; ${not}`, ...(made && { ref }) });
		}
		// Placed as the person's move: judged as theirs, written as theirs (it counts for drive in Now), audited as theirs.
		for (let attempt = 0; attempt < 3; attempt += 1) {
			let current0;
			let pins;
			try {
				[current0, pins] = await Promise.all([store.current(project), store.pins(project)]);
			} catch (error) {
				log("roadmap_ask_unread", { project, ask: a.id, code: codeOf(error) });
				return settle("refused", { sentence: `${was}Valkey did not answer the read of the roadmap; ${not}`, ...(made && { ref }) });
			}
			if (current0?.corrupt) return settle("refused", { sentence: `${was}${project}'s stored roadmap does not decode; ${not}: look at it with pi-dispatch doctor`, ...(made && { ref }) });
			const planned = planPersonMove({ project, current: current0, facts, pins: pins ?? {}, ref, lane: a.lane, position: a.position ?? null, above: a.above ?? null, below: a.below ?? null });
			if (planned.refusal) return settle("refused", { sentence: `${was}${planned.refusal}`, ...(made && { ref }) });
			if (planned.unchanged) {
				const there = positionsOf(current0?.roadmap ?? null).get(ref);
				return settle("placed", { ref, from: there?.lane ?? null, fromAt: there ? there.index + 1 : null, to: there?.lane ?? a.lane, toAt: there ? there.index + 1 : null });
			}
			const change = planned.changes[0];
			let out;
			try {
				out = await store.write(project, { roadmap: planned.roadmap, expectedId: planned.expectedId, writer, row: { outcome: "applied", kind: "person-move", ref, from: change.from, to: change.to, ask: a.kind }, now: now(), touched: [ref] });
			} catch (error) {
				log("roadmap_ask_unwritten", { project, ask: a.id, code: codeOf(error) });
				return settle("refused", { sentence: `${was}the roadmap could not be written (its audit file, or Valkey, did not answer); ${not}`, ...(made && { ref }) });
			}
			if (out?.outcome !== "applied") continue;
			for (const p of planned.pinMoves) {
				try {
					if (p.to === null) await store.unpin(project, p.ref, { by: a.by, role: writer.kind, now: now() });
					else await store.pin(project, p.ref, p.to, { by: a.by, role: writer.kind, now: now() });
				} catch (error) {
					log("roadmap_ask_pin_unmoved", { project, ask: a.id, code: codeOf(error) });
				}
			}
			return settle("placed", { ref, from: change.from, fromAt: change.fromAt, to: change.to, toAt: change.toAt });
		}
		return settle("refused", { sentence: `${was}the roadmap kept changing while ${ref} was placed; ${not}: add it again`, ...(made && { ref }) });
	}
	return {
		/** Take and act on `project`'s pending asks, oldest first: each settled ask, or null where it could not be settled. */
		async take(project) {
			const entry = (projects() ?? []).find((p) => p.id === project);
			if (!entry?.roadmap || entry.roadmap.mode === "off") return [];
			const out = [];
			for (const row of await asks.rows(project)) {
				const a = row.ask;
				if (a === null || a.state !== "pending") continue;
				const at = now();
				if (at - Date.parse(a.at) > ROADMAP_ASK_MS) {
					await asks.swap(project, a.id, row.raw, JSON.stringify(tidied(a, at)));
					continue;
				}
				// The claim: pending to taken in one compare and set, so no other host or tick acts on it.
				const taken = { ...a, state: "taken", host, takenAt: iso(at) };
				const raw = JSON.stringify(taken);
				if ((await asks.swap(project, a.id, row.raw, raw)) !== "swapped") continue;
				log("roadmap_ask_taken", { project, ask: a.id, kind: a.kind });
				try {
					out.push(await act(project, entry, { ask: taken, raw }));
				} catch (error) {
					log("roadmap_ask_failed", { project, ask: a.id, code: codeOf(error) });
					out.push(null);
				}
			}
			return out;
		},
	};
}
