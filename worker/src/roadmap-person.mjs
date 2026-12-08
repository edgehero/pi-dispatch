/**
 * A person's changes to a project's roadmap (issue #1254, the Roadmap tab, `INT-ROADMAP-STATE`): applying an advise-mode
 * proposal, applying or keeping as is one keep-mode request, moving an item or several to a place in a lane, and putting
 * moved items back where they were (issue #1294, the board's Undo). Each is planned here from what the store
 * holds now and written through the store's one write (`roadmap-store.mjs`: the lock, the audit row first, the compare
 * and set), so the console's preview and its confirm judge the same way, and a roadmap that moved between the two is
 * refused (`stale`), never overwritten.
 *
 * WHAT A PERSON MAY DO. Every change the flow may only request: into or out of Now, a drop, a move past the update's
 * limit. A pin is still the last word: a request about a pinned item is refused until its pin comes off, and a person's
 * own move of a pinned item takes its pin with it. The goals stay the person's, written in projects.json, never here.
 *
 * JUDGED AGAINST the last read's facts (`roadmap:<p>:items`), completed as the collector completes an incomplete read
 * (`itemsToJudge`): an item the roadmap holds and the read missed is still open. A change names an item only if it is open.
 * Every refusal is a sentence that names references and lanes, never the flow's words.
 */
import { itemsToJudge } from "./roadmap-collect.mjs";
import { ROADMAP_LANES, applyRoadmapPlan, emptyRoadmap, positionsOf, roadmapId } from "./roadmap-plan.mjs";

/** The reason a person's drop into Not planned carries when the request held none. */
export const ROADMAP_PERSON_WHY = "moved here by a person";
/** How each lane is named in a sentence. */
export const ROADMAP_LANE_NAMES = Object.freeze({ now: "Now", next: "Next", later: "Later", notPlanned: "Not planned" });

const laneName = (lane) => (lane === null || lane === undefined ? "no lane" : (ROADMAP_LANE_NAMES[lane] ?? String(lane)));

/** The open items a person's change is judged against: the last read's facts, or none read (every stored item kept). */
export function personItems(facts, current) {
	const read = facts && !facts.corrupt && Array.isArray(facts.items) ? facts : { cut: true, items: [], repos: [] };
	return itemsToJudge(read, current);
}

/** `roadmap` with `ref` taken out of its lane and put at the end of `lane` (or at `position`, from 0). */
export function moveOf(roadmap, ref, lane, { position = null, why = ROADMAP_PERSON_WHY } = {}) {
	return placedOf(roadmap, [{ ref, lane, index: position }], { why });
}

/**
 * `roadmap` with each of `places` (`{ ref, lane, index }`) applied, issue #1294: every item they name taken out of the
 * lane that holds it first, then each put, in the order given, at its `index` of its lane (from 0, counted with every
 * named item out; null or past the end for the end), or left off the lanes for a lane of null. Taking them all out
 * first is what puts several back where each was: one at a time, an item still at its new place shifts the index of the
 * next, and a lane [a, b, c, d, e] that became [d, b, a, c, e] came back as [b, a, c, d, e].
 */
export function placedOf(roadmap, places, { why = ROADMAP_PERSON_WHY } = {}) {
	const named = new Set(places.map((p) => p.ref));
	const out = { ...roadmap, lanes: {} };
	for (const l of ROADMAP_LANES) out.lanes[l] = (roadmap.lanes?.[l] ?? []).filter((e) => !named.has(l === "notPlanned" ? e.ref : e));
	for (const { ref, lane, index } of places) {
		if (lane === null) continue;
		const list = out.lanes[lane];
		const at = Number.isSafeInteger(index) && index >= 0 && index < list.length ? index : list.length;
		out.lanes[lane] = [...list.slice(0, at), lane === "notPlanned" ? { ref, why } : ref, ...list.slice(at)];
	}
	// A wait is held only while its item is on Now, Next or Later (`INT-ROADMAP-CONTRACT` `waitsFor`): a drop to Not planned,
	// or a move off the lanes, takes it, so a later move back starts with none rather than bringing back the old day.
	const gone = places.filter((p) => p.lane === "notPlanned" || p.lane === null).map((p) => p.ref).filter((r) => roadmap.waitsFor && Object.hasOwn(roadmap.waitsFor, r));
	if (gone.length > 0) {
		const rest = Object.fromEntries(Object.entries(roadmap.waitsFor).filter(([r]) => !gone.includes(r)));
		if (Object.keys(rest).length > 0) out.waitsFor = rest;
		else delete out.waitsFor;
	}
	return out;
}

