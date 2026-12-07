/**
 * A project's roadmap changed by a job or a resident (issue #1254; the owner's decisions of 7 and 8 Dec: any job of the
 * project and any resident of it manage its board, Now included, and what they put in Now counts for drive).
 * `INT-ROADMAP-EDIT`.
 *
 * WHO. A forge job whose repository is a member of a project with its roadmap in keep or drive mode is offered three
 * tools (image/runner/src/roadmap-move.mjs): `roadmap_move`, `roadmap_pin` and `roadmap_drive`; what it asked is read
 * from its transcript and applies when it completes. A resident whose entry names the project and keeps pages asks
 * through `/pages/roadmap.json` (resident-roadmap.mjs). No opt-in: being of the project is the grant. An advise-mode
 * roadmap applies nothing but a person's, so an edit there changes nothing and says so.
 *
 * WHAT. Each operation names an open item of the project as last read. Judged in order against the roadmap as it is
 * (`judgeEdit`), as a person's would be:
 *   - a move to Now, Next, Later or Not planned (a drop, with a one-line reason; a move out of Not planned restores the
 *     item). An item that is not open as last read, or not the project's, is refused (`not-open`); a pinned item stays
 *     where it is pinned (`pinned`) until a pin is taken off; at most the project's `movesPerUpdate` moves apply
 *     (`over-moves`), and Now never holds more than its `nowLimit` (`now-full`);
 *   - a pin set where the item then is, or taken off;
 *   - drive's real starts switched off (always), or on (only in drive mode, `mode`, and with drive's shadow record at its
 *     bar, `below-bar`): the same bar a person's switch has.
 * The moves that pass are written as one change through the store's one write (the lock, the audit row first, the
 * compare and set), its writer `{ kind: "job", jobId }` or `{ kind: "resident", name }`, and a roadmap that moved since it
 * was read is read and judged again, once. Each pin and the switch are audited with the same writer. At most
 * `ROADMAP_EDITS_PER_HOUR` edits a project takes in an hour, from every job and resident together.
 *
 * AND DRIVE. The store keeps who put each item of Now there (`placedAfter`). A job's or a resident's counts, as a
 * person's and an agent's do (`ROADMAP_SAY_SO`): drive's own checks before each start (in Now, open, no open run or pull
 * request, the Now limit, the allocation, the trigger still opting in, the switch, the stop) are what hold a start, never
 * who placed the item. Only the flow's update, whose move into Now is a request, does not count.
 *
 * Every answer is an object with a closed `outcome` and, per operation, `{ item, lane | pin, outcome, reason? }` or
 * `{ drive, outcome, reason? }`: references, lanes and closed words, never model text.
 */
import { DRIVE_BAR, shadowBar } from "./roadmap-drive.mjs";
import { ROADMAP_WHY_MAX, emptyRoadmap, positionsOf } from "./roadmap-plan.mjs";
import { moveOf, personItems } from "./roadmap-person.mjs";

/**
 * The lanes an edit moves an item to (the owner's decision, 8 Dec: residents and jobs manage the board, so a drop into
 * Not planned, with a one-line reason, and a restore out of it are theirs too).
 */
export const ROADMAP_EDIT_LANES = Object.freeze(["now", "next", "later", "notPlanned"]);
/** The most moves one edit asks (one run's, or one read of a resident's file); the project's `movesPerUpdate` applies too. */
export const ROADMAP_EDIT_MOVES_MAX = 10;
/** The most edits a project takes in one hour, from every job and resident together. */
export const ROADMAP_EDITS_PER_HOUR = 30;
export const ROADMAP_EDIT_OUTCOMES = Object.freeze(["applied", "unchanged", "refused", "advise", "off", "limited", "stale", "busy", "unreadable"]);
export const ROADMAP_EDIT_REFUSALS = Object.freeze(["lane-invalid", "not-open", "pinned", "not-on-a-lane", "over-moves", "now-full", "why-invalid", "mode", "below-bar", "drive-once"]);
/** The longest item reference an edit names (a roadmap's references are far shorter). */
export const ROADMAP_EDIT_ITEM_MAX = 300;

