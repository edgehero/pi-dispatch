/**
 * A project's roadmap changed by a job or a resident (issue #1254; the owner's decision, 7 Dec: any job of the project
 * and any resident of it may change its roadmap, Now included). `INT-ROADMAP-EDIT`.
 *
 * WHO. A forge job whose repository is a member of a project with its roadmap in keep or drive mode is offered the
 * `roadmap_move` tool (image/runner/src/roadmap-move.mjs); the moves it asked for are read from its transcript and apply
 * when it completes. A resident whose entry names the project and keeps pages asks through `/pages/roadmap.json`
 * (resident-roadmap.mjs). No opt-in: being of the project is the grant. An advise-mode roadmap applies nothing but a
 * person's, so an edit there changes nothing and says so.
 *
 * WHAT. Each move names an open item of the project as last read and a lane, Now, Next or Later, at the end of it or at
 * a position. Judged in order against the roadmap as it is (`judgeEdit`), as a person's move is judged:
 *   - an item that is not open as last read, or not the project's, is refused (`not-open`);
 *   - a pinned item stays where its person pinned it (`pinned`), and a dropped one stays dropped: only a person brings an
 *     item back from Not planned (`dropped`). A drop is never an edit's: an edit's lanes are Now, Next and Later;
 *   - at most the project's `movesPerUpdate` moves apply (`over-moves`), and Now never holds more than its `nowLimit`
 *     (`now-full`).
 * The moves that pass are written as one change through the store's one write (the lock, the audit row first, the
 * compare and set), its writer `{ kind: "job", jobId }` or `{ kind: "resident", name }`, and a roadmap that moved since it
 * was read is read and judged again, once. At most `ROADMAP_EDITS_PER_HOUR` edits a project takes in an hour, from every
 * job and resident together.
 *
 * AND DRIVE. The store keeps who put each item of Now there (`placedAfter`). An item a job or a resident put into Now is
 * theirs, never a person's: drive starts only what a person put in Now or pinned there (`personsNow`), so an edit can
 * order the roadmap and fill Now, and still never start a run.
 *
 * Every answer is an object with a closed `outcome` and, per move, `{ item, lane, outcome, reason? }`: references, lanes
 * and closed words, never model text.
 */
import { emptyRoadmap, positionsOf } from "./roadmap-plan.mjs";
import { moveOf, personItems } from "./roadmap-person.mjs";

export const ROADMAP_EDIT_LANES = Object.freeze(["now", "next", "later"]);
/** The most moves one edit asks (one run's, or one read of a resident's file); the project's `movesPerUpdate` applies too. */
export const ROADMAP_EDIT_MOVES_MAX = 10;
/** The most edits a project takes in one hour, from every job and resident together. */
export const ROADMAP_EDITS_PER_HOUR = 30;
export const ROADMAP_EDIT_OUTCOMES = Object.freeze(["applied", "unchanged", "refused", "advise", "off", "limited", "stale", "busy", "unreadable"]);
export const ROADMAP_EDIT_REFUSALS = Object.freeze(["lane-invalid", "not-open", "pinned", "dropped", "over-moves", "now-full"]);
/** The longest item reference an edit names (a roadmap's references are far shorter). */
export const ROADMAP_EDIT_ITEM_MAX = 300;

/** The job's tool, as the runner registers it (image/runner/src/roadmap-move.mjs); a copy, held equal by a test. */
export const ROADMAP_MOVE_TOOL = "roadmap_move";
/** The file the worker writes into the job's directory: where the roadmap stands (`roadmapLanesOf`). */
export const ROADMAP_LANES_FILE = "roadmap-lanes.json";

const editsKey = (p, hour) => `roadmap:${p}:edits:${hour}`;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/**
 * The moves an edit asks, checked for shape: `{ moves: [{ item, lane, position }] }` or `{ refused }`. `own` is the
 * reference prefix of the asking job's own repository (`github:acme/web`, `azure:Fabrikam`), so `#12` names its issue
 * 12; a resident has none. The rules of what may move are `judgeEdit`'s.
 */
export function editMovesOf(raw, { own = null } = {}) {
	if (!Array.isArray(raw)) return { refused: "moves must be a list" };
	if (raw.length > ROADMAP_EDIT_MOVES_MAX) return { refused: `at most ${ROADMAP_EDIT_MOVES_MAX} moves at once` };
	const moves = [];
	for (const m of raw) {
		if (m === null || typeof m !== "object" || Array.isArray(m)) return { refused: "each move must be an object" };
		if (Object.keys(m).some((k) => !["item", "lane", "position"].includes(k))) return { refused: "a move holds item, lane and position only" };
		if (typeof m.item !== "string" || m.item === "" || m.item.length > ROADMAP_EDIT_ITEM_MAX || CONTROL.test(m.item)) return { refused: "a move's item must be a reference" };
		if (typeof m.lane !== "string" || m.lane.length > 16) return { refused: "a move's lane must be now, next or later" };
		if (m.position !== undefined && (!Number.isSafeInteger(m.position) || m.position < 1 || m.position > 1000)) return { refused: "a move's position must be a whole number from 1" };
		const short = /^#([1-9][0-9]{0,9})$/.exec(m.item);
		if (short && typeof own !== "string") return { refused: "name the item by its full reference" };
		moves.push({ item: short ? `${own}#${short[1]}` : m.item, lane: m.lane, position: m.position ?? null });
	}
	return { moves };
}