const stored = (current) => (current && !current.corrupt && current.roadmap ? current : null);
/** A lane's references in order (Not planned's entries are `{ ref, why }`). */
const refsIn = (roadmap, lane) => (roadmap.lanes?.[lane] ?? []).map((e) => (lane === "notPlanned" ? e.ref : e));
const sameLanes = (a, b) => ROADMAP_LANES.every((l) => refsIn(a, l).join("\n") === refsIn(b, l).join("\n"));
const namedOf = (refs) => (refs.length === 1 ? refs[0] : `${refs.length} items`);

/**
 * The plan of a person's change that puts each of `places` (`{ ref, lane, index }`, already in the order they go in) where
 * it says: `{ roadmap, expectedId, change, changes, pinMoves, overNow }`, `{ unchanged }` (with `unchanged` the
 * sentence for a change that leaves every lane as it is), or `{ refusal }`. Shared by a move and by putting items back.
 */
function planPlaces({ project, current, facts, pins, places, nowLimit, unchanged }) {
	const held = stored(current);
	const base = held?.roadmap ?? emptyRoadmap(project);
	const open = new Set(personItems(facts, base).map((i) => i.ref));
	const closed = places.find((p) => !open.has(p.ref));
	if (closed) return { refusal: `${closed.ref} is not an open item of ${project} as last read; nothing was changed` };
	const roadmap = placedOf(base, places);
	if (sameLanes(roadmap, base)) return { unchanged };
	const was = positionsOf(base);
	const now = positionsOf(roadmap);
	// Each item's place before and after, from 1 (null off the lanes): the Undo puts it back where it was.
	const changes = places.map(({ ref, lane }) => ({ ref, from: was.get(ref)?.lane ?? null, fromAt: was.has(ref) ? was.get(ref).index + 1 : null, to: lane, toAt: now.has(ref) ? now.get(ref).index + 1 : null }));
	// Past the limit only when the move fills Now beyond it: a reorder inside a Now already over it passes nothing.
	const before = refsIn(base, "now").length;
	const after = refsIn(roadmap, "now").length;
	const overNow = Number.isSafeInteger(nowLimit) && after > nowLimit && after > before ? after : null;
	// A person's own move of a pinned item takes its pin with it, and off the lanes takes it off (a pin is a lane's).
	const pinMoves = changes.filter((c) => Object.hasOwn(pins, c.ref) && pins[c.ref] !== c.to).map((c) => ({ ref: c.ref, to: c.to }));
	return { roadmap, expectedId: held?.id ?? null, change: { ref: changes[0].ref, from: changes[0].from, to: changes[0].to, kind: "person-move" }, changes, pinMoves, overNow };
}

/** The most items one person's move takes at once (the board's picked items, the fleet chat's `refs`). */
export const ROADMAP_PERSON_REFS_MAX = 20;

/** Every item named once, at most `ROADMAP_PERSON_REFS_MAX`: the refusal of a list that is not, or null. */
function refsRefusal(refs) {
	if (!Array.isArray(refs) || refs.length === 0 || refs.length > ROADMAP_PERSON_REFS_MAX) return `a move names one item, or up to ${ROADMAP_PERSON_REFS_MAX} at once; nothing was changed`;
	if (new Set(refs).size !== refs.length) return "a move names each item once; nothing was changed";
	return null;
}

/**
 * A person's move of one item, or several together (issue #1294), into `lane`, or off the lanes for a lane of null (the
 * Undo of a move of an item no lane held): `{ roadmap, expectedId, change, changes, pinMoves, overNow }`, `{ unchanged }`,
 * or `{ refusal }`. `refs` the items in the order they are to stand (`ref` for one); where in the lane, at most one of
 * `position` (from 1, counted with the moved items out, as an edit's is), `above` or `below` an item the lane holds that
 * is not moved, else its end, where an item the lane already holds stays where it is. `current` is the store's
 * `{ id, roadmap }` (or null), `pins` `{ ref: lane }`, `facts` the last read's. Every item must be open as last read.
 * `overNow` is how many Now would then hold when the move fills it past `nowLimit`, else null.
 */
