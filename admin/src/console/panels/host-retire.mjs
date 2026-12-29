/**
 * Retire or rename a machine (issue #1361, the WorkHostRetireCalm card since #1715), an operator's page: what is still bound to it with what settles
 * each, the steps of its retirement with their button, its rename, and what became of a machine that went away.
 *
 * WHAT IS BOUND is read three ways and said apart: Valkey and this console's own triggers file (`fleet-changes-read.mjs`), what the
 * machine publishes of itself (its row), and what is in its own files alone, which its worker names in the preview. A part that was not
 * read is never drawn as nothing.
 *
 * THE BUTTONS stand while something is bound, since what this page read is a few seconds old and the machine's worker judges it anew;
 * a line beside them says that the preview is refused until then. They are gone where no preview could end otherwise: on the machine that
 * holds Valkey, while an upgrade of the fleet is open, and while a rename or a retirement runs there.
 */
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { BOUND_WORDS, RETIRE_OFF_WORDS } from "../machine-actions.mjs";
import { listed } from "../../words.mjs";
import { props, wfCard } from "./automation-page.mjs";
import { BEAT_FRESH_MS, beatAgeOf, canAct, clockHtml, plural, rowLastSeen, timeHtml } from "./common.mjs";
import { machineProblems } from "./fleet.mjs";
import { upgradeIsOpen, upgradeOf } from "./fleet-upgrade.mjs";
import { act, acts, list, note, operatorOf, runLink, tableOf } from "./fleet-parts.mjs";
import { RETIRE_STEP_WORDS, ask, blockedNote, machineOf, nameOf, noRow, retiredOf, said, says, settingsHref } from "./machine-parts.mjs";
import { loginsOf, planOf, usedWords } from "./logins.mjs";
import { creditLine, spentText } from "./plan-credit-parts.mjs";
import { residentsOf } from "./residents.mjs";

export const RETIRE_DEADLINE_DEFAULT_MIN = 30;
/** A row without a beat lives this long (`HOST_TTL_MS`), so a machine that comes back does so within it. */
const GONE_MS = 90_000;
/** What this console read of the change itself (`fleet-changes-read.mjs`), or unread. */
const leavingOf = (view) => view.data?.leaving ?? { unread: true };
const valkeyOf = (view) => view.data?.valkeyAt ?? { unread: true };
/** Whether the machine holds the Valkey this console reads, as far as is known here: of the console's own machine alone. */
const holdsValkey = (view) => { const v = valkeyOf(view); return v.unread !== true && v.here === true && v.self === nameOf(view); };
/** Whether the console may do this without the machine: it was read, whole, that nothing of it reports. */
const isGone = (view) => leavingOf(view).live === false && machineOf(view) === null && noRow(view).kind !== "unread";
/** One that went away in the middle of its rename or its retirement, longer than a restart takes: this console may retire it, as any that is gone. */
const stoppedHalfWay = (view) => { const got = leavingOf(view); return isGone(view) && Boolean(got.changing) && got.awayMs >= GONE_MS; };
/** `rename` or `retire` while that goes on there, or null. */
const changingNow = (view) => (stoppedHalfWay(view) ? null : leavingOf(view).changing ?? null);

const JOBS_HREF = Object.freeze({
  running: ["Jobs", () => hrefOf("jobs")], queued: ["Jobs", () => hrefOf("jobs")], pinned: ["Jobs", () => hrefOf("jobs")], retrying: ["Jobs", () => hrefOf("jobs")],
  resident: ["Always on", () => hrefOf("residents")], automation: ["Automations", () => hrefOf("automation")], sandbox: ["Sandboxes", () => hrefOf("sandboxes")],
  approval: ["To do", () => hrefOf("parked")], question: ["To do", () => hrefOf("parked")], "folder-task": ["Tasks", () => hrefOf("tasks")], subscription: ["Subscriptions", () => hrefOf("connections-subscriptions")], "mcp-sign-in": ["MCP servers", () => hrefOf("connections-mcp")],
});

const OWN_FILE = "its own triggers file";
/**
 * What is bound, as far as this page can say: `{ rows: [{ what, count, names }], unknown }`, `unknown` what only the machine itself knows.
 * Null where Valkey was not read.
 */
