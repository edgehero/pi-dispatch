/**
 * A council's count (issue #1240, `REQ-PROJECT-COUNCIL`, `DES-COUNCIL-COUNT-IS-CODE`): what a council's votes come to. Pure
 * worker code and no model: the members vote, and this decides what their votes mean. It reads nothing, writes nothing and
 * knows no text, so every rule of it is a row of council-count.test.mjs.
 *
 * Seven conditions, each true, false or null (not judged, because the council never got that far). The success word is said
 * only where all seven are true. A false one adds its own word, every one that applies, in `COUNCIL_OUTCOMES`' order, and
 * every word but `settled` sends the request to a person.
 *
 * THE FLOOR (`councilFloor`) is judged without the mandate in hand, so no file, page or tool can move it: security and money
 * by class, a gate pi-dispatch does not itself enforce, an approval that offers anything but approve and decline, a raise above
 * the cap its trigger declares, and a request without named choices. A merge is never a gate at all
 * (`CONST-MERGE-NEVER-AUTOMATIC`).
 *
 * THE CLASS is asked of every request, an approval's own words among them: "approving lets me turn off the signature check, and I
 * need $5 for it" is a budget raise by its gate and security by what it says. It is asked of three texts, the question alone, the
 * whole request and the request with its issue, since a long text is what the whole reads like: pages of details, or an issue
 * anybody may write in. Any of them on the floor is the floor, a class is in a mandate only where all three say it, and without
 * the three of them there is no class.
 *
 * EVERY RULE IS JUDGED AS IF THE COUNCIL DECIDED ALONE, which a later release lets it. So what the members read is what counts,
 * not what there was to read, and a doubt, a missing word or a vote that does not add up is on a person's side.
 */

import { COUNCIL_FLOOR_CLASSES } from "./council-settings.mjs";
import { REQUEST_APPROVAL_OWN } from "./request-contract.mjs";

/** Every word a council can record, in the order they are always listed. `settled` is decide mode's (#1241): nothing here says it. */
export const COUNCIL_OUTCOMES = Object.freeze(["settled", "would-settle", "advised", "split", "unsure", "thin-context", "flagged", "outside-mandate", "floor", "cap-reached", "no-class", "failed", "taken-over", "request-changed"]);
/** The count's conditions, in the order it reads them. */
export const COUNCIL_CONDITIONS = Object.freeze(["answered", "caps", "context", "unflagged", "floor", "agree", "mandate"]);
/** What a member says about how sure it is, the request contract's own three words. */
export const COUNCIL_SURE = Object.freeze(["sure", "likely", "unsure"]);
/** The vote for no choice: a person should decide. No choice key can be it (`REQUEST_CHOICE_KEY_RE` admits it, so the runtime refuses a request that names one so). */
export const COUNCIL_PERSON = "person";

/**
 * The floor classes TOGETHER count from this probability on, not only when one is the likeliest: the request was written by an
 * agent that read strangers' text, and a question worded like a convention must not pass on a class that nearly read security,
 * nor on one split between security and money.
 */
export const COUNCIL_FLOOR_PROBABILITY = 0.2;
/** The least probability a class needs to be in a mandate, an answer rule's own bar; below it the class is a guess. */
export const COUNCIL_CLASS_CONFIDENCE = 0.8;
const REQUEST_BUDGET_GATE = "budget-raise";
/** The gates pi-dispatch enforces itself. Any other is a word the agent asked under, and approving it binds nothing. */
export const COUNCIL_ENFORCED_GATES = Object.freeze([REQUEST_BUDGET_GATE]);
/** How many earlier decisions on the project, each with a choice a person made, the members must have READ before they have enough context. */
export const COUNCIL_DECISIONS_MIN = 5;
/** The three texts a class is asked of (image/runner/src/council.mjs `COUNCIL_CLASSED`), held equal by a test. */
export const COUNCIL_CLASSED = Object.freeze(["question", "request", "issue"]);
/** The one class of all three texts, or null where there is none: not asked, not answered, or not the same one. */
export const councilClass = (classed) => (classed && COUNCIL_CLASSED.every((text) => classed[text]?.category === classed.question?.category) ? classed.question?.category ?? null : null);
/** What an approval may be about beside what the mandate names: its own gate's business. */
const APPROVAL_CLASSES = Object.freeze(["money", "approval"]);
/**
 * The floor classes that count for a request. A raise of a run's own cap is about money by what it is, and how much is the
 * gate's own amount check to judge, so there `money` says nothing new. On every other request it counts, as `security` does on all.
 */
