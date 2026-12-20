/**
 * Watch (issue #1359, the WorkWatchLearn card's watch half): `/automation/watch` draws the sources, the watch rules and one
 * rule's findings; `/automation/watch/board?rule=` that rule's board, the issue a finding keeps and its decision models, and with
 * `finding=` one finding opened. These pages are not live: Reload reads them again.
 *
 * WHO SEES WHAT. Summaries are public: a viewer reads the sources, the rules, every count, each finding's checks, its option
 * and the probabilities, and how many blocks, proposals and versions a board has. What a log or a job wrote is an operator's:
 * samples, what a query asked, what the decision model saw, an event's fields (so a finding's name), the board's own values and
 * words, response ids and the download. It is read only for an explicit operator on a page load that is not shared
 * (`privateRead`), and every value goes through the `html` template, shown as it came and never followed.
 *
 * WHAT IT CHANGES. Nothing by itself: each button is a form the console's one preview and Confirm take (`actions.mjs`). Only a
 * person changes a rule, a source or a board; no tool reaches these actions (`action-policy.mjs`).
 */
import { publicWatchTrace } from "@edgehero/pi-dispatch/watch-trace";
import { WATCH_ID_RE as WATCH_RULE_ID_RE, WATCH_SOURCE_MAX_PER_DAY } from "@edgehero/pi-dispatch/watch-contract";
import { WATCH_ISSUES_PER_SOURCE_MAX } from "@edgehero/pi-dispatch/watch-store";
export { WATCH_RULE_ID_RE };
import { html } from "./html.mjs";
import { hrefOf } from "./addresses.mjs";
import * as ui from "./kit.mjs";
import { forgeLinkOf } from "../read-model.mjs";
import { FORGE_LABELS } from "../words.mjs";
import { providerPlanOrKey } from "../pool-cost-words.mjs";
import { ageText, canAct, changesOffered, clockHtml, RUN_ID_RE, timeHtml } from "./panels/common.mjs";
import { actForm as fileActForm, area, field } from "./panels/config-ui.mjs";

export const WATCH_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const rows = (value) => Array.isArray(value) ? value : [];
const count = (value) => { const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value; return Number.isSafeInteger(n) && n >= 0 ? n : 0; };
const num = (n) => n.toLocaleString("en-US");
const plural = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const instant = (value) => Number.isSafeInteger(value) && value > 0 && value <= 8.64e15 ? value : null;

/** The findings the Watch page lists of its rule, the newest first; the decision models count every one kept. */
export const FINDINGS_SHOWN = 20;
/** The rules whose counts one page reads; past them a rule's row says its counts are not read. */
export const RULE_COUNTS_READ = 64;

/** The words of the card the page draws, in one place: the ledger cites them, and a test holds the page to them. */
export const WATCH_WORDS = Object.freeze({
  title: "Automations",
  crumb: "Watch and learning",
  sub: "What watches, what it found, and what learns in shadow.",
  sources: "Sources",
  secret: "Whether a source's secret is set is not known here: doctor checks it on the machine that receives it.",
  // The card's tile for what is not counted yet, said once as a line under the sources, where it is about them.
  refused: "What a source refused, unsigned or malformed, is not counted yet: only the receiver's log has it.",
  rules: "Watch rules",
  ruleHelp: "decides what is a finding: its match, its count, its window, its cooldown and its cap",
  never: "A finding never chooses the skill, the model, the folder or a permission.",
  open: "Open a finding for its checks, how sure the decision was, and what it led to.",
  firstTitle: "Before the first finding",
  noneTitle: "No watch yet",
  none: "A watch turns an alert or a log line into a look, or an issue.",
  storeTitle: "The store could not be read",
  store: "Valkey did not answer, so no finding and no count is shown. This is not an empty list.",
  fileTitle: "The triggers file does not load",
  file: "Its watch rules, sources and dispatchers are not shown. This is not an empty list.",
  fileUnreadTitle: "The triggers file could not be read",
  evidence: "For operators only, and gone after 7 days. It is untrusted text: shown as it came, never followed.",
  adoptOnly: "Only an operator adopts it.",
  frozen: "No proposal can be adopted until a person unfreezes it.",
  noBoard: "No board yet. A job that looks into a finding may propose one.",
  issue: "The issue a finding keeps",
  models: "Decision models",
  modelsFloor: "Counted over the findings kept here, at most 1,000: past that, and where a cost is missing, these are the least it can be.",
  viewer: "You read what was found and what was decided. The words of a log, and of a job, are an operator's.",
  stays: "the sources, the rules and every count; each finding's checks, its chosen option and the probabilities; how many blocks, proposals and versions a board has",
  held: "samples, what a query asked, what the decision model saw, the board's own values and words, an event's fields, response ids, the JSON, and every button",
  uncertainTitle: "Its issue may not have closed",
});

/** A decision's three options, in the page's words. */
export const ACTION_WORDS = Object.freeze({ investigate: "investigate", file_issue: "file an issue", ignore: "ignore" });

export function parseWatchQuery(params, { board = false, evidence = false } = {}) {
  const allowed = evidence ? ["finding"] : board ? ["rule", "finding"] : ["rule"];
  for (const key of params.keys()) if (!allowed.includes(key)) return { refusal: `watch takes only ${allowed.join(", ")}` };
  const query = {};
  for (const key of allowed) {
    const all = params.getAll(key);
    if (all.length > 1) return { refusal: `${key} is given more than once` };
    const value = all[0] ?? null;
    const shape = key === "rule" ? WATCH_RULE_ID_RE : WATCH_ID_RE;
    if (value !== null && !shape.test(value)) return { refusal: `${key} must be a watch identifier, at most ${key === "rule" ? 64 : 128} characters` };
    query[key] = value;
  }
  if (board && !query.rule) return { refusal: "the board needs a rule" };
  if (evidence && !query.finding) return { refusal: "the evidence needs a finding" };
  return { query: Object.freeze(query) };
}

/** What `readIssue` is asked for one finding of a rule, or null where the rule keeps no issue or the finding names no fingerprint. */
const issueAsk = (rule, finding) => (rule?.issue && typeof finding?.fingerprint === "string" && typeof finding?.source === "string" ? { target: { kind: rule.issue.kind, repo: rule.issue.repo }, source: finding.source, ruleId: rule.id, fingerprint: finding.fingerprint } : null);

/**
 * The pages' reads. Each finding's issue is read by its fingerprint once; an operator's page that is not shared also reads the
 * findings it lists in full, for their fields' values, which name them. A read that fails leaves its part unknown, and a store or
 * a file that could not be read makes the whole page say so (`unavailable`, with `triggersFile` where it was the file).
 */