const kindOf = (from, to) => (from === to ? "reorder" : from === null ? (to === "later" ? "add-later" : to === "now" ? "into-now" : "next-later") : to === "now" ? "into-now" : from === "now" ? "out-of-now" : "next-later");

/**
 * The moves judged against the roadmap as it is: `{ roadmap, expectedId, results, changes, moved }`. `current` the
 * store's record (or null), `facts` the last read's, `pins` `{ ref: lane }`, `settings` the project's roadmap block.
 */
export function judgeEdit({ project, current, facts, pins = {}, moves, settings = {} }) {
	const held = current && !current.corrupt && current.roadmap ? current : null;
	let roadmap = held?.roadmap ?? emptyRoadmap(project);
	const open = new Set(personItems(facts, roadmap).map((i) => i.ref));
	const limit = Number.isSafeInteger(settings.movesPerUpdate) ? settings.movesPerUpdate : 3;
	const nowLimit = Number.isSafeInteger(settings.nowLimit) ? settings.nowLimit : null;
	const results = [];
	const changes = [];
	let moved = 0;
	for (const { item, lane, position } of Array.isArray(moves) ? moves : []) {
		const say = (outcome, reason = null) => results.push({ item, lane, outcome, ...(reason !== null && { reason }) });
		if (!ROADMAP_EDIT_LANES.includes(lane)) { say("refused", "lane-invalid"); continue; }
		if (!open.has(item)) { say("refused", "not-open"); continue; }
		if (Object.hasOwn(pins, item)) { say("refused", "pinned"); continue; }
		const was = positionsOf(roadmap).get(item) ?? null;
		if (was?.lane === "notPlanned") { say("refused", "dropped"); continue; }
		const next = moveOf(roadmap, item, lane, { position: Number.isSafeInteger(position) ? position - 1 : null });
		if (was?.lane === lane && next.lanes[lane].join("\n") === roadmap.lanes[lane].join("\n")) { say("unchanged"); continue; }
		if (moved >= limit) { say("refused", "over-moves"); continue; }
		if (lane === "now" && was?.lane !== "now" && nowLimit !== null && (roadmap.lanes.now ?? []).length >= nowLimit) { say("refused", "now-full"); continue; }
		roadmap = next;
		moved += 1;
		changes.push({ ref: item, from: was?.lane ?? null, to: lane, kind: kindOf(was?.lane ?? null, lane), outcome: "applied" });
		say("applied");
	}
	return { roadmap, expectedId: held?.id ?? null, results, changes, moved };
}

/**
 * The applier: `applyRoadmapEdit({ project, moves, writer })` answers `{ outcome, results, id? }`. `store` the roadmap
 * store, `redis` for the hour's count (`incr`, `pexpire`), `projects()` the live parsed projects.json. Never throws: a
 * fault is `{ outcome: "unreadable" }`, logged with its code.
 */
