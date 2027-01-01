/**
 * One record per piece of work (issue #1309, `INT-WORK-RECORD`): every run on an issue or a pull request, with its cause,
 * outcome and spend, kept by the worker in Valkey so one place can say where an item stands and what it cost. Part 1
 * writes the runs; the pull request look (`pr-look.mjs`) fills `pr`, `checks`, `review` and `mergeable` later.
 *
 *   work:i:<item>                  the record, JSON, `v` 1, `<item>` as `workItemOf` spells it (`github:acme/web#12`)
 *   work:pr:<item>                 a pull request's join to its issue's record, written by the look (`joinPullRequest`)
 *   work:t:<item>                  the item's title, for operators alone (issue #1357), beside the record and never in it
 *   work:fd:<item>                 what a review found (issue #1310), its keys and lines, for operators alone, beside the record
 *   work:jn:<item>:<digest>        that a finding with this title went on it as a comment (issue #1835)
 *   work:pt:<item>                 the tests of it that only a person can do (issue #1573, person-tests.mjs), for operators, its reviews and the
 *                                  merge gate, which merges nothing while one is open
 *   work:dm:<item>                 its finish line, Done means (issue #1568, finish-line.mjs), for operators and its later runs alone
 *   work:s:<item>                  what is settled on it (issue #1568, settled.mjs): the answers people gave to its runs' questions,
 *                                  for operators and its later runs alone, beside the record
 *   work:sp:<project>              what a person keeps for every run of a project (issue #1568), the same shape, for the same readers
 *
 * The record holds no string a stranger chose but one, named: references, ids, numbers, closed words, hashes and times.
 * The flow is the operator's own name from the triggers file, the reason one of the run record's closed words, the base
 * branch a hash. No title, no branch name, no comment text. The one residual is the pull request's check names (the look
 * keeps at most 20 of at most 100 characters): whoever wrote the workflow chose them, a fork's author for a fork's pull
 * request and the agent on a job's own branch, so they are for operators only, escaped wherever drawn, and never in a
 * viewer's or an agent's copy or a log line. Every write is a compare-and-set on the record's `gen`, merged here and written by one script, so
 * two workers ending runs on the same item at once both land, and a record written twice (a lost lock's second
 * record) adds nothing twice: a run's spend counts once per attempt.
 *
 * `followUps` (issue #1309 part 3) is written here by no one: the follow-ups' own state (follow-up-start.mjs), carried by
 * every other write as it is.
 *
 * `verdicts` (issue #1310): a review's verdict on each head of the item's pull request, the newest `WORK_VERDICTS_KEPT`, each
 * `{ head, pr, of, runId, verdict, reason, count, sig, at, by }`: the word, how many findings and their signature (the sha256 of
 * their sorted keys, review-stage.mjs), never a key or a line. What the reviewer wrote is the agent's text, so it has a key of
 * its own (`workFindingsKey`), as a title has, read by an operator's page and by the follow-up that carries it to the job.
 *
 * `personTests` (issue #1573): `named` once a review named a test that only a person can do, `lost` once one could not be kept beside the record
 * (person-tests.mjs). It never goes back, and the merge gate reads it.
 */
import { createHash } from "node:crypto";
import { followUpNumbers, taskEndFacts } from "./follow-up.mjs";
import { isForgeKind, semanticItemOf } from "./forges.mjs";
import { meteredMicros } from "./dollar-budget.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { LOCAL_ITEM_RE, folderTaskOfJob, parseLocalItem } from "./local-item.mjs";
import { isProjectId } from "./project-id.mjs";
import { makeRedactor } from "./redact-secrets.mjs";
import { reviewFindingsOf, reviewSignature } from "./review-stage.mjs";
import { WORK_KEPT_MS } from "./retention.mjs";
import { recordedAgent, recordedPlanUsed, sumPlanUsed } from "./run-history.mjs";
import { FINISH_LINES_MAX, finishOf, finishText } from "./finish-line.mjs";
import { personTestsOf, personTestsText, testsTogether } from "./person-tests.mjs";
import { mergeSettled, projectEntries, projectSettledOf, replacedBy, SETTLED_VERSION, settledNewer, settledOf } from "./settled.mjs";

export const WORK_RECORD_VERSION = 1;
export const WORK_PREFIX = "work:";
/** The newest runs a record lists; an older run's spend stays in `spentMicros` through `spentEarlierMicros`. */
export const WORK_RUNS_KEPT = 50;
/** The attempts one run's spend is counted for: a run is retried at most a few times, so this only bounds a bad writer. */
export const WORK_ATTEMPTS_KEPT = 20;
export const WORK_RECORD_MAX_BYTES = 32 * 1024;
/** Why a run on the item started. `follow-up` is a job the worker sent back to its own red pull request (follow-up-start.mjs). */
export const WORK_CAUSES = Object.freeze(["start", "answer", "expiry", "comment", "follow-up", "review", "drive", "council", "sent-back", "dispatcher"]);
/**
 * The internal purposes that run on no one's work: a run of one is never listed on an item. A council (issue #1240) among
 * them: it votes on a request of the item's and changes nothing there, and as the item's newest run it would read as the one
 * that decides where the item stands. Its own record holds what it cost.
 */
export const WORK_UNFOLLOWED_PURPOSES = Object.freeze(["zero-touch-grouping", "model-pool-check", "dispatcher-decision", "answer-draft", "council", "task-draft", "fix-draft"]);

/**
 * An item's reference, `<forge>:<repo><sep><number>`, the roadmap's spelling (`ROADMAP_REF_RE`), folded to lower case:
 * every forge here treats a repository's path without case, and a webhook may spell it as the repository's page does,
 * so one item must not split into two records. The repository is cut nowhere: a path that does not fit is no item.
 */
