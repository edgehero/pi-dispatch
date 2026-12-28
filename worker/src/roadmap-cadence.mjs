/**
 * When a roadmap updates on its own (issue #1254, the cadence; the owner's decision, 6 Dec: daily, and 15 minutes
 * after an event). Beside its trigger's own cron schedule, a project's roadmap is due:
 *
 *   - 15 minutes after the first event on the project since its last due: a run of the project that failed or ended
 *     parked (`noteEvent` from the run record, on whichever host ran it), or an item on its lanes closed on the forge
 *     (`poll`). A later event never pushes a pending due back (ZADD NX), so a busy project still updates within 15
 *     minutes of its first;
 *   - once a day at the project's `hour` (UTC), when no update was kept since that hour today.
 *
 * `roadmap-due` is one sorted set of project ids by due time (outside the `roadmap:` prefix, so no project's keys meet
 * it); `roadmap-daily` a hash of project id to the last daily due added, so a daily due that ran and was refused (and
 * so kept nothing) is not added again every minute.
 *
 * FIRING. A minute's tick, never two at once on a host, fires each due project whose roadmap trigger THIS host serves
 * (a host that does not serve it leaves its due alone: on a fleet only the serving host reads the trigger's data),
 * through the trigger's own job, job id `roadmap-due:<trigger id>:<due ms>` (a cron run's, `cronRunOf`), so two ticks
 * can never queue one due twice. Before it fires, a due is dropped when an update was kept within 15 minutes before it
 * or since (that update already saw what the event changed), and left pending while any run of the trigger is queued
 * or running (the run that is coming answers it; once it is kept the due is dropped). A due its serving host finds off
 * is dropped; a due no host fired within a day is dropped by any host, as no trigger serves it.
 *
 * SWITCHED OFF (issue #1359). While the roadmap's schedule is off in this host's triggers file (`resting`), nothing that
 * happens makes it due, and switching it on starts nothing that was missed: an event adds no due, the host that would
 * serve it drops any due there is and keeps in `roadmap-rested` when it last saw the schedule off. Once it is on, an hour
 * of the day that passed while it was off counts as done, and the first read of the open items only refreshes the facts,
 * since what closed meanwhile is no event now.
 *
 * ASKS (issue #1294). Each tick first takes the asks of the projects this host serves (`takeAsks`, roadmap-asks.mjs): a
 * person's add of an item the last read does not hold, or a make of a new issue, which only the serving host can read
 * and write on the forge. A host that does not serve a project leaves its asks alone; one no host takes expires.
 *
 * PLANS (issue #1310). Then the plans of the same projects (`takePlans`, goal-plan-taker.mjs): a goal a person confirmed,
 * whose issues only the serving host can open, and every open plan's next issue moved into Now as one of it closes.
 *
 * Every read and write here is Valkey's or the forge's own; a fault is logged with its code and never thrown: a due
 * that could not be fired stays due, for the next tick.
 */
import { ROADMAP_DUE_JOB_PREFIX, customJobIdAllowed } from "./bullmq-internals.mjs";
import { leftOut } from "./goal-path.mjs";
import { keepRoadmapFacts, readIsIncomplete } from "./roadmap-collect.mjs";
import { positionsOf } from "./roadmap-plan.mjs";

export const ROADMAP_DUE_KEY = "roadmap-due";
export const ROADMAP_DAILY_KEY = "roadmap-daily";
/** A hash of project id to when its schedule was last seen switched off (epoch ms, issue #1359), kept so a restart forgets none. */
export const ROADMAP_RESTED_KEY = "roadmap-rested";
/** How long after the first event a project's roadmap updates; an update kept this long before a due answers it. */
export const ROADMAP_EVENT_DELAY_MS = 15 * 60_000;
/** How often the due projects are looked at. */
export const ROADMAP_TICK_MS = 60_000;
/** How often one project's open items are read again, to see what closed. */
export const ROADMAP_POLL_MS = 30 * 60_000;
/** The most projects one tick reads from the forge. */
export const ROADMAP_POLL_PROJECTS_MAX = 10;
/** A due no host fired in this long has no trigger serving it, and goes. */
export const ROADMAP_DUE_STALE_MS = 24 * 3_600_000;
export const ROADMAP_DUE_EVENTS = Object.freeze(["run-failed", "run-parked", "item-closed"]);

