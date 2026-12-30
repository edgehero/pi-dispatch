/**
 * The tests of a task that only a person can do (issue #1573, REQ-DELEGATED-MERGE), from the review that named one until a person did it.
 *
 * WHY A LIST OF ITS OWN. A verdict is about one head. The next review may judge by less (a last round is judged by what it was sent for), take over
 * the verdict of an earlier head, or be another automation's, and none of those knows that a person still had something to try. So what is open is
 * the task's, and it stays open until somebody says it is done.
 *
 * THE RULE. The merge gate says yes only when every test ever named on the task is known, and each was reported done on the very change that would
 * merge, or in a report the review of that change had read and that it did not name the test after; anything unread, unwritten, damaged or unclear is
 * not known, which is no merge either. It is read where the merge is decided (merge-gate.mjs, `test-open` and `unknown`), whatever the review of the
 * head said. A person may merge all the same: that is theirs to judge.
 *
 * WHO SAYS IT IS DONE: the person who reports the To do (review-todo.mjs) as done. Reported as something that cannot be done it stays open, with
 * their reason beside it. What they said goes to the next review as data. A test done for one change is not asked for again on that change, its default
 * branch brought in or not. A change that moved on may bring it back: a review says so by naming it again, and one that began before the report did not
 * read it, so the test is open there too. `PERSON_ASKS_MAX` times a person is asked on one task, and after that it stays open and is theirs without a
 * To do, since each report starts a paid run.
 *
 * WHERE. One value an item, beside its work record (`workTestsKey`), for a finding's reason: its lines are a review's words and its notes a person's,
 * so nothing that reads the record can show one.
 */
import { ANSWER_TEXT_MAX_BYTES } from "./console-answer.mjs";
import { TODO_OUTCOMES, todoWay } from "./question-todo.mjs";
import { REVIEW_FINDING_KEY_RE, REVIEW_FINDING_LINE_MAX, REVIEW_FINDINGS_MAX } from "./review-stage.mjs";

export const PERSON_TESTS_VERSION = 1;
/** How often a person is asked on one task, a To do that stands and is asked for again counted once. */
export const PERSON_ASKS_MAX = 3;
/** The most tests a task keeps: two full reviews. One more, and the list says that it is not whole (`lost`). */
export const PERSON_TESTS_MAX = 20;
/** The heads a standing To do was last asked for on, newest kept: a report of an older one is about no test. */
const ASKS_KEPT = 4;

const SHA_RE = /^[0-9a-f]{40}$/;
const REPORT_RE = /^[0-9a-f]{16}-[1-9][0-9]{0,8}$/;
const OUTCOMES = TODO_OUTCOMES;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function reportOf(r) {
	if (!isObject(r) || !REPORT_RE.test(r.id ?? "") || !OUTCOMES.includes(r.outcome) || !SHA_RE.test(r.head ?? "") || !Number.isSafeInteger(r.at)) return null;
	return { id: r.id, outcome: r.outcome, head: r.head, at: r.at, ...(typeof r.note === "string" && r.note !== "" && Buffer.byteLength(r.note) <= ANSWER_TEXT_MAX_BYTES ? { note: r.note } : {}) };
}
function testOf(t) {
	if (!isObject(t) || typeof t.key !== "string" || !REVIEW_FINDING_KEY_RE.test(t.key) || typeof t.line !== "string" || t.line === "" || [...t.line].length > REVIEW_FINDING_LINE_MAX || !SHA_RE.test(t.head ?? "") || !Number.isSafeInteger(t.at)) return null;
	const report = reportOf(t.report);
	const asks = (Array.isArray(t.asks) ? t.asks : []).filter((a) => isObject(a) && Number.isSafeInteger(a.at) && SHA_RE.test(a.head ?? "")).map(({ at, head }) => ({ at, head })).slice(-ASKS_KEPT);
	// Done by a report that says so alone: a value that says done and has none is open.
	return { key: t.key, line: t.line, pr: Number.isSafeInteger(t.pr) ? t.pr : null, head: t.head, at: t.at, ...(t.security === true && { security: true }), ...(t.past === true && { past: true }), ...(asks.length > 0 && { asks }), ...(report !== null && { report, ...(report.outcome === "done" && SHA_RE.test(t.done ?? "") && { done: t.done }) }) };
}

const NONE = Object.freeze({ tests: Object.freeze([]), reports: Object.freeze([]) });
const LOST = Object.freeze({ ...NONE, lost: true });

