/**
 * The card of every change the Assistant proposes (issue #1364, `REQ-FLEET-CHAT`, the WorkAssistantChanges card): a title and
 * rows that say what a Confirm will do, for each write tool. `cardFor(action, body, out)` takes the action, the very body its
 * confirm will send, and what the action's own preview answered (`planForCard`), or null where no planner runs.
 *
 * A CARD'S WORDS ARE THE CONSOLE'S, AND THE MODEL READS THEM. A row holds what the tool was given, or a field named here of the
 * entry the change is about: never a preview's own sentences or its diff, which can carry an issue's title or a person's private
 * words, and never a value of a field not named here. A card adds no text from outside to a conversation, so it never marks one.
 */
import { createHash } from "node:crypto";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { COUNCIL_CHAT_ACTIONS } from "./council-chat.mjs";
import { creditHeld } from "./console/reserve-words.mjs";

const TEXT_MAX = 300;
const LIST_MAX = 6;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const clip = (v, max = TEXT_MAX) => {
  const line = String(v).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 3)}...` : line;
};
const listed = (items) => {
  const all = (Array.isArray(items) ? items : [items]).filter((v) => v !== undefined && v !== null && v !== "").map((v) => clip(v, 120));
  return all.length > LIST_MAX ? `${all.slice(0, LIST_MAX).join(", ")}, and ${all.length - LIST_MAX} more` : all.join(", ");
};
/** Dollars as every page writes them, "5" as $5.00; what is no amount is said as it was given, for the preview to refuse. */
const usd = (v) => {
  const s = String(v);
  if (!/^[0-9]+([.][0-9]+)?$/.test(s)) return clip(v, 20);
  const [whole, part = ""] = s.split(".");
  return `$${whole}.${part.padEnd(2, "0")}`;
};
const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
const writes = (what, action) => ["Writes", `${what}, as ${action}, with your name`];
const said = (v) => (v === undefined || v === null || v === "" ? "not set" : typeof v === "boolean" ? (v ? "on" : "off") : Array.isArray(v) ? listed(v) : clip(v));

/**
 * The dollars a preview says a start holds, or null where it names none. Several starts at once: the sum is said whole only where each
 * one's is known, since a job without a dollar limit, or one whose data could not be read, adds nothing to it.
 */
function holds(out) {
  const r = out?.reserve;
  if (!isObject(r)) return null;
  if (r.bulk === true) {
    const all = jobsOf(out).length;
    const known = jobsOf(out).filter((t) => Number.isSafeInteger(t?.reserve?.dollarsMicros) || t?.reserve?.zeroRated === true).length;
    const credit = r.creditMicros > 0 ? `$${formatMicros(r.creditMicros)} of included credit` : null;
    if (known === all && credit !== null) return `up to ${r.dollarsMicros > 0 ? `$${formatMicros(r.dollarsMicros)} and ` : ""}${credit}`;
    if (known < all || all === 0) return known === 0 ? `an amount not known here: no dollar limit of ${all === 1 ? "it" : "any of them"} could be read` : `at least $${formatMicros(r.dollarsMicros)}, and what ${all - known} more ${all - known === 1 ? "holds is" : "hold is"} not known here`;
  }
  if (r.onCredit) return creditHeld(r);
  const micros = r.dollarsMicros ?? r.totalMicros;
  return Number.isSafeInteger(micros) && micros >= 0 ? `up to $${formatMicros(micros)}` : null;
}
const heldRow = (out) => (holds(out) === null ? [] : [["Holds", holds(out)]]);

/** One entry of a file as it is and as it becomes, by its row: the preview's own evidence, read by name. */
function entryAt(out, list, index) {
  const at = (side) => (Array.isArray(out?.policyEvidence?.[side]?.[list]) ? out.policyEvidence[side][list][index] ?? null : null);
  return { before: at("before"), after: at("after") };
}
/** What changes between two entries, for the fields named: `[label, "a → b"]`. */
const changed = (fields, before, after) => fields.map(([label, read]) => [label, said(read(before ?? {})), said(read(after ?? {}))]).filter(([, a, b]) => a !== b).map(([label, a, b]) => [label, `${a} → ${b}`]);

const automationCalled = (t, index) => (typeof t?.name === "string" && t.name !== "" ? clip(t.name, 100) : `automation ${index + 1}`);
/** What starts an automation, from its fields alone. */
function startsWhen(on) {
  if (!isObject(on)) return "as its entry says";
  if (on.type === "cron") return `its schedule ${clip(on.pattern ?? "", 100)}`;
  if (on.type === "after_merge") return `a merge into the default branch that changes ${listed(on.paths ?? [])}`;
  const parts = [on.phrase ? `the comment ${clip(on.phrase, 100)}` : null, on.any?.length ? `the label ${listed(on.any)}` : null, on.action ? listed(on.action) : null].filter(Boolean);
  return `${{ label: "a label", comment: "a comment", pull_request: "a pull request", issue: "an issue" }[on.type] ?? clip(on.type ?? "its event", 40)}${parts.length ? `: ${parts.join(", ")}` : ""}`;
}
const RUN_FIELDS = [["Skill", (t) => t.run?.flow], ["Provider", (t) => t.run?.provider], ["Model", (t) => t.run?.model], ["Turns", (t) => t.run?.maxTurns], ["Memory a job", (t) => t.run?.memory], ["CPUs a job", (t) => t.run?.cpus], ["Backend", (t) => t.run?.backend], ["Says its progress", (t) => t.run?.progress], ["Comments its status", (t) => t.run?.statusComment], ["Recovers", (t) => t.run?.recover], ["Can be steered", (t) => t.run?.steer]];

/** A window's hours; where only one of them was given and no plan holds the rest, that one. */
const hours = (w) => (w?.from && w?.to ? `${w.from}–${w.to} ${w.tz || "UTC"}` : w?.from || w?.to || w?.tz ? [w.from ? `from ${w.from}` : null, w.to ? `to ${w.to}` : null, w.tz ?? null].filter(Boolean).join(" ") : undefined);
const scopeSaid = (scope) => (scope === "*" ? "everything" : scope === undefined ? "not set" : clip(scope, 200));
const PAUSE_FIELDS = [["For", (w) => scopeSaid(w.scope)], ["Hours", hours], ["Days", (w) => w.days], ["From day", (w) => w.dateFrom], ["To day", (w) => w.dateTo]];
const LIMIT_FIELDS = [["Jobs a day", (l) => l.day], ["Jobs a week", (l) => l.week], ["Jobs a month", (l) => l.month], ["At once", (l) => l.concurrent], ["A day", (l) => (l.dayUsd === undefined ? undefined : usd(l.dayUsd))], ["A week", (l) => (l.weekUsd === undefined ? undefined : usd(l.weekUsd))], ["A month", (l) => (l.monthUsd === undefined ? undefined : usd(l.monthUsd))], ["Memory", (l) => l.memory], ["CPUs", (l) => l.cpus], ["Of a machine", (l) => l.hostShare], ["Room for", (l) => (l.minJobs === undefined ? undefined : plural(l.minJobs, "job"))]];
/** An entry's own fields that are set, each a row. */
const setRows = (fields, entry) => fields.map(([label, read]) => [label, read(entry ?? {})]).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([label, v]) => [label, said(v)]);
const LANES = { now: "Now", next: "Next", later: "Later", notPlanned: "Not planned" };
const goes = (b) => `${LANES[b.lane] ?? (b.lane === undefined ? "where it is asked for" : clip(b.lane, 40))}${b.above ? `, above ${clip(b.above, 120)}` : b.below ? `, below ${clip(b.below, 120)}` : Number.isSafeInteger(b.position) ? `, place ${b.position}` : ""}`;
const item = (b) => listed(b.refs ?? b.ref ?? b.item);
const byRef = (title, where, extra = () => []) => (b, _out, action) => ({ title, rows: [["Item", item(b)], [where === "list" ? "List" : "Project", clip(b[where] ?? "")], ...extra(b), writes(where === "list" ? "the list" : "the roadmap", action)] });
const NOTHING_STARTS = ["Starts", "nothing"];

/** A row of the split's history that goes back to the envelope's own shares and not to the row's (`revert`, allocation.mjs). */
const backToNeutral = (row) => row.outcome === "expired" || typeof row.planId !== "string";
/** A starter's own answers in one row, so that several starters fit on one card. */
const starterRow = (s) => { const said = [s?.leaveOut?.length ? `without ${listed(s.leaveOut)}` : null, s?.include?.length ? `with ${listed(s.include)}` : null, s?.capUsd !== undefined ? `at most ${usd(s.capUsd)}` : null].filter(Boolean); return said.length === 0 ? null : [clip(s.name, 40), said.join("; ")]; };
/** What a bulk change is narrowed to. */
const narrowed = (b) => [...(b.queue ? [["Queue", clip(b.queue)]] : []), ...(b.repo ? [["Repository", clip(b.repo)]] : [])];
const jobsOf = (out) => (Array.isArray(out?.targets) ? out.targets : []);
const jobRow = (out, b) => ["Jobs", jobsOf(out).length > 0 ? listed(jobsOf(out).map((t) => t.jobId)) : clip(b.jobId ?? "as its preview finds them")];

/** Issue #1328: a view as the model wrote it, every field of its spec that is set; what each may be is the validator's, which the action's preview runs. */
const oneOrMore = (v) => (Array.isArray(v) ? v : [v]).map((x) => clip(x, 120)).join(" or ");
/** A view's filter in as many rows as it takes: a row is cut at 600 characters, and a field cut away would not be on the card a person confirms. */
const filterRows = (filter) => {
  const rows = [];
  for (const [k, v] of Object.entries(isObject(filter) ? filter : {})) {
    const part = `${k} ${oneOrMore(v)}`;
    if (rows.length > 0 && rows.at(-1).length + part.length < 598) rows[rows.length - 1] += `, ${part}`;
    else rows.push(part);
  }
  return rows.map((words, i) => [i === 0 ? "Only" : "And only", words]);
};
const viewRows = (s) => [
  ["View", [s.id, s.title].filter((v) => v !== undefined).map((v) => clip(v, 120)).join(": ")], ["Shows", `${clip(s.source ?? "")} as ${clip(s.layout ?? "")}`],
  ...filterRows(s.filter),
  ["Fields", (Array.isArray(s.columns) ? s.columns : []).map((c) => (isObject(c) ? `${clip(c.field, 40)} as ${clip(c.label ?? c.field, 80)}` : clip(c, 40))).join(", ")],
  // Issue #1329: the page a custom view shows, and whose it is: which one is what the person agrees to.
  ...(!isObject(s.page) ? [] : [["Page", [clip(s.page.name ?? s.page.file ?? ""), ...(s.page.resident === undefined ? [] : [`a page ${clip(s.page.resident)} keeps`]), ...(s.page.run === undefined ? [] : [`a file run ${clip(s.page.run)} kept`]), ...(s.page.host === undefined ? [] : [`on ${clip(s.page.host)}`])].join(", ")]]),
  ...[["Grouped by", s.groupBy], ["Rows", s.rows], ["Columns", s.cols], ["Sorted by", s.sort], ["At most", s.limit]].filter(([, v]) => v !== undefined).map(([k, v]) => [k, clip(v)]),
];

/** Each action's card, `(body, out, action) => { title, rows, foot? }`. */
const CARDS = {
  "trigger-add": (b) => {
    const t = b.trigger ?? {};
    return { title: "New automation", rows: [["Starts when", t.kind === "cron" ? `its schedule ${clip(t.pattern ?? "")}` : startsWhen({ type: t.kind, phrase: t.phrase, any: t.labels, action: t.action })], ...(t.flow ? [["Skill", clip(t.flow)]] : []), ...(t.repository || t.folder ? [["Where", clip(t.repository ?? t.folder)]] : []), ...(t.task ? [["pi does", clip(t.task)]] : []), ...(t.model ? [["Model", clip(t.model)]] : [])] };
  },
  "trigger-edit": (b, out, action) => {
    const { before, after } = entryAt(out, "triggers", b.index);
    const rows = before === null ? RUN_FIELDS.map(([label, read]) => [label, read({ run: b })]).filter(([, v]) => v !== undefined).map(([label, v]) => [label, said(v)]) : changed(RUN_FIELDS, before, after);
    return { title: `Change ${automationCalled(before, b.index)}`, rows: [...rows, ["From", b.memory || b.cpus ? "the next run. Jobs in line take the new job size and keep the rest of what they were queued with" : "the next run. Jobs in line keep what they were queued with"], writes(`row ${b.index + 1} of the automations`, action)] };
  },
  "trigger-on": (b, out, action) => {
    const { before } = entryAt(out, "triggers", b.index);
    return { title: `Switch ${automationCalled(before, b.index)} on`, rows: [...(before ? [["Starts when", startsWhen(before.on)]] : []), ...(before?.run?.flow ? [["Skill", clip(before.run.flow)]] : []), ["Missed", "what happened while it was off starts nothing"], writes(`row ${b.index + 1} of the automations`, action)] };
  },
  "trigger-off": (b, out, action) => ({ title: `Switch ${automationCalled(entryAt(out, "triggers", b.index).before, b.index)} off`, rows: [["Stops", "nothing starts it until a person switches it on"], ["Goes on", "jobs it queued before"], writes(`row ${b.index + 1} of the automations`, action)] }),
  "trigger-name": (b, out, action) => {
    const { before } = entryAt(out, "triggers", b.index);
    return { title: b.name === "" ? "Take an automation's name away" : "Rename an automation", rows: [["Now", automationCalled(before, b.index)], ["Becomes", b.name === "" ? `automation ${b.index + 1}` : clip(b.name)], ["Changes", "its name alone"], writes(`row ${b.index + 1} of the automations`, action)] };
  },
  "trigger-fire": (b, out) => ({ title: `Start ${automationCalled({ name: out?.payload?.plan?.name ?? out?.payload?.plan?.schedulerId }, b.index)} now`, rows: [["Starts", "one paid run, when a slot is free"], ...heldRow(out)] }),
  "starter-apply": (b, _out, action) => ({ title: `Set up ${listed((b.starters ?? []).map((s) => s?.name ?? s))}`, rows: [["Where", listed([b.repo, b.folder])], ...(b.starters ?? []).map(starterRow).filter((row) => row !== null), writes("its automations and skills", action)] }),
  "starter-upgrade": (b, _out, action) => ({ title: `Upgrade ${clip(b.name)}`, rows: [["Replaces", "what is still as it was set up"], ["Keeps", "what you changed"], writes("its automations and skills", action)] }),
  "starter-undo": (b, _out, action) => ({ title: `Undo ${listed(b.names)}`, danger: true, rows: [["Takes away", "what it added and is still as it added it"], ["Cancels", "the tasks in line for its automations"], writes("the automations and skills", action)] }),
  "resident-add": (b, _out, action) => ({ title: "New always-on automation", rows: [["Name", clip(b.name ?? "")], ...(b.purpose ? [["Does", clip(b.purpose)]] : []), ...(b.models?.length ? [["Model", listed(b.models)]] : []), ...(b.dayHoldUsd ? [["Limit", `${usd(b.dayHoldUsd)} a day`]] : []), ...(b.project ? [["Project", clip(b.project)]] : []), writes("the automations", action)] }),
  "resident-edit": (b, _out, action) => ({ title: `Change ${clip(b.name)}`, rows: [...(b.purpose ? [["Does", clip(b.purpose)]] : []), ...(b.models?.length ? [["Model", listed(b.models)]] : []), ...(b.dayHoldUsd ? [["Limit", `${usd(b.dayHoldUsd)} a day`]] : []), writes("its entry", action)] }),
  "resident-delete": (b, _out, action) => ({ title: `Delete ${clip(b.name)}`, danger: true, rows: [["Stops", "now, and its entry goes"], ["Keeps", "its folder, until you delete that"], writes("the automations", action)] }),
  "resident-pause": (b, _out, action) => ({ title: `Pause ${clip(b.name)}`, rows: [["Stops", "it, until a person resumes it"], ["Keeps", "its folder and its page"], writes("its pause", action)] }),
  "resident-resume": (b, _out, action) => ({ title: `Resume ${clip(b.name)}`, rows: [["Starts", "it, on its own machine"], ["Spends", "at most its limit a day"], writes("its pause is cleared", action)] }),
  "resident-restart": (b, _out, action) => ({ title: `Restart ${clip(b.name)}`, rows: [["Stops", "its container, then starts it"], ["Keeps", "its folder and its page"], writes("one restart", action)] }),
  "run-enqueue": (b, out) => ({ title: `Start ${clip(b.flow, 100)} in a folder`, rows: [["Folder", clip(b.folder)], ["Task", clip(b.task)], ...heldRow(out), ["Undo", "none: it edits the folder"]] }),
  rerun: (b, out) => ({ title: `Run ${clip(b.jobId, 100)} again`, rows: [...(out?.payload?.plan?.queue ? [["Queue", clip(out.payload.plan.queue, 100)]] : []), ...heldRow(out), ["Uses", out?.payload?.plan?.kind === "local" ? "its own folder, skill and task" : "its automation as it is now"]] }),
  "retry-failed": (b, out) => ({ title: "Try a failed job again", rows: [["Job", clip(b.jobId)], ...narrowed(b), ...heldRow(out), ["Starts", "when a slot is free, with every check again"]] }),
  "retry-all-failed": (b, out) => ({ title: `Try ${jobsOf(out).length > 0 ? plural(jobsOf(out).length, "failed job") : "the failed jobs"} again`, rows: [jobRow(out, b), ...heldRow(out), ...narrowed(b), ["Leaves out", out?.supersededUnread === true ? "none: whether one ran again since could not be read" : "a job whose work was done since"]] }),
  "remove-failed": (b, _out, action) => ({ title: "Clear a failed job", danger: true, rows: [["Job", clip(b.jobId)], ["Loses", "its copy in the queue, so it cannot be tried again"], ...narrowed(b), ["Keeps", "its run record"], writes("the queue", action)] }),
  "remove-all-failed": (b, out, action) => ({ title: `Clear ${jobsOf(out).length > 0 ? plural(jobsOf(out).length, "failed job") : "the failed jobs"}`, danger: true, rows: [jobRow(out, b), ...narrowed(b), ["Loses", "their copies in the queue, so they cannot be tried again"], ["Keeps", "their run records"], writes("the queue", action)] }),
  "cancel-active": (b, _out, action) => ({ title: "Cancel a job that works", danger: true, rows: [["Job", clip(b.jobId)], ["Stops", "its container, on its machine"], ["Spent", "stays spent"], writes("a cancel", action)] }),
  "cancel-queued": (b, _out, action) => ({ title: "Cancel a job in line", danger: true, rows: [["Job", clip(b.jobId)], ["Stops", "it does not start, nor start again"], writes("the queue", action)] }),
  "cancel-held": (b, _out, action) => ({ title: "Cancel a job that waits", danger: true, rows: [["Job", clip(b.jobId)], ["Stops", "it never starts. It spent nothing while it waited"], writes("the queue", action)] }),
  "cancel-all-held": (b, out, action) => ({ title: `Cancel ${jobsOf(out).length > 0 ? plural(jobsOf(out).length, "job") : "the jobs"} that ${jobsOf(out).length === 1 ? "waits" : "wait"}`, danger: true, rows: [jobRow(out, b), ["Stops", "they never start"], writes("the queue", action)] }),
  "fleet-pause": () => ({ title: "Pause everything", danger: true, rows: [["Stops", "no new run starts, on any machine"], ["Goes on", "the runs that work now"], ["Also stops", "every always-on automation, and the Assistant"], ["Until", "a person resumes it"]] }),
  "queue-pause": (b) => ({ title: `Pause the queue ${clip(b.queue, 100)}`, rows: [["Stops", "no new run of it starts"], ["Goes on", "the runs that work now"], ["Until", "a person resumes it"]] }),
  "fleet-resume": () => ({ title: "Resume everything", rows: [["Starts", "the jobs in line, and every always-on automation"], ["Spends", "each run holds its own limit again"]] }),
  "queue-resume": (b) => ({ title: `Resume the queue ${clip(b.queue, 100)}`, rows: [["Starts", "the jobs in its line"], ["Spends", "each run holds its own limit again"]] }),
  "merge-grant-shadow": (b, out, action) => ({ title: "Put merging back to shadow", rows: [["Automation", automationCalled(null, b.index)], ["For", b.class === undefined ? "every class it merges" : `its ${clip(b.class, 40)} class alone`], ["Then", "pi writes down what it would merge there, and merges none of it"], ["Until", "a person turns merging on again"], writes("the triggers file", action)] }),
  "merge-gate-stop": (_b, _out, action) => ({ title: "Stop all merging", danger: true, rows: [["Stops", "pi merges nothing, on every machine"], ["Keeps", "what is merged, and each automation's permission"], ["Until", "a person resumes it"], writes("the merge stop", action)] }),
  "pause-window-add": (b, _out, action) => ({ title: "New quiet hours", rows: [...setRows(PAUSE_FIELDS, b), ["Drops", "nothing: runs wait and start afterwards"], writes("the quiet hours", action)] }),
  "pause-window-edit": (b, out, action) => {
    const { before, after } = entryAt(out, "windows", b.index);
    return { title: "Change quiet hours", rows: [...(before === null ? setRows(PAUSE_FIELDS, b) : [["For", scopeSaid(after?.scope)], ...changed(PAUSE_FIELDS.slice(1), before, after)]), writes(`row ${b.index + 1} of the quiet hours`, action)] };
  },
  "pause-window-delete": (b, out, action) => ({ title: "Delete quiet hours", danger: true, rows: [...setRows(PAUSE_FIELDS, entryAt(out, "windows", b.index).before ?? {}).filter(([, v]) => v !== "not set"), ["Frees", "the runs that wait for them"], writes(`row ${b.index + 1} of the quiet hours`, action)] }),
  "limit-add": (b, _out, action) => ({ title: `New limit for ${scopeSaid(b.limit?.scope)}`, rows: [...setRows(LIMIT_FIELDS, b.limit), ["When it is reached", "no new run starts there"], writes("the limits", action)] }),
  "limit-edit": (b, out, action) => {
    const { before, after } = entryAt(out, "limits", b.index);
    return { title: `Change the limit of ${scopeSaid(after?.scope ?? b.limit?.scope ?? `row ${b.index + 1}`)}`, rows: [...(before === null ? setRows(LIMIT_FIELDS, b.limit) : changed([["For", (l) => scopeSaid(l.scope)], ...LIMIT_FIELDS], before, after)), writes(`row ${b.index + 1} of the limits`, action)] };
  },
  "limit-delete": (b, out, action) => {
    const { before } = entryAt(out, "limits", b.index);
    return { title: `Delete the limit of ${scopeSaid(before?.scope ?? `row ${b.index + 1}`)}`, danger: true, rows: [...setRows(LIMIT_FIELDS, before), ["Then", "only the wider limits hold there"], writes(`row ${b.index + 1} of the limits`, action)] };
  },
  "setting-set": (b, out, action) => ({ title: "Change a setting", rows: [["Setting", clip(b.key)], ["Value", out ? `${said(out.policyEvidence?.before?.[b.key])} → ${said(out.policyEvidence?.after?.[b.key])}` : said(b.value)], writes("the settings", action)] }),
  "setting-unset": (b, out, action) => ({ title: "Put a setting back", rows: [["Setting", clip(b.key)], ["Value", `${out ? `${said(out.policyEvidence?.before?.[b.key])} → ` : ""}its default`], writes("the settings", action)] }),
  "envelope-set": (b, _out, action) => {
    const e = b.envelope ?? {};
    const money = (o) => listed(Object.entries(isObject(o) ? o : {}).map(([k, v]) => `${k} ${usd(v)}`));
    return { title: "Change what may be spent", rows: [...(e.totalUsd !== undefined ? [["In all", usd(e.totalUsd)]] : []), ...(e.window !== undefined ? [["Counted by", clip(e.window)]] : []), ...(e.floorsUsd !== undefined ? [["At least", money(e.floorsUsd)]] : []), ...(e.defaultWeights !== undefined ? [["Shares", listed(Object.entries(e.defaultWeights).map(([k, v]) => `${k} ${v}`))]] : []), ...(e.enabled !== undefined ? [["Splitting by itself", said(e.enabled)]] : []), ...(e.writers !== undefined ? [["Who may split", listed(e.writers)]] : []), ...(e.maxStepPct !== undefined ? [["Most in one step", `${e.maxStepPct}%`]] : []), ...(e.minIntervalHours !== undefined ? [["Between steps", plural(e.minIntervalHours, "hour")]] : []), ...(e.maxPlanDays !== undefined ? [["A split lasts", `at most ${plural(e.maxPlanDays, "day")}`]] : []), writes("this machine's envelope file", action)] };
  },
  "priorities-set": (b, _out, action) => ({ title: "Split the money between projects", rows: [["Shares", listed((b.projects ?? []).map((p) => `${p?.id} ${p?.weight}`))], ...(b.validDays !== undefined ? [["For", plural(b.validDays, "day")]] : []), ["Stays", "inside what may be spent"], writes("the split", action)] }),
  "allocation-revert": (b, out, action) => ({ title: "Put an earlier split back", rows: [["Row", `${b.index + 1} of the split's history`], ...(isObject(out?.payload?.row?.weights) ? [["Shares", backToNeutral(out.payload.row) ? "each project's own share, as what may be spent says now" : listed(Object.entries(out.payload.row.weights).map(([k, v]) => `${k} ${v}`))]] : []), ["Stays", "inside what may be spent"], writes("the split", action)] }),
  "project-add": (b, _out, action) => ({ title: `New project ${clip(b.name ?? b.id ?? "")}`, rows: [["Holds", listed(b.members)], ["Id", clip(b.id ?? "")], writes("the projects", action)] }),
  "project-edit": (b, out, action) => {
    const find = (side) => (Array.isArray(out?.policyEvidence?.[side]?.projects) ? out.policyEvidence[side].projects.find((p) => p?.id === b.id) ?? null : null);
    const [before, after] = [find("before"), find("after")];
    const fields = [["Name", (p) => p.name], ["Holds", (p) => p.members]];
    return { title: `Change project ${clip(b.id)}`, rows: [...(before === null ? setRows(fields, b) : changed(fields, before, after)), writes("the projects", action)] };
  },
  "project-delete": (b, _out, action) => ({ title: `Delete project ${clip(b.id)}`, danger: true, rows: [["Keeps", "its repositories, tasks and runs"], ["Loses", "its place in the console, and what is set for it"], writes("the projects", action)] }),
  "roadmap-make": (b, _out, action) => ({ title: `New issue for ${clip(b.project ?? "", 80)}`, rows: [["Title", clip(b.title ?? "")], ...(b.body ? [["Says", clip(b.body)]] : []), ...(b.repository ? [["Opens on", clip(b.repository)]] : []), ["Goes to", goes(b)], NOTHING_STARTS, writes("a new issue on the forge, and the roadmap", action)] }),
  "roadmap-add": byRef("Put a task on a roadmap", "project", (b) => [...(b.repository ? [["Repository", clip(b.repository)]] : []), ["Goes to", goes(b)], NOTHING_STARTS]),
  "roadmap-move": byRef("Move on a roadmap", "project", (b) => [["Goes to", goes(b)]]),
  "roadmap-pin": byRef("Pin on a roadmap", "project", () => [["Then", "no update moves it"]]),
  "roadmap-unpin": byRef("Unpin on a roadmap", "project", () => [["Then", "an update may move it again"]]),
  "roadmap-apply": (b, _out, action) => ({ title: "Apply a roadmap request", rows: [["Project", clip(b.project ?? "")], ["Request", said(b.request)], writes("the roadmap", action)] }),
  "roadmap-dismiss": (b, _out, action) => ({ title: "Leave a roadmap as it is", rows: [["Project", clip(b.project ?? "")], ["Request", b.request === undefined ? "all that wait" : said(b.request)], writes("the roadmap", action)] }),
  "roadmap-view": (b, _out, action) => ({ title: "How a roadmap opens", rows: [["Project", clip(b.project ?? "")], ["Opens as", clip(b.view ?? "")], writes("the roadmap's view", action)] }),
  "project-view-propose": (b, _out, action) => ({ title: `Propose a view of ${clip(b.project ?? "", 80)}`, rows: [...viewRows(isObject(b.spec) ? b.spec : {}), ["Then", "it waits on the project's page until a person adopts it"], writes("one proposed view", action)] }),
  "project-view-default": (b, _out, action) => ({ title: `Choose the view ${clip(b.project ?? "", 80)} opens with`, rows: [["Opens with", clip(b.view ?? "work-board")], ["Keeps", "every view"], writes("the project's views", action)] }),
  "roadmap-drive-on": (b, _out, action) => ({ title: `Let ${clip(b.project ?? "", 80)}'s roadmap start work`, rows: [["Starts", "the first task in Now, after each update, when every check holds"], ["Costs", "each start is a paid run"], ["Stops", "when a person says so"], writes("the roadmap", action)] }),
  "roadmap-drive-off": (b, _out, action) => ({ title: `Stop ${clip(b.project ?? "", 80)}'s roadmap starting work`, rows: [["Stops", "a run it queued and that has not started"], writes("the roadmap", action)] }),
  "roadmap-drive-stop": (_b, _out, action) => ({ title: "Stop every roadmap starting work", rows: [["Until", "a person resumes it"], writes("every roadmap", action)] }),
  "list-move": byRef("Move on a list", "list", (b) => [["Goes to", goes(b)]]),
  "list-pin": byRef("Pin on a list", "list", () => [["Then", "no job moves it there"]]),
  "list-unpin": byRef("Unpin on a list", "list", () => [["Then", "a job may move it again"]]),
  "artifact-pin": (b, _out, action) => ({ title: "Pin a page to Home", rows: [["Page", clip(b.name ?? "")], ["From", clip(b.id ?? b.resident ?? "")], ["Seen by", "everyone who signs in"], writes("the pins", action)] }),
  "artifact-unpin": (b, _out, action) => ({ title: "Take a page off Home", rows: [["Page", clip(b.pin ?? "")], ["Keeps", "the page itself"], writes("the pins", action)] }),
};

