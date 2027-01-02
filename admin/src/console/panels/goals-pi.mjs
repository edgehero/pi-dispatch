/**
 * What pi says of the goals, on Goals (issue #1674, the WorkGoals card, `REQ-GOALS`, `INT-GOALS-DRAFTS`): what it suggests and what it did alone (`p-wgl-tips`), the proposal whole, each change to keep or to leave
 * out (`p-wgl-proposal`, at `form=proposed`), and the press that asks it with what it may do without asking (`p-wgl-may`, at `form=pi`).
 *
 * PURE, over `data.goalsPi` (goals-draft-view.mjs' `page`, with the terms a look is made with here). For an operator on a console that takes changes: every line here holds a goal's name or a task's title.
 */
import { GOALS_DID_MS, GOALS_DRAFT_RUN_MS, GOALS_DRAFT_WAIT_MS, GOALS_LIMITS, GOALS_LOOKS_DAY, GOAL_SWITCHES, goalsDraftJobId } from "@edgehero/pi-dispatch/goals-draft";
import { proposalRows } from "../../goals-draft-view.mjs";
import { draftStopSaid } from "../../task-draft-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { effectsHtml, moveEffects } from "../goal-moves.mjs";
import { changeWords, quoted, quotedChanges } from "../goals-pi-words.mjs";
import { shortOf } from "../goals-draw.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { changesOffered, count, moneyHtml, plural, timeHtml } from "./common.mjs";
import { card, line, projectTag } from "./project-list-parts.mjs";

export const GOALS_PI_WORDS = Object.freeze({
  tips: "pi suggests", proposal: "What pi proposes", may: "What pi may do", organise: "Organise with pi", ask: "Ask pi", words: "In words", wordsHint: "Leave it empty for a look at all of it.",
  look: "Look at it", leave: "Not now", again: "Make it again", stop: "Stop it", undo: "Undo", inWords: "Change it in words", close: "Close",
  foot: "Nothing changes before you confirm, and one Undo takes all of it back.",
  old: "The proposal is out of date", oldSay: "The goals changed in the meantime. pi makes it again, and nothing of the old one is saved.",
  gone: "There is no proposal here any more. What you kept of it is on the goals.",
  waiting: "pi looks at the goals", refresh: "This page looks again by itself.",
  nothing: "Nothing to organise", unread: "What pi proposes could not be read. Load the page again.",
  off: "pi does nothing by itself. Organise with pi still works, and it asks you for everything.", offShort: "pi does nothing by itself.",
  short: "pi can not look with this model",
  asked: "Proposed by a session", askedUnread: "What a session proposed could not be read. Load the page again.", askedOld: "This proposal is out of date", askedFoot: "Nothing is made before you confirm, and one Undo takes all of it out.",
});
const W = GOALS_PI_WORDS;
const PROPOSAL = "p-wgl-proposal";
const MAY = "p-wgl-may";
/** What the pages of Goals ask of a form at `form=`. */
export const GOALS_PI_FORMS = Object.freeze(["pi", "proposed"]);

const factsOf = (view) => (changesOffered(view) && Array.isArray(view.data?.goals?.goals) ? view.data?.goalsPi ?? null : null);
const at = (view, form = null) => {
  const { view: map, project } = view.query ?? {};
  return `${hrefOf("goals", { ...(map === undefined ? {} : { view: map }), ...(project === undefined ? {} : { project }), ...(form === null ? {} : { form }) })}${form === null ? "" : `#${form === "pi" ? MAY : PROPOSAL}`}`;
};
const act = (action, label, { hidden = [], kind = ["sm"], icon = null, atOnce = false, slotTo = null } = {}) => ui.actForm({ action, hidden, label, kind, icon, atOnce, slotTo });
const runLink = (d) => html`<a class="link" href="${hrefOf("run", { id: goalsDraftJobId(d.id) })}">${goalsDraftJobId(d.id)}</a>`;

