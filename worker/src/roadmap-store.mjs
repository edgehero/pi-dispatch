/**
 * Where a project's roadmap lives (issue #1254, `INT-ROADMAP-STATE`): pi-dispatch's own store is the roadmap's truth (the
 * owner's decision, 6 Dec); the pinned forge issue the flow writes is a mirror of it.
 *
 * Keys, per project id `<p>`:
 *   - `roadmap:<p>`          the roadmap, JSON `{ id, roadmap, at, writer }`;
 *   - `roadmap:<p>:placed`   a hash of reference to who put that item of Now there (`placedAfter`: a person, the
 *                            roadmap's job, a job or a resident), and `_v` while the hash is kept. Its own key, written
 *                            in the compare and set's script: a writer of an earlier release leaves it alone, so an item
 *                            it moves into Now has no placer (not a person's), never every item a person's;
 *   - `roadmap:<p>:id`       its id alone, what a write compares and sets in one script;
 *   - `roadmap:<p>:proposal` the last plan not applied whole (advise mode's update, or keep mode's requests), JSON
 *                            `{ basis, roadmap, changes, requests, at, jobId }`, until a person applies or replaces it;
 *   - `roadmap:<p>:pins`     a hash of reference to lane: what a person pinned, which no plan moves;
 *   - `roadmap:<p>:last`     the last update's outcome, JSON `{ at, outcome, reason, jobId }` (for the snapshot and the
 *                            too-soon rule);
 *   - `roadmap:<p>:log`      the newest `ROADMAP_LOG_MAX` updates, JSON rows with no reason text;
 *   - `roadmap:<p>:items`    the facts of the last read of the project's open items (`roadmapFactsOf`): references,
 *                            kinds, drafts, change times, links and which repositories were read. No title, no author
 *                            and no text: what the Roadmap page marks an item by (closed, blocked, a draft), and what a
 *                            person's change is judged against (issue #1254, the Roadmap tab). Since the owner's
 *                            question of 7 Dec also when the roadmap first held each item (`entered`) and what was
 *                            closed in the last 14 days (`done`), which the Timeline draws as finished bars;
 *   - `roadmap:<p>:edits:<hour>` how many edits jobs and residents made in that hour (roadmap-edit.mjs), kept two hours;
 *   - `roadmap:<p>:view`     the Roadmap tab's default view, `lanes` or `timeline` (absent: lanes), a person's or an
 *                            operator's agent's choice;
 *   - `roadmap:<p>:asks`     a person's asks of the host that keeps the roadmap (issue #1294, roadmap-asks.mjs): add an
 *                            item the last read does not hold, or make a new issue and add it; a hash of ask id to the
 *                            ask, the whole key expiring 30 minutes after its last write;
 *   - `roadmap:<p>:plans`    a person's goals as several tasks (issue #1310, goal-plan.mjs): a hash of plan id to the plan
 *                            record, its issues, their order and places, who confirmed it and its state, and the goal's words
 *                            (operators only); a task's own words only until its issue is made. A plan is kept 30 days after
 *                            it ended, at most 20 a project;
 *   - `roadmap:<p>:answers`  what was chosen for each request that no longer waits (issue #1242), by when: its digest
 *                            (`roadmapRequestId`), `apply` or `keep`, and a role, for 35 days. No name and no text. Its project's
 *                            council reads there what the person chose;
 *   - `roadmap:<p>:decisions` the decisions the project's goal waits for (issue #1573, roadmap-decisions.mjs), one JSON record: the
 *                            last update's list, the ones it left out, and what a person decided of each, with their name and when.
 *                            The flow's words and a person's, which an operator alone reads. Beside the roadmap, so its id stays;
 *   - `roadmap-lock:<p>`     one write at a time (SET NX PX), released only while it is still the writer's. Outside the
 *                            `roadmap:` prefix: a project id holds no colon, so no project's keys can be another's, and
 *                            `roadmap:lock:id` would be project `lock`'s id key.
 * And the audit file, `PI_LOGS_DIR/roadmaps/YYYY-MM.jsonl`, written BEFORE the store changes: a write whose row cannot be
 * appended does not apply, as an allocation's (`makeAllocationAudit`).
 *
 * A CENTRAL LIST (roadmap-lists.mjs, `INT-ROADMAP-STATE` "Central lists") is a roadmap that is no one project's, kept by
 * this same store under a namespace of its own (`roadmapListKeys`, `makeRoadmapListStore`), per list id `<l>`:
 *   - `roadmap-list:<l>`, `:id`, `:pins`, `:log`, `:placed` the record, its id, its pins, its log and who put each item
 *                            of its Now there, in the shape and through the compare and set a project's are;
 *   - `roadmap-list:<l>:config` its declaration, JSON `{ id, name, projects, goals?, nowLimit?, dropped? }`, written only
 *                            by the console's list actions (never projects.json, whose writer rebuilds the file);
 *   - `roadmap-list:<l>:edits:<hour>` how many edits jobs and residents made in that hour, kept two hours;
 *   - `roadmap-list-lock:<l>` one write at a time, as `roadmap-lock:<p>`;
 *   - `roadmap-lists`        the set of every declared list's id.
 * A list id holds no colon (the project id's rule, `ROADMAP_LIST_ID_RE`), and every one of these keys starts with
 * `roadmap-list:`, `roadmap-list-lock:` or is `roadmap-lists`, which no project's key does (`roadmap:`, `roadmap-lock:`,
 * `roadmap-due`, `roadmap-daily`, `roadmap-drive:`), so no list's key is a project's or another list's. A list keeps no
 * proposal, last outcome, item facts, view, asks or drive claims: no flow keeps a list and no drive starts from one.
 * Its audit rows name `list` where a project's name `project`.
 *
 * A write compares the id it read with the one stored, in one Lua script with the write itself: a roadmap that moved
 * since its writer read it is not overwritten (`stale`). Never stores issue text: a roadmap holds references, the flow's
 * one-line whys, its forecasts and, while an item waits for a person, its `waitsFor`.
 */