export function boundOf(view) {
  const got = leavingOf(view);
  if (got.unread === true) return null;
  const h = machineOf(view);
  const rows = [...list(got.bound)];
  const add = (what, names, count = names.length) => { if (count > 0 && !rows.some((r) => r.what === what)) rows.push({ what, count, names }); };
  add("automation", list(got.automations));
  const unknown = [];
  if (got.live === true) {
    // A row as it was last seen names what it held then; what it holds now is not known.
    const old = h !== null && rowLastSeen(view.data?.snapshot, h);
    // Valkey says what runs from its own queue; its row also has the jobs it took from the shared one. A leftover's job has ended.
    const own = rows.findIndex((r) => r.what === "running"), runs = [...new Set([...(own < 0 ? [] : rows[own].names), ...list(h?.jobs).filter((j) => !j.o && j.id !== undefined).map((j) => String(j.id))])];
    if (runs.length > 0) rows.splice(own < 0 ? rows.length : own, own < 0 ? 0 : 1, { what: "running", count: Math.max(runs.length, own < 0 ? 0 : rows[own].count), names: runs });
    if (old || !Array.isArray(h?.jobs) || Number(h.jobsMore ?? 0) !== 0) unknown.push("running jobs");
    const residents = residentsOf(view);
    if (residents === null || residents.unknown || !["read", "none"].includes(residents.state)) unknown.push("always-on automations");
    else add("resident", list(residents.rows).filter((r) => (r.host ?? r.elsewhere?.host) === nameOf(view)).map((r) => r.name));
    if (old || h === null || h.sandboxes === null || h.sandboxes === undefined) unknown.push("kept sandboxes");
    if (h?.sandboxes !== null && h?.sandboxes !== undefined) { const kept = list(h.sandboxes).map((b) => b.id); add("sandbox", kept, kept.length + Number(h.sandboxesMore ?? 0)); }
    const plans = view.data?.snapshot?.subscriptionAuth;
    const told = plans && plans.state !== "unavailable" && (!plans.hosts || (Object.hasOwn(plans.hosts, nameOf(view)) && plans.hosts[nameOf(view)] !== null));
    if (!told) unknown.push("signed-in plans");
    if (plans && plans.state !== "unavailable") add("subscription", list(plans.connections).filter((c) => c.ownerHost === nameOf(view)).map((c) => c.id));
    if (old || h === null || h.mcpSignIns === null || h.mcpSignIns === undefined) unknown.push("MCP sign-ins");
    if (h?.mcpSignIns !== null && h?.mcpSignIns !== undefined) add("mcp-sign-in", list(h.mcpSignIns).map((s) => s.server).filter((n) => typeof n === "string"));
    unknown.push(OWN_FILE);
  }
  const order = Object.keys(BOUND_WORDS);
  return { rows: rows.sort((a, b) => order.indexOf(a.what) - order.indexOf(b.what)), unknown };
}
/**
 * Of what is bound, what holds `op`: a retirement waits for running jobs and moves those in line; of a machine that is gone, its kept
 * checkpoints are given up; and a rename leaves the automations that name the machine to a person.
 */
const holds = (rows, op) => rows.filter(({ what }) => !(op === "rename" ? ["automation"] : op === "gone" ? ["running", "queued", "recovery"] : ["running", "queued"]).includes(what));

/** The logins the machine keeps, or kept as another one's file says: each with the work that uses it and what its credit has left. */
function itsLogins(view) {
  if (!view.data?.snapshot?.subscriptionAuth) return null;
  const m = loginsOf(view), kept = m.logins.filter((l) => l.host === nameOf(view));
  if (kept.length === 0) return null;
  const credit = (l) => (l.creditUnsaid !== null ? "Whether its plan comes with an included credit is not known." : l.credit === null ? null : html`Included credit: ${creditLine(l.credit, view.now)}${l.credit.reserved > 0 ? `, ${spentText(l.credit.reserved)} set aside for runs at work` : null}.`);
  return html`<h3 class="wf-h3">Its logins</h3><ul class="wf-next">${kept.map((l) => said(null, planOf(m, l), [usedWords(m, l), credit(l)].filter(Boolean)))}</ul>${note(`A login, and the count of its credit, stay with the machine that signed in. Where the credit is set up again, it goes on from what was spent.`)}${isGone(view) ? note("Once this machine is retired, a job that needs one of them waits about ten minutes and then ends: give that work another login.") : null}`;
}

