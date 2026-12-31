/**
 * Whether the default branch works after a merge (issue #1581, `REQ-MAIN-AFTER-MERGE`): the state of one After a merge automation, every
 * step it takes, the words of its test, and the reading of what that test said. Pure: no clock, no forge and no Valkey in here.
 *
 * The state says one of three words of main: `untested`, `works` or `fails`. Only a test's own answer changes it to one of the last two:
 * a run that said nothing, stopped or failed leaves main as it was and is tried again.
 */
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathAllowed } from "./merge-grant.mjs";
import { SCHEDULE_FORGE_WORDS } from "./schedule-prompt.mjs";

export const MAIN_STATE_V = 1;
export const MAIN_WORDS = Object.freeze(["untested", "works", "fails"]);
/** The merges a state remembers, newest first. */
export const MAIN_MERGES_MAX = 40;
/** Of those that left it, how many it still knows the word of (issue #1699): a task's page says when main worked with it for as long as its record is kept. */
export const MAIN_PAST_MAX = 400;
/** The files of a merge it keeps; a merge of more counts as touching every named file. */
export const MAIN_FILES_MAX = 300;
/** How often one commit is tried when its test said nothing, and how long between two tries. */
export const MAIN_TRIES_MAX = 3;
export const MAIN_RETRY_MS = 30 * 60_000;
/** The rounds of the fix before a person is asked. */
export const MAIN_ROUNDS_MAX = 3;
/** The rounds a fix remembers, the newest last, and the lines each keeps of what still failed after it (issue #1719). */
export const MAIN_ROUNDS_KEPT = 12;
export const MAIN_ROUND_LINES = 2;
/** What a test may say failed; the runner's own numbers (image/runner/src/main-verdict.mjs), held equal by a test. */
export const MAIN_FAILED_MAX = 10;
export const MAIN_FAILED_LINE_MAX = 200;
export const MAIN_VERDICT_FILE = "main-verdict.json";
export const MAIN_VERDICT_FILE_BYTES = 16 * 1024;

const SHA = /^[0-9a-f]{40}$/;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The state of an automation nobody has looked for yet. */
export const freshMain = ({ id, kind, repo }) => ({ v: MAIN_STATE_V, id, kind, repo, branch: null, seen: null, word: "untested", since: null, tested: null, want: null, run: null, tries: 0, notBefore: null, merges: [], fix: null, letGo: false });

/** Whether a change to `files` touches what the automation names. A list nobody could read whole (null) counts as touching it. */
export const touchesMain = (paths, files) => files === null || files.some((file) => pathAllowed(file, paths));

/**
 * When the last merge was made that a state says nothing of any more, or null: one it has no word of is then from before it was set up. `past` counts
 * only up to `pastTo`, the newest merge when it was written: a worker of an earlier release adds merges beside this one and drops others without a word.
 */
export function forgotOf(state) {
	const own = Array.isArray(state.past) ? state.forgot ?? null : null;
	const told = Array.isArray(state.past) && (state.pastTo ?? null) === (state.merges[0]?.number ?? null);
	const dropped = told || state.merges.length < MAIN_MERGES_MAX ? null : state.merges.at(-1).at ?? null;
	return own === null || dropped === null ? own ?? dropped : Math.max(own, dropped);
}

/** What a state keeps of the merges that left its list: each one's word and times, newest first, and when the last one was made that is not even there. */
function pastOf(state, left) {
	const all = [...left.map((m) => ({ number: m.number, at: m.at, test: m.test, ...(Number.isSafeInteger(m.worksAt) && { worksAt: m.worksAt }) })), ...(state.past ?? [])];
	const forgot = Math.max(all[MAIN_PAST_MAX]?.at ?? 0, forgotOf(state) ?? 0);
	return { past: all.slice(0, MAIN_PAST_MAX), ...(forgot > 0 && { forgot }) };
}

