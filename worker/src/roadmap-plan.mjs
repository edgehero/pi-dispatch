/**
 * The roadmap's one judge (issue #1254, `INT-ROADMAP-CONTRACT`): what a roadmap flow may write in `/outbox/roadmap.json`,
 * and what of it pi-dispatch applies. The flow decides what matters; this decides what it may change.
 *
 * A ROADMAP is four lanes of item references (`roadmap-items.mjs`), each in order: Now (being worked, at most the
 * project's Now limit), Next, Later and Not planned (each with its reason), with the flow's one-line why per item, its
 * forecast (a start date and days) and the dependencies it proposes beside the forge's own. Its id is the first 16 hex
 * digits of sha256 over its canonical JSON (`roadmapId`), so a plan names the roadmap it saw (`basis`) and a roadmap that
 * moved since refuses it (`plan-stale`).
 *
 * THE JUDGE, in order: the text is bounded JSON whose every level holds only its own keys (`unknown-key`); every
 * reference names an open item of the project, once (`unknown-ref`, `duplicate-ref`); a why is one plain line of at most
 * `ROADMAP_WHY_MAX` characters; a forecast a date and 1 to 90 days; a dependency an open item, at most 8 an item, none on
 * itself, and none closing a cycle with the others or the forge's own links (`cycle`); a wait (`waitsFor`) an item the
 * update places on Now, Next or Later, whom it waits for and since when; a goals proposal at most 600 characters, never
 * applied; a decision a goal waits for held to its bounds, with 2 to 4 choices and only open items to unblock
 * (`roadmap-decisions.mjs`); which goal an item is placed for (`forGoal`, issue #1674), an item the update places and a goal's id. Then `roadmapRefusal`'s ladder: a basis that is not the current roadmap's id is stale, and
 * a plan within `ROADMAP_MIN_GAP_MS` of the last is too soon. Nothing a flow writes reaches a refusal's words: a refusal
 * names the field and the rule.
 *
 * WHAT APPLIES ALONE (`applyRoadmapPlan`, keep and drive modes) is what the project's `alone` names. By default: reordering
 * a lane; moving an item between Next and Later (and back from Not planned); adding a new item to Later. By a person's
 * switch only (issue #1363): moving an item into or out of Now, and dropping one into Not planned. Every kind `alone` does
 * not name becomes a request a person (or a council whose mandate holds `roadmap`) settles, and the goals always do. An item
 * a person pinned keeps its lane and its place whatever the plan says. At most `movesPerUpdate` items leave their lane alone
 * in one update, whichever lanes, the rest clamped where they were; and none goes into Now past the project's Now limit,
 * which is a request too. In advise mode nothing applies alone: the whole plan is a proposal a person applies.
 */
import { createHash } from "node:crypto";
import { canonicalJson } from "./priorities.mjs";
import { oneLine, parseDecisions } from "./roadmap-decisions.mjs";
import { isGoalId } from "./goal-id.mjs";
import { outOfSight } from "./unseen.mjs";

export const ROADMAP_VERSION = 1;
export const ROADMAP_LANES = Object.freeze(["now", "next", "later", "notPlanned"]);
export const ROADMAP_PLAN_MAX_BYTES = 128 * 1024;
export const ROADMAP_WHY_MAX = 140;
export const ROADMAP_GOALS_MAX = 600;
export const ROADMAP_DEPENDS_MAX = 8;
export const ROADMAP_FORECAST_DAYS_MAX = 90;
/** The least time between two applied updates of one project's roadmap. */
export const ROADMAP_MIN_GAP_MS = 10 * 60 * 1000;
/** What a keep-mode update may change alone, by default (`settings.alone`); what a person may add is projects.mjs's `ROADMAP_SETTING_ALONE`. */
export const ROADMAP_ALONE = Object.freeze(["reorder", "next-later", "add-later"]);
export const ROADMAP_MODES = Object.freeze(["off", "advise", "keep", "drive"]);