import { randomUUID } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { COUNCIL_KEPT_MS } from "./council-record.mjs";
import { answerOf, askedNow, decidedNow, decisionDigest, decisionsOf, decisionsText, settledBefore, settledOfDecision, undecidedNow } from "./roadmap-decisions.mjs";
import { roadmapId } from "./roadmap-plan.mjs";
import { ROADMAP_ANSWERS, settledRequests } from "./roadmap-request.mjs";

/** Who may be named as having put an item into Now: a person, an agent, the roadmap's own job, any job of the project, a resident. */
export const ROADMAP_PLACERS = Object.freeze(["person", "agent", "roadmap-job", "job", "resident"]);
/**
 * The placers whose word puts an item in Now for drive: a person, an operator's agent (an agent token, the fleet chat
 * among them), any job of the project and its residents (the owner's decisions of 8 Dec). Only the flow's own update,
 * whose move into Now is a request, and a writer no longer known do not.
 */
export const ROADMAP_SAY_SO = Object.freeze(["person", "agent", "job", "resident"]);

/**
 * Who put each item of `roadmap`'s Now there (issue #1254, edits by jobs and residents): `{ ref: placer }`. An item that
 * stays keeps who put it there, one that enters is the writer's (`kind`), and an item a person's own write names
 * (`touched`) becomes a person's. A record kept before this (no `placed`) was a person's in all of its Now: until then
 * only a person filled Now, a flow's move into it being a request a person applied.
 */
export function placedAfter(previous, roadmap, kind, touched = []) {
	const before = previous && !previous.corrupt && previous.roadmap ? previous : null;
	const was = new Set(Array.isArray(before?.roadmap?.lanes?.now) ? before.roadmap.lanes.now : []);
	const old = before?.placed && typeof before.placed === "object" && !Array.isArray(before.placed) ? before.placed : null;
	const out = {};
	for (const ref of Array.isArray(roadmap?.lanes?.now) ? roadmap.lanes.now : []) {
		if (typeof ref !== "string") continue;
		if (ROADMAP_SAY_SO.includes(kind) && Array.isArray(touched) && touched.includes(ref)) out[ref] = kind;
		else if (was.has(ref)) out[ref] = old === null ? "person" : ROADMAP_PLACERS.includes(old[ref]) ? old[ref] : "unknown";
		else out[ref] = ROADMAP_PLACERS.includes(kind) ? kind : "unknown";
	}
	return out;
}

