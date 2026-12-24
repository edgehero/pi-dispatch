/**
 * The bounds of what a council reads (issue #1240, `council-context.mjs`), and which earlier decisions count as one: what the
 * console needs of them too, to say what a vote can cost and how many decisions there are. A leaf with no import, so that the
 * console's bundle takes neither the worker's processor nor a model provider's SDK with them.
 */

/** The most the members' data may hold, the earlier decisions with it, and the most of it the request may take. */
export const COUNCIL_CONTEXT_MAX_BYTES = 20 * 1024;
export const COUNCIL_REQUEST_MAX_BYTES = 10 * 1024;
/**
 * The room kept for earlier decisions, and the most one of them takes, so that five always fit. Which ones go in is the
 * runner's to say, once the request has its class (image/runner/src/council.mjs, its numbers held equal by a test).
 */
export const COUNCIL_EARLIER_BYTES = 3 * 1024;
export const COUNCIL_EARLIER_ROW_BYTES = Math.floor((COUNCIL_EARLIER_BYTES - 2) / 5) - 1;
/**
 * The longest question a class is asked of, in characters, and the longest its choices may be together, labels and effects. The
 * question alone is what keeps a class from being diluted by all that stands around it, so it must not be long enough to
 * dilute itself: 400 characters of padding inside a question of 600 turned a security request into a convention (issue #1241), where
 * the classifier weighs words. It is one bound for every mode, so that a shadow record measures the very council that would decide.
 */
export const COUNCIL_QUESTION_MAX = 300;
/** Each other source's own share. */
export const COUNCIL_SHARE = Object.freeze({ item: 6 * 1024, "AGENTS.md": 4 * 1024, standing: 3 * 1024, "README.md": 2 * 1024 });
/** The most the decision model is handed in one call: the whole request and the whole issue, or nothing. */
export const COUNCIL_CLASS_MAX_BYTES = COUNCIL_REQUEST_MAX_BYTES + COUNCIL_SHARE.item + 1024;

/**
 * A person's earlier decisions with each question once, its newest answer: an agent that asked the same thing five times and was
 * told the same five times has learned one thing. A question is the same by its words and its gate, whatever run asked it.
 */
export function distinctDecisions(decisions) {
	const seen = new Set();
	return decisions.filter((d) => {
		if (d?.by !== "person") return false;
		const asked = JSON.stringify([d.kind ?? null, d.gate ?? null, String(d.ask ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()]);
		return !seen.has(asked) && seen.add(asked);
	});
}

/**
 * How many different requests those decisions with a choice were made on, which is what the bar of a council counts: a set's questions (issue #1566)
 * were answered in one go, about one piece of work, so they are one (`set`, the council of that set).
 */
export function requestsDecided(decisions) {
	const chose = distinctDecisions(decisions).filter((d) => d.choice !== null);
	return chose.filter((d) => !d.set).length + new Set(chose.filter((d) => d.set).map((d) => d.set)).size;
}
