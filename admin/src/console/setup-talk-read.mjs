/**
 * What Set up, its talk and Home draw of a deployment that is being set up (issue #1762, `REQ-BROWSER-FIRST-RUN-SETUP`): one read for all three,
 * so none says another thing than the next.
 *
 * `state` is one of: `open`, nothing stands yet and the talk leads; `made`, the talk set it up and can take that back; `by-hand`, something
 * stands that the talk did not make; `none`, this console has no talk (nobody ran `up --console` here, or it may change nothing).
 *
 * WHAT IS SLOW IS NEVER WAITED FOR TWICE. The logins and a repository's issues come from a child of the console. A page a person opens waits for
 * its logins; a live update draws what was read last and has the next read start beside it. Issues are asked for on the forge, at most once a
 * minute, and no page waits for them: it says they are being read, and the next update has them.
 *
 * WHO READS IT. The answers are a person's words, so a viewer and an agent get the state and nothing beside it.
 */
import { askedNext, placesFor } from "../setup-talk.mjs";

export const LOGINS_KEPT_MS = 10_000;
export const ISSUES_KEPT_MS = 30_000;
/** How many repositories the last question looks through for an open issue. */
const ISSUE_HOMES_MAX = 4;

const kept = new WeakMap();
/** What `read()` last answered under `key`, `{ got, at }`; `again` says when it is read anew, `wait` whether this caller waits for that. */
async function lastRead(host, key, read, { now, keep, wait }) {
  if (!kept.has(host)) kept.set(host, new Map());
  const all = kept.get(host), had = all.get(key) ?? { got: undefined, at: null, running: null };
  all.set(key, had);
  if (had.running === null && (had.at === null || wait || Math.abs(now - had.at) >= keep)) {
    had.running = Promise.resolve().then(read).catch(() => ({ refusal: "unreachable" })).then((got) => { had.got = got; had.at = now; had.running = null; });
  }
  if (wait && had.running !== null) await had.running;
  return had.got;
}

/**
 * What the last question can offer: the newest issues of the first repository that has one and lets pi work there. One with nothing in it, or
 * that did not answer, is no reason to stop at it, and `none` says that each was read and has nothing.
 */
async function firstWithIssues(host, forge, repos) {
  let closed = null, unsaid = null, first = null;
  for (const repo of repos.slice(0, ISSUE_HOMES_MAX)) {
    const got = { repo, ...(await host.look({ look: "issues", forge, repo })) };
    first ??= got;
    if (got.issues?.length > 0 && got.guarded !== false) return got;
    if (got.issues?.length > 0) closed ??= got;
    else if (got.refusal || got.unlisted) unsaid ??= got;
  }
  return closed ?? unsaid ?? { ...first, none: true };
}

/**
 * Whether a deployment has nothing yet that the talk would set up: `fresh` is the files' word, `firstRun` the fleet's, true where it was not
 * read. One whose talk was `begun` may have runs behind it: Undo took all of it away, and it is set up again from the same answers.
 */
export function talkState({ machine, undoable, fresh, firstRun, begun = false }) {
  if (undoable) return "made";
  if (machine === null) return "none";
  return fresh && (firstRun || begun) ? "open" : "by-hand";
}

/** The provider of each key this machine holds, a login's own left out: those are read by whether they are signed in. */
const keysOf = (view) => [...new Set((Array.isArray(view?.held) ? view.held : []).filter((h) => h?.kind !== "subscription" && typeof h.provider === "string").map((h) => h.provider))];

/**
 * `{ state }` for whoever may not answer, and for an operator with it: `host`, `machine` (`makeTalkHost.view`), `github`, `logins` (null: being
 * read; `{ refusal }`), `keys`, `talk` (null: nobody began; `unread`), `left` (`askedNext`), `places`, `plan` at the one look, `repo` and
 * `issues` at the first task (undefined: being read), and `undoable`, with `halfway` where the
 * console ended while it wrote. `start` is what became of the first task that was just started (`started` its name, `startOf` the read of it). `page` decides what is read: Home asks for no logins and no issues.
 */
export async function readSetupTalk(setupTalk, { page, role, live = false, now, firstRun = true, started = null, startOf = null }) {
  if (!setupTalk) return { state: "none" };
  const { talk, host, hostName } = setupTalk;
  const got = talk.read(), said = got.talk ?? null;
  const machine = host.available() ? host.view() : null, undo = talk.undoPlan(), undoable = undo !== null;
  const state = talkState({ machine, undoable, fresh: talk.fresh(), firstRun, begun: said !== null });
  if (role !== "operator") return { state };
  const out = { state, host: hostName(), machine, undoable, halfway: undo?.halfway === true, talk: said, unread: got.unread === true, left: said === null ? null : askedNext(said), places: said === null ? null : placesFor(said), keys: keysOf(talk.held()), logins: null };
  if (page === "overview" || (state !== "open" && state !== "made")) return out;
  if (page === "setup") return { ...out, logins: (await lastRead(host, "logins", () => host.look({ look: "logins" }), { now, keep: LOGINS_KEPT_MS, wait: !live })) ?? null };
  out.github = host.github(null);
  if (said === null || got.unread) return out;
  if (state === "open" && said.step === "look") {
    const plan = await talk.plan();
    out.plan = plan.refusal ? { refusal: plan.refusal, needs: plan.needs ?? null } : { look: plan.look, digest: plan.digest };
  }
  if (state === "made" && started !== null && startOf !== null) { out.start = await startOf(started); return out; }
  const { forge, repos } = said.place;
  if (state === "made" && !out.halfway && said.step === "task" && forge !== null && repos.length > 0) {
    const got = await lastRead(host, `issues ${forge} ${repos.join(" ")}`, () => firstWithIssues(host, forge, repos), { now, keep: ISSUES_KEPT_MS, wait: false });
    const repo = got?.repo ?? repos[0];
    out.repo = { forge, repo, starts: talk.starts(forge, repo), others: got?.none === true && repos.length > 1 };
    out.issues = got;
  }
  return out;
}