/** Who put `ref` into a stored roadmap's Now, or null when it is not there. */
export function placerOf(record, ref) {
	const held = record && !record.corrupt && record.roadmap ? record : null;
	if (!held || !Array.isArray(held.roadmap.lanes?.now) || !held.roadmap.lanes.now.includes(ref)) return null;
	if (!held.placed || typeof held.placed !== "object") return "person";
	return ROADMAP_PLACERS.includes(held.placed[ref]) ? held.placed[ref] : "unknown";
}

/**
 * The items of a stored roadmap's Now that someone's say-so put there: a person, an operator's agent, a job of the
 * project or a resident (`ROADMAP_SAY_SO`), or a pin to Now. What drive may start; an item only the flow's own update put
 * there (or a writer no longer known) waits for a pin. The name is older than the owner's decision of 8 Dec, which
 * widened it past persons; it is kept, since the start's journal word (`not-a-persons`) is stored.
 */
export function personsNow(record, pins = {}) {
	const held = record && !record.corrupt && record.roadmap ? record : null;
	const now = Array.isArray(held?.roadmap?.lanes?.now) ? held.roadmap.lanes.now : [];
	return new Set(now.filter((ref) => typeof ref === "string" && (pins?.[ref] === "now" || ROADMAP_SAY_SO.includes(placerOf(held, ref)))));
}

/** The updates `roadmap:<p>:log` keeps. */
export const ROADMAP_LOG_MAX = 50;
/** The newest answers to its requests `roadmap:<p>:answers` is read for. */
export const ROADMAP_ANSWERS_MAX = 200;
/** How long one write may hold the lock. */
export const ROADMAP_LOCK_MS = 10_000;

export const roadmapKeys = (p) => ({ roadmap: `roadmap:${p}`, id: `roadmap:${p}:id`, proposal: `roadmap:${p}:proposal`, pins: `roadmap:${p}:pins`, last: `roadmap:${p}:last`, log: `roadmap:${p}:log`, items: `roadmap:${p}:items`, answers: `roadmap:${p}:answers`, decisions: `roadmap:${p}:decisions`, placed: `roadmap:${p}:placed`, view: `roadmap:${p}:view`, asks: `roadmap:${p}:asks`, plans: `roadmap:${p}:plans`, claims: `roadmap:${p}:drive:claims`, lock: `roadmap-lock:${p}` });
/** The set of every central list's id. */
export const ROADMAP_LISTS_KEY = "roadmap-lists";
/** A central list's keys (`l` a list id): a project's record, pins, log and placed hash under the list's own prefix, and no drive claims. */
export const roadmapListKeys = (l) => ({ roadmap: `roadmap-list:${l}`, id: `roadmap-list:${l}:id`, pins: `roadmap-list:${l}:pins`, log: `roadmap-list:${l}:log`, placed: `roadmap-list:${l}:placed`, config: `roadmap-list:${l}:config`, edits: (hour) => `roadmap-list:${l}:edits:${hour}`, claims: null, lock: `roadmap-list-lock:${l}` });

/**
 * KEYS: id, roadmap, log, placed, drive claims. ARGV: expected id ("" for none), new id, roadmap JSON, log row, log max,
 * then the placed hash's field and value pairs (`_v` first). An item the old placed hash held and the new one does not
 * left Now: drive's claim on it goes in the same script (roadmap-drive-start.mjs), so its next entry may start once. A
 * central list has no drive, so its write passes four keys and the claims step is skipped.
 */