export const WORK_FORGE_ITEM_RE = /^(github|gitlab|forgejo|azure):[^#!\s\p{Cc}\p{Cf}]{1,250}[#!][1-9][0-9]{0,9}$/u;

/**
 * The item a run record ran on, as the work record and the roadmap spell it (`github:acme/web#12`, lower case), or null:
 * a forge job's `target` (`acme/web#12`) under its `kind`, or a target that is already an item (a council's). A cron
 * run on a repository, a watch's, a folder's and a merge review's (whose record names no forge) are on no item here.
 */
export function runItemOf(record) {
	if (typeof record?.target !== "string") return null;
	const whole = record.target.toLowerCase();
	if (WORK_FORGE_ITEM_RE.test(whole)) return whole;
	if (!isForgeKind(record.kind)) return null;
	const item = `${record.kind}:${record.target}`.toLowerCase();
	return WORK_FORGE_ITEM_RE.test(item) ? item : null;
}

/**
 * Any task's reference: a forge's item, or one pi-dispatch keeps itself, `local:<project>#<number>` (issue #1358, local-item.mjs). What asks
 * a forge, a look, a due set, a follow-up, a pull request, takes `WORK_FORGE_ITEM_RE`: nothing on a forge is behind the other.
 */
export const WORK_ITEM_RE = new RegExp(`${WORK_FORGE_ITEM_RE.source}|${LOCAL_ITEM_RE.source}`, "u");
const RUN_ID_RE = /^[A-Za-z0-9._:@-]{1,200}$/;
const FLOW_RE = /^[A-Za-z0-9._-]{1,64}$/;
const REASON_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const OUTCOMES = new Set(["completed", "policy", "failed"]);

export const workRecordKey = (item, prefix = WORK_PREFIX) => `${prefix}i:${item}`;
/**
 * An item's lane facts (issue #1309 part 2): the few fields a lane is worked out from, about 200 bytes, written with the
 * record in one script and kept as long, so the console reads every followed item's facts in one MGET instead of every
 * whole record on every page load. Per-field TTLs on one hash would have been one key, and are not available: the pinned
 * Valkey answers `HEXPIRE` with `ERR unknown command` (`DES-HOST-REGISTRY`).
 */
export const workFactsKey = (item, prefix = WORK_PREFIX) => `${prefix}f:${item}`;
export const workAliasKey = (pullRequest, prefix = WORK_PREFIX) => `${prefix}pr:${pullRequest}`;
/**
 * An item's title (issue #1357): the one string a stranger chose that the work keys hold on purpose, so it has a key of
 * its own and is in neither the record nor the lane facts. Everything that reads those (a viewer's page, `/api/state`,
 * `dispatch_work`, the fleet chat, `status --target`, a log line) then holds no title by construction, and the one reader
 * that does, an operator's page, asks for it by name. Who opened the item stands in it too (`workLoginOf`).
 */
export const workTitleKey = (item, prefix = WORK_PREFIX) => `${prefix}t:${item}`;
/**
 * Which of a repository's items have a title kept (issue #1698), newest first: a ZSET, the item to when its title was last written or found the same, so a task
 * a person is writing is compared with every one of them, the closed ones too, which are on no other list. By repository, which an item's own name says, and
 * a folder's project has its own (`local:<project>`). It holds no title.
 */
export const workTitlesKey = (repository, prefix = WORK_PREFIX) => `${prefix}titles:${repository}`;
/** The most of one repository's that are listed: past it the oldest go, whose titles stay as long as they would. */
export const WORK_TITLES_LISTED = 1_000;
/** `github:acme/web` of `github:acme/web#12`. */
export const repositoryOfItem = (item) => item.replace(/[#!][0-9]+$/, "");
/**
 * The labels an item has on its forge as the last look read them (issue #1572), a JSON list as `workLabelsOf` spells them, kept as long as
 * its title. A repository's own words, so like a title they are in neither the record nor the lane facts: the week's record
 * (`week-record.mjs`) judges them by the project's rules and keeps the kind alone, and no page draws them.
 */
export const workLabelsKey = (item, prefix = WORK_PREFIX) => `${prefix}lb:${item}`;
/**
 * What people said on an item (issue #1792): when it was opened and who replied, each with a first sentence, as item-said.mjs keeps and
 * judges it, for as long as its title. Other people's words, so like a title they are in neither the record nor the lane facts, and an
 * operator's page of that one task is the only reader.
 */
export const workSaidKey = (item, prefix = WORK_PREFIX) => `${prefix}sd:${item}`;
/**
 * Who merged an item's pull request (issue #1699): `{ v: 1, pr, by }` as a look read it, `by` null where its forge names nobody it can keep. A
 * person's name, so like who opened the item it is in neither the record nor the lane facts, and an operator's page of that one task is the
 * only reader.
 */
export const workMergerKey = (item, prefix = WORK_PREFIX) => `${prefix}mb:${item}`;
/**
 * What the reviews of an item found (issue #1310): `{ v: 1, reviews: [{ runId, head, pr, at, findings }] }`, the newest
 * `WORK_FINDINGS_REVIEWS_KEPT`, each finding a key and one line as review-stage.mjs keeps them. The agent's own words, so like a
 * title they are in neither the record nor the lane facts, and only an operator's page and a follow-up read them.
 */
export const workFindingsKey = (item, prefix = WORK_PREFIX) => `${prefix}fd:${item}`;
/** What is settled on an item (issue #1568): `{ v: 1, answers }`, as settled.mjs keeps and judges them. Read by an operator's page and by the item's runs and reviews. */
export const workSettledKey = (item, prefix = WORK_PREFIX) => `${prefix}s:${item}`;
/** What a person keeps for every run of a project (issue #1568), by the project's id: the same shape. Read by an operator's page and by the project's runs and reviews. */
export const projectSettledKey = (project, prefix = WORK_PREFIX) => `${prefix}sp:${project}`;
/** A task's finish line, Done means (issue #1568): `{ v: 1, lines, by, at, ... }`, as finish-line.mjs keeps and judges it. Read by an operator's page and by the item's runs and reviews. */
export const workFinishKey = (item, prefix = WORK_PREFIX) => `${prefix}dm:${item}`;
/** A task's tests that only a person can do (issue #1573): `{ v: 1, tests, reports }`, as person-tests.mjs keeps and judges them. */
export const workTestsKey = (item, prefix = WORK_PREFIX) => `${prefix}pt:${item}`;
/**
 * That a finding with this title went on an issue as a comment (issue #1835), so that the next review that finds the same writes no second one: `said`, or `unknown` where its forge gave no answer, for `WORK_KEPT_MS`. Of the title a digest
 * alone. Read and written by whoever opens what a review found.
 */
export const workJoinedKey = (item, title, prefix = WORK_PREFIX) => `${prefix}jn:${item}:${createHash("sha256").update(title.normalize("NFC").toLowerCase()).digest("hex").slice(0, 16)}`;
/** Writes a value beside the record only where it is still what was read, so two writers at once both land. ARGV[1] is what was read, "" for none. */
const BESIDE_CAS = `local now = redis.call('GET', KEYS[1]) or ''
if now ~= ARGV[1] then return 0 end
if ARGV[2] == '' then redis.call('DEL', KEYS[1]) else redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3]) end
return 1`;
/** The newest verdicts a record keeps, and the newest reviews whose findings are kept. */
export const WORK_VERDICTS_KEPT = 6;
export const WORK_FINDINGS_REVIEWS_KEPT = 3;
const SHA_RE = /^[0-9a-f]{40}$/;
const VERDICT_REASON_RE = /^[a-z][a-z-]{0,31}$/;
const HOLDS_RE = /^(?:[1-9][0-9]?|breaks|security|safety)$/;

/** A stored findings value read back, `[{ runId, head, pr, at, findings }]`, each judged again: anything with the Valkey's URL can write it. */
export function workFindingsOf(raw) {
	if (typeof raw !== "string") return [];
	let parsed;
	try { parsed = JSON.parse(raw); } catch { return []; }
	if (parsed === null || typeof parsed !== "object" || parsed.v !== 1 || !Array.isArray(parsed.reviews)) return [];
	return parsed.reviews.slice(-WORK_FINDINGS_REVIEWS_KEPT).flatMap((r) => {
		const findings = reviewFindingsOf(r?.findings);
		if (findings === null || typeof r.runId !== "string" || !RUN_ID_RE.test(r.runId) || !SHA_RE.test(r.head ?? "") || !Number.isSafeInteger(r.at)) return [];
		// Issue #1568: what each holds the change back for, by key, of a review that judged by the task's finish line.
		const holds = r.holds !== null && typeof r.holds === "object" ? Object.fromEntries([...findings, ...(reviewFindingsOf(r.yours) ?? [])].flatMap((f) => (Object.hasOwn(r.holds, f.key) && HOLDS_RE.test(r.holds[f.key]) ? [[f.key, r.holds[f.key]]] : []))) : {};
		// Issue #1573: which of them are tests the pipeline can run, by key, and beside them what only a person can test.
		const missing = Array.isArray(r.missing) ? findings.map((f) => f.key).filter((key) => r.missing.includes(key)) : [];
		const yours = reviewFindingsOf(r.yours) ?? [];
		// Issue #1699: the lines it could name in no finding, for a later push that is the same change.
		const bare = Array.isArray(r.bare) ? [...new Set(r.bare)].filter((n) => Number.isSafeInteger(n) && n >= 1 && n <= FINISH_LINES_MAX) : [];
		return [{ runId: r.runId, head: r.head, pr: Number.isSafeInteger(r.pr) ? r.pr : null, at: r.at, findings, ...(Object.keys(holds).length > 0 ? { holds } : {}), ...(missing.length > 0 ? { missing } : {}), ...(yours.length > 0 ? { yours } : {}), ...(bare.length > 0 && { bare }) }];
	});
}

/** A title's most characters, counted as a person counts them (code points), the mark of a cut one among them. */
export const WORK_TITLE_MAX = 200;
/** Control characters, and the line and paragraph separators: each a space, so a title is one line. */
const TITLE_CONTROLS = /[\p{Cc}\p{Zl}\p{Zp}]/gu;
/**
 * The format characters that show nothing (zero-width ones, the bidi embeddings, overrides and isolates, the soft hyphen,
 * the tags): deleted before the redaction, as doctor-results.mjs does, since one inside a token would hide it from every
 * rule while a person still reads the whole word. The joiner and the tags an emoji sequence uses go with them.
 */
const TITLE_INVISIBLE = /[\p{Cf}\p{Cs}]/gu;

/**
 * A title as it may be kept: one line, no control or invisible character, its secrets taken out, at most `WORK_TITLE_MAX`
 * characters, or null for nothing to show. The cut comes last, so it can never leave the start of a value the redactor
 * would have taken whole. Still a stranger's text: whoever draws it escapes it, and nothing reads it as an instruction.
 */
export function workTitleOf(raw, redact = makeRedactor()) {
	if (typeof raw !== "string") return null;
	// A forge allows 256 to 1,024 characters; a longer string is nobody's title, and no rule below should walk one.
	const line = redact(raw.slice(0, 4_096).replace(TITLE_INVISIBLE, "").replace(TITLE_CONTROLS, " ")).replace(/\s+/gu, " ").trim();
	if (line === "") return null;
	const chars = [...line];
	return chars.length <= WORK_TITLE_MAX ? line : `${chars.slice(0, WORK_TITLE_MAX - 1).join("").trimEnd()}\u2026`;
}

/**
 * Who opened an item, as its forge writes a login: letters, digits, `.`, `_` and `-`, and GitHub's `[bot]`, at most 64
 * characters before it. It stands beside the title, in the title's own key and for the same one reader (issue #1357), after
 * a line break no title holds. A name of any other shape, as Azure DevOps' mail addresses, is kept nowhere.
 */
const WORK_LOGIN_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}(?:\[bot\])?$/;
/** The most labels kept of one item, and the longest: GitLab allows 255 characters, and no rule can name a longer one. */
export const WORK_LABELS_MAX = 50;
export const WORK_LABEL_MAX = 255;
/** A label as two spellings of it compare: every forge here takes `Bug` and `bug` for one label. */
export const workLabelOf = (raw) => (typeof raw === "string" && raw.length <= WORK_LABEL_MAX ? raw.normalize("NFC").trim().toLowerCase() : "");
/** A forge's labels (`[{ name }]` or `["name"]`) as they are kept, or null for no list. */
export function workLabelsOf(raw) {
	if (!Array.isArray(raw)) return null;
	return [...new Set(raw.map((l) => workLabelOf(typeof l === "string" ? l : l?.name)).filter((l) => l !== ""))].slice(0, WORK_LABELS_MAX);
}
/**
 * How a look tells that nobody wrote on an item since (issue #1792): how many comments its forge counts and when it last changed, or null
 * where the forge says no count. An edited comment moves the second alone, and on Forgejo neither.
 */
export const saidStampOf = (count, changedAt) => (Number.isSafeInteger(count) && count >= 0 ? `${count}@${changedAt ?? ""}` : null);
export const workLoginOf = (raw) => (typeof raw === "string" && WORK_LOGIN_RE.test(raw) ? raw : null);

/** A title key's value as its two parts, each judged again: anything with the Valkey's URL can write these keys. */
function titleParts(raw, redact) {
	if (typeof raw !== "string") return { title: null, openedBy: null };
	const at = raw.indexOf("\n");
	return { title: workTitleOf(at < 0 ? raw : raw.slice(0, at), redact), openedBy: at < 0 ? null : workLoginOf(raw.slice(at + 1)) };
}

/** Writes a title with who opened the item, or, for a writer that does not know (a run's start), with the login kept. */
const WORK_TITLE_SET = `local by = ARGV[2]
if by == '' then
 local kept = redis.call('GET', KEYS[1])
 local at = kept and string.find(kept, string.char(10), 1, true)
 if at then by = string.sub(kept, at + 1) end
end
redis.call('SET', KEYS[1], by == '' and ARGV[1] or (ARGV[1] .. string.char(10) .. by), 'PX', ARGV[3])
return 1`;

/** An item among its repository's (`workTitlesKey`). KEYS: the list. ARGV: now, the item, how long a title is kept, the most that are listed. */
const WORK_TITLE_LIST = `redis.call('ZADD', KEYS[1], ARGV[1], ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', tonumber(ARGV[1]) - tonumber(ARGV[3]))
redis.call('ZREMRANGEBYRANK', KEYS[1], 0, -1 - tonumber(ARGV[4]))
redis.call('PEXPIRE', KEYS[1], ARGV[3])
return 1`;

/** `workItemOf("github", "Acme/Web", { type: "issue", number: 12 })` is `github:acme/web#12`; anything else is null. */
export function workItemOf(kind, repo, target) {
	if (!isForgeKind(kind) || typeof repo !== "string" || repo === "" || target === null || typeof target !== "object") return null;
	if (target.type !== "issue" && target.type !== "pull_request") return null;
	if (!Number.isSafeInteger(target.number) || target.number < 1) return null;
	const item = `${kind}:${semanticItemOf(kind, repo, target)}`.toLowerCase();
	return WORK_ITEM_RE.test(item) ? item : null;
}

/**
 * Why the run started, from the job's own closed fields. An answer's run is checked first: a question's continuation
 * keeps the `matched.type` of the run that asked, and an answer arrives as a comment, so either would otherwise read as
 * the run that started the work or as a comment. `council` (issue #1241) is asked before that: the run goes on by what a project's
 * council settled, so nobody asked for it, and no rule that lets an answer through because a person gave it holds for it.
 * The mark only ever takes something away; who decided is read off the request's own store (processor.mjs).
 *
 * An approval that its deadline declined is a run of its own cause: it goes on as an answered one does, and nobody answered.
 */
export function causeOf(data) {
	if (data === null || typeof data !== "object") return "start";
	if (data.byCouncil === true) return "council";
	// Issue #1571: a run that got its proposed patch back: it goes on, and nobody answered.
	if (data.byChange === "sent-back") return "sent-back";
	if (data.approvalRequestId !== undefined && data.questionContinuation === undefined && data.questionAnswer === undefined && data.trigger?.deliveryId === `expiry-${data.approvalRequestId}`) return "expiry";
	if (data.questionContinuation !== undefined || data.questionAnswer !== undefined || data.approvalRequestId !== undefined || data.parkedReply !== undefined) return "answer";
	// A merge review refused before it resolves is recorded from its raw reference, `kind: "merge-review"`, with no purpose.
	if (data.purpose === "merge-review" || data.kind === "merge-review") return "review";
	if (data.startedBy === "roadmap-drive") return "drive";
	if (data.startedBy === "dispatcher") return "dispatcher";
	if (data.followUp !== undefined) return "follow-up";
	if (data.trigger?.matched?.type === "comment") return "comment";
	return "start";
}

/** Whether `data` is a follow-up about to start (issue #1309 part 3), and not what continues one: an answer, an approval's decision, a recovery. */
export const isFollowUpStart = (data) => data?.followUp !== undefined && causeOf(data) === "follow-up" && data.recoveryOf === undefined;
/**
 * Whether `data` goes on with a follow-up by a council's word (issue #1241). Nobody asked for the follow-up and nobody for this, so what it stands on
 * is asked again as at its start: an answer by a person is what stands in for that everywhere else.
 */
export const isFollowUpByCouncil = (data) => data?.followUp !== undefined && causeOf(data) === "council" && data.recoveryOf === undefined;

/**
 * The pull request a run of a review trigger was on, or null: such a run counts as one of its rounds (issue #1309
 * part 3), so the run says so beside its cause, which stays `start`. A comment or a label on the pull request does not.
 */
function reviewOf(data) {
	return data.target?.type === "pull_request" && data.trigger?.matched?.type === "pull_request" && data.trigger.matched.action === WORK_REVIEW_ACTION && Number.isSafeInteger(data.target.number) ? data.target.number : null;
}
/** GitHub's review word in the triggers file, triggers.mjs' `REVIEW_ACTION` (held equal by a test): this module stays light. */
export const WORK_REVIEW_ACTION = "review_submitted";

/**
 * What one run record cost, in micro-dollars: what it settled against the dollar windows, else what its meter counted (a
 * deployment that sets no dollar window settles nothing), else null. A run the credit of a plan paid for (issue #1606) was billed nothing. The one rule for a run's spend on an item: the work
 * record's (`workRunOf`) and the portfolio snapshot's measured item cost (issue #1318) read it here, so the two agree.
 */
export function runBilledMicros(record) {
	if (record?.planCredit) return 0;
	return record?.dollars?.settledMicros ?? meteredMicros(record?.tokens?.cost);
}

/** What the credit that comes with a plan paid for a run (issue #1606), in micro-dollars, 0 for any other: beside what was billed, never in it. */
export function runCreditMicros(record) {
	const micros = record?.planCredit?.settledMicros;
	return Number.isSafeInteger(micros) && micros > 0 ? micros : 0;
}

/**
 * Whether a container of the attempt `record` tells of ran (issue #1357): some reasons are said before a start and by the runner alike. It left an
 * exit, or it failed and kept its place in the budget, which one that never started gives back: a time limit or a lost machine leaves no exit.
 */
const containerRan = (record) => record.reason !== "container-never-started" && (Number.isSafeInteger(record.exitCode) || (record.outcome === "failed" && record.budgetReserved === true));

/**
 * What a run record adds to its item, or null when it is on no item: `{ item, pullRequest, run, attempt, micros, creditMicros?, final }`.
 * `runId` is the run's, `runIdOf(job)`, so a recovery's `.rN` record lands on the run it continues.
 * `final` is the caller's (`isFinalOutcome`): an attempt the queue retries or a recovery continues is not, and adds its
 * spend without ending the run. A merge review is a local job; its item is the reviewed run's own, so its cost counts
 * where the change is. `pullRequest` is the run's item when that is a pull request, which `noteRun` follows to the
 * issue it joined.
 */
export function workRunOf({ job, record, final, runId, project = null, pausedMs = 0, planUsed = null }) {
	const data = job?.data ?? {};
	if (record === null || typeof record !== "object") return null;
	if (WORK_UNFOLLOWED_PURPOSES.includes(record.purpose) || WORK_UNFOLLOWED_PURPOSES.includes(data.purpose)) return null;
	let item = null;
	let type = null;
	const own = folderTaskOfJob(data);
	if (own !== null) {
		// Issue #1358: a run of a task pi-dispatch keeps itself. Its project is the reference's own, whatever projects.json says now.
		item = own.item;
		project = parseLocalItem(item).project;
	} else if (data.purpose === "merge-review" || data.kind === "merge-review" || record.purpose === "merge-review") {
		const subject = data.mergeReview?.subject;
		type = subject?.type === "cron" ? "pull_request" : subject?.target?.type ?? null;
		if (subject?.type === "cron") item = workItemOf(subject.kind, subject.repo, { type: "pull_request", number: data.mergeReview?.pullRequest });
		else item = workItemOf(subject?.kind, subject?.repo, subject?.target);
	} else if (data.cron !== true && data.roadmap === undefined) {
		type = data.target?.type ?? null;
		item = workItemOf(data.kind, data.repo, data.target);
	}
	if (item === null) return null;
	if (typeof runId !== "string" || !RUN_ID_RE.test(runId)) return null;
	const micros = runBilledMicros(record);
	return {
		item,
		type,
		project: isProjectId(project) ? project : null,
		pullRequest: data.target?.type === "pull_request" && data.purpose !== "merge-review" ? item : null,
		attempt: attemptKeyOf(record, runId),
		micros: Number.isSafeInteger(micros) && micros >= 0 ? micros : 0,
		...(runCreditMicros(record) > 0 ? { creditMicros: runCreditMicros(record) } : {}),
		final: final === true,
		run: {
			runId,
			flow: typeof record.flow === "string" && FLOW_RE.test(record.flow) ? record.flow : null,
			triggerIndex: Number.isSafeInteger(record.triggerIndex) && record.triggerIndex >= 0 ? record.triggerIndex : null,
			outcome: OUTCOMES.has(record.outcome) ? record.outcome : null,
			reason: typeof record.reason === "string" && REASON_RE.test(record.reason) ? record.reason : null,
			ran: containerRan(record),
			cause: record.startedBy === "council" ? "council" : causeOf(data),
			...(reviewOf(data) !== null && { reviewOf: reviewOf(data) }),
			...(typeof record.provider === "string" && typeof record.model === "string" && splitModelEntry(`${record.provider}/${record.model}`) !== null
				? { provider: record.provider, model: record.model, ...(Array.isArray(record.notionalProviders) && record.notionalProviders.includes(record.provider) ? { notional: true } : {}) }
				: {}),
			// Issue #1778: the agent that worked on it, where that was not pi. What this try took of its plan (issue #1843) comes beside the record, which holds what the earlier tries took too.
			...(recordedAgent(record.agent) !== null && { agent: record.agent, ...(recordedPlanUsed(planUsed) ? { planUsed: recordedPlanUsed(planUsed) } : {}) }),
			endedAt: msOf(record.endedAt),
			// Issue #1706: when this attempt began, for how long pi worked on a task. One that started no container worked not at all.
			...(containerRan(record) && msOf(record.startedAt) !== null ? { startedAt: msOf(record.startedAt), ...(Number.isSafeInteger(pausedMs) && pausedMs > 0 ? { pausedMs } : {}) } : {}),
		},
	};
}

const msOf = (v) => (Number.isSafeInteger(v) ? v : typeof v === "string" && Number.isFinite(Date.parse(v)) ? Date.parse(v) : null);

/**
 * Which attempt of the run this record is, as the record counts its spend: the attempt number, and for a recovery job
 * (`<runId>.rN`, queued with attempts of its own) its `rN` too, since every recovery's first record is attempt 1 again.
 * Counted by the attempt number alone, a recovery's cost was dropped as an attempt already counted.
 */
export function attemptKeyOf(record, runId) {
	const attempt = Number.isSafeInteger(record?.attempt) && record.attempt >= 1 && record.attempt <= 999 ? record.attempt : 1;
	const jobId = typeof record?.jobId === "string" ? record.jobId : runId;
	if (jobId === runId) return String(attempt);
	const suffix = jobId.startsWith(`${runId}.`) ? jobId.slice(runId.length + 1) : "";
	return `${/^r[0-9]{1,4}$/.test(suffix) ? suffix : "x"}/${attempt}`;
}

/** A new record for `item`, before its first run. */
export function emptyWorkRecord(item, at) {
	return { v: WORK_RECORD_VERSION, gen: 0, item, type: null, project: null, runs: [], spentMicros: 0, spentEarlierMicros: 0, pr: null, prs: [], checks: null, review: null, mergeable: null, gate: null, itemState: null, look: null, etags: {}, since: at, updatedAt: at, lookedAt: null, closedAt: null };
}

/**
 * `current` with one run record's facts merged in, or `current` itself when they add nothing (the same attempt of a run
 * already counted and already final). Pure, so the compare-and-set loop can run it again on a newer read.
 */
export function mergeWorkRun(current, { run, attempt, micros, creditMicros = 0, final }, at) {
	const runs = current.runs.map((r) => ({ ...r, attempts: [...r.attempts] }));
	let entry = runs.find((r) => r.runId === run.runId);
	if (entry === undefined) {
		const { pausedMs: _counted, planUsed: _used, ...rest } = run;
		entry = { ...rest, settledMicros: 0, attempts: [], final: false };
		runs.push(entry);
	}
	const counted = entry.attempts.includes(attempt);
	if (counted && (entry.final || !final)) return current;
	const adds = !counted && entry.attempts.length < WORK_ATTEMPTS_KEPT;
	if (adds) {
		entry.attempts.push(attempt);
		entry.settledMicros += micros;
		if (creditMicros > 0) entry.creditMicros = (entry.creditMicros ?? 0) + creditMicros;
		// Issue #1843: what each attempt took of its agent's plan, counted once as its spend is.
		if (run.planUsed !== undefined) entry.planUsed = sumPlanUsed([entry.planUsed, run.planUsed]);
		// An agent that worked in any of its tries is who the run is said to be of, with the model it had there: what it took of its plan is said beside its name.
		if (run.agent !== undefined && run.ran && entry.agent === undefined) Object.assign(entry, { agent: run.agent, ...(run.provider === undefined ? {} : { provider: run.provider, model: run.model }) });
		// Issue #1706: the time each attempt worked, counted once as its spend is, and when the first of them began.
		if (Number.isSafeInteger(run.startedAt) && Number.isSafeInteger(run.endedAt) && run.endedAt > run.startedAt) {
			// What it waited for a person in its own sandbox (#1567) is no work, and is kept beside it.
			const paused = Math.min(run.pausedMs ?? 0, run.endedAt - run.startedAt);
			entry.workedMs = (entry.workedMs ?? 0) + (run.endedAt - run.startedAt - paused);
			// Issue #1843: how much of that was not pi's, for a run whose tries two agents did.
			if (run.agent !== undefined) entry.agentMs = (entry.agentMs ?? 0) + (run.endedAt - run.startedAt - paused);
			if (paused > 0) entry.pausedMs = (entry.pausedMs ?? 0) + paused;
		}
		if (Number.isSafeInteger(run.startedAt)) entry.startedAt = Math.min(entry.startedAt ?? run.startedAt, run.startedAt);
	}
	// The latest record of a run says how it stands: a retried attempt's outcome until the final record ends it. A final
	// run is never reopened by an attempt's record written after it (a lost lock's late copy), but a later attempt that is final too
	// is how it stands now: the job went again after a fault (issue #1580), or a person retried it.
	if (!entry.final || (final && !counted && run.endedAt > entry.endedAt)) {
		// Issue #1605: `ran` is the run's, so it stays once an attempt ran: one that then waited for its login or its credit until its time was up did
		// work and cost money. That the attempt it ended with started none is said beside it, for what is told by that attempt alone.
		delete entry.endedUnstarted;
		Object.assign(entry, { outcome: run.outcome, reason: run.reason, endedAt: run.endedAt, final, ran: entry.ran === true || run.ran, ...(entry.ran === true && !run.ran ? { endedUnstarted: true } : {}) });
	} else if (run.ran) entry.ran = true;
	runs.sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
	let spentEarlierMicros = current.spentEarlierMicros;
	for (const dropped of runs.splice(WORK_RUNS_KEPT)) spentEarlierMicros += dropped.settledMicros;
	const spentMicros = runs.reduce((sum, r) => sum + r.settledMicros, spentEarlierMicros);
	return { ...current, runs, spentEarlierMicros, spentMicros, ...creditSum(current, adds ? creditMicros : 0), updatedAt: at };
}

/** The item's `creditMicros` with `more` added: every run it ever had, the ones past the newest 50 too, and no field where no credit paid. */
const creditSum = (record, more) => (more > 0 ? { creditMicros: (record.creditMicros ?? 0) + more } : {});

/**
 * A stored record, checked: null when it is not one this release can read. A newer version reads as `{ newer: true }`
 * so a reader says so and never shows it as no work.
 */
export function workRecordOf(raw) {
	if (typeof raw !== "string") return null;
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}
	if (parsed === null || typeof parsed !== "object" || !Number.isSafeInteger(parsed.v)) return null;
	if (parsed.v > WORK_RECORD_VERSION) return { newer: true };
	if (typeof parsed.item !== "string" || !WORK_ITEM_RE.test(parsed.item) || !Array.isArray(parsed.runs) || !Number.isSafeInteger(parsed.gen)) return null;
	return parsed;
}

// The write: the record moves from the `gen` it was read at to the next, or not at all, and its lane facts with it.
// KEYS: the record, its facts. ARGV: the gen read, the record's JSON, the TTL in ms, the facts' JSON. A `gen` counts only as a whole number from 0 to 2^53 - 1, JavaScript's safe
// integer, so this side and `genOfRaw` read the same gen from any stored value: a string or a fraction is 0 on both.
const WORK_CAS = `-- work-record-cas
local cur = redis.call("GET", KEYS[1])
local gen = 0
if cur then
  local ok, rec = pcall(cjson.decode, cur)
  if ok and type(rec) == "table" and type(rec.gen) == "number" and rec.gen >= 0 and rec.gen <= 9007199254740991 and rec.gen == math.floor(rec.gen) then gen = rec.gen end
  if ok and type(rec) == "table" and tonumber(rec.v) and tonumber(rec.v) > ${WORK_RECORD_VERSION} then return "newer" end
end
if tostring(gen) ~= ARGV[1] then return "stale" end
redis.call("SET", KEYS[1], ARGV[2], "PX", ARGV[3])
redis.call("SET", KEYS[2], ARGV[4], "PX", ARGV[3])
return "ok"`;

/**
 * How often a write reads again when another write won the race, before it gives up and says so. Each round only one
 * writer wins, so this is at least the most runs that end on one item at once (a trigger's replicas, at most 8), with
 * a short random wait between rounds so the losers do not meet again on the same read.
 */
const CAS_TRIES = 16;
const CAS_JITTER_MS = 15;
/** The most titles one read asks for: every item the looks follow, and those only running or waiting beside them. */
const WORK_TITLES_READ = 800;
/** The most whole records one read asks for: each may be 32 KiB, and a page only sums them. */
export const WORK_RECORDS_READ = 200;

/** How many items the looks follow across every forge, and how many of one project (issue #1309). */
export const WORK_DUE_MAX = 500;
export const WORK_DUE_PROJECT_MAX = 200;
/** The project bucket of an item whose run had none. */
const NO_PROJECT = "-";
export const workDueKey = (kind, prefix = WORK_PREFIX) => `${prefix}due:${kind}`;
/**
 * A due set's member: the item's project bucket and the item, `web github:acme/web#12` (`-` for no project). The bucket
 * rides in the member so an item always leaves its project's set, even once its record is gone; the project is the
 * record's own, fixed by its first run, so one item is one member. A space is in no item and no project id.
 */
export const workDueMember = (item, project) => `${isProjectId(project) ? project : NO_PROJECT} ${item}`;
/** `{ item, project }` of a due set's member, or null. */
export function parseWorkDueMember(member) {
	const at = typeof member === "string" ? member.indexOf(" ") : -1;
	if (at < 1) return null;
	const bucket = member.slice(0, at);
	const item = member.slice(at + 1);
	if (!WORK_FORGE_ITEM_RE.test(item) || (bucket !== NO_PROJECT && !isProjectId(bucket))) return null;
	return { item, project: bucket === NO_PROJECT ? null : bucket };
}
export const workOpenKey = (project, prefix = WORK_PREFIX) => `${prefix}open:${project ?? NO_PROJECT}`;
export const workRateKey = (kind, prefix = WORK_PREFIX) => `${prefix}rate:${kind}`;
export const workLooksKey = (kind, minute, prefix = WORK_PREFIX) => `${prefix}looks:${kind}:${minute}`;
const DUE_KINDS = Object.freeze(["github", "gitlab", "forgejo", "azure"]);

// Follow an item: its next look at ARGV[2]. An item already followed only moves its time, unless ARGV[7] is a lease and
// its time is no longer that lease (a run ended during the look and asked for a look now, which must not be put off).
// A new one is refused past ARGV[3] items across every forge's due set (KEYS[3..]) or ARGV[4] of its project (KEYS[2];
// 0 for an item of no project, which no project's bound holds). KEYS: this forge's due set, the project's set, every
// forge's due set. ARGV: the due member, next look, the two bounds, when it was first followed, the item, the lease.
const WORK_SCHEDULE = `-- work-schedule
local score = redis.call("ZSCORE", KEYS[1], ARGV[1])
if score then
  if ARGV[7] ~= "" and tonumber(score) ~= tonumber(ARGV[7]) then return "kept" end
  redis.call("ZADD", KEYS[1], ARGV[2], ARGV[1])
  return "ok"
end
local total = 0
for i = 3, #KEYS do total = total + redis.call("ZCARD", KEYS[i]) end
if total >= tonumber(ARGV[3]) then return "capped" end
if tonumber(ARGV[4]) > 0 and not redis.call("ZSCORE", KEYS[2], ARGV[6]) and redis.call("ZCARD", KEYS[2]) >= tonumber(ARGV[4]) then return "capped" end
redis.call("ZADD", KEYS[1], ARGV[2], ARGV[1])
redis.call("ZADD", KEYS[2], ARGV[5], ARGV[6])
return "ok"`;

// Stop following an item, unless ARGV[2] is set and its time is no longer that lease: a run that ended during the look
// set its time to now, and that run's look must still come. KEYS: the due set, the project's set. ARGV: the due member,
// the lease ("" for none), the item.
const WORK_UNSCHEDULE = `-- work-unschedule
if ARGV[2] ~= "" then
  local score = redis.call("ZSCORE", KEYS[1], ARGV[1])
  if score and tonumber(score) ~= tonumber(ARGV[2]) then return "kept" end
end
redis.call("ZREM", KEYS[1], ARGV[1])
redis.call("ZREM", KEYS[2], ARGV[3])
return "ok"`;

// Take the due items of one forge for a look: at most ARGV[2], and none past ARGV[4] looks a minute across the fleet
// (KEYS[3], a counter that lives two minutes) or while the forge's last known budget (KEYS[2]) is under ARGV[5]. Each
// item taken is leased by moving its time ARGV[3] ms on, so no other worker takes it meanwhile; the look then sets its
// real next time. KEYS: the due set, the budget, the minute's counter. ARGV: now, limit, lease ms, cap, floor.
const WORK_CLAIM = `-- work-claim
local remaining = redis.call("GET", KEYS[2])
if remaining and tonumber(remaining) and tonumber(remaining) < tonumber(ARGV[5]) then return {} end
local used = tonumber(redis.call("GET", KEYS[3]) or "0") or 0
local room = tonumber(ARGV[4]) - used
if room <= 0 then return {} end
local items = redis.call("ZRANGEBYSCORE", KEYS[1], "-inf", ARGV[1], "LIMIT", 0, math.min(room, tonumber(ARGV[2])))
for _, item in ipairs(items) do redis.call("ZADD", KEYS[1], tonumber(ARGV[1]) + tonumber(ARGV[3]), item) end
if #items > 0 then
  redis.call("INCRBY", KEYS[3], #items)
  redis.call("PEXPIRE", KEYS[3], 120000)
end
return items`;

/**
 * `makeWorkStore({ redis, now, prefix })`. `noteRun` is the run hook's write; `update` the look's and the gate's;
 * `read` and `aliasOf` the reads; `joinPullRequest` the look's join of a job's own pull request to its issue; `schedule`,
 * `unschedule` and `claim` the looks' due sets; `noteRate` a forge's budget as its last answer said; `noteTitle`,
 * `keepTitle` and `titlesOf` the titles (`redact` the writer's redactor, with this host's own secrets in it). Each answers
 * an outcome word and never throws past a Valkey error, which it returns as `{ error }` so the caller logs a code, never a
 * value.
 */
export function makeWorkStore({ redis, now = Date.now, prefix = WORK_PREFIX, redact = undefined }) {
	async function aliasOf(pullRequest) {
		const item = await redis.get(workAliasKey(pullRequest, prefix));
		return typeof item === "string" && WORK_FORGE_ITEM_RE.test(item) ? item : null;
	}
	const listTitle = (item) => redis.eval(WORK_TITLE_LIST, 1, workTitlesKey(repositoryOfItem(item), prefix), String(now()), item, String(WORK_KEPT_MS), String(WORK_TITLES_LISTED));
	/** The record a run's facts go to: its own item, or the issue a pull request was joined to. Throws on a Valkey error. */
	async function itemOfRun(fact) {
		return fact.pullRequest !== null ? (await aliasOf(fact.pullRequest)) ?? fact.item : fact.item;
	}
	/**
	 * The one write: `change(current, at)` answers the next record, `current` itself for no change, or null to write
	 * nothing. `create` says whether an item with no record gets one (a run does; a look or a gate decision does not, since
	 * a record that expired must not come back with no runs). Answers "ok", "unchanged", "gone", "newer", "too-large",
	 * "contended" or `{ error }`.
	 */
	async function update(item, change, { create = false } = {}) {
		try {
			for (let i = 0; i < CAS_TRIES; i++) {
				const at = now();
				const raw = await redis.get(workRecordKey(item, prefix));
				const parsed = workRecordOf(raw);
				if (parsed?.newer) return "newer";
				if (parsed === null && !create) return "gone";
				// A record this release cannot read is replaced, as an unreadable file would be: the runs it held are lost,
				// which the next write says by starting from nothing rather than refusing every write after it.
				const current = parsed ?? emptyWorkRecord(item, at);
				const next = change(current, at);
				if (next === null || next === current) return "unchanged";
				const from = raw === null ? 0 : parsed !== null ? parsed.gen : genOfRaw(raw);
				const text = JSON.stringify({ ...next, gen: from + 1 });
				if (Buffer.byteLength(text) > WORK_RECORD_MAX_BYTES) return "too-large";
				const answer = await redis.eval(WORK_CAS, 2, workRecordKey(item, prefix), workFactsKey(item, prefix), String(from), text, String(WORK_KEPT_MS), JSON.stringify(workFactsOf(next)));
				if (answer === "ok" || answer === "newer") return answer;
				await new Promise((resolve) => setTimeout(resolve, 1 + Math.floor(Math.random() * CAS_JITTER_MS)));
			}
			return "contended";
		} catch (error) {
			return { error: error?.code ?? "valkey" };
		}
	}
	/**
	 * `change(value)` written over the value beside the record under `key`, read by `read` and written by `write` ("" for none), tried
	 * again where another writer came between: `{ value, wrote? }` or `{ error }`. A later release's value is read as nothing and never
	 * written over. Throws on a Valkey error.
	 */
	async function changeBeside(key, read, write, change) {
		for (let i = 0; i < CAS_TRIES; i++) {
			const raw = await redis.get(key);
			// One rule for both values: a whole number past 1 as `v` is a later release's.
			if (settledNewer(raw)) return { error: "newer" };
			const value = read(raw);
			const next = change(value);
			if (next === value) return { value };
			const wrote = await redis.eval(BESIDE_CAS, 1, key, raw ?? "", write(next), String(WORK_KEPT_MS));
			if (wrote === 1) return { value: next, wrote: true };
			await new Promise((resolve) => setTimeout(resolve, 1 + Math.floor(Math.random() * CAS_JITTER_MS)));
		}
		return { error: "contended" };
	}
	/** `change(list)` written over what is settled on `item`: `{ settled, wrote? }` or `{ error }`. Throws on a Valkey error. */
	const changeSettled = (item, change) => changeSettledAt(workSettledKey(item, prefix), settledOf, change);
	async function changeSettledAt(key, read, change) {
		const { value, ...got } = await changeBeside(key, read, (list) => (list.length === 0 ? "" : JSON.stringify({ v: SETTLED_VERSION, answers: list })), change);
		return got.error !== undefined ? got : { ...got, settled: value };
	}
	return {
		aliasOf,
		itemOfRun,
		update,
		/** The record of `item`: `{ record }` (null when there is none), `{ newer: true }`, or `{ error }`. */
		async read(item) {
			if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return { error: "item-invalid" };
			try {
				const got = workRecordOf(await redis.get(workRecordKey(item, prefix)));
				return got?.newer ? { newer: true } : { record: got };
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/**
		 * Add one run record's facts to its item's record: "ok", "unchanged" (nothing new), "newer" (a newer release's
		 * record, left as it is), "too-large", "contended" (every try lost a race), or `{ error }`. A run on a pull request
		 * joined to its issue is written to the issue's record (`itemOfRun`).
		 */
		async noteRun(fact) {
			let item;
			try {
				item = await itemOfRun(fact);
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
			return update(item, (current, at) => {
				const next = mergeWorkRun(current, fact, at);
				if (next === current) return current;
				// The item's type and project are its first run's: a later run cannot move an item to another project. A run
				// on a joined pull request lands on an issue.
				// The project is the FIRST run's, even when that was none: a project taken from a later run would give the item
				// a second due member (`<project> <item>` beside `- <item>`) once its repository joined a project.
				const first = current.runs.length === 0;
				return { ...next, type: current.type ?? (item === fact.item ? fact.type : "issue"), project: first ? fact.project ?? null : current.project ?? null };
			}, { create: true });
		},
		/**
		 * Join a job's own pull request to its issue's record, so a run on the pull request (a review trigger, a comment on
		 * it) is listed with the issue's runs. The look calls this only after its own-pull-request test passed.
		 */
		async joinPullRequest(pullRequest, item) {
			if (!WORK_FORGE_ITEM_RE.test(pullRequest) || !WORK_FORGE_ITEM_RE.test(item)) return { error: "item-invalid" };
			try {
				await redis.set(workAliasKey(pullRequest, prefix), item, "PX", WORK_KEPT_MS);
				return "ok";
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/**
		 * Fold a pull request's own record into its issue's, once the two are joined: its runs not already listed are added
		 * whole, and the pull request's record and its place in the due sets go. A run already on the issue keeps the
		 * issue's entry. "ok", "unchanged" when the pull request had no record, or the update's word.
		 */
		async foldPullRequest(pullRequest, item, kind) {
			try {
				// Issue #1568: what was settled on the pull request is settled on its issue, before its own copy goes. First, and with or
				// without a record: a run settles an answer as it starts, and its record comes only at its end.
				const settled = settledOf(await redis.get(workSettledKey(pullRequest, prefix)));
				if (settled.length > 0 && (await changeSettled(item, (list) => mergeSettled(list, settled))).error === undefined) await redis.del(workSettledKey(pullRequest, prefix));
				// Issue #1573: and a test somebody has still to do is the issue's, before a merge gate asks about it there.
				const rawTests = await redis.get(workTestsKey(pullRequest, prefix));
				// A later release's list stays where it is, and the gate, which reads it there, says it is not known.
				const tests = settledNewer(rawTests) ? null : personTestsOf(rawTests);
				if (tests !== null) {
					const moved = await changeBeside(workTestsKey(item, prefix), personTestsOf, personTestsText, (current) => testsTogether(current, tests));
					if (moved.error !== undefined) return moved;
					// Only what was moved goes: what a review wrote there meanwhile stays, and the merge gate reads that list too.
					await redis.eval(BESIDE_CAS, 1, workTestsKey(pullRequest, prefix), rawTests, "", String(WORK_KEPT_MS));
				}
				const got = workRecordOf(await redis.get(workRecordKey(pullRequest, prefix)));
				if (got === null || got.newer) return "unchanged";
				const answer = await update(item, (current, at) => foldWorkRuns(current, got, at));
				if (answer === "ok" || answer === "unchanged") {
					await redis.del(workRecordKey(pullRequest, prefix), workFactsKey(pullRequest, prefix), workTitleKey(pullRequest, prefix), workLabelsKey(pullRequest, prefix), workSaidKey(pullRequest, prefix), workMergerKey(pullRequest, prefix));
					await redis.zrem(workDueKey(kind, prefix), workDueMember(pullRequest, got.project));
					await redis.zrem(workOpenKey(isProjectId(got.project) ? got.project : null, prefix), pullRequest);
				}
				return answer;
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/**
		 * Follow `item` with its next look at `at`: "ok", "capped" (past a bound: not followed), "kept" (`leasedTo` given
		 * and a run moved the item's time off that lease, which stands), or `{ error }`.
		 */
		async schedule(item, kind, at, project = null, { leasedTo = null } = {}) {
			if (!WORK_FORGE_ITEM_RE.test(item) || !DUE_KINDS.includes(kind) || !Number.isSafeInteger(at)) return { error: "item-invalid" };
			const bucket = isProjectId(project) ? project : null;
			try {
				return await redis.eval(WORK_SCHEDULE, 2 + DUE_KINDS.length, workDueKey(kind, prefix), workOpenKey(bucket, prefix), ...DUE_KINDS.map((k) => workDueKey(k, prefix)), workDueMember(item, bucket), String(at), String(WORK_DUE_MAX), String(bucket === null ? 0 : WORK_DUE_PROJECT_MAX), String(now()), item, Number.isSafeInteger(leasedTo) ? String(leasedTo) : "");
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/**
		 * Stop following `item`: "ok", or "kept" when `leasedTo` is given and the item's time moved off that lease since
		 * it was claimed (a run ended meanwhile, whose look must still come), or `{ error }`.
		 */
		async unschedule(item, kind, project = null, { leasedTo = null } = {}) {
			const bucket = isProjectId(project) ? project : null;
			try {
				return await redis.eval(WORK_UNSCHEDULE, 2, workDueKey(kind, prefix), workOpenKey(bucket, prefix), workDueMember(item, bucket), Number.isSafeInteger(leasedTo) ? String(leasedTo) : "", item);
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/**
		 * The items of `kind` due for a look, each `{ item, project, leasedTo }`, leased for `leaseMs`: a list, empty past
		 * the caps, or `{ error }`.
		 */
		async claim(kind, { limit, leaseMs, perMinute, floor }) {
			const at = now();
			try {
				const members = await redis.eval(WORK_CLAIM, 3, workDueKey(kind, prefix), workRateKey(kind, prefix), workLooksKey(kind, Math.floor(at / 60_000), prefix), String(at), String(limit), String(leaseMs), String(perMinute), String(floor));
				return (Array.isArray(members) ? members : []).map(parseWorkDueMember).filter((m) => m !== null).map((m) => ({ ...m, leasedTo: at + leaseMs }));
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/**
		 * Keep `raw` as `item`'s title, cleaned (`workTitleOf`), for as long as a record is kept from its last write: "ok",
		 * "unchanged" for a title there is nothing of, or `{ error }`. A pull request joined to its issue keeps none: its
		 * record is the issue's, and its own title would name the task by what was done for it. `asOf` is when `raw` was
		 * read from the forge, where that is not now: "older" for one the kept title was known true after (its key's time
		 * says when: a write and an unchanged look both set it), as a job that waited a week for its date can bring.
		 * `openedBy` is who opened it (`workLoginOf`), or null to keep the one it has.
		 */
		async noteTitle(item, raw, { asOf = null, openedBy = null } = {}) {
			if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return { error: "item-invalid" };
			const title = workTitleOf(raw, redact);
			if (title === null) return "unchanged";
			try {
				if ((await aliasOf(item)) !== null) return "unchanged";
				if (Number.isSafeInteger(asOf)) {
					const left = Number(await redis.pttl(workTitleKey(item, prefix)));
					if (left > 0 && now() - (WORK_KEPT_MS - left) > asOf) return "older";
				}
				await redis.eval(WORK_TITLE_SET, 1, workTitleKey(item, prefix), title, workLoginOf(openedBy) ?? "", String(WORK_KEPT_MS));
				await listTitle(item);
				return "ok";
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/**
		 * A look that found the item unchanged (a 304 carries no title) keeps its title as long as the record it just wrote:
		 * "ok", "none" for an item with no title kept (followed since before titles were, or its key was lost), or `{ error }`.
		 */
		async keepTitle(item) {
			if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return { error: "item-invalid" };
			try {
				if (Number(await redis.pexpire(workTitleKey(item, prefix), WORK_KEPT_MS)) !== 1) return "none";
				await listTitle(item);
				return "ok";
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/**
		 * The labels a look read on `item` (issue #1572): "ok", or `{ error }`. `null`, for a look that read none (a 304 carries no
		 * label, and a forge may say none), keeps the ones it has as long as the record: "ok", or "none" where there are none kept.
		 */
		async noteLabels(item, labels) {
			if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return { error: "item-invalid" };
			const key = workLabelsKey(item, prefix);
			try {
				if (labels === null) return Number(await redis.pexpire(key, WORK_KEPT_MS)) === 1 ? "ok" : "none";
				await redis.set(key, JSON.stringify(workLabelsOf(labels) ?? []), "PX", WORK_KEPT_MS);
				return "ok";
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/** The labels of `items`, `{ labels: { [item]: [..] } }` with an item nobody read them of left out, or `{ error }`. */
		async labelsOf(items) {
			const asked = [...new Set(Array.isArray(items) ? items : [])].filter((item) => typeof item === "string" && WORK_ITEM_RE.test(item)).slice(0, WORK_TITLES_READ);
			if (asked.length === 0) return { labels: {} };
			try {
				const got = await redis.mget(...asked.map((item) => workLabelsKey(item, prefix)));
				const read = (raw) => { try { return workLabelsOf(JSON.parse(raw)); } catch { return null; } };
				return { labels: Object.fromEntries(asked.map((item, i) => [item, typeof got?.[i] === "string" ? read(got[i]) : null]).filter(([, labels]) => labels !== null)) };
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/**
		 * What a review of `item` found (issue #1310), added to the newest kept: "ok", or `{ error }`. Written before the verdict
		 * the record gets, so a follow-up that reads the record finds what it carries; a review whose findings are already kept is
		 * kept once.
		 */
		async noteFindings(item, review) {
			if (typeof item !== "string" || !WORK_FORGE_ITEM_RE.test(item)) return { error: "item-invalid" };
			try {
				const kept = workFindingsOf(await redis.get(workFindingsKey(item, prefix))).filter((r) => r.runId !== review.runId);
				const reviews = [...kept, review].slice(-WORK_FINDINGS_REVIEWS_KEPT);
				await redis.set(workFindingsKey(item, prefix), JSON.stringify({ v: 1, reviews }), "PX", WORK_KEPT_MS);
				return "ok";
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/** What the reviews of `items` found, `{ findings: { [item]: [{ runId, head, pr, at, findings }] } }`, or `{ error }`. */
		async findingsOf(items) {
			const asked = [...new Set(Array.isArray(items) ? items : [items])].filter((item) => typeof item === "string" && WORK_ITEM_RE.test(item)).slice(0, WORK_RECORDS_READ);
			if (asked.length === 0) return { findings: {} };
			try {
				const got = await redis.mget(...asked.map((item) => workFindingsKey(item, prefix)));
				return { findings: Object.fromEntries(asked.map((item, i) => [item, workFindingsOf(got?.[i])]).filter(([, reviews]) => reviews.length > 0)) };
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/**
		 * Settle `entries` on `item` (issue #1568), or on the issue a pull request was joined to, and answer everything settled there:
		 * `{ settled }`, or `{ error }`. Its keeping starts again, so what a task settled stays for as long as runs come to it.
		 */
		async settle(item, entries = []) {
			if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return { error: "item-invalid" };
			try {
				const at = (await aliasOf(item)) ?? item;
				const got = await changeSettled(at, (list) => mergeSettled(list, entries));
				if (Array.isArray(got.settled) && got.settled.length > 0 && got.wrote !== true) await redis.pexpire(workSettledKey(at, prefix), WORK_KEPT_MS);
				return got;
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/**
		 * Change the finish line of `item` (issue #1568), or of the issue a pull request was joined to, by `change(finish)`, `finish` null
		 * for none: `{ finish, item, wrote? }`, `item` the one it is kept under, or `{ error }`. Its keeping starts again, as what is settled does.
		 */
		async changeFinish(item, change) {
			if (typeof item !== "string" || !WORK_FORGE_ITEM_RE.test(item)) return { error: "item-invalid" };
			try {
				const at = (await aliasOf(item)) ?? item;
				const key = workFinishKey(at, prefix);
				const { value, ...got } = await changeBeside(key, finishOf, (next) => (next === null ? "" : finishText(next)), change);
				if (got.error !== undefined) return got;
				if (value !== null && got.wrote !== true) await redis.pexpire(key, WORK_KEPT_MS);
				return { ...got, finish: value, item: at };
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/**
		 * Whether a finding with this title went on `item` as a comment before (issue #1835): "said", "unknown" where its forge gave no answer to it, or null; and
		 * keep that one did, by one of those two words. Both throw where Valkey did not answer.
		 */
		joinedBefore: async (item, title) => { const kept = await redis.get(workJoinedKey(item, title, prefix)); return kept === null ? null : kept === "said" ? "said" : "unknown"; },
		noteJoined: async (item, title, how) => { await redis.set(workJoinedKey(item, title, prefix), how, "PX", WORK_KEPT_MS); },
		/** Say on the record of `item` that a person's test of it was lost (issue #1573): whether that is written. */
		async testsLost(item) {
			const wrote = await update((await aliasOf(item)) ?? item, (current) => (current.personTests === "lost" ? current : { ...current, personTests: "lost" }), { create: true });
			return wrote === "ok" || wrote === "unchanged";
		},
		/**
		 * Change the tests of `item` that only a person can do (issue #1573), or of the issue a pull request was joined to, by
		 * `change(current)`, null for none: `{ tests, wrote? }`, `tests` the value as it then stands, or `{ error }`. Its keeping starts
		 * again, by a read (`change` that answers what it was given) too. `own` takes the item as it is, joined or not.
		 */
		async changeTests(item, change, { own = false } = {}) {
			if (typeof item !== "string" || !WORK_FORGE_ITEM_RE.test(item)) return { error: "item-invalid" };
			try {
				const key = workTestsKey(own ? item : (await aliasOf(item)) ?? item, prefix);
				const { value, ...got } = await changeBeside(key, personTestsOf, personTestsText, change);
				if (got.error !== undefined) return got;
				if (value !== null && got.wrote !== true) await redis.pexpire(key, WORK_KEPT_MS);
				return { ...got, tests: value };
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/** The finish line of `item`, `{ finish }`, null for none, or `{ error }`: a page's read, which leaves its keeping as it is. */
		async finishLineOf(item) {
			if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return { finish: null };
			try {
				return { finish: finishOf(await redis.get(workFinishKey((await aliasOf(item)) ?? item, prefix))) };
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/** What is settled on `item`, `{ settled }`, or `{ error }`: a page's read, which leaves its keeping as it is. */
		async settledOn(item) {
			if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return { settled: [] };
			try {
				return { settled: settledOf(await redis.get(workSettledKey((await aliasOf(item)) ?? item, prefix))) };
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/** Take the answer `id` off `item`, so pi may ask again: `{ dropped }`, null where it is not there any more, or `{ error }`. */
		async dropSettled(item, id) {
			if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return { error: "item-invalid" };
			try {
				let dropped = null;
				const got = await changeSettled((await aliasOf(item)) ?? item, (list) => {
					dropped = list.find((e) => e.id === id) ?? null;
					return dropped === null ? list : list.filter((e) => e !== dropped);
				});
				return got.error !== undefined ? got : { dropped };
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/**
		 * What `project` keeps for every run of it (issue #1568), `{ settled }` or `{ error }`. A run's read (`keep`) starts its keeping again,
		 * so it stays for as long as the project's runs come to it; a page's leaves it as it is.
		 */
		async settledForProject(project, { keep = false } = {}) {
			if (!isProjectId(project)) return { error: "project-invalid" };
			try {
				const key = projectSettledKey(project, prefix);
				const settled = projectSettledOf(await redis.get(key));
				if (keep && settled.length > 0) await redis.pexpire(key, WORK_KEPT_MS);
				return { settled };
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/** Keep `entries` for every run of `project`: a person's act alone. `source` says what they are (`PROJECT_SETTLED_SOURCES`), `item` where they were given and `run` the run that asked. `replaces`
		 * the ids the person was told it takes off (`replacedBy`): where it would take another, nothing is written. `instead` is the one it stands in place of
		 * (issue #1745), in the same write, and nothing is written where that one is gone. `{ settled }` or `{ error }`, `moved` for either. */
		async keepForProject(project, entries, { source = "answer", item, run, replaces = [], instead } = {}) {
			if (!isProjectId(project)) return { error: "project-invalid" };
			// One that a list would not hold is refused here: left out below, it would be lost with a yes, and in place of another take that one with it.
			if (projectEntries(entries, { source, item, run }).length !== entries.length) return { error: "entry-invalid" };
			try {
				let moved = false;
				const got = await changeSettledAt(projectSettledKey(project, prefix), projectSettledOf, (whole) => {
					const kept = projectEntries(entries, { source, item, run });
					const list = whole.filter((e) => e.id !== instead);
					if (instead !== undefined && list.length === whole.length) {
						moved = true;
						return whole;
					}
					moved = replacedBy(list, kept).some(({ entry }) => !replaces.includes(entry.id));
					return moved ? whole : mergeSettled(list, kept);
				});
				return moved && got.error === undefined ? { error: "moved" } : got;
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/** Take the entries `ids` off `project`'s list: `{ dropped }`, the ones that were there, or `{ error }`. */
		async dropForProject(project, ids) {
			if (!isProjectId(project)) return { error: "project-invalid" };
			try {
				let dropped = [];
				const got = await changeSettledAt(projectSettledKey(project, prefix), projectSettledOf, (list) => {
					dropped = list.filter((e) => ids.includes(e.id));
					return dropped.length === 0 ? list : list.filter((e) => !dropped.includes(e));
				});
				return got.error !== undefined ? got : { dropped };
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/**
		 * The records of `items`, `{ records }` by item (none for one that has no record or one this release cannot read, which
		 * `unread` counts), or `{ error }`: at most `WORK_RECORDS_READ`, the first ones, in one command. For a reader that sums
		 * many items and shows none whole.
		 */
		async readMany(items) {
			const asked = [...new Set(Array.isArray(items) ? items : [])].filter((item) => typeof item === "string" && WORK_ITEM_RE.test(item)).slice(0, WORK_RECORDS_READ);
			if (asked.length === 0) return { records: {}, unread: 0 };
			try {
				const raws = await redis.mget(...asked.map((item) => workRecordKey(item, prefix)));
				const got = asked.map((_item, i) => (typeof raws?.[i] === "string" ? workRecordOf(raws[i]) ?? { newer: true } : null));
				return { records: Object.fromEntries(asked.map((item, i) => [item, got[i]]).filter(([, record]) => record !== null && record.newer !== true)), unread: got.filter((record) => record?.newer === true).length };
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/**
		 * The titles of `items`, `{ titles: { [item]: title }, openedBy: { [item]: login } }` with the ones that have none left
		 * out, or `{ error }`. Cleaned again as they are read: anything with the Valkey's URL can write these keys.
		 */
		async titlesOf(items) {
			const asked = [...new Set(Array.isArray(items) ? items : [])].filter((item) => typeof item === "string" && WORK_ITEM_RE.test(item)).slice(0, WORK_TITLES_READ);
			if (asked.length === 0) return { titles: {}, openedBy: {} };
			try {
				const got = await redis.mget(...asked.map((item) => workTitleKey(item, prefix)));
				const parts = asked.map((item, i) => [item, titleParts(got?.[i], redact)]).filter(([, p]) => p.title !== null);
				return { titles: Object.fromEntries(parts.map(([item, p]) => [item, p.title])), openedBy: Object.fromEntries(parts.filter(([, p]) => p.openedBy !== null).map(([item, p]) => [item, p.openedBy])) };
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/**
		 * Who merged the pull request a look read (issue #1699), `merged` `{ pr, by }`: "ok", or `{ error }`. `null`, for a look that read none (it did
		 * not change, or it is not merged), keeps the one there is as long as the record: "ok", or "none" where there is none.
		 */
		async noteMerger(item, merged) {
			if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return { error: "item-invalid" };
			const key = workMergerKey(item, prefix);
			try {
				if (merged === null) return Number(await redis.pexpire(key, WORK_KEPT_MS)) === 1 ? "ok" : "none";
				await redis.set(key, JSON.stringify({ v: 1, pr: merged.pr, by: workLoginOf(merged.by) }), "PX", WORK_KEPT_MS);
				return "ok";
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/** The one kept, `{ pr, by }`, each judged again, null for none or a later release's, or `{ error }`. A pull request joined to its issue reads the issue's. */
		async mergerOf(item) {
			if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return null;
			try {
				const got = JSON.parse((await redis.get(workMergerKey((await aliasOf(item)) ?? item, prefix))) ?? "null");
				return got?.v === 1 && Number.isSafeInteger(got.pr) ? { pr: got.pr, by: workLoginOf(got.by) } : null;
			} catch (error) {
				return error instanceof SyntaxError ? null : { error: error?.code ?? "valkey" };
			}
		},
		/** A forge's budget as its last answer said: `remaining` calls until `resetAt` (ms), kept until then. */
		async noteRate(kind, remaining, resetAt) {
			if (!Number.isSafeInteger(remaining) || remaining < 0 || !Number.isSafeInteger(resetAt)) return "unchanged";
			const ttl = Math.min(Math.max(resetAt - now(), 1_000), 3_600_000);
			try {
				await redis.set(workRateKey(kind, prefix), String(remaining), "PX", ttl);
				return "ok";
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
	};
}

/**
 * The items of `repositories` (`github:acme/web`) that have a title kept, each with it, the last written first, at most `WORK_TITLES_READ` in all:
 * `[{ item, title }]` (issue #1698). For the console too, which compares a task a person is writing with them. Throws where Valkey did not answer.
 */
export async function readTitlesIn(redis, repositories, { prefix = WORK_PREFIX, redact = undefined } = {}) {
	const lists = await Promise.all([...new Set(repositories.map((r) => String(r).toLowerCase()))].map((r) => redis.zrevrange(workTitlesKey(r, prefix), 0, WORK_TITLES_READ - 1, "WITHSCORES")));
	const items = lists.flatMap((list) => list.flatMap((v, i) => (i % 2 === 0 && WORK_ITEM_RE.test(v) ? [{ item: v, at: Number(list[i + 1]) }] : [])))
		.sort((a, b) => b.at - a.at).slice(0, WORK_TITLES_READ).map(({ item }) => item);
	if (items.length === 0) return [];
	const raws = await redis.mget(...items.map((item) => workTitleKey(item, prefix)));
	return items.map((item, i) => ({ item, title: titleParts(raws?.[i], redact).title })).filter(({ title }) => title !== null);
}

/**
 * The lane facts of a record (`workFactsKey`): references, numbers, closed words and times, nothing a lane or a card on
 * the board does not use. The runs are summed up as how many, when the last one ended, and since issue #1357 the last one
 * itself (`last`: its id, flow, trigger row, cause and how it ended) and the checks' whole count, which a card says. Facts
 * an older worker wrote have neither: a card then says what it has ("checks passed", no count).
 */
export function workFactsOf(record) {
	const pr = record.pr ?? null;
	const runs = Array.isArray(record.runs) ? record.runs : [];
	const last = runs.reduce((newest, r) => (newest === null || (r.endedAt ?? 0) > (newest.endedAt ?? 0) ? r : newest), null);
	return {
		v: WORK_RECORD_VERSION,
		item: record.item,
		type: record.type ?? null,
		project: record.project ?? null,
		pr: pr === null ? null : { number: pr.number, state: pr.state ?? null, draft: pr.draft === true, ours: typeof pr.ours === "boolean" ? pr.ours : null, closedAt: pr.closedAt ?? null, movedAt: pr.movedAt ?? null },
		checks: record.checks ? { state: record.checks.state ?? null, unit: record.checks.unit ?? null, passed: record.checks.passed ?? null, failed: record.checks.failed ?? null, pending: record.checks.pending ?? null } : null,
		review: record.review ?? null,
		mergeable: record.mergeable ?? null,
		measured: record.measured !== false,
		gate: record.gate ? { outcome: record.gate.outcome ?? null, reason: record.gate.reason ?? null, mode: record.gate.mode ?? null, at: record.gate.at ?? null, ...(Number.isSafeInteger(record.gate.pr) && { pr: record.gate.pr }) } : null,
		itemState: record.itemState ?? null,
		closedAt: record.closedAt ?? null,
		// Issue #1572: how an issue closed, where its forge says: `completed`, `not-planned`, or `closed` for one that keeps no reason.
		...(["completed", "not-planned", "closed"].includes(record.closedAs) && record.itemState === "closed" ? { closedAs: record.closedAs } : {}),
		...(Number.isSafeInteger(record.firstMergedAt) ? { firstMergedAt: record.firstMergedAt } : {}),
		...(record.unreadable === true ? { unreadable: true } : {}),
		...(record.itemUnread === true ? { itemUnread: true } : {}),
		look: record.look ?? null,
		runs: runs.length,
		lastRunAt: last?.endedAt || null,
		last: last === null ? null : { runId: last.runId ?? null, flow: last.flow ?? null, triggerIndex: last.triggerIndex ?? null, cause: last.cause ?? null, outcome: last.outcome ?? null, reason: last.reason ?? null, final: last.final === true, ran: last.endedUnstarted === true ? false : typeof last.ran === "boolean" ? last.ran : null },
		// Issue #1309 part 3: whether a failed check or a conflict goes back to its job or waits for a person (`laneOf`), and
		// since issue #1357 for what and which round of how many, which the board says; how many went, what one task may cost, and
		// when a person asked for one more. Closed words, numbers and a time, no signature and no check.
		// Issue #1310: the newest review's word and how many it found, for every role; its keys and lines are the findings key's.
		verdict: Array.isArray(record.verdicts) && record.verdicts.length > 0 ? verdictFacts(record.verdicts.at(-1)) : null,
		followUp: record.followUps?.state ? { word: record.followUps.state.word ?? null, why: record.followUps.state.why ?? null, cause: record.followUps.state.cause ?? null, try: record.followUps.state.try ?? null, of: record.followUps.state.of ?? null, ...(Number.isSafeInteger(record.followUps.state.limit) && { limit: record.followUps.state.limit }), ...(typeof record.followUps.state.machine === "string" && { machine: record.followUps.state.machine }), ...followUpNumbers(record.followUps), ...(Number.isSafeInteger(record.followUps.again?.at) && { asked: record.followUps.again.at }), ...endFacts(record) } : null,
		spentMicros: record.spentMicros ?? 0,
		// Issue #1606: what the credit that comes with a plan paid beside it.
		...(Number.isSafeInteger(record.creditMicros) && record.creditMicros > 0 && { creditMicros: record.creditMicros }),
		since: record.since ?? null,
		lookedAt: record.lookedAt ?? null,
	};
}

/** How a person said the task ends (issue #1568), where they did: closed words and a time, which the lane and a card stand on. */
const endFacts = (record) => {
	const end = taskEndFacts(record);
	return end === null ? {} : { end };
};
/** A verdict entry as the lane facts carry it: no signature, no run of its own, nothing an agent wrote. */
const verdictFacts = (v) => ({ head: v?.head ?? null, pr: v?.pr ?? null, verdict: v?.verdict ?? null, reason: v?.reason ?? null, count: Number.isSafeInteger(v?.count) ? v.count : null, ...testCounts(v), by: v?.by ?? null, at: v?.at ?? null });
/**
 * What a verdict says of tests nobody ran (issue #1573), closed words alone, or nothing: `missing` how many of its findings are one the
 * pipeline can run, `yours` how many only a person can do, `asked` whether that person was asked with a To do, and `unasked` why not:
 * they said already what came of it (`reported`), or were asked as often as one task may ask (`limit`).
 */
export const YOURS_UNASKED = Object.freeze(["reported", "limit"]);
const testCounts = (v) => ({ ...(Number.isSafeInteger(v?.missing) && v.missing > 0 && { missing: v.missing }), ...(Number.isSafeInteger(v?.yours) && v.yours > 0 && { yours: v.yours, asked: v.asked === true, ...(YOURS_UNASKED.includes(v.unasked) && { unasked: v.unasked }) }) });

/**
 * `target` with `source`'s runs folded in: a run `target` does not list is added whole, with its spend; the total is
 * worked out again, and the newest 50 kept. `target` itself when nothing was added.
 */
export function foldWorkRuns(target, source, at) {
	const have = new Set(target.runs.map((r) => r.runId));
	const added = source.runs.filter((r) => !have.has(r.runId));
	// Issue #1573: that a review named a person's test, or that one was lost, is the issue's too.
	const personTests = [target.personTests, source.personTests].includes("lost") ? "lost" : target.personTests ?? source.personTests;
	if (personTests !== target.personTests) target = { ...target, personTests, updatedAt: at };
	if (added.length === 0) return target;
	const runs = [...target.runs, ...added].sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
	let spentEarlierMicros = target.spentEarlierMicros;
	for (const dropped of runs.splice(WORK_RUNS_KEPT)) spentEarlierMicros += dropped.settledMicros;
	return { ...target, runs, spentEarlierMicros, spentMicros: runs.reduce((sum, r) => sum + r.settledMicros, spentEarlierMicros), ...creditSum(target, added.reduce((sum, r) => sum + (r.creditMicros ?? 0), 0)), updatedAt: at };
}

/** The `gen` of a stored value this release cannot read as a record, so the compare-and-set can still replace it. */
function genOfRaw(raw) {
	try {
		const gen = JSON.parse(raw)?.gen;
		return Number.isSafeInteger(gen) ? gen : 0;
	} catch {
		return 0;
	}
}

/**
 * What was reviewed of an item, newest first, `[{ head, verdict, findings?, holds?, missing?, yours?, bare? }]`, for a review that asks whether its change was
 * judged already (issue #1568, merge-review.mjs `sameChange`). `findings` only where they are known whole. Empty where nothing answered.
 */
export function makeReviewedBefore({ store }) {
	return async (item) => {
		const target = (await store.aliasOf(item)) ?? item;
		const [got, kept] = await Promise.all([store.read(target), store.findingsOf([target])]);
		if (got.error !== undefined || got.newer || !got.record || kept.error !== undefined) return [];
		return (got.record.verdicts ?? []).toReversed().map((v) => {
			const own = (kept.findings?.[target] ?? []).find((r) => r.runId === v.runId && r.head === v.head);
			const findings = v.count === 0 ? [] : own !== undefined && own.findings.length === v.count ? own.findings : undefined;
			// Issue #1573: a verdict that names a person's tests without their words is one whose words are gone: it is asked again.
			const yours = own?.yours ?? [];
			if ((v.yours ?? 0) !== yours.length) return { head: v.head, verdict: v.verdict };
			return { head: v.head, verdict: v.verdict, ...(findings !== undefined && { findings }), ...(own?.holds !== undefined && { holds: own.holds }), ...(own?.missing !== undefined && { missing: own.missing }), ...(yours.length > 0 && { yours }), ...(own?.bare !== undefined && { bare: own.bare }) };
		});
	};
}

/**
 * The run hook (`recordRun` in start.mjs): never awaited by its caller, never throws, logs a code and never a value.
 * A run on an item puts the item on its forge's due set at once (`schedule`, with `now`), so the look finds the pull
 * request the run opened; an item past the bounds is not followed, which its record says (`look: "capped"`). `onRun({ job,
 * item, final })` runs between the two (issue #1309 part 3): what the run pushed is noted before the look that judges it.
 */
export function makeWorkRecorder({ store, onRun = null, log = () => {}, now = Date.now }) {
	return async ({ job, record, final, runId, project = null, pausedMs = 0, planUsed = null }) => {
		try {
			const fact = workRunOf({ job, record, final, runId, project, pausedMs, planUsed });
			if (fact === null) return;
			const answer = await store.noteRun(fact);
			if (answer !== "ok" && answer !== "unchanged") {
				log("work_record_skipped", { runId: fact.run.runId, reason: typeof answer === "string" ? answer : `valkey-${answer?.error ?? "error"}` });
				return;
			}
			if (typeof store.schedule !== "function") return;
			const item = await store.itemOfRun(fact);
			// Nothing to look at on a forge, and nothing to send back to a pull request.
			if (!WORK_FORGE_ITEM_RE.test(item)) return;
			const kind = item.slice(0, item.indexOf(":"));
			if (onRun !== null) await Promise.resolve(onRun({ job, item, final: fact.final, runId: fact.run.runId, outcome: fact.run.outcome, reason: fact.run.reason, started: record.budgetReserved !== false })).catch(() => log("follow_up_push_unread", { runId: fact.run.runId, reason: "error" }));
			// The record's own project, fixed by its first run, so the item is one due member however the projects file moves.
			// A record that could not be read is not followed this time rather than followed under the wrong member.
			const read = await store.read(item);
			if (read.record === undefined || read.record === null) {
				log("work_look_unscheduled", { runId: fact.run.runId, reason: read.error !== undefined ? `valkey-${read.error}` : read.newer ? "newer" : "gone" });
				return;
			}
			const followed = await store.schedule(item, kind, now(), read.record.project ?? null);
			if (followed === "capped") await store.update(item, (current) => (current.look === "capped" ? current : { ...current, look: "capped" }));
			else if (followed === "ok") await store.update(item, (current) => (current.look ? { ...current, look: null } : current));
			else log("work_look_unscheduled", { runId: fact.run.runId, reason: `valkey-${followed?.error ?? "error"}` });
		} catch {
			log("work_record_skipped", { reason: "error" });
		}
	};
}

/**
 * A run's start writes its item's title (issue #1357), so a forge whose look reads none (every one but GitHub until its
 * lab) has titles too, and a first run has one before any look. Never awaited by its caller and never throws; logs a
 * code, never an item or a word of it. A run of pi-dispatch's own (`purpose`) and a cron run on a repository note nothing.
 *
 * `queuedAt` is when the job was queued, which is when the forge said the title; a dated request's item was read again at
 * its date (`deferredStart.read`). A title kept since then stands.
 */
export function makeWorkTitleNote({ store, log = () => {} }) {
	return async (data, queuedAt = null) => {
		try {
			if (data === null || typeof data !== "object" || data.purpose !== undefined || data.cron === true) return;
			const item = workItemOf(data.kind, data.repo, data.target);
			if (item === null || typeof data.target.title !== "string") return;
			const read = data.deferredStart?.read;
			const answer = await store.noteTitle(item, data.target.title, { asOf: Number.isSafeInteger(read) ? read : Number.isSafeInteger(queuedAt) ? queuedAt : null });
			if (answer?.error !== undefined) log("work_title_skipped", { reason: `valkey-${answer.error}` });
		} catch {
			log("work_title_skipped", { reason: "error" });
		}
	};
}

/**
 * The merge gate's decisions on an item's runs (issue #1309): its word and reason, the mode and when, on the item's
 * record, only once a record exists (a decision never makes one). The latest decision by when it was made is kept,
 * whichever run it was on: a decision made earlier but noted later is left out. Never throws; logs a code.
 */
export function makeWorkGateNote({ store, log = () => {} }) {
	const WORD = /^[a-z][a-z-]{0,31}$/;
	return async ({ subject, decision, kept }) => {
		try {
			const item = subject?.type === "cron"
				? workItemOf(subject?.kind, subject?.repo, { type: "pull_request", number: decision?.pullRequest })
				: workItemOf(subject?.kind, subject?.repo, subject?.target);
			if (item === null || !WORD.test(decision?.outcome ?? "") || !Number.isSafeInteger(decision?.at)) return;
			const gate = {
				runId: typeof decision.runId === "string" && RUN_ID_RE.test(decision.runId) ? decision.runId : null,
				outcome: kept === false ? "merged" : decision.outcome,
				reason: typeof decision.reason === "string" && REASON_RE.test(decision.reason) ? decision.reason : null,
				mode: decision.mode === "merge" || decision.mode === "shadow" ? decision.mode : null,
				at: decision.at,
				// Issue #1699: whose it is, since the word stays when a later pull request of the task is merged by somebody else.
				...(Number.isSafeInteger(decision.pullRequest) && { pr: decision.pullRequest }),
			};
			const target = (await store.aliasOf(item)) ?? item;
			// By when it was decided; at the same moment a merged decision is never replaced (the step that merges records
			// "waiting, merge attempted" and then "merged" at one time, and their notes are not awaited in order).
			const held = current => current.gate ?? null;
			const answer = await store.update(target, (current) => (held(current) !== null && (held(current).at > gate.at || (held(current).at === gate.at && held(current).outcome === "merged")) ? current : { ...current, gate }));
			if (answer !== "ok" && answer !== "unchanged" && answer !== "gone") log("work_gate_skipped", { reason: typeof answer === "string" ? answer : `valkey-${answer?.error ?? "error"}` });
		} catch {
			log("work_gate_skipped", { reason: "error" });
		}
	};
}

/** The item a review's change is for: its run's issue, or a schedule's pull request; null for neither. */
export function reviewedItemOf(subject, pullRequest) {
	if (subject?.type !== "cron") return workItemOf(subject?.kind, subject?.repo, subject?.target);
	return Number.isSafeInteger(pullRequest) ? workItemOf(subject.kind, subject.repo, { type: "pull_request", number: pullRequest }) : null;
}

/**
 * A review's verdict on an item (issue #1310): the merge grant's or an automation's own (merge-review.mjs `onReview`), on the
 * item's record with how many findings and their signature, and what it found in the findings key first. The item is the run's
 * issue, or a schedule's pull request; a pull request joined to its issue is written to the issue's. A verdict makes a record
 * where none is, since the review's own run writes one beside it. Never throws; logs a code.
 * Of a review that judged by the task's finish line (issue #1568, `judged`) it keeps what each finding holds the change back for.
 */
export function makeWorkReviewNote({ store, log = () => {} }) {
	return async ({ subject, head, pullRequest = null, verdict = null, reason = null, findings = undefined, runId = null, at, judged = null, tests = null }) => {
		try {
			const item = reviewedItemOf(subject, pullRequest);
			if (item === null || !SHA_RE.test(head ?? "") || !Number.isSafeInteger(at) || ![null, "approve", "reject"].includes(verdict)) return;
			const target = (await store.aliasOf(item)) ?? item;
			const own = typeof runId === "string" && RUN_ID_RE.test(runId) ? runId : null;
			const missing = tests?.missing ?? [];
			const yours = tests?.yours ?? [];
			if (Array.isArray(findings) && findings.length + yours.length > 0 && own !== null) {
				const answer = await store.noteFindings(target, { runId: own, head, pr: Number.isSafeInteger(pullRequest) ? pullRequest : null, at, findings, ...(judged !== null ? { holds: judged.holds, ...(judged.bare !== undefined && { bare: judged.bare }) } : {}), ...(missing.length > 0 ? { missing } : {}), ...(yours.length > 0 ? { yours } : {}) });
				if (answer !== "ok") log("work_review_skipped", { reason: `findings-${answer?.error ?? "error"}` });
			}
			const entry = {
				head,
				pr: Number.isSafeInteger(pullRequest) ? pullRequest : null,
				of: typeof subject.runId === "string" && RUN_ID_RE.test(subject.runId) ? subject.runId : null,
				runId: own,
				verdict,
				reason: typeof reason === "string" && VERDICT_REASON_RE.test(reason) ? reason : null,
				// Null: the image was not asked for findings (an older image), which is no rejection with findings.
				count: Array.isArray(findings) ? findings.length : null,
				sig: Array.isArray(findings) && findings.length > 0 ? reviewSignature(findings.map((f) => f.key)) : null,
				// Issue #1573: how many of those are tests the pipeline can run, how many more only a person can do, and whether a To do asks for them.
				...(missing.length > 0 && { missing: missing.length }),
				...(yours.length > 0 && { yours: yours.length, asked: tests.asked === true, ...(YOURS_UNASKED.includes(tests.unasked) && { unasked: tests.unasked }) }),
				at,
				by: subject.stage === true ? "automation" : "grant",
			};
			const answer = await store.update(target, (current) => {
				const list = Array.isArray(current.verdicts) ? current.verdicts : [];
				if (list.some((v) => v?.head === head && v?.runId === entry.runId && v?.verdict === entry.verdict && v?.reason === entry.reason)) return current;
				// Issue #1573: kept past the verdict, so that a list that goes missing is noticed however many reviews came since.
				return { ...current, ...(yours.length > 0 && current.personTests === undefined && { personTests: "named" }), verdicts: [...list.filter((v) => !(v?.head === head && v?.of === entry.of)), entry].slice(-WORK_VERDICTS_KEPT) };
			}, { create: true });
			if (answer !== "ok" && answer !== "unchanged") log("work_review_skipped", { reason: typeof answer === "string" ? answer : `valkey-${answer?.error ?? "error"}` });
		} catch {
			log("work_review_skipped", { reason: "error" });
		}
	};
}