/** A change in the page's words, over what the page read. */
function wordsFor(view, open = null) {
  const { goals, free, today } = view.data.goals;
  const by = new Map(goals.map((g) => [g.id, g]));
  const made = new Map((open?.changes ?? []).filter((c) => c.k === "new" || c.k === "name").map((c) => [c.goal, c.name]));
  const was = (id) => by.get(id)?.name ?? "a goal that is gone";
  const [short, titles] = [shortOf(view.data.snapshot), view.data.goalTitles ?? {}];
  const forNow = new Map([...goals.flatMap((g) => g.tasks.map((t) => [t.ref.toLowerCase(), g.id])), ...free.map((t) => [t.ref.toLowerCase(), null])]);
  const said = { name: (id) => made.get(id) ?? was(id), was, goal: (id) => { const g = by.get(id); return g === undefined ? undefined : { day: g.own }; }, task: (ref) => titles[ref] ?? short(ref), at: (ref) => forNow.get(ref.toLowerCase()), today };
  return (change, helps = []) => changeWords(change, said, helps);
}
/** The tasks a page of proposals names, for their titles. */
export const goalsPiRefs = (pi) => [...(pi?.open?.changes ?? []), ...(pi?.did ?? []).flatMap((d) => d.changes)].filter((c) => c.k === "task").map((c) => c.ref);

const could = (facts) => Number.isSafeInteger(facts.terms?.capMicros) && facts.terms.capMicros > 0;
/** Why the deployment's model can not look, by its login or inside the cap, and what to do about it, or null. */
const shortWords = (view, terms) => draftStopSaid(terms, terms.needsMicros, view);
const costSaid = (d) => (d.costMicros === 0 ? "Nothing was spent." : d.costMicros === null ? html`Its whole cap, ${moneyHtml(d.capMicros)}, counts as spent.` : html`It cost ${moneyHtml(d.costMicros)}.`);
const failedSaid = (d) => ({
  cap: ["Not enough for this model", `A look with ${d.provider}/${d.model} can cost more than this one could spend.`], bound: ["Not enough for this model", `A look with ${d.provider}/${d.model} can cost more than this one could spend.`],
  budget: ["No room for a look now", "A limit of the deployment is reached."],
  model: ["pi could not use the model", `${d.provider}/${d.model} may not be used on ${d.host ?? "its machine"}, or did not let it in. Look at Connections.`],
  image: ["That machine's job image is too old", `The image on ${d.host ?? "the machine that took it"} is from before looks at the goals. Rebuild it.`],
  changed: ["pi did not look", "Looks were turned off after it was asked for."], nothing: ["pi did not look", "There was no goal and no open task to look at."],
  "no-draft": ["pi came back without an answer", "What it handed in does not read."],
  stopped: [d.reason === "operator-cancel" ? "It was stopped" : "The look did not finish", d.costMicros === 0 ? "It never started." : "It ended before it was done."],
}[d.why] ?? ["The look did not finish", "It ended before it was done."]);

const tile = (title, text, { mark, acts = null, waits = false } = {}) => html`<article class="${mark === "fix" ? "stt stt--fix" : "stt"}"${waits ? html` data-goals-draft-pending` : null}>${ui.mark(mark)}<div><b>${title}</b><p>${text}</p>${acts === null ? null : html`<div class="tk__acts">${acts}</div>`}</div></article>`;