export function planPersonMove({ project, current, facts, pins = {}, ref = null, refs = null, lane, position = null, above = null, below = null, nowLimit = null }) {
	if (lane !== null && !ROADMAP_LANES.includes(lane)) return { refusal: `there is no lane ${String(lane)}; a roadmap's lanes are Now, Next, Later and Not planned` };
	const list = refs ?? (ref === null ? [] : [ref]);
	const bad = refsRefusal(list);
	if (bad) return { refusal: bad };
	const places = [position, above, below].filter((x) => x !== null && x !== undefined);
	if (places.length > 1) return { refusal: "say where in the lane once: a position, above an item or below one; nothing was changed" };
	if (lane === null && places.length > 0) return { refusal: "an item off the lanes has no place in one; nothing was changed" };
	if (position !== null && (!Number.isSafeInteger(position) || position < 1)) return { refusal: "a position counts from 1; nothing was changed" };
	const held = stored(current);
	const base = held?.roadmap ?? emptyRoadmap(project);
	let index = null;
	if (lane !== null) {
		const rest = refsIn(base, lane).filter((r) => !list.includes(r));
		const anchor = above ?? below;
		if (anchor !== null) {
			if (list.includes(anchor)) return { refusal: `${anchor} is one of the items moved, so nothing can go ${above !== null ? "above" : "below"} it; nothing was changed` };
			const at = rest.indexOf(anchor);
			if (at < 0) return { refusal: `${anchor} is not in ${laneName(lane)}, so nothing can go ${above !== null ? "above" : "below"} it there; nothing was changed` };
			index = above !== null ? at : at + 1;
		} else if (position !== null) index = position - 1;
	}
	// No place named and every item already in the lane: each stays where it is, as moving to a lane always did.
	const was = positionsOf(base);
	const already = list.every((r) => (was.get(r)?.lane ?? null) === lane);
	if (index === null && already) return { unchanged: lane === null ? `${namedOf(list)} ${list.length === 1 ? "is" : "are"} on no lane already; nothing was changed` : `${namedOf(list)} ${list.length === 1 ? "is" : "are"} already in ${laneName(lane)}; nothing was changed` };
	// With no place named, an item already in the lane stays where it is (as moving one item to its own lane always did);
	// the others go to the end, in the order given.
	const moving = index === null ? list.filter((r) => (was.get(r)?.lane ?? null) !== lane) : list;
	return planPlaces({ project, current, facts, pins, places: moving.map((r, n) => ({ ref: r, lane, index: index === null ? null : index + n })), nowLimit, unchanged: `${namedOf(list)} ${list.length === 1 ? "is" : "are"} already there; nothing was changed` });
}

/**
 * Put items back where they were (issue #1294, the Undo of a move of several, whose items may have come from several
 * lanes): each of `places` (`{ ref, lane, position }`, `position` from 1 or null for the end, `lane` null for off the
 * lanes) judged as a move. Every item is taken out first, then each put back lane by lane from its lowest position up,
 * so each lands where it was while the rest of its lane is as it was. The same answer as `planPersonMove`.
 */
export function planPersonPlaces({ project, current, facts, pins = {}, places, nowLimit = null }) {
	const bad = refsRefusal(Array.isArray(places) ? places.map((p) => p?.ref ?? null) : null);
	if (bad) return { refusal: bad };
	for (const p of places) {
		if (p === null || typeof p !== "object") return { refusal: "each place is an item, its lane and its position; nothing was changed" };
		if (p.lane !== null && !ROADMAP_LANES.includes(p.lane)) return { refusal: `there is no lane ${String(p.lane)}; a roadmap's lanes are Now, Next, Later and Not planned` };
		if (p.position !== null && p.position !== undefined && (p.lane === null || !Number.isSafeInteger(p.position) || p.position < 1)) return { refusal: "a place's position counts from 1, in a lane; nothing was changed" };
	}
	const rank = (p) => (Number.isSafeInteger(p.position) ? p.position : Infinity);
	const ordered = places.map((p, n) => ({ ...p, n })).sort((a, b) => String(a.lane).localeCompare(String(b.lane)) || rank(a) - rank(b) || a.n - b.n);
	return planPlaces({ project, current, facts, pins, places: ordered.map((p) => ({ ref: p.ref, lane: p.lane, index: Number.isSafeInteger(p.position) ? p.position - 1 : null })), nowLimit, unchanged: `${namedOf(places.map((p) => p.ref))} ${places.length === 1 ? "is" : "are"} already there; nothing was changed` });
}

