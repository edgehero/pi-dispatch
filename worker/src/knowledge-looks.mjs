/**
 * What each host's daily look at a source file found (issue #1317, `INT-PROJECT-KNOWLEDGE`), and the console's asks for one now.
 *
 *   knowledge:looks           a hash, `<source>@<host>` to `{ v, host, at, sha, commit, triedAt, why, ask }`. `<source>` and
 *                             `<host>` in the field are digests, so no path and no repository stands here. `at` is the last
 *                             read that worked and `sha` the file's blob id then, null for a file that was gone; a read that
 *                             failed moves `triedAt` and `why` alone, so the last known state stays
 *   knowledge:asks            a hash, a source to `{ id, at, repo | folder, path }`, gone a minute after the last ask. A person's
 *                             Re-confirm and Add need the file's id as it is now, and a console holds no forge credential
 *   knowledge:claim:<lane>    who sweeps a lane now: a forge, or one host's own folders
 *   knowledge:reads:<lane>    how many sources the lane's sweeps read in the last 24 hours
 *
 * The looks never expire: a stale answer whose looks went would read as one that holds. They are bounded by what the triggers
 * file names instead (`prune`). A Valkey that lost them starts over, and every source is due at once.
 */
import { createHash, randomBytes } from "node:crypto";
import { isBlobId, isSourceRef, sourceKey } from "./knowledge.mjs";

export const KNOWLEDGE_LOOKS_KEY = "knowledge:looks";
export const KNOWLEDGE_ASKS_KEY = "knowledge:asks";
export const knowledgeClaimKey = (lane) => `knowledge:claim:${lane}`;
export const knowledgeReadsKey = (lane) => `knowledge:reads:${lane}`;

/** Why a source could not be read: the forge's own words of a Skills page, and what a folder can be. */
export const KNOWLEDGE_UNREAD_WHY = Object.freeze(["no-credential", "refused", "not-found", "redirected", "no-answer", "too-large", "timeout", "failed", "no-commit", "link"]);

/** The most rows kept, and how many hosts' rows a source keeps. */
export const KNOWLEDGE_LOOKS_MAX = 20_000;
export const KNOWLEDGE_HOSTS_A_SOURCE = 8;
/** How long a look at a file no answer names any more is kept: an Add reads its files before its answer is written. */
export const KNOWLEDGE_UNWANTED_MS = 7 * 86_400_000;
/** An ask is answered within this or not at all, and at most this many wait at once. */
export const KNOWLEDGE_ASK_MS = 30_000;
export const KNOWLEDGE_ASKS_MAX = 64;
const ASK_KEEP_MS = 60_000;
/** A claim is renewed while its sweep goes on (knowledge-check.mjs), however long a forge takes, and ends by itself when its worker does. */
export const KNOWLEDGE_CLAIM_MS = 10 * 60_000;

const digest16 = (text) => createHash("sha256").update(String(text)).digest("hex").slice(0, 16);
const FIELD_RE = /^([0-9a-f]{32})@([0-9a-f]{16})$/;
const ASK_ID_RE = /^[0-9a-f]{16}$/;
const HOST_RE = /^[^\p{Cc}]{1,255}$/u;
const count = (v) => Number.isSafeInteger(v) && v >= 0;

export const lookField = (source, host) => `${source}@${digest16(host)}`;
/** The lane of one host's own folders. A forge's is its kind. */
export const hostLane = (host) => `host-${digest16(host)}`;

/** One kept look, or null for anything else. */
export function lookOf(text) {
	let row;
	try { row = JSON.parse(text); } catch { return null; }
	if (row === null || typeof row !== "object" || row.v !== 1 || typeof row.host !== "string" || !HOST_RE.test(row.host) || !count(row.triedAt)) return null;
	const read = count(row.at) && (row.sha === null || isBlobId(row.sha));
	return {
		host: row.host, triedAt: row.triedAt,
		at: read ? row.at : null, sha: read ? row.sha : null, commit: read && isBlobId(row.commit) ? row.commit : null,
		why: KNOWLEDGE_UNREAD_WHY.includes(row.why) ? row.why : null, ask: ASK_ID_RE.test(row.ask ?? "") ? row.ask : null,
	};
}

function askOf(text) {
	let ask;
	try { ask = JSON.parse(text); } catch { return null; }
	if (ask === null || typeof ask !== "object" || !ASK_ID_RE.test(ask.id ?? "") || !count(ask.at)) return null;
	const { id, at, ...source } = ask;
	return isSourceRef(source) && source.sha === undefined ? { id, at, source } : null;
}

/** Let a lane go that is still this worker's, or keep it for longer. */
const RELEASE_SCRIPT = `if redis.call("GET",KEYS[1])==ARGV[1] then return redis.call("DEL",KEYS[1]) end; return 0`;
const RENEW_SCRIPT = `if redis.call("GET",KEYS[1])==ARGV[1] then return redis.call("PEXPIRE",KEYS[1],ARGV[2]) end; return 0`;
/** Count what a sweep means to read against the lane's day, and answer how much of it is left to it. */
const RESERVE_SCRIPT = `local used=tonumber(redis.call("GET",KEYS[1]) or "0"); local take=math.max(0,math.min(tonumber(ARGV[1]),tonumber(ARGV[2])-used)); if take>0 then redis.call("INCRBY",KEYS[1],take); if used==0 then redis.call("PEXPIRE",KEYS[1],ARGV[3]) end end; return take`;
/** Keep rows, but no new one past the most there may be. */
const KEEP_SCRIPT = `local kept=0; for i=2,#ARGV,2 do if redis.call("HEXISTS",KEYS[1],ARGV[i])==1 or redis.call("HLEN",KEYS[1])<tonumber(ARGV[1]) then redis.call("HSET",KEYS[1],ARGV[i],ARGV[i+1]); kept=kept+1 end end; return kept`;
const ASK_SCRIPT = `for i=3,#ARGV,2 do if redis.call("HEXISTS",KEYS[1],ARGV[i])==1 or redis.call("HLEN",KEYS[1])<tonumber(ARGV[1]) then redis.call("HSET",KEYS[1],ARGV[i],ARGV[i+1]) end end; redis.call("PEXPIRE",KEYS[1],ARGV[2]); return 1`;