/** The job's tool, as the runner registers it (image/runner/src/roadmap-move.mjs); a copy, held equal by a test. */
export const ROADMAP_MOVE_TOOL = "roadmap_move";
/** The job's other two tools: a pin, and drive's real starts on or off (image/runner/src/roadmap-move.mjs). */
export const ROADMAP_PIN_TOOL = "roadmap_pin";
export const ROADMAP_DRIVE_TOOL = "roadmap_drive";
/** The file the worker writes into the job's directory: where the roadmap stands (`roadmapLanesOf`). */
export const ROADMAP_LANES_FILE = "roadmap-lanes.json";

const editsKey = (p, hour) => `roadmap:${p}:edits:${hour}`;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
/** What a reason may not hold (roadmap-plan.mjs's rule for the flow's own reasons). */
const REASON_REFUSED = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u;

/**
 * The operations an edit asks, checked for shape: `{ moves: [op] }` or `{ refused }`, each op one of a move
 * (`{ item, lane, position, why }`, `why` a one-line reason for a drop into Not planned), a pin (`{ item, pin }`, true to
 * pin it where it is, false to take its pin off) and drive's switch (`{ drive: "on" | "off" }`). `own` is the reference
 * prefix of the asking job's own repository (`github:acme/web`, `azure:Fabrikam`), so `#12` names its issue 12; a
 * resident has none. What may happen is `judgeEdit`'s.
 */
export function editMovesOf(raw, { own = null } = {}) {
	if (!Array.isArray(raw)) return { refused: "moves must be a list" };
	if (raw.length > ROADMAP_EDIT_MOVES_MAX) return { refused: `at most ${ROADMAP_EDIT_MOVES_MAX} moves at once` };
	const moves = [];
	const itemOf = (item) => {
		if (typeof item !== "string" || item === "" || item.length > ROADMAP_EDIT_ITEM_MAX || CONTROL.test(item)) return { refused: "a move's item must be a reference" };
		const short = /^#([1-9][0-9]{0,9})$/.exec(item);
		if (short && typeof own !== "string") return { refused: "name the item by its full reference" };
		return { item: short ? `${own}#${short[1]}` : item };
	};
	for (const m of raw) {
		if (m === null || typeof m !== "object" || Array.isArray(m)) return { refused: "each move must be an object" };
		const keys = Object.keys(m);
		if (keys.includes("drive")) {
			if (keys.length !== 1 || (m.drive !== "on" && m.drive !== "off")) return { refused: "drive's switch is { drive: \"on\" } or { drive: \"off\" }, alone" };
			moves.push({ drive: m.drive });
			continue;
		}
		if (keys.includes("pin")) {
			if (keys.some((k) => !["item", "pin"].includes(k)) || typeof m.pin !== "boolean") return { refused: "a pin is { item, pin: true | false }" };
			const got = itemOf(m.item);
			if (got.refused) return got;
			moves.push({ item: got.item, pin: m.pin });
			continue;
		}
		if (keys.some((k) => !["item", "lane", "position", "why"].includes(k))) return { refused: "a move holds item, lane, position and why only" };
		const got = itemOf(m.item);
		if (got.refused) return got;
		if (typeof m.lane !== "string" || m.lane.length > 16) return { refused: "a move's lane must be now, next, later or notPlanned" };
		if (m.position !== undefined && (!Number.isSafeInteger(m.position) || m.position < 1 || m.position > 1000)) return { refused: "a move's position must be a whole number from 1" };
		if (m.why !== undefined && typeof m.why !== "string") return { refused: "a move's why must be a line of text" };
		moves.push({ item: got.item, lane: m.lane, position: m.position ?? null, ...(m.why !== undefined && { why: m.why }) });
	}
	return { moves };
}

const kindOf = (from, to) => (from === to ? "reorder" : to === "notPlanned" ? "drop" : from === null ? (to === "later" ? "add-later" : to === "now" ? "into-now" : "next-later") : to === "now" ? "into-now" : from === "now" ? "out-of-now" : "next-later");

/**
 * The operations judged against the roadmap as it is, in order: `{ roadmap, expectedId, results, changes, moved, pinOps,
 * drive }`. A pin taken off earlier in the edit frees its item for a move after it; a pin set is set where its item then
 * is. `current` the store's record (or null), `facts` the last read's, `pins` `{ ref: lane }`, `settings` the project's
 * roadmap block, `dropWhy` the reason a drop with none says.
 */
