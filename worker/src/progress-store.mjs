/**
 * What is kept of a project's parts between two looks (issue #1668, `INT-PROJECT-PROGRESS`), in Valkey:
 *
 *   progress:part:<project>:<part>   one part: when it was named, its facts (part-state.mjs) and how many tasks of it are open;
 *   progress:asked:<project>         every question, approval and To do a person was asked, by when, without the ones a council settled;
 *   progress:repair:<project>        the tasks that put right what a test of main found broken, by when they were opened;
 *   progress:paths:<item>            which files a task's pull request changes, read once for each time it moved;
 *   progress:pictures:<project>      which picture each week has, on which machine: its bytes are on that machine's disk (progress-picture.mjs);
 *   progress:photo:<project>         a photo a person added, until a worker took it to disk, an hour at most;
 *   progress:look                    which worker looks now.
 *
 * A part is one key, changed by compare and set, so two workers and a console never write over each other, and every key goes
 * `PROGRESS_TTL_MS` after its last write or the last look at a project that still names the part: a part that was taken out keeps its past
 * in the weeks that are closed. The names of parts are in projects.json and in the closed weeks alone, never here; a part's id is made of its first
 * name, so it is in no log line either.
 */
import { PART_ID_RE } from "./project-parts.mjs";
import { partFactOf, withPartFact } from "./part-state.mjs";
import { isProjectId } from "./project-id.mjs";
import { ARTIFACT_NAME_RE, ARTIFACT_IMAGE_TYPES } from "./artifacts-record.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

export const PROGRESS_VERSION = 1;
export const PROGRESS_TTL_MS = 400 * 86_400_000;
/** How long what a person was asked is remembered: the weeks that can still be counted, and a week that waits to be closed. */
export const ASKED_KEPT_MS = 70 * 86_400_000;
export const PATHS_KEPT_MS = 70 * 86_400_000;
export const PATHS_MAX = 300;
export const PHOTO_WAITS_MS = 60 * 60_000;
export const PICTURES_KEPT = 53;
export const PROGRESS_LOOK_MS = 5 * 60_000;
const TRIES = 8;

export const progressKeys = Object.freeze({
	part: (project, part) => `progress:part:${project}:${part}`,
	asked: (project) => `progress:asked:${project}`,
	repair: (project) => `progress:repair:${project}`,
	paths: (item) => `progress:paths:${item}`,
	pictures: (project) => `progress:pictures:${project}`,
	photo: (project) => `progress:photo:${project}`,
	look: "progress:look",
});

const SWAP = `-- progress-swap
local held = redis.call('GET', KEYS[1])
if (held or '') ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
return 1`;
// A picture stands where none does, and in place of an older one of its week. KEYS: the hash. ARGV: Monday, the picture, its time, how many are kept, the TTL.
const PICTURE = `-- progress-picture
local held = redis.call('HGET', KEYS[1], ARGV[1])
if held then
 local ok, was = pcall(cjson.decode, held)
 if ok and type(was) == 'table' and type(was.at) == 'number' and was.at > tonumber(ARGV[3]) then return 0 end
end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
local weeks = redis.call('HKEYS', KEYS[1])
table.sort(weeks)
for i = 1, #weeks - tonumber(ARGV[4]) do redis.call('HDEL', KEYS[1], weeks[i]) end
redis.call('PEXPIRE', KEYS[1], ARGV[5])
return 1`;
const RELEASE = `-- progress-release
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`;
export const PROGRESS_SCRIPTS = Object.freeze({ SWAP, PICTURE, RELEASE });

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const count = (v) => Number.isSafeInteger(v) && v >= 0;
const parsed = (raw) => { try { return typeof raw === "string" ? JSON.parse(raw) : null; } catch { return null; } };

/** One part's key read back: `{ named, facts, open }`, null for none, or `{ unread: true }` for one that is there and does not read, or that a newer release wrote. */
export function partStateOf(raw) {
	if (raw === null || raw === undefined) return null;
	const v = parsed(raw);
	if (!plain(v) || v.v !== PROGRESS_VERSION || !count(v.named) || !Array.isArray(v.facts)) return { unread: true };
	return { named: v.named, facts: v.facts.map(partFactOf).filter((f) => f !== null).sort((a, b) => a.at - b.at), open: count(v.open) ? v.open : 0 };
}

const TYPE_ENDS = Object.freeze({ "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" });
/** A week's picture as it is kept: `{ host, name, type, size, sha256, at, by? | what?, run? }`, or null. `by` who added a photo, `what` the automation whose run kept it. */
export function weekPictureOf(raw) {
	const v = typeof raw === "string" ? parsed(raw) : raw;
	if (!plain(v) || typeof v.host !== "string" || !WORKER_NAME_RE.test(v.host) || typeof v.name !== "string" || !ARTIFACT_NAME_RE.test(v.name) || !ARTIFACT_IMAGE_TYPES.includes(v.type)) return null;
	if (!count(v.size) || typeof v.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(v.sha256) || !count(v.at)) return null;
	const line = (x, max) => typeof x === "string" && x !== "" && x.length <= max && !/[\p{Cc}]/u.test(x);
	return { host: v.host, name: v.name, type: v.type, size: v.size, sha256: v.sha256, at: v.at, ...(line(v.by, 64) && { by: v.by }), ...(line(v.what, 200) && { what: v.what }), ...(typeof v.run === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(v.run) && { run: v.run }) };
}
export const pictureEnding = (type) => TYPE_ENDS[type];