/** A host's rows under its new name, each in one step; one the new name wrote already stays. */
const MOVE_SCRIPT = `local moved=0; for i=1,#ARGV,3 do if redis.call("HDEL",KEYS[1],ARGV[i])==1 and redis.call("HSETNX",KEYS[1],ARGV[i+1],ARGV[i+2])==1 then moved=moved+1 end end; return moved`;
/**
 * The machine `host` is called `to` from now on (issue #1361, machine-names.mjs): its looks are the new name's. Under the old name what its
 * folder had then would count beside what the same folder has now, and hold an answer back for days after the file was put right.
 */
export async function moveLooks(redis, host, to) {
	const args = Object.entries((await redis.hgetall(KNOWLEDGE_LOOKS_KEY)) ?? {}).flatMap(([field, text]) => {
		const source = FIELD_RE.exec(field)?.[1];
		const row = lookOf(text);
		return source === undefined || row?.host !== host ? [] : [field, lookField(source, to), JSON.stringify({ ...JSON.parse(text), host: to })];
	});
	let moved = 0;
	for (let i = 0; i < args.length; i += 1500) moved += Number(await redis.eval(MOVE_SCRIPT, 1, KNOWLEDGE_LOOKS_KEY, ...args.slice(i, i + 1500)));
	return moved;
}

/** The kept looks and the asks, over one Valkey client. Every method throws where Valkey does: the caller says "not known". */
export function makeKnowledgeLooks({ redis, now = Date.now }) {
	return {
		/** Every look, as a Map from a source to its rows. */
		async read() {
			const all = (await redis.hgetall(KNOWLEDGE_LOOKS_KEY)) ?? {};
			const out = new Map();
			for (const [field, text] of Object.entries(all)) {
				const source = FIELD_RE.exec(field)?.[1];
				const row = source === undefined ? null : lookOf(text);
				if (row === null) continue;
				if (!out.has(source)) out.set(source, []);
				out.get(source).push(row);
			}
			return out;
		},
		/** Keep one host's rows, `[source key, row]` each. */
		async keep(host, rows) {
			if (rows.length === 0) return 0;
			return Number(await redis.eval(KEEP_SCRIPT, 1, KNOWLEDGE_LOOKS_KEY, String(KNOWLEDGE_LOOKS_MAX), ...rows.flatMap(([source, row]) => [lookField(source, host), JSON.stringify({ v: 1, host, ...row })])));
		},
		/** Let go of what nothing names any more, and of all but the newest hosts of a source. `wanted` holds the source keys the triggers file names. */
		async prune(wanted) {
			const old = [];
			for (const [source, rows] of await this.read()) {
				const newest = [...rows].sort((a, b) => (b.at ?? b.triedAt) - (a.at ?? a.triedAt));
				newest.forEach((row, i) => {
					if (i >= KNOWLEDGE_HOSTS_A_SOURCE || (!wanted.has(source) && now() - row.triedAt > KNOWLEDGE_UNWANTED_MS)) old.push(lookField(source, row.host));
				});
			}
			for (let i = 0; i < old.length; i += 500) await redis.hdel(KNOWLEDGE_LOOKS_KEY, ...old.slice(i, i + 500));
			return old.length;
		},
		/** The lane's claim, `{ release, renew }`, or null while another worker has it. `renew` answers whether it is still this worker's. */
		async claim(lane) {
			const token = randomBytes(8).toString("hex");
			if ((await redis.set(knowledgeClaimKey(lane), token, "PX", KNOWLEDGE_CLAIM_MS, "NX")) !== "OK") return null;
			return {
				release: () => redis.eval(RELEASE_SCRIPT, 1, knowledgeClaimKey(lane), token),
				renew: async () => Number(await redis.eval(RENEW_SCRIPT, 1, knowledgeClaimKey(lane), token, String(KNOWLEDGE_CLAIM_MS))) === 1,
			};
		},
		/** How many of `wish` reads the lane may still make in its 24 hours. */
		reserve: async (lane, wish, most, ms) => Number(await redis.eval(RESERVE_SCRIPT, 1, knowledgeReadsKey(lane), String(wish), String(most), String(ms))),
		/** The asks that wait, each one's source judged again. */
		async asks() {
			const all = Object.entries((await redis.hgetall(KNOWLEDGE_ASKS_KEY)) ?? {}).slice(0, KNOWLEDGE_ASKS_MAX);
			return all.map(([field, text]) => ({ field, ask: askOf(text) })).filter(({ field, ask }) => ask !== null && sourceKey(ask.source) === field).map(({ field, ask }) => ({ key: field, ...ask }));
		},
		/** Ask for sources to be read now; answers the ask's id, which a row carries once its host has. */
		async ask(sources) {
			const id = randomBytes(8).toString("hex");
			const at = now();
			await redis.eval(ASK_SCRIPT, 1, KNOWLEDGE_ASKS_KEY, String(KNOWLEDGE_ASKS_MAX), String(ASK_KEEP_MS), ...sources.flatMap(({ repo, folder, path }) => [sourceKey({ repo, folder, path }), JSON.stringify({ id, at, ...(repo !== undefined ? { repo } : { folder }), path })]));
			return id;
		},
	};
}
