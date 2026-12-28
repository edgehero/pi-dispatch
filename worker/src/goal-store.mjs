/**
 * Where goals are kept (issue #1674, `INT-GOALS`), in Valkey:
 *
 *   goals:all          a hash of a goal's id to its record (goals.mjs). A goal is never taken away but by the Undo of its making: one that ended stays, with its story;
 *   goals:items        a hash of a task, in small letters, to the goal somebody said it is for: `{ goal, by, role, at, plan? }`, `goal` null for "for none", `plan` the goal of the plan that made it, `before` the goal it was for by itself, `shut` true once a read saw it closed as not planned;
 *   goals:now          a hash of a goal to what was kept of it at the last look (goal-story.mjs `keptNext`);
 *   goals:done         a hash of a finished task to the goal it was for: `{ goal, project, at, pull?, micros }`, so its cost counts once and stays when its labels go. `goal` null while a person says "for none";
 *   goals:sorted       a hash of a project to the task that said first that its tasks are sorted by goal: it stays so once that task is over;
 *   goals:events       the newest `GOAL_NEWS_KEPT` lines of all goals, `goals:events:<id>` the newest `GOAL_EVENTS_KEPT` of one;
 *   goals:slack:<id>   a hash of a day to the slack the goal had then, `GOAL_SLACK_DAYS` of them;
 *   goals:rev          counts every write of the ones above;
 *   goals:look         which worker looks now.
 *
 * NOT IN projects.json: a worker never writes that file, and pi may give a task a goal. The central lists are kept so for the same reason.
 *
 * ONE WRITE AT A TIME, WHOLE. A change is worked out from everything above, read at one revision, and is written only while the revision is still that one: so no two changes make a circle
 * between them, and a page never shows a goal without its line in the story. What a newer release wrote in a goal is left as it is, and no change of it is written.
 *
 * THE AUDIT ROW COMES FIRST, in the roadmaps' own file (`makeRoadmapAudit`), naming the goal: a write whose row can not be written does not happen.
 */
import { goalRecordOf, isGoalId } from "./goals.mjs";
import { GOAL_EVENTS_KEPT, GOAL_NEWS, GOAL_NEWS_KEPT, GOAL_SLACK_DAYS, goalEventOf, keptGoalOf } from "./goal-story.mjs";
import { isProjectId } from "./project-id.mjs";
import { WORK_ITEM_RE } from "./work-record.mjs";

export const GOAL_LOOK_MS = 10 * 60_000;
/** How often a read that met a write is made again. */
const READ_TRIES = 5;
/** How long a finished task is remembered with its goal. */
export const GOAL_DONE_KEPT_MS = 400 * 86_400_000;
export const goalKeys = Object.freeze({
	all: "goals:all", items: "goals:items", now: "goals:now", done: "goals:done", sorted: "goals:sorted", events: "goals:events", rev: "goals:rev", look: "goals:look",
	eventsOf: (id) => `goals:events:${id}`, slackOf: (id) => `goals:slack:${id}`,
});

/** KEYS: rev, all, items, now, done, events, sorted. ARGV: the revision it was read at, the write as JSON, whose every value is a string of its own. */
const WRITE = `-- goals-write
if (redis.call('GET', KEYS[1]) or '0') ~= ARGV[1] then return 0 end
local w = cjson.decode(ARGV[2])
for _, h in ipairs({{2, 'all'}, {3, 'items'}, {4, 'now'}, {5, 'done'}, {7, 'sorted'}}) do
 for _, e in ipairs(w[h[2]]) do
  if e[2] == '' then redis.call('HDEL', KEYS[h[1]], e[1]) else redis.call('HSET', KEYS[h[1]], e[1], e[2]) end
 end
end
for _, e in ipairs(w.events) do
 if e[3] == 1 then redis.call('LPUSH', KEYS[6], e[2]) end
 local own = 'goals:events:' .. e[1]
 redis.call('LPUSH', own, e[2])
 redis.call('LTRIM', own, 0, ${GOAL_EVENTS_KEPT - 1})
end
redis.call('LTRIM', KEYS[6], 0, ${GOAL_NEWS_KEPT - 1})
for _, e in ipairs(w.slack) do redis.call('HSET', 'goals:slack:' .. e[1], e[2], e[3]) end
for _, id in ipairs(w.gone) do redis.call('DEL', 'goals:events:' .. id, 'goals:slack:' .. id) end
redis.call('INCR', KEYS[1])
return 1`;
export const GOAL_SCRIPTS = Object.freeze({ WRITE });

