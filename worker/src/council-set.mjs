/**
 * A council's record of a set of questions (issues #1241 and #1566, `INT-COUNCIL-RECORD`): several questions a person answers together, each voted on,
 * counted and judged by itself. Pure, and a leaf: the worker counts through it and the console draws through it, so neither has a second idea of a set.
 *
 * ONE QUESTION IS ONE SMALL COUNCIL. `councilPart` is the record with one question's own choices, class, looks, votes and count in the places a
 * single request has them, so the count, the floor and every page's words read it as they read any other. What is one for the whole set stays one: its
 * members, its job and its cost, what they knew, a flag, a person who was first, and the settle.
 *
 * SETTLED WHOLE OR NOT AT ALL. The set would be settled only where every question of it would. One that is short of anything, or that the members are never
 * asked about, leaves the whole set to its person with the votes on the others as advice, and the set's outcomes are then all that any question is short of.
 */
import { COUNCIL_CONDITIONS, COUNCIL_OUTCOMES, countCouncil, SUCCESS } from "./council-count.mjs";

/** The version of a set's record. An earlier release reads a single request's alone (`COUNCIL_RECORD_VERSION`), and says of this one that a later one wrote it. */
export const COUNCIL_SET_VERSION = 2;

/** The record of a set as its question `q` (a row of `record.questions`) alone. */
export const councilPart = (record, q) => {
	const { questions: _questions, ...rest } = record;
	return {
		...rest, question: q.key, vote: q.vote === true, request: { ...record.request, choices: q.choices, never: record.request.never ?? q.never ?? undefined },
		read: record.read ? { ...record.read, classed: q.classable ?? record.read.classed } : null, asked: q.asked, classed: q.classed, looks: q.looks, votes: q.votes,
		conditions: q.conditions, outcomes: q.outcomes, lean: q.lean, would: q.would, person: record.person ? { ...record.person, choice: q.chose?.choice ?? null, agreed: q.chose?.agreed ?? null } : null,
	};
};
/** Every question of the set as such a record, in the set's order, or null for a council of a single request. */
export const councilParts = (record) => (Array.isArray(record?.questions) ? record.questions.map((q) => councilPart(record, q)) : null);

/** The labels of a council's private half, by a choice's key and, for a set, its question's: null for one it does not hold. */
export const labelsOf = (text) => (key, question) => (question === undefined ? text?.choices : text?.questions?.find((q) => q.key === question)?.choices)?.find((c) => c.key === key)?.label ?? null;
const all = (list) => (list.includes(false) ? false : list.includes(null) || list.length === 0 ? null : true);
/** One condition over every question: held where each of them holds it, and its fact is all that is short of it. */
function together(name, rows) {
	const got = rows.map((row) => row.conditions.find((c) => c.name === name));
	const facts = {
		answered: () => ({ answered: Math.min(...got.map((c) => c.answered)), of: got[0].of }),
		context: () => ({ short: [...new Set(got.flatMap((c) => c.short))], decisions: got[0].decisions }),
		unflagged: () => ({ by: [...new Set(got.flatMap((c) => c.by))] }),
		floor: () => ({ why: got.find((c) => c.ok === false)?.why ?? null }),
		agree: () => ({ choices: [] }),
	};
	return { name, ok: all(got.map((c) => c.ok)), ...(facts[name]?.() ?? {}) };
}

/** The count of a set's record as it stands, as `countCouncil` answers one: with `questions`, each row with its own, and no lean and no choice of the whole. */
export function countCouncilSet(record, { stop = null, race = null } = {}) {
	const { request } = record;
	const rows = record.questions.map((q) => {
		const about = { kind: request.kind, gate: request.gate, never: request.never ?? q.never ?? undefined };
		// No member was asked about it, however the votes on the others ended: what is said of it is why it is a person's.
		const own = q.vote ? { votes: q.votes ?? [], looks: record.look === true ? q.looks ?? [] : null, classed: q.classed ?? null, stop } : { votes: [], looks: null, classed: null, stop: "unasked" };
		return { ...q, ...countCouncil({ mode: record.mode, members: record.members.length, rounds: record.rounds, choices: q.choices, request: about, mandate: record.mandate, knows: record.knows, race, ...own }) };
	});
	const asked = rows.filter((q) => q.vote);
	const said = new Set(rows.flatMap((q) => q.outcomes));
	if (!rows.every((q) => q.outcomes.length === 1 && q.outcomes[0] === SUCCESS[record.mode])) said.delete(SUCCESS[record.mode]);
	return {
		conditions: COUNCIL_CONDITIONS.map((name) => together(name, name === "floor" || asked.length === 0 ? rows : asked)),
		outcomes: COUNCIL_OUTCOMES.filter((word) => said.has(word)), lean: null, would: null, questions: rows,
	};
}