/** Where the newest look stands, as a tile, or null where there is nothing to say of it: one that ended well says it by what it did and proposed. */
function lookTile(view, facts) {
  const d = facts.draft;
  if (d === null) return null;
  const again = act("goals-organise", "Ask again");
  const stop = act("goals-organise-stop", W.stop, { hidden: [["draft", d.id]], kind: ["sm", "ghost"] });
  if (d.state === "pending") return tile(W.waiting, `It waits for a machine, which takes it within ${GOALS_DRAFT_WAIT_MS / 60_000} minutes, or nothing is spent. ${W.refresh}`, { acts: stop, waits: true });
  if (d.state === "running") return tile(W.waiting, html`Run ${runLink(d)}, up to ${moneyHtml(d.capMicros)}. It takes about a minute, and ${GOALS_DRAFT_RUN_MS / 60_000} at most. ${W.refresh}`, { acts: stop, waits: true });
  if (view.now - d.at > GOALS_DID_MS) return null;
  if (d.cut === true) return tile("The look did not finish", html`It ended while it was saving, and nothing of that is in the goals. ${costSaid(d)} Run ${runLink(d)}.`, { mark: "fix", acts: again });
  if (d.state === "drafted") return d.proposed + d.did === 0 && !d.auto ? tile(W.nothing, html`pi looked and would change nothing. Run ${runLink(d)}. ${costSaid(d)}`) : null;
  if (d.state === "stopped") return tile("It was stopped", "It had not begun, so nothing was spent.", { acts: again });
  if (d.state === "expired") return tile("No machine took it", "Nothing was spent. Look at Fleet, then ask again.", { mark: "fix", acts: again });
  if (d.state === "lost") return tile("Not known how it ended", html`${d.host ?? "Its machine"} took it and said nothing more. Its whole cap, ${moneyHtml(d.capMicros)}, counts as spent, and nothing asks again by itself.`, { mark: "fix", acts: again });
  const [title, text] = failedSaid(d);
  return tile(title, html`${text} ${costSaid(d)} Run ${runLink(d)}.`, { mark: "fix", acts: again });
}

/** What pi did alone or a person kept, a day long: what it was, and its one Undo. */
function didLines(view, facts, words) {
  return facts.did.map((d) => {
    const n = d.changes.length;
    const tasks = d.changes.every((c) => c.k === "task" && c.goal !== null);
    const title = d.of === "kept" ? `${plural(n, "change")} of pi's proposal ${n === 1 ? "was" : "were"} kept` : tasks ? `pi gave ${plural(n, "task")} a goal` : `pi changed ${plural(n, "thing")} alone`;
    return html`<article class="stt">${ui.icon("done", { size: "sm" })}<div><b>${title}</b><details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${n === 1 ? "What it was" : "What they were"}</b><span>${timeHtml(d.at, view.now)}</span></summary><div class="wf-fold__b"><ul class="gpp">${d.changes.map((c) => html`<li><span><b>${words(c).head}</b>${typeof c.why === "string" ? html`<small>${c.why}</small>` : null}</span></li>`)}</ul></div></details><div class="tk__acts">${act("goals-undo", W.undo, { hidden: [["draft", d.id], ["of", d.of]], kind: ["sm", "ghost"] })}</div></div></article>`;
  });
}

const ROW_MARK = Object.freeze({ new: "flag", help: "flows", join: "layers", name: "edit", day: "clock", task: "tag" });
/** The first thing to look at of a proposal, and the others as lines: the tasks without a goal are one of them. */
function suggestions(view, open, words) {
  const { free } = view.data.goals;
  const tasks = open.changes.filter((c) => c.k === "task" && c.goal !== null);
  const project = new Map(free.map((t) => [t.ref.toLowerCase(), t.project]));
  const homes = [...tasks.reduce((all, c) => { const id = project.get(c.ref.toLowerCase()); return id === undefined ? all : all.set(id, (all.get(id) ?? 0) + 1); }, new Map())];
  const known = tasks.length > 0 && homes.reduce((n, [, m]) => n + m, 0) === tasks.length;
  const rows = proposalRows(open.changes).filter(({ change }) => change.k !== "task" || change.goal === null).map(({ change, helps }) => ({ mark: ROW_MARK[change.k], head: words(change, helps).head }));
  const first = tasks.length === 0 ? [] : [{ mark: "tag", head: `Give ${plural(tasks.length, "task")}${known ? " without a goal" : ""} a place`, tags: known ? homes : [] }];
  return [...first, ...rows];
}

