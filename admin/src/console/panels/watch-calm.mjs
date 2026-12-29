/**
 * Watch (issue #1711, the WorkWatchCalm card): what came in, and what pi did with it. One page over what the card of #1359
 * had on two: today in four numbers, what a rule found, the rules, what pi suggests, who decides, and the rest behind one line each.
 * `?rule=` opens that rule under its line and lists its findings. A finding and its board have the page they had
 * (`watch.mjs`, `/automation/watch/board`), and so does each dispatcher (`dispatchers.mjs`, `/automation/dispatchers?id=`).
 *
 * WHO SEES WHAT is what those modules say: every count and state is public; a finding's name, a model's words and every button
 * are an operator's. Nothing here reads or decides anything of its own: each part draws what `loadWatchData` and the dispatchers'
 * overview handed the page, and a part whose read failed says so and draws no number.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { ageText, changesOffered, clockHtml, usdText } from "./common.mjs";
import { opensAtEnd, opensLine } from "./project-parts.mjs";
import {
  WATCH_WORDS, becameText, cooldownsText, fileFormsOf, findingIcon, findingsRead, heldText, issueHref, modelsParts, nameOf, noWatch, plural, ruleOf, rows, num,
  sourceHow, sourceSummaries, startsText, takesText, unavailable, unavailableWords, watchRuleFormHref, watchSourceFormHref,
} from "../watch.mjs";
import { DISPATCHER_WORDS, dayParts, dispatcherStateOf, emptyWords, learnHref, listOf, pauseForm, pausedWords, spentTodayOf, todayCutOf, workflowName, workflowPhaseBadge } from "./dispatchers.mjs";
import { START_WORDS, startedWords, suggestionActs, suggestionWhen, suggestsTitle } from "./dispatcher-starts.mjs";
import { byAgent } from "../needs-you.mjs";
import { dayStartOf } from "../../dispatchers-view.mjs";

export const WATCH_PAGE_WORDS = Object.freeze({
  title: "Watch",
  today: "Today",
  found: "What was found",
  rules: "The rules",
  sources: "Sources",
  who: "Who decides",
  journal: "Journal",
  paid: "Paid today",
  addSource: "Add a source",
  addRule: "Add a rule",
  addLearns: "Add one that learns",
  models: "The models that decide",
  workflows: "Workflows",
  workflowsNone: "No workflow yet: the next event a watch rule admits starts one.",
  may: "What it may start",
  issue: "The issue a finding keeps",
  day: "Its day",
  how: "How it decides",
  agent: "What a watch sees and finds is not in what an agent token reads. Who decides is.",
  whoNone: "Nothing learns here yet. A watch rule decides by itself.",
});

const n = (value) => (Number.isSafeInteger(value) ? value : 0);
const card = ({ title, sub = null, end = null, body }) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</div>`;
const say = (words) => html`<p class="wf-say"><span>${words}</span></p>`;
const note = (words) => html`<p class="wf-sys__l">${words}</p>`;
/** Lines past the first `shown`, behind their count in place. */
const folded = (list, shown, draw) => html`${draw(list.slice(0, shown))}${list.length <= shown ? null : html`<details class="cl-f" data-live-fold><summary class="cl-more">${num(list.length - shown)} more</summary>${draw(list.slice(shown))}</details>`}`;
const watchOf = (view) => view.data?.watch ?? null;
const dispatchersOf = (view) => rows(listOf(view)?.rows);

// ---- Today -------------------------------------------------------------------------------------------------------------

/** What became of today's findings, by what a person reads of each: looked into, an issue, nothing, or not decided yet. */
export function todayOf(data, now) {
  const since = dayStartOf(now);
  const out = { looked: 0, issue: 0, nothing: 0, failed: 0, open: 0 };
  for (const [id, list] of Object.entries(data.today ?? {})) {
    const rule = ruleOf(data, id);
    // The same rules as the count beside it: one gone from the file is in neither.
    if (!Number.isSafeInteger(rule?.index)) continue;
    for (const f of rows(list)) {
      if (!(n(f?.createdAt) >= since)) continue;
      if (["issue", "issue-uncertain"].includes(f.status)) out.issue += 1;
      else if (["ignored", "below-threshold", "capped", "refused"].includes(f.status)) out.nothing += 1;
      else if (["failed", "unavailable"].includes(f.status)) out.failed += 1;
      else if (f.status === "completed" || (f.status === "running" && rule?.mode !== "issue")) out.looked += 1;
      else out.open += 1;
    }
  }
  return out;
}

