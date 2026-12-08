/**
 * A person's changes to a project's roadmap (issue #1254, the Roadmap tab, `INT-ROADMAP-STATE`): applying an advise-mode
 * proposal, applying or keeping as is one keep-mode request, and moving an item. Each is planned here from what the store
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

/** `roadmap` with `ref` taken out of its lane and put at the end of `lane` (or at `position`). */
export function moveOf(roadmap, ref, lane, { position = null, why = ROADMAP_PERSON_WHY } = {}) {
	const out = { ...roadmap, lanes: {} };
	for (const l of ROADMAP_LANES) out.lanes[l] = (roadmap.lanes?.[l] ?? []).filter((e) => (l === "notPlanned" ? e.ref : e) !== ref);
	const entry = lane === "notPlanned" ? { ref, why } : ref;
	const list = out.lanes[lane];
	const at = Number.isSafeInteger(position) && position >= 0 && position < list.length ? position : list.length;
	out.lanes[lane] = [...list.slice(0, at), entry, ...list.slice(at)];
	// A wait is held only while its item is on Now, Next or Later (`INT-ROADMAP-CONTRACT` `waitsFor`): a drop to Not planned
	// takes it, so a later move back starts with none rather than bringing back the old day.
	if (lane === "notPlanned" && roadmap.waitsFor && Object.hasOwn(roadmap.waitsFor, ref)) {
		const { [ref]: _dropped, ...rest } = roadmap.waitsFor;
		if (Object.keys(rest).length > 0) out.waitsFor = rest;
		else delete out.waitsFor;
	}
	return out;
}

const stored = (current) => (current && !current.corrupt && current.roadmap ? current : null);

/**
 * A person's move of `ref` into `lane`: `{ roadmap, expectedId, change, pinTo }`, `{ unchanged }`, or `{ refusal }`.
 * `current` is the store's `{ id, roadmap }` (or null), `pins` `{ ref: lane }`, `facts` the last read's.
 */
export function planPersonMove({ project, current, facts, pins = {}, ref, lane, position = null, nowLimit = null }) {
	if (!ROADMAP_LANES.includes(lane)) return { refusal: `there is no lane ${String(lane)}; a roadmap's lanes are Now, Next, Later and Not planned` };
	const held = stored(current);
	const base = held?.roadmap ?? emptyRoadmap(project);
	const open = new Set(personItems(facts, base).map((i) => i.ref));
	if (!open.has(ref)) return { refusal: `${ref} is not an open item of ${project} as last read; nothing was changed` };
	const was = positionsOf(base).get(ref) ?? null;
	if (was?.lane === lane && (position === null || position === was.index)) return { unchanged: `${ref} is already in ${laneName(lane)}; nothing was changed` };
	const roadmap = moveOf(base, ref, lane, { position });
	const overNow = lane === "now" && Number.isSafeInteger(nowLimit) && roadmap.lanes.now.length > nowLimit ? roadmap.lanes.now.length : null;
	return {
		roadmap,
		expectedId: held?.id ?? null,
		change: { ref, from: was?.lane ?? null, to: lane, kind: "person-move" },
		pinTo: Object.hasOwn(pins, ref) && pins[ref] !== lane ? lane : null,
		overNow,
	};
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