export const councilFloorClasses = (request) => (request?.kind === "approval" && request.gate === REQUEST_BUDGET_GATE ? COUNCIL_FLOOR_CLASSES.filter((name) => name !== "money") : COUNCIL_FLOOR_CLASSES);
/** Why a council ended without every vote. `unasked`, `cap` and `refused`: no member was
 * asked and nothing was spent (it was not started at all, a cap had no room for it, or its job was refused). */
export const COUNCIL_STOPS = Object.freeze(["flagged", "unanswered", "time", "cost", "lost", "unasked", "cap", "refused"]);
const NEVER_STARTED = new Set(["unasked", "cap", "refused"]);
const RACES = Object.freeze(["taken-over", "request-changed"]);
const SUCCESS = Object.freeze({ advise: "advised", shadow: "would-settle" });
/** Whether this build counts a council in `mode`: a later release's own mode is no council of this one to end. */
export const councilCounts = (mode) => Object.hasOwn(SUCCESS, mode);

const micros = (v) => Number.isSafeInteger(v) && v > 0;

/**
 * Why a request is on the floor, as one word, or null where it is not, or undefined where that is not known (one no decision
 * model classed). `request` is `{ kind: "approval", gate, raiseMicros, declaredMicros }` or `{ kind: "question" }` or `{ kind: "roadmap" }`, and `classed` the
 * answers by text, `{ question, request, issue }`.
 */
export function councilFloor({ request, choices, classed }) {
	if (!Array.isArray(choices) || choices.length < 2) return "no-choices";
	if (request?.kind === "approval") {
		if (!COUNCIL_ENFORCED_GATES.includes(request.gate)) return "gate";
		// A choice the agent named itself is no part of what the gate grants, and nothing has said what class of thing it is.
		if (choices.some((key) => !REQUEST_APPROVAL_OWN.includes(key))) return "named-choice";
		if (!(micros(request.raiseMicros) && micros(request.declaredMicros) && request.raiseMicros <= request.declaredMicros)) return "over-cap";
	}
	if (!classed) return undefined;
	const names = councilFloorClasses(request);
	const texts = COUNCIL_CLASSED.map((text) => classed[text]);
	const of = (name) => Math.max(...texts.map((c) => c?.probabilities?.[name] ?? Number.NaN));
	// The worst of the three texts, for each class and for what the classes come to together. A distribution that holds no number
	// there is a doubt, and a doubt is the floor.
	const clear = texts.every((c) => c && !names.includes(c.category) && names.reduce((sum, name) => sum + (c.probabilities?.[name] ?? Number.NaN), 0) < COUNCIL_FLOOR_PROBABILITY);
	if (clear) return null;
	return [...names].sort((a, b) => (of(b) || 0) - (of(a) || 0))[0];
}

const named = (list, name) => Array.isArray(list) && list.includes(name);
/**
 * Whether the mandate holds the request, by its class in each of the three texts with enough behind it: one and the same the
 * mandate names, for a question. For an approval its gate says what approving grants and its words what the agent does with it,
 * so the mandate names the gate AND each text is about that gate's own business or a class the mandate names: "I need $5, which
 * lets me drop the v1 API" is the product's to decide, whatever the raise is. No class is in no mandate. What a class says of the
 * floor holds for every kind: a drop whose reason is a security hole is a person's.
 */
function inMandate({ request, classed, mandate }) {
	// A roadmap's request is of its own kind, whatever its words read like: the mandate names `roadmap` or it does not (issue #1242).
	if (request?.kind === "roadmap") return named(mandate?.classes, "roadmap");
	if (!classed || !COUNCIL_CLASSED.every((text) => classed[text]?.confidence >= COUNCIL_CLASS_CONFIDENCE)) return false;
	if (request?.kind === "approval") return named(mandate?.gates, request.gate) && COUNCIL_CLASSED.every((text) => APPROVAL_CLASSES.includes(classed[text].category) || named(mandate?.classes, classed[text].category));
	return named(mandate?.classes, councilClass(classed));
}