/** KEYS: due. ARGV: project, score. Removes the project's due only while it is still the one read. */
const REMOVE_IF_SCORE = "local s = redis.call('ZSCORE', KEYS[1], ARGV[1]) if s and tonumber(s) == tonumber(ARGV[2]) then return redis.call('ZREM', KEYS[1], ARGV[1]) end return 0";

const codeOf = (error) => (typeof error?.code === "string" ? error.code : "error");

/** A due's job id: a cron run of its trigger at its due time, BullMQ's custom id rule held. */
export function roadmapDueJobId(schedulerId, dueMs) {
	const id = `${ROADMAP_DUE_JOB_PREFIX}:${schedulerId}:${dueMs}`;
	if (typeof schedulerId !== "string" || schedulerId === "" || !Number.isSafeInteger(dueMs) || dueMs < 0 || !customJobIdAllowed(id)) throw new TypeError("a roadmap due names its cron trigger's id and a time");
	return id;
}

/** The roadmap schedules among `schedules` that carry their data (a served one): `[{ project, schedule }]`. */
export function roadmapSchedulesOf(schedules) {
	return (Array.isArray(schedules) ? schedules : []).filter((s) => typeof s?.data?.roadmap?.project === "string").map((schedule) => ({ project: schedule.data.roadmap.project, schedule }));
}

/** Today's `hour` (UTC) as epoch ms, for the day `at` falls in. */
export function dailyDueOf(at, hour) {
	const d = new Date(at);
	return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour);
}

/** The project's last kept update as epoch ms, or NaN. */
const keptAtOf = (last) => (last && !last.corrupt ? Date.parse(last.keptAt ?? "") : NaN);

/**
 * The cadence. `redis` a client (`zadd`, `zrangebyscore`, `eval`, `hget`, `hset`), `projects()` the live parsed
 * projects.json, `served()` the cron schedules this host serves, `store` the roadmap store, `readItems(members)` the
 * forge read, `enqueue(schedule, jobId)` the trigger's job, `pending(schedule)` whether a run of that trigger is queued
 * or running (true when it could not be told: a due waits rather than risk a second paid run), `takeAsks(project)` the
 * asks' taker (roadmap-asks.mjs), or null, and `takePlans(project)` the plans' (goal-plan-taker.mjs). `resting()` the projects whose roadmap schedule is switched off here (issue
 * #1359, `offRoadmapsOf`): `all` by this host's file, `here` those this host would serve.
 */