export async function loadWatchData(store, query, { board = false, privateRead = false } = {}) {
  if (!store) return { unavailable: true };
  try {
    // Three rounds of reads, each beside the others it does not wait for, so a slow Valkey costs the page three of its reads and
    // no more: what names the rules, the sources and what the board's query names; then a rule's findings and every rule's counts;
    // then the issues of the findings listed and, for an operator, their names. Any of them that fails is the store that could not
    // be read, as one that does not answer is when the page's deadline cuts it: never a count or an issue quietly left out.
    const [listedRules, listedSources, boardRead] = await Promise.all([
      store.listRules(),
      typeof store.listSources === "function" ? store.listSources() : [],
      board ? Promise.all([store.readBoard(query.rule), query.finding ? store.readFinding(query.finding, { private: privateRead }) : null, query.finding ? store.readTrace(query.finding, { private: privateRead }) : null]) : null,
    ]);
    const rules = rows(listedRules);
    const sources = rows(listedSources);
    const configured = rules.filter((r) => Number.isSafeInteger(r.index));
    const selectedRule = query.rule ?? configured[0]?.id ?? rules[0]?.id ?? null;
    const rule = rules.find((r) => r.id === selectedRule) ?? null;
    const counts = {};
    const countOf = async (r) => {
      if (typeof store.ruleCounts !== "function" || typeof r.source !== "string" || !WATCH_RULE_ID_RE.test(r.source) || !WATCH_RULE_ID_RE.test(r.id)) return;
      counts[r.id] = await store.ruleCounts(r.source, r.id);
    };
    const [listedFindings] = await Promise.all([selectedRule ? store.listFindings(selectedRule) : [], ...rules.slice(0, RULE_COUNTS_READ).map(countOf)]);
    const findings = rows(listedFindings);
    const out = { rules, findings, selectedRule, sources, counts, issues: {}, names: {} };
    if (boardRead) {
      const [kept, finding, trace] = boardRead;
      out.board = privateRead ? kept : publicBoardSummary(kept);
      if (query.finding) {
        out.finding = finding;
        // A finding of another rule is not drawn under this one's board: the page says whose it is, and nothing of it is read on.
        if (out.finding?.ruleId && out.finding.ruleId !== query.rule) { out.elsewhere = WATCH_RULE_ID_RE.test(out.finding.ruleId) ? out.finding.ruleId : null; out.finding = null; out.trace = []; }
        else {
          out.trace = privateRead ? trace : rows(trace).map(publicWatchTrace);
          if (privateRead) { const name = findingName(out.finding, rule); if (name !== null) out.names[query.finding] = name; }
        }
        if (!privateRead && out.finding) out.finding = Object.fromEntries(["id", "ruleId", "source", "fingerprint", "count", "severity", "status", "reason", "runId", "createdAt", "dueAt", "decision"].filter((key) => out.finding[key] !== undefined).map((key) => [key, out.finding[key]]));
      }
      // The issue drawn: the opened finding's where it keeps one, else the newest of the rule's that does.
      const keeper = [out.finding, ...findings].find((f) => f && ["issue", "issue-uncertain"].includes(f.status));
      if (keeper) out.issueFinding = keeper.id;
    }
    const listed = findings.slice(0, FINDINGS_SHOWN);
    const keepers = [...listed, ...[out.finding, ...findings].filter((f) => f?.id === out.issueFinding)].filter((f) => f && ["issue", "issue-uncertain"].includes(f.status));
    const asks = new Map(keepers.map((f) => [f.fingerprint, issueAsk(rule, f)]).filter(([, ask]) => ask !== null));
    await Promise.all([
      ...(typeof store.readIssue === "function" ? [...asks].map(async ([fingerprint, ask]) => { out.issues[fingerprint] = await store.readIssue(ask); }) : []),
      ...(privateRead ? listed.map(async (f) => { const name = findingName(await store.readFinding(f.id, { private: true }), rule); if (name !== null) out.names[f.id] = name; }) : []),
    ]);
    return out;
  } catch (error) {
    // One word per case (issue #988): a triggers file that was read and is refused does not load, and one nobody could
    // read could not be read. Neither is a store that could not be read.
    return { unavailable: true, ...(["invalid", "unreadable"].includes(error?.watchConfiguration) ? { triggersFile: error.watchConfiguration === "invalid" ? "does not load" : "could not be read" } : {}) };
  }
}

/** A finding's name, an operator's: its fingerprint's fields' values in the rule's order, or null where none is read. */
function findingName(finding, rule) {
  const fields = finding?.fields;
  if (!fields || typeof fields !== "object") return null;
  const keys = rows(rule?.fingerprint).length ? rule.fingerprint : Object.keys(fields).slice(0, 8);
  const values = keys.map((k) => fields[k]).filter((v) => typeof v === "string" && v !== "");
  return values.length ? values.join(", ") : null;
}

/** What names a finding on a page: its fields' values for an operator, else its fingerprint's first twelve characters. */
const nameOf = (data, f) => data.names?.[f?.id] ?? (typeof f?.fingerprint === "string" && /^[a-f0-9]{12}/.test(f.fingerprint) ? `finding ${f.fingerprint.slice(0, 12)}` : "a finding");

export function cooldownLeft(finding, rule, now) {
  if (!Number.isFinite(finding?.dueAt) || !Number.isFinite(rule?.cooldownMs) || !Number.isFinite(now)) return null;
  return Math.max(0, finding.dueAt + rule.cooldownMs - now);
}

export function sourceSummaries(data) {
  const sources = new Map(rows(data.sources).map((s) => [s.id, { ...s, lastDeliveryAt: null, capped: 0, suppressed: 0 }]));
  for (const rule of rows(data.rules)) {
    if (!sources.has(rule.source)) sources.set(rule.source, { id: rule.source, lastDeliveryAt: null, capped: 0, suppressed: 0 });
    const source = sources.get(rule.source);
    const at = count(rule.summary?.lastDeliveryAt);
    if (at > 0 && at <= 8.64e15) source.lastDeliveryAt = Math.max(source.lastDeliveryAt ?? 0, at);
    source.capped += count(rule.summary?.capped);
    source.suppressed += count(rule.summary?.suppressed);
  }
  return [...sources.values()];
}

export function decisionTotals(findings) {
  const models = new Map();
  for (const finding of rows(findings)) {
    const d = finding?.decision;
    if (!d || typeof d.model !== "string" || !/^[A-Za-z0-9_.:/@~-]{1,128}$/.test(d.model) || !["investigate", "file_issue", "ignore"].includes(d.action)) continue;
    if (!models.has(d.model)) models.set(d.model, { model: d.model, count: 0, costUsd: 0, unpriced: 0, investigate: 0, file_issue: 0, ignore: 0 });
    const model = models.get(d.model);
    model.count += 1; model[d.action] += 1;
    if (Number.isFinite(d.costUsd) && d.costUsd >= 0) model.costUsd += d.costUsd; else model.unpriced += 1;
  }
  return [...models.values()];
}

/** Agent-authored values can be sensitive even when numeric; viewers get structural counts only. */
export function publicBoardSummary(board) {
  return { version: count(board?.version), frozen: board?.frozen === true, blockCount: Array.isArray(board?.blocks) ? board.blocks.length : count(board?.blockCount), proposalCount: Array.isArray(board?.proposals) ? board.proposals.length : count(board?.proposalCount), versionCount: Array.isArray(board?.versions) ? board.versions.length : count(board?.versionCount) };
}

// ---- the parts every panel shares ------------------------------------------------------------------------------------

