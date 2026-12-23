// Issue #1240: the requests a council is asked about, as their stores hand them out, and the votes as the runner writes them.
import { createHash } from "node:crypto";
import { ANSWER_CLASSIFICATIONS } from "../../src/answerer.mjs";

export const NOW = Date.UTC(2026, 11, 13, 10, 0, 0);
export const hex = (text) => createHash("sha256").update(String(text)).digest("hex");

/** A question with named choices as its store hands it out, and an approval under the one gate pi-dispatch enforces. */
export const question = (over = {}) => ({ version: 2, id: hex("q"), state: "open", generation: 1, kind: "github", repo: "acme/api", target: { type: "issue", number: 131 }, flow: "triage", key: "limits", cue: "decision", options: "choice", mode: "fresh", choices: [{ key: "per-key", label: "Per API key" }, { key: "per-account", label: "Per account" }], text: "Per API key, or per account?", askedRunId: "gh-2f6a", askedAt: NOW - 5000, expiresAt: NOW + 1e9, triggerIndex: 2, configDigest: hex("trigger"), ...over });
export const approval = (over = {}) => ({ version: 1, requestId: hex("a"), state: "pending", runId: "gh-77", kind: "github", repo: "acme/billing", target: { type: "issue", number: 261 }, action: "budget-raise", summary: "The suite needs a second pass.", createdAt: NOW - 5000, resumeJob: { gates: ["budget-raise"], gateBudgetRaiseUsd: "5.00", maxCostUsd: "2.00" }, ...over });

/** One answer of the decision model, and the three texts of a request answered alike, as the runner writes them. */
export const oneClass = (category = "convention", confidence = 0.92) => ({ category, confidence, probabilities: { ...Object.fromEntries(ANSWER_CLASSIFICATIONS.map((name) => [name, (1 - confidence) / (ANSWER_CLASSIFICATIONS.length - 1)])), [category]: confidence } });
export const convention = (...as) => ({ question: oneClass(...as), request: oneClass(...as), issue: oneClass(...as) });
/** What each member said the request is before it voted (issue #1241): a change of code, in English, that leans on nothing. */
export const lookedAt = (members = 2, over = {}) => Array.from({ length: members }, (_, member) => ({ member, act: "code", besides: [], language: "en", refers: 0, found: 0, costMicros: 4000, ms: 900, ...over }));
/** The runner's result for `votes`, each `[choice, over]`, in the order it asks. */
export function outputOf(votes, { members = 2, stop = null, classed = convention(), looks = votes.length > 0 ? lookedAt(members) : [], earlier = 5 } = {}) {
	return { version: 1, stop, classed, looks, earlier, votes: votes.map(([choice, over = {}], i) => ({ member: i % members, round: Math.floor(i / members) + 1, choice, sure: "likely", enough: true, flagged: false, reason: `Why ${i}.`, costMicros: 9000, ms: 1200, ...over })) };
}
export const agreed = (choice = "per-key") => [[choice], [choice], [choice], [choice]];

/** Two questions of a set (issue #1566), each with choices, as a run asks them. */
export const SET = [{ key: "limit", name: "Limit", question: "Per API key, or per account?", choices: [{ key: "per-key", label: "Per API key", undo: "Another key." }, { key: "per-account", label: "Per account" }], suggested: "per-account" }, { key: "start", name: "Start", question: "Release the change at once, or bit by bit?", choices: [{ key: "now", label: "At once" }, { key: "gradual", label: "Bit by bit" }] }];
/**
 * The runner's result on the set `questions` for `votes`, a list a call of the choice on each question asked, null for one nobody votes on. `row` changes what
 * the members say of one question, `(call, question) => over`, and `call` a whole vote.
 */
export function setOutputOf(votes, questions, { members = 2, stop = null, classed = () => convention(), look = () => ({}), row = () => ({}), call = () => ({}), earlier = 5 } = {}) {
	const asked = questions.flatMap((q, at) => (votes[0]?.[at] == null ? [] : [{ key: q.key, at }]));
	return {
		version: 2, stop, earlier, classed: asked.map(({ at }) => classed(at)),
		looks: votes.length === 0 ? [] : Array.from({ length: members }, (_, member) => ({ member, questions: asked.map(({ key, at }) => ({ key, act: "code", besides: [], language: "en", refers: 0, found: 0, ...look(at, member) })), costMicros: 4000, ms: 900 })),
		votes: votes.map((picks, i) => ({ member: i % members, round: Math.floor(i / members) + 1, flagged: false, questions: asked.map(({ key, at }) => ({ key, choice: picks[at], sure: "likely", enough: true, reason: `Why ${key} ${i}.`, ...row(i, at) })), costMicros: 9000, ms: 1200, ...call(i) })),
	};
}