export function retireBound(view) {
  const name = nameOf(view);
  const title = "Everything that is bound to it";
  const got = leavingOf(view);
  const bound = boundOf(view);
  if (bound === null) return wfCard({ title, body: html`${says("attention", ui.mark("fix"), html`<b>It was not read.</b> What still belongs to ${name} could not be read, so nothing here says that it is free to go.`)}` });
  if (got.unknown) return wfCard({ title, body: note(`Nothing in Valkey goes by the name ${name}${noRow(view).kind === "renamed" ? " any more" : ""}.`) });
  const cell = (what, names, count) => {
    const shown = names.slice(0, 5);
    const each = ["running", "queued", "pinned", "retrying", "recovery", "sandbox", "approval"].includes(what) ? shown.map((id) => runLink(id)) : shown.map((name) => (/^[a-f0-9]{64}$/.test(name) ? html`<span class="code">${name.slice(0, 12)}</span>` : name));
    return html`${each.map((x, i) => html`${i > 0 ? ", " : null}${x}`)}${count > shown.length ? html`${shown.length > 0 ? " and " : null}${count - shown.length} more` : null}`;
  };
  const settle = (what, one) => {
    const it = one ? "it" : "them";
    if (what === "running") return got.live ? `a retirement waits for ${it}; a rename does not start` : `nothing there can end ${it}, so ${one ? "it is" : "they are"} given up`;
    if (what === "queued") return `a retirement moves ${it}, where you say so`;
    if (what === "recovery" && !got.live) return `${one ? "it" : "they"} cannot recover any more`;
    const to = JOBS_HREF[what];
    if (what === "sandbox") return "each goes at its own time, which stands below";
    const words = what === "automation" ? `${BOUND_WORDS[what][2]}; a rename starts without it` : BOUND_WORDS[what][2];
    if (to === undefined) return words;
    // The place is a link where the words name it, and stands behind them where they do not.
    const link = html`<a class="link" href="${to[1]()}">${to[0]}</a>`;
    return words.endsWith(` ${to[0]}`) ? html`${words.slice(0, -to[0].length)}${link}` : html`${words}. ${link}`;
  };
  const logins = itsLogins(view);
  const rows = bound.rows.map(({ what, count, names }) => [html`<b>${count} ${BOUND_WORDS[what][count === 1 ? 0 : 1]}</b>`, cell(what, names, count), settle(what, count === 1)]);
  return wfCard({
    title, sub: rows.length === 0 ? null : "each keeps it here until it is settled",
    body: html`${rows.length === 0 ? says(null, ui.mark("ready"), html`<b>${logins !== null && isGone(view) ? "Nothing that would hold it back." : "Nothing that this page can see."}</b>`) : tableOf(title, ["What", "Which", "What settles it"], rows)}${Number(got.failed) > 0 ? note(`${plural(got.failed, "failed job")} on its own queue ${got.failed === 1 ? "goes" : "go"} with it when it retires. ${got.failed === 1 ? "Its run record stays" : "Their run records stay"}.`) : null}${logins}${bound.unknown.length > 0 ? note(`Not known here: ${listed(bound.unknown)}. The preview asks its worker, and names what it finds.`) : null}${keptWorkspaces(view)}${acts([html`<a class="btn btn--sm btn--ghost" href="#p-whrc-now">How it is now</a>`])}`,
  });
}

/**
 * When each finished run's workspace goes, and how a person has them go sooner: nothing here ends one. A worker removes those whose time is
 * over at its start, before it takes a job, and in its sweep; the time is worked out over the hours it runs with, so lower hours hold for
 * the ones that are kept already (`sandboxDeadline`). Null where none is listed.
 */
function keptWorkspaces(view) {
  const h = machineOf(view);
  const kept = list(h?.sandboxes);
  if (leavingOf(view).live !== true || kept.length === 0) return null;
  const until = (x) => (Number.isFinite(x.until) ? x.until : null);
  const when = (x) => (until(x) === null ? "its time is not published" : until(x) <= view.now ? html`its time was over ${clockHtml(until(x), view.now)}` : html`${x.pin === true ? "pinned until " : null}${clockHtml(until(x), view.now)}`);
  const whose = (x) => (x.id.startsWith("sha256:") ? "a run whose id is not published" : x.prepared === true ? `${x.id}, prepared by hand` : runLink(x.id));
  const rows = [...kept].sort((a, b) => (until(a) ?? Infinity) - (until(b) ?? Infinity)).map((x) => [whose(x), when(x)]);
  const last = kept.some((x) => until(x) === null) ? null : Math.max(...kept.map(until));
  const more = Number(h.sandboxesMore) || 0;
  const pinned = kept.some((x) => x.pin === true && until(x) > view.now);
  return html`<h3 class="wf-h3">When its workspaces go</h3>${tableOf("When its workspaces go", ["Run", "Kept until"], rows)}${more > 0 ? note(`${plural(more, "older one")} not listed here. On that machine, pi-dispatch sandbox --list shows ${more === 1 ? "it" : "them"}.`) : null}${last !== null && last > view.now ? note(html`The last of ${more > 0 ? "those listed" : "them"}: ${clockHtml(last, view.now)}. Its worker then removes it in its next sweep, once a day as shipped, or when it starts.`) : null}${note(html`Sooner: lower <a class="link" href="${settingsHref(nameOf(view))}#p-whsc-f4">the hours it keeps one</a>, then restart its worker. As it starts it removes all that are past the new hours, with 0 every one.`)}${note(`${pinned ? "The pinned ones stay until their time" : "A pinned one stays until its time"}, and one that is open in a terminal until it is closed. That restart also closes a sandbox that waits for an answer.`)}`;
}

