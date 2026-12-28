/**
 * The worker's look at the parts of every project (issue #1668, `REQ-PROJECT-PROGRESS`): what of each is planned, and what is being built.
 * A test of main says the rest (progress-tests.mjs), and a person.
 *
 *   planned    a task of the part is on the roadmap's lanes, waits in line, or is followed with nothing run yet;
 *   building   a run works on a task of it or did, or a pull request of it is open;
 *   none       neither, where a part was planned and its task went.
 *
 * WHO. Every worker ticks each minute, one looks every `PROGRESS_LOOK_MS` by a claim. It reads what the fleet keeps already: the tasks it follows
 * (work-record.mjs), the queues, and the roadmap's last read. The one thing it asks a forge is which files a pull request changes, once
 * for each time it moved, at most `PATHS_PER_LOOK` a look, and only for a project of which a part names files.
 *
 * WHOLE OR NOTHING. Where a queue or Valkey does not answer the look says nothing, and the parts stay as they were: short, it would
 * take a part back to Not started that somebody works on.
 *
 * A photo that a person added waits in Valkey for a worker that keeps files, whichever looks first: that is no part of the claim.
 */
import { randomUUID } from "node:crypto";
import { taskFits } from "./progress-record.mjs";
import { PROGRESS_LOOK_MS } from "./progress-store.mjs";
import { partsOf } from "./project-parts.mjs";
import { roadmapKeys, storedRoadmapOf } from "./roadmap-store.mjs";
import { WORK_ITEM_RE, workAliasKey, workFactsKey, workLabelOf, workLabelsKey, workLabelsOf, workOpenKey } from "./work-record.mjs";

export const PROGRESS_TICK_MS = 60_000;
export const PATHS_PER_LOOK = 10;
const LANES = Object.freeze(["now", "next", "later"]);
const MGET_MAX = 500;