/** `p-wwc-today`: from the sources to what became of it, in four numbers, each leading to its part of the page. */
export function watchToday(view) {
  const W = WATCH_PAGE_WORDS;
  const data = watchOf(view);
  if (unavailable(data)) { const [title, words] = unavailableWords(data); return card({ title: W.today, body: html`<p class="wf-say tone-attention">${ui.mark("fix")}<span><b>${title}.</b> ${words}</span></p>` }); }
  const forms = fileFormsOf(view);
  const add = (label, primary = false) => ui.btn({ label, href: watchSourceFormHref(), kind: primary ? ["sm", "primary"] : ["sm"], icon: "plus" });
  // An agent's copy of the page holds no watch data, so an empty one is not "none" for it.
  if (noWatch(data) && view.role === "agent") return card({ title: W.today, body: say(W.agent) });
  if (noWatch(data)) return card({ title: WATCH_WORDS.noneTitle, body: html`${say(WATCH_WORDS.none)}${forms ? html`<div class="tk__acts">${add(W.addSource, true)}</div>` : null}` });
  const sources = sourceSummaries(data);
  const last = Math.max(0, ...sources.map((s) => s.lastDeliveryAt ?? 0));
  const silent = sources.filter((s) => s.lastDeliveryAt === null).length;
  const held = sources.reduce((sum, s) => sum + s.suppressed + s.capped, 0);
  const configured = rows(data.rules).filter((r) => Number.isSafeInteger(r.index));
  const counted = configured.map((r) => data.counts?.[r.id]);
  const unknown = counted.some((c) => c === undefined || c === null);
  const today = counted.reduce((sum, c) => sum + n(c?.today), 0);
  const letIn = counted.filter((c) => n(c?.today) > 0).length;
  const t = todayOf(data, view.now);
  const floor = (value) => (data.todayCut === true || unknown ? `at least ${num(value)}` : num(value));
  const became = [t.issue ? `${floor(t.issue)} became an issue` : null, t.nothing ? `${floor(t.nothing)} nothing` : null, t.failed ? `${floor(t.failed)} failed` : null, t.open ? `${floor(t.open)} not decided yet` : null].filter(Boolean).join(", ");
  const box = (value, title, words, href, cls = null) => html`<li${cls === null ? null : html` class="${cls}"`}><a href="${href}"><b>${value}</b><span>${title}<small>${words}</small></span></a></li>`;
  return card({
    title: W.today,
    end: forms ? html`${add(W.addSource)}${add(W.addRule)}` : null,
    body: html`<ol class="rch rch--4">${box(num(sources.length), sources.length === 1 ? "source sends" : "sources send", last > 0 ? `the last one ${ageText(Math.max(0, view.now - last))} ago${silent > 0 ? `, ${num(silent)} nothing yet` : ""}` : "nothing yet", "#wwc-sources")}${box(num(held), "held back so far", "the same thing again, or over a cap", "#p-wwc-rules", "rch--no")}${box(floor(today), today === 1 ? "finding" : "findings", unknown ? "not every rule could be counted" : letIn === 0 ? "no rule let one in" : `${plural(letIn, "rule")} let ${today === 1 ? "it" : "them"} in`, "#p-wwc-found")}${box(floor(t.looked), "looked into", became || "nothing else became of one", "#p-wwc-found")}</ol>`,
  });
}

// ---- What was found ----------------------------------------------------------------------------------------------------

/** The findings that stand open on the page, before the rest behind their count. */
const FOUND_SHOWN = 4;
/** `p-wwc-found`: one rule's findings, the newest first, each with its events, what became of it and when. */
export function watchFound(view) {
  const W = WATCH_PAGE_WORDS;
  const data = watchOf(view);
  if (unavailable(data) || noWatch(data) || !data.selectedRule) return null;
  const rule = ruleOf(data, data.selectedRule);
  const list = rows(data.findings);
  const end = html`<a class="link" href="${hrefOf("watch-board", { rule: data.selectedRule })}">Its board</a>`;
  if (list.length === 0) return card({ title: W.found, sub: rule?.name ?? data.selectedRule, end, body: say("Nothing yet. A finding is kept 7 days.") });
  const line = (f) => html`<li><a href="${hrefOf("watch-board", { rule: data.selectedRule, finding: f.id })}">${ui.icon(findingIcon(f), { size: "sm" })}<span class="rn-t"><b>${nameOf(data, f)}</b><small>${f.severity ?? "severity not known"}, ${plural(n(f.count), "event")}</small></span><span class="rn-c">${becameText(data, f)}</span><span class="rn-a">${n(f.createdAt) > 0 ? clockHtml(f.createdAt, view.now) : "not known"}</span></a></li>`;
  const shown = findingsRead(list);
  return card({ title: W.found, sub: `${rule?.name ?? data.selectedRule}, newest first`, end, body: html`${folded(shown, FOUND_SHOWN, (part) => html`<ul class="rn">${part.map(line)}</ul>`)}${list.length > shown.length ? note(`The newest ${num(shown.length)} of ${num(list.length)} kept.`) : null}` });
}

