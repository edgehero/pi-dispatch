/**
 * What one waiting request of a project's roadmap asks, and its id (issue #1242). A request stands in the project's proposal
 * (`applyRoadmapPlan`) with no id of its own, so two things that must mean the same one, its council and the answer a person gave
 * it, name it by a digest of what it would change and of nothing else. The next update asks the same thing again in other
 * words: that is the same request, nobody votes on it twice, and the answer to one is the answer to both. Pure.
 */
import { createHash } from "node:crypto";
import { refParts } from "./roadmap-items.mjs";
import { ROADMAP_LANES } from "./roadmap-plan.mjs";

/** The two answers to every roadmap request, and the keys of its choices. */
export const ROADMAP_ANSWERS = Object.freeze(["apply", "keep"]);
const KINDS = Object.freeze(["into-now", "out-of-now", "drop", "next-later", "add-later", "goals"]);
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const lane = (name) => typeof name === "string" && ROADMAP_LANES.includes(name);

/** A text as a goals request names it: its digest, so no goals are in an id or beside an answer. */
export const goalsDigest = (text) => digest(String(text ?? ""));
/** What `request` would change: `{ kind, ref, from, to }`, `{ kind: "goals", goals }` with a digest, or null for one this does not know. */
export function roadmapAskOf(request) {
	if (request === null || typeof request !== "object" || !KINDS.includes(request.kind)) return null;
	if (request.kind === "goals") return typeof request.text === "string" && request.text.trim() !== "" ? { kind: "goals", goals: goalsDigest(request.text) } : null;
	if (refParts(request.ref) === null || !lane(request.to) || !(request.from === null || lane(request.from))) return null;
	return { kind: request.kind, ref: request.ref, from: request.from, to: request.to };
}
/** The id of what `ask` would change in `project`: 64 hex characters. */
export const roadmapRequestId = (project, ask) => digest(["roadmap", project, ask.kind, ask.ref ?? null, ask.from ?? null, ask.to ?? null, ask.goals ?? null]);

const idsOf = (project, proposal) => new Set((Array.isArray(proposal?.requests) ? proposal.requests : []).map(roadmapAskOf).filter(Boolean).map((ask) => roadmapRequestId(project, ask)));
/** The ids of the requests `before` holds and `after` does not: what a change of the proposal settled. */
export function settledRequests(project, before, after) {
	const left = idsOf(project, after);
	return [...idsOf(project, before)].filter((id) => !left.has(id));
}
