/**
 * What a person may change of a job held on a time or a check (issue #1361), pure: the page draws its form from it, the planner
 * and the write in `job-actions.mjs` judge by it, and none of them reads a clock or a queue here.
 */
import { dateHolds, deferredInstantMs, deferredStartOf, waitsForSomething } from "@edgehero/pi-dispatch/deferred-start";
import { isForgeKind } from "@edgehero/pi-dispatch/forges";
import { afterHolds, afterInstantMs, afterMs, unreadableConditions, waitProfileNames } from "@edgehero/pi-dispatch/wait-for";

/** The waits a person can change: a date or a time still ahead, and a wait check, whatever it last answered. */
export const HELD_CHANGE_WHYS = Object.freeze(["deferred-start", "wait-after", "wait-hold", "wait-throttled", "wait-unclear"]);
/** What the form's check field says for "as it is" and for "none": neither is a name a check can have (`PI_WAIT_PROFILES`' own charset). */
export const HELD_CHECK_KEEP = ":keep";
export const HELD_CHECK_NONE = ":none";
const HELD_CHECK_RE = /^[A-Za-z0-9._-]{1,64}$/;

/** The words a change of a held job refuses with, each saying nothing changed. */
export function heldChangeRefusal(kind, { jobId, state, name } = {}) {
  const words = {
    notHeld: `it is ${state ?? "in an unknown state"} now, not held on a time or a check, so there is nothing to change; nothing was changed`,
    unread: "its wait could not be read, so what it waits for is not known; nothing was changed",
    reason: "it does not wait for a time or a check of its own, so there is nothing here to change; nothing was changed",
    changed: "it changed since the preview: preview again; nothing was changed",
    moved: "it moved since the preview: a worker took it or it is no longer held; nothing was changed",
    same: "that is when it starts already; nothing was changed",
    label: "its date is a label on its item, which is read again when it wakes: change the label there; nothing was changed",
    none: "its automation gave it a wait of its own, which its worker needs to find again: keep its check or pick another; nothing was changed",
    now: "nothing it would still wait for is ahead, so it would start at once: press Start now for that, which says what it reserves; nothing was changed",
    schedule: "it runs a schedule, which takes a date and no check; nothing was changed",
    shape: "a time is a date (2026-12-01, meaning 00:00 UTC) or an instant with its zone (2026-12-01T08:00Z, or +02:00); nothing was changed",
    past: "that time has already passed; nothing was changed",
    beyond: "that time is further out than this deployment lets a job wait, so its worker would end it; nothing was changed",
    check: `no wait check named ${name ?? "that"} is on every machine that may take this job (PI_WAIT_PROFILES), so its worker could end it; nothing was changed`,
  }[kind];
  return typeof jobId === "string" ? `${words} (job ${jobId})` : words;
}

/**
 * What a held job's data becomes for the time and the check a person gave, pure: `{ data, was, will }`, each `{ at, checks }`,
 * or `{ refusal }`, a kind of `heldChangeRefusal`. `after` is the form's text ("" for no time, null to leave it); `check` is
 * `HELD_CHECK_KEEP`, `HELD_CHECK_NONE` or a check's name. `limits` is the deployment's `{ datedMaxMs, afterMaxMs, declared }`,
 * `declared` the checks every machine that may take the job can ask (`waitChecksOf`), or null where that is not known.
 *
 * THE TIME IS THE REQUESTER'S DATE WHERE THE JOB HAS ONE (`deferredStart.at`), and its trigger's own `after` stays beside it;
 * else it is the `after` of `run.waitFor`. A `waitFor` that held conditions never becomes empty: the worker reads a job without
 * its trigger's wait as one a service dropped, and ends it (`makeCheckWaitSkew`).
 *
 * A CHANGE IS NO START. What comes out is held to the gate's own rule (`waitsForSomething`) at `now`, and one that no longer waits
 * for a time ahead or for a check is refused (`now`), whatever stands in its data: a time that has passed holds nothing. The write
 * judges it again, by its own clock. A check that is left is asked at the job's next look, and its go starts the job: the preview says so.
 */
