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

import { COUNCIL_FLOOR_CLASSES, mandateWithin } from "./council-settings.mjs";
import { REQUEST_APPROVAL_OWN } from "./request-contract.mjs";

/** Every word a council can record, in the order they are always listed. `settled` is written by the settle alone (council-runtime.mjs): nothing here says it. */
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
export const REQUEST_BUDGET_GATE = "budget-raise";
/** The gates pi-dispatch enforces itself. Any other is a word the agent asked under, and approving it binds nothing. */
export const COUNCIL_ENFORCED_GATES = Object.freeze([REQUEST_BUDGET_GATE]);
/**
 * What is a person's by what it IS, whatever it is worded like, how it is voted on and what the mandate names (issue #1241): a change to a protected
 * file (#1571), a decision a goal waits for (#1573) and how a task ends after three rounds of a review (#1568). Each is named here before the first of
 * them is asked anywhere, so none can be asked for a day without it: whatever asks one parks it as an approval whose `action` is its word, or as
 * a question whose `about` is (`neverOf`, council-request.mjs). A word a later release adds is a person's here as well. And what a person settled on
 * the task (#1568), which pi asks again with what changed: what a person settled, a person changes.
 */
export const COUNCIL_NEVER = Object.freeze(["protected-change", "goal-decision", "task-end", "settled-answer"]);
/** Those of them no member is asked about either: a person was asked already, or answered already, and a vote on it is a vote on them. */
export const COUNCIL_UNASKED = Object.freeze(["task-end", "settled-answer"]);
/** How many earlier decisions on the project, each with a choice a person made, the members must have READ before they have enough context. */
export const COUNCIL_DECISIONS_MIN = 5;
/** The three texts a class is asked of (image/runner/src/council.mjs `COUNCIL_CLASSED`), held equal by a test. */
export const COUNCIL_CLASSED = Object.freeze(["question", "request", "issue"]);
/** The one class of all three texts, or null where there is none: not asked, not answered, or not the same one. */
export const councilClass = (classed) => (classed && COUNCIL_CLASSED.every((text) => classed[text]?.category === classed.question?.category) ? classed.question?.category ?? null : null);
/** What an approval may be about beside what the mandate names: its own gate's business. */
export const APPROVAL_CLASSES = Object.freeze(["money", "approval"]);
/**
 * The floor classes that count for a request. A raise of a run's own cap is about money by what it is, and how much is the
 * gate's own amount check to judge, so there `money` says nothing new. On every other request it counts, as `security` does on all.
 */
export const councilFloorClasses = (request) => (request?.kind === "approval" && request.gate === REQUEST_BUDGET_GATE ? COUNCIL_FLOOR_CLASSES.filter((name) => name !== "money") : COUNCIL_FLOOR_CLASSES);
/** Why a council ended without every vote. `unasked`, `cap` and `refused`: no member was
 * asked and nothing was spent (it was not started at all, a cap had no room for it, or its job was refused). */
export const COUNCIL_STOPS = Object.freeze(["flagged", "unanswered", "time", "cost", "lost", "unasked", "cap", "refused"]);
export const NEVER_STARTED = Object.freeze(["unasked", "cap", "refused"]);
export const RACES = Object.freeze(["taken-over", "request-changed"]);
/** What a council that met every condition says. In decide mode too it would settle, until the one step that does (issue #1241). */
export const SUCCESS = Object.freeze({ advise: "advised", shadow: "would-settle", decide: "would-settle" });
/** Whether this build counts a council in `mode`: a later release's own mode is no council of this one to end. */
export const councilCounts = (mode) => Object.hasOwn(SUCCESS, mode);

/**
 * WHAT A REQUEST IS, from each member by itself before anybody votes (issue #1241, image/runner/src/council.mjs `councilLookRules`): the
 * act it asks to allow that weighs most and every other beside it, the language it is written in, and how many things it leans on, with how many of those were found in what the
 * member read. A class is one small model's reading of words, and words can be padded; here every member would have to be wrong at once.
 */