// ---- The rules and the sources -----------------------------------------------------------------------------------------

/** The rule its line opened: what its table held, and an operator's Change and Delete. */
function ruleOpened(view, data, r, forms) {
  const form = forms?.watchRules?.find((x) => x.id === r.id) ?? null;
  const change = form === null ? null : html`${Number.isSafeInteger(form.index) ? ui.btn({ label: "Change", href: watchRuleFormHref(form.index), kind: "sm" }) : null}${ui.actForm({ action: "watch-rule-set", hidden: [["id", r.id], ["expectedDigest", form.digest], ["rule", "null", "json"]], label: "Delete", kind: ["sm", "ghost"] })}`;
  const facts = [["Starts", startsText(r)], ["Cooldowns", cooldownsText(data, r, view.now)], ["Held back so far", heldText(r)], ["In the file", Number.isSafeInteger(r.index) ? `rule ${num(r.index + 1)}` : "not any more"]];
  const page = Number.isSafeInteger(r.index) ? ui.btn({ label: "Open the automation", href: hrefOf("trigger", { index: r.index }), kind: ["sm", "ghost"], icon: "chev-r" }) : null;
  return html`<li class="fm-o" id="p-wwc-one"><dl class="wf-props">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>${change === null && page === null ? null : html`<div class="tk__acts">${change}${page}</div>`}</li>`;
}

const RULES_SHOWN = 5;
/** `p-wwc-rules`: each rule with its source, what it starts and how much of its day is used; the sources open at its foot. */
export function watchRulesCalm(view) {
  const W = WATCH_PAGE_WORDS;
  const data = watchOf(view);
  if (unavailable(data) || noWatch(data)) return null;
  const forms = fileFormsOf(view);
  const opened = typeof view.query?.rule === "string" ? view.query.rule : null;
  const line = (r) => {
    const c = data.counts?.[r.id];
    const today = c === undefined || c === null ? "not known" : Number.isSafeInteger(r.maxPerDay) ? `${num(c.today)} of ${num(r.maxPerDay)} today` : `${num(c.today)} today`;
    const does = r.mode === "issue" ? "keeps an issue" : `starts ${r.flow ?? r.command ?? "its flow"}`;
    const gone = !Number.isSafeInteger(r.index) ? ", not in the file any more" : r.off === true ? ", switched off" : "";
    return html`<li><a href="${opened === r.id ? hrefOf("watch") : hrefOf("watch", { rule: r.id })}#p-wwc-rules"${opened === r.id ? html` aria-current="true"` : null}>${ui.icon(r.mode === "issue" ? "issue" : "bolt", { size: "sm" })}<span>${r.name ?? r.id}<small>from ${r.source ?? "no source"}, ${does}${gone}</small></span><small>${today}</small></a></li>${opened === r.id ? ruleOpened(view, data, r, forms) : null}`;
  };
  // An opened rule stands with the first ones, so its line is never behind the count.
  const list = rows(data.rules);
  const first = opened === null ? list : [...list.filter((r, i) => i < RULES_SHOWN || r.id === opened), ...list.filter((r, i) => i >= RULES_SHOWN && r.id !== opened)];
  const shown = opened !== null && list.findIndex((r) => r.id === opened) >= RULES_SHOWN ? RULES_SHOWN + 1 : RULES_SHOWN;
  const sources = sourceSummaries(data).map((s) => {
    const form = forms?.watchSources?.find((x) => x.id === s.id) ?? null;
    const button = form === null ? null : html`<span class="tk__acts">${ui.btn({ label: "Change", href: watchSourceFormHref(s.id), kind: "sm" })}${ui.actForm({ action: "watch-source-set", hidden: [["id", s.id], ["expectedDigest", form.digest], ["source", "null", "json"]], label: "Delete", kind: ["sm", "ghost"] })}</span>`;
    return { mark: "box", title: s.id, small: html`${sourceHow(s)}, ${takesText(s)}. ${s.lastDeliveryAt ? html`Last sent ${clockHtml(s.lastDeliveryAt, view.now)}` : "Nothing sent yet"}${s.suppressed + s.capped > 0 ? `, ${num(s.suppressed + s.capped)} held back` : ""}${n(s.leftOut) > 0 ? `, ${plural(s.leftOut, "alert")} left out` : ""}`, ...(button === null ? {} : { button }) };
  });
  return card({
    title: W.rules,
    body: html`${list.length === 0 ? say("No rule yet, so nothing a source sends becomes a finding.") : folded(first, shown, (part) => html`<ul class="cl cl--say">${part.map(line)}</ul>`)}${opensAtEnd("wwc-sources", W.sources, html`${sources.length === 0 ? say("No source is in the file.") : ui.lineList(sources, { say: true })}${note(WATCH_WORDS.secret)}${note(WATCH_WORDS.refused)}`)}`,
  });
}