const cardHtml = ({ title, help = null, sub = null, end = null, body }) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${help}${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</div>`;
const note = (words) => html`<p class="wf-sys__l">${words}</p>`;
const tableOf = (label, heads, body) => html`<div class="wt-wrap" role="region" aria-label="${label}" tabindex="0"><table class="wt wt--slot"><thead><tr>${heads.map(([words, name, cls]) => html`<th scope="col"${cls ? html` class="${cls}"` : null}${name ? html` aria-label="${name}"` : null}>${words}</th>`)}</tr></thead><tbody>${body}</tbody></table></div>`;
const tile = (mark, title, words, acts = null) => html`<article class="stt">${ui.mark(mark)}<div><b>${title}</b><p>${words}</p>${acts}</div></article>`;
const tiles = (...items) => html`<div class="stts stts--2">${items}</div>`;
const watchHref = (rule) => hrefOf("watch", rule ? { rule } : null);
const boardHref = (rule, finding = null) => hrefOf("watch-board", { rule, ...(finding ? { finding } : {}) });
/** The anchor of a rule's or a source's form on Watch, the forms row 6 of #1359 turns into the automation's own. */
const formAnchor = (kind, id) => `#wf-${kind}-${id}`;
const ruleOf = (data, id) => rows(data.rules).find((r) => r.id === id) ?? null;
const fileFormsOf = (view) => (changesOffered(view) && view.data?.fileForms && !view.data.fileForms.unread ? view.data.fileForms : null);

/** The whole page's state where nothing of it could be read: the one tile, said once, by the first panel. */
function unavailableTile(data) {
  if (data?.triggersFile === "does not load") return tile("fix", WATCH_WORDS.fileTitle, WATCH_WORDS.file);
  if (data?.triggersFile) return tile("fix", WATCH_WORDS.fileUnreadTitle, WATCH_WORDS.file);
  return tile("fix", WATCH_WORDS.storeTitle, WATCH_WORDS.store);
}
const unavailable = (data) => !data || data.unavailable === true;
const noWatch = (data) => rows(data.rules).length === 0 && rows(data.sources).length === 0;

// ---- /automation/watch -------------------------------------------------------------------------------------------------

/** How a source is read, in the card's words. */
function sourceHow(source) {
  if (source.pull === "file") return "read from a file on the machine that receives";
  if (source.pull === "journald") return "read from journald on the machine that receives";
  if (source.pull === "loki") return "read from Loki";
  return source.verify ? `sent to us, signed with ${source.verify}` : "not in the triggers file any more";
}
const heldBack = (suppressed, capped) => (suppressed === 0 && capped === 0 ? "none" : `${suppressed === 0 ? "none" : num(suppressed)} in a cooldown, ${capped === 0 ? "none" : num(capped)} over a cap`);

/** `p-wwl-sources`: each source, how it is signed or read, its last delivery, what it takes a day and what it held back. */
export function watchSources(view) {
  const data = view.data?.watch;
  if (unavailable(data)) return cardHtml({ title: WATCH_WORDS.sources, body: tiles(unavailableTile(data)) });
  const forms = fileFormsOf(view);
  const add = forms ? html`<a class="link" href="${formAnchor("source", "add")}">Add a source</a>` : null;
  if (noWatch(data)) return cardHtml({ title: WATCH_WORDS.sources, body: tiles(tile(null, WATCH_WORDS.noneTitle, WATCH_WORDS.none, forms ? html`<div class="tk__acts">${ui.btn({ label: "Add a source", href: formAnchor("source", "add"), kind: "sm", icon: "plus" })}</div>` : null)) });
  const list = sourceSummaries(data);
  const body = list.map((s) => {
    const form = forms?.watchSources?.find((x) => x.id === s.id) ?? null;
    const acts = form ? html`<span class="tk__acts">${ui.btn({ label: "Change", href: formAnchor("source", s.id), kind: "sm" })}${ui.actForm({ action: "watch-source-set", hidden: [["id", s.id], ["expectedDigest", form.digest], ["source", "null", "json"]], label: "Delete", kind: ["sm", "ghost"] })}</span>` : null;
    const takes = Number.isSafeInteger(s.maxPerDay) ? s.maxPerDay : s.verify ? WATCH_SOURCE_MAX_PER_DAY : null;
    return html`<tr><td>${ui.mark()}</td><td><span class="wt__r"><b>${s.id}</b><small>${sourceHow(s)}</small></span></td><td>${s.lastDeliveryAt ? timeHtml(s.lastDeliveryAt, view.now) : "none yet"}</td><td>${takes === null ? "not known" : `at most ${num(takes)} a day`}</td><td>${heldBack(s.suppressed, s.capped)}</td><td>${acts}</td></tr>`;
  });
  return cardHtml({ title: WATCH_WORDS.sources, sub: num(list.length), end: add, body: html`${tableOf("Sources", [["", "Its state"], ["Source"], ["Last delivery"], ["Takes"], ["Held back so far"], ["", "What you can do"]], body)}${note(WATCH_WORDS.secret)}${note(WATCH_WORDS.refused)}` });
}

/** What a rule starts, in two lines: its flow, then what it does with a finding. */
function startsOf(rule) {
  if (rule.mode === "issue") return html`<span class="wt__r">no model<small>keeps an issue in ${rule.issue?.repo ?? "its repository"}</small></span>`;
  return html`<span class="wt__r">${rule.flow ?? rule.command ?? "its flow"}<small>looks into it, read-only</small></span>`;
}
const leftText = (ms) => (ms > 0 ? ageText(ms) : null);

/** `p-wwl-rules`: each rule, what it starts, its findings today against its cap, its cooldowns and what it held back. */
export function watchRules(view) {
  const data = view.data?.watch;
  if (unavailable(data) || noWatch(data)) return null;
  const forms = fileFormsOf(view);
  const help = ui.tip({ what: "a watch rule", body: WATCH_WORDS.ruleHelp, docs: "docs/watch.md#inspect-findings" });
  const list = rows(data.rules);
  const body = list.map((r) => {
    const form = forms?.watchRules?.find((x) => x.id === r.id) ?? null;
    const c = data.counts?.[r.id];
    const where = Number.isSafeInteger(r.index) ? `rule ${r.index + 1}${r.name ? `, ${r.id}` : ""}, from ${r.source ?? "no source"}${r.off === true ? ", switched off" : ""}` : `from ${r.source ?? "no source"}, not in the triggers file any more`;
    const today = c === undefined || c === null ? "not known" : Number.isSafeInteger(r.maxPerDay) ? `${num(c.today)} of ${num(r.maxPerDay)} today` : `${num(c.today)} today`;
    const longest = c?.coolingUntil ? leftText(c.coolingUntil - view.now) : null;
    const cooling = c === undefined || c === null ? "not known" : c.cooling === 0 ? "none" : `${num(c.cooling)} running${longest ? c.cooling === 1 ? `, ${longest}` : `, the longest ${longest}` : ""}`;
    const suppressed = count(r.summary?.suppressed);
    const capped = count(r.summary?.capped);
    const held = suppressed === 0 && capped === 0 ? "none" : [suppressed ? `${num(suppressed)} in a cooldown` : null, capped ? `${num(capped)} over its cap` : null].filter(Boolean).join(", ");
    const acts = form ? html`<span class="tk__acts">${ui.btn({ label: "Change", href: formAnchor("rule", r.id), kind: "sm" })}${ui.actForm({ action: "watch-rule-set", hidden: [["id", r.id], ["expectedDigest", form.digest], ["rule", "null", "json"]], label: "Delete", kind: ["sm", "ghost"] })}</span>` : null;
    return html`<tr><td>${ui.mark()}</td><td><span class="wt__r"><b><a class="sk-name" href="${watchHref(r.id)}"${r.id === data.selectedRule ? html` aria-current="true"` : null}>${r.name ?? r.id}</a></b><small>${where}</small></span></td><td>${startsOf(r)}</td><td>${today}</td><td>${cooling}</td><td>${held}</td><td>${acts}</td></tr>`;
  });
  const add = forms ? html`<a class="link" href="${formAnchor("rule", "add")}">Add a rule</a>` : null;
  return cardHtml({ title: WATCH_WORDS.rules, help, sub: num(list.length), end: add, body: html`${tableOf("Watch rules", [["", "Its state"], ["Rule"], ["What it starts"], ["Findings"], ["Cooldowns"], ["Held back so far"], ["", "What you can do"]], body)}${note(WATCH_WORDS.never)}` });
}

/** A finding's decision, in the card's words: the option and how sure, or the rule's own where it asks no model. */
function decisionText(finding, rule) {
  const d = finding?.decision;
  if (d && ACTION_WORDS[d.action]) return `${ACTION_WORDS[d.action]}${Number.isFinite(d.confidence) ? ` (${d.confidence.toFixed(2)})` : ""}${d.shadow ? ", in shadow" : ""}`;
  if (rule?.decide) return "not decided yet";
  return rule?.mode === "issue" ? "file an issue, its rule's" : "investigate, its rule's";
}

/** What a finding led to, in the card's words: its issue, its job, or nothing. */
function resultHtml(view, data, finding) {
  const run = typeof finding.runId === "string" && RUN_ID_RE.test(finding.runId) ? html`<a class="link code" href="${hrefOf("run", { id: finding.runId })}">${finding.runId}</a>` : null;
  switch (finding.status) {
    case "issue": case "issue-uncertain": {
      const issue = data.issues?.[finding.fingerprint];
      const link = issueLinkHtml(view, ruleOf(data, finding.ruleId ?? data.selectedRule), issue);
      if (finding.status === "issue-uncertain") return html`an issue, not known whether it was filed`;
      return link ?? html`an issue, its number not known`;
    }
    case "ignored": return "nothing";
    case "below-threshold": return "nothing: too few events";
    case "capped": return "nothing: over a cap";
    case "held": return "waits for its window";
    case "ready": case "decision-pending": case "running": return run ? html`running in ${run}` : "starting";
    // The decision's job has started and not answered yet (`watch-runtime.mjs` started()).
    case "deciding": return run ? html`being decided in ${run}` : "being decided";
    case "decided": return "decided: its action is next";
    case "completed": return run ?? "completed";
    case "failed": return run ? html`${run} failed` : "failed";
    // The two reasons the worker refuses a finding it took: its automation was switched off, or its rule changed under it.
    case "refused": return finding.reason === "automation-off" ? "nothing: its automation is off" : "refused: its rule changed";
    case "unavailable": return "its output could not be read";
    default: return "not known";
  }
}

/** The issue's number as a link to it on its forge, or as text where its forge's address is not known. */
function issueLinkHtml(view, rule, issue) {
  if (!issue?.issueId || !rule?.issue) return null;
  const words = `${rule.issue.repo}#${issue.issueId}`;
  const href = forgeLinkOf({ kind: rule.issue.kind, target: words }, view.env ?? {});
  return href === null ? html`<span class="code">${words}</span>` : ui.outLink({ href, label: words });
}

/** `p-wwl-findings`: one rule's findings, the newest first, each with its decision, what it led to and its cooldown. */
export function watchFindings(view) {
  const data = view.data?.watch;
  if (unavailable(data) || noWatch(data) || !data.selectedRule) return null;
  const rule = ruleOf(data, data.selectedRule);
  const name = rule?.name ?? data.selectedRule;
  const list = rows(data.findings);
  const end = html`<a class="link" href="${boardHref(data.selectedRule)}">Its board</a>`;
  if (list.length === 0) return cardHtml({ title: `${name}: findings`, sub: "none kept", end, body: tiles(tile(null, WATCH_WORDS.firstTitle, `The sources and the rules are here, with what each takes. No finding yet: none was admitted in the 7 days findings are kept.`)) });
  const shown = list.slice(0, FINDINGS_SHOWN);
  const today = data.counts?.[data.selectedRule]?.today;
  const dayStart = Number.isFinite(view.now) ? Math.floor(view.now / 86400000) * 86400000 : null;
  const shownToday = dayStart === null ? null : shown.filter((f) => (instant(f.createdAt) ?? 0) >= dayStart).length;
  const sub = Number.isSafeInteger(today) ? `${num(today)} today${shownToday !== null && shownToday < today ? `, ${num(shownToday)} of them here` : ""}` : `${plural(list.length, "finding")} kept`;
  const body = shown.map((f) => {
    const left = cooldownLeft(f, rule, view.now);
    const at = instant(f.createdAt);
    return html`<tr><td>${ui.mark()}</td><td>${at ? clockHtml(at, view.now) : "not known"}</td><td><span class="wt__t"><b><a class="sk-name" href="${boardHref(data.selectedRule, f.id)}">${nameOf(data, f)}</a></b><small>${f.severity ?? "unknown"}, ${plural(count(f.count), "event")}</small></span></td><td>${decisionText(f, rule)}</td><td>${resultHtml(view, data, f)}</td><td>${left === null ? "not known" : left > 0 ? `${ageText(left)} left` : "over"}</td></tr>`;
  });
  const more = list.length > shown.length ? note(`The newest ${num(shown.length)} of ${plural(list.length, "finding")} kept are here; the decision models below count them all.`) : null;
  return cardHtml({ title: `${name}: findings`, sub, end, body: html`${tableOf(`${name}: findings`, [["", "Its state"], ["When"], ["Finding"], ["Decision"], ["Result"], ["Cooldown"]], body)}${more}${note(WATCH_WORDS.open)}` });
}

/** Issue #1293 (PR 7): who changes a watch rule or source, and where. It said they were written by hand in triggers.json. */
export const WATCH_PERSON_TEXT = "Only a person adds, changes or deletes a rule or a source, here: each change is previewed, confirmed and audited, and no tool can make one.";
const RULE_PLACEHOLDER = '{"on": {"type": "watch", "id": "checkout-errors", "source": "prod-logs", "fingerprint": ["service"], "window": "10m", "cooldown": "1h", "maxPerDay": 5}, "run": {"kind": "local", "mode": "issue", "issue": {"kind": "github", "repo": "acme/shop"}}}';
const SOURCE_PLACEHOLDER = '{"verify": "hmac-sha256", "secretEnv": "WATCH_PROD_LOGS_SECRET"}';

/**
 * `p-watch-forms`: the person's forms of Watch (issue #1293, PR 7), each rule and each source changed as JSON, a rule and a
 * source added, through `watch-rule-set` and `watch-source-set`, each change carrying the digest of the value the page drew
 * (`expectedDigest`). The rows' Change and Add open these until the automation's own forms replace them (row 6 of #1359,
 * WorkAutomationEdit). For an operator on a console that takes changes, from the file's own read; a viewer sees no form.
 */
export function watchHandForms(view) {
  const f = fileFormsOf(view);
  if (!f) return null;
  const fold = (id, label, forms) => html`<details class="wf-fold" id="${id}"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${label}</b></summary><div class="wf-fold__b">${forms}</div></details>`;
  const change = (action, id, digest, key, value, label) => fold(`wf-${key}-${id}`, label, fileActForm(action, { hidden: [["id", id], ["expectedDigest", digest]], fields: area(key, `The ${key === "rule" ? "rule" : "source"}, as JSON`, { type: "json", rows: 8, required: true, value: JSON.stringify(value, null, 2) }), label: "Preview the change" }));
  const add = (action, key, placeholder, label) => fold(`wf-${key}-add`, label, fileActForm(action, { fields: html`${field("id", "Its id", { required: true, max: 64, id: `${action}-id` })}${area(key, `The ${key === "rule" ? "rule" : "source"}, as JSON`, { type: "json", rows: 6, required: true, placeholder })}`, label: "Preview the add" }));
  return cardHtml({ title: "Change the rules and sources", sub: "as JSON, until their forms come", body: html`<p class="wf-say"><span>${WATCH_PERSON_TEXT} A change that lets its jobs start, write to a forge or query an endpoint says so on a line of its own.</span></p>${rows(f.watchRules).map((r) => change("watch-rule-set", r.id, r.digest, "rule", r.entry, `Change rule ${r.id}`))}${add("watch-rule-set", "rule", RULE_PLACEHOLDER, "Add a rule")}${rows(f.watchSources).map((x) => change("watch-source-set", x.id, x.digest, "source", x.source, `Change source ${x.id}`))}${add("watch-source-set", "source", SOURCE_PLACEHOLDER, "Add a source")}` });
}

/** `p-wwl-viewer`: on a viewer's page, what is theirs to read and what is an operator's. */
export function watchViewer(view) {
  if (view.role === "operator") return null;
  return cardHtml({ title: "As a viewer", body: html`<p class="wf-say"><span>${ui.icon("eye", { size: "sm" })} <b>Viewer.</b> ${WATCH_WORDS.viewer}</span></p><ul class="wf-next"><li>${ui.icon("done", { size: "sm" })}<span><b>Stays</b><small>${WATCH_WORDS.stays}</small></span></li><li>${ui.icon("slot-held", { size: "sm" })}<span><b>Held back</b><small>${WATCH_WORDS.held}</small></span></li></ul>` });
}

// ---- /automation/watch/board ---------------------------------------------------------------------------------------------

/** Dollars as a decision costs them: two places, and every place a call of a hundredth of a cent needs, never an exponent. */
const usd = (n) => (!(Number.isFinite(n) && n >= 0) ? null : n === 0 || n >= 0.01 ? `$${n.toFixed(2)}` : `$${n.toFixed(8).replace(/0+$/, "")}`);
/** A duration in the card's words: "10 minutes", "6h". */
const spanText = (ms) => (!Number.isSafeInteger(ms) ? null : ms % 3600000 === 0 ? plural(ms / 3600000, "hour") : ms % 60000 === 0 ? plural(ms / 60000, "minute") : ageText(ms));

/** One line of a finding's story, from a trace entry as the public projection has it. */
/** The run an admit entry names: the worker writes `<run>:admit`, where a finding's own `runId` is the last run's alone. */
const admittedRun = (entry) => (typeof entry?.id === "string" && entry.id.endsWith(":admit") ? entry.id.slice(0, -":admit".length) : null);

function storyLine(entry, { finding, rule }) {
  const at = instant(entry.at);
  const line = (icon, words) => ({ at, icon, words });
  if (entry.kind === "stream") return line("shield", entry.signature === "pull" ? html`${entry.source ?? "its source"} was read, as its pull says` : html`${entry.source ?? "its source"} sent it, and its signature holds`);
  if (entry.kind === "rule" && entry.checks) {
    const asks = Number.isSafeInteger(rule?.minCount) ? `, it asks ${num(rule.minCount)}` : "";
    const window = spanText(rule?.windowMs);
    const after = entry.checks.cooldown === "active" ? "In a cooldown, so it is held back" : entry.checks.cap === "refused" ? "Over its cap, so it is held back" : "No cooldown";
    return line("done", `The rule matched: ${plural(count(finding?.count), "event")}${window ? ` in ${window}` : ""}${asks}. ${after}`);
  }
  // Each admit names its own run: the decision's job and the investigation's are two, and the finding keeps the last one's id.
  const run = admittedRun(entry);
  if (entry.kind === "rule" && entry.status === "investigate") return line("bolt", html`It started ${rule?.flow ?? "its flow"}, read-only${run ? html`, in <span class="code">${run}</span>` : null}`);
  if (entry.kind === "rule" && entry.status === "decision") return line("bolt", html`It asked its decision model${run ? html`, in <span class="code">${run}</span>` : null}`);
  if (entry.kind === "rule" && entry.status === "trace-trimmed") return line("clock", `${plural(count(entry.count), "older entry", "older entries")} of its story are no longer kept`);
  if (entry.kind === "decide") {
    if (entry.status === "decide-unanswered") return line("attention", "The decision model gave no answer, so it files an issue");
    if (entry.status === "decide-refused") return line("attention", "The decision was refused before a model answered, so it files an issue");
    if (ACTION_WORDS[entry.action]) return line("spend", html`${entry.model ?? "Its decision model"} decided <b>${ACTION_WORDS[entry.action]}</b>${Number.isFinite(entry.confidence) ? `, sure ${entry.confidence.toFixed(2)}` : ""}${usd(entry.costUsd) ? `, for ${usd(entry.costUsd)}` : ""}${entry.billed ? ", billed by the provider" : ""}`);
    return null;
  }
  if (entry.kind === "query") return line("info", entry.status === "failed" ? "A reviewed query failed" : `It asked a reviewed query${Number.isSafeInteger(entry.rows) ? `: ${plural(entry.rows, "row")}` : ""}`);
  if (entry.kind === "board" && entry.status) return line("attention", entry.status === "watch-board-oversize" ? "The board it proposed was too big, so it was refused" : "The board it proposed was not a board, so it was refused");
  return null;
}

/** How a finding ended, where its story holds no line for it. */
function endLine(finding, proposed) {
  const run = typeof finding?.runId === "string" ? finding.runId : null;
  switch (finding?.status) {
    case "completed": return { at: null, icon: "done", words: html`${run ? html`<span class="code">${run}</span> completed` : "Its job completed"}${proposed ? ", and proposed a board" : ""}` };
    case "failed": return { at: null, icon: "failed", words: html`${run ? html`<span class="code">${run}</span> failed` : "Its job failed"}` };
    case "ignored": return { at: null, icon: "done", words: "It was ignored, so nothing more" };
    case "issue": return { at: null, icon: "done", words: "Its issue was opened or updated" };
    case "issue-uncertain": return { at: null, icon: "attention", words: "Whether its issue was filed is not known: the forge did not answer" };
    case "refused": return { at: null, icon: "refused", words: finding.reason === "automation-off" ? "Nothing started: its automation was switched off" : "Refused: its rule changed while it ran" };
    default: return null;
  }
}

/** The probabilities a decision gave each option, beside the one each acts from, as the rule's file has them. */
function sureHtml(finding, trace, rule) {
  const decided = rows(trace).map(publicWatchTrace).find((e) => e.kind === "decide" && e.probabilities) ?? null;
  const probabilities = decided?.probabilities ?? finding?.decision?.probabilities ?? null;
  if (!probabilities) return null;
  const options = Object.keys(ACTION_WORDS).filter((o) => Number.isFinite(probabilities[o]));
  const chosen = decided?.action ?? finding?.decision?.action ?? null;
  const acts = rule?.decide?.act ?? {};
  const cells = options.map((o) => html`<tr><td>${o === chosen ? html`<b>${ACTION_WORDS[o]}</b>` : ACTION_WORDS[o]}</td><td class="num">${probabilities[o].toFixed(2)}</td><td class="num">${Number.isFinite(acts[o]) ? acts[o].toFixed(2) : o === "file_issue" ? "when no other does" : "not known"}</td></tr>`);
  return html`<details class="wf-fold" open><summary>${ui.icon("chev-r", { size: "sm" })}<b>How sure it was</b><span>${plural(options.length, "option")} a person wrote</span></summary><div class="wf-fold__b"><div class="wt-wrap"><table class="wt"><thead><tr><th scope="col">Option</th><th scope="col" class="num">Probability</th><th scope="col" class="num">Acts from</th></tr></thead><tbody>${cells}</tbody></table></div></div></details>`;
}

/** A value of the private trace as one line of text: `key: value · key: value` for a flat record, else its JSON. */
function lineText(value) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && !Array.isArray(value) && Object.values(value).every((v) => v === null || ["string", "number", "boolean"].includes(typeof v))) return Object.entries(value).map(([k, v]) => `${k}: ${v}`).join(" · ");
  try { return JSON.stringify(value); } catch { return "This entry could not be read."; }
}