export function heldChangeOf(data, { after = null, check = HELD_CHECK_KEEP } = {}, { now, datedMaxMs, afterMaxMs, declared = null } = {}) {
  // A date that came, or whose item was read again at it (`read`), is behind the job: what it waits for then is its trigger's own wait.
  const asked = deferredStartOf(data);
  const dated = asked === null || asked.invalid === true ? asked : asked.read !== undefined || !dateHolds(asked.at, now) ? null : asked;
  if (dated?.invalid === true) return { refusal: "reason" };
  const conditions = Array.isArray(data?.waitFor) ? data.waitFor : [];
  if (unreadableConditions(data ?? {}).length > 0) return { refusal: "reason" };
  if (dated === null && conditions.length === 0) return { refusal: "reason" };
  const checks = waitProfileNames(data);
  const own = afterMs(data);
  const was = { at: dated === null ? own : dated.at, checks };
  let at = was.at;
  if (after !== null) {
    const text = String(after).trim();
    const ms = text === "" ? null : deferredInstantMs(text);
    if (text !== "" && ms === null) return { refusal: "shape" };
    // No time, over one that has passed, is as it is: neither holds the job.
    if (ms !== was.at && !(ms === null && !afterHolds(was.at, now))) {
      if (dated?.source === "label") return { refusal: "label" };
      if (ms !== null && !afterHolds(ms, now)) return { refusal: "past" };
      if (ms !== null && ms - now > (dated === null ? afterMaxMs : datedMaxMs)) return { refusal: "beyond" };
      at = ms;
    }
  }
  let next = checks;
  if (check === HELD_CHECK_NONE) next = [];
  else if (check !== HELD_CHECK_KEEP) {
    if (typeof check !== "string" || !HELD_CHECK_RE.test(check)) return { refusal: "check" };
    if (declared !== null && !declared.includes(check) && !checks.includes(check)) return { refusal: "check", name: check };
    next = [check];
  }
  const sameChecks = next.length === checks.length && next.every((name, i) => name === checks[i]);
  if (at === was.at && sameChecks) return { refusal: "same" };
  // A schedule's dated run takes its trigger again at its date (deferred-gate.mjs), and with it the trigger's own fields alone.
  if (!sameChecks && conditions.length === 0 && !isForgeKind(data?.kind)) return { refusal: "schedule" };
  const instant = (ms) => new Date(ms).toISOString();
  const times = dated !== null ? conditions.filter((c) => afterInstantMs(c?.after) !== null) : at === null ? [] : at === was.at ? conditions.filter((c) => afterInstantMs(c?.after) !== null) : [{ after: instant(at) }];
  const waitFor = [...times, ...next.map((profile) => ({ profile }))];
  const { waitFor: _gone, ...rest } = data;
  // A date taken away is a date that has come: the gate reads the item, as at any date, and goes on to the check.
  const out = { ...rest, ...(dated !== null ? { deferredStart: { ...data.deferredStart, at: at ?? now } } : {}), ...(waitFor.length > 0 ? { waitFor } : {}) };
  if (!waitsForSomething(out, now)) return { refusal: "now" };
  if (conditions.length > 0 && waitFor.length === 0) return { refusal: "none" };
  return { data: out, was, will: { at, checks: next }, dated: dated !== null, labelled: dated?.source === "label", ownAfter: dated !== null ? own : null };
}

/**
 * The wait checks EVERY machine that may take a job of `queue` can ask, by name, from the registry rows' own capabilities (`w:<name>`):
 * its own queue's machine, or for the shared queue all of them, since a machine without the check ends the job. Null where a row
 * was not read, or says nothing of what it has (`capsSeen` false: an older worker), which is not known and never "no check".
 */
export function waitChecksOf(queue, hosts) {
  const rows = Array.isArray(hosts) ? hosts : [];
  const at = typeof queue === "string" ? queue.indexOf("@") : -1;
  const may = at < 0 ? rows : rows.filter((h) => h?.name === queue.slice(at + 1));
  if (may.length === 0 || may.some((h) => h?.notRead === true || h?.capsSeen === false || !Array.isArray(h?.caps))) return null;
  const sets = may.map((h) => h.caps.filter((cap) => typeof cap === "string" && cap.startsWith("w:")).map((cap) => cap.slice(2)));
  return sets[0].filter((name) => HELD_CHECK_RE.test(name) && sets.every((set) => set.includes(name))).sort();
}