// ---- pi suggests -------------------------------------------------------------------------------------------------------

/** `p-wwc-sug`: the newest automation a dispatcher suggests, an operator's to look at; any other reader is told that one waits. */
export function watchSuggests(view) {
  const unread = card({ title: suggestsTitle(), body: html`<p class="wf-say tone-attention">${ui.mark("fix")}<span>What it suggests could not be read.</span></p>` });
  // For who reads only that one waits, a dispatcher whose starts were not read may have one waiting: said, never as none.
  if (view.role !== "operator" && dispatchersOf(view).some((r) => r.startsUnavailable === true)) return unread;
  const waits = dispatchersOf(view).reduce((sum, r) => sum + (Array.isArray(r.proposals) ? r.proposals.length : n(r.proposals)), 0);
  if (view.role !== "operator") return waits === 0 ? null : card({ title: suggestsTitle(), body: say(`${plural(waits, "automation")} ${waits === 1 ? "waits" : "wait"}. ${START_WORDS.suggestsHeld}`) });
  const read = view.data?.suggestions ?? null;
  if (read?.unreadable) return unread;
  const list = rows(read?.rows);
  if (list.length === 0) return null;
  const one = (p) => html`<div class="wf-stack" data-ask><p class="pg-say">${p.title}</p><p class="kn-w">${suggestionWhen(p)}. ${byAgent(p.why)}</p>${suggestionActs(view, p.dispatcher, p, { answer: true })}</div>`;
  return card({ title: suggestsTitle(), body: folded(list, 1, (part) => html`${part.map(one)}`) });
}

// ---- Who decides -------------------------------------------------------------------------------------------------------

const WHO_SHOWN = 4;
/** What a dispatcher did today, in a line under its name. */
function didToday(view, row, since) {
  if (row.unavailable) return "not known: Valkey did not answer";
  if (row.paused) return pausedWords(view, row, { short: true });
  if (row.mode !== "workflow") {
    if (!row.today) return "what it decided today is not known";
    const would = Object.entries(row.today.would ?? {}).filter(([o]) => typeof row.would?.[o] === "string" || rows(row.acting).includes(o)).reduce((sum, [, c]) => sum + n(c), 0);
    return `${num(n(row.today.decisions))} of ${num(n(row.limits?.decisionsPerDay))} decisions, ${would === 0 ? "none" : num(would)} would have started a job`;
  }
  if (!Array.isArray(row.workflows)) return "its workflows are not known";
  const review = row.workflows.filter((w) => w.phase === "review").length;
  if (review > 0) return `${plural(review, "workflow")} ${review === 1 ? "waits" : "wait"} for a person`;
  const waiting = row.workflows.find((w) => w.phase === "waiting" && Number.isSafeInteger(w.wakeAt));
  const steps = row.workflows.reduce((sum, w) => sum + rows(w.steps).filter((s) => n(s.endedAt) >= since).length + (w.phase === "running" ? 1 : 0), 0);
  const did = steps === 0 ? "" : `. ${todayCutOf(row, since) ? "At least " : ""}${plural(steps, "step")} today, ${usdText(spentTodayOf(row, since) ?? 0)}`;
  if (waiting) return html`waits until ${clockHtml(waiting.wakeAt, view.now)}${rows(waiting.wakeEvents).length ? `, or for ${waiting.wakeEvents.join(" or ")}` : ""}${did}`;
  if (row.workflows.some((w) => ["starting", "woken", "running"].includes(w.phase))) return `a step is at work${did}`;
  return `${row.workflows.some((w) => n(w.updatedAt) >= since) ? "nothing open now" : "nothing open today"}${did}`;
}