/** The operator's evidence: samples with secrets taken out, what the decision model saw, what the job asked, and the download. */
function evidenceHtml(view, data) {
  if (view.role !== "operator" || !view.query?.finding) return null;
  const samples = rows(data.finding?.samples).filter((s) => typeof s === "string");
  const saw = rows(data.trace).find((e) => e?.kind === "decide" && e.state !== undefined) ?? null;
  const asked = rows(data.trace).filter((e) => e?.kind === "query" && e.query !== undefined);
  const answered = rows(data.trace).filter((e) => e?.kind === "decide" && typeof e.responseId === "string");
  const block = (label, text) => html`<pre class="sk-yaml" aria-label="${label}"><code>${text}</code></pre>`;
  return html`<details class="wf-fold" open><summary>${ui.icon("chev-r", { size: "sm" })}<b>Evidence</b><span>operators only</span></summary><div class="wf-fold__b"><h4 class="wf-h4">Samples, with secrets taken out</h4>${samples.length ? samples.map((s) => block("A sample", s)) : html`<p>None was kept.</p>`}${saw ? html`<h4 class="wf-h4">What the decision model saw</h4>${block("Its fields", lineText(saw.state))}` : null}${asked.length ? html`<h4 class="wf-h4">What the job asked</h4>${asked.map((e) => block("Its query", `${lineText(e.query)}${Number.isSafeInteger(e.rows) ? `, ${plural(e.rows, "row")}` : ""}`))}` : null}${answered.length ? html`<h4 class="wf-h4">The provider's id for its answer</h4>${answered.map((e) => block("Its response id", e.responseId))}` : null}<div class="tk__acts">${ui.btn({ label: "Download as JSON", href: `/api/watch-trace?finding=${encodeURIComponent(view.query.finding)}`, kind: "sm", icon: "folder" })}</div><p class="wf-sys__l">${WATCH_WORDS.evidence}</p></div></details>`;
}