/**
 * A stored value read back, `{ tests, reports, lost? }`, or null where there is none. Anything with the Valkey's URL can write the key, so each part
 * is judged again, and one that is no test makes the whole of it `lost`: which test that was nobody can say. It stays so.
 */
export function personTestsOf(raw) {
	if (typeof raw !== "string" || raw === "") return null;
	let parsed;
	try { parsed = JSON.parse(raw); } catch { return LOST; }
	if (!isObject(parsed) || parsed.v !== PERSON_TESTS_VERSION || !Array.isArray(parsed.tests)) return LOST;
	const tests = parsed.tests.map(testOf);
	return bounded(tests.filter((t) => t !== null), (Array.isArray(parsed.reports) ? parsed.reports : []).filter((id) => REPORT_RE.test(id ?? "")), parsed.lost !== undefined || tests.includes(null));
}
export const personTestsText = ({ tests, reports, lost }) => JSON.stringify({ v: PERSON_TESTS_VERSION, tests, reports, ...(lost === true && { lost }) });

/** At most `PERSON_TESTS_MAX`, what is done going first; one that does not fit is a test nobody would hear of again, so the list says it. */
function bounded(tests, reports, lost = false) {
	const kept = [...tests];
	while (kept.length > PERSON_TESTS_MAX) kept.splice(Math.max(0, kept.findIndex((t) => !isOpen(t))), 1);
	return { tests: kept, reports: reports.slice(-PERSON_ASKS_MAX), ...((lost || kept.length < tests.length) && { lost: true }) };
}

const bare = ({ key, line }) => ({ key, line });
/** The same test by its line alone: a reviewer picks a key and may use one again for something else. */
const sameTest = (a, b) => a.line === b.line;
/** Open until it is done for the change that was reviewed last: `done` is the head its report holds for, `head` that review's. */
const isOpen = (t) => t.done !== t.head;
/** Whether it holds the pull request `pr`, null for the task as a whole. One from before another pull request of the task merged is `past`, and holds only its own. */
const holds = (t, pr) => t.past !== true || (pr !== null && t.pr === pr);
/** What a review says it read of a report: one said again is another. */
const readId = ({ id, at }) => `${id}@${at}`;

/**
 * What is kept once a review of `head` was judged: `yours` the tests it named, `was` the head whose verdict this one takes over, for a head that only
 * brought the default branch in; `security` the keys of those that are about security, which stay so; `read` the reports it had read. A test that was
 * done is done for this change too only where the review read the report and did not name the test again, or where it is the change the person tried.
 */
export function testsReviewed(current, { yours, head, pr = null, at, was = null, security = [], read = [] }) {
	const { tests, reports, lost } = current ?? NONE;
	if (tests.length + yours.length === 0) return current;
	const moved = (sha) => (was !== null && sha === was ? head : sha);
	const carried = tests.map(({ past, done: before, ...t }) => {
		const report = t.report && { ...t.report, head: moved(t.report.head) };
		const named = yours.find((y) => sameTest(y, t));
		const tried = report?.head === head;
		const done = before === undefined ? undefined : tried ? head : named !== undefined ? undefined : read.includes(readId(report)) ? head : moved(before);
		return {
			...t, head, ...(report && { report }), ...(t.asks && { asks: t.asks.map((a) => ({ ...a, head: moved(a.head) })) }), ...(done !== undefined && { done }),
			...(named !== undefined ? { pr, ...(security.includes(named.key) && { security: true }) } : past && t.pr !== pr && { past }),
		};
	});
	const added = yours.filter((y, i) => !tests.some((t) => sameTest(y, t)) && yours.findIndex((o) => sameTest(o, y)) === i).map(({ key, line }) => ({ key, line, pr, head, at, ...(security.includes(key) && { security: true }) }));
	return bounded([...carried, ...added], reports, lost);
}

/** What is kept once a person is asked at `at`, on `head`, for the tests `asks`: a report is about what its To do asked for, on that change. */
const testsAsked = (current, asks, head, at) => (asks.length === 0 ? current : { ...current, tests: current.tests.map((t) => (asks.includes(t) ? { ...t, asks: [...(t.asks ?? []), { at, head }].slice(-ASKS_KEPT) } : t)) });

/**
 * What is kept once a person reported the To do of `askedAt`: about every test that this ask of it was for, on the change it was asked on.
 * Noted twice it says nothing new; one whose run never started came back to the person under the same id, and what they say then stands.
 */