/** The judge's refusals: the plan's own, then the ladder's. */
export const ROADMAP_PLAN_INVALID = "plan-invalid";
export const ROADMAP_PLAN_STALE = "plan-stale";
export const ROADMAP_PLAN_TOO_SOON = "plan-too-soon";
export const ROADMAP_RULES = Object.freeze(["json", "too-large", "shape", "unknown-key", "missing", "type", "range", "unknown-ref", "duplicate-ref", "cycle", "text", "duplicate"]);

const HEX16 = /^[0-9a-f]{16}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/**
 * The keys a plan's top level may hold, in the contract's order; any other is refused (`unknown-key`). Exported so an update's
 * page (issue #1363, the WorkRoadmapRunCalm card) lists the contract from the judge's own list, never a copy of it.
 */
export const ROADMAP_PLAN_KEYS = Object.freeze(["version", "basis", "lanes", "why", "forecast", "dependsOn", "waitsFor", "goalsProposal", "mirror", "decisions", "forGoal"]);
/** What `applyRoadmapPlan` makes of each change, and the kinds of change it names (issue #1363: the update's page says each). */
export const ROADMAP_CHANGE_OUTCOMES = Object.freeze(["applied", "clamped", "pinned", "request", "proposed"]);
export const ROADMAP_CHANGE_KINDS = Object.freeze(["reorder", "next-later", "add-later", "into-now", "out-of-now", "drop"]);
const TOP_KEYS = new Set(ROADMAP_PLAN_KEYS);
const LANE_KEYS = new Set(ROADMAP_LANES);
const DROP_KEYS = new Set(["ref", "why"]);
const FORECAST_KEYS = new Set(["start", "days"]);
const MIRROR_KEYS = new Set(["ref", "outcome"]);
const WAIT_KEYS = new Set(["who", "since", "why"]);
/**
 * Whom an item waits for (`waitsFor`, the owner's ask of 7 Dec: an item that waits for his answer, a pull request he
 * reviews on the forge, is no Now slot's to start). `owner` and `person` are closed words; any other one-line label of
 * at most `ROADMAP_WAIT_WHO_MAX` characters is the flow's own, which only an operator reads.
 */