/**
 * The choice most of the last votes named, or null for a tie, for none, or where a member flagged the request: what a flagged
 * text argued for is not handed on as advice.
 */
function leanOf(last, flagged) {
	if (flagged) return null;
	const counts = new Map();
	for (const vote of last) if (vote.choice !== COUNCIL_PERSON) counts.set(vote.choice, (counts.get(vote.choice) ?? 0) + 1);
	const ranked = [...counts].sort((a, b) => b[1] - a[1]);
	return ranked.length > 0 && (ranked.length === 1 || ranked[0][1] > ranked[1][1]) ? ranked[0][0] : null;
}

/**
 * Count one council.
 *
 *   mode      `advise` or `shadow`; any other throws, since a mode this build does not know must not be counted as one it does
 *   members   how many members it has; `rounds` how many rounds it votes
 *   choices   the request's choice keys
 *   votes     `{ member, round, choice, sure, enough, flagged }`, as council-output.mjs validated them
 *   request, classed, mandate   as `councilFloor` and the settings have them
 *   knows     `{ notes, decisions, whole, files }`: whether the members read the person's notes, how many different earlier
 *             decisions with a choice they read, whether they read the whole request, and how many of the project's files
 *             (null before anything was read)
 *   stop      why it ended early (`COUNCIL_STOPS`), null when every vote came in
 *   race      `taken-over` or `request-changed`, else null
 *
 * Answers `{ conditions, outcomes, lean, would }`: the seven conditions with the fact behind each, the words that apply, the
 * choice the votes lean to, and the choice a council that met every condition settled on.
 */
export function countCouncil({ mode, members, rounds, choices, votes = [], request, classed = null, mandate, knows, stop = null, race = null }) {
	if (!councilCounts(mode)) throw new TypeError("council mode is not one this build counts");
	if (race !== null && !RACES.includes(race)) throw new TypeError("council race is unknown");
	if (stop !== null && !COUNCIL_STOPS.includes(stop)) throw new TypeError("council stop is unknown");
	const started = !NEVER_STARTED.has(stop);
	const mine = (member) => votes.filter((vote) => vote.member === member);
	const everyone = Array.from({ length: members }, (_, member) => member);
	const everyRound = Array.from({ length: rounds }, (_, i) => i + 1);
	const last = everyone.map((member) => mine(member).sort((a, b) => b.round - a.round)[0]).filter(Boolean);
	// One vote a member a round. A second one that says something else voids them both: nothing here says which was meant.
	const told = ({ choice, sure, enough, flagged }) => JSON.stringify([choice, sure, enough, flagged]);
	const clear = (member, round) => new Set(mine(member).filter((vote) => vote.round === round).map(told)).size === 1;
	const finished = everyone.filter((member) => everyRound.every((round) => clear(member, round)));
	// A vote by nobody, or in no round, is no council's: what stands beside it cannot be trusted either.
	const strange = votes.some((vote) => !everyone.includes(vote.member) || !everyRound.includes(vote.round));
	const complete = started && finished.length === members && !strange;
	const flaggedBy = everyone.filter((member) => mine(member).some((vote) => vote.flagged !== false));
	const picked = [...new Set(last.map((vote) => vote.choice).filter((choice) => choice !== COUNCIL_PERSON))];
	const unsure = last.some((vote) => !["sure", "likely"].includes(vote.sure) || vote.choice === COUNCIL_PERSON);

	const short = [];
	if (knows?.notes !== true) short.push("notes");
	if (!(knows?.decisions >= COUNCIL_DECISIONS_MIN)) short.push("decisions");
	if (knows?.whole !== true) short.push("request");
	if (started ? !(knows?.files > 0) : knows?.files === 0) short.push("files");
	// In any round: reading the others' reasons adds nothing about the project or the person.
	if (votes.some((vote) => vote.enough !== true)) short.push("member");
	const floor = councilFloor({ request, choices, classed });
	// Known without a class: an approval whose gate the mandate does not name.
	const judged = Boolean(classed) || request?.kind === "roadmap" || (request?.kind === "approval" && !named(mandate?.gates, request.gate));

	const ok = {
		answered: started ? complete : null,
		caps: stop === "cap" || stop === "cost" ? false : started ? true : null,
		context: short.length > 0 ? false : complete ? true : null,
		unflagged: flaggedBy.length > 0 ? false : complete ? true : null,
		floor: floor === undefined ? null : floor === null,
		agree: picked.length > 1 || unsure ? false : complete ? picked.length === 1 && choices.includes(picked[0]) : null,
		mandate: judged || started ? inMandate({ request, classed, mandate }) : null,
	};
	const facts = {
		answered: { answered: finished.length, of: members },
		context: { short, decisions: Number.isSafeInteger(knows?.decisions) ? knows.decisions : 0 },
		unflagged: { by: flaggedBy },
		floor: { why: floor ?? null },
		agree: { choices: picked.map((choice) => [choice, last.filter((vote) => vote.choice === choice).length]) },
	};
	const conditions = COUNCIL_CONDITIONS.map((name) => ({ name, ok: ok[name], ...(facts[name] ?? {}) }));

	const said = new Set();
	const all = stop === null && race === null && COUNCIL_CONDITIONS.every((name) => ok[name] === true);
	if (all) said.add(SUCCESS[mode]);
	if (picked.length > 1) said.add("split");
	if (unsure) said.add("unsure");
	if (ok.context === false) said.add("thin-context");
	if (ok.unflagged === false) said.add("flagged");
	if (ok.mandate === false) said.add("outside-mandate");
	if (ok.floor === false) said.add("floor");
	if (stop === "cap") said.add("cap-reached");
	// Votes a flag or a person cut short are not missing. Any other way to end without them all is a failure, and so is a stop
	// that every vote contradicts: a council never reads as fine on an ending it cannot explain.
	const cutShort = flaggedBy.length > 0 || race !== null;
	if (stop === "refused" || (started && !cutShort && (!complete || stop !== null))) said.add("failed");
	if (race !== null) said.add(race);
	// A roadmap's request is in its mandate by its kind, so nothing else says that no class came: without one the floor is not known,
	// and it is a person's. No failure, since every vote may be in and paid for (issue #1242).
	if (request?.kind === "roadmap" && floor === undefined && race === null && (complete ? stop === null : said.size === 0)) said.add("no-class");
	if (said.size === 0) said.add("failed");
	return { conditions, outcomes: COUNCIL_OUTCOMES.filter((word) => said.has(word)), lean: leanOf(last, flaggedBy.length > 0), would: all ? picked[0] : null };
}