// ---- why no button --------------------------------------------------------------------------------------------------------------

/** Why neither may be asked now, in one sentence with its way out, or null. */
function heldBack(view) {
  const name = nameOf(view);
  const got = leavingOf(view);
  const now = changingNow(view);
  if (holdsValkey(view)) return html`<b>${name} holds the Valkey that every machine reads.</b> It is not renamed or retired from here.`;
  if (now === "rename") return html`<b>${name} is being renamed now.</b> Fleet shows it under its new name once its worker has started again.`;
  if (now === "retire") return html`<b>${name} is leaving the fleet now.</b> It finishes its jobs first. This page says how it ended.`;
  if (got.upgrading || upgradeIsOpen(upgradeOf(view))) return html`<b>An upgrade of the fleet is open,</b> and it counts on every machine it has. <a class="link" href="${hrefOf("upgrade")}">Open the upgrade</a>`;
  if (upgradeOf(view).unread === true) return html`<b>Whether an upgrade of the fleet is open could not be read.</b> Neither starts while one is.`;
  return null;
}
const unnamedOf = (view) => { const h = machineOf(view); return h === null ? null : machineProblems(view, h).find((p) => p.kind === "name") ?? null; };
const refusedWhile = (rows, op) => (rows.length === 0 ? null : note(`The preview is refused until what is bound is settled${op === "rename" ? "" : op === "gone" ? ", but for its jobs in line and its kept checkpoints" : ", but for the jobs that run or stand in line"}.`));

const jobsField = (id) => ui.field({ label: "Its jobs in line", id, hint: "A job that only this machine may run stays, and holds it.", control: ui.select({ id, name: "jobs", value: "none", options: [{ value: "none", label: "refuse while there are any" }, { value: "move", label: "move to machines that can run them" }] }) });

// ---- retire --------------------------------------------------------------------------------------------------------------------