const parsed = (raw) => { try { return typeof raw === "string" ? JSON.parse(raw) : null; } catch { return null; } };
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const count = (v) => Number.isSafeInteger(v) && v >= 0;
const isItem = (v) => typeof v === "string" && WORK_ITEM_RE.test(v);
const rowsOf = (hash, of) => new Map(Object.entries(hash ?? {}).map(([key, raw]) => [key, of(raw, key)]).filter(([, v]) => v !== null));

const setOf = (raw, key) => { const v = parsed(raw); return isItem(key) && plain(v) && (v.goal === null || isGoalId(v.goal)) && count(v.at) ? { goal: v.goal, at: v.at, by: typeof v.by === "string" ? v.by : null, role: typeof v.role === "string" ? v.role : null, ...(isGoalId(v.plan) && { plan: v.plan }), ...(isGoalId(v.before) && { before: v.before }), ...(v.shut === true && { shut: true }) } : null; };
const doneOf = (raw, key) => { const v = parsed(raw); return isItem(key) && plain(v) && (v.goal === null || isGoalId(v.goal)) && count(v.at) ? { goal: v.goal, project: isProjectId(v.project) ? v.project : null, at: v.at, micros: count(v.micros) ? v.micros : 0, ...(isItem(v.pull) && { pull: v.pull }) } : null; };