export const ROADMAP_WAIT_WHO = Object.freeze(["owner", "person"]);
export const ROADMAP_WAIT_WHO_MAX = 40;
/** The most waits one update declares: the roadmap's own item bound (`ROADMAP_ITEMS_MAX`). */
export const ROADMAP_WAITS_MAX = 400;
/** What became of the pinned forge issue the flow mirrors the roadmap to (issue #1254, the Roadmap tab). */
export const ROADMAP_MIRROR_OUTCOMES = Object.freeze(["written", "unchanged", "failed"]);
/** A forge item's reference, as `roadmap-items.mjs` spells one: `github:acme/web#90`, `gitlab:acme/web!3`. */
export const ROADMAP_REF_RE = /^(github|gitlab|forgejo|azure):[^#!\p{Cc}\p{Cf}]{1,250}[#!][1-9][0-9]{0,9}$/u;

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const refuse = (field, rule) => ({ ok: false, reason: ROADMAP_PLAN_INVALID, field, rule });

/** Whether `ref` may not be the mirror: the roadmap holds it, a person pinned it, or the update places it. */
export function mirrorClashes(ref, { current = null, pins = {}, placed = new Set() } = {}) {
	return positionsOf(current).has(ref) || Object.hasOwn(pins ?? {}, ref) || placed.has(ref);
}

/**
 * What an update says of its mirror, read on its own before the judge (`{ ref, outcome }` or null): the flow wrote the
 * issue before the judge ran, so what became of it is kept whatever the update's own outcome. Null for text that is
 * not JSON, an absent or malformed `mirror`, or a ref that may not be the mirror (`mirrorClashes`).
 */
export function mirrorReported(text, { current = null, pins = {} } = {}) {
	let raw;
	try {
		raw = typeof text === "string" && Buffer.byteLength(text, "utf8") <= ROADMAP_PLAN_MAX_BYTES ? JSON.parse(text) : null;
	} catch {
		return null;
	}
	const m = plain(raw) ? raw.mirror : null;
	if (!plain(m) || Object.keys(m).some((k) => !MIRROR_KEYS.has(k)) || !ROADMAP_MIRROR_OUTCOMES.includes(m.outcome)) return null;
	if (m.ref !== null && !(typeof m.ref === "string" && ROADMAP_REF_RE.test(m.ref))) return null;
	const placed = new Set(ROADMAP_LANES.flatMap((lane) => (Array.isArray(raw.lanes?.[lane]) ? raw.lanes[lane] : []).map((e) => (lane === "notPlanned" ? e?.ref : e))));
	if (m.ref !== null && mirrorClashes(m.ref, { current, pins, placed })) return null;
	return { ref: m.ref, outcome: m.outcome };
}

/** A roadmap's id: the first 16 hex digits of sha256 over its canonical JSON. */
export function roadmapId(roadmap) {
	// What a move keeps for its Undo (`shifts`, roadmap-shift.mjs) says nothing of what the roadmap is: one that was moved and put back is the one that was.
	const { shifts: _, ...said } = roadmap;
	return createHash("sha256").update(canonicalJson(said)).digest("hex").slice(0, 16);
}

/** An empty roadmap for `project`. */
export function emptyRoadmap(project) {
	return { version: ROADMAP_VERSION, project, lanes: { now: [], next: [], later: [], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} };
}

/** The lane and position of every reference of a roadmap: `Map(ref -> { lane, index })`. */
export function positionsOf(roadmap) {
	const at = new Map();
	for (const lane of ROADMAP_LANES) {
		(roadmap?.lanes?.[lane] ?? []).forEach((entry, index) => at.set(lane === "notPlanned" ? entry.ref : entry, { lane, index }));
	}
	return at;
}

/** Whether adding the plan's dependencies to the forge's own links closes a cycle. */
function hasCycle(edges) {
	const state = new Map();
	const visit = (node) => {
		if (state.get(node) === 1) return true;
		if (state.get(node) === 2) return false;
		state.set(node, 1);
		for (const next of edges.get(node) ?? []) if (visit(next)) return true;
		state.set(node, 2);
		return false;
	};
	for (const node of edges.keys()) if (visit(node)) return true;
	return false;
}

/**
 * Judge a plan's text against the project's open items: `{ ok: true, plan }` (`plan` canonical: `{ basis, roadmap,
 * goalsProposal, mirror, decisions, forGoal }`, its roadmap holding every reference the plan placed, in order, and `decisions` null where
 * the update says nothing of them; they are kept beside the roadmap and are no part of its id, as is `forGoal`, `{ ref: goal id }`) or `{ ok: false, reason, field, rule }`.
 * `items` are the project's open items (`readRoadmapItems`' `items`, whose `blockedBy` are the forge's own links).
 */
export function parseRoadmapPlan(text, { project, items, current = null, pins = {}, now = null }) {
	if (typeof text !== "string") return refuse("plan", "type");
	if (Buffer.byteLength(text, "utf8") > ROADMAP_PLAN_MAX_BYTES) return refuse("plan", "too-large");
	let raw;
	try {
		raw = JSON.parse(text);
	} catch {
		return refuse("plan", "json");
	}
	if (!plain(raw)) return refuse("plan", "shape");
	if (Object.keys(raw).some((k) => !TOP_KEYS.has(k))) return refuse("plan", "unknown-key");
	if (raw.version !== ROADMAP_VERSION) return refuse("version", raw.version === undefined ? "missing" : "range");
	if (raw.basis !== null && !(typeof raw.basis === "string" && HEX16.test(raw.basis))) return refuse("basis", raw.basis === undefined ? "missing" : "type");
	if (!plain(raw.lanes)) return refuse("lanes", raw.lanes === undefined ? "missing" : "shape");
	if (Object.keys(raw.lanes).some((k) => !LANE_KEYS.has(k))) return refuse("lanes", "unknown-key");
	const open = new Set((Array.isArray(items) ? items : []).map((i) => i.ref));
	const placed = new Set();
	const roadmap = emptyRoadmap(project);
	for (const lane of ROADMAP_LANES) {
		const list = raw.lanes[lane] ?? [];
		if (!Array.isArray(list)) return refuse(`lanes.${lane}`, "type");
		for (const entry of list) {
			const ref = lane === "notPlanned" ? entry?.ref : entry;
			if (lane === "notPlanned") {
				if (!plain(entry)) return refuse("lanes.notPlanned", "shape");
				if (Object.keys(entry).some((k) => !DROP_KEYS.has(k))) return refuse("lanes.notPlanned", "unknown-key");
				if (!oneLine(entry.why, ROADMAP_WHY_MAX)) return refuse("lanes.notPlanned.why", "text");
			}
			if (typeof ref !== "string") return refuse(`lanes.${lane}`, "type");
			if (!open.has(ref)) return refuse(`lanes.${lane}`, "unknown-ref");
			if (placed.has(ref)) return refuse(`lanes.${lane}`, "duplicate-ref");
			placed.add(ref);
			roadmap.lanes[lane].push(lane === "notPlanned" ? { ref, why: entry.why } : ref);
		}
	}
	for (const [field, max] of [["why", ROADMAP_WHY_MAX]]) {
		const map = raw[field] ?? {};
		if (!plain(map)) return refuse(field, "type");
		for (const [ref, value] of Object.entries(map)) {
			if (!placed.has(ref)) return refuse(field, "unknown-ref");
			if (!oneLine(value, max)) return refuse(field, "text");
			roadmap.why[ref] = value;
		}
	}
	const forecast = raw.forecast ?? {};
	if (!plain(forecast)) return refuse("forecast", "type");
	for (const [ref, value] of Object.entries(forecast)) {
		if (!placed.has(ref)) return refuse("forecast", "unknown-ref");
		if (!plain(value) || Object.keys(value).some((k) => !FORECAST_KEYS.has(k))) return refuse("forecast", "unknown-key");
		if (typeof value.start !== "string" || !DATE.test(value.start) || Number.isNaN(Date.parse(`${value.start}T00:00:00Z`))) return refuse("forecast.start", "type");
		if (!Number.isSafeInteger(value.days) || value.days < 1 || value.days > ROADMAP_FORECAST_DAYS_MAX) return refuse("forecast.days", "range");
		roadmap.forecast[ref] = { start: value.start, days: value.days };
	}
	// What an item waits for: only an item the update places on Now, Next or Later (a dropped item waits for nothing), whom
	// for (a closed word or the flow's one-line label), since a day, and why in one line. Kept on the roadmap only when
	// there is one, so a roadmap with no wait keeps the id an earlier release gives it.
	const waits = raw.waitsFor ?? {};
	if (!plain(waits)) return refuse("waitsFor", "type");
	if (Object.keys(waits).length > ROADMAP_WAITS_MAX) return refuse("waitsFor", "range");
	const onLanes = new Set(["now", "next", "later"].flatMap((lane) => roadmap.lanes[lane]));
	for (const [ref, value] of Object.entries(waits)) {
		if (!onLanes.has(ref)) return refuse("waitsFor", "unknown-ref");
		if (!plain(value) || Object.keys(value).some((k) => !WAIT_KEYS.has(k))) return refuse("waitsFor", "unknown-key");
		if (value.who === undefined) return refuse("waitsFor.who", "missing");
		if (!ROADMAP_WAIT_WHO.includes(value.who) && !oneLine(value.who, ROADMAP_WAIT_WHO_MAX)) return refuse("waitsFor.who", "text");
		if (value.since === undefined) return refuse("waitsFor.since", "missing");
		if (typeof value.since !== "string" || !DATE.test(value.since) || Number.isNaN(Date.parse(`${value.since}T00:00:00Z`))) return refuse("waitsFor.since", "type");
		// A day that has not come yet (a day's grace for a flow whose clock is ahead of UTC) waits for nothing.
		if (Number.isFinite(now) && Date.parse(`${value.since}T00:00:00Z`) > now + 86_400_000) return refuse("waitsFor.since", "range");
		if (value.why !== undefined && value.why !== null && !oneLine(value.why, ROADMAP_WHY_MAX)) return refuse("waitsFor.why", "text");
		(roadmap.waitsFor ??= {})[ref] = { who: value.who, since: value.since, ...(typeof value.why === "string" && { why: value.why }) };
	}
	const depends = raw.dependsOn ?? {};
	if (!plain(depends)) return refuse("dependsOn", "type");
	const edges = new Map();
	for (const item of Array.isArray(items) ? items : []) edges.set(item.ref, [...(item.blockedBy ?? []).filter((r) => open.has(r))]);
	for (const [ref, list] of Object.entries(depends)) {
		if (!placed.has(ref)) return refuse("dependsOn", "unknown-ref");
		if (!Array.isArray(list) || list.length > ROADMAP_DEPENDS_MAX) return refuse("dependsOn", "range");
		const seen = new Set();
		for (const on of list) {
			if (typeof on !== "string" || !open.has(on) || on === ref) return refuse("dependsOn", "unknown-ref");
			if (seen.has(on)) return refuse("dependsOn", "duplicate-ref");
			seen.add(on);
		}
		roadmap.dependsOn[ref] = [...list];
		edges.set(ref, [...new Set([...(edges.get(ref) ?? []), ...list])]);
	}
	// The stored dependencies the update does not replace stay (`applyRoadmapPlan` keeps them), so they count too.
	for (const [ref, list] of Object.entries(current?.dependsOn ?? {})) {
		if (Object.hasOwn(depends, ref) || !open.has(ref) || !Array.isArray(list)) continue;
		edges.set(ref, [...new Set([...(edges.get(ref) ?? []), ...list.filter((on) => open.has(on))])]);
	}
	if (hasCycle(edges)) return refuse("dependsOn", "cycle");
	let goalsProposal = null;
	if (raw.goalsProposal !== undefined && raw.goalsProposal !== null) {
		if (typeof raw.goalsProposal !== "string" || raw.goalsProposal.trim() === "" || raw.goalsProposal.length > ROADMAP_GOALS_MAX || /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}]/u.test(raw.goalsProposal.replace(/\n/g, "")) || outOfSight(raw.goalsProposal) !== null) return refuse("goalsProposal", "text");
		goalsProposal = raw.goalsProposal;
	}
	let mirror = null;
	if (raw.mirror !== undefined && raw.mirror !== null) {
		if (!plain(raw.mirror)) return refuse("mirror", "shape");
		if (Object.keys(raw.mirror).some((k) => !MIRROR_KEYS.has(k))) return refuse("mirror", "unknown-key");
		if (!ROADMAP_MIRROR_OUTCOMES.includes(raw.mirror.outcome)) return refuse("mirror.outcome", raw.mirror.outcome === undefined ? "missing" : "range");
		if (raw.mirror.ref !== null && !(typeof raw.mirror.ref === "string" && ROADMAP_REF_RE.test(raw.mirror.ref))) return refuse("mirror.ref", raw.mirror.ref === undefined ? "missing" : "type");
		// The mirror is the roadmap's copy, never an item of it: a ref the roadmap holds, a person pinned, or this update
		// places is refused, or calling an item the mirror would take it off every lane and out of every judgement.
		if (raw.mirror.ref !== null && mirrorClashes(raw.mirror.ref, { current, pins, placed })) return refuse("mirror.ref", "range");
		mirror = { ref: raw.mirror.ref, outcome: raw.mirror.outcome };
	}
	// Which goal a move is for: said in the log beside the move, and it gives no item a goal. An id no goal has is left out by whoever keeps the row.
	const forGoal = raw.forGoal ?? {};
	if (!plain(forGoal)) return refuse("forGoal", "type");
	for (const [ref, id] of Object.entries(forGoal)) {
		if (!placed.has(ref)) return refuse("forGoal", "unknown-ref");
		if (!isGoalId(id)) return refuse("forGoal", "type");
	}
	const asked = parseDecisions(raw.decisions, open);
	if (asked.rule !== undefined) return refuse(asked.field, asked.rule);
	return { ok: true, plan: { basis: raw.basis, roadmap, goalsProposal, mirror, decisions: asked.decisions, forGoal: { ...forGoal } } };
}