export function makeRoadmapCadence({ redis, projects = () => [], served = () => [], resting = () => ({ here: [], all: [] }), store, readItems, enqueue, pending = async () => false, takeAsks = null, takePlans = null, now = () => Date.now(), log = () => {} }) {
	const polled = new Map();
	let running = false;
	const entryOf = (project) => {
		const e = (projects() ?? []).find((p) => p.id === project);
		return e?.roadmap && e.roadmap.mode !== "off" ? e : null;
	};
	async function addDue(project, at, event) {
		const added = Number(await redis.zadd(ROADMAP_DUE_KEY, "NX", at, project)) === 1;
		if (added) log("roadmap_due", { project, event, dueAt: new Date(at).toISOString() });
		return added;
	}
	/** When the project's schedule was last seen switched off, or 0 for never. */
	const restedAt = async (project) => Number(await redis.hget(ROADMAP_RESTED_KEY, project)) || 0;
	const drop = (project, score, why) => redis.eval(REMOVE_IF_SCORE, 1, ROADMAP_DUE_KEY, project, String(score)).then(() => log("roadmap_due_dropped", { project, why }));
	const cadence = {
		/**
		 * An event on `project` (one of `ROADMAP_DUE_EVENTS`): its roadmap is due 15 minutes from now unless a due is
		 * already pending. For a project whose roadmap is on here; the host that serves its trigger fires it. Never throws.
		 */
		async noteEvent(project, event) {
			if (typeof project !== "string" || !ROADMAP_DUE_EVENTS.includes(event) || !entryOf(project) || resting().all.includes(project)) return false;
			try {
				return await addDue(project, now() + ROADMAP_EVENT_DELAY_MS, event);
			} catch (error) {
				log("roadmap_due_unwritten", { project, code: codeOf(error) });
				return false;
			}
		},
		/** One pass: the asks, the plans, what rests, the daily dues, then every due this host serves, then the forge's closed items (bounded). */
		async tick() {
			if (running) return;
			running = true;
			try {
				await this.asks();
				await this.plans();
				await this.rest();
				await this.daily();
				await this.fire();
				await this.pollSome();
			} finally {
				running = false;
			}
		},
		/** The asks of each project whose roadmap this host serves and is on, a person waiting on each (issue #1294). */
		async asks() {
			if (typeof takeAsks !== "function") return;
			const seen = new Set();
			for (const { project } of roadmapSchedulesOf(served())) {
				if (seen.has(project) || !entryOf(project)) continue;
				seen.add(project);
				try {
					await takeAsks(project);
				} catch (error) {
					log("roadmap_asks_failed", { project, code: codeOf(error) });
				}
			}
		},
		/**
		 * The plans of each project whose roadmap this host serves and is on (issue #1310, goal-plan-taker.mjs): a goal a person
		 * confirmed, its issues to open and place, and each open plan kept moving.
		 */
		async plans() {
			if (typeof takePlans !== "function") return;
			const seen = new Set();
			for (const { project } of roadmapSchedulesOf(served())) {
				if (seen.has(project) || !entryOf(project)) continue;
				seen.add(project);
				try {
					await takePlans(project);
				} catch (error) {
					log("roadmap_plans_failed", { project, code: codeOf(error) });
				}
			}
		},
		/** A roadmap whose schedule is off here: any due goes, and when it was last seen off is kept (issue #1359). */
		async rest() {
			for (const project of resting().here) {
				try {
					await redis.hset(ROADMAP_RESTED_KEY, project, String(now()));
					polled.delete(project);
					if (Number(await redis.zrem(ROADMAP_DUE_KEY, project)) > 0) log("roadmap_due_dropped", { project, why: "switched-off" });
				} catch (error) {
					log("roadmap_rest_unwritten", { project, code: codeOf(error) });
				}
			}
		},
		async daily() {
			const at = now();
			for (const { project } of roadmapSchedulesOf(served())) {
				const hour = entryOf(project)?.roadmap?.hour;
				if (!Number.isSafeInteger(hour)) continue;
				const daily = dailyDueOf(at, hour);
				if (at < daily) continue;
				try {
					if (Number(await redis.hget(ROADMAP_DAILY_KEY, project)) >= daily) continue;
					// An hour that passed while the schedule was off is over, not late (issue #1359): the tick after the last one that saw
					// it off too, since the switch came somewhere between the two.
					if (daily > await restedAt(project) + ROADMAP_TICK_MS && !(keptAtOf(await store.last(project)) >= daily)) await addDue(project, daily, "daily");
					await redis.hset(ROADMAP_DAILY_KEY, project, String(daily));
				} catch (error) {
					log("roadmap_daily_unread", { project, code: codeOf(error) });
				}
			}
		},
		async fire() {
			const at = now();
			let due;
			try {
				due = await redis.zrangebyscore(ROADMAP_DUE_KEY, "-inf", at, "WITHSCORES");
			} catch (error) {
				log("roadmap_due_unread", { code: codeOf(error) });
				return;
			}
			const mine = roadmapSchedulesOf(served());
			for (let i = 0; i + 1 < (due?.length ?? 0); i += 2) {
				const project = due[i];
				const score = Number(due[i + 1]);
				try {
					const own = mine.find((s) => s.project === project);
					if (!own) {
						// Another host's trigger, or none: only a due no host fired within a day goes from here.
						if (at - score > ROADMAP_DUE_STALE_MS) await drop(project, score, "stale");
						continue;
					}
					if (!entryOf(project)) {
						await drop(project, score, "off");
						continue;
					}
					if (keptAtOf(await store.last(project)) >= score - ROADMAP_EVENT_DELAY_MS) {
						await drop(project, score, "kept-since");
						continue;
					}
					if (await pending(own.schedule)) continue;
					const jobId = roadmapDueJobId(own.schedule.schedulerId, score);
					await enqueue(own.schedule, jobId);
					await redis.eval(REMOVE_IF_SCORE, 1, ROADMAP_DUE_KEY, project, String(score));
					log("roadmap_due_fired", { project, jobId });
				} catch (error) {
					log("roadmap_due_unfired", { project, code: codeOf(error) });
				}
			}
		},
		async pollSome() {
			const at = now();
			let reads = 0;
			for (const { project } of roadmapSchedulesOf(served())) {
				if (reads >= ROADMAP_POLL_PROJECTS_MAX) break;
				if (!entryOf(project) || at - (polled.get(project) ?? 0) < ROADMAP_POLL_MS) continue;
				polled.set(project, at);
				reads += 1;
				try {
					await this.poll(project, at);
				} catch (error) {
					log("roadmap_poll_failed", { project, code: codeOf(error) });
				}
			}
		},
		/**
		 * Read `project`'s open items again: an item on its lanes that was open and a whole read no longer holds was
		 * closed (or merged), an event. "Was open" is the last facts' when they came from a whole read, else every item on
		 * the lanes (an update then drops what closed). Only a whole read is kept as the facts, the mirror left out, or one that
		 * holds every open item where the kept one does not.
		 */
		async poll(project, at = now()) {
			const entry = entryOf(project);
			if (!entry) return false;
			const [stored, facts, last] = await Promise.all([store.current(project), store.items(project), store.last(project)]);
			const raw = await readItems(entry.members);
			const mirrorRef = last && !last.corrupt && typeof last.mirror?.ref === "string" ? last.mirror.ref : null;
			const read = { ...raw, items: (Array.isArray(raw?.items) ? raw.items : []).filter((i) => i.ref !== mirrorRef), ...(Array.isArray(raw?.done) && { done: raw.done.filter((i) => i.ref !== mirrorRef) }) };
			if (readIsIncomplete(read)) {
				// Issue #1688: links alone went unread, and what is kept lacks open items: this read is the better one. It is no event, as before.
				if (!leftOut(read) && facts && !facts.corrupt && leftOut(facts)) await keepRoadmapFacts(store, project, read, at, log, { previous: facts, roadmap: stored && !stored.corrupt ? stored.roadmap ?? null : null });
				return false;
			}
			let closed = [];
			if (stored && !stored.corrupt) {
				const open = new Set(read.items.map((i) => i.ref));
				const onLanes = [...positionsOf(stored.roadmap).entries()].filter(([, p]) => p.lane !== "notPlanned").map(([ref]) => ref);
				const whole = facts && !facts.corrupt && Array.isArray(facts.items) && !readIsIncomplete(facts);
				const wasOpen = whole ? new Set(facts.items.map((i) => i.ref)) : new Set(onLanes);
				closed = onLanes.filter((ref) => wasOpen.has(ref) && !open.has(ref));
			}
			await keepRoadmapFacts(store, project, read, at, log, { previous: facts, roadmap: stored && !stored.corrupt ? stored.roadmap ?? null : null });
			if (closed.length === 0) return false;
			// Facts from before the schedule was last off (issue #1359): what closed since may have closed while it was, so this read
			// is where the next one starts and no event.
			const rested = await restedAt(project);
			if (rested > 0 && !(Date.parse(facts?.at ?? "") > rested)) return false;
			await this.noteEvent(project, "item-closed");
			return true;
		},
	};
	return cadence;
}
