/**
 * What a person can press about main (issue #1581, `REQ-MAIN-AFTER-MERGE`): two entries of the console's one action table, on the project's
 * card of main and on the After a merge automation's page.
 *
 *   main-test    asks for one test of the newest commit. The worker queues it at its next look, on the automation's own limits, so it is paid as a
 *                run of that automation is; where the repository's own checks are the proof they are read again, which is free.
 *   main-let-go  lets the merges that main holds back go on until a test passes, or (`on: false`) holds them again. It spends nothing and merges
 *                nothing by itself: each merge is still judged by its own grant. A person's alone, as the hold is what a person set up.
 *
 * Both name the automation by its `id`, read from the triggers file as it is now, and are held at their Confirm to the entry the preview read: another
 * proof, skill or limit is another test. Letting merges go on is for the failure it showed (`since`), never a later one. They write the state the worker keeps by compare and set.
 */
import { writeUnanswered } from "../job-actions.mjs";
import { testComes } from "@edgehero/pi-dispatch/main-check";
import { entriesAsWritten, parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { fileFormValueDigest } from "../file-form-fields.mjs";
import { ownCapOf } from "../main-check-form.mjs";
import { eachNow, followUpCostHolds, testCostText } from "./file-form-actions.mjs";
import { reserveText } from "./reserve-words.mjs";

export const MAIN_CHECK_REFUSALS = Object.freeze({
  unread: "the deployment's Valkey did not answer, so whether main works is not known; nothing was changed; try again",
  file: "the triggers file could not be read, or does not load, so nothing was changed",
  gone: "no After a merge automation has that name any more, so nothing was changed",
  off: "that automation is switched off, so nothing tests main; switch it on first",
  "not-seen": "the worker has not looked at that repository yet, so it knows no commit to test. It looks once a minute while it runs",
  asked: "a test of main is asked for already, or in line",
  works: "main does not fail, so it holds no merge back",
  since: "main worked again in between, and fails anew: look at what fails now, and preview this again",
  contended: "what is known of main changed at every try",
});
/** What a choice of the question about main does, where the worker does it itself: `{ line, free }`, or null for one that starts a run. `id` is the automation that asked. */
export function mainAnswerLine(key, id, ctx) {
  const own = /^take-\d+$/.test(key ?? "") || key === "let-go" || key === "test-again";
  if (!own) return null;
  const { entry, refuse: no } = automationOf(id, ctx);
  // Off or gone, the worker does nothing with it. A file that this console cannot read says nothing of that.
  if (no !== undefined && no.status !== 503) return { free: true, line: "Nothing tests main: its After a merge automation is off, or gone. This ends the question and nothing more." };
  if (/^take-\d+$/.test(key ?? "")) return { free: true, line: `The worker opens a pull request that puts the lines of #${key.slice(5)} back as they were, and you merge it. Where it cannot be sure of them it opens none, says so on the task and asks again. No run starts, so nothing is paid.` };
  if (key === "let-go") return { free: true, line: "Merges of the same files go on, until a test of main passes. No run starts, so nothing is paid." };
  // The cost of a test is its own automation's, and its checks may be the proof.
  const cost = entry === undefined ? "It runs under that one's own limits" : testCostText(eachNow(ownCapOf(entry.run.maxCostUsd), ctx));
  return entry?.run.main?.proof === "checks" ? { free: true, line: "The repository's own checks on main are read again. No run starts, so nothing is paid." } : { free: false, line: `main is tested once more, by its After a merge automation. ${cost}. No other run starts.` };
}
const TEST_SENT = Object.freeze({ what: "The test of main", done: "asked for", asked: "it", next: "Look at the page again before you ask once more." });
const GO_SENT = Object.freeze({ what: "Whether merges go on", done: "changed", asked: "the change", next: "Look at the page again before you ask once more." });
const NEEDS = Object.freeze(["mainCheck", "paths", "rm"]);
const CHANGED = "that automation was changed since the preview; nothing was changed: preview it again";
const refuse = (why, status = 409) => ({ refusal: `${MAIN_CHECK_REFUSALS[why]}.`, status });
const short = (sha) => (typeof sha === "string" ? sha.slice(0, 7) : "its newest commit");

/** The automation `id` names, as the triggers file loads it: `{ trigger, entry }`, or `{ refuse }`. */
function automationOf(id, ctx) {
  if (typeof id !== "string" || id === "" || id.length > 100) return { refuse: { refusal: "id must be the automation's id. Nothing was changed.", status: 400 } };
  let loaded;
  try { loaded = parseTriggersDocument(ctx.fs.readFileSync(ctx.a.paths.triggersPath, "utf8"), ctx.a.paths.triggersPath).triggers; } catch { return { refuse: refuse("file", 503) }; }
  const entries = entriesAsWritten(loaded);
  const index = entries.findIndex((e) => e.on.type === "after_merge" && e.on.id === id);
  if (index < 0) return { refuse: refuse("gone") };
  const entry = entries[index];
  if (loaded[index].on.type !== "after_merge") return { refuse: refuse("off") };
  return { entry, trigger: { index, id, forge: entry.run.kind, repo: entry.run.repository, main: entry.run.main } };
}
/** Its state now, or `{ refuse }`. */
async function stateOf(trigger, ctx) {
  const got = await ctx.a.mainCheck.read([trigger]);
  const row = got.rows?.[0];
  return row === undefined || row.state?.unread === true ? { refuse: refuse("unread", 503) } : { state: row.state, held: row.held };
}
/** `sent`: what was asked for, for the sentence of a change Valkey was sent and did not answer. */
const answered = (res, sent) => (res.ok ? { ok: true } : res.unread ? writeUnanswered(res, sent) : { invalid: `${MAIN_CHECK_REFUSALS[res.refused] ?? "it could not be done"}; nothing was changed` });

export const makeMainCheckActions = ({ reserveInputsLive }) => [
  {
    name: "main-test", kind: "main-test", paid: true, mayBeFree: true, bulk: false, needs: NEEDS,
    async preview(body, ctx) {
      const found = automationOf(body?.id, ctx);
      if (found.refuse) return found.refuse;
      const { trigger, entry } = found;
      const read = await stateOf(trigger, ctx);
      if (read.refuse) return read.refuse;
      const s = read.state;
      if (s === null || s.seen === null) return refuse("not-seen");
      if (testComes(s, Date.now())) return { unchanged: `${MAIN_CHECK_REFUSALS.asked}; nothing was changed` };
      const checks = trigger.main.proof === "checks";
      const own = ownCapOf(entry.run.maxCostUsd);
      const reserve = checks ? null : ctx.a.rm.estimateReserve(entry.run, await reserveInputsLive(ctx));
      return {
        target: `main:${trigger.id}`,
        payload: { id: trigger.id, entry: fileFormValueDigest(entry), ...(checks ? {} : { cost: { own, each: eachNow(own, ctx) } }) },
        plan: { id: trigger.id, repo: trigger.repo },
        ...(checks ? { free: true } : { reserve }),
        summary: [
          `Test ${s.branch} of ${trigger.repo} now, at ${short(s.seen.sha)} or what is newest when it starts`,
          checks ? "It reads the repository's own checks again at the next look, which costs nothing" : `One paid run of ${trigger.id}. ${reserveText(reserve) ?? "What it may hold could not be estimated here."}`,
          ...(s.run !== null ? ["A test runs now; this one follows it"] : []),
          "The worker starts it at its next look, within a minute. No merge waits for a test that runs",
          "Audited as main-test",
        ],
      };
    },
    async apply(entry, ctx) {
      const { id, entry: seen, cost } = entry.payload ?? {};
      const found = automationOf(id, ctx);
      if (found.refuse) return { invalid: found.refuse.refusal };
      if (fileFormValueDigest(found.entry) !== seen) return { invalid: CHANGED };
      if (!followUpCostHolds(cost, ctx)) return { invalid: "what one test may cost is higher now than the preview said; preview it again. Nothing was changed" };
      return answered(await ctx.a.mainCheck.testNow(found.trigger, Date.now()), TEST_SENT);
    },
  },
  {
    name: "main-let-go", kind: "main-let-go", paid: false, bulk: false, needs: NEEDS,
    async preview(body, ctx) {
      const { id, on } = body ?? {};
      if (typeof on !== "boolean") return { refusal: "on must be true or false. Nothing was changed.", status: 400 };
      const found = automationOf(id, ctx);
      if (found.refuse) return found.refuse;
      const { trigger, entry } = found;
      const read = await stateOf(trigger, ctx);
      if (read.refuse) return read.refuse;
      const { state: s, held } = read;
      if (s?.word !== "fails") return { unchanged: `${MAIN_CHECK_REFUSALS.works}; nothing was changed` };
      if (s.letGo === on) return { unchanged: `${on ? "Merges go on already" : "Merges wait already"}; nothing was changed` };
      const failed = (Array.isArray(s.tested?.failed) ? s.tested.failed : []).filter((line) => typeof line === "string");
      const numbers = held.map((h) => h.number).filter(Number.isSafeInteger);
      return {
        target: `main:${trigger.id}`,
        payload: { id: trigger.id, on, entry: fileFormValueDigest(entry), since: s.since },
        plan: { id: trigger.id, repo: trigger.repo, on },
        summary: on
          ? [
              `Let merges into ${s.branch} of ${trigger.repo} go on, though it fails its test`,
              ...(failed.length > 0 ? [`What fails: ${failed.slice(0, 3).join("; ")}${failed.length > 3 ? `; and ${failed.length - 3} more` : ""}`] : []),
              ...(numbers.length > 0 ? [`${numbers.length === 1 ? "One waits" : `${numbers.length} wait`} now: ${numbers.slice(0, 8).map((n) => `#${n}`).join(", ")}. ${numbers.length === 1 ? "It goes" : "They go"} on in the order they came, each still judged by its own grant`] : []),
              "The page keeps saying that it fails, and what fixes it goes on",
              "They wait again after its next good test, at its next failure",
              "Audited as main-let-go",
            ]
          : [`Hold merges into ${s.branch} of ${trigger.repo} back again`, "Merges by a grant that change the files it names wait until it works", "What merged meanwhile stays merged", "Audited as main-let-go"],
      };
    },
    async apply(entry, ctx) {
      const { id, on, entry: seen, since } = entry.payload ?? {};
      const found = automationOf(id, ctx);
      if (found.refuse) return { invalid: found.refuse.refusal };
      if (fileFormValueDigest(found.entry) !== seen) return { invalid: CHANGED };
      return answered(await ctx.a.mainCheck.mergesGo(found.trigger, on === true, since), GO_SENT);
    },
  },
];

/** `paidLabel` the table's own words for what a paid act may hold. */
export const mainCheckWriteRules = ({ paidLabel }) => ({
  "main-test": {
    fields: ["id"], danger: false,
    undo: () => "Once it is in line: take it out on Jobs, or cancel its run",
    inverse: () => null,
    confirmLabel: (out) => (out.free === true ? "Read its checks again" : paidLabel("Test main now", out.reserve)),
    done: () => "Asked for a test of main. The worker starts it at its next look",
  },
  "main-let-go": {
    fields: ["id", "on"], danger: false,
    undo: (out) => (out.plan.on === false ? "Let merges go on again" : "Hold them again. What merged meanwhile stays merged"),
    inverse: (out) => ({ action: "main-let-go", body: { id: out.plan.id, on: out.plan.on !== true } }),
    confirmLabel: (out) => (out.plan.on === false ? "Hold merges again" : "Let merges go on"),
    done: (out) => (out.plan.on === false ? "Merges wait for main again" : "Merges go on, though main fails"),
  },
});