export function makeRoadmapEdits({ store, redis, projects = () => [], now = () => Date.now(), log = () => {}, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
	return async function applyRoadmapEdit({ project, moves, writer }) {
		try {
			const entry = (projects() ?? []).find((p) => p?.id === project);
			const settings = entry?.roadmap ?? null;
			if (!settings || settings.mode === "off") return { outcome: "off", results: [] };
			if (settings.mode === "advise") return { outcome: "advise", results: [] };
			if (!Array.isArray(moves) || moves.length === 0) return { outcome: "unchanged", results: [] };
			const hour = Math.floor(now() / 3_600_000);
			const count = Number(await redis.incr(editsKey(project, hour)));
			if (count === 1) await redis.pexpire(editsKey(project, hour), 2 * 3_600_000);
			if (count > ROADMAP_EDITS_PER_HOUR) {
				log("roadmap_edit_limited", { project, writer: writer?.kind ?? null });
				return { outcome: "limited", results: [] };
			}
			let last = "stale";
			for (let attempt = 0; attempt < 2; attempt += 1) {
				const [current, pins, facts] = await Promise.all([store.current(project), store.pins(project), store.items(project)]);
				if (current?.corrupt) return { outcome: "unreadable", results: [] };
				const judged = judgeEdit({ project, current, facts, pins, moves, settings });
				if (judged.moved === 0) return { outcome: judged.results.every((r) => r.outcome === "unchanged") ? "unchanged" : "refused", results: judged.results };
				const write = await store.write(project, { roadmap: judged.roadmap, expectedId: judged.expectedId, writer, row: { outcome: "applied", edit: true, applied: judged.moved, clamped: false, requests: 0, changes: judged.changes }, now: now() });
				if (write.outcome === "applied") {
					log("roadmap_edit_applied", { project, writer: writer?.kind ?? null, moved: judged.moved });
					return { outcome: "applied", id: write.id, results: judged.results };
				}
				last = write.outcome;
				if (last === "busy") await wait(250);
			}
			return { outcome: last === "busy" ? "busy" : "stale", results: [] };
		} catch (error) {
			log("roadmap_edit_failed", { project, code: typeof error?.code === "string" ? error.code : "error" });
			return { outcome: "unreadable", results: [] };
		}
	};
}

/**
 * Where a project's roadmap stands, for a job that may move its items (`/job/roadmap-lanes.json`): references, lanes,
 * pins and the limits, never a title, a reason or the goals. `{ version, project, lanes: { now, next, later }, pins,
 * nowLimit, movesPerUpdate, own }`, `own` the prefix `#<n>` stands for.
 */
export function roadmapLanesOf({ project, current, pins = {}, settings = {}, own = null }) {
	const held = current && !current.corrupt && current.roadmap ? current.roadmap : null;
	const lane = (name) => (Array.isArray(held?.lanes?.[name]) ? held.lanes[name].filter((r) => typeof r === "string").slice(0, 200) : []);
	return { version: 1, project, lanes: { now: lane("now"), next: lane("next"), later: lane("later") }, pins: Object.fromEntries(Object.entries(pins ?? {}).slice(0, 200)), nowLimit: Number.isSafeInteger(settings.nowLimit) ? settings.nowLimit : null, movesPerUpdate: Number.isSafeInteger(settings.movesPerUpdate) ? settings.movesPerUpdate : 3, own };
}

/** The reference prefix a job's `#<n>` stands for: its repository's (`github:acme/web`), an Azure job's project's. */
export function ownPrefixOf(data) {
	if (data?.kind === "azure") return typeof data.azure?.project === "string" && data.azure.project !== "" ? `azure:${data.azure.project}` : null;
	return ["github", "gitlab", "forgejo"].includes(data?.kind) && typeof data.repo === "string" && data.repo !== "" ? `${data.kind}:${data.repo}` : null;
}

/**
 * The moves a job asked with `roadmap_move` this run, off its transcript, as the live transcript's opener hands each
 * parsed line (live-transcript.mjs): a call whose result is no error, in the order asked, at most
 * `ROADMAP_EDIT_MOVES_MAX`. An earlier run's lines (`prior`) and a rewrite's replay are left out, except on a durable
 * run's recovered attempt (`since`, when the run was first queued): its staged transcript holds the lost attempt's lines
 * as `prior`, and a line stamped at or after `since` is this run's own. Forgeable as progress is (`/session` is the job's
 * to write), and that is no gap: whatever the job writes there is the job's own ask, judged as any edit is.
 * `{ consume, reset, moves }`. Never throws.
 */
export function makeRoadmapMoves({ since = null } = {}) {
	const open = new Map();
	const moves = [];
	const stampOf = (parsed) => {
		const at = Date.parse(parsed?.timestamp ?? "");
		return Number.isFinite(at) ? at : Number.isFinite(parsed?.message?.timestamp) ? parsed.message.timestamp : NaN;
	};
	return {
		consume(parsed, _ts, flags = {}) {
			try {
				if (flags?.replay === true || parsed?.type !== "message") return;
				if (flags?.prior === true && !(Number.isFinite(since) && stampOf(parsed) >= since)) return;
				const message = parsed.message ?? {};
				if (message.role === "assistant") {
					for (const part of Array.isArray(message.content) ? message.content : []) {
						if (part?.type === "toolCall" && part.name === ROADMAP_MOVE_TOOL && typeof part.id === "string" && open.size < 64) open.set(part.id, part.arguments);
					}
					return;
				}
				if (message.role !== "toolResult" || typeof message.toolCallId !== "string" || !open.has(message.toolCallId)) return;
				const args = open.get(message.toolCallId);
				open.delete(message.toolCallId);
				if (message.isError === true || moves.length >= ROADMAP_EDIT_MOVES_MAX || args === null || typeof args !== "object" || Array.isArray(args)) return;
				moves.push({ item: args.item, lane: args.lane, ...(args.position !== undefined && { position: args.position }) });
			} catch {}
		},
		reset() {},
		moves: () => moves.map((m) => ({ ...m })),
	};
}