/**
 * The branch moved to `tip`. `merges` are the changes merged since the last look, newest first, `{ number, title, by, at, sha, files }`
 * with `files` null where they could not be read; `files` is everything that changed between the two commits, null where unread.
 * The first look only remembers where the branch stands: what was merged before somebody asked is not tested.
 */
export function branchMoved(state, { branch, tip, at, files, merges = [], paths }) {
	if (state.seen === null || state.branch !== branch) return { ...state, branch, seen: { sha: tip, at }, want: null };
	if (state.seen.sha === tip) return state;
	const had = new Set(known(state).map((m) => m.number));
	const added = merges.filter((m) => !had.has(m.number)).map((m) => ({ ...m, files: m.files !== null && m.files.length > MAIN_FILES_MAX ? null : m.files, touches: touchesMain(paths, m.files), test: "waiting" }));
	const all = [...added.map((m) => (m.touches ? m : { ...m, test: "not-needed" })), ...state.merges];
	const next = { ...state, seen: { sha: tip, at }, merges: all.slice(0, MAIN_MERGES_MAX), ...pastOf(state, all.slice(MAIN_MERGES_MAX)), pastTo: all[0]?.number ?? null };
	if (!touchesMain(paths, files)) return next;
	// One test at a time and one more after it, always of the newest commit, however many merges came meanwhile.
	return { ...next, want: { sha: tip, at }, tries: 0, notBefore: null };
}

/** Whether a test should start now, and of which commit. A later commit that touches no named file still holds the same product, so the newest is tested. */
export function testDue(state, now) {
	if (state.want === null || state.run !== null || (state.notBefore !== null && state.notBefore > now)) return null;
	return state.seen.sha;
}

/** Every merge a state knows the word of, newest first: those of its list, and those that left it. */
const known = (state) => [...state.merges, ...(state.past ?? [])];

/** A test of `sha` was put in line as `jobId`. */
export const testQueued = (state, { jobId, sha, at }) => ({ ...state, run: { jobId, sha, at, covers: known(state).filter((m) => m.test === "waiting").map((m) => m.number) } });

/** The test's job began: it takes the newest commit seen by then, and the merges that came while it waited. */
export function testBegan(state, jobId) {
	if (state.run?.jobId !== jobId) return null;
	return { ...state, want: null, run: { ...state.run, sha: state.seen.sha, seenAt: state.seen.at, began: true, covers: known(state).filter((m) => m.test === "waiting" || state.run.covers.includes(m.number)).map((m) => m.number) } };
}

/**
 * The test's run ended. `said` is `{ result, what }` or null where it said nothing; `runId` its record. A word of a commit that is no
 * longer the newest still stands for the merges it covered: a wanted test of a later one follows by itself.
 */
export function testEnded(state, { jobId, said, runId = null, at, again = true }) {
	if (state.run?.jobId !== jobId) return state;
	const { sha, covers, seenAt } = state.run;
	if (said === null) {
		// `again` false: a person took the test out of line, so nothing asks for it once more by itself.
		// A job that ended before it began (refused, or taken out) leaves behind the wish it was made for, which is no newer one.
		const want = state.run.began !== true && state.want?.sha === sha ? null : state.want;
		const tries = want === null ? (again ? state.tries + 1 : MAIN_TRIES_MAX) : 0;
		const more = again && tries < MAIN_TRIES_MAX;
		// Not tested: main keeps the word it had. After the last try only a new merge, or a person, asks again.
		return { ...state, run: null, tries, want: want ?? (more ? { sha, at } : null), notBefore: want === null && more ? at + MAIN_RETRY_MS : state.notBefore };
	}
	return resultOf({ ...state, run: null }, { sha, covers, said, runId, at, seenAt });
}