/**
 * The ladder after a plan parsed: `null` to go on, or `{ ok: false, reason }`. `current` is the stored roadmap (null for
 * none yet, when the basis must be null too), `lastAt` the epoch ms of the last applied update.
 */
export function roadmapRefusal({ plan, current, lastAt = null, now }) {
	const currentId = current ? roadmapId(current) : null;
	if (plan.basis !== currentId) return { ok: false, reason: ROADMAP_PLAN_STALE };
	if (Number.isFinite(lastAt) && now - lastAt < ROADMAP_MIN_GAP_MS) return { ok: false, reason: ROADMAP_PLAN_TOO_SOON };
	return null;
}

/**
 * What a judged plan changes, and what of it applies alone: `{ roadmap, changes, requests, clamped }`. `current` the
 * stored roadmap (or null), `items` the open items (an item closed since leaves every lane; one the plan does not place
 * stays where it was, a new one going to the end of Later where adding to Later applies alone and on no lane where it
 * does not), `pins` `{ ref: lane }`, `settings` `{ mode, alone,
 * movesPerUpdate, nowLimit }`. Each change is `{ ref, from, to, kind, outcome }`: kind `reorder`, `next-later`, `add-later`,
 * `into-now`, `out-of-now` or `drop`; outcome `applied`, `clamped` (past the moves allowed), `pinned`, `request` or, in
 * advise mode, `proposed`. An item dropped out of Now is `out-of-now`, and applies alone only where `drop` does too. A move into
 * Now that would pass the Now limit is a request with `because: "now-full"`. An item that is being worked is neither dropped nor
 * taken out of Now alone (issue #1363): `settings.working` holds the references with a queued or running job or a question open to
 * a person, and such a change is a request with `because: "in-work"`; where it is no Set the work could not be read, and the
 * request says `work-unread`. A goals proposal is one more request. `settings.mode` `person` is a person applying a
 * proposal: every change applies but a pinned item's, and none is clamped.
 */
