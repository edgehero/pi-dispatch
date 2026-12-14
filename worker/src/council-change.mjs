/**
 * What a change of a project's council does to what reaches a person (issue #1242, `DES-COUNCIL-NARROWS-ALONE`): the one
 * judgement behind every way to change one. The fleet chat's narrowing applies at once only where this says `narrows`, and the
 * project's page says in its words what each part of a change does. It reads the settings before and after, never an action's
 * name, a tool's or what anybody said the change is for.
 *
 * NARROWER IS PROVED, EVERYTHING ELSE ASKS. A change narrows where it only sends more to a person: whatever a request asks and
 * however much of the day is spent when it does, what the council could not have settled before cannot be settled after. That is a mode
 * further down `off`, `advise`, `shadow`, `decide`, fewer classes or gates in the mandate, a lower cap on the day or on the minutes. Every
 * member has to agree as it is, so there is no stricter quorum to choose. Anything else is a person's to confirm, also where it
 * looks like less:
 *   - a lower cap on ONE council. Each then takes less of the day, so near its end one more starts: with $2.85 of $3.00 spent a
 *     request comes to a person at $0.30 a council, and at $0.10 it may be settled;
 *   - the members, by any part: one fewer is one fewer that has to agree, and another model or another line it looks for is
 *     another judge. One more has to agree as well and costs more, so it is neither, and asks;
 *   - the rounds: the second costs more, and without it nobody reads the others' reasons;
 *   - the notes, shorter ones too: they are what the members take for the person's own will, and a sentence taken out of them
 *     ("never approve a raise") widens more than any class does;
 *   - the decision model: another one says another class of the same request;
 *   - a field, a word or a value this does not know, so a setting a later release adds asks until somebody has said here what
 *     it does.
 * A change of two parts, one of them narrower, asks.
 */
import { COUNCIL_FIELDS, COUNCIL_MANDATE_CLASSES, COUNCIL_MANDATE_GATES } from "./council-settings.mjs";
import { parseUsdMicros } from "./money.mjs";

/** The modes by how much a council may settle, least first. `decide` is #1241's: known here so that leaving it is narrower. */
export const COUNCIL_MODE_ORDER = Object.freeze(["off", "advise", "shadow", "decide"]);

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** Two settings as JSON keeps them, an absent one read as null: what `storedCouncil` writes and the parser reads back are one. */
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const micros = (v) => { try { return parseUsdMicros(v, "cap"); } catch { return null; } };
/** A number's change: lower narrows, higher widens, and one this cannot read on either side asks. */
const lower = (of) => (from, to) => {
	const [a, b] = [of(from), of(to)];
	if (a === null || b === null) return "asks";
	return b < a ? "narrows" : b > a ? "widens" : null;
};
const money = lower(micros);
/** The cap on one council: lower is no narrowing (above), so it asks. */
const each = (from, to) => { const how = money(from, to); return how === "narrows" ? "asks" : how; };
const minutes = lower((v) => (Number.isSafeInteger(v) && v > 0 ? v : null));
const rank = lower((v) => (COUNCIL_MODE_ORDER.includes(v) ? COUNCIL_MODE_ORDER.indexOf(v) : null));
const asks = () => "asks";

/** What each field's change does. One that is not here asks, whatever is in it (`RULES[field] ?? asks`). */
const RULES = Object.freeze({ mode: rank, maxCostUsd: each, dayUsd: money, maxMinutes: minutes, members: asks, rounds: asks, notes: asks, decisionModel: asks });

/** One list of the mandate: what went out narrows, what came in widens, and a list or a word this does not know asks. */
function listed(field, from, to, known) {
	const [a, b] = [from ?? [], to ?? []];
	if (![a, b].every((list) => Array.isArray(list) && list.every((word) => known.includes(word)))) return same(from, to) ? [] : [{ field, how: "asks", from, to }];
	const out = [...new Set(a)].filter((word) => !b.includes(word));
	const into = [...new Set(b)].filter((word) => !a.includes(word));
	return [...(into.length > 0 ? [{ field, how: "widens", words: into }] : []), ...(out.length > 0 ? [{ field, how: "narrows", words: out }] : [])];
}

function mandate(from, to) {
	if (![from, to].every((v) => v === undefined || (plain(v) && Object.keys(v).every((key) => ["classes", "gates"].includes(key))))) return same(from, to) ? [] : [{ field: "mandate", how: "asks", from, to }];
	return [...listed("mandate.classes", from?.classes, to?.classes, COUNCIL_MANDATE_CLASSES), ...listed("mandate.gates", from?.gates, to?.gates, COUNCIL_MANDATE_GATES)];
}

/**
 * `before` and `after` are councils as the loader reads them (`parseCouncilSettings`), null for a project that has none, which
 * is a council that is off and may decide nothing. Answers `{ verdict, changes }`: `same`, `narrows`, or `asks`, and each part
 * that changed as `{ field, how, from, to }` with `how` one of `narrows`, `widens` and `asks`; a mandate's lists say `words`.
 */
export function councilChange(before, after) {
	const none = { mode: "off" };
	const [from, to] = [before ?? none, after ?? none];
	if (![from, to].every(plain)) return same(before, after) ? { verdict: "same", changes: [] } : { verdict: "asks", changes: [{ field: "council", how: "asks", from, to }] };
	const changes = [];
	const fields = [...COUNCIL_FIELDS, ...new Set([...Object.keys(from), ...Object.keys(to)].filter((key) => !COUNCIL_FIELDS.includes(key)))];
	for (const field of fields) {
		const [a, b] = [from[field], to[field]];
		if (field === "mandate") changes.push(...mandate(a, b));
		else if (!same(a, b)) {
			const how = (Object.hasOwn(RULES, field) ? RULES[field] : asks)(a, b);
			if (how !== null) changes.push({ field, how, from: a ?? null, to: b ?? null });
		}
	}
	return { verdict: changes.length === 0 ? "same" : changes.every((change) => change.how === "narrows") ? "narrows" : "asks", changes };
}