export function judgeEdit({ project, current, facts, pins = {}, moves, settings = {}, dropWhy = "moved here by an edit" }) {
	const held = current && !current.corrupt && current.roadmap ? current : null;
	let roadmap = held?.roadmap ?? emptyRoadmap(project);
	const open = new Set(personItems(facts, roadmap).map((i) => i.ref));
	const limit = Number.isSafeInteger(settings.movesPerUpdate) ? settings.movesPerUpdate : 3;
	const nowLimit = Number.isSafeInteger(settings.nowLimit) ? settings.nowLimit : null;
	const working = { ...pins };
	const results = [];
	const changes = [];
	const pinOps = [];
	let drive = null;
	let moved = 0;
	for (const op of Array.isArray(moves) ? moves : []) {
		if (op.drive !== undefined) {
			// One switch an edit: the first asked is the one applied, so what the answer says is what happened.
			if (drive !== null) results.push({ drive: op.drive, outcome: "refused", reason: "drive-once" });
			else {
				drive = op.drive;
				results.push({ drive: op.drive, outcome: "asked" });
			}
			continue;
		}
		const { item } = op;
		if (op.pin !== undefined) {
			const say = (outcome, reason = null) => results.push({ item, pin: op.pin, outcome, ...(reason !== null && { reason }) });
			if (!open.has(item)) { say("refused", "not-open"); continue; }
			const at = positionsOf(roadmap).get(item)?.lane ?? null;
			if (op.pin && at === null) { say("refused", "not-on-a-lane"); continue; }
			if (op.pin ? working[item] === at : !Object.hasOwn(working, item)) { say("unchanged"); continue; }
			if (op.pin) working[item] = at;
			else delete working[item];
			pinOps.push({ item, lane: op.pin ? at : null });
			say("applied");
			continue;
		}
		const { lane, position } = op;
		const say = (outcome, reason = null) => results.push({ item, lane, outcome, ...(reason !== null && { reason }) });
		if (!ROADMAP_EDIT_LANES.includes(lane)) { say("refused", "lane-invalid"); continue; }
		if (!open.has(item)) { say("refused", "not-open"); continue; }
		if (Object.hasOwn(working, item)) { say("refused", "pinned"); continue; }
		const why = op.why ?? dropWhy;
		if (lane === "notPlanned" && (typeof why !== "string" || why.trim() === "" || why.length > ROADMAP_WHY_MAX || REASON_REFUSED.test(why))) { say("refused", "why-invalid"); continue; }
		const was = positionsOf(roadmap).get(item) ?? null;
		const next = moveOf(roadmap, item, lane, { position: Number.isSafeInteger(position) ? position - 1 : null, why });
		const laneOf = (r) => (lane === "notPlanned" ? r.lanes.notPlanned.map((e) => e.ref) : r.lanes[lane]);
		if (was?.lane === lane && laneOf(next).join("\n") === laneOf(roadmap).join("\n")) { say("unchanged"); continue; }
		if (moved >= limit) { say("refused", "over-moves"); continue; }
		if (lane === "now" && was?.lane !== "now" && nowLimit !== null && (roadmap.lanes.now ?? []).length >= nowLimit) { say("refused", "now-full"); continue; }
		roadmap = next;
		moved += 1;
		changes.push({ ref: item, from: was?.lane ?? null, to: lane, kind: kindOf(was?.lane ?? null, lane), outcome: "applied" });
		say("applied");
	}
	return { roadmap, expectedId: held?.id ?? null, results, changes, moved, pinOps, drive };
}

/**
 * The applier: `applyRoadmapEdit({ project, moves, writer })` answers `{ outcome, results, id? }`. `store` the roadmap
 * store, `redis` for the hour's count (`incr`, `pexpire`), `projects()` the live parsed projects.json, `driveStore` and
 * `driveSwitch` drive's record and switch (roadmap-drive.mjs). Drive's switch off comes first and on every path (any
 * mode, past the hour's bound, a roadmap that stayed stale), its audit row tried but never in its way, since stopping
 * starts must always be possible. Then the moves, as one write; then each pin, audited with its writer; then drive's
 * switch on, only in drive mode with the shadow record at its bar and its audit row first. A pin or a switch on that
 * fails after the moves were written is that operation's `unreadable`, and the edit still says what it applied. Never
 * throws: a fault before anything was written is `{ outcome: "unreadable" }`, logged with its code.
 */
