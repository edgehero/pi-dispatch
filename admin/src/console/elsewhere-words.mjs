/**
 * What a refusal of work on other machines says (issue #1359 row 11), by the machine's closed reason: a leaf the actions and the
 * pages both read, so the words a preview refuses with and the words a page says of a request that was refused are one. A leaf
 * on purpose: the panels import it, and the host operations' words (`host-actions.mjs`) reach the page table through the action
 * table, so the actions hand those in as `fallback` and a page says the few an apply can meet itself (`APPLY_WORDS`).
 */

/** What an apply of one of these can meet besides their own reasons, said on the page that follows it. */
const APPLY_WORDS = Object.freeze({
  "plan-stale": (host) => `${host} changed since the preview, so nothing was done. Preview it again.`,
  expired: (host) => `The request waited too long before ${host}'s worker took it, so it did nothing. Preview it again.`,
  "wrong-host": () => "The request reached another host's worker, which did nothing. Preview it again.",
  "backup-running": (host) => `A backup or a restore is running on ${host} now, so nothing was done. Try again once it has ended.`,
  unavailable: (host) => `${host}'s worker could not do it just now. Nothing was changed; try again.`,
  "invalid-request": () => "The request did not hold to the host request contract, so nothing was done.",
});
const applyWords = (reason, { host }) => (APPLY_WORDS[reason] ?? ((h) => `${h} answered ${reason}; nothing was changed.`))(host);

/** What each operation is called where an older worker does not know it, and how it is done on that machine instead. */
const OLDER_WORDS = Object.freeze({
  "cron-fire": (host, { id }) => ["Fire now", `Fire it on ${host} itself: its own console's Fire now, or pi-dispatch run --trigger ${id ?? "<id>"} there.`],
  "triggers-copy": (host) => ["copy of a triggers file", `Copy the file on ${host} itself, or upgrade its worker first.`],
  "triggers-restore": (host) => ["Put back", `Put its file back on ${host} itself: the file it kept is beside its triggers file, as triggers.json.before-copy and the first 16 hex of its digest, then of the copy's.`],
  "resident-log": (host, { name }) => ["read of a log", `Read it on ${host}: pi-dispatch resident logs ${name ?? "<name>"} there, or its own console's page.`],
});

/**
 * What a refusal of work on other machines says, by the machine's closed reason: what happened, and what to do. Anything
 * else is `fallback`'s: the host operations' own words (`hostReasonWords`) where the actions ask, a page's few where it does.
 */
export function elsewhereReasonWords(reason, { host = "the machine", version = null, op = null, id = null, name = null } = {}, fallback = applyWords) {
  if (reason === "unsupported" && OLDER_WORDS[op]) {
    const [what, how] = OLDER_WORDS[op](host, { id, name });
    return `${host}'s worker${version ? ` (version ${version})` : ""} is from a release before this, and answered that it takes no ${what} from another machine's console, so nothing was done. ${how}`;
  }
  const own = {
    "cron-unknown": `${host}'s triggers file has no cron trigger with this id, so its file is not this console's. Nothing was queued. Copy the triggers file to ${host} first.`,
    "cron-entry-differs": `${host}'s triggers file holds this automation otherwise than this console's, so what it would run is not what this preview showed. Nothing was queued. Copy the triggers file to ${host} first, or fire it from its own console.`,
    "cron-off": `It is switched off in ${host}'s triggers file, so nothing starts it there. Nothing was queued.`,
    "cron-elsewhere": `${host} does not serve this schedule: its folder is not on that machine, or its run.worker names another. Nothing was queued.`,
    "cron-kind": `${host} starts only a flow on a folder this way, as Fire now does: a cron run on a repository, a command, a portfolio or a roadmap is fired there with pi-dispatch run --trigger. Nothing was queued.`,
    "folder-not-repo": `Its folder on ${host} is not a git repository with a commit, so its run would be refused there before it starts. Nothing was queued.`,
    "folder-dirty": `Its folder on ${host} has uncommitted changes, and a local run edits it in place with no undo. Commit or stash them there first. Nothing was queued.`,
    "folder-unknown": `Whether its folder on ${host} has uncommitted changes could not be told in time. Nothing was queued; try again.`,
    "cron-fired-already": `It was already fired this minute on ${host}, so nothing more was queued.`,
    // Fire now's own admission (`checkDispatchRun`), each judged on that machine by its own settings and disk.
    "run-roots": `Its folder on ${host} is not under ${host}'s PI_DISPATCH_RUN_ROOTS (or none are set there), so Fire now does not start it there, as it would not from ${host}'s own console. Nothing was queued.`,
    "run-allowance": `${host}'s dispatch_run allowance holds no start this hour (PI_DISPATCH_RUN_PER_HOUR there, 0 turns Fire now off), so nothing was queued. Try again next hour, or raise it on ${host}.`,
    "flow-not-allowed": `Its flow is not one a Fire now may start on ${host}: its SKILL.md in the folder there needs ai-trigger: allow at the folder's commit, or the folder's objects are not what its commit says. Nothing was queued.`,
    "kept-missing": `${host} no longer has the file this copy kept (it keeps the newest four beside its triggers file), or it is not the one its digest names, so nothing was put back. Its file stays the copy.`,
    "triggers-unset": `${host} schedules no cron (its .env names no triggers file), so it has no file for this to replace. Nothing was written.`,
    "triggers-unreadable": `${host}'s worker could not open its triggers file there, so nothing was done.`,
    "triggers-invalid": `${host}'s worker would not load this file (its own loader refused it: a cap above its PI_MAX_COST_USD, or a field its release does not know), so nothing was written. Run pi-dispatch triggers check on ${host} to see why.`,
    "triggers-newer": `This file is of a version ${host}'s release does not read, so nothing was written. Upgrade ${host} first.`,
    "triggers-locked": `Another write held ${host}'s triggers file just then, so nothing was written. Preview it again.`,
    "triggers-changed": op === "triggers-restore" ? `${host}'s triggers file is no longer the copy, so its own is not put back over what changed it since. Nothing was written.` : `${host}'s triggers file changed since the preview, so nothing was written. Preview it again.`,
    "resident-no-logs": `${host} keeps no log of ${name ?? "it"}: it has not run there, or its logs were taken by the reaper.`,
    "segment-unknown": `${host} has no such segment log of ${name ?? "it"} now: the reaper may have taken it.`,
    "logs-unreadable": `${host}'s worker could not open ${name ? `${name}'s` : "its"} logs there: its folder, or something where a log belongs that is not a plain file, so none of it was read.`,
  };
  return own[reason] ?? fallback(reason, { host, version, op });
}