export function applyRoadmapPlan({ plan, current, items, pins = {}, settings = {} }) {
	const project = plan.roadmap.project;
	const base = current ?? emptyRoadmap(project);
	const open = new Set((Array.isArray(items) ? items : []).map((i) => i.ref));
	const before = positionsOf(base);
	const proposed = positionsOf(plan.roadmap);
	const alone = new Set(Array.isArray(settings.alone) ? settings.alone : ROADMAP_ALONE);
	const movesMax = Number.isSafeInteger(settings.movesPerUpdate) ? settings.movesPerUpdate : 3;
	const nowMax = Number.isSafeInteger(settings.nowLimit) ? settings.nowLimit : 2;
	// What is worked, an issue through the open pull request that closes it too: that request's job is work on the issue.
	const working = settings.working instanceof Set ? new Set([...settings.working, ...(Array.isArray(items) ? items : []).filter((i) => settings.working.has(i.ref) && Array.isArray(i.closes)).flatMap((i) => i.closes)]) : null;
	const advise = settings.mode === "advise";
	// A person applying a proposal (`roadmap-apply`) decides every change; only an item they pinned stays.
	const person = settings.mode === "person";
	// Where a new item no lane holds goes when nothing places it: Later where adding to Later applies alone (or a person
	// applies), else no lane, so a new item waits for a person as `alone` says.
	const newLane = person || alone.has("add-later") ? "later" : null;
	const changes = [];
	const requests = [];
	const finalLane = new Map();
	let moves = 0;
	let clamped = false;
	const kindOf = (from, to) => {
		if (from === null) return to === "later" ? "add-later" : to === "now" ? "into-now" : to === "notPlanned" ? "drop" : "next-later";
		if (to === "now") return "into-now";
		if (from === "now") return "out-of-now";
		if (to === "notPlanned") return "drop";
		return "next-later";
	};
	const wantOf = (ref) => proposed.get(ref)?.lane ?? null;
	const wasOf = (ref) => before.get(ref)?.lane ?? null;
	const appliesAlone = (kind, to) => alone.has(kind) && (to !== "notPlanned" || alone.has("drop"));
	// How many Now holds as this update goes: its open items, and each one pinned to it. What leaves Now is judged first and
	// what enters it next, in the plan's own order, so a swap fits a full Now and the plan's first goes in first.
	let inNow = [...open].filter((ref) => (Object.hasOwn(pins, ref) ? pins[ref] : wasOf(ref)) === "now").length;
	const turnOf = (ref) => {
		if (!alone.has("into-now") || wantOf(ref) === null || wantOf(ref) === wasOf(ref)) return 2;
		return wasOf(ref) === "now" ? 0 : wantOf(ref) === "now" ? 1 : 2;
	};
	const judged = [...open].map((ref, n) => ({ ref, n, turn: turnOf(ref) })).sort((a, b) => a.turn - b.turn || (a.turn === 1 ? proposed.get(a.ref).index - proposed.get(b.ref).index : a.n - b.n));
	// Why a change the settings allow still waits: Now is at its limit, or the item is being worked, or nobody could read whether it is.
	const heldBy = (ref, kind) => {
		if (kind === "into-now") return inNow >= nowMax ? "now-full" : null;
		if (kind !== "out-of-now" && kind !== "drop") return null;
		return working === null ? "work-unread" : working.has(ref) ? "in-work" : null;
	};
	for (const { ref } of judged) {
		const was = wasOf(ref);
		const want = wantOf(ref);
		if (want === null || want === was) {
			// A pinned item stays in its pin's lane, also when it comes back after a read that missed it.
			finalLane.set(ref, Object.hasOwn(pins, ref) ? pins[ref] : (was ?? newLane));
			continue;
		}
		const kind = kindOf(was, want);
		const change = { ref, from: was, to: want, kind };
		if (Object.hasOwn(pins, ref)) {
			changes.push({ ...change, outcome: "pinned" });
			finalLane.set(ref, pins[ref]);
		} else if (advise) {
			changes.push({ ...change, outcome: "proposed" });
			finalLane.set(ref, was ?? newLane);
		} else if (person) {
			changes.push({ ...change, outcome: "applied" });
			finalLane.set(ref, want);
		} else if (!appliesAlone(kind, want) || heldBy(ref, kind) !== null) {
			const because = appliesAlone(kind, want) ? { because: heldBy(ref, kind) } : null;
			changes.push({ ...change, outcome: "request" });
			// The flow's one line for it (a drop's own reason), so the person settling it reads why it was asked.
			const why = want === "notPlanned" ? plan.roadmap.lanes.notPlanned.find((e) => e.ref === ref)?.why : plan.roadmap.why?.[ref];
			// `from` is where the item is once this update is kept, so a person's Apply finds it there.
			requests.push({ kind, ref, from: was ?? newLane, to: want, ...(typeof why === "string" && { why }), ...because });
			finalLane.set(ref, was ?? newLane);
		} else if (kind !== "add-later" && moves >= movesMax) {
			changes.push({ ...change, outcome: "clamped" });
			clamped = true;
			finalLane.set(ref, was ?? newLane);
		} else {
			// Every item that leaves its lane counts, into Now, out of it and dropped as between Next and Later; a new one joining
			// Later moves nothing.
			if (kind !== "add-later") moves += 1;
			if (kind === "into-now") inNow += 1;
			if (kind === "out-of-now") inNow -= 1;
			changes.push({ ...change, outcome: "applied" });
			finalLane.set(ref, want);
		}
	}
	if (plan.goalsProposal !== null) requests.push({ kind: "goals", text: plan.goalsProposal });
	// Each lane's order: the plan's order for the items it placed there, then the items kept there in their old order; a
	// pinned item keeps its old place. A reorder is applied where the mode lets a reorder apply alone.
	const reorder = person || (!advise && alone.has("reorder"));
	const roadmap = emptyRoadmap(project);
	for (const lane of ROADMAP_LANES) {
		const members = [...finalLane].filter(([, l]) => l === lane).map(([ref]) => ref);
		const pinnedHere = members.filter((ref) => Object.hasOwn(pins, ref) && pins[ref] === lane);
		const free = members.filter((ref) => !pinnedHere.includes(ref));
		const key = (ref) => {
			const p = proposed.get(ref);
			const b = before.get(ref);
			if (reorder && p?.lane === lane) return [0, p.index];
			if (b?.lane === lane) return [1, b.index];
			return [2, p?.index ?? 0];
		};
		free.sort((a, b) => { const ka = key(a); const kb = key(b); return ka[0] - kb[0] || ka[1] - kb[1]; });
		const order = [...free];
		// A pinned item keeps its place among the items that were before it in this lane and still are; a new item, which
		// joins the end, never jumps ahead of it.
		const oldLane = (base.lanes[lane] ?? []).map((e) => (lane === "notPlanned" ? e.ref : e));
		for (const ref of pinnedHere.sort((a, b) => (before.get(a)?.index ?? 0) - (before.get(b)?.index ?? 0))) {
			const ahead = before.get(ref)?.lane === lane ? oldLane.slice(0, before.get(ref).index).filter((r) => order.includes(r)) : order;
			const at = ahead.length === 0 ? 0 : order.indexOf(ahead[ahead.length - 1]) + 1;
			order.splice(Math.min(at, order.length), 0, ref);
		}
		const whyOf = (ref) => plan.roadmap.lanes.notPlanned.find((e) => e.ref === ref)?.why ?? base.lanes.notPlanned.find((e) => e.ref === ref)?.why ?? "no reason given";
		roadmap.lanes[lane] = lane === "notPlanned" ? order.map((ref) => ({ ref, why: whyOf(ref) })) : order;
		if (reorder && lane !== "notPlanned") {
			const was = (base.lanes[lane] ?? []).filter((ref) => order.includes(ref));
			const kept = order.filter((ref) => was.includes(ref));
			if (kept.some((ref, i) => ref !== was[i])) changes.push({ ref: null, from: lane, to: lane, kind: "reorder", outcome: "applied" });
		}
	}
	const keep = (map) => Object.fromEntries(Object.entries(map ?? {}).filter(([ref]) => open.has(ref)));
	roadmap.why = advise ? keep(base.why) : keep({ ...base.why, ...plan.roadmap.why });
	roadmap.forecast = advise ? keep(base.forecast) : keep({ ...base.forecast, ...plan.roadmap.forecast });
	roadmap.dependsOn = advise ? keep(base.dependsOn) : keep({ ...base.dependsOn, ...plan.roadmap.dependsOn });
	// The waits as the update says them for each item it places, a wait it leaves out cleared: whether an item still
	// waits is the flow's word each time, never carried from an update that is gone. An item it does not place keeps
	// its wait. Kept only while one item waits, so a roadmap with none keeps an earlier release's id.
	const placedNow = new Set([...proposed.keys()]);
	const waits = advise ? keep(base.waitsFor) : keep({ ...Object.fromEntries(Object.entries(base.waitsFor ?? {}).filter(([ref]) => !placedNow.has(ref))), ...(plan.roadmap.waitsFor ?? {}) });
	// An item that left Now, Next and Later (dropped, or no lane) waits for nothing.
	const onLanes = new Set(["now", "next", "later"].flatMap((lane) => roadmap.lanes[lane]));
	const held = Object.fromEntries(Object.entries(waits).filter(([ref]) => onLanes.has(ref)));
	if (Object.keys(held).length > 0) roadmap.waitsFor = held;
	return { roadmap, changes, requests, clamped };
}
