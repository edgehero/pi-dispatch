/**
 * Reading a project's skills for a page (issue #1355, `DES-SKILLS-PAGE`, `INT-SKILLS-KEYS`). The console holds no clone and no
 * forge credential, so it writes an ask, a worker host that can read the repository takes it, and the answer is kept some
 * minutes for every page that asks next. The overlay, the staged packages and the folders `run.skillsDir` names are each
 * host's own, so every host answers for its own.
 *
 *   skills:asks          HASH  a repository as projects.json spells it, or `hosts`, to when it was asked (`p:<ms>`) or which
 *                              host took it when (`t:<ms>:<host>`)
 *   skills:repo:<hash>   STRING  one repository's answer, JSON
 *   skills:host:<name>   STRING  one host's own places, JSON
 *
 * NOTHING DECIDES ANYTHING FROM THESE KEYS. No job, gate or bound reads them: a run reads its own skill at the commit it pins.
 * Delete them all and a page asks again.
 *
 * WHAT A WRITER OF VALKEY GAINS is one read, by a host that holds the credential, of a repository that host's own projects.json
 * names, and an ask for any other is left to lapse. A host reads a repository again only once its answer is `SKILLS_FRESH_MS`
 * old by Valkey's own count of it, whoever asks and however often, so neither many open pages nor a clock that is off make
 * it fetch more.
 *
 * THE ANSWER IS REBUILT on every read (skill-listing.mjs), since another host wrote it.
 */
import { createHash } from "node:crypto";
import { isPackageName } from "./package-names.mjs";
import { listedSkills } from "./skill-listing.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

export const SKILL_ASKS_KEY = "skills:asks";
export const repositorySkillsKey = (member) => `skills:repo:${hash16(member)}`;
export const hostSkillsKey = (name) => `skills:host:${name}`;
/** The field every host answers. No repository is spelled so: each starts with its forge and a colon. */
export const HOST_SKILLS_ASK = "hosts";

/** Why a repository was not read, one closed word each (repository-skills.mjs). */
export const REPOSITORY_SKILLS_WHY = Object.freeze(["no-credential", "refused", "not-found", "redirected", "no-answer", "too-large", "timeout", "failed"]);

/** How old an answer may be before a page asks for another, how long it is kept, and the same for a repository that gave none. */
export const SKILLS_FRESH_MS = 5 * 60_000;
export const SKILLS_UNREAD_FRESH_MS = 60_000;
export const SKILLS_KEEP_MS = 30 * 60_000;
/** How long an ask waits for a host before the page says none took it, and how long one that took it has to answer. */
export const SKILL_ASK_MS = 30_000;
export const SKILL_TAKEN_MS = 90_000;
/** The most repositories one page asks for, and the most asks the key holds. */
export const SKILL_ASKS_A_PAGE = 20;
const SKILL_ASKS_MAX = 64;
/** The most places one host answers for, and the bytes of one answer read back. */
export const HOST_PLACES_MAX = 64;
export const SKILL_ANSWER_MAX_BYTES = 1024 * 1024;

const MEMBER_RE = /^(github|gitlab|forgejo|azure):(\S(?:[^\p{Cc}]{0,248}\S)?)$/u;
const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/+@-]{0,99}$/;
const VERSION_RE = /^[0-9A-Za-z.+-]{1,64}$/;
/** The materialiser's refusals, the only reasons an `over` answer gives (materialize.mjs `checkLimits`). */
const OVER_REASONS = Object.freeze(["pi-too-many-files", "pi-file-too-large", "pi-too-large", "pi-path-collision"]);

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const hash16 = (text) => createHash("sha256").update(String(text)).digest("hex").slice(0, 16);
const isoOf = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v) && Number.isFinite(Date.parse(v)) ? v : null);

/** A folder `run.skillsDir` names, said without its path: the console hashes the same setting and finds its triggers by it. */
export const skillsDirDigest = (dir) => hash16(`skills-dir\n${dir}`);

