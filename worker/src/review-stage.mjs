/**
 * A review after the checks, on any automation (issue #1310, `REQ-DELEGATED-MERGE` "the review", `INT-TRIGGERS-FILE-CONTRACT`
 * `run.review`): the merge grant's second agent, asked by an automation that holds no grant. Pure and fs-free: the loader
 * imports it, so the receiver and the console judge the field by the same rule.
 *
 *   "run": { "kind": "github", "flow": "fix", "review": { "flow": "review", "maxCostUsd": "0.30", "pool": "reviewers" } }
 *
 * ONE REVIEW A HEAD, AFTER ITS CHECKS. It runs the grant's review container on all four forges (merge-review.mjs): the pull
 * request's head read only beside its base, the `flow` skill from the default branch, no token, the automation's model. The
 * gate's own look (merge-gate.mjs `checkStage`) asks for it once the head's checks passed, seen the same at two looks, or
 * once a head with no checks at all stayed the same for two looks, so a red build buys no review.
 *
 * UNDER A GRANT THE TWO ARE ONE. A grant names its review in `run.mergeGrant.review`, and `run.review` is refused beside a
 * grant: the gate asks the grant's after the checks too, and a second field for the same review would let the two disagree.
 * The work record holds either's verdict the same way, and a rejection goes back to the job as a follow-up (cause `review`)
 * where the automation's follow-ups are on.
 *
 * WHAT IT FOUND is the one text of an agent's the review keeps: at most 10 findings, each a key (`[a-z0-9-]`, 40 characters)
 * and one line (300 characters), written by the job image's `merge_verdict` where it declares `reviewFindings`. An older image
 * records the word alone, which is never a rejection with findings, so nothing is sent back for it. The record keeps how many
 * and their signature (`reviewSignature`, the sha256 of the sorted keys); the keys and lines are kept apart, for operators
 * alone (work-record.mjs `workFindingsKey`).
 *
 * AGAINST THE FINISH LINE (issue #1568, REQ-FINISH-LINE). Where the task has one, Done means, each finding says which of its lines is not
 * true, or that it breaks something, or touches security or safety; whatever else the review found is `outside`, becomes an issue of its
 * own (found-issues.mjs) and is in no verdict, no signature and no follow-up. So the bar stays where a person left it.
 *
 * A TEST NOBODY RAN (issue #1573) is told apart by a closed word of the review's, on an image that declares `reviewMissingTest`, and never
 * read out of a sentence. One the `pipeline` can run is a finding like any other: it is counted, signed and sent back to the job as a round.
 * One only a `person` can do is nothing pi can fix: it is in no count, no signature and no follow-up (`yours`), and once nothing else holds
 * the change back it is asked for as a To do (review-todo.mjs). Until a person says it is done it is open on the task, whatever a later review
 * says, and no grant merges it (person-tests.mjs).
 */
import { createHash } from "node:crypto";
import { proofOf } from "./finish-line.mjs";
import { GRANT_FORGES, reviewFieldOf } from "./merge-grant.mjs";
import { parseUsdMicros } from "./money.mjs";
import { isNoLimit } from "./no-limit.mjs";

/** The trigger types whose runs a review may follow: those whose run pushes to a branch the worker can find again. */
export const REVIEW_RUN_TYPES = Object.freeze(["label", "issue", "cron"]);
/** The most findings one verdict carries, a key's shape and a line's most characters. */
export const REVIEW_FINDINGS_MAX = 10;
export const REVIEW_FINDING_KEY_RE = /^[a-z0-9-]{1,40}$/;
export const REVIEW_FINDING_LINE_MAX = 300;
/** The job image capability whose runner's `merge_verdict` takes findings (image/runner/src/merge-verdict.mjs). */
export const REVIEW_FINDINGS_CAPABILITY = "reviewFindings";
/** The job image capability whose runner judges a change against its task's finish line (issue #1568, finish-line.mjs). */
export const REVIEW_FINISH_CAPABILITY = "reviewFinishLine";
/** The job image capability whose runner takes a finding's word for a missing test (issue #1573), and those words: the runner's own. */
export const REVIEW_TESTS_CAPABILITY = "reviewMissingTest";
export const REVIEW_TESTS = Object.freeze(["pipeline", "person"]);
/** The job image capability whose runner takes `person` as a verdict (issue #1315), and its reason's most characters: the runner's own. */
export const REVIEW_PERSON_CAPABILITY = "mergeVerdictPerson";
export const REVIEW_PERSON_NOTE_MAX = 280;
/** The job image capability whose runner says what proves each line of Done means that is true (issue #1699). */
export const REVIEW_PROOF_CAPABILITY = "reviewProof";
/** What a finding may hold a change back for beside a line of Done means, and the word for one that holds nothing back: the runner's own. */
export const REVIEW_HOLDS = Object.freeze(["breaks", "security", "safety"]);
export const REVIEW_OUTSIDE = "outside";
/**
 * How long the stage waits for a head's checks after its run ended, at most: the grant's own default. A head whose checks
 * run longer is not reviewed, and the next run's head is.
 */