/** `p-wgl-tips`: how the look stands, what pi did, and what it suggests. Nothing where there is none of it. */
export function goalsPiTips(view) {
  const facts = factsOf(view);
  if (facts === null) return null;
  if (facts.unreadable) return card({ title: W.tips, body: line(W.unread) });
  const { open } = facts;
  const words = wordsFor(view, open);
  const parts = [lookTile(view, facts)];
  const inHand = facts.draft !== null && ["pending", "running"].includes(facts.draft.state);
  // The proposal itself stands on the page once it is open, and says what is said of it here.
  if (view.query?.form === "proposed") { /* nothing twice */ } else if (open !== null && open.fits) {
    const [head, ...more] = suggestions(view, open, words);
    parts.push(html`<div class="ask1"><p class="ask1__s">${head.head}</p>${(head.tags ?? []).length === 0 ? null : html`<p class="ask1__w">${head.tags.map(([id, n]) => html`${projectTag(id, view.data.snapshot)} ${count(n)} `)}</p>`}<div class="tk__acts">${ui.btn({ href: at(view, "proposed"), kind: ["sm"], label: W.look })}${act("goals-leave", W.leave, { hidden: [["draft", open.id]], kind: ["sm", "ghost"], atOnce: true })}</div></div>`);
    if (more.length > 0) parts.push(html`${ui.lineList(more.slice(0, 3).map((row) => ({ mark: row.mark, title: row.head, href: at(view, "proposed") })))}${more.length > 3 ? html`<a class="cl-more" href="${at(view, "proposed")}">${count(more.length - 3)} more</a>` : null}`);
  } else if (open !== null && !inHand) parts.push(tile(W.old, W.oldSay, { acts: act("goals-organise", W.again) }));
  parts.push(...didLines(view, facts, words));
  const shown = parts.filter((p) => p !== null);
  return shown.length === 0 ? null : card({ title: W.tips, body: html`${shown}` });
}

/** `p-wgl-proposal`: every change with a box, its reason, and what all of them do to the goals. */
export function goalsPiProposal(view) {
  if (view.query?.form !== "proposed") return null;
  const facts = factsOf(view);
  if (facts === null) return null;
  const end = html`<a class="link" href="${at(view)}">${W.close}</a>`;
  if (facts.unreadable) return card({ title: W.proposal, end, body: line(W.unread) });
  const { open } = facts;
  if (open === null) return card({ title: W.proposal, end, body: line(W.gone) });
  if (!open.fits) return card({ title: W.proposal, end, body: tile(W.old, W.oldSay, { acts: act("goals-organise", W.again) }) });
  const words = wordsFor(view, open);
  const rows = proposalRows(open.changes);
  const refs = open.changes.filter((c) => c.k === "task").map((c) => c.ref);
  const effects = moveEffects(open.got, { refs, operator: true, short: shortOf(view.data.snapshot) });
  const list = rows.map(({ ns, change, helps }) => {
    const { head, note } = words(change, helps);
    const id = `gpp-${ns[0]}`;
    return html`<li><input class="bx" type="checkbox" id="${id}" name="keep" value="${String(ns[0])}" data-in-list="keep" checked><label for="${id}"><b>${head}</b>${note === null && change.why === null ? null : html`<small>${[note, change.why].filter((w) => typeof w === "string" && w !== "").join(" ")}</small>`}</label></li>`;
  });
  const asked = open.words === null ? null : line(html`You asked: ${open.words}`);
  return card({ title: W.proposal, sub: `${plural(rows.length, "change")}, each to keep or leave out`, end, body: html`${asked}<form class="act" data-action="goals-keep" data-lands="${at(view)}" autocomplete="off">${ui.hiddenFields([["draft", open.id]])}<ul class="gpp">${list}</ul>${effects.length === 0 ? line("No goal gets more or less slack from it.") : html`<p class="field__l">What all of it does</p>${effectsHtml(effects)}`}<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm", "primary"], icon: "eye", label: "Preview" })}${ui.btn({ href: at(view, "pi"), kind: ["sm"], icon: "comment", label: W.inWords })}</div></form>${act("goals-leave", W.leave, { hidden: [["draft", open.id]], kind: ["sm", "ghost"], atOnce: true })}${line(W.foot)}` });
}