export function retireSteps(view) {
  const name = nameOf(view);
  const title = "Retire it, with its choices";
  const got = leavingOf(view);
  const bound = boundOf(view);
  const r = retiredOf(view);
  if (r !== null && r.done && machineOf(view) === null) return wfCard({ title, body: html`${says(null, ui.mark("ready"), html`<b>It retired ${timeHtml(r.at, view.now)}.</b>`)}${stepList(r)}` });
  const blocked = heldBack(view);
  const gone = isGone(view);
  const running = bound?.rows.find((b) => b.what === "running")?.count ?? 0, more = bound?.unknown.includes("running jobs") === true;
  const steps = gone
    ? html`<ul class="wf-next">${said(null, "Its jobs in line move", ["to machines that can run them, where you say so"])}${said(null, "Its queue and its keys go", ["what else in Valkey carries its name too"])}${said(null, "Its services stay", ["they are on the machine, with its folder and containers"])}</ul>`
    : html`<ul class="wf-next">${said(ui.icon("pause", { size: "sm" }), "It takes no new job", ["its own queue pauses"])}${said(ui.icon("clock", { size: "sm" }), "It finishes the jobs it runs", [got.unread || (more && running === 0) ? "how many run now is not known" : running > 0 ? `${more ? "at least " : ""}${plural(running, "job")} now` : "none runs now", "past your deadline it is called off, and it works on"])}${said(ui.icon("cancel", { size: "sm" }), "Its services stop and go", ["its worker, its network proxy and its metrics timer"])}${said(ui.icon("done", { size: "sm" }), "Its queue and its name go from Valkey", ["its folder, images, logs and run records stay on it"])}</ul>`;
  let form = null;
  if (blocked === null && !got.unread && !got.unknown && canAct(view)) {
    if (gone) form = act(view, "host-retire-gone", "Retire it", [["host", name]], { kind: "danger", fields: jobsField("whr-gone-jobs") });
    else if (unnamedOf(view) === null) form = ask(view, "host-retire", "Retire it", { kind: "danger", fields: html`${jobsField("whr-jobs")}${ui.field({ label: "Wait for its jobs at most, in minutes", id: "whr-deadline", hint: "1 to 240. A job is never ended for it.", control: ui.input({ id: "whr-deadline", name: "deadlineMin", value: String(RETIRE_DEADLINE_DEFAULT_MIN), maxlength: 3, needed: true, autocomplete: "off", spellcheck: false }) })}` });
  }
  const off = r !== null && r.off !== undefined && changingNow(view) !== "retire" ? says("attention", ui.mark("fix"), html`<b>The last one ended ${timeHtml(r.at, view.now)}.</b> ${RETIRE_OFF_WORDS[r.off]}`) : null;
  return wfCard({
    title, body: html`${off}${blocked === null ? null : says("attention", ui.mark("fix"), blocked)}${steps}${form}${form === null ? why(view, gone) : refusedWhile(holds(bound?.rows ?? [], gone ? "gone" : "retire"), gone ? "gone" : "retire")}${note("It cannot be taken back. Its run records keep its name.")}`,
  });
}
/** Why there is no button where nothing holds the machine back: no request can be sent, it has no name, or nothing goes by it. */
function why(view, gone) {
  if (!canAct(view)) return gone ? note("This console is read-only, so it changes nothing here.") : blockedNote(view);
  if (heldBack(view) !== null) return null;
  const unnamed = unnamedOf(view);
  if (unnamed !== null) return html`${note("It has no name of its own yet, so other machines cannot tell it apart. Give it one first.")}${acts([unnamed.act()])}`;
  if (machineOf(view)?.hostRequests === null) return html`${blockedNote(view)}${note("Upgrade its worker there first, then come back.")}`;
  if (leavingOf(view).unread) return note("Nothing is offered until it can be read. This page looks again by itself.");
  return blockedNote(view);
}
const STEP_STATES = Object.freeze({ done: "done", nothing: "nothing to do", failed: "not done" });
const stepList = (r) => (r.steps.length === 0 ? null : html`<ul class="wf-next">${r.steps.map((s) => said(s.state === "failed" ? ui.mark("fix") : s.state === "done" ? ui.mark("ready") : null, sentence(RETIRE_STEP_WORDS[s.step] ?? s.step), [STEP_STATES[s.state]]))}</ul>`);
const sentence = (words) => `${words[0].toUpperCase()}${words.slice(1)}`;

// ---- rename --------------------------------------------------------------------------------------------------------------------

export function retireRename(view) {
  const name = nameOf(view);
  const got = leavingOf(view);
  if (machineOf(view) === null) return html``;
  const bound = boundOf(view);
  const free = heldBack(view) === null && got.unread !== true && unnamedOf(view) === null;
  const form = free ? ask(view, "host-rename", "Preview the rename", { icon: "edit", fields: ui.field({ label: "New name", id: "whr-name", hint: "Letters, digits, dots, dashes and underscores.", control: ui.input({ id: "whr-name", name: "to", value: "", maxlength: 64, needed: true, autocomplete: "off", spellcheck: false }) }) }) : null;
  return wfCard({
    title: "Rename it",
    body: html`${props([["Moves", "its own queue, and whether that is paused"], ["Keeps the old name", "run records from before, and an automation that names it until you change it"]])}${form}${form === null ? null : refusedWhile(holds(bound?.rows ?? [], "rename"), "rename")}${form === null ? note("Not offered now, for the reason that stands on top of this page.") : note("Its worker starts again for it.")}`,
  });
}

// ---- a machine that went away -------------------------------------------------------------------------------------------------