export function testsReported(current, { id, outcome, note = "", askedAt, at }) {
	if (current === null || !REPORT_RE.test(id) || !OUTCOMES.includes(outcome)) return current;
	const again = current.reports.includes(id);
	const headOf = (t) => (again ? (t.report?.id === id && t.report.at < at ? t.report.head : undefined) : t.asks?.find((a) => a.at === askedAt)?.head);
	if (again && !current.tests.some((t) => headOf(t) !== undefined)) return current;
	const tests = current.tests.map((t) => {
		const head = headOf(t);
		if (head === undefined) return t;
		const { asks, done, ...rest } = t;
		return { ...rest, report: { id, outcome, head, at, ...(note !== "" ? { note } : {}) }, ...(outcome === "done" && { done: head }) };
	});
	return { ...current, tests, reports: again ? current.reports : [...current.reports, id].slice(-PERSON_ASKS_MAX) };
}

/**
 * What is kept once the pull request `pr` merged: a person took the change with what was open on it. What an earlier one of the task named holds that
 * one alone from here, since the task went on with this. Empty it stays there, so that it still says nothing is open.
 */
export function testsMerged(current, pr) {
	if (current === null || !current.tests.some((t) => t.pr === pr || (t.pr < pr && t.pr !== null && !t.past))) return current;
	return { ...current, tests: current.tests.filter((t) => t.pr !== pr).map((t) => (t.pr !== null && t.pr < pr ? { ...t, past: true } : t)) };
}

/** Two lists as one, for a pull request whose task turned out to be its issue's: what was open on either is open. */
export function testsTogether(current, other) {
	if (other === null) return current;
	if (current === null) return other;
	const more = other.tests.filter((o) => !current.tests.some((t) => sameTest(o, t)));
	const tests = current.tests.map((t) => other.tests.find((o) => sameTest(o, t) && isOpen(o)) ?? t);
	return bounded([...tests, ...more], [...new Set([...current.reports, ...other.reports])], current.lost || other.lost);
}

export const openTests = (current, pr = null) => (current?.tests ?? []).filter((t) => isOpen(t) && holds(t, pr));

/**
 * What the list says of merging `head` as the pull request `pr`: true where a test is open, false where each is done for that very change, and null
 * where neither is sure: the list is not whole, or the change is not the one that was reviewed last.
 */
export function testsHold(current, { pr, head }) {
	if (openTests(current, pr).length > 0) return true;
	return current?.lost || (current?.tests ?? []).some((t) => holds(t, pr) && t.done !== head) ? null : false;
}

/**
 * What a person is to be asked for now of what is open on `head`, those they were asked for already first, and where that is nothing, why:
 * `reported` where they said already what came of it on this change, `limit` where they were asked as often as a task may ask.
 */
export function toAsk(current, head, pr = null) {
	const open = openTests(current, pr).filter((t) => t.report?.head !== head).sort((a, b) => Number(a.asks === undefined) - Number(b.asks === undefined));
	if (open.length === 0) return { asks: [], why: (current?.tests.length ?? 0) > 0 ? "reported" : null };
	return current.reports.length >= PERSON_ASKS_MAX ? { asks: [], why: "limit" } : { asks: open.slice(0, REVIEW_FINDINGS_MAX), why: null };
}

/** The same for the next review, as its event file has it: what a person has to test or did, and what they said of it. */
export const testsForReview = (current, pr = null) => (current?.tests ?? []).filter((t) => holds(t, pr)).map((t) => ({
	key: t.key, test: t.line, state: t.done !== undefined ? "done" : t.report?.outcome === "cannot" ? "could not be done" : todoWay(t.report?.outcome) ? "a person chose another way" : "open",
	...(t.report !== undefined ? { commit: t.report.head, ...(t.report.note !== undefined ? { said: t.report.note } : {}) } : {}),
}));

/**
 * What the worker does with a task's tests, over the work store. `itemOf(subject, pullRequest)` names the item a review or a gate's look is about, null
 * for none, and `askedBy(record)` says who asked a question of the store's.
 *   - `reviewed(seen)`: keeps what a review named and answers `{ yours, asks, why }`: what it named with what is open from before, what a person is
 *     to be asked for now, and why that is nothing. `may` false where something else goes back to pi first, so that nobody is asked yet; `read` what
 *     `forReview` said the review read. Never throws. Where what it named was not kept, the task's record says that one is lost and nobody is
 *     asked, since no report could count; null where that was not written either, and then the review is not finished.
 *   - `forReview(item, pr)`: what the next review reads, `{ tests, read }`. Never throws; what did not answer was not read.
 *   - `openOn(item, pr)`: the tests open on it, `[{ key, line, security? }]`, or null where that is not known, with no list too.
 *   - `open(subject, pullRequest, head)`: whether one is open for merging that head, true or false; null where that is not known.
 *   - `reported(record)`: a question's record that a person answered: the report of a To do that a review asked. `false` where it was not kept.
 *   - `merged(item, pr)`: the pull request `pr` of the item merged.
 */