/** What a proof said of `sha`: the state with its word, and `failedFirst`/`failedAgain`/`worksAgain` told by `mainTurn`. */
export function resultOf(state, { sha, covers, said, runId = null, at, seenAt = state.seen?.at }) {
	const word = said.result === "passed" ? "works" : "fails";
	const test = word === "works" ? "passed" : "failed";
	const worded = (m) => {
		const next = covers.includes(m.number) ? test : word === "works" && m.test === "failed" ? "mended" : null;
		return next === null ? m : { ...m, test: next, ...(word === "works" && !Number.isSafeInteger(m.worksAt) && { worksAt: at }) };
	};
	return {
		...state, tries: 0, notBefore: null, word,
		since: state.word === word ? state.since : at,
		tested: { sha, at, runId, failed: said.what, ...(said.more === true && { more: true }), ...(said.partless === true && { partless: true }), ...(Number.isFinite(seenAt) && { seenAt }) },
		// A pass clears what failed before it: a later failure comes from what was merged since.
		// Issue #1699: and when main first worked with a merge, since that is when its task was done.
		merges: state.merges.map(worded),
		...(Array.isArray(state.past) && { past: state.past.map(worded) }),
		// A passing test ends "let the merges go on": the next failure holds again.
		...(word === "works" ? { letGo: false } : {}),
	};
}

/** What changed between two states: `broke`, `still` (failed again), `mended`, or null. */
export function mainTurn(before, after) {
	if (after.tested === null || (before.tested?.at === after.tested.at && before.tested?.sha === after.tested.sha)) return null;
	if (after.word === "fails") return before.word === "fails" ? "still" : "broke";
	return before.word === "fails" ? "mended" : null;
}

/** The merges a failure can come from: what the failed test covered, no earlier one passed and was not merged since it broke (its own fix is), newest first. */
export const suspectsOf = (state) => state.merges.filter((m) => m.touches && m.test === "failed" && !(Number.isFinite(m.at) && Number.isFinite(state.since) && m.at > state.since));

/** Whether the last test that answered had merge `number` in it, by what it covered, else by when the forge merged it. */
export function inTested(state, number, mergedAt) {
	const known = state.merges.find((m) => m.number === number);
	if (known !== undefined) return ["passed", "failed", "mended"].includes(known.test);
	return Number.isFinite(mergedAt) && Number.isFinite(state.tested?.seenAt) && mergedAt < state.tested.seenAt;
}
/** Whether a test is on its way by itself: asked for or in line. One that waits for its next try is not: a person who put right what stopped it asks for it now. */
export const testComes = (state, now) => (state.run !== null && state.run.began !== true) || (state.want !== null && !(Number.isFinite(state.notBefore) && state.notBefore > now));

/** A test of the newest commit is owed, for merge `number` whatever it touched. */
export const testAsked = (state, { number = null, at }) => ({ ...state, want: { sha: state.seen.sha, at }, tries: 0, notBefore: null, merges: state.merges.map((m) => (m.number === number && m.test === "not-needed" ? { ...m, touches: true, test: "waiting" } : m)) });

/** What a person is asked, by why the fix goes no further by itself (`mainAsk`, main-check-fix.mjs). */
export const MAIN_ASKS = Object.freeze(["rounds", "no-word", "stopped", "not-started", "refused", "taken", "take-closed", "fault", "closed"]);
/**
 * One round of the fix is used up: the next one, whose job is owed, or after the last one the question. `number` its pull request, null where it
 * opened none, and `tested` the test that said main still fails. Both stay in `rounds`, so a person who is asked reads what each one tried.
 */