export function retireGone(view) {
  const s = view.data?.snapshot;
  const name = nameOf(view);
  const h = machineOf(view);
  const title = "How it is now";
  const jobs = html`<a class="link" href="${hrefOf("jobs")}">Its jobs in line</a>`;
  const now = changingNow(view);
  const byHand = operatorOf(view) ? ui.cmd(["npx", "pi-dispatch", "machine", "finish"]) : null;
  const going = now === null ? "" : now === "rename" ? " It is being renamed now." : " It is leaving the fleet now.";
  if (h !== null) {
    if (rowLastSeen(s, h)) return wfCard({ title, body: says("attention", ui.mark("fix"), html`<b>Its row was not read.</b> It is drawn as it was last seen, so whether it still beats is not known.${going}`) });
    const beat = beatAgeOf(h);
    if (beat !== null && beat > BEAT_FRESH_MS) return wfCard({ title, body: html`${says("attention", ui.mark("fix"), html`<b>Its beat is late.</b> The last one came ${timeHtml(view.now - beat, view.now)}. After 90 seconds without one it counts as gone, and can be retired without it.${going}`)}${acts([jobs])}` });
    if (now !== null) return wfCard({ title, body: says(null, ui.icon("clock", { size: "sm" }), html`<b>It is live, and ${now === "rename" ? "is being renamed" : "is leaving the fleet"}.</b> ${now === "rename" ? "Its worker starts again for it." : "Its worker finishes its jobs, and then stops."}`) });
    return wfCard({ title, body: says(null, ui.mark("ready"), html`<b>It is live.</b> Its own worker carries out what you ask on this page.`) });
  }
  const no = noRow(view);
  const got = leavingOf(view);
  if (no.kind === "unread") return wfCard({ title, body: says("attention", ui.mark("fix"), html`<b>${no.title}.</b> ${no.body}`) });
  // A retirement that ended says so first, whatever its mark still says.
  if (now !== null && got.live === false && !["retired", "renamed"].includes(no.kind)) return wfCard({ title, body: html`${says(null, ui.icon("clock", { size: "sm" }), html`<b>${now === "rename" ? "Its worker starts again under its new name." : "Its worker has stopped, and what is left of it is taken down."}</b> Nothing reports as ${name} meanwhile.`)}${note("If this is not done within 90 seconds, this page says what to do.")}` });
  if (no.kind !== "gone" && !stoppedHalfWay(view)) return wfCard({ title, body: says(null, ui.mark(["retired", "renamed"].includes(no.kind) ? "ready" : undefined), html`<b>${no.title}.</b> ${no.body}`) });
  const left = list(got.bound).map(({ what, count }) => `${count} ${BOUND_WORDS[what][count === 1 ? 0 : 1]}`);
  return wfCard({
    title,
    body: html`${says("attention", ui.mark("fix"), html`<b>${stoppedHalfWay(view) ? (got.changing === "rename" ? "It was being renamed and did not come back" : "It was leaving the fleet and did not finish") : no.title}.</b> ${stoppedHalfWay(view) ? "Nothing reports under this name any more." : no.body}${left.length > 0 ? ` What is left: ${listed(left)}.` : null}`)}${stoppedHalfWay(view) ? note("If you can reach that machine, start its worker: it goes on where it was. If that does not help, run this in its deployment folder.") : html`${note(`If ${name} is only switched off, leave it: it comes back under its own name.`)}${note("If it was leaving the fleet and stopped half way, run this in its deployment folder instead.")}`}${byHand}${list(got.cut).length > 0 ? note(html`Begun there and never ended: ${list(got.cut).slice(0, 5).map((id, i) => html`${i > 0 ? ", " : null}${runLink(id)}`)}. Look at what they did before you start them again.`) : null}${acts([jobs])}`,
  });
}

// ---- the page's own panels (issue #1715, the WorkHostRetireCalm card) ------------------------------------------------------------

const opens = (id, label, kind = "btn btn--sm btn--ghost") => html`<a class="${kind}" href="#${id}">${label}</a>`;
/** Whether its worker is there, beats and is at nothing else: what the page needs no words for. */
function plainlyLive(view) {
  const h = machineOf(view);
  if (h === null || rowLastSeen(view.data?.snapshot, h) || changingNow(view) !== null) return false;
  const beat = beatAgeOf(h);
  return beat === null || beat <= BEAT_FRESH_MS;
}
/** `p-whrc-state`: what keeps both from starting, or that the machine is not simply there. Nothing where neither holds. */
export function retireState(view) {
  const how = plainlyLive(view) ? null : retireGone(view);
  // What it is may be no reason by itself (a late beat), or not the only one: the cards below offer nothing "for the reason that stands on top".
  const settled = how !== null && (changingNow(view) !== null || machineOf(view) === null && ["retired", "renamed", "unread"].includes(noRow(view).kind));
  const blocked = settled ? null : heldBack(view);
  // A machine that is gone is asked nothing: this console retires it, where it may and has read what is left.
  const goneStops = () => (canAct(view) ? (leavingOf(view).unread ? note("Nothing is offered until it can be read. This page looks again by itself.") : null) : why(view, true));
  const stops = settled || blocked !== null ? null : isGone(view) ? goneStops() : why(view, false);
  const reason = blocked !== null ? wfCard({ title: "Not now", body: says("attention", ui.mark("fix"), blocked) }) : stops === null ? null : wfCard({ title: "Not from here", body: stops });
  return how === null ? reason ?? html`` : reason === null ? how : html`<div class="wf-stack">${how}${reason}</div>`;
}