export function makePersonTests({ store, itemOf, askedBy = (record) => record.asker, log = () => {} }) {
	const failed = (what, reason) => { log("person_tests_unavailable", { what, reason }); };
	const change = async (item, what, by, own = false) => {
		try {
			const got = await store.changeTests(item, by, { own });
			if (got?.error === undefined) return got;
			failed(what, got.error);
		} catch { failed(what, "error"); }
		return null;
	};
	/** What one item's list and record say of merging `head`: a record whose reviews named a test and that has no list, or that says one was lost, is not known. */
	async function holdsOn(item, own, { pr, head }) {
		const got = await change(item, "gate", (current) => current, own);
		if (got === null) return null;
		const said = testsHold(got.tests, { pr, head });
		if (said !== false) return said;
		const read = await Promise.resolve().then(async () => store.read(own ? item : (await store.aliasOf(item)) ?? item)).catch(() => ({ error: "error" }));
		if (read.error !== undefined || read.newer) return null;
		return read.record?.personTests === "lost" || (got.tests === null && read.record?.personTests !== undefined) ? null : false;
	}
	return {
		async reviewed({ subject, pullRequest, head, at, yours, may = true, was = null, security = [], read = [] }) {
			const item = itemOf(subject, pullRequest);
			const got = item === null ? null : await change(item, "review", (current) => {
				const next = testsReviewed(current, { yours, head, pr: pullRequest, at, was, security, read });
				return may && next !== null ? testsAsked(next, toAsk(next, head, pullRequest).asks, head, at) : next;
			});
			if (got === null) {
				if (item !== null && yours.length > 0 && (await Promise.resolve().then(() => store.testsLost(item)).catch(() => false)) !== true) return null;
				return { yours, asks: [], why: null };
			}
			const all = [...yours, ...openTests(got.tests, pullRequest).filter((t) => !yours.some((y) => sameTest(y, t))).map(bare)].slice(0, REVIEW_FINDINGS_MAX);
			const { asks, why } = toAsk(got.tests, head, pullRequest);
			return { yours: all, asks: may ? asks.map(bare) : [], why: all.length === 0 ? null : why };
		},
		async forReview(item, pr = null) {
			const got = await change(item, "read", (current) => current);
			return got === null ? { tests: [], read: [] } : { tests: testsForReview(got.tests, pr), read: [...new Set((got.tests?.tests ?? []).filter((t) => holds(t, pr) && t.report !== undefined).map((t) => readId(t.report)))] };
		},
		async openOn(item, pr = null) {
			const got = await change(item, "read", (current) => current);
			const open = openTests(got?.tests, pr).map((t) => ({ ...bare(t), ...(t.security && { security: true }) }));
			return got === null || got.tests === null || (got.tests.lost && open.length === 0) ? null : open;
		},
		async open(subject, pullRequest, head) {
			const item = itemOf(subject, pullRequest);
			if (item === null) return null;
			// The pull request's own first: joined to its issue, its list goes there and only then from here, so one of the two reads finds it.
			const own = itemOf({ ...subject, type: "cron" }, pullRequest);
			const said = [];
			if (own !== null && own !== item) said.push(await holdsOn(own, true, { pr: pullRequest, head }));
			said.push(await holdsOn(item, false, { pr: pullRequest, head }));
			return said.includes(true) ? true : said.includes(null) ? null : false;
		},
		async reported(record) {
			const report = askedBy(record)?.review === true ? record.answer?.report : undefined;
			const item = report === undefined ? null : itemOf({ type: "label", kind: record.kind, repo: record.repo, target: record.target }, null);
			if (item === null) return true;
			const note = record.answer.text ?? "";
			return (await change(item, "report", (current) => testsReported(current, { id: `${record.id.slice(0, 16)}-${record.generation}`, outcome: report.outcome, note, askedAt: record.askedAt, at: record.answer.at }))) !== null;
		},
		merged: (item, pr) => change(item, "merged", (current) => testsMerged(current, pr)),
	};
}