export function makeRoadmapEdits({ store, redis, projects = () => [], driveStore = null, driveSwitch = null, now = () => Date.now(), log = () => {}, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
	const byOf = (writer) => (typeof writer?.jobId === "string" ? writer.jobId : typeof writer?.name === "string" ? writer.name : "edit");
	const codeOf = (error) => (typeof error?.code === "string" ? error.code : "error");
	const switchOff = async (project, writer) => {
		if (!driveSwitch) return { outcome: "refused", reason: "mode" };
		try {
			if ((await driveSwitch.state(project)) === null) return { outcome: "unchanged" };
			try {
				store.record({ at: new Date(now()).toISOString(), project, outcome: "drive-off", writer: { kind: writer?.kind ?? "edit", by: byOf(writer) } });
			} catch (error) {
				log("roadmap_audit_unwritten", { project, change: "drive-off", code: codeOf(error) });
			}
			await driveSwitch.turnOff(project);
			return { outcome: "applied" };
		} catch (error) {
			log("roadmap_edit_failed", { project, change: "drive-off", code: codeOf(error) });
			return { outcome: "unreadable" };
		}
	};
	return async function applyRoadmapEdit({ project, moves, writer }) {
		// Drive's switch off, first: the first drive operation asked, as judgeEdit takes it.
		const firstDrive = Array.isArray(moves) ? (moves.find((m) => m?.drive !== undefined)?.drive ?? null) : null;
		const off = firstDrive === "off" ? await switchOff(project, writer) : null;
		const withOff = (answer) => (off === null ? answer : { ...answer, ...(off.outcome === "applied" && answer.outcome !== "applied" && { outcome: "applied" }), results: [...(answer.results ?? []), { drive: "off", ...off }] });
		try {
			const entry = (projects() ?? []).find((p) => p?.id === project);
			const settings = entry?.roadmap ?? null;
			if (!settings || settings.mode === "off") return withOff({ outcome: "off", results: [] });
			if (settings.mode === "advise") return withOff({ outcome: "advise", results: [] });
			if (!Array.isArray(moves) || moves.length === 0) return { outcome: "unchanged", results: [] };
			if (moves.every((m) => m?.drive === "off")) return withOff({ outcome: "unchanged", results: [] });
			const hour = Math.floor(now() / 3_600_000);
			const count = Number(await redis.incr(editsKey(project, hour)));
			if (count === 1) await redis.pexpire(editsKey(project, hour), 2 * 3_600_000);
			if (count > ROADMAP_EDITS_PER_HOUR) {
				log("roadmap_edit_limited", { project, writer: writer?.kind ?? null });
				return withOff({ outcome: "limited", results: [] });
			}
			const dropWhy = `moved here by ${writer?.kind === "resident" ? "a resident" : writer?.kind === "job" ? "a job" : "an edit"}`;
			let judged = null;
			let id = null;
			for (let attempt = 0; attempt < 2; attempt += 1) {
				const [current, pins, facts] = await Promise.all([store.current(project), store.pins(project), store.items(project)]);
				if (current?.corrupt) return withOff({ outcome: "unreadable", results: [] });
				judged = judgeEdit({ project, current, facts, pins: pins ?? {}, moves, settings, dropWhy });
				if (judged.moved === 0) break;
				const write = await store.write(project, { roadmap: judged.roadmap, expectedId: judged.expectedId, writer, row: { outcome: "applied", edit: true, applied: judged.moved, clamped: false, requests: 0, changes: judged.changes }, now: now() });
				if (write.outcome === "applied") {
					id = write.id;
					break;
				}
				if (attempt === 1) return withOff({ outcome: write.outcome === "busy" ? "busy" : "stale", results: [] });
				if (write.outcome === "busy") await wait(250);
			}
			let applied = id !== null;
			const results = judged.results.map((r) => ({ ...r }));
			// Each pin op is the next applied pin result, in order (judgeEdit pushes both together).
			const pinResults = results.filter((r) => r.pin !== undefined && r.outcome === "applied");
			for (const [index, op] of judged.pinOps.entries()) {
				try {
					if (op.lane === null) await store.unpin(project, op.item, { by: byOf(writer), role: writer?.kind ?? "edit", now: now() });
					else await store.pin(project, op.item, op.lane, { by: byOf(writer), role: writer?.kind ?? "edit", now: now() });
					applied = true;
				} catch (error) {
					log("roadmap_edit_failed", { project, change: "pin", code: codeOf(error) });
					if (pinResults[index]) pinResults[index].outcome = "unreadable";
				}
			}
			const said = results.find((r) => r.drive !== undefined && r.outcome === "asked");
			if (said && judged.drive === "off") {
				Object.assign(said, off);
				if (off.outcome === "applied") applied = true;
			} else if (said) {
				try {
					if (!driveSwitch || settings.mode !== "drive") Object.assign(said, { outcome: "refused", reason: "mode" });
					else if ((await driveSwitch.state(project)) !== null) said.outcome = "unchanged";
					else if (!shadowBar(driveStore ? await driveStore.comparedRows(project, DRIVE_BAR.compared) : []).met) Object.assign(said, { outcome: "refused", reason: "below-bar" });
					else {
						const at = new Date(now()).toISOString();
						// Its audit row first: a switch that starts runs is never made unrecorded.
						store.record({ at, project, outcome: "drive-on", writer: { kind: writer?.kind ?? "edit", by: byOf(writer) } });
						await driveSwitch.turnOn(project, byOf(writer), at);
						said.outcome = "applied";
						applied = true;
					}
				} catch (error) {
					log("roadmap_edit_failed", { project, change: "drive-on", code: codeOf(error) });
					said.outcome = "unreadable";
				}
			}
			if (applied) log("roadmap_edit_applied", { project, writer: writer?.kind ?? null, moved: judged.moved, pins: judged.pinOps.length, drive: judged.drive });
			const outcome = applied ? "applied" : results.some((r) => r.outcome === "unreadable") ? "unreadable" : results.every((r) => r.outcome === "unchanged") ? "unchanged" : "refused";
			return { outcome, ...(id !== null && { id }), results };
		} catch (error) {
			log("roadmap_edit_failed", { project, code: codeOf(error) });
			return withOff({ outcome: "unreadable", results: [] });
		}
	};
}

/**
 * Where a project's roadmap stands, for a job that may move its items (`/job/roadmap-lanes.json`): references, lanes,
 * pins and the limits, never a title, a reason or the goals. `{ version, project, lanes: { now, next, later }, pins,
 * nowLimit, movesPerUpdate, own }`, `own` the prefix `#<n>` stands for.
 */
export function roadmapLanesOf({ project, current, pins = {}, settings = {}, own = null, drive = null }) {
	const held = current && !current.corrupt && current.roadmap ? current.roadmap : null;
	const lane = (name) => (Array.isArray(held?.lanes?.[name]) ? held.lanes[name].filter((r) => typeof r === "string").slice(0, 200) : []);
	const dropped = Array.isArray(held?.lanes?.notPlanned) ? held.lanes.notPlanned.map((e) => e?.ref).filter((r) => typeof r === "string").slice(0, 200) : [];
	return { version: 1, project, mode: typeof settings.mode === "string" ? settings.mode : null, lanes: { now: lane("now"), next: lane("next"), later: lane("later"), notPlanned: dropped }, pins: Object.fromEntries(Object.entries(pins ?? {}).slice(0, 200)), nowLimit: Number.isSafeInteger(settings.nowLimit) ? settings.nowLimit : null, movesPerUpdate: Number.isSafeInteger(settings.movesPerUpdate) ? settings.movesPerUpdate : 3, ...(drive !== null && { drive }), own };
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
						if (part?.type === "toolCall" && [ROADMAP_MOVE_TOOL, ROADMAP_PIN_TOOL, ROADMAP_DRIVE_TOOL].includes(part.name) && typeof part.id === "string" && open.size < 64) open.set(part.id, { tool: part.name, args: part.arguments });
					}
					return;
				}
				if (message.role !== "toolResult" || typeof message.toolCallId !== "string" || !open.has(message.toolCallId)) return;
				const { tool, args } = open.get(message.toolCallId);
				open.delete(message.toolCallId);
				if (message.isError === true || moves.length >= ROADMAP_EDIT_MOVES_MAX || args === null || typeof args !== "object" || Array.isArray(args)) return;
				if (tool === ROADMAP_DRIVE_TOOL) moves.push({ drive: args.on === true ? "on" : "off" });
				else if (tool === ROADMAP_PIN_TOOL) moves.push({ item: args.item, pin: args.pinned === true });
				else moves.push({ item: args.item, lane: args.lane, ...(args.position !== undefined && { position: args.position }), ...(typeof args.why === "string" && { why: args.why }) });
			} catch {}
		},
		reset() {},
		moves: () => moves.map((m) => ({ ...m })),
	};
}