/** `p-wwl-finding`: one finding opened: its story, how sure its decision was, and its evidence for an operator. */
export function watchFinding(view) {
  const data = view.data?.watch;
  if (unavailable(data) || !view.query?.finding) return null;
  const f = data.finding;
  const rule = ruleOf(data, view.query.rule);
  if (!f && data.elsewhere !== undefined) return cardHtml({ title: "This finding is another rule's", body: html`<p class="wf-say"><span>It is not one of ${rule?.name ?? view.query.rule}'s findings.${data.elsewhere ? html` <a class="link" href="${boardHref(data.elsewhere, view.query.finding)}">Open it under ${data.elsewhere}'s board</a>.` : null}</span></p>` });
  if (!f) return cardHtml({ title: "This finding is not kept", body: html`<p class="wf-say"><span>Findings are kept 7 days. <a class="link" href="${watchHref(view.query.rule)}">The rule's findings</a> lists those there are.</span></p>` });
  const at = instant(f.createdAt);
  const trace = rows(data.trace).map(publicWatchTrace);
  // The receiver writes a stream entry and a rule entry for each delivery of the fingerprint, also for one its cooldown or its cap
  // held back after the window (receiver/src/watch.mjs): the first pair is the story's, and each later one is counted by what the
  // rule made of it, so a delivery held back is never told as one that joined the finding.
  let streamed = false; let ruled = false;
  const lines = [];
  const later = { held: 0, suppressed: 0, capped: 0 };
  for (const e of trace) {
    if (e.kind === "rule" && e.checks && ruled) { if (Object.hasOwn(later, e.status)) later[e.status] += 1; continue; }
    if (e.kind === "stream" && streamed) continue;
    const l = storyLine(e, { finding: f, rule });
    if (e.kind === "stream") streamed = true;
    if (e.kind === "rule" && e.checks) ruled = true;
    if (l) lines.push(l);
  }
  const were = (n) => (n === 1 ? "was" : "were");
  const more = [
    later.held ? `${plural(later.held, "more delivery", "more deliveries")} joined it before its window ended` : null,
    later.suppressed ? `${plural(later.suppressed, "later delivery", "later deliveries")} of it ${were(later.suppressed)} held back by its cooldown` : null,
    later.capped ? `${plural(later.capped, "later delivery", "later deliveries")} of it ${were(later.capped)} held back by its cap` : null,
  ].filter(Boolean).map((words) => ({ at: null, icon: "rerun", words }));
  lines.splice(Math.min(2, lines.length), 0, ...more);
  const proposed = rows(data.board?.proposals).some((p) => p?.runId === f.id);
  const ended = endLine(f, proposed);
  if (ended) lines.push(ended);
  const story = lines.length ? html`<ol class="wf-act">${lines.map((l) => html`<li><span class="wf-act__t">${l.at ? clockHtml(l.at, view.now) : null}</span>${ui.icon(l.icon, { size: "sm" })}<span>${l.words}</span></li>`)}</ol>` : html`<p class="wf-say"><span>Its story is not kept.</span></p>`;
  return cardHtml({ title: nameOf(data, f), sub: html`a finding of ${rule?.name ?? view.query.rule}${at ? html`, at ${clockHtml(at, view.now)}` : null}`, body: html`${story}${sureHtml(f, data.trace, rule)}${evidenceHtml(view, data)}` });
}

/** One block of a board, inert data drawn in the card's six shapes. Every value is escaped; a line is fixed SVG from numbers. */
function blockHtml(b) {
  const trace = html`<small>Trace ${b.traceId ?? "not known"}</small>`;
  const title = b.title ? html`<h3>${b.title}</h3>` : null;
  if (b.type === "number") return html`<article class="wwb__b">${title}<p class="wwb__n">${Number.isFinite(b.value) ? num(b.value) : "?"}${b.unit ? html` <span>${b.unit}</span>` : null}</p>${trace}</article>`;
  if (b.type === "note") return html`<article class="wwb__b">${title}<p>${b.text ?? ""}</p>${trace}</article>`;
  if (b.type === "hypotheses") return html`<article class="wwb__b">${title}<ul>${rows(b.items).map((v) => html`<li>${v}</li>`)}</ul>${trace}</article>`;
  if (b.type === "timeline") return html`<article class="wwb__b wwb__b--wide">${title}<ol>${rows(b.items).map((v) => html`<li>${timelineAt(v?.at)} ${v?.text ?? ""}</li>`)}</ol>${trace}</article>`;
  if (b.type === "table") return html`<article class="wwb__b wwb__b--wide">${title}<div class="wt-wrap"><table class="wt"><thead><tr>${rows(b.columns).map((c, i) => html`<th scope="col"${numeric(b, i) ? html` class="num"` : null}>${c}</th>`)}</tr></thead><tbody>${rows(b.rows).map((r) => html`<tr>${rows(r).map((v, i) => html`<td${numeric(b, i) ? html` class="num"` : null}>${v === null ? "" : String(v)}</td>`)}</tr>`)}</tbody></table></div>${trace}</article>`;
  if (b.type === "line") return html`<article class="wwb__b wwb__b--wide">${title}${lineChart(b)}${trace}</article>`;
  return null;
}
const numeric = (b, i) => rows(b.rows).length > 0 && rows(b.rows).every((r) => typeof r?.[i] === "number");
/** A timeline item's time as every clock on the page is drawn (the reader's zone, by the script), or its words where it is no time. */
const timelineAt = (at) => { const ms = Date.parse(at); return Number.isFinite(ms) ? clockHtml(ms, ms) : String(at ?? ""); };

/** A line block: the card's chart, a polyline in a 300 by 84 box over a baseline, its first and last point and its top under it. */
function lineChart(b) {
  const points = rows(b.points).filter((p) => typeof p?.y === "number" && Number.isFinite(p.y));
  if (!points.length) return html`<p>No points.</p>`;
  const max = Math.max(...points.map((p) => p.y));
  const min = Math.min(0, ...points.map((p) => p.y));
  const span = max - min || 1;
  const x = (i) => ui.svgNum(6 + i * 288 / Math.max(1, points.length - 1), 0, 300);
  const y = (v) => ui.svgNum(78 - (v - min) * 70 / span, 0, 84);
  // A line holds one series and no unit field: where its title ends in a rate ("Timeouts a minute"), the top keeps it, as the card's
  // axis says "at most 22 a minute"; any other title's top is the number alone.
  const rate = / ((?:a|per) (?:second|minute|hour|day))$/i.exec(b.title ?? "")?.[1] ?? null;
  const top = `at most ${num(max)}${rate === null ? "" : ` ${rate.toLowerCase()}`}`;
  const label = `${b.title ?? "A line"}, from ${points[0].x} to ${points.at(-1).x}: ${num(min)} to ${num(max)} at most, and ${num(points.at(-1).y)} at the end`;
  return html`<svg class="wwb-line" viewBox="0 0 300 84" preserveAspectRatio="none" role="img" aria-label="${label}"><line x1="0" x2="300" y1="80" y2="80"></line><polyline points="${points.map((p, i) => `${x(i)},${y(p.y)}`).join(" ")}"></polyline></svg><p class="wwb__ax"><span>${String(points[0].x)}</span><span>${top}</span><span>${String(points.at(-1).x)}</span></p>`;
}

/** A board's blocks, in the card's grid. */
export const boardBlocksHtml = (blocks) => html`<div class="wwb">${rows(blocks).map(blockHtml)}</div>`;

/** The board's buttons, an operator's on a console that takes changes: adopt the newest proposal, freeze, go back, clear. */
function boardActs(view, board) {
  if (!canAct(view) || !board) return null;
  const rule = view.query.rule;
  const form = (action, label, { kind = ["sm"], icon = null, version, proposalId } = {}) => ui.actForm({ action, label, kind, icon, hidden: [["rule", rule], ["expectedVersion", board.version, "int"], ...(version !== undefined ? [["version", version, "int"]] : []), ...(proposalId ? [["proposalId", proposalId]] : [])] });
  const proposals = rows(board.proposals);
  const newest = proposals.at(-1) ?? null;
  const older = rows(board.versions).map((v) => v.version).filter((v) => Number.isSafeInteger(v) && v !== board.version).sort((a, b) => b - a);
  const main = html`<div class="tk__acts">${!board.frozen && newest ? form("board-adopt", "Preview adoption", { kind: ["sm", "primary"], icon: "eye", proposalId: newest.id }) : null}${form(board.frozen ? "board-unfreeze" : "board-freeze", board.frozen ? "Unfreeze the board" : "Freeze the board", { icon: "slot-held" })}${older.length ? form("board-revert", `Back to version ${older[0]}`, { kind: ["sm", "ghost"], icon: "rerun", version: older[0] }) : null}${rows(board.blocks).length || proposals.length ? form("board-clear", "Clear the board", { kind: ["sm", "ghost"] }) : null}</div>`;
  const rest = older.slice(1);
  const others = proposals.slice(0, -1).reverse();
  const fold = rest.length || (!board.frozen && others.length) ? html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>Older versions and proposals</b><span>${[rest.length ? plural(rest.length, "version") : null, !board.frozen && others.length ? plural(others.length, "proposal") : null].filter(Boolean).join(", ")}</span></summary><div class="wf-fold__b"><div class="tk__acts">${rest.map((v) => form("board-revert", `Back to version ${v}`, { kind: ["sm", "ghost"], icon: "rerun", version: v }))}${board.frozen ? null : others.map((p) => form("board-adopt", `Preview the proposal of ${shortId(p.runId ?? p.id)}`, { proposalId: p.id }))}</div></div></details>` : null;
  return html`${main}${fold}`;
}
/** A finding's id as a page names it: a store's id is a hash, so its first eight characters; a shorter one whole. */
const shortId = (id) => (typeof id !== "string" ? "a job" : id.length > 12 ? id.slice(0, 8) : id);

/** `p-wwl-board`: the rule's board, its version, what waits to be adopted, its blocks for an operator and its buttons. */
export function watchBoard(view) {
  const data = view.data?.watch;
  if (unavailable(data)) return cardHtml({ title: "Its board", body: tiles(unavailableTile(data)) });
  const board = data.board;
  const s = publicBoardSummary(board);
  const rule = ruleOf(data, view.query.rule);
  const name = rule?.name ?? view.query.rule;
  const sub = s.version === 0 ? "nothing adopted yet" : `version ${s.version}${s.frozen ? ", frozen" : ""}. Who adopted it is in the audit log`;
  const end = html`<a class="link" href="${watchHref(view.query.rule)}">All findings</a>`;
  const operator = view.role === "operator";
  const newest = operator ? rows(board?.proposals).at(-1) : null;
  const say = operator
    ? newest ? html`<p class="wf-say"><span>${newest.runId === view.query.finding ? "The job on this finding" : `The job on finding ${shortId(newest.runId)}`} proposed a board of ${plural(rows(newest.blocks).length, "block")}. ${WATCH_WORDS.adoptOnly}</span></p>` : null
    : html`<p class="wf-say"><span>${plural(s.blockCount, "block")}, ${plural(s.proposalCount, "proposal")} and ${plural(s.versionCount, "version")} kept. The board's own values and words are an operator's.</span></p>`;
  const frozen = s.frozen ? html`<p class="wf-say"><span><b>Frozen.</b> ${WATCH_WORDS.frozen}</span></p>` : null;
  const blocks = operator && rows(board?.blocks).length ? boardBlocksHtml(board.blocks) : s.blockCount === 0 ? html`<p class="wf-say"><span>${WATCH_WORDS.noBoard}</span></p>` : null;
  return cardHtml({ title: `${name}'s board`, sub, end, body: html`${say}${frozen}${boardActs(view, operator ? board : null)}${blocks}` });
}

/** What the issue says it is now, from the mapping the worker keeps. */
const ISSUE_NOW = Object.freeze({ pending: "being opened: whether the forge has it is not known yet", mapped: "open", closed: "closed after its quiet time; the next event opens it again" });

/**
 * When the issue closes by itself: after the quiet time it was opened with, which the worker keeps on its mapping, and only while
 * the rule's file still asks the same, since the sweep closes it only then (`makeWatchClosePolicy`). Without a mapping read, the
 * file's own.
 */
function closesText(issue, rule) {
  const kept = issue ? issue.closeAfterMs : rule.issue?.closeAfterMs ?? null;
  if (!kept) return "never by itself: no quiet time was set when it opened";
  if (issue && rule.issue?.closeAfterMs !== kept) return `not by itself: it opened with ${spanText(kept)} of quiet, and its rule asks ${rule.issue?.closeAfterMs ? spanText(rule.issue.closeAfterMs) : "none"} now`;
  return `after ${spanText(kept)} with no new event`;
}

/** How the rule's last close went, where it did not simply close. */
function closeOutcome(rule, data) {
  const s = rule?.summary ?? {};
  const forge = FORGE_LABELS[rule?.issue?.kind] ?? "The forge";
  if (s.lastIssueStatus === "uncertain") return tiles(tile("fix", WATCH_WORDS.uncertainTitle, `Uncertain: ${forge} did not answer while the worker closed it. Look at ${rule?.issue?.repo ?? "its repository"}. The next finding opens or updates the same issue.`));
  if (s.lastIssueStatus === "active" && s.lastIssueReason === "watch-issue-close-raced") return html`<p class="wf-say"><span><b>It opened again at once.</b> An event came in while it closed, so it is open, as it should be.</span></p>`;
  if (s.lastIssueStatus === "suppressed" && s.lastIssueReason === "watch-issue-close-policy-changed") return html`<p class="wf-say"><span><b>Not closed.</b> Its rule's quiet time changed since it opened, so it stays open until a person closes it.</span></p>`;
  return null;
}

/** `p-wwl-issue`: the issue a finding keeps: its number, what it says, when it last heard, when it closes, and how. */
export function watchIssue(view) {
  const data = view.data?.watch;
  if (unavailable(data)) return null;
  const rule = ruleOf(data, view.query.rule);
  const forms = fileFormsOf(view);
  const end = forms && rule && forms.watchRules?.some((x) => x.id === rule.id) ? html`<a class="link" href="${`${watchHref(rule.id)}${formAnchor("rule", rule.id)}`}">Change when it closes</a>` : null;
  const rules = html`<ul class="wf-next"><li>${ui.icon("rerun", { size: "sm" })}<span><b>One issue a finding, however often it comes back</b><small>its count and severity are updated. It holds no sample and no field of the finding</small></span></li><li>${ui.icon("clock", { size: "sm" })}<span><b>Busy is not quiet</b><small>events held back by the cooldown still count as activity</small></span></li><li>${ui.icon("attention", { size: "sm" })}<span><b>If one arrives while it closes</b><small>it opens again at once, and the page says so</small></span></li><li>${ui.icon("slot-held", { size: "sm" })}<span><b>At most ${num(WATCH_ISSUES_PER_SOURCE_MAX)} issues a source</b><small>a new one past that is refused; those there still update</small></span></li></ul>`;
  if (!rule?.issue) return cardHtml({ title: WATCH_WORDS.issue, body: html`<p class="wf-say"><span>This rule keeps no issue: a finding that is looked into, or ignored, has none.</span></p>` });
  const finding = [data.finding, ...rows(data.findings)].find((f) => f?.id === data.issueFinding) ?? null;
  if (!finding) return cardHtml({ title: WATCH_WORDS.issue, end, body: html`<p class="wf-say"><span>No finding of this rule keeps an issue yet: one that files an issue keeps it in ${rule.issue.repo}.</span></p>${closeOutcome(rule, data)}${rules}` });
  const issue = data.issues?.[finding.fingerprint] ?? null;
  const at = instant(finding.createdAt);
  const link = issueLinkHtml(view, rule, issue);
  const props = [
    ["Issue", link ?? "its number is not kept"],
    ["Says", `${finding.severity ?? "unknown"}, ${plural(count(finding.count), "event")}: the latest count`],
    ["Last event", issue?.lastEventAt ? html`<span>${clockHtml(issue.lastEventAt, view.now)}, held back or admitted</span>` : "not known"],
    ["Closes", closesText(issue, rule)],
    ["Now", issue && ISSUE_NOW[issue.state] ? ISSUE_NOW[issue.state] : "not known"],
  ];
  return cardHtml({ title: WATCH_WORDS.issue, sub: html`${nameOf(data, finding)}${at ? html`, at ${clockHtml(at, view.now)}` : null}`, end, body: html`<dl class="wf-props">${props.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>${closeOutcome(rule, data)}${rules}` });
}

/** A decision model as the card names it: its own name, then the plan or key it runs on ("jev-1.13, on OpenRouter"). */
const modelText = (ref) => { const [provider, ...rest] = ref.split("/"); return rest.length ? `${rest.at(-1)}, on ${providerPlanOrKey(provider) ?? provider}` : ref; };

/** `p-wwl-models`: the decisions of the findings kept here, by model: what they chose, what they cost, and how many recorded none. */
export function watchModels(view) {
  const data = view.data?.watch;
  if (unavailable(data)) return null;
  const models = decisionTotals(data.findings);
  if (!models.length) return cardHtml({ title: WATCH_WORDS.models, body: html`<p class="wf-say"><span>No decision is kept: this rule asks no decision model, or none decided in the 7 days findings are kept.</span></p>` });
  return cardHtml({ title: WATCH_WORDS.models, body: html`${models.map((m) => html`<dl class="wf-props"><div><dt>Model</dt><dd><span title="${m.model}">${modelText(m.model)}</span></dd></div><div><dt>Decisions</dt><dd>${num(m.count)}</dd></div><div><dt>They chose</dt><dd>investigate ${num(m.investigate)}, an issue ${num(m.file_issue)}, ignore ${num(m.ignore)}</dd></div><div><dt>Known spend</dt><dd>${usd(m.costUsd) ?? "$0.00"}</dd></div><div><dt>No cost recorded</dt><dd>${num(m.unpriced)} of the ${num(m.count)}</dd></div></dl>`)}${note(WATCH_WORDS.modelsFloor)}` });
}

export async function getWatchTrace(ctx) {
  const parsed = parseWatchQuery(ctx.searchParams, { evidence: true });
  if (parsed.refusal) return ctx.json(400, { error: parsed.refusal });
  const store = ctx.deps.pageDeps?.watch;
  if (!store) return ctx.json(503, { error: "the watch store is unavailable" });
  try {
    const finding = await store.readFinding(parsed.query.finding, { private: true });
    if (!finding) return ctx.json(404, { error: "the finding is not retained" });
    const trace = await store.readTrace(parsed.query.finding, { private: true });
    return ctx.json(200, { finding, trace });
  } catch {
    return ctx.json(503, { error: "the watch store could not be read" });
  }
}