/** One line for each kind that is bound: `[icon, its title, its words, the button's label and address]`. */
const NAMED = (names, count, one, many) => (count === 1 && names.length === 1 && !/^[a-f0-9]{64}$/.test(names[0]) ? `${names[0]} ${one}` : many(count));
const several = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const LINES = Object.freeze({
  running: ({ names, count }, view) => ["play", `${several(count, "job runs", "jobs run")} on it`, leavingOf(view).live === true ? `a retirement waits for ${count === 1 ? "it" : "them"}` : "nothing there can end it any more", count === 1 && names.length === 1 ? ["Open it", hrefOf("run", { id: names[0] })] : ["Open Jobs", hrefOf("jobs")]],
  queued: ({ count }) => ["queue", `${several(count, "job waits", "jobs wait")} for it`, `${count === 1 ? "it" : "they"} can move to another machine`, null],
  pinned: ({ count }) => ["queue", `${several(count, "job", "jobs")} may run on it alone`, `cancel ${count === 1 ? "it, or let it" : "them, or let them"} run there first`, ["Open Jobs", hrefOf("jobs")]],
  resident: ({ names, count }) => ["bolt", NAMED(names, count, "runs there, always on", (n) => `${n} automations run there, always on`), `give ${count === 1 ? "it" : "each"} another machine, or stop it`, ["Give it another", hrefOf("residents")]],
  automation: ({ names, count }) => ["bolt", NAMED(names, count, "names it", (n) => `${several(n, "automation names", "automations name")} it`), "it would start nothing any more", ["Change it", hrefOf("automation")]],
  sandbox: ({ count }, view) => {
    const until = list(machineOf(view)?.sandboxes).map((x) => x.until).filter(Number.isFinite);
    return ["box", `${several(count, "sandbox is", "sandboxes are")} kept there`, until.length === 0 || until.length < count ? "each goes at its own time" : Math.max(...until) <= view.now ? `its worker takes ${count === 1 ? "it" : "them"} away in its next sweep` : html`the last until ${clockHtml(Math.max(...until), view.now)}`, ["Let them go sooner", `${settingsHref(nameOf(view))}#p-whsc-f4`]];
  },
  recovery: ({ count }, view) => ["rerun", `${several(count, "run has", "runs have")} a checkpoint on it`, leavingOf(view).live === true ? `let ${count === 1 ? "it" : "each"} recover, or cancel it` : "it cannot recover any more", null],
  subscription: ({ names, count }) => ["key", NAMED(names, count, "is signed in there", (n) => `${n} plans are signed in there`), "sign in where its work goes on first", ["Open Subscriptions", hrefOf("connections-subscriptions")]],
  "mcp-sign-in": ({ names, count }) => ["key", NAMED(names, count, "is signed in from there", (n) => `${n} MCP servers are signed in from there`), "sign in from another machine first", ["Open MCP servers", hrefOf("connections-mcp")]],
});
const OTHER_ICONS = Object.freeze({ retrying: "rerun", preparing: "box", recovery: "rerun", approval: "parked", question: "comment", "folder-task": "folder" });
const lineOf = (row, view) => {
  const own = LINES[row.what];
  if (own) return own(row, view);
  const [one, many, then] = BOUND_WORDS[row.what], to = JOBS_HREF[row.what];
  return [OTHER_ICONS[row.what], `${row.count} ${row.count === 1 ? one : many}`, then, to === undefined ? null : [`Open ${to[0]}`, to[1]()]];
};
const FIRST = 6;
/** `p-whrc-bound`: what has to be settled before it can go, a line each with its one way. */
export function retireSettle(view) {
  const name = nameOf(view), got = leavingOf(view), bound = boundOf(view);
  const title = "Settle this first";
  if (bound === null) return wfCard({ title, body: says("attention", ui.mark("fix"), html`<b>It was not read.</b> What still belongs to ${name} could not be read, so nothing here says that it is free to go.`) });
  const all = opens("p-whrc-all", "All of it", "link");
  if (got.unknown) return html``;
  // What this page did not read, beside what only the machine's own files say.
  const missed = bound.unknown.filter((what) => what !== OWN_FILE), gone = got.live === false;
  const left = missed.length > 0 ? `Not known: ${missed.join(", ")}.` : got.live !== true && !gone ? "Whether it still runs is not known, and so is what it holds." : null;
  if (bound.rows.length === 0) return wfCard({ title: left === null ? "Nothing to settle" : `What holds ${name} is not all known`, end: all, body: says(null, ui.mark(left === null ? "ready" : undefined), html`<b>Nothing that this page can see.</b>${left === null ? null : ` ${left}`}${got.live === true ? " What only its own files hold is asked in the preview." : null}`) });
  const rows = bound.rows.map((row) => {
    const [icon, words, small, to] = lineOf(row, view);
    const move = row.what === "queued" ? act(view, "host-jobs-move", "Move them".replace("them", row.count === 1 ? "it" : "them"), [["host", name]]) : null;
    return { mark: icon, title: words, small, href: "#p-whrc-all", button: move ?? (to === null ? null : html`<a class="btn btn--sm${["running", "sandbox"].includes(row.what) ? " btn--ghost" : ""}" href="${to[1]}">${to[0]}</a>`) };
  });
  return wfCard({ title, sub: `${left === null ? "" : "at least "}${plural(rows.length, "thing")} ${rows.length === 1 ? "holds" : "hold"} ${name}`, end: all, body: html`${ui.lineList(rows.slice(0, FIRST), { say: true })}${rows.length > FIRST ? note(html`<a class="link" href="#p-whrc-all">${rows.length - FIRST} more</a>`) : null}${left === null ? null : note(left)}` });
}

