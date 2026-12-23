/**
 * The tests of a task that only a person can do (issue #1573, REQ-DELEGATED-MERGE), from the review that named one until a person did it.
 *
 * WHY A LIST OF ITS OWN. A verdict is about one head. The next review may judge by less (a last round is judged by what it was sent for), take over
 * the verdict of an earlier head, or be another automation's, and none of those knows that a person still had something to try. So what is open is
 * the task's, and it stays open until somebody says it is done.
 *
 * OPEN HOLDS THE MERGE. The merge gate reads this where it decides (merge-gate.mjs, `test-open`), whatever the review of the head said, so no merge
 * grant merges past it. A person may merge all the same: that is theirs to judge. A list that does not answer is not known, which is no merge either.
 *
 * WHO SAYS IT IS DONE: the person who reports the To do (review-todo.mjs) as done. Reported as something that cannot be done it stays open, with
 * their reason beside it. What they said goes to the next review as data. A test done for one change is not asked for again on that change, its default
 * branch brought in or not. A change that moved on may bring it back, and a review says so by naming it again: `PERSON_ASKS_MAX` times a person is asked
 * on one task, and after that it stays open and is theirs without a To do, since each report starts a paid run.
 *
 * WHERE. One value an item, beside its work record (`workTestsKey`), for a finding's reason: its lines are a review's words and its notes a person's,
 * so nothing that reads the record can show one.
 */
import { ANSWER_TEXT_MAX_BYTES } from "./console-answer.mjs";
import { REVIEW_FINDING_KEY_RE, REVIEW_FINDING_LINE_MAX, REVIEW_FINDINGS_MAX } from "./review-stage.mjs";

export const PERSON_TESTS_VERSION = 1;
/** How often a person is asked on one task, a To do that stands and is asked for again counted once. */
export const PERSON_ASKS_MAX = 3;
/** The most tests a task keeps: two full reviews. What was done goes first. */
export const PERSON_TESTS_MAX = 20;

const SHA_RE = /^[0-9a-f]{40}$/;
const REPORT_RE = /^[0-9a-f]{16}-[1-9][0-9]{0,8}$/;
const OUTCOMES = Object.freeze(["done", "cannot"]);
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function reportOf(r) {
	if (!isObject(r) || !REPORT_RE.test(r.id ?? "") || !OUTCOMES.includes(r.outcome) || !SHA_RE.test(r.head ?? "") || !Number.isSafeInteger(r.at)) return null;
	return { id: r.id, outcome: r.outcome, head: r.head, at: r.at, ...(typeof r.note === "string" && r.note !== "" && Buffer.byteLength(r.note) <= ANSWER_TEXT_MAX_BYTES ? { note: r.note } : {}) };
}
function testOf(t) {
	if (!isObject(t) || !REVIEW_FINDING_KEY_RE.test(t.key ?? "") || typeof t.line !== "string" || t.line === "" || [...t.line].length > REVIEW_FINDING_LINE_MAX || !SHA_RE.test(t.head ?? "") || !Number.isSafeInteger(t.at)) return null;
	const report = reportOf(t.report);
	// Closed by a report that says so alone: a value that says done and has none is open.
	return { key: t.key, line: t.line, pr: Number.isSafeInteger(t.pr) ? t.pr : null, head: t.head, at: t.at, open: !(t.open === false && report?.outcome === "done"), ...(t.security === true ? { security: true } : {}), ...(Number.isSafeInteger(t.asked) ? { asked: t.asked } : {}), ...(report !== null ? { report } : {}) };
}

/** A stored value read back, `{ tests, reports }`, or null for none and for one that is not this shape: anything with the Valkey's URL can write the key. */
export function personTestsOf(raw) {
	if (typeof raw !== "string") return null;
	let parsed;
	try { parsed = JSON.parse(raw); } catch { return null; }
	if (!isObject(parsed) || parsed.v !== PERSON_TESTS_VERSION || !Array.isArray(parsed.tests)) return null;
	return { tests: parsed.tests.map(testOf).filter((t) => t !== null).slice(-PERSON_TESTS_MAX), reports: (Array.isArray(parsed.reports) ? parsed.reports : []).filter((id) => REPORT_RE.test(id ?? "")).slice(-PERSON_ASKS_MAX) };
}
export const personTestsText = ({ tests, reports }) => JSON.stringify({ v: PERSON_TESTS_VERSION, tests, reports });

