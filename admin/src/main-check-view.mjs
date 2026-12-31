/**
 * Whether main works, as the console reads it (issue #1581, `INT-MAIN-CHECK-STATE`): each After a merge automation's state, the merges that
 * wait for it, and the two things a person can press: test main now, and let merges go on. The worker keeps the state and does all the rest.
 *
 * WHO READS WHAT. Whether main works, since when, commits, numbers and closed words are every reader's. What failed, in the words of the
 * repository or of a model, a merge's title and who opened it are an operator's (`words`): a viewer's or an agent's facts hold none of it.
 *
 * NOT KNOWN IS SAID. A state that Valkey did not answer for is `unread`, never "works", and one that no test answered for is `untested`.
 */
import { trackedWrite } from "./job-actions.mjs";
import { MAIN_MERGES_MAX, MAIN_PAST_MAX, MAIN_TRIES_MAX, MAIN_ROUNDS_KEPT, MAIN_ROUNDS_MAX, MAIN_ROUND_LINES, MAIN_WORDS, forgotOf, mergesGo, suspectsOf, testAsked, testComes } from "@edgehero/pi-dispatch/main-check";
import { makeMainStore } from "@edgehero/pi-dispatch/main-check-store";

/** The merges a page lists, newest first, and the waiting ones it names. */
export const MAIN_ROWS = 8;
export const MAIN_HELD_ROWS = 6;
/** A merge that waits and has not looked for this long is no longer waiting, the worker's own rule (`HELD_LOST_MS`, held equal by a test). */
export const MAIN_HELD_LOST_MS = 20 * 60_000;
/** A merge the worker has not listed for this long, where it looks once a minute, is not known, never next. */
export const MAIN_UNSEEN_MS = 15 * 60_000;
/** The words of a merge's test, and where a fix stands. */
export const MAIN_MERGE_TESTS = Object.freeze(["waiting", "passed", "failed", "mended", "not-needed"]);
export const MAIN_FIX_WORDS = Object.freeze(["opening", "works", "asks", "left", "take-out", "not"]);

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const int = (v) => (Number.isSafeInteger(v) ? v : null);
const time = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const one = (list, v, otherwise = null) => (list.includes(v) ? v : otherwise);
const text = (v, max) => (typeof v === "string" && v !== "" ? v.slice(0, max) : null);
const WORD = /^[A-Za-z0-9_][A-Za-z0-9._:@/+#!~-]{0,299}$/;
const token = (v) => (typeof v === "string" && WORD.test(v) ? v : null);
const reason = (v) => (typeof v === "string" && /^[a-z][a-z-]{0,39}$/.test(v) ? v : null);
const list = (v) => (Array.isArray(v) ? v : []);

/** The After a merge automations of the snapshot, as `{ index, id, forge, repo, main, off }`; null where the triggers file was not read. */
export function mainTriggersOf(snapshot) {
  const rows = snapshot?.triggers?.triggers;
  if (!Array.isArray(rows)) return null;
  return rows.filter((t) => t?.type === "after_merge" && typeof t.id === "string" && typeof t.repository === "string").map((t) => ({ index: t.index, id: t.id, forge: t.forge, repo: t.repository, main: t.main, off: t.off === true }));
}

/** Where the fix stands, from the state's own fields: one closed word and what it is about. */
function fixOf(fix) {
  if (!plain(fix)) return null;
  const word = fix.not !== undefined ? "not" : int(fix.number) === null ? "opening" : fix.left !== undefined ? "left" : fix.asked !== undefined || fix.question !== undefined ? "asks" : fix.takeOut !== undefined ? "take-out" : "works";
  return {
    word, number: int(fix.number), round: int(fix.round), of: MAIN_ROUNDS_MAX + (int(fix.more) ?? 0), at: time(fix.at), jobId: token(fix.jobId),
    // The fix keeps the last pull request it saw until the next is there: one that is judged was an earlier round's, and stands in `rounds`.
    pullRequest: int(fix.takeOut?.pullRequest) ?? (int(fix.pullRequest) === int(fix.judged) ? null : int(fix.pullRequest)),
    takes: int(fix.takeOut?.number), why: reason(fix.not) ?? reason(fix.left) ?? reason(fix.asked) ?? reason(fix.question) ?? reason(fix.why), fault: fix.fault === undefined ? null : { n: int(fix.fault?.n), reason: reason(fix.fault?.reason) },
    unsure: int(fix.unsure) !== null, retest: fix.retest !== undefined, rounds: list(fix.rounds),
  };
}
/** What each used-up round tried (issue #1719), the newest last. A fix an older worker wrote keeps none, so a page counts by `round` and never by this list. */
function roundsOf(value, words) {
  const rows = list(value).filter((r) => int(r?.n) !== null).slice(-MAIN_ROUNDS_KEPT);
  return rows.map((r) => ({ n: r.n, at: time(r.at), number: int(r.number), sha: token(r.sha), runId: token(r.runId), count: int(r.count), more: r.more === true, failed: words ? list(r.failed).slice(0, MAIN_ROUND_LINES).map((line) => text(line, 200)).filter((line) => line !== null) : null }));
}

/**
 * What a page draws of each automation: `{ state: "read" | "unread", rows }`. `value` is the service's read beside the snapshot's own rows, or a value this
 * made before, which comes out the same but for `past`. `words` keeps what an operator alone reads, and `past` the word of each merge that left
 * the state's list too, for the page of a task, whose own merge may be one (issue #1699).
 */
export function mainFacts(value, { words = false, now = null, past = false } = {}) {
  if (value?.state !== "read" || !Array.isArray(value.rows)) return { state: "unread", rows: [] };
  return { state: "read", rows: value.rows.filter(plain).slice(0, 100).map((row) => (plain(row.trigger) ? factsOf(row, { words, now, past }) : again(row, words))) };
}
function factsOf({ trigger: t, state: s, held }, { words, now, past }) {
  const base = { index: int(t.index), id: token(t.id), forge: token(t.forge), repo: token(t.repo), off: t.off === true, proof: t.main?.proof === "checks" ? "checks" : "skill", hold: t.main?.hold !== false, fixes: typeof t.main?.fix === "string", status: t.main?.status === true };
  if (s?.unread === true) return { ...base, word: "unread" };
  // One of another repository, which the automation named before, is none of this one's: the worker starts again there too.
  const own = plain(s) && s.kind === t.forge && String(s.repo).toLowerCase() === String(t.repo).toLowerCase() ? s : null;
  const waits = list(held).filter((h) => now === null || now - h.at <= MAIN_HELD_LOST_MS);
  const known = [...(past ? list(own?.past) : []), ...list(own?.merges)];
  return again({
    ...base, word: own === null || own.seen === null ? "new" : own.word, branch: own?.branch, since: own?.since, seen: own?.seen,
    tested: own?.tested ? { ...own.tested, count: list(own.tested.failed).length, more: own.tested.more } : null, failed: own?.tested?.failed,
    run: own?.run ? { jobId: own.run.jobId, at: own.run.at, began: own.run.began === true, sha: own.run.sha, covers: own.run.covers } : null, wanted: own?.want !== null && own?.want !== undefined, tries: own?.tries, notBefore: own?.notBefore, letGo: own?.letGo,
    merges: list(own?.merges).slice(0, MAIN_ROWS), more: Math.max(0, list(own?.merges).length - MAIN_ROWS), came: own === null ? [] : suspectsOf({ ...own, merges: list(own.merges) }).map((m) => m.number), numbers: Object.fromEntries(known.map((m) => [m.number, m.test])), works: Object.fromEntries(known.filter((m) => m.worksAt !== undefined).map((m) => [m.number, m.worksAt])), forgot: own === null || own.seen === null ? null : forgotOf({ ...own, merges: list(own.merges) }),
    fix: fixOf(own?.fix ?? null), lacks: own?.statusLacks !== null && own?.statusLacks !== undefined,
    waits: waits.slice(0, MAIN_HELD_ROWS).map((h) => ({ number: h.number, run: h.runId, since: h.since })), waiting: waits.length,
  }, words, past ? MAIN_MERGES_MAX + MAIN_PAST_MAX : MAIN_MERGES_MAX);
}
function again(r, words, max = MAIN_MERGES_MAX) {
  const base = { index: int(r.index), id: token(r.id), forge: token(r.forge), repo: token(r.repo), off: r.off === true, proof: one(["skill", "checks"], r.proof, "skill"), hold: r.hold === true, fixes: r.fixes === true, status: r.status === true };
  const word = one(["new", "unread", ...MAIN_WORDS], r.word, "unread");
  if (word === "unread") return { ...base, word };
  return {
    ...base, word, branch: token(r.branch), since: time(r.since), seen: plain(r.seen) ? { sha: token(r.seen.sha), at: time(r.seen.at) } : null,
    tested: plain(r.tested) ? { sha: token(r.tested.sha), at: time(r.tested.at), runId: token(r.tested.runId), count: int(r.tested.count) ?? 0, more: r.tested.more === true, ...(r.tested.partless === true && { partless: true }) } : null,
    failed: words ? list(r.failed).slice(0, 10).map((line) => text(line, 200)).filter((line) => line !== null) : null,
    run: plain(r.run) ? { jobId: token(r.run.jobId), at: time(r.run.at), began: r.run.began === true, sha: token(r.run.sha), covers: list(r.run.covers).filter((n) => int(n) !== null).slice(0, 40) } : null, wanted: r.wanted === true, tries: int(r.tries) ?? 0, notBefore: time(r.notBefore), letGo: r.letGo === true,
    merges: list(r.merges).slice(0, MAIN_ROWS).filter((m) => int(m?.number) !== null).map((m) => ({ number: m.number, at: time(m.at), test: one(MAIN_MERGE_TESTS, m.test, "waiting"), title: words ? text(m.title, 200) : null, by: words ? text(m.by, 100) : null })), more: int(r.more) ?? 0, came: list(r.came).filter((n) => int(n) !== null).slice(0, 40),
    numbers: Object.fromEntries(Object.entries(plain(r.numbers) ? r.numbers : {}).filter(([n, test]) => /^[1-9][0-9]{0,8}$/.test(n) && MAIN_MERGE_TESTS.includes(test)).slice(-max)),
    // Issue #1699: when main first worked with each, for the task that is done then.
    works: Object.fromEntries(Object.entries(plain(r.works) ? r.works : {}).filter(([n, at]) => /^[1-9][0-9]{0,8}$/.test(n) && time(at) !== null).slice(-max)), forgot: time(r.forgot),
    fix: plain(r.fix) ? { word: one(MAIN_FIX_WORDS, r.fix.word, "works"), number: int(r.fix.number), round: int(r.fix.round), of: int(r.fix.of), at: time(r.fix.at), jobId: token(r.fix.jobId), pullRequest: int(r.fix.pullRequest), takes: int(r.fix.takes), why: reason(r.fix.why), fault: plain(r.fix.fault) ? { n: int(r.fix.fault.n), reason: reason(r.fix.fault.reason) } : null, unsure: r.fix.unsure === true, retest: r.fix.retest === true, rounds: roundsOf(r.fix.rounds, words) } : null,
    lacks: r.lacks === true, waits: list(r.waits).slice(0, MAIN_HELD_ROWS).map((h) => ({ number: int(h?.number), run: token(h?.run), since: time(h?.since) })), waiting: int(r.waiting) ?? 0,
  };
}

/** Whether no test of main can answer any more until something new asks for one: every try is used. */
export const mainGaveUp = (r) => r.tries >= MAIN_TRIES_MAX && r.run === null && !r.wanted;
/** Whether the test that runs has this merge in it: one that landed after it began waits for the next. */
export const mainTests = (r, number) => r.run?.began === true && r.run.covers.includes(number);
/** The rows of these members (`forge:owner/name`), in their order: of one repository's, only those that are on, unless none is. */
export function mainRowsFor(facts, members) {
  const at = list(members).map((m) => (typeof m === "string" ? m : m?.label)).filter((m) => typeof m === "string").map((m) => m.toLowerCase());
  const of = (r) => `${r.forge}:${r.repo}`.toLowerCase();
  const on = new Set(list(facts?.rows).filter((r) => !r.off).map(of));
  return list(facts?.rows).filter((r) => at.includes(of(r)) && !(r.off && on.has(of(r)))).sort((a, b) => at.indexOf(`${a.forge}:${a.repo}`.toLowerCase()) - at.indexOf(`${b.forge}:${b.repo}`.toLowerCase()));
}

/**
 * How a pull request stands with main, for the sixth step of its task (`taskChain`'s `main`): `{ state, text, at? }`, `at` when main first worked with it, or null where nothing tests main for it: no
 * automation of its repository, one that is off, or a merge from before it was set up. `pr` the task's own, `repo` `forge:owner/name`.
 */
export function mainStepOf(facts, { repo, pr, now = null }) {
  const r = mainRowsFor(facts, [repo])[0] ?? null;
  if (r === null || r.off || r.word === "new") return null;
  if (pr === null || pr === undefined || pr.state === "open") return { state: "later", text: "" };
  if (pr.state !== "merged") return { state: "skip", text: "not merged" };
  if (r.word === "unread") return { state: "later", text: "not known" };
  const test = Object.hasOwn(r.numbers, String(pr.number)) ? r.numbers[String(pr.number)] : null;
  // Merged after the last move of main: its look comes within a minute. One it never lists was merged elsewhere, or is not known.
  if (test === null && Number.isFinite(pr.closedAt) && r.forgot !== null && pr.closedAt <= r.forgot) return { state: "later", text: "not known" };
  if (test === null) return !Number.isFinite(pr.closedAt) || !Number.isFinite(r.seen?.at) || pr.closedAt <= r.seen.at ? null : now !== null && now - pr.closedAt > MAIN_UNSEEN_MS ? { state: "later", text: "not known" } : { state: "now", text: "is next" };
  const at = Object.hasOwn(r.works, String(pr.number)) ? { at: r.works[String(pr.number)] } : {};
  if (test === "passed") return { state: "done", text: "works with it", ...at };
  if (test === "mended") return { state: "done", text: "works again", ...at };
  if (test === "not-needed") return { state: "skip", text: "not needed" };
  if (test === "failed") return { state: "back", text: r.fix !== null && r.fix.number !== null && !["left", "asks"].includes(r.fix.word) ? `${r.repo.split("/").at(-1)}#${r.fix.number} fixes it` : `${r.branch ?? "main"} fails` };
  return mainTests(r, pr.number) ? { state: "now", text: "being tested" } : mainGaveUp(r) ? { state: "later", text: "not known" } : { state: "now", text: r.run !== null && !r.run.began ? "in line" : "is next" };
}

/**
 * What main says of a task that was merged as `pr` (issue #1699): `works` with `at` where it is known, `none` where nothing tests main for it, and `not` where main
 * fails with it, is being tested or its word is not known, so that nobody calls it done. `triggers` are the automations of the snapshot (`mainTriggersOf`), null for not read.
 */
export function mainStandsWith(facts, triggers, { repo, pr, now = null }) {
  if (triggers === null) return { word: "not" };
  if (!triggers.some((t) => `${t.forge}:${t.repo}`.toLowerCase() === repo.toLowerCase())) return { word: "none" };
  const row = mainRowsFor(facts, [repo])[0] ?? null;
  if (row === null || row.word === "unread") return { word: "not" };
  // Switched off since: what it said last of this merge stands. Nothing tests one any more that it had not come to.
  const last = row.off ? row.numbers?.[String(pr.number)] : null;
  if (last === "failed") return { word: "not" };
  if (last === "passed" || last === "mended") return { word: "works", at: row.works[String(pr.number)] ?? null };
  const step = mainStepOf(facts, { repo, pr, now });
  if (step === null || step.state === "skip") return { word: "none" };
  return step.state === "done" ? { word: "works", at: step.at ?? null } : { word: "not" };
}

/** The console's read and its two writes. `read(rows)` answers `{ state, rows }` for `mainFacts`; a Valkey that did not answer is `unread` a row. */
export function makeMainCheckService({ redis }) {
  const store = makeMainStore({ redis });
  const one = async (trigger) => {
    try { const [state, held] = await Promise.all([store.shown(trigger.id), store.held(trigger.id)]); return { trigger, state, held }; } catch { return { trigger, state: { unread: true }, held: [] }; }
  };
  /** Change the state as it stands: `{ ok, state }`, `{ refused }` in the words of `step`, or `{ unread: true }`, with `mayStand` where the change was sent and not answered (`trackedWrite`). A state of another repository is none. */
  const write = async (trigger, step) => {
    let refused = null;
    try {
      const state = await trackedWrite(redis, (client) => makeMainStore({ redis: client }).update(trigger.id, (s) => {
        refused = null;
        const own = s !== null && s.kind === trigger.forge && String(s.repo).toLowerCase() === String(trigger.repo).toLowerCase() ? s : null;
        const got = step(own);
        if (got.refused !== undefined) { refused = got.refused; return null; }
        return got.state;
      }));
      return refused === null ? { ok: true, state } : { refused };
    } catch (error) { return error?.code === "contended" ? { refused: "contended" } : { unread: true, ...(error?.mayStand === true && { mayStand: true }) }; }
  };
  return {
    read: async (triggers) => (triggers === null ? { state: "unread" } : { state: "read", rows: await Promise.all(triggers.slice(0, 100).map(one)) }),
    /** Ask for a test of the newest commit. One that is asked for or runs already is that test. */
    testNow: (trigger, at) => write(trigger, (s) => (s === null || s.seen === null ? { refused: "not-seen" } : testComes(s, at) ? { refused: "asked" } : { state: testAsked(s, { at }) })),
    /** Let the merges that wait go on until a test passes (`on`), or hold them again, for the failure that began at `since`. */
    mergesGo: (trigger, on, since) => write(trigger, (s) => (s === null || s.word !== "fails" ? { refused: "works" } : s.since !== since ? { refused: "since" } : { state: mergesGo(s, { on }) })),
  };
}