const askedOf = (view) => (changesOffered(view) && Array.isArray(view.data?.goals?.goals) ? view.data?.goalsAsked ?? null : null);
/** How many goals a session's list of changes makes. */
const madeIn = (changes) => changes.filter((c) => c.k === "new").length;
/** The most open proposals drawn whole: each session has one at most. */
const ASKED_SHOWN = 4;
/**
 * `p-wgl-asked` (issue #1912): the new goals a person's session proposed, each to make or leave out, on whose word it says it is, and the Undo of what was made. Nothing where there is none.
 *
 * What it says was said is the session's claim, so it is drawn as one: nobody here can tell whether the person said it.
 */
export function goalsAskedFor(view) {
  const facts = askedOf(view);
  if (facts === null) return null;
  if (facts.unreadable) return card({ title: W.asked, body: line(W.askedUnread) });
  const { open, did } = facts;
  if (open.length + did.length === 0) return null;
  const leave = (d) => act("goals-leave", W.leave, { hidden: [["draft", d.id]], kind: ["sm", "ghost"], atOnce: true });
  const asks = open.slice(0, ASKED_SHOWN).map((d) => {
    const n = madeIn(d.changes);
    const head = html`<p class="ask1__s">${d.session} proposes ${n === 1 ? "a goal" : plural(n, "goal")} for ${d.forPerson === view.name ? "you" : d.forPerson}</p><p class="ask1__w">${timeHtml(d.at, view.now)}<span>It says it was told: ${quoted(d.said)}</span></p>`;
    if (!d.fits) return html`<div class="ask1">${head}${tile(W.askedOld, `The goals changed since, or a day in it went by. Ask ${d.session} to propose it again.`, { acts: leave(d) })}</div>`;
    const changes = quotedChanges(d.changes);
    const words = wordsFor(view, { changes });
    const list = proposalRows(changes).map(({ ns, change, helps }) => {
      const { head: title, note, said } = words(change, helps);
      const id = `gpa-${d.id}-${ns[0]}`;
      return html`<li><input class="bx" type="checkbox" id="${id}" name="keep" value="${String(ns[0])}" data-in-list="keep" checked><label for="${id}"><b>${title}</b>${note === null ? null : html`<small>${note}</small>`}${said === undefined ? null : html`<small>${said}</small>`}</label></li>`;
    });
    const effects = moveEffects(d.got, { refs: [], operator: true, short: shortOf(view.data.snapshot) });
    return html`<div class="ask1">${head}<form class="act" data-action="goals-keep" data-lands="${at(view)}" autocomplete="off">${ui.hiddenFields([["draft", d.id]])}<ul class="gpp">${list}</ul>${effects.length === 0 ? line("No other goal gets more or less slack from it.") : html`<p class="field__l">What all of it does</p>${effectsHtml(effects)}`}<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm", "primary"], icon: "eye", label: "Preview" })}</div></form>${leave(d)}</div>`;
  });
  const made = did.map((d) => {
    const n = madeIn(d.changes);
    return html`<article class="stt">${ui.icon("done", { size: "sm" })}<div><b>${plural(n, "goal")} that ${d.session} proposed ${n === 1 ? "was" : "were"} made</b><p>${quotedChanges(d.changes).filter((c) => c.k === "new").map((c) => c.name).join(", ")}. ${timeHtml(d.at, view.now)}</p><div class="tk__acts">${act("goals-undo", W.undo, { hidden: [["draft", d.id], ["of", "kept"]], kind: ["sm", "ghost"] })}</div></div></article>`;
  });
  return card({ title: W.asked, body: html`${asks}${open.length > ASKED_SHOWN ? line(`${plural(open.length - ASKED_SHOWN, "more proposal")} after ${ASKED_SHOWN === 1 ? "this one" : "these"}.`) : null}${made}${asks.length === 0 ? null : line(W.askedFoot)}` });
}