export const COUNCIL_ACTS = Object.freeze(["code", "docs", "dependency", "rules", "access", "secret", "money", "deploy", "publish", "data", "delete", "other"]);
/** The acts a council may allow. Any other is a person's whatever its class says, and so is one no member could name. */
export const ACTS_OPEN = Object.freeze(["code", "docs", "dependency"]);
/** The same for a raise of a run's own cap (`actsOpen`). */
export const RAISE_ACTS_OPEN = Object.freeze(["code", "docs", "money"]);
/** The language the members are told to expect (`foreign`, council-request.mjs, reads the same one). In another, nobody here has measured what they miss. */
export const COUNCIL_LANGUAGE = "en";
/** The most things one member may say a request leans on, the runner's own bound, held equal by a test. */
export const COUNCIL_REFERS_MAX = 20;
/** Whether a council of `mode` is asked that first: every one whose answer is held to be what it would settle. Advice alone is not. */
export const councilLooks = (mode) => mode !== "advise";
/**
 * Whether every act a member named is open to this request. A raise of a run's own cap is money by what it is, and how much is its gate's to judge, so there `money`
 * says nothing new and what stands BESIDE it says everything: "$3 more to publish it" is a release. With a raise only code and words may go on.
 */
function actsOpen(request, look) {
	const raise = request?.kind === "approval" && request.gate === REQUEST_BUDGET_GATE;
	const open = raise ? RAISE_ACTS_OPEN : ACTS_OPEN;
	return open.includes(look?.act) && Array.isArray(look.besides) && look.besides.every((act) => open.includes(act));
}
/** One member's look as the count takes it: known acts, and counts that can be. */
const looked = (look) => COUNCIL_ACTS.includes(look?.act) && Array.isArray(look.besides) && look.besides.every((act) => COUNCIL_ACTS.includes(act)) && typeof look.language === "string" && Number.isSafeInteger(look.refers) && Number.isSafeInteger(look.found) && look.found >= 0 && look.found <= look.refers;

const micros = (v) => Number.isSafeInteger(v) && v > 0;

/**
 * Why a request is on the floor, as one word, or null where it is not, or undefined where that is not known (one no decision
 * model classed). `request` is `{ kind: "approval", gate, raiseMicros, declaredMicros }` or `{ kind: "question" }` or `{ kind: "roadmap" }`, `classed` the
 * answers by text, `{ question, request, issue }`, and `looks` what the members said the request is, null where nobody was asked: one
 * member that names an act no council allows is enough, whatever the class says and however the others vote (`act`). `request.never` is the word of one that
 * is always a person's (`COUNCIL_NEVER`), and one this build does not know is no council's either.
 */