const bare = ({ key, line }) => ({ key, line });
const sameTest = (a, b) => a.key === b.key || a.line === b.line;

/**
 * What is kept once a review of `head` was judged: `yours` the tests it named, `was` the head whose verdict this one takes over, for a head that only
 * brought the default branch in; `security` the keys of those that are about security, which stay so. A test a person did stays done for that change, and is open again where a review of another one names it.
 */
export function testsReviewed(current, { yours, head, pr = null, at, was = null, security = [] }) {
	const { tests, reports } = current ?? { tests: [], reports: [] };
	if (tests.length + yours.length === 0) return current;
	const carried = tests.map((t) => (was !== null && t.report?.head === was ? { ...t, report: { ...t.report, head } } : t)).map((t) => {
		const named = yours.find((y) => sameTest(y, t));
		if (named === undefined) return t.open ? { ...t, head } : t;
		const said = { ...t, line: named.line, pr, head, ...(security.includes(named.key) && { security: true }) };
		return t.open ? said : t.report?.head === head ? t : { ...said, at, open: true };
	});
	const added = yours.filter((y) => !tests.some((t) => sameTest(y, t))).map(({ key, line }) => ({ key, line, pr, head, at, open: true, ...(security.includes(key) && { security: true }) }));
	const next = [...carried, ...added];
	while (next.length > PERSON_TESTS_MAX) next.splice(Math.max(0, next.findIndex((t) => !t.open)), 1);
	return { tests: next, reports };
}

/** What is kept once a person is asked at `at` for the tests `asks`: a report is about what its To do asked for, and nothing beside it. */
const testsAsked = (current, asks, at) => (asks.length === 0 ? current : { ...current, tests: current.tests.map((t) => (t.asked === undefined && asks.includes(t) ? { ...t, asked: at } : t)) });

/**
 * What is kept once a person reported the To do of `askedAt`: about every open test they were asked for by then. Noted twice it says nothing new;
 * one whose run never started came back to the person under the same id, and what they say then stands.
 */
export function testsReported(current, { id, outcome, note = "", askedAt, at }) {
	if (current === null || !REPORT_RE.test(id) || !OUTCOMES.includes(outcome)) return current;
	const again = current.reports.includes(id);
	const about = (t) => (again ? t.report?.id === id && t.report.at < at : t.open && t.asked <= askedAt);
	if (again && !current.tests.some(about)) return current;
	const tests = current.tests.map(({ asked, ...t }) => (about({ ...t, asked }) ? { ...t, open: outcome !== "done", report: { id, outcome, head: t.head, at, ...(note !== "" ? { note } : {}) } } : { ...t, ...(asked !== undefined ? { asked } : {}) }));
	return { tests, reports: again ? current.reports : [...current.reports, id].slice(-PERSON_ASKS_MAX) };
}

/** What is kept once the pull request `pr` merged: a person took the change with what was open on it. Empty, and there, so that it still says nothing is open. */
export function testsMerged(current, pr) {
	if (current === null || !current.tests.some((t) => t.pr === pr)) return current;
	return { ...current, tests: current.tests.filter((t) => t.pr !== pr) };
}

/** Two lists as one, for a pull request whose task turned out to be its issue's: what was open on either is open. */
export function testsTogether(current, other) {
	if (other === null) return current;
	if (current === null) return other;
	const more = other.tests.filter((o) => !current.tests.some((t) => sameTest(o, t)));
	const tests = current.tests.map((t) => other.tests.find((o) => sameTest(o, t) && o.open) ?? t);
	return { tests: [...tests, ...more].slice(-PERSON_TESTS_MAX), reports: [...new Set([...current.reports, ...other.reports])].slice(-PERSON_ASKS_MAX) };
}

export const openTests = (current) => (current?.tests ?? []).filter((t) => t.open);

/**
 * What a person is to be asked for now of what is open on `head`, those they were asked for already first, and where that is nothing, why:
 * `reported` where they said already what came of it on this change, `limit` where they were asked as often as a task may ask.
 */