/** `{ kind, repo }` of a repository as projects.json spells one, or null. */
export function askedRepository(member) {
	const m = typeof member === "string" ? MEMBER_RE.exec(member) : null;
	return m === null ? null : { kind: m[1], repo: m[2] };
}

function parse(text) {
	if (typeof text !== "string" || text.length > SKILL_ANSWER_MAX_BYTES) return null;
	try {
		const doc = JSON.parse(text);
		return isObject(doc) && doc.v === 1 ? doc : null;
	} catch {
		return null;
	}
}

/**
 * A repository's answer REBUILT, or null: `{ at, host, state }` with `readRepositorySkills`' own fields for each state, and
 * `lastTry: { at, why }` on an answer kept past a later read that failed.
 */
export function repositorySkillsOf(text, member) {
	const doc = parse(text);
	const at = isoOf(doc?.at);
	if (at === null || doc.member !== member) return null;
	const head = { at, host: WORKER_NAME_RE.test(doc.host ?? "") ? doc.host : null };
	if (doc.state === "empty") return { ...head, state: "empty" };
	if (doc.state === "unread") return { ...head, state: "unread", why: REPOSITORY_SKILLS_WHY.includes(doc.why) ? doc.why : "failed" };
	if (!SHA_RE.test(doc.commit ?? "")) return null;
	const tried = isObject(doc.lastTry) && isoOf(doc.lastTry.at) && REPOSITORY_SKILLS_WHY.includes(doc.lastTry.why) ? { lastTry: { at: doc.lastTry.at, why: doc.lastTry.why } } : {};
	const tip = { ...head, commit: doc.commit, ...(BRANCH_RE.test(doc.branch ?? "") ? { branch: doc.branch } : {}), ...tried };
	if (doc.state === "over") return { ...tip, state: "over", reason: OVER_REASONS.includes(doc.reason) ? doc.reason : OVER_REASONS[0] };
	const list = doc.state === "read" ? listedSkills(doc) : null;
	if (list === null) return null;
	const author = typeof doc.author === "string" && doc.author.length <= 640 ? authorOf(doc.author) : "";
	return { ...tip, state: "read", ...(author === "" ? {} : { author }), ...(isoOf(doc.committedAt) ? { committedAt: doc.committedAt } : {}), ...list };
}
const authorOf = (text) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "").trim();

/** A host's answer REBUILT, or null: `{ at, host, places }`, each place `{ source, package?, version?, digest?, skills, more, unnamed, unknown? }`. */
export function hostSkillsOf(text, name) {
	const doc = parse(text);
	const at = isoOf(doc?.at);
	if (at === null || doc.host !== name || !Array.isArray(doc.places)) return null;
	const places = doc.places.slice(0, HOST_PLACES_MAX).flatMap((raw) => {
		const list = listedSkills(raw);
		if (list === null) return [];
		if (raw.source === "overlay") return [{ source: "overlay", ...list }];
		if (raw.source === "package" && isPackageName(raw.package)) return [{ source: "package", package: raw.package, version: VERSION_RE.test(raw.version ?? "") ? raw.version : null, ...list }];
		if (raw.source === "trigger" && /^[0-9a-f]{16}$/.test(raw.digest ?? "")) return [{ source: "trigger", digest: raw.digest, ...list }];
		return [];
	});
	return { at, host: name, places, ...(doc.cut === true ? { cut: true } : {}) };
}

/**
 * Ask, or leave an ask that still waits. KEYS: the asks. ARGV: now, how long an ask waits, how long one taken has, the most
 * fields, the key's expiry, then each field. An ask past its time is one nobody will answer, so it goes; a full key takes no more.
 */