/** Steps one after the other, each with its number, as the card draws what happens (issue #1715). */
const stepsOf = (rows) => html`<ol class="fl">${rows.map(({ title, body = null }, i) => html`<li><i aria-hidden="true">${i + 1}</i><div><h3>${title}</h3>${body}</div></li>`)}</ol>`;
/** `p-whrc-retire`: what a retirement does, and its button with what pi-dispatch would choose; the choices are behind it. */
export function retireIt(view) {
  const name = nameOf(view), r = retiredOf(view), gone = isGone(view);
  if (r !== null && r.done && machineOf(view) === null) return wfCard({ title: "It retired", sub: timeHtml(r.at, view.now), body: stepList(r) ?? note("Every step was done.") });
  const p = (words) => html`<p>${words}</p>`;
  const steps = gone
    ? stepsOf([{ title: "Its jobs in line move", body: p("Where you say so, to machines that can run them.") }, { title: "Its queue and its name go" }, { title: "Its services stay", body: p("They are on the machine, with its folder and containers.") }])
    : stepsOf([{ title: "It takes no new job" }, { title: "It finishes what runs", body: p(`It waits ${RETIRE_DEADLINE_DEFAULT_MIN} minutes at most, and ends nothing.`) }, { title: "Its worker stops and goes" }, { title: "Its name goes from the fleet", body: p("Its folder, images and records stay on it.") }]);
  const free = heldBack(view) === null && leavingOf(view).unread !== true && !leavingOf(view).unknown && canAct(view);
  const label = name.length > 24 ? "Retire it" : `Retire ${name}`;
  const button = !free ? null : gone ? act(view, "host-retire-gone", label, [["host", name], ["jobs", "none"]], { kind: "danger" })
    : unnamedOf(view) === null ? ask(view, "host-retire", label, { kind: "danger", hidden: [["jobs", "none"], ["deadlineMin", String(RETIRE_DEADLINE_DEFAULT_MIN)]] }) : null;
  const off = r !== null && r.off !== undefined && changingNow(view) !== "retire" ? says("attention", ui.mark("fix"), html`<b>The last one ended ${timeHtml(r.at, view.now)}.</b> ${RETIRE_OFF_WORDS[r.off]}`) : null;
  return wfCard({ title: "Retire it", body: html`${off}${steps}${button === null ? note("Not offered now, for the reason that stands on top of this page.") : acts([button, opens("p-whrc-steps", "With other choices")])}` });
}

/** `p-whrc-rename`: the new name and its preview; what it moves is behind it. */
export function retireRenameIt(view) {
  if (machineOf(view) === null) return html``;
  const free = heldBack(view) === null && leavingOf(view).unread !== true && unnamedOf(view) === null;
  const form = free ? ask(view, "host-rename", "Preview the rename", { fields: html`${ui.field({ label: "New name", id: "whrc-name", control: ui.input({ id: "whrc-name", name: "to", value: "", maxlength: 64, needed: true, autocomplete: "off", spellcheck: false }) })}<p class="kn-w">Its queue moves along. Records from before keep the old name.</p>` }) : null;
  return wfCard({ title: "Or give it another name", body: html`${form ?? note("Not offered now, for the reason that stands on top of this page.")}${acts([opens("p-whrc-renamef", "What it moves")])}` });
}