export function toAsk(current, head) {
	const open = openTests(current).filter((t) => t.report?.head !== head).sort((a, b) => Number(a.asked === undefined) - Number(b.asked === undefined));
	if (open.length === 0) return { asks: [], why: (current?.tests.length ?? 0) > 0 ? "reported" : null };
	return current.reports.length >= PERSON_ASKS_MAX ? { asks: [], why: "limit" } : { asks: open.slice(0, REVIEW_FINDINGS_MAX), why: null };
}

/** The same for the next review, as its event file has it: what a person has to test or did, and what they said of it. */
export const testsForReview = (current) => (current?.tests ?? []).map((t) => ({
	key: t.key, test: t.line, state: !t.open ? "done" : t.report?.outcome === "cannot" ? "could not be done" : "open",
	...(t.report !== undefined ? { commit: t.report.head, ...(t.report.note !== undefined ? { said: t.report.note } : {}) } : {}),
}));

/**
 * What the worker does with a task's tests, over the work store. `itemOf(subject, pullRequest)` names the item a review or a gate's look is about, null
 * for none, and `askedBy(record)` says who asked a question of the store's.
 *   - `reviewed(seen)`: keeps what a review named and answers `{ yours, asks, why }`: what it named with what is open from before, what a person is
 *     to be asked for now, and why that is nothing. `may` false where something else goes back to pi first, so that nobody is asked yet. Never
 *     throws: where it was not kept, what the review named is still said and asked for, and the gate, which finds no list beside a verdict that
 *     named a test, merges nothing.
 *   - `forReview(item)`: what the next review reads. Never throws.
 *   - `openOn(item)`: the tests open on it, `[{ key, line, security? }]`, or null where that is not known.
 *   - `open(subject, pullRequest)`: whether one is open, true or false; null where that is not known.
 *   - `reported(record)`: a question's record that a person answered: the report of a To do that a review asked. `false` where it was not kept.
 *   - `merged(item, pr)`: the pull request `pr` of the item merged.
 */
export function makePersonTests({ store, itemOf, askedBy = (record) => record.asker, log = () => {} }) {
	const failed = (what, reason) => { log("person_tests_unavailable", { what, reason }); };
	const change = async (item, what, by) => {
		try {
			const got = await store.changeTests(item, by);
			if (got?.error === undefined) return got;
			failed(what, got.error);
		} catch { failed(what, "error"); }
		return null;
	};
	return {
		async reviewed({ subject, pullRequest, head, at, yours, may = true, was = null, security = [] }) {
			const item = itemOf(subject, pullRequest);
			const got = item === null ? null : await change(item, "review", (current) => {
				const next = testsReviewed(current, { yours, head, pr: pullRequest, at, was, security });
				return may ? testsAsked(next, toAsk(next, head).asks, at) : next;
			});
			if (got === null) return { yours, asks: may ? yours : [], why: null };
			const all = [...yours, ...openTests(got.tests).filter((t) => !yours.some((y) => sameTest(y, t))).map(bare)].slice(0, REVIEW_FINDINGS_MAX);
			const { asks, why } = toAsk(got.tests, head);
			return { yours: all, asks: may ? asks.map(bare) : [], why: all.length === 0 ? null : why };
		},
		async forReview(item) {
			const got = await change(item, "read", (current) => current);
			return got === null ? [] : testsForReview(got.tests);
		},
		async openOn(item) {
			const got = await change(item, "read", (current) => current);
			return got === null ? null : openTests(got.tests).map((t) => ({ ...bare(t), ...(t.security && { security: true }) }));
		},
		async open(subject, pullRequest) {
			const item = itemOf(subject, pullRequest);
			if (item === null) return null;
			const got = await change(item, "gate", (current) => current);
			if (got === null) return null;
			if (got.tests !== null) return openTests(got.tests).length > 0;
			// No list: true of nearly every task. Beside a verdict that named a test it was lost, or never written.
			const read = await Promise.resolve().then(async () => store.read((await store.aliasOf(item)) ?? item)).catch(() => ({ error: "error" }));
			return read.error !== undefined || read.newer ? null : (read.record?.verdicts ?? []).some((v) => v?.yours > 0) ? null : false;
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
