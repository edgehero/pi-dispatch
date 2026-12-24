/**
 * How a council ends (issue #1240, `INT-COUNCIL-RECORD`): the one place an outcome is written from, for the worker that ran it
 * and for a person who takes its request over at the console. Pure over a record, and a compare-and-set on the store.
 *
 * WHO WINS. What a person did is read off the record itself: their decision (`person`), or that they took the request over
 * (`taken`). Either came first if it is there when the votes are counted, whatever the votes say, so a council that finishes at
 * the moment a person presses Decide now is one or the other and never both.
 */
import { councilCounts, countCouncil } from "./council-count.mjs";
import { countCouncilSet } from "./council-set.mjs";

/** The count of a record as it stands: its conditions, outcomes, lean and what it would have settled; of a set (issue #1566) question by question. */
export function councilCounted(record, { stop = null, race = null, votes = record.votes ?? [], classed = record.classed ?? null } = {}) {
	if (Array.isArray(record.questions)) return countCouncilSet(record, { stop, race });
	return countCouncil({
		mode: record.mode, members: record.members.length, rounds: record.rounds, choices: record.request.choices, votes, looks: record.look === true ? record.looks ?? [] : null, classed, mandate: record.mandate, stop, race,
		request: { kind: record.request.kind, gate: record.request.gate, raiseMicros: record.request.raiseMicros, declaredMicros: record.request.declaredMicros, never: record.request.never },
		knows: record.knows,
	});
}

const raceOf = (record, race) => (record.person ? (record.person.ended === "asked-again" ? "request-changed" : "taken-over") : record.taken ? "taken-over" : race ?? null);

/** A record's last write: its end, its count and its outcome. `fields` are what the end adds to it, `at` is now. */
export function councilEnded(record, { stop = null, race = null } = {}, { at, why = null, ...fields }) {
	const next = { ...record, ...fields };
	return { ...next, ...councilCounted(next, { stop, race: raceOf(record, race) }), stop, state: "finished", endedAt: at, why };
}

/**
 * A person takes the request of council `id` over while it waits or votes (issue #1240, Decide now). One that has not started is
 * finished here, free: its job finds that out at pickup. One that votes keeps its votes: this only marks it, whoever asks stops
 * its job by the cancel a person has, and the worker that runs it counts what came in, as advice, under `taken-over`.
 *
 * `{ ok: true, voting, record }`, or why nothing was written: `{ finished: true, record }` for one that finished first,
 * `{ decided: true, record }` where a person took or decided it already, `{ mode, record }` for one in a mode this build does not
 * count (council-count.mjs refuses to guess, so it cannot be ended here), `{ missing: true }`. A client fault throws.
 */
export async function takeCouncilOver({ store, id, now = Date.now }) {
	const got = await store.update(id, (record) => {
		if (record.state === "finished" || record.taken || record.person || !councilCounts(record.mode)) return null;
		const taken = { ...record, taken: { at: now() } };
		return record.state === "voting" ? { record: taken } : { record: councilEnded(taken, { stop: "unasked" }, { at: now(), why: "council-taken-over" }), open: null };
	});
	if (got.ok) return { ok: true, voting: got.record.state === "voting", record: got.record };
	if (got.missing) return { missing: true };
	if (got.record.taken || got.record.person) return { decided: true, record: got.record };
	return got.record.state === "finished" ? { finished: true, record: got.record } : { mode: got.record.mode, record: got.record };
}