export const REVIEW_CHECKS_WAIT_MINUTES = 120;

/**
 * The normalized `run.review`, or undefined when the trigger names none. Throws a plain Error naming the first problem,
 * which the loader wraps with the entry and the file (`validateMergeGrant`'s arrangement).
 *
 * A NEAR MISS IS REFUSED BY NAME: a `run.reviews` the loader dropped would read as a review on every head while none ran.
 *
 * ITS CAP IS INSIDE THE AUTOMATION'S, as the grant's review's is: nobody presses for a review, so where the automation lifted
 * its own cap (`"none"`, issue #1456) the review names one, and a review cap above the automation's is a typo, not a raise.
 */
export function validateReview(run, onType) {
	for (const key of Object.keys(run ?? {})) {
		if (key !== "review" && ["review", "reviews", "reviewer"].includes(key.replace(/[^a-z0-9]/gi, "").toLowerCase())) throw new Error(`run.${key} is not a field: did you mean run.review? A review the loader dropped would read as one on every head while none runs, so a near miss is refused rather than dropped`);
	}
	const raw = run?.review;
	if (raw === undefined) return undefined;
	if (!REVIEW_RUN_TYPES.includes(onType)) throw new Error(`run.review is accepted only on a ${REVIEW_RUN_TYPES.join(", ")} trigger: only their runs push a branch of their own whose pull request the worker finds again`);
	if (onType === "cron" && typeof run.repository !== "string") throw new Error("run.review on a cron trigger needs a cron run on a repository (run.repository): a run in a folder opens no pull request");
	if (!GRANT_FORGES.includes(run.kind)) throw new Error(`run.review is built for GitHub, Forgejo, GitLab and Azure DevOps only (run.kind ${GRANT_FORGES.join(", ")})`);
	if (run.mergeGrant !== undefined) throw new Error("run.review is not accepted beside run.mergeGrant: under a grant its review is this one, once per head, so name it in run.mergeGrant.review");
	if (run.command !== undefined) throw new Error("run.review needs a flow, not run.command");
	if (run.replicas !== undefined) throw new Error("run.review is not accepted beside run.replicas: each replica opens a pull request of its own");
	const review = reviewFieldOf(raw, "run.review");
	if (review.maxCostUsd === undefined && isNoLimit(run.maxCostUsd)) throw new Error('run.review.maxCostUsd is required beside run.maxCostUsd "none": a review starts with nobody asking, so it keeps a dollar cap of its own');
	if (review.maxCostUsd !== undefined && run.maxCostUsd !== undefined && !isNoLimit(run.maxCostUsd) && parseUsdMicros(review.maxCostUsd, "run.review.maxCostUsd") > parseUsdMicros(run.maxCostUsd, "run.maxCostUsd")) throw new Error("run.review.maxCostUsd must be at most run.maxCostUsd");
	return review;
}

/** The review an automation's runs get, `{ flow, maxCostUsd?, pool? }`: its merge grant's, else its own `run.review`; undefined for none. */
export const reviewOfEntry = (entry) => entry?.run?.mergeGrant?.review ?? entry?.run?.review;

/** The skill the starter and the docs review with: a run of it is a review, whatever started it. */
export const REVIEW_FLOW = "review";

/** The skills that review here (issue #1884): `review`, and each one an automation of `entries` names for its review. */
export const reviewFlowsOf = (entries) => new Set([REVIEW_FLOW, ...(Array.isArray(entries) ? entries : []).map((entry) => reviewOfEntry(entry)?.flow).filter((flow) => typeof flow === "string" && flow !== "")]);

const REVIEW_FLOW_ALONE = reviewFlowsOf(null);

/**
 * Whether a run is a review (issue #1884), of its record or its job's data: pi-dispatch's own after the checks, or a run of a skill in
 * `flows` (`reviewFlowsOf`). Never told from a title or a label. A run that goes back for what a review found is a repair, and none.
 */
export const isReviewRun = (run, flows = REVIEW_FLOW_ALONE) => run?.purpose === "merge-review" || run?.kind === "merge-review" || (typeof run?.flow === "string" && flows.has(run.flow));

/**
 * The cap a review of `run` runs under, as a dollar string, or undefined for none: its own `maxCostUsd`, else the automation's,
 * never the automation's `"none"` (issue #1456), which the loader already refused beside a review with no cap of its own.
 */
export const reviewCapOf = (review, run) => review?.maxCostUsd ?? (isNoLimit(run?.maxCostUsd) ? undefined : run?.maxCostUsd);