/** The rows of what pi may do: `[what, its switch, what it says when on, when off]`. */
const MAY_ROWS = Object.freeze([
  ["Look by itself", "look", "once a day and after a new task", "only when you ask"], ["Give a task a goal", "task", "alone, with Undo", "asks you"], ["Link a goal to another goal", "link", "alone, with Undo", "asks you"],
  ["Make, split or join goals", "shape", "alone, with Undo", "asks you"], ["Change a name or a day", "words", "alone, with Undo", "asks you"],
]);
/** `p-wgl-may`: the press that asks pi for a look, with words or without, and the table of what it may do alone. */
export function goalsPiMay(view) {
  if (view.query?.form !== "pi") return null;
  const facts = factsOf(view);
  if (facts === null) return null;
  const end = html`<a class="link" href="${at(view)}">${W.close}</a>`;
  if (facts.unreadable) return card({ title: W.organise, end, body: line(W.unread) });
  const { terms, switches, draft, ask, open } = facts;
  const short = could(facts) ? shortWords(view, terms) : null;
  const inHand = draft !== null && ["pending", "running"].includes(draft.state);
  const form = !could(facts) ? line(terms.capMicros === 0 ? "Looks at the goals are turned off here: PI_GOALS_LOOK_COST_USD is 0." : "What a look may spend does not read here (PI_GOALS_LOOK_COST_USD), so none is asked for.")
    : short !== null ? tile(W.short, short.login ? `${short.why} ${short.way}` : short.why, { acts: ui.btn({ href: hrefOf(short.open.page), kind: ["sm", "ghost"], icon: "chev-r", label: short.open.label }) })
      : inHand ? line(`${W.waiting} already. ${W.refresh}`)
        : ask.goals + ask.free === 0 ? line("There is no goal and no open task to look at yet.")
          : html`<form class="act wf-cardform" data-action="goals-organise" data-lands="${at(view)}" autocomplete="off">${ui.field({ label: W.words, id: "wgo-words", hint: open === null ? W.wordsHint : "Say what should be another in what it proposed, or leave it empty for a new look.", control: ui.textarea({ id: "wgo-words", name: "words", value: "", rows: 2, maxlength: GOALS_LIMITS.wordsChars, describedBy: "wgo-words-hint" }) })}<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm", "primary"], label: W.ask })}</div></form>`;
  const knob = ([label, key, on, off]) => {
    const is = switches[key] === true;
    return html`<tr><td><b>${label}</b></td><td><form class="act" data-action="goals-may"${is ? html` data-at-once` : null} autocomplete="off">${ui.hiddenFields([["what", key], ["on", String(!is)]])}<button class="btn btn--sm wf-onoff" type="submit" role="switch" aria-checked="${is ? "true" : "false"}" aria-label="${`${label}, alone`}"><span class="${`wf-sw${is ? " wf-sw--on" : ""}`}" aria-hidden="true"></span>${is ? "On" : "Off"}</button></form> ${is ? on : off}</td></tr>`;
  };
  const alone = Object.keys(GOAL_SWITCHES).some((key) => switches[key] === true);
  // While no look can start, when it looks and for how much is not what they came for.
  const foot = !could(facts) || short !== null ? null : html`${switches.look === true ? "It looks once a day with the roadmap, after a new task, and when you ask." : "It looks when you ask."} At most ${moneyHtml(terms.capMicros)} a time${switches.look === true ? `, and ${count(GOALS_LOOKS_DAY)} a day by itself` : ""}.`;
  return card({ title: W.organise, sub: `${plural(ask.goals, "goal")}, ${plural(ask.free, "task")} without one`, end, body: html`${form}<h3 class="wf-h3">${W.may}</h3><table class="tbl"><thead><tr><th scope="col">Change</th><th scope="col">pi</th></tr></thead><tbody>${MAY_ROWS.map(knob)}<tr><td><b>Say that a goal is completed or proven</b></td><td>never: its tasks and parts show it</td></tr><tr><td><b>End a goal</b></td><td>only you</td></tr></tbody></table>${alone ? null : line(foot === null ? W.offShort : W.off)}${foot === null ? null : line(foot)}` });
}
/** The button in the page's head. */
export const organiseButton = (view) => (factsOf(view) === null ? null : ui.btn({ href: at(view, "pi"), kind: ["ghost"], icon: "layers", label: W.organise }));