/** `p-wwc-disp`: each dispatcher with what it did today and its Pause, and what they paid against the deployment's day. */
export function watchWho(view) {
  const W = WATCH_PAGE_WORDS;
  const empty = emptyWords(view);
  const add = changesOffered(view) ? html`<div class="tk__acts">${ui.btn({ href: learnHref(), kind: "sm", icon: "plus", label: W.addLearns })}</div>` : null;
  // Where the triggers file or Valkey failed the page's first card says it for both.
  if (empty !== null) return unavailable(watchOf(view)) && empty.failed ? null : card({ title: W.who, body: empty.failed ? html`<p class="wf-say tone-attention">${ui.mark("fix")}<span><b>${empty.title}.</b> ${empty.words}</span></p>` : html`${say(W.whoNone)}${add}` });
  const list = listOf(view);
  const all = dispatchersOf(view);
  const now = Number.isFinite(list.now) ? list.now : view.now;
  const since = dayStartOf(now);
  const lines = (part) => ui.lineList(part.map((row) => ({ mark: dispatcherStateOf(row).key === "person" ? ui.mark("decide", { you: view.role === "operator" }) : row.mode === "workflow" ? "flows" : "eye", title: `${row.id}, ${row.mode === "workflow" ? "in steps" : "in shadow"}`, small: didToday(view, row, since), href: hrefOf("dispatchers", { id: row.id }), ...(pauseForm(view, row) === null ? {} : { button: pauseForm(view, row) }) })), { say: true });
  const spends = all.map((r) => spentTodayOf(r, since));
  const cut = spends.some((s) => s === null) || all.some((r) => todayCutOf(r, since));
  const paid = spends.reduce((a, s) => a + (s ?? 0), 0);
  const cap = list.dayCap ?? { unread: true };
  const shown = `${cut ? "at least " : ""}${usdText(paid)}`;
  const of = all.length === 1 ? all[0].id : all.length === 2 ? "both" : `all ${num(all.length)}`;
  // None of them could be read: no amount at all, never a floor of zero.
  const money = spends.every((s) => s === null) ? note(`${W.paid}: not known.`) : Number.isSafeInteger(cap.capMicros) && cap.capMicros > 0
    ? html`<div class="wf-meters"><div class="meterrow"><span class="meterrow__l">${W.paid}<small>${of}, of everyone's day</small></span>${ui.meter({ value: paid, max: cap.capMicros, label: `${W.paid}: ${shown} of ${usdText(cap.capMicros)}` })}<span class="meterrow__v">${shown} <span>/ ${usdText(cap.capMicros)}</span></span></div></div>`
    : note(`${W.paid}, ${of}: ${shown}. ${cap.unset ? "Everyone's day has no limit in dollars." : "Everyone's limit a day is not known here."}`);
  const shadow = all.find((r) => r.mode !== "workflow") ?? null;
  return card({ title: W.who, end: shadow === null ? null : html`<a class="link" href="${hrefOf("dispatchers", { id: shadow.id })}#p-wwl-journal">${W.journal}</a>`, body: html`${folded(all, WHO_SHOWN, lines)}${money}${add}` });
}

// ---- The rest of it ----------------------------------------------------------------------------------------------------