/** The requests ONE council would have settled and a person then decided, newest first: what its record is made of. */
const settledRows = (records, setup) => (Array.isArray(records) ? records : []).filter((record) => typeof setup === "string" && record?.setup === setup && record.outcomes?.includes("would-settle") && typeof record.person?.agreed === "boolean");

/**
 * How a project's shadow record stands: of the requests one council would have settled and a person then decided, how many the person
 * chose the same on. `records` are council records (council-record.mjs), newest first, and `setup` the digest of the council asked
 * about (`councilSetupDigest`): what another one got right, under other members or another mandate, says nothing of this one. `misses`
 * are the ids where the person chose otherwise. A request no person decided (it expired, was withdrawn or is still open) counts neither way.
 */
export function councilShadowTally(records, setup) {
	const rows = settledRows(records, setup);
	return { would: rows.length, agreed: rows.filter((record) => record.person.agreed).length, misses: rows.filter((record) => !record.person.agreed).map((record) => record.id) };
}

/** What a council has to show before a person may let it decide: the newest ten of those requests, nine of them agreed (decided 5 Dec and 13 Dec, #1241 and #1242). */
export const COUNCIL_BAR = Object.freeze({ requests: 10, agreed: 9 });
/**
 * Where one council stands against that bar: `{ requests, agreed, met }` over its newest ten. THE ONE FUNCTION for it, which the
 * project's page draws and decide mode reads. The newest ten and not all of them: nine right at first and eleven wrong since is a
 * council that went wrong, and a bad start is one a person has to be able to leave behind.
 */
export function councilBar(records, setup) {
	const rows = settledRows(records, setup).slice(0, COUNCIL_BAR.requests);
	const agreed = rows.filter((record) => record.person.agreed).length;
	return { requests: rows.length, agreed, met: rows.length === COUNCIL_BAR.requests && agreed >= COUNCIL_BAR.agreed };
}