const ASK_SCRIPT = `
local now = tonumber(ARGV[1])
local all = redis.call('HGETALL', KEYS[1])
local held = 0
for i = 1, #all, 2 do
  local state, at = string.match(all[i + 1], '^([pt]):(%d+)')
  if not state or now - tonumber(at) > tonumber(state == 'p' and ARGV[2] or ARGV[3]) or tonumber(at) - now > 60000 then redis.call('HDEL', KEYS[1], all[i]) else held = held + 1 end
end
local added = 0
for i = 6, #ARGV do
  if held < tonumber(ARGV[4]) and redis.call('HSETNX', KEYS[1], ARGV[i], 'p:' .. ARGV[1]) == 1 then held = held + 1 added = added + 1 end
end
if held > 0 then redis.call('PEXPIRE', KEYS[1], ARGV[5]) end
return added`;

/** Whether a host had no time to read every file of an answer, a repository's or its own places'. */
export const cutShort = (answer) => [answer, ...(answer.places ?? [])].some(({ unknown }) => unknown === "busy");

/** How long an answer stands before another is asked for: a repository that did not answer, or a host that had no time for it, is tried again sooner. */
export const freshFor = (answer) => (answer.state === "unread" || answer.lastTry || cutShort(answer) ? SKILLS_UNREAD_FRESH_MS : SKILLS_FRESH_MS);

/** An ask's field read back: `{ state: "waiting" | "taken", at, host? }`, or null. */
export function askOf(value) {
	const m = typeof value === "string" ? /^([pt]):(\d{1,16})(?::(.{1,64}))?$/.exec(value) : null;
	if (m === null) return null;
	return m[1] === "p" ? { state: "waiting", at: Number(m[2]) } : { state: "taken", at: Number(m[2]), host: WORKER_NAME_RE.test(m[3] ?? "") ? m[3] : null };
}

/**
 * The console's side over one Valkey client. `read({ members, hosts, ask })` answers what is kept, and with `ask` first asks
 * for what is missing or old: `{ repositories: Map(member -> answer | null), hosts: Map(name -> answer | null), asks: Map(field
 * -> ask), askFailed? }`. Throws where Valkey did not answer the read; an ask it refused only says so.
 */
export function makeSkillReads({ redis, now = Date.now }) {
	const old = (answer, at) => answer === null || at - Date.parse(answer.lastTry?.at ?? answer.at) > freshFor(answer);
	return {
		async read({ members = [], hosts = [], ask = false } = {}) {
			const wanted = [...new Set(members.filter((m) => askedRepository(m) !== null))].slice(0, SKILL_ASKS_A_PAGE);
			const named = [...new Set(hosts.filter((name) => typeof name === "string" && WORKER_NAME_RE.test(name)))].slice(0, HOST_PLACES_MAX);
			const keys = [...wanted.map(repositorySkillsKey), ...named.map(hostSkillsKey)];
			const values = keys.length === 0 ? [] : await redis.mget(...keys);
			const repositories = new Map(wanted.map((member, i) => [member, repositorySkillsOf(values[i], member)]));
			const answers = new Map(named.map((name, i) => [name, hostSkillsOf(values[wanted.length + i], name)]));
			const at = now();
			const missing = [...wanted.filter((member) => old(repositories.get(member), at)), ...(named.some((name) => old(answers.get(name), at)) ? [HOST_SKILLS_ASK] : [])];
			let askFailed = false;
			if (ask && missing.length > 0) {
				try {
					await redis.eval(ASK_SCRIPT, 1, SKILL_ASKS_KEY, String(at), String(SKILL_ASK_MS), String(SKILL_TAKEN_MS), String(SKILL_ASKS_MAX), String(SKILLS_KEEP_MS), ...missing);
				} catch {
					askFailed = true;
				}
			}
			const fields = [...wanted, HOST_SKILLS_ASK];
			const asked = await redis.hmget(SKILL_ASKS_KEY, ...fields);
			return { repositories, hosts: answers, asks: new Map(fields.flatMap((field, i) => (askOf(asked[i]) === null ? [] : [[field, askOf(asked[i])]]))), ...(askFailed ? { askFailed } : {}) };
		},
	};
}