/** `p-wwc-rest`: what was a panel of its own, each opened in place or on its dispatcher's page. */
export function watchRest(view) {
  const W = WATCH_PAGE_WORDS;
  const data = watchOf(view);
  const watching = !unavailable(data) && !noWatch(data);
  const list = emptyWords(view) === null ? listOf(view) : null;
  const all = dispatchersOf(view);
  const flows = all.filter((r) => r.mode === "workflow");
  const icon = (name) => ui.icon(name, { size: "sm" });
  const items = [];
  if (watching && data.selectedRule) {
    const m = modelsParts(data);
    items.push(opensLine({ mark: icon("box"), title: W.models, small: m.count === 0 ? "no decision kept" : `${plural(m.count, "decision")} of ${ruleOf(data, data.selectedRule)?.name ?? data.selectedRule}` }, m.body, { id: "wwc-models" }));
  }
  if (flows.length > 0) {
    const unread = flows.some((r) => !Array.isArray(r.workflows));
    const open = flows.reduce((sum, r) => sum + n(r.open), 0);
    const lostFlows = flows.filter((r) => !Array.isArray(r.workflows)).map((r) => ({ mark: ui.mark("fix"), title: r.id, small: "its workflows could not be read. This is not none", href: hrefOf("dispatchers", { id: r.id }) }));
    const each = flows.flatMap((r) => rows(r.workflows).map((w) => ({ mark: "flows", title: `${workflowName(w.wfId)} of ${r.id}`, small: html`${workflowPhaseBadge(w)}`, href: hrefOf("dispatchers", { id: r.id, wf: w.wfId }) })));
    items.push(opensLine({ mark: icon("flows"), title: W.workflows, small: unread ? "not known" : open === 0 ? "none open" : `${num(open)} open` }, html`${lostFlows.length === 0 ? null : ui.lineList(lostFlows, { say: true })}${each.length > 0 ? folded(each, 6, (part) => ui.lineList(part, { say: true })) : lostFlows.length > 0 ? null : say(W.workflowsNone)}`, { id: "wwc-workflows" }));
    const listed = flows.reduce((sum, r) => sum + rows(r.starts?.list).length, 0);
    const unknown = (r) => r.startsUnavailable === true || r.unavailable === true;
    const lost = flows.some(unknown);
    const said = (r) => { const own = rows(r.starts?.list).length; return own === 0 && n(r.starts?.week?.all) === 0 ? "nothing: its steps only read" : `${num(own)} listed; started ${startedWords(r.starts ?? null)}`; };
    items.push(opensLine({ mark: icon("play"), title: W.may, small: lost ? "not known" : listed === 0 ? "nothing" : num(listed) }, ui.lineList(flows.map((r) => ({ mark: "flows", title: r.id, small: unknown(r) ? "could not be read" : said(r), href: `${hrefOf("dispatchers", { id: r.id })}#p-wwl-may` })), { say: true }), { id: "wwc-may" }));
  }
  if (watching) {
    const keeps = rows(data.findings).filter((f) => ["issue", "issue-uncertain"].includes(f.status)).length;
    items.push(html`<li><a href="${issueHref(data)}">${icon("issue")}<span><b>${W.issue}</b><small>${keeps === 0 ? "none kept" : `${num(keeps)} kept`}</small></span></a></li>`);
  }
  if (list !== null && all.length > 0) {
    const day = dayParts(view);
    items.push(opensLine({ mark: icon("clock"), title: W.day, small: day.small }, day.body, { id: "wwc-day" }));
  }
  const how = [[WATCH_WORDS.rules, `A rule ${WATCH_WORDS.ruleHelp}. ${WATCH_WORDS.never}`], ...(all.some((r) => r.mode !== "workflow") ? [[DISPATCHER_WORDS.shadow, DISPATCHER_WORDS.shadowWords]] : []), ...(flows.length > 0 ? [["In steps", DISPATCHER_WORDS.workflows]] : [])];
  if (watching || all.length > 0) items.push(opensLine({ mark: icon("info"), title: W.how }, html`<dl class="wf-props">${how.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}${all.map((r) => html`<div><dt>${r.id}</dt><dd><a class="link" href="${hrefOf("dispatchers", { id: r.id })}#${r.mode === "workflow" ? "p-wwl-how" : "p-wwl-engine"}">How it ${r.mode === "workflow" ? "runs" : "decides"}</a></dd></div>`)}</dl>`, { id: "wwc-how" }));
  return items.length === 0 ? null : card({ title: ui.REST_TITLE, body: html`<ul class="ways ways--in">${items}</ul>` });
}

/** The page's panels and its layout, in the card's order. */
export const WATCH_PANELS = Object.freeze([["p-wwc-today", watchToday], ["p-wwc-found", watchFound], ["p-wwc-rules", watchRulesCalm], ["p-wwc-sug", watchSuggests], ["p-wwc-disp", watchWho], ["p-wwc-rest", watchRest]]);
export const WATCH_LAYOUT = Object.freeze([{ cls: "calm", items: ["p-wwc-today", { cls: "nt", items: [{ cls: "nt-l", items: ["p-wwc-found", "p-wwc-rules"] }, { cls: "nt-l", items: ["p-wwc-sug", "p-wwc-disp"] }] }, "p-wwc-rest"] }]);
