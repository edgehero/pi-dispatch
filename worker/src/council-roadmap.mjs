/**
 * A project's roadmap requests as its council reads them (issue #1242, the owner's decision of 6 December): what a roadmap update
 * may not change alone, a move into or out of Now, a drop, a lane its settings do not leave to it, new goals. They wait in the
 * project's proposal (roadmap-store.mjs) until a person applies one or keeps the roadmap as it is. Where the council's mandate
 * names `roadmap` they go to it first, with the roadmap run as the run that asked, by the id `roadmap-request.mjs` gives each.
 *
 * WHAT BECAME OF ONE is what the store kept when it was settled (`answers`): a person's `apply` or `keep`. One that is gone with no
 * such word was the next update's to drop, an agent's, or settled by an older console: nobody is said to have chosen, which
 * counts neither for the council nor against it. An item a person moved by hand to where the request asked was applied as well.
 */
import { memberRepo, refParts } from "./roadmap-items.mjs";
import { ROADMAP_LANE_NAMES } from "./roadmap-person.mjs";
import { goalsDigest, roadmapAskOf, roadmapRequestId } from "./roadmap-request.mjs";

/** The most requests of one update that go to a council. The rest wait for their person, as all of them do. */
export const COUNCIL_ROADMAP_MAX = 10;
const lane = (name) => ROADMAP_LANE_NAMES[name] ?? "no lane";

/** The question, its two answers and the flow's reason, in fixed words around what the update wrote. */
function wordsOf(request, goalsNow) {
	if (request.kind === "goals") {
		return {
			ask: "Change the goals of this project's roadmap to the new ones here?",
			choices: [{ key: "apply", label: "Take the new goals", effect: "every later update steers by them" }, { key: "keep", label: "Keep the goals as they are", effect: null }],
			fields: { summary: request.text, details: [{ title: "The goals now", body: typeof goalsNow === "string" && goalsNow !== "" ? goalsNow : "None are set." }] },
		};
	}
	const [from, to] = [lane(request.from), lane(request.to)];
	const drop = request.to === "notPlanned";
	return {
		ask: drop ? "Drop this item from the roadmap, to Not planned?" : request.from === null ? `Put this item on the roadmap, in ${to}?` : `Move this item from ${from} to ${to}?`,
		choices: [
			{ key: "apply", label: drop ? "Drop it" : `Move it to ${to}`, effect: request.to === "now" ? "it is worked on next" : drop ? "nobody works on it" : null },
			{ key: "keep", label: request.from === null ? "Leave it off the roadmap" : `Keep it in ${from}`, effect: null },
		],
		fields: typeof request.why === "string" && request.why.trim() !== "" ? { summary: request.why } : {},
	};
}

/**
 * A waiting request as a council sees it, in `councilRequestOf`'s shape (council-request.mjs), or null for one no council reads.
 * `raw` is `makeRoadmapRequests`' answer. A goals request is about no item: its repository is the project's first on a forge,
 * whose files the members read, and the goals of a project without one are its person's alone.
 */
export function councilRoadmapRequestOf(raw) {
	if (raw?.state !== "open" || !raw.source) return null;
	const { ask, choices, fields } = wordsOf(raw.request, raw.goalsNow);
	return { images: 0, pointersHeld: 0, kind: "roadmap", id: raw.id, generation: 0, runId: raw.runId, item: raw.ask.ref ?? null, source: raw.source, gate: null, raiseMicros: null, choices, ask, fields, at: raw.at };
}

/** What became of one, in `councilRequestOutcome`'s shape: null while it waits. */
export function councilRoadmapOutcome(raw) {
	if (raw?.state === "open") return null;
	return raw?.state === "settled" ? { person: { choice: raw.choice, said: "", who: null, at: raw.at } } : { ended: "withdrawn", at: null };
}

/**
 * The reader, over the roadmap store and the live projects. `waiting(project)` answers the requests that wait, each as `read` does;
 * `read(project, { id, ask, at })` one of them: `{ state: "open", ... }`, `{ state: "settled", choice, at }` once a person chose, or
 * `{ state: "gone" }`. Throws where the store does not answer, or holds what cannot be read.
 */
export function makeRoadmapRequests({ store, projects, redact = (text) => text }) {
	const entryOf = (project) => (projects() ?? []).find((p) => p?.id === project) ?? null;
	const kept = (project) => { const roadmap = entryOf(project)?.roadmap; return roadmap && roadmap.mode !== "off" ? roadmap : null; };
	async function open(project) {
		const [proposal, facts] = await Promise.all([store.proposal(project), store.items(project)]);
		if (proposal?.corrupt) throw new Error("the roadmap's proposal could not be read");
		const home = (entryOf(project)?.members ?? []).map(memberRepo).find(Boolean) ?? null;
		const at = Date.parse(proposal?.at ?? "");
		return (Array.isArray(proposal?.requests) ? proposal.requests : []).flatMap((request) => {
			const ask = roadmapAskOf(request);
			if (ask === null) return [];
			const parts = ask.kind === "goals" ? null : refParts(ask.ref);
			// On a forge whose issues and pull requests share their numbers, the last read says which of the two it is.
			const pull = parts !== null && (parts.pull || (Array.isArray(facts?.items) ? facts.items : []).find((i) => i?.ref === ask.ref)?.kind === "pr");
			const source = parts === null ? home : { kind: parts.kind, repo: parts.path, target: { type: pull ? "pull_request" : "issue", number: parts.number } };
			const clean = { ...request, ...(typeof request.why === "string" ? { why: redact(request.why) } : {}), ...(typeof request.text === "string" ? { text: redact(request.text) } : {}) };
			return [{ state: "open", id: roadmapRequestId(project, ask), ask, request: clean, goalsNow: kept(project)?.goals ?? null, source, runId: typeof proposal.jobId === "string" ? proposal.jobId : null, at: Number.isFinite(at) ? at : 0 }];
		});
	}
	return {
		async waiting(project) {
			return kept(project) === null ? [] : open(project);
		},
		async read(project, { id, ask = null, at = 0 }) {
			const roadmap = kept(project);
			if (roadmap === null || ask === null) return { state: "gone" };
			// New goals are taken by saving them, and the request that offered them then waits for nothing.
			if (ask.kind === "goals" && typeof roadmap.goals === "string" && goalsDigest(roadmap.goals) === ask.goals) return { state: "settled", choice: "apply", at: null };
			const waits = (await open(project)).find((r) => r.id === id);
			if (waits) return waits;
			const [answers, log] = await Promise.all([store.answers(project), store.log(project)]);
			const answer = answers.find((a) => a.id === id && a.at >= at);
			if (answer) return answer.by === "person" ? { state: "settled", choice: answer.choice, at: answer.at } : { state: "gone" };
			const moved = ask.kind === "goals" ? undefined : log.find((row) => row.writer?.kind === "person" && Date.parse(row.at ?? "") >= at && [row, ...(Array.isArray(row.changes) ? row.changes : [])].some((c) => c?.ref === ask.ref && c.to === ask.to));
			return moved ? { state: "settled", choice: "apply", at: Date.parse(moved.at) } : { state: "gone" };
		},
	};
}