/** The store over one Valkey client. `audit` `makeRoadmapAudit`'s, for one that writes. Throws where Valkey does not answer. */
export function makeGoalStore({ redis, audit = null, now = Date.now }) {
	return {
		/**
		 * Everything that says how goals stand, at one revision: `{ rev, goals: [records], unread: [ids], set, kept, done, sorted }`. `unread` the goals whose record does not
		 * read here, which a newer release wrote.
		 */
		async read() {
			// The revision before and after: a write in between is read again. No transaction, since the console sends reads alone while nobody confirms anything.
			let got = null;
			for (let tries = 0; got === null; tries++) {
				const all = await redis.pipeline().get(goalKeys.rev).hgetall(goalKeys.all).hgetall(goalKeys.items).hgetall(goalKeys.now).hgetall(goalKeys.done).hgetall(goalKeys.sorted).get(goalKeys.rev).exec();
				const failed = all.find(([error]) => error);
				if (failed) throw failed[0];
				if (all[0][1] === all.at(-1)[1]) got = all;
				else if (tries === READ_TRIES) throw Object.assign(new Error("the goals were being changed"), { code: "goals-busy" });
			}
			const [rev, all, items, kept, done, sorted] = got.map(([, value]) => value);
			const goals = rowsOf(all, (raw, id) => { const g = goalRecordOf(raw); return g?.id === id ? g : null; });
			return { rev: rev ?? "0", goals: [...goals.values()], unread: Object.keys(all ?? {}).filter((id) => !goals.has(id)), set: rowsOf(items, setOf), kept: rowsOf(kept, (raw) => keptGoalOf(raw)), done: rowsOf(done, doneOf), sorted: rowsOf(sorted, (raw, project) => (isProjectId(project) && isItem(raw) ? raw : null)) };
		},
		/**
		 * One write at revision `rev`: true, or false where something was written since, and nothing is. `goals` records, `gone` ids taken away, `set` and `done` Maps of a task to its
		 * entry or null, `kept` a Map of a goal to what is kept, `sorted` a Map of a project to its task or null, `events` lines, `day` the calendar day each kept slack is of. `rows` what the audit file says of it.
		 */
		async write({ rev, goals = [], gone = [], set = new Map(), kept = new Map(), done = new Map(), sorted = new Map(), events = [], day = null, rows = [] }) {
			const good = goals.map((g) => goalRecordOf(g));
			if (good.includes(null)) throw new Error("not a goal's record");
			const lines = events.map((e) => goalEventOf(e));
			if (lines.includes(null)) throw new Error("not a line of a goal's story");
			if (rows.length > 0 && audit === null) throw new Error("a change to a goal needs the audit file");
			const at = new Date(now()).toISOString();
			for (const row of rows) audit.append({ at, ...row });
			const entries = (map) => [...map].map(([key, value]) => [key, value === null ? "" : JSON.stringify(value)]);
			const body = {
				all: [...good.map((g) => [g.id, JSON.stringify(g)]), ...gone.map((id) => [id, ""])], items: entries(set), now: [...entries(kept), ...gone.map((id) => [id, ""])], done: entries(done), sorted: [...sorted].map(([project, ref]) => [project, ref ?? ""]),
				events: lines.map((e) => [e.goal, JSON.stringify(e), GOAL_NEWS.includes(e.k) && e.under === undefined ? 1 : 0]),
				slack: day === null ? [] : [...kept].filter(([id]) => !gone.includes(id)).map(([id, k]) => [id, day, JSON.stringify(k.slack)]), gone,
			};
			// Only from here on may a change have been written that nobody hears of: the error of anything before it says that nothing was.
			const won = Number(await redis.eval(WRITE, 7, goalKeys.rev, goalKeys.all, goalKeys.items, goalKeys.now, goalKeys.done, goalKeys.events, goalKeys.sorted, String(rev), JSON.stringify(body)).catch((error) => { throw Object.assign(error, { unanswered: true }); })) === 1;
			if (!won) for (const row of rows) { try { audit.append({ at, ...row, outcome: "apply-failed", reason: "stale" }); } catch { /* the first row stands, and nothing was written */ } }
			return won;
		},
		/** The newest `n` lines, the newest first: of one goal, or of the ones the page Goals lists. */
		async events(id = null, n = GOAL_EVENTS_KEPT) { return (await redis.lrange(id === null ? goalKeys.events : goalKeys.eventsOf(id), 0, n - 1)).map(goalEventOf).filter((e) => e !== null); },
		/** The slack of a goal by day, `[{ day, slack }]`, the oldest first. */
		async slackDays(id) {
			return Object.entries((await redis.hgetall(goalKeys.slackOf(id))) ?? {}).map(([day, raw]) => ({ day, slack: parsed(raw) })).filter((s) => /^20\d{2}-\d{2}-\d{2}$/.test(s.day) && (Number.isSafeInteger(s.slack) || typeof s.slack === "string")).sort((a, b) => a.day.localeCompare(b.day));
		},
		/** The days past `GOAL_SLACK_DAYS` go, in one round trip however many goals there are. */
		async tidySlack(ids, today) {
			const before = new Date((today - GOAL_SLACK_DAYS) * 86_400_000).toISOString().slice(0, 10);
			const all = redis.pipeline();
			for (const id of ids) all.hkeys(goalKeys.slackOf(id));
			const old = (await all.exec()).flatMap(([, days], i) => { const past = (days ?? []).filter((day) => day < before); return past.length === 0 ? [] : [[ids[i], past]]; });
			if (old.length === 0) return;
			const gone = redis.pipeline();
			for (const [id, days] of old) gone.hdel(goalKeys.slackOf(id), ...days);
			await gone.exec();
		},
		async claim(token, ms = GOAL_LOOK_MS) { return (await redis.set(goalKeys.look, token, "PX", ms, "NX")) === "OK"; },
	};
}