/** What a project's parts keep, over one Valkey client. Throws where Valkey does not answer. */
export function makeProgressStore({ redis, now = Date.now }) {
	const change = async (key, next) => {
		for (let tries = 0; tries < TRIES; tries++) {
			const raw = await redis.get(key);
			const before = partStateOf(raw);
			// What a newer release wrote is never written over.
			if (before?.unread) return before;
			const after = next(before);
			if (after === null || after === before) return before;
			if (Number(await redis.eval(SWAP, 1, key, raw ?? "", JSON.stringify({ v: PROGRESS_VERSION, ...after }), String(PROGRESS_TTL_MS))) === 1) return after;
		}
		throw Object.assign(new Error("a part's state changed at every try"), { code: "contended" });
	};
	return {
		/** The parts `ids` of a project, as a Map; one nobody looked at yet is null. */
		async parts(project, ids) {
			if (!isProjectId(project) || ids.length === 0) return new Map();
			const got = await redis.mget(...ids.map((id) => progressKeys.part(project, id)));
			return new Map(ids.map((id, i) => [id, partStateOf(got[i]) ?? { named: now(), facts: [], open: 0 }]));
		},
		/** A part is there from now on, unless it was already. */
		name: (project, id) => change(progressKeys.part(project, id), (was) => was ?? { named: now(), facts: [], open: 0 }),
		/** One more fact of a part, named by it where nobody looked at it yet. `open`, where given, is how many of its tasks are open. */
		async note(project, id, fact, { open } = {}) {
			const kept = partFactOf(fact);
			if (!isProjectId(project) || !PART_ID_RE.test(id) || kept === null) throw new Error("not a fact of a project's part");
			return change(progressKeys.part(project, id), (was) => {
				const had = was ?? { named: Math.min(kept.at, now()), facts: [], open: 0 };
				const facts = withPartFact(had.facts, kept);
				const next = { ...had, facts, ...(count(open) && { open }) };
				return was !== null && facts === had.facts && next.open === had.open ? was : next;
			});
		},
		/** A look at the parts goes on: what they keep is kept. */
		async touch(project, ids) {
			for (const id of ids) await redis.pexpire(progressKeys.part(project, id), PROGRESS_TTL_MS);
		},

		/** A person was asked `id` at `at`: a question, an approval or a To do, each time it is asked once. */
		async asked(project, id, at) {
			const key = progressKeys.asked(project);
			await redis.zadd(key, "NX", at, id);
			await redis.zremrangebyscore(key, "-inf", `(${now() - ASKED_KEPT_MS}`);
			await redis.pexpire(key, ASKED_KEPT_MS);
		},
		/** A council settled it, so nobody was asked after all. */
		async unasked(project, id) { await redis.zrem(progressKeys.asked(project), id); },
		/** How often a person was asked in `[fromMs, toMs)`. */
		async askedIn(project, fromMs, toMs) { return Number(await redis.zcount(progressKeys.asked(project), fromMs, `(${toMs}`)); },

		/** `item` is the task that puts right what a test of main found. */
		async repairs(project, item, at) {
			const key = progressKeys.repair(project);
			await redis.zadd(key, "NX", at, item.toLowerCase());
			await redis.zremrangebyscore(key, "-inf", `(${now() - PROGRESS_TTL_MS}`);
			await redis.pexpire(key, PROGRESS_TTL_MS);
		},
		async repairItems(project) { return new Set(await redis.zrange(progressKeys.repair(project), 0, -1)); },

		/** The files each item's pull request changes, `{ moved, paths, whole }`, as a Map without the ones nobody read. */
		async paths(items) {
			if (items.length === 0) return new Map();
			const got = await redis.mget(...items.map((item) => progressKeys.paths(item)));
			return new Map(items.map((item, i) => [item, parsed(got[i])]).filter(([, v]) => plain(v) && Array.isArray(v.paths) && v.paths.every((p) => typeof p === "string")));
		},
		async keepPaths(item, { moved, paths, whole }) {
			await redis.set(progressKeys.paths(item), JSON.stringify({ moved, paths: paths.slice(0, PATHS_MAX), whole: whole === true && paths.length <= PATHS_MAX }), "PX", PATHS_KEPT_MS);
		},

		/** The pictures of the weeks `mondays`, in order, each or null. */
		async pictures(project, mondays) {
			return mondays.length === 0 ? [] : (await redis.hmget(progressKeys.pictures(project), ...mondays)).map(weekPictureOf);
		},
		/** The picture of a week, in place of an older one of it: whether it was taken. */
		async keepPicture(project, week, picture) {
			return Number(await redis.eval(PICTURE, 1, progressKeys.pictures(project), week, JSON.stringify(picture), String(picture.at), String(PICTURES_KEPT), String(PROGRESS_TTL_MS))) === 1;
		},
		/** A photo waits for a worker to take it to disk. One that is added while another waits takes its place. */
		async leavePhoto(project, photo) { await redis.set(progressKeys.photo(project), JSON.stringify(photo), "PX", PHOTO_WAITS_MS); },
		/** Whether one waits. */
		async photoWaits(project) { return Number(await redis.exists(progressKeys.photo(project))) === 1; },
		/** The photo that waits, read, and gone from here once `kept` was called for this very one. */
		async photo(project) {
			const key = progressKeys.photo(project);
			const raw = await redis.get(key);
			return raw === null ? null : { photo: parsed(raw), kept: () => redis.eval(RELEASE, 1, key, raw) };
		},

		async claim(token, ms = PROGRESS_LOOK_MS) { return (await redis.set(progressKeys.look, token, "PX", ms, "NX")) === "OK"; },
	};
}