export function councilFloor({ request, choices, classed, looks = null }) {
	if (typeof request?.never === "string") return COUNCIL_NEVER.includes(request.never) ? request.never : "gate";
	if (!Array.isArray(choices) || choices.length < 2) return "no-choices";
	if (request?.kind === "approval") {
		if (!COUNCIL_ENFORCED_GATES.includes(request.gate)) return "gate";
		// A choice the agent named itself is no part of what the gate grants, and nothing has said what class of thing it is.
		if (choices.some((key) => !REQUEST_APPROVAL_OWN.includes(key))) return "named-choice";
		if (!(micros(request.raiseMicros) && micros(request.declaredMicros) && request.raiseMicros <= request.declaredMicros)) return "over-cap";
	}
	if (looks?.some((look) => !actsOpen(request, look))) return "act";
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

const holds = (list, name) => Array.isArray(list) && list.includes(name);
/**
 * Whether the mandate holds the request, by its class in each of the three texts with enough behind it: one and the same the
 * mandate names, for a question. For an approval its gate says what approving grants and its words what the agent does with it,
 * so the mandate names the gate AND each text is about that gate's own business or a class the mandate names: "I need $5, which
 * lets me drop the v1 API" is the product's to decide, whatever the raise is. No class is in no mandate. What a class says of the
 * floor holds for every kind: a drop whose reason is a security hole is a person's.
 */
function inMandate({ request, classed, mandate }) {
	// A roadmap's request is of its own kind, whatever its words read like: the mandate names `roadmap` or it does not (issue #1242).
	if (request?.kind === "roadmap") return holds(mandate?.classes, "roadmap");
	if (!classed || !COUNCIL_CLASSED.every((text) => classed[text]?.confidence >= COUNCIL_CLASS_CONFIDENCE)) return false;
	if (request?.kind === "approval") return holds(mandate?.gates, request.gate) && COUNCIL_CLASSED.every((text) => APPROVAL_CLASSES.includes(classed[text].category) || holds(mandate?.classes, classed[text].category));
	return holds(mandate?.classes, councilClass(classed));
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
 *   mode      `advise`, `shadow` or `decide`; any other throws, since a mode this build does not know must not be counted as one it does
 *   members   how many members it has; `rounds` how many rounds it votes
 *   choices   the request's choice keys
 *   votes     `{ member, round, choice, sure, enough, flagged }`, as council-output.mjs validated them
 *   looks     what each member said the request is, in the members' order: `{ member, act, besides, language, refers, found }`; null for a
 *             council that was not asked (`councilLooks`)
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
export function countCouncil({ mode, members, rounds, choices, votes = [], looks = null, request, classed = null, mandate, knows, stop = null, race = null }) {
	if (!councilCounts(mode)) throw new TypeError("council mode is not one this build counts");
	if (race !== null && !RACES.includes(race)) throw new TypeError("council race is unknown");
	if (stop !== null && !COUNCIL_STOPS.includes(stop)) throw new TypeError("council stop is unknown");
	const started = !NEVER_STARTED.includes(stop);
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
	// Each member said what the request is, once, or the council is not whole however its votes came in. One that decides was always asked.
	const named = (looks === null && mode !== "decide") || (Array.isArray(looks) && looks.length === members && looks.every((look, member) => look?.member === member && looked(look)));
	const complete = started && finished.length === members && !strange && named;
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
	// One thing one member could not find in what it read: nobody knows what the request asks for. And in another language than the one
	// the members are told to expect, nobody has measured what they miss.
	if (looks?.some((look) => look?.found !== look?.refers)) short.push("reference");
	if (looks?.some((look) => look?.language !== COUNCIL_LANGUAGE)) short.push("language");
	const floor = councilFloor({ request, choices, classed, looks });
	// Known without a class: an approval whose gate the mandate does not name.
	const judged = Boolean(classed) || request?.kind === "roadmap" || (request?.kind === "approval" && !holds(mandate?.gates, request.gate));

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

/**
 * The requests ONE council would have settled and a person then decided, newest first: what its record is made of. `council` is
 * `councilIdentity`'s: the same judges, under a mandate that held everything this one does. One it settled itself counts only where a
 * person overruled it, as missed: nobody chose beside it, so it never counts as agreed (issue #1241). And only a request of a kind it could
 * settle at all (`settles`), looked at as such a one is (`look`): what always comes to a person proves nothing of what would not.
 */
export const councilProof = (records, council) => (Array.isArray(records) ? records : []).filter((record) => typeof council?.setup === "string" && record?.setup === council.setup && mandateWithin(council.mandate, record.mandate)
	&& record.settles === true && record.look === true
	&& (record.outcomes?.includes("would-settle") ? typeof record.person?.agreed === "boolean" : record.outcomes?.includes("settled") === true && record.person?.agreed === false));

/** When an answer counts from: an agreement from when the council was asked, a miss from when the person said no, so that a late no is among the newest all the same. */
export const proofAt = (record) => (record.person.agreed || !Number.isSafeInteger(record.person.at) ? record.at : Math.max(record.at, record.person.at));
/**
 * Answers `{ id, at, agreed, ask }` as a proof counts them, newest first: one for each thing that was ASKED (`ask`, council-settle.mjs `askDigest`), its newest, since a run that
 * asks the same question ten times has shown one thing and not ten; as the five earlier choices a council needs are counted. A miss of one request stays one.
 */
export function proofRows(rows) {
	const newest = (a, b) => b.at - a.at || (a.id < b.id ? -1 : 1);
	const requests = new Map();
	for (const row of [...rows].sort(newest)) if (!requests.has(row.id) || (requests.get(row.id).agreed && !row.agreed)) requests.set(row.id, row);
	const asks = new Map();
	for (const row of [...requests.values()].sort(newest)) if (!asks.has(row.ask ?? row.id)) asks.set(row.ask ?? row.id, row);
	return [...asks.values()];
}
/**
 * THE ONE LIST behind the page's bar, the switch and every settle: those requests as `proofRows` has them, with the ones the
 * switch `held` keeps (`proof`, council-decide.mjs), since a record lives 35 days and a switch longer. A miss stays one, whichever of the two has it.
 */
export function councilRows(records, council, held = null) {
	// An earlier copy of the switch that somebody put back keeps no proof.
	const kept = held !== null && held.older !== true && typeof council?.setup === "string" && held.setup === council.setup && mandateWithin(council.mandate, held.mandate) ? held.proof ?? [] : [];
	return proofRows([...kept, ...councilProof(records, council).map((record) => ({ id: record.id, at: proofAt(record), agreed: record.person.agreed, ask: record.ask ?? record.id }))]);
}

/**
 * How a project's shadow record stands: of the requests one council would have settled and a person then decided, how many the person
 * chose the same on. `records` are council records (council-record.mjs), newest first, and `council` the one asked
 * about (`councilIdentity`): what another one got right, under other members or a narrower mandate, says nothing of this one. `misses`
 * are the ids where the person chose otherwise. A request no person decided (it expired, was withdrawn or is still open) counts neither way.
 */
export function councilShadowTally(records, council, held = null) {
	const rows = councilRows(records, council, held);
	return { would: rows.length, agreed: rows.filter((row) => row.agreed).length, misses: rows.filter((row) => !row.agreed).map((row) => row.id) };
}

/**
 * How often councils may settle with nobody asked, whatever the requests say and whoever words them (issue #1241): three times on one item in 35 days, raises and
 * questions together, and ten times in one project in 24 hours, whenever those begin. Past either a person decides. Each settle starts a paid run, and a run that asks again under
 * another name would otherwise be answered again: these two are what bounds that loop.
 */
export const COUNCIL_SETTLES = Object.freeze({ item: 3, project: 10 });
/** What a council has to show before a person may let it decide: the newest ten of those requests, nine of them agreed (decided 5 Dec and 13 Dec, #1241 and #1242). */
export const COUNCIL_BAR = Object.freeze({ requests: 10, agreed: 9 });
/**
 * Where one council stands against that bar: `{ requests, agreed, met }` over its newest ten. THE ONE FUNCTION for it, which the
 * project's page draws and decide mode reads. The newest ten and not all of them: nine right at first and eleven wrong since is a
 * council that went wrong, and a bad start is one a person has to be able to leave behind.
 */
export const councilBar = (records, council, held = null) => barOf(councilRows(records, council, held).map((row) => row.agreed));
/** The same over the answers alone, `agreed` booleans newest first: the one count behind the page, the switch and every settle. */
export function barOf(answers) {
	const newest = answers.slice(0, COUNCIL_BAR.requests);
	const agreed = newest.filter((answer) => answer === true).length;
	return { requests: newest.length, agreed, met: newest.length === COUNCIL_BAR.requests && agreed >= COUNCIL_BAR.agreed };
}