/**
 * Apply an advise-mode proposal whole: `{ roadmap, expectedId, changes }` or `{ refusal }`. A proposal made on another
 * roadmap than the one in force is refused: the next update proposes again, from the roadmap as it is.
 */
export function planProposalApply({ project, current, proposal, facts, pins = {} }) {
	if (!proposal || proposal.corrupt) return { refusal: `${project} has no proposal to apply; nothing was changed` };
	if (!proposal.roadmap) return { refusal: "this update applied what it could and left requests only; settle them one by one" };
	const held = stored(current);
	const currentId = held ? roadmapId(held.roadmap) : null;
	if ((proposal.basis ?? null) !== currentId) return { refusal: `the roadmap changed since this proposal was made (on ${proposal.basis ?? "no roadmap"}, the roadmap is now ${currentId ?? "none"}); nothing was applied, and the next update proposes again` };
	const items = personItems(facts, held?.roadmap ?? null);
	const out = applyRoadmapPlan({ plan: { roadmap: proposal.roadmap, goalsProposal: null }, current: held?.roadmap ?? null, items, pins, settings: { mode: "person" } });
	return { roadmap: out.roadmap, expectedId: held?.id ?? null, changes: out.changes };
}

/**
 * Apply one keep-mode request (`proposal.requests[index]`): `{ roadmap, expectedId, change }`, `{ goals }` for a goals
 * request (the console writes it to projects.json), or `{ refusal }`. Judged against the roadmap as it is now: an item
 * that moved since the request, closed, or is pinned is refused with what to do.
 */
export function planRequestApply({ project, current, proposal, index, facts, pins = {} }) {
	const requests = Array.isArray(proposal?.requests) ? proposal.requests : [];
	const request = Number.isSafeInteger(index) && index >= 0 ? requests[index] : undefined;
	if (!request) return { refusal: `there is no request ${Number.isSafeInteger(index) ? index + 1 : String(index)} (${project} has ${requests.length}); nothing was changed` };
	if (request.kind === "goals") return typeof request.text === "string" ? { goals: request.text } : { refusal: "this goals request holds no text; nothing was changed" };
	const held = stored(current);
	const base = held?.roadmap ?? emptyRoadmap(project);
	const ref = request.ref;
	if (Object.hasOwn(pins, ref)) return { refusal: `${ref} is pinned to ${laneName(pins[ref])}; take its pin off first, then apply this request` };
	const open = new Set(personItems(facts, base).map((i) => i.ref));
	if (!open.has(ref)) return { refusal: `${ref} is no longer an open item of ${project} as last read; nothing was applied` };
	const was = positionsOf(base).get(ref)?.lane ?? null;
	if (was !== (request.from ?? null)) return { refusal: `${ref} has moved since this request (it is in ${laneName(was)}, and the request was made with it in ${laneName(request.from)}); nothing was applied` };
	if (!ROADMAP_LANES.includes(request.to)) return { refusal: `this request names no lane to move ${ref} to; nothing was changed` };
	const roadmap = moveOf(base, ref, request.to, { why: typeof request.why === "string" ? request.why : ROADMAP_PERSON_WHY });
	return { roadmap, expectedId: held?.id ?? null, change: { ref, from: was, to: request.to, kind: request.kind } };
}

/** The proposal without request `index`: null when nothing of it is left to settle. */
export function withoutRequest(proposal, index) {
	if (!proposal || proposal.corrupt) return null;
	const requests = (Array.isArray(proposal.requests) ? proposal.requests : []).filter((_, i) => i !== index);
	if (requests.length === 0 && !proposal.roadmap) return null;
	return { ...proposal, requests, changes: (Array.isArray(proposal.changes) ? proposal.changes : []).filter((c) => c.outcome !== "request" || requests.some((r) => r.ref === c.ref)) };
}