const parsed = (raw) => { try { return typeof raw === "string" ? JSON.parse(raw) : null; } catch { return null; } };
const lower = (ref) => (typeof ref === "string" ? ref.toLowerCase() : null);
const isItem = (ref) => typeof ref === "string" && WORK_ITEM_RE.test(ref);
/** `{ kind, repo }` of an item on a forge. */
const placeOf = (item) => { const m = /^(github|gitlab|forgejo|azure):([^#!]+)[#!]\d+$/.exec(item); return m === null ? null : { kind: m[1], repo: m[2] }; };

/**
 * `store` `makeProgressStore`; `busy()` the items with a job in line or at work, and `running()` those whose job runs, both as references
 * or a throw; `readPaths({ kind, repo, number })` `{ paths, whole }`, null where they could not be read, and `reads(kind)` whether that forge
 * says them at all; `current(project)` the roadmap in force or null; `pictures` `makeWeekPictures`.
 */
export function makeProgressLook({ redis, store, projects, busy, running, readPaths, reads = () => true, pictures = null, now = Date.now, log = () => {}, token = randomUUID, setIntervalFn = setInterval, clearIntervalFn = clearInterval }) {
	async function mget(keys) {
		const out = [];
		for (let i = 0; i < keys.length; i += MGET_MAX) out.push(...(await redis.mget(...keys.slice(i, i + MGET_MAX))));
		return out;
	}

	/** Every task of a project that is open, `Map` item to `{ labels, pull, moved, building, planned }`. */
	async function tasksOf(project, live) {
		const [followed, itemsRaw, roadmapRaw] = await Promise.all([redis.zrange(workOpenKey(project.id), 0, -1), redis.get(roadmapKeys(project.id).items), redis.get(roadmapKeys(project.id).roadmap)]);
		const facts = parsed(itemsRaw);
		const lanes = storedRoadmapOf(roadmapRaw).roadmap?.lanes ?? {};
		const onRoadmap = new Set(LANES.flatMap((lane) => (Array.isArray(lanes[lane]) ? lanes[lane] : [])).map(lower).filter(isItem));
		const known = new Map((Array.isArray(facts?.items) ? facts.items : []).filter((i) => isItem(lower(i?.ref))).map((i) => [lower(i.ref), i]));
		const members = new Set(project.members.map(lower));
		const mine = (ref) => { const at = placeOf(ref); return at !== null && members.has(`${at.kind}:${at.repo}`); };
		// An open pull request that names the issue it closes is that issue's; one that names none is a task of its own.
		const pulls = [...known].filter(([, i]) => i.kind === "pr");
		const closes = new Map(pulls.map(([ref, i]) => [ref, (Array.isArray(i.closes) ? i.closes : []).map(lower).filter(isItem)]));
		const own = [...new Set([...followed.filter(isItem), ...onRoadmap, ...[...live.busy].filter(mine), ...pulls.flatMap(([ref]) => (closes.get(ref).length > 0 ? closes.get(ref) : [ref]))])];
		const alias = await mget(own.map((item) => workAliasKey(item)));
		const items = [...new Set(own.map((item, i) => (isItem(alias[i]) ? alias[i] : item)))];
		const aliasOf = new Map(own.map((item, i) => [item, isItem(alias[i]) ? alias[i] : item]));
		const [factsRaw, labelsRaw] = await Promise.all([mget(items.map((item) => workFactsKey(item))), mget(items.map((item) => workLabelsKey(item)))]);
		const has = (set, item) => set.has(item) || [...aliasOf].some(([from, to]) => to === item && set.has(from));
		const tasks = new Map();
		for (const [i, item] of items.entries()) {
			const f = parsed(factsRaw[i]);
			const row = known.get(item);
			const listed = Array.isArray(row?.labels) ? row.labels.map(workLabelOf) : null;
			const labels = [workLabelsOf(parsed(labelsRaw[i])), listed].filter((l) => l !== null);
			const pull = pulls.find(([ref]) => ref === item || closes.get(ref).includes(item));
			const open = f?.pr?.state === "open" || pull !== undefined;
			const at = Number.isSafeInteger(f?.pr?.number) ? { number: f.pr.number, moved: f.pr.movedAt ?? null } : pull === undefined ? null : { number: pull[1].number ?? Number(/\d+$/.exec(pull[0])?.[0]), moved: pull[1].updatedAt ?? null };
			// Over: nothing of it is planned or built any more, whatever a look still follows of it.
			const over = f !== null && (f.itemState === "closed" || ["merged", "closed"].includes(f.pr?.state)) && !open && !has(live.busy, item) && !onRoadmap.has(item);
			tasks.set(item, {
				labels: labels.length === 0 ? null : [...new Set(labels.flat())], pull: at, over,
				building: !over && (open || has(live.running, item) || (f?.runs ?? 0) > 0),
			});
		}
		return tasks;
	}

	/** The files each task's pull request changes, from what is kept, and from the forge for the ones that moved while `budget` lasts. */
	async function pathsOf(tasks, budget) {
		const withPull = [...tasks].filter(([item, t]) => t.pull !== null && reads(placeOf(item)?.kind));
		const kept = await store.paths(withPull.map(([item]) => item));
		for (const [item, { pull }] of withPull) {
			const stands = kept.get(item);
			if ((stands !== undefined && stands.moved === pull.moved) || budget.left === 0) continue;
			budget.left -= 1;
			try {
				const got = await readPaths({ ...placeOf(item), number: pull.number });
				if (got === null) continue;
				const next = { moved: pull.moved, paths: got.paths, whole: got.whole };
				await store.keepPaths(item, next);
				kept.set(item, next);
			} catch (error) { log("part_paths_unread", { code: error?.status ?? error?.code ?? "error" }); }
		}
		return kept;
	}

	async function lookAt(project, live, budget) {
		const parts = partsOf(project);
		for (const part of parts) await store.name(project.id, part.id);
		const tasks = await tasksOf(project, live);
		const paths = parts.some((p) => p.files !== undefined) ? await pathsOf(tasks, budget) : new Map();
		const labels = new Map([...tasks].filter(([, t]) => t.labels !== null).map(([item, t]) => [item, t.labels]));
		for (const part of parts) {
			const own = [...tasks].filter(([item, t]) => !t.over && taskFits(part, item, { labels, paths }) === true).map(([, t]) => t);
			await store.note(project.id, part.id, { k: "work", at: now(), word: own.some((t) => t.building) ? "building" : own.length > 0 ? "planned" : "none" }, { open: own.length });
		}
		await store.touch(project.id, parts.map((p) => p.id));
	}

	let timer = null;
	let running_ = null;
	async function look() {
		const list = (projects() ?? []).filter((project) => partsOf(project).length > 0);
		if (list.length === 0) return 0;
		if (pictures !== null) {
			for (const project of list) await pictures.takePhoto(project.id);
		}
		if (!(await store.claim(token()))) return 0;
		const live = { busy: new Set([...(await busy())].map(lower)), running: new Set([...(await running())].map(lower)) };
		const budget = { left: PATHS_PER_LOOK };
		let looked = 0;
		for (const project of list) {
			try { await lookAt(project, live, budget); looked += 1; }
			catch (error) { log("parts_not_looked_at", { project: project.id, code: error?.code ?? "error" }); }
		}
		return looked;
	}
	const tick = () => (running_ ??= look().catch((error) => { log("parts_not_looked_at", { project: null, code: error?.code ?? "error" }); return 0; }).finally(() => { running_ = null; }));
	return {
		tick,
		/** What is known of one task, for a merge of it that was taken back: its labels, and the files of its pull request where they were kept. */
		async known(item) {
			const [raw, paths] = await Promise.all([redis.get(workLabelsKey(item)), store.paths([item])]);
			const changes = paths.get(item);
			return { labels: workLabelsOf(parsed(raw)), paths: changes?.paths ?? null, whole: changes?.whole === true };
		},
		start() {
			if (timer !== null) return this;
			timer = setIntervalFn(() => void tick(), PROGRESS_TICK_MS);
			timer?.unref?.();
			void tick();
			return this;
		},
		async close() {
			if (timer !== null) clearIntervalFn(timer);
			timer = null;
			await running_;
		},
	};
}

/** The items whose job runs now, on any of `queues()`, as `refOf` names them: whole, or a throw. */
export const makeRunningItems = ({ queues, refOf }) => async () => {
	const lists = await Promise.all((await queues()).map((q) => q.getJobs(["active"], 0, 999)));
	return new Set(lists.flat().map((job) => refOf(job?.data)).filter(Boolean));
};