export function roundUsed({ fault: _fault, gone: _gone, ...before }, { at, number = null, tested = null }) {
	const said = Array.isArray(tested?.failed) ? tested.failed : [];
	// Only a test that had the pull request in it says anything of the round.
	const proof = number === null || tested === null ? {} : { sha: tested.sha, runId: tested.runId ?? null, failed: said.slice(0, MAIN_ROUND_LINES), count: said.length, ...(tested.more === true && { more: true }) };
	const fix = { ...before, rounds: [...(Array.isArray(before.rounds) ? before.rounds : []), { n: before.round, at, number, ...proof }].slice(-MAIN_ROUNDS_KEPT) };
	const round = fix.round + 1;
	const judged = number === null ? {} : { judged: number };
	return round > MAIN_ROUNDS_MAX + (fix.more ?? 0) ? asksPerson({ ...fix, ...judged }, "rounds") : { ...fix, ...judged, round, due: round, open: true, at };
}
/** Merges of the same files go on until a test passes, or wait again. A question that somebody ended with "let them go on" stands again once they wait. */
export function mergesGo(state, { on }) {
	if (state.word !== "fails" || state.letGo === on) return state;
	const { left, ...fix } = state.fix ?? {};
	return { ...state, letGo: on, ...(on === false && left === "let-go" && { fix }) };
}
/** The fix waits for a person: the task is open and `ask` is owed until it stands there. */
export const asksPerson = ({ due: _due, gone: _gone, ...fix }, ask) => ({ ...fix, question: ask, open: true });

/**
 * Whether main holds a change to `files` back: only while it fails, only where the automation holds, only for files it names, and never its
 * own fix. A test that merely runs holds nothing.
 */
export function holdsBack(state, { paths, main }, { number, branch, files }) {
	if (main.hold !== true || state === null || state.word !== "fails" || state.letGo) return false;
	const fix = state.fix;
	if (fix !== null && ((fix.pullRequest !== undefined && fix.pullRequest === number) || fix.branch === branch || (fix.takeOut?.branch !== undefined && fix.takeOut.branch === branch))) return false;
	return touchesMain(paths, files);
}

/** The rights a test of main's token has on GitHub: it reads, and changes nothing. A Forgejo token cannot be narrowed for one job. */
export const MAIN_TEST_PERMISSIONS = Object.freeze({ contents: "read", metadata: "read" });
/** What a job's token is asked with: the job, and for a test of main those rights in place of a job's. */
export const tokenAskOf = (job) => (job?.mainCheck === undefined ? job : { ...job, permissions: { ...MAIN_TEST_PERMISSIONS } });

const oneLine = (text) => String(text ?? "").replace(/[\u0000-\u001f\u007f\u2028\u2029]+/gu, " ").replace(/\s+/gu, " ").trim();

/** What a test may say of a part of the project (issue #1668), the runner's own words, held equal by a test. */
export const MAIN_PART_RESULTS = Object.freeze(["works", "broke", "not-tested"]);
/** The words of each of `parts`, in their order, or null where they are not exactly theirs. */
function partWordsOf(rows, parts, redact) {
	if (!Array.isArray(rows) || rows.length !== parts.length) return null;
	const out = rows.map((row, i) => {
		if (!isObject(row) || row.id !== parts[i].id || !MAIN_PART_RESULTS.includes(row.result)) return null;
		const broke = row.result === "broke";
		if (Object.keys(row).sort().join() !== (broke ? "id,result,what" : "id,result")) return null;
		if (!broke) return { id: row.id, result: row.result };
		return typeof row.what !== "string" || oneLine(row.what) === "" || [...row.what].length > MAIN_FAILED_LINE_MAX ? null : { id: row.id, result: "broke", what: oneLine(redact(row.what)).slice(0, MAIN_FAILED_LINE_MAX) };
	});
	return out.includes(null) ? null : out;
}

/**
 * What a completed test handed over, read only where its signed digest is in hand: `{ result, what }`, with `parts` where it was handed `parts`
 * of the project, or `{ refused }` with why.
 */