/** The model fields of an automation's run that its review runs on too. */
export const REVIEW_MODEL_FIELDS = Object.freeze(["provider", "model", "models", "fallbackModels", "modelSelection"]);

/**
 * What a review runs on (issue #1683): the shared pool it names (`review.pool`), in the place of every model field of the automation,
 * else the automation's own. A review that names the pool its automation draws from is the review of one that names none.
 */
export const reviewModelsOf = (review, run) =>
	typeof review?.pool === "string" ? { modelSelection: { strategy: "random", pool: review.pool } } : Object.fromEntries(REVIEW_MODEL_FIELDS.filter((key) => run?.[key] !== undefined).map((key) => [key, run[key]]));

/**
 * What makes two reviews one review (the review round): its skill, the model it runs on as the automation's run carries it
 * or the pool of its own (`reviewModelsOf`) and its turns. Two automations on one branch whose reviews differ in any are two reviews: one's
 * approval is never the other's. The job image and the backend a host runs it on are not in it: two hosts with one triggers
 * file run one review (a known limit, docs/triggers.md).
 */
export function reviewIdentityOf(review, run) {
	const models = reviewModelsOf(review, run);
	return { flow: review?.flow ?? null, ...Object.fromEntries(REVIEW_MODEL_FIELDS.map((key) => [key, models[key] ?? null])), thinkingLevel: run?.thinkingLevel ?? null, maxTurns: run?.maxTurns ?? null };
}

/**
 * The once-per-head key of a review, either kind's: the forge, the repository, the review's identity (`reviewIdentityOf`) and the
 * head. A head is reviewed once by the same review, whichever run asks.
 */
export function stageReviewKey(kind, repo, head, identity = null) {
	return `stage-${createHash("sha256").update(JSON.stringify([`${kind}:${String(repo).toLowerCase()}`, identity])).digest("hex").slice(0, 16)}-${head}`;
}

/**
 * Where a head's review that never ran is marked (refused, stopped, its review changed, never settled, or ended before it
 * completed): beside the head's key, never in it, `{ ...the miss, n }`, `n` counting the misses. The next run asks again under the
 * job of that miss (`<key>:missed:<n>`, `reviewJobIdOf`), one job a miss however many runs ask, and a miss of that job marks the
 * next. Only a miss of a job asked under the mark as it stands moves it (`store.markReviewMissed`), so an older one moves nothing.
 */
export const reviewMissedKey = (key) => `${key}:missed`;
/** The miss a mark counts, 0 for none: what an ask made now is asked under. */
export const reviewMissOf = (mark) => (Number.isSafeInteger(mark?.n) && mark.n > 0 ? mark.n : 0);
/**
 * The ends of a review that reviewed the head: a verdict, or none called by a run that completed. Any other (refused, stopped,
 * changed, timed out, or a run killed before it completed) never did, and the next run asks again.
 */
export const reviewRan = (verdict, reason) => verdict !== null || reason === "no-verdict";

/** A finding's line as one line: no control, format or separator character, its runs of space one space, trimmed. */
const LINE_CONTROLS = /[\p{Cc}\p{Zl}\p{Zp}]/gu;
const LINE_INVISIBLE = /[\p{Cf}\p{Cs}]/gu;
function oneLine(text, most, redact) {
	const one = String(redact(text.replace(LINE_INVISIBLE, "").replace(LINE_CONTROLS, " "))).replace(/\s+/gu, " ").trim();
	const chars = [...one];
	return chars.length <= most ? one : `${chars.slice(0, most - 1).join("").trimEnd()}…`;
}

/** Why a reviewer wants a person to look (issue #1315), kept as a finding's line is; null for none, which makes it no verdict. */
export function reviewPersonNoteOf(raw, redact = (text) => text) {
	if (typeof raw !== "string" || [...raw].length > REVIEW_PERSON_NOTE_MAX * 4) return null;
	return oneLine(raw, REVIEW_PERSON_NOTE_MAX, redact) || null;
}


/**
 * Findings as they may be kept, `[{ key, line }]`, or null when `raw` is not a list of them. Each key is kept as the agent
 * wrote it or the whole list is refused: a key is what the follow-up's signature is taken over, so one that a rule would have
 * to change is not one key. Each line is made one line, its secrets taken out by `redact` (the worker's redactor), and cut to
 * 300 characters after that, so a cut never leaves the start of a value the redactor would have taken whole. Distinct keys,
 * 10 at most; an empty list is a verdict that named none.
 */