const CAS_SCRIPT = `
local current = redis.call('GET', KEYS[1])
if (current or '') ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2])
redis.call('SET', KEYS[2], ARGV[3])
redis.call('LPUSH', KEYS[3], ARGV[4])
redis.call('LTRIM', KEYS[3], 0, tonumber(ARGV[5]) - 1)
local old = redis.call('HKEYS', KEYS[4])
redis.call('DEL', KEYS[4])
redis.call('HSET', KEYS[4], unpack(ARGV, 6))
if KEYS[5] then
  local kept = {}
  for i = 6, #ARGV, 2 do kept[ARGV[i]] = true end
  for _, ref in ipairs(old) do
    if ref ~= '_v' and not kept[ref] then redis.call('HDEL', KEYS[5], ref) end
  end
end
return 1`;

/** The placed hash as `placedAfter` reads it: `{ ref: placer }`, or null where it was never kept (`_v` absent). */
function placedOfHash(hash) {
	if (!hash || typeof hash !== "object" || hash._v === undefined) return null;
	const { _v, ...placed } = hash;
	return placed;
}

const RELEASE_IF_MINE = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`;

/** The audit file writer (`roadmaps/YYYY-MM.jsonl`): `append` throws on a failure, so an unrecorded write never applies. */
export function makeRoadmapAudit({ logsDir, fs = nodeFs }) {
	const dir = join(logsDir, "roadmaps");
	return {
		dir,
		append(row) {
			fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
			fs.appendFileSync(join(dir, `${String(row.at).slice(0, 7)}.jsonl`), `${JSON.stringify(row)}\n`, { flag: "a", mode: 0o600 });
		},
	};
}

const parse = (text) => {
	if (typeof text !== "string" || text === "") return null;
	try {
		return JSON.parse(text);
	} catch {
		return { corrupt: true };
	}
};

/**
 * The store over one Valkey client (`get`, `set`, `eval`, `hgetall`, `hset`, `hdel`, `lrange`, `del`). `audit` is
 * `makeRoadmapAudit`'s; `host` names this worker in a lock's value. Every read answers null for nothing stored and
 * `{ corrupt: true }` for a value that does not decode; a write throws only on infrastructure. `keys` and `field` are its
 * namespace: a project's (`roadmapKeys`, rows naming `project`), or a central list's (`makeRoadmapListStore`), whose
 * store has the record, the pins, the log and the write alone.
 */
export function makeRoadmapStore({ redis, audit, host = "worker", token = randomUUID, lockMs = ROADMAP_LOCK_MS, log = () => {}, keys = roadmapKeys, field = "project" }) {
	async function takeLock(p) {
		const mine = `${host}#${token()}`;
		const got = await redis.set(keys(p).lock, mine, "PX", lockMs, "NX");
		return got === null || got === undefined ? null : mine;
	}
	async function releaseLock(p, mine) {
		try {
			await redis.eval(RELEASE_IF_MINE, 1, keys(p).lock, mine);
		} catch (error) {
			log("roadmap_lock_release_failed", { code: typeof error?.code === "string" ? error.code : "error" });
		}
	}
	/** Keep what `by` chose for the requests `ids`, as long as a council's record: a digest, a word and a role each. */
	async function noteAnswers(p, ids, { choice, by }, at) {
		if (ids.length === 0 || !ROADMAP_ANSWERS.includes(choice)) return;
		await redis.zadd(keys(p).answers, ...ids.flatMap((id) => [at, JSON.stringify({ id, choice, by: by === "person" ? "person" : "agent", at })]));
		await redis.zremrangebyscore(keys(p).answers, "-inf", at - COUNCIL_KEPT_MS);
		await redis.pexpire(keys(p).answers, COUNCIL_KEPT_MS);
	}
	/** The row over the one that said what was about to happen to a decision: it did not, as an update's `apply-failed`. */
	function decisionFailed(p, { id, by, now }, reason) {
		try {
			audit.append({ at: new Date(now).toISOString(), [field]: p, outcome: "apply-failed", reason, decision: id, writer: { kind: "person", by } });
		} catch (error) {
			log("roadmap_audit_unwritten", { code: typeof error?.code === "string" ? error.code : "error" });
		}
	}
	/** A decision whose answer the project's settled list did not take. */
	function unkept(p, whose, error) {
		decisionFailed(p, whose, "unkept");
		return { outcome: "unkept", error };
	}
	/** A decision whose record was not written: the settled answers go back, and the row says so. */
	async function unwritten(p, whose, back) {
		decisionFailed(p, whose, "unwritten");
		await back();
	}
	/** One change of the decisions' record under the roadmap's lock: `change(held)` answers `{ next, undo? }` to write, or an outcome that writes nothing. */
	async function changeDecisions(p, change) {
		const mine = await takeLock(p);
		if (mine === null) return { outcome: "busy" };
		try {
			const held = decisionsOf(await redis.get(keys(p).decisions));
			// A later release's record is never written over, nor one that holds decisions this one cannot read.
			if (held.newer || held.corrupt) return { outcome: held.newer ? "newer" : "unreadable" };
			const { next, undo, ...said } = await change(held);
			if (next === undefined) return said;
			try {
				await redis.set(keys(p).decisions, decisionsText(next));
			} catch (error) {
				await undo?.();
				throw error;
			}
			return { outcome: "applied", ...said };
		} finally {
			await releaseLock(p, mine);
		}
	}
	async function readCurrent(p) {
		const [raw, hash] = await Promise.all([redis.get(keys(p).roadmap), redis.hgetall(keys(p).placed)]);
		const record = parse(raw);
		return record && !record.corrupt ? { ...record, placed: placedOfHash(hash) } : record;
	}
	return {
		/** `{ id, roadmap, at, writer, placed }` (`placed` from its own hash, null where never kept), null, or `{ corrupt: true }`. */
		current: readCurrent,
		async proposal(p) {
			return parse(await redis.get(keys(p).proposal));
		},
		async last(p) {
			return parse(await redis.get(keys(p).last));
		},
		/** `{ ref: lane }`. */
		async pins(p) {
			return (await redis.hgetall(keys(p).pins)) ?? {};
		},
		async log(p, count = ROADMAP_LOG_MAX) {
			return ((await redis.lrange(keys(p).log, 0, count - 1)) ?? []).map(parse).filter((row) => row && !row.corrupt);
		},
		/**
		 * Write `roadmap` for project `p` over the one whose id was `expectedId` (null for none): `{ outcome: "applied", id }`,
		 * `{ outcome: "stale" }` (the stored id moved), or `{ outcome: "busy" }` (another write holds the lock). `row` is the
		 * update's log row (its outcome, its changes counted, its writer), appended to the audit file first. Who put each
		 * item of Now there is worked out here, under the lock, from the record it replaces (`placedAfter`); `touched` the
		 * items a person's own write names.
		 */
		async write(p, { roadmap, expectedId, writer, row, now, touched = [] }) {
			const mine = await takeLock(p);
			if (mine === null) return { outcome: "busy" };
			try {
				const id = roadmapId(roadmap);
				const at = new Date(now).toISOString();
				const previous = await readCurrent(p);
				const placed = placedAfter(previous && previous.id === (expectedId ?? null) ? previous : null, roadmap, writer?.kind, touched);
				const full = { at, [field]: p, id, from: expectedId ?? null, writer, ...row };
				audit.append(full);
				const pairs = ["_v", "1", ...Object.entries(placed).flat()];
				const k = keys(p);
				const casKeys = [k.id, k.roadmap, k.log, k.placed, ...(typeof k.claims === "string" ? [k.claims] : [])];
				const won = Number(await redis.eval(CAS_SCRIPT, casKeys.length, ...casKeys, expectedId ?? "", id, JSON.stringify({ id, roadmap, at, writer }), JSON.stringify(full), String(ROADMAP_LOG_MAX), ...pairs)) === 1;
				if (won) return { outcome: "applied", id };
				// The row above said what was about to apply; this one says it did not, as an allocation's `apply-failed`.
				try {
					audit.append({ at, [field]: p, id, from: expectedId ?? null, writer, outcome: "apply-failed", reason: "stale" });
				} catch (error) {
					log("roadmap_audit_unwritten", { code: typeof error?.code === "string" ? error.code : "error" });
				}
				return { outcome: "stale" };
			} finally {
				await releaseLock(p, mine);
			}
		},
		/** Set the proposal under the lock, as a person's edit is made: `{ outcome: "applied" | "busy" }`. */
		async setProposal(p, proposal) {
			return this.editProposal(p, () => proposal);
		},
		/**
		 * Change the stored proposal under the lock: `change(proposal)` answers the proposal to keep, null to clear it, or
		 * the very proposal it was handed to leave it as it is (`{ outcome: "unchanged" }`: nothing written, nothing
		 * audited). `{ outcome: "applied", proposal }`, or `{ outcome: "busy" }` while another write holds the lock. `row`,
		 * when given, is appended to the audit file first, as a write's is. `answered` (issue #1242), `{ choice, by }`, says what
		 * somebody chose for each request this change settles, which is kept beside the roadmap for its council (`answers`).
		 */
		async editProposal(p, change, { row = null, now = Date.now(), answered = null } = {}) {
			const mine = await takeLock(p);
			if (mine === null) return { outcome: "busy" };
			try {
				const held = parse(await redis.get(keys(p).proposal));
				const next = change(held);
				if (next === held) return { outcome: "unchanged", proposal: held };
				if (row) audit.append({ at: new Date(now).toISOString(), [field]: p, ...row });
				if (next === null || next === undefined) await redis.del(keys(p).proposal);
				else await redis.set(keys(p).proposal, JSON.stringify(next));
				if (answered !== null) await noteAnswers(p, settledRequests(p, held, next), answered, now);
				return { outcome: "applied", proposal: next ?? null };
			} finally {
				await releaseLock(p, mine);
			}
		},
		/**
		 * What a person or an agent chose for each request that no longer waits, newest first: `[{ id, choice, by, at }]`, `id` the
		 * request's (`roadmapRequestId`), `choice` `apply` or `keep`, `by` a role and never a name.
		 */
		async answers(p) {
			return ((await redis.zrevrange(keys(p).answers, 0, ROADMAP_ANSWERS_MAX - 1)) ?? []).map(parse).filter((row) => row && !row.corrupt && typeof row.id === "string");
		},
		/** The decisions the project's goal waits for (`decisionsOf`): the record, `{ newer: true }` or `{ corrupt: true }`. */
		async decisions(p) {
			return decisionsOf(await redis.get(keys(p).decisions));
		},
		/**
		 * Keep the decisions an update asks (issue #1573), the whole list: `{ outcome: "applied" | "busy" | "newer" | "unreadable" }`. What a
		 * person decided stays as it is, whatever the update says.
		 */
		async askDecisions(p, list, { jobId = null, now = Date.now() } = {}) {
			return changeDecisions(p, async (held) => ({ next: askedNow(held, list, { at: now, jobId }) }));
		},
		/**
		 * A person's decision (issue #1573): `id` as they saw it (`decisionDigest`), the answer, whether it is one of the choices, who, and what it takes off the project's settled list (`took`). `settle({ add, drop })` puts
		 * it in the project's settled answers first, in place of what stood before it, and is called the other way round where the record could not be written. `{ outcome: "applied", entry }`,
		 * `moved` where the update asks it otherwise by now or no more, `decided` where somebody was first, `unkept` with the settled answers' own error.
		 */
		async decide(p, { id, digest, answer, way, by, took = [], now = Date.now(), settle }) {
			return changeDecisions(p, async (held) => {
				const d = held.list.find((e) => e.id === id);
				if (d === undefined || decisionDigest(d) !== digest) return { outcome: "moved" };
				if (answerOf(held, d) !== null) return { outcome: "decided" };
				const next = decidedNow(held, d, { answer, way, at: now, by, took });
				const [entry] = next.decided;
				audit.append({ at: new Date(now).toISOString(), [field]: p, outcome: "decided", decision: id, writer: { kind: "person", by } });
				const change = { add: settledOfDecision(entry), drop: settledBefore(entry) };
				const kept = await settle(change);
				if (kept?.error !== undefined) return unkept(p, { id, by, now }, kept.error);
				return { next, entry, undo: () => unwritten(p, { id, by, now }, () => settle({ add: change.drop, drop: change.add })) };
			});
		},
		/**
		 * A person takes a decision back, the one given at `at`: `settle` as in `decide`, with the one before it
		 * to put back in its place. `{ outcome: "applied", entry, before }`, or `gone`.
		 */
		async undecide(p, { id, at, by, now = Date.now(), settle }) {
			return changeDecisions(p, async (held) => {
				const entry = held.decided.find((e) => e.id === id && e.at === at);
				if (entry === undefined) return { outcome: "gone" };
				audit.append({ at: new Date(now).toISOString(), [field]: p, outcome: "undecided", decision: id, writer: { kind: "person", by } });
				const change = { add: settledBefore(entry), drop: settledOfDecision(entry) };
				const kept = await settle(change);
				if (kept?.error !== undefined) return unkept(p, { id, by, now }, kept.error);
				return { next: undecidedNow(held, entry), entry, before: entry.before ?? null, undo: () => unwritten(p, { id, by, now }, () => settle({ add: change.drop, drop: change.add })) };
			});
		},
		/** Append one row to the roadmap's audit file (a switch an edit changes); throws when it cannot be written. */
		record(row) {
			audit.append(row);
		},
		/** The Roadmap tab's default view: `lanes` or `timeline`. */
		async view(p) {
			return (await redis.get(keys(p).view)) === "timeline" ? "timeline" : "lanes";
		},
		/** Set the default view, its audit row first. */
		async setView(p, view, { by, role = "person", now = Date.now() } = {}) {
			if (view !== "lanes" && view !== "timeline") throw Object.assign(new Error("no such view"), { code: "invalid" });
			audit.append({ at: new Date(now).toISOString(), [field]: p, outcome: "view", view, writer: { kind: role, by } });
			await redis.set(keys(p).view, view);
		},
		/** The facts of the last read (`roadmapFactsOf`), null, or `{ corrupt: true }`. */
		async items(p) {
			return parse(await redis.get(keys(p).items));
		},
		async setItems(p, facts) {
			await redis.set(keys(p).items, JSON.stringify(facts));
		},
		/** Clear the proposal under the lock: `{ outcome: "applied" | "unchanged" | "busy" }`. */
		async clearProposal(p) {
			return this.editProposal(p, () => null);
		},
		async setLast(p, last) {
			await redis.set(keys(p).last, JSON.stringify(last));
		},
		/**
		 * Pin `ref` to `lane`, or take its pin off. `by`, when given, is the person, and the change is appended to the audit
		 * file first: a pin that cannot be recorded is not set.
		 */
		async pin(p, ref, lane, { by = null, role = "person", now = Date.now() } = {}) {
			if (by !== null) audit.append({ at: new Date(now).toISOString(), [field]: p, outcome: "pinned", ref, lane, writer: { kind: role, by } });
			await redis.hset(keys(p).pins, ref, lane);
		},
		async unpin(p, ref, { by = null, role = "person", now = Date.now() } = {}) {
			if (by !== null) audit.append({ at: new Date(now).toISOString(), [field]: p, outcome: "unpinned", ref, writer: { kind: role, by } });
			await redis.hdel(keys(p).pins, ref);
		},
	};
}

/**
 * A central list's store: `makeRoadmapStore` over `roadmapListKeys`, its audit rows naming `list`. Its `current`, `pins`,
 * `log`, `write`, `pin`, `unpin` and `record` are a project's; a list keeps nothing else here (its declaration is
 * roadmap-lists.mjs's).
 */
export function makeRoadmapListStore(options) {
	return makeRoadmapStore({ ...options, keys: roadmapListKeys, field: "list" });
}