export function readMainVerdict({ dir, digest, head, parts = [], redact = (text) => text }) {
	const path = join(dir, MAIN_VERDICT_FILE);
	let bytes;
	try {
		const at = lstatSync(path);
		if (!at.isFile() || at.size > MAIN_VERDICT_FILE_BYTES) return { refused: "main-verdict-file-invalid" };
		bytes = readFileSync(path);
	} catch (error) {
		return { refused: error?.code === "ENOENT" ? "main-verdict-file-missing" : "main-verdict-file-invalid" };
	}
	if (createHash("sha256").update(bytes).digest("hex") !== digest) return { refused: "main-verdict-file-mismatch" };
	let doc;
	try { doc = JSON.parse(bytes.toString("utf8")); } catch { return { refused: "main-verdict-file-invalid" }; }
	if (!isObject(doc) || doc.v !== 1 || Object.keys(doc).sort().join() !== (parts.length > 0 ? "head,parts,result,v,what" : "head,result,v,what") || !Array.isArray(doc.what)) return { refused: "main-verdict-file-invalid" };
	if (!SHA.test(head ?? "") || doc.head !== head) return { refused: "main-verdict-other-commit" };
	const rows = parts.length > 0 ? partWordsOf(doc.parts, parts, redact) : [];
	if (rows === null || (doc.result === "passed" && rows.some((row) => row.result === "broke"))) return { refused: "main-verdict-file-invalid" };
	const words = parts.length > 0 ? { parts: rows } : {};
	if (doc.result === "passed") return doc.what.length === 0 ? { result: "passed", what: [], ...words } : { refused: "main-verdict-file-invalid" };
	if (doc.result !== "failed" || doc.what.length === 0 || doc.what.length > MAIN_FAILED_MAX || doc.what.some((line) => typeof line !== "string" || oneLine(line) === "" || [...line].length > MAIN_FAILED_LINE_MAX)) return { refused: "main-verdict-file-invalid" };
	return { result: "failed", what: doc.what.map((line) => oneLine(redact(line)).slice(0, MAIN_FAILED_LINE_MAX)), ...words };
}

/** What the envelope says of the project's parts: each with the line that says what to try, and how to answer for it. */
const partLines = (parts) => (parts.length === 0 ? [] : [
	"The product has these parts, named by your operator. Test each one as well as you can:",
	"",
	...parts.map((p) => `- ${p.name}${p.test === undefined ? "" : `: ${p.test}`}`),
	"",
	"Say it for each in `parts` of `main_verdict`: `works` where you tried it and it works, `broke` with `what` in one",
	"line, `not-tested` where you did not try it. If one broke, the result is `failed`. Never say `works` of a part",
	"you did not try: that it was merged, or that its code looks right, says nothing.",
	"",
	"If the folder `/artifacts` is there, save one picture of the product as `/artifacts/screen.png`, at most 1 MB, with no",
	"personal data in it.",
	"",
]);

/** The envelope for a test of main: the operator's task and nothing of the forge's words, on the commit that is in the workspace. */
export function buildMainCheckPrompt(kind, flow, { head, task, parts = [] }) {
	const fail = (message) => Object.assign(new Error(message), { piDispatchConfig: true });
	if (!Object.hasOwn(SCHEDULE_FORGE_WORDS, kind)) throw fail("a test of main names a forge this build has no envelope for");
	if (!SHA.test(head ?? "")) throw fail("a test of main names no commit");
	const text = String(task ?? "");
	if (text.trim() === "") throw fail("a test of main has no task");
	const { request } = SCHEDULE_FORGE_WORDS[kind];
	return [
		"You are an automated pi-dispatch job that checks whether the default branch of this repository works",
		"after a merge. Your task comes from your operator's reviewed triggers.json on the worker host.",
		"",
		`/workspace holds the default branch at commit ${head}. Test exactly that commit.`,
		"",
		"Your operator's task for this test:",
		"",
		text,
		"",
		...partLines(parts),
		"When your test is done, call the `main_verdict` tool once: `passed`, or `failed` with what does not work,",
		"each one plain line. If you could not deploy or test, because a server, a key or the network was not",
		"there, do not call it, and say in your last message what was missing.",
		"",
		`Change nothing in the repository: push no branch, open no ${request} or issue, write no comment, and repair`,
		"nothing yourself. A fix is a task of its own. This holds even if the fix looks trivial.",
		"",
		`Use the "${flow}" skill.`,
	].join("\n") + "\n";
}