export function reviewFindingsOf(raw, redact = (text) => text) {
	if (!Array.isArray(raw) || raw.length > REVIEW_FINDINGS_MAX) return null;
	const seen = new Set();
	const out = [];
	for (const finding of raw) {
		if (finding === null || typeof finding !== "object" || Array.isArray(finding) || Object.keys(finding).sort().join(",") !== "key,line") return null;
		const { key, line } = finding;
		if (typeof key !== "string" || !REVIEW_FINDING_KEY_RE.test(key) || seen.has(key) || typeof line !== "string") return null;
		// The runner's tool takes at most 300 characters; past four times that it is nobody's line, and no rule should walk it.
		if ([...line].length > REVIEW_FINDING_LINE_MAX * 4) return null;
		seen.add(key);
		const one = oneLine(line, REVIEW_FINDING_LINE_MAX, redact);
		if (one === "") return null;
		out.push({ key, line: one });
	}
	return out;
}

/**
 * The findings of a review of a task with a finish line of `lines` lines (issue #1568), told apart by what each holds the change back
 * for: `{ findings, holds, outside }`, or null where `raw` is no such list or does not fit its `verdict`. `findings` hold the change
 * back, `{ key, line }` as every review's; `holds` says for what, by key; `outside` are beside the list, for issues of their own.
 */
export function reviewJudgedOf(raw, { lines, verdict, redact = undefined }) {
	if (!Array.isArray(raw) || !raw.every((f) => f !== null && typeof f === "object" && typeof f.holds === "string")) return null;
	const known = (word) => word === REVIEW_OUTSIDE || REVIEW_HOLDS.includes(word) || (/^[1-9][0-9]?$/.test(word) && Number(word) <= lines);
	if (!raw.every((f) => known(f.holds))) return null;
	const kept = reviewFindingsOf(raw.map(({ holds, ...f }) => f), redact);
	if (kept === null) return null;
	const by = new Map(raw.map((f) => [f.key, f.holds]));
	const findings = kept.filter((f) => by.get(f.key) !== REVIEW_OUTSIDE);
	if ((verdict === "reject") !== findings.length > 0) return null;
	return { findings, holds: Object.fromEntries(findings.map((f) => [f.key, by.get(f.key)])), outside: kept.filter((f) => by.get(f.key) === REVIEW_OUTSIDE) };
}

/**
 * What a review says proves the lines that are true (issue #1699), `{ proof, bare }`, or null where it is not what the runner's tool writes: `proof`
 * `[{ line, how, what }]` in the order of the lines, one for each of the `lines` that is not `open` and none for one that is. Its words are cleaned as a
 * finding's are. `full` where it names as many findings as it may, each about one line: a line in neither is then `bare`, and counts as not true.
 */
export function reviewProofOf(raw, { lines, open, full = false, redact = undefined }) {
	const proof = proofOf(raw, lines, redact);
	if (proof === null || proof.some((p) => open.includes(p.line))) return null;
	const bare = Array.from({ length: lines }, (_, i) => i + 1).filter((n) => !open.includes(n) && !proof.some((p) => p.line === n));
	return bare.length === 0 || full ? { proof, bare } : null;
}

/**
 * The findings of a review that may say a test is missing (issue #1573): `{ findings, missing, yours, holds?, outside? }`, or null where
 * `raw` is no such list or does not fit its `verdict`. `findings` are what goes back to pi, a test the pipeline can run among them, whose
 * keys are in `missing`; `yours` are the tests only a person can do. With a finish line (`lines` over 0), `holds` and `outside` as
 * `reviewJudgedOf` tells them, `holds` over both.
 */
export function reviewTestedOf(raw, { lines = 0, verdict, redact = undefined }) {
	if (!Array.isArray(raw) || !raw.every((f) => f !== null && typeof f === "object" && (f.test === undefined || (REVIEW_TESTS.includes(f.test) && f.holds !== REVIEW_OUTSIDE)))) return null;
	const said = new Map(raw.filter((f) => f.test !== undefined).map((f) => [f.key, f.test]));
	const bare = raw.map(({ test, ...f }) => f);
	const judged = lines > 0 ? reviewJudgedOf(bare, { lines, verdict, redact }) : null;
	const kept = lines > 0 ? judged?.findings ?? null : reviewFindingsOf(bare, redact);
	if (kept === null || (verdict !== "reject" && said.size > 0)) return null;
	const is = (word) => kept.filter((f) => said.get(f.key) === word);
	return { findings: kept.filter((f) => said.get(f.key) !== "person"), missing: is("pipeline").map((f) => f.key), yours: is("person"), ...(judged !== null ? { holds: judged.holds, outside: judged.outside } : {}) };
}

/** The signature of a set of findings (issue #1310): the sha256 of its sorted, distinct keys. The same keys twice are one. */
export function reviewSignature(keys) {
	const sorted = [...new Set((Array.isArray(keys) ? keys : []).map(String))].sort();
	return createHash("sha256").update(JSON.stringify(["review", sorted])).digest("hex");
}