/** The most rows a page draws of a card (`cardOf`, chat-parts.mjs). */
const ROWS_MAX = 12;

/**
 * Which entry a change is about, as a digest, for the actions that name it by its row number alone: the entry as the file or the history
 * holds it. Null for any other, and where no preview read it. The proposal keeps it, and its preview is refused where that row holds
 * another entry by then, since the card above it names the one it was made for.
 */
export function seenOf(action, body, out) {
  if (!Number.isSafeInteger(body?.index)) return null;
  const list = /^trigger-/.test(action) ? "triggers" : /^limit-/.test(action) ? "limits" : /^pause-window-/.test(action) ? "windows" : null;
  const plan = out?.payload?.plan;
  const entry = action === "allocation-revert" ? out?.payload?.row ?? null : action === "trigger-fire" ? (typeof plan?.schedulerId === "string" ? [plan.schedulerId, plan.name ?? null] : null) : list === null ? null : entryAt(out, list, body.index).before;
  return entry === null ? null : createHash("sha256").update(JSON.stringify([action, entry])).digest("hex").slice(0, 32);
}

/** Every action that has a card here. A council's three are `council-chat.mjs`'s, an answer's and a goal's their own drafts. */
export const CARD_ACTIONS = Object.freeze(Object.keys(CARDS));
export const OWN_CARD_ACTIONS = Object.freeze([...COUNCIL_CHAT_ACTIONS, "parked-answer", "question-answer", "todo-hold", "todo-report", "plan-create", "goals-organise", "trigger-delete"]);

/** The card of one change, or null for an action that has none here: `{ title, rows: [[name, text]], danger? }`, every row one line. */
export function cardFor(action, body, out = null) {
  const make = Object.hasOwn(CARDS, action) ? CARDS[action] : null;
  if (make === null) return null;
  const card = make(isObject(body) ? body : {}, out, action);
  const all = card.rows.map(([k, v]) => [clip(k, 40), clip(v, 600)]).filter(([, v]) => v !== "");
  const rows = all.length > ROWS_MAX ? [...all.slice(0, ROWS_MAX - 1), ["And", `${all.length - ROWS_MAX + 1} lines more, which its preview shows`]] : all;
  return { title: clip(card.title, 200), rows, ...(card.danger === true ? { danger: true } : {}) };
}
