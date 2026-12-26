/**
 * Automations > Map (issue #1359, the WorkFlowsMap card): which automation starts which skill, what each skill calls or
 * chained to, and what nothing reaches, as a map and as a list. It was Spend's Flows map (`/spend/flows`, which answers with
 * this page now) and draws the same graph model (`buildGraphModel`, normalised by `normalizeModel`) in the design system's own
 * marks (`.fmap` in bundle.css): a group a forge, a folder or a set of a starter's or the deployment's own skills, a pill a
 * rule, a box a skill whose outline is its state, and a line a kind of fact.
 *
 * READ-ONLY. It acts on nothing: a chip is a link to the same page with that rule selected, the list is the same in words
 * and needs no script, and the script adds only zoom, drag and Escape. A viewer and an agent token read what they read on
 * the Flows map before: whole folder paths are an operator's, on the address's say (`paths=full`), and no task text is in
 * the model.
 *
 * ONE WINDOW. Runs and money are both the last 30 days of run records (`GRAPH_LIMITS.windowDays`), the window the chains are
 * read from: the Flows map drew Spend's range beside them, two windows on one chip.
 *
 * WHERE THE GEOMETRY COMES FROM. The card's own: a 716 wide map, rows of 48 with chips of 38, four columns (what starts,
 * the skill it starts, what that one calls or chained to, and what that one calls), groups stacked with 12 between them.
 * Every size is an attribute of the SVG, so the map keeps its size and scrolls inside its card on a phone; the stylesheet
 * gives its colours and strokes.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { normalizeModel } from "../../graph-slice.mjs";
import { clipColumns, drawnColumns } from "../../text-fit.mjs";
import { fmtCost } from "../../panel.mjs";
import { FORGE_LABELS, OUTCOME_WORD_OF } from "../../words.mjs";
import { dayText, timeWords } from "../when.mjs";
import { exactTimeHtml, RUN_ID_RE, shownPath, timeHtml } from "./common.mjs";
import { cronWords } from "./automation.mjs";

/** The page's words, in one place: the ledger and the docs name them. */
export const MAP_WORDS = Object.freeze({
  title: "Automations",
  crumb: "Map",
  sub: "Which rule starts which skill, what each skill calls, and what nothing reaches.",
  map: "What starts what",
  fullPaths: "Show full paths",
  folderNames: "Show folder names",
  view: "View",
  mapAria: "The map. It scrolls inside its card",
  svgAria: "What starts which skill, and what each skill calls. The List view says the same in words.",
  key: "Key",
  nothingSelected: "Nothing selected",
  selectSays: "Select a chip to see its schedule, its skill, its runs and what it chained to. Until then no line is blue.",
  selectListSays: "Select a rule to see its schedule, its skill, its runs and what it chained to.",
  selected: "selected",
  find: "What the map finds",
  findNone: "Nothing to warn of: every rule's skill was found, and every skill is reached.",
  not: "Not on the map",
  notResidents: "Always on, and learning",
  notResidentsSays: "they run no skill of a repository",
  listNote: "The same in words, with no script.",
  missing: "No triggers file found",
  missingSays: "The map has nothing to draw. Settings says where the file should be.",
  invalid: "The triggers file does not load",
  invalidSays: "Nothing is drawn until it loads, rather than a part that looks whole.",
  unread: "The map could not be read",
  empty: "No rule to draw",
  emptySays: "The triggers file holds no rule yet, so nothing starts a skill.",
  partsUnread: "Part of what the map reads could not be read",
  partsUnreadSays: "runs, money or a next start may be missing here. Reload to try again.",
  recordsUnread: "The run records could not be read",
  recordsUnreadSays: "so no rule's runs, last outcome or money is known here, never none. Reload to try again.",
  viewer: "As a viewer",
  viewerSays: "The map is the same for you.",
  stays: "the whole map and its list, with run counts, what was paid, and the chip you select",
  held: "full folder paths; the button to the automation opens its page without Edit",
  agentSays: "The map is drawn from what an agent token may read.",
  agentStays: "each rule's number, its runs and what it paid, the skills with their states and warnings, the lines between them, and a name of one plain word",
  agentHeld: "each rule's labels, phrase and actions, a name with a space or another sign in it, and every folder's path, as on Spend's Flows map before",
  open: "Open the automation",
  runs: "Its runs",
  spentRun: "Run that spent this one-shot",
});

/** The card's geometry: the map's width, a row's pitch, a chip's height, a group's head and foot, the gap between groups. */
const W = 716;
const ROW = 48;
const CHIP = 38;
const HEAD = 40;
const FOOT = 4;
const GAP = 12;
/** Room under a schedule's chip for its loop where the row under it is another rule's, or the group ends. */
const ARM = 16;
/** The four columns: what starts, the skill it starts, what that skill calls or chained to, and what that one calls. */
const COLS = Object.freeze([{ x: 12, w: 172 }, { x: 214, w: 152 }, { x: 394, w: 150 }, { x: 570, w: 134 }]);
/**
 * How wide a column of a chip's name and of its line under it is drawn on the system font the cards are drawn in. The
 * script fits each label to its chip again in the reader's own font (`FIT_JS`, the console's one label fitter), cutting it
 * with an ellipsis and keeping the whole in the chip's title, so a wider font is cut there and not run past its chip.
 */
const NAME_PX = 6.4;
const SUB_PX = 5.3;

const SKILL_KINDS = Object.freeze(["skill", "skill-missing", "skill-unverified", "skill-not-at-head"]);
const TIER_KINDS = Object.freeze(["injected", "overlay", "staged"]);
const CALL_KINDS = Object.freeze(["observed", "declared", "potential"]);
const WIRE_CLASS = Object.freeze({ config: "config", declared: "uses", observed: "seen", potential: "maybe" });

const card = ({ title, sub = null, end = null, body }) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</div>`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const nowOf = (v) => (Number.isFinite(v?.data?.insights?.nowMs) ? v.data.insights.nowMs : Number.isFinite(v?.now) ? v.now : 0);
const msOf = (value) => (Number.isFinite(value) ? value : typeof value === "string" && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null);
const isOperator = (v) => v?.role === "operator";
/** The days of run records the map's runs, money and chains are read from (`caps.windowDays`), or null. */
const daysOf = (norm) => (Number.isSafeInteger(norm?.caps?.windowDays) && norm.caps.windowDays > 0 ? norm.caps.windowDays : null);
/** "in 30 days", from the model's own window. */
const inWindow = (days) => (days === null ? "in the run records read" : `in ${days} days`);
/** The window in words, beside the map and the list, with the project the address narrows it to. */
export function windowWords(days, project = null) {
  const said = days === null ? "Runs and money of the run records read" : `Runs and money of the last ${days} days`;
  return project === null ? said : `${said}, of the project ${project}`;
}
const projectOf = (v) => (typeof v?.query?.project === "string" && v.query.project !== "" ? v.query.project : null);
const recordsUnreadOf = (v) => v?.data?.insights?.recordsUnread === true;
/** Whole folder paths: an operator's, while the address says so. */
export const mapFullPaths = (v) => isOperator(v) && v?.query?.paths === "full";

/** The map's address with `over` on the page's own query: its view, its selection and full paths, each only where given. */
function mapHref(v, over = {}) {
  const q = { view: v?.query?.view === "list" ? "list" : null, select: v?.query?.select ?? null, paths: v?.query?.paths === "full" ? "full" : null, project: projectOf(v), ...over };
  return hrefOf("automation-map", q);
}

/** A name cut to fit `cols` drawn columns, with the ellipsis inside them. */
const fit = (text, cols) => (drawnColumns(text) <= cols ? text : clipColumns(text, Math.max(1, cols - 1)));

// ---- what starts a rule, as a chip and a sentence say it ----------------------------------------------------------------

const WEEKDAYS = Object.freeze(["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"]);
const ACTION_SHORT = Object.freeze({ opened: "opened", open: "opened", created: "opened", synchronize: "updated", synchronized: "updated", update: "updated", updated: "updated", reopened: "reopened", reopen: "reopened", closed: "closed", close: "closed", labeled: "labelled", label_updated: "labelled", review_submitted: "reviewed", approved: "approved" });
const pad = (n) => String(n).padStart(2, "0");

/** A schedule's pattern as a chip says it: "every night 03:00", "Mondays 06:00", "weekdays 09:30"; any other as written. */
export function cronShort(pattern) {
  const fields = typeof pattern === "string" ? pattern.trim().split(/\s+/) : [];
  const [m, h, dom, mon, dow] = fields.length === 6 ? fields.slice(1) : fields;
  const plain = /^\d{1,2}$/.test(m ?? "") && /^\d{1,2}$/.test(h ?? "") && Number(m) < 60 && Number(h) < 24 && dom === "*" && mon === "*" && (fields.length === 5 || (fields.length === 6 && fields[0] === "0"));
  if (!plain) return typeof pattern === "string" ? pattern : "a schedule";
  const at = `${pad(h)}:${pad(m)}`;
  if (dow === "*") return `every ${Number(h) >= 20 || Number(h) < 6 ? "night" : "day"} ${at}`;
  if (/^[0-7]$/.test(dow)) return `${WEEKDAYS[Number(dow)]} ${at}`;
  if (dow === "1-5") return `weekdays ${at}`;
  return pattern;
}

/** What starts rule `n`, short, as its chip says it: "label pi:fix", "@pi in a comment", "#40 closes", "opened or updated". */
export function startsOn(n) {
  const m = n?.match ?? {};
  const either = (list, word) => (list.length <= 2 ? list.join(` ${word} `) : `${list.slice(0, -1).join(", ")} ${word} ${list.at(-1)}`);
  switch (n?.onType) {
    case "cron":
      return cronShort(n.pattern);
    case "label":
      return m.any ? `label ${either(m.any, "or")}` : m.all ? `labels ${either(m.all, "and")}` : m.none ? `a label, not ${either(m.none, "or")}` : "a label";
    case "comment":
      return `${m.phrase ?? "its phrase"} in a comment`;
    case "issue":
      return m.number ? `#${m.number} closes` : "an issue closes";
    case "pull_request": {
      const acts = [...new Set((m.action ?? []).map((a) => ACTION_SHORT[a] ?? a))];
      const said = acts.length > 0 ? either(acts, "or") : "changes";
      return m.number ? `#${m.number} ${said}` : said;
    }
    case "after_merge":
      return "a merge into the default branch";
    case "watch":
      return m.id ? `watch ${m.id}` : "a watch rule";
    default:
      return n?.label ?? "a rule";
  }
}

/** The same as a sentence's start, for the side card: a schedule said whole ("every Monday at 06:00 UTC"). */
function startsSaid(n) {
  if (n?.onType !== "cron") return startsOn(n);
  const said = cronWords(n.pattern, null);
  return said === null ? `on the schedule ${n.pattern ?? "not known"}` : `${said.charAt(0).toLowerCase()}${said.slice(1)}`;
}

/** How many runs one delivery starts, where it is more than one: "twice" on the chip, "2 runs a label" in the list. */
const timesWord = (n) => (Number.isSafeInteger(n?.replicas) && n.replicas > 1 ? (n.replicas === 2 ? "twice" : `${n.replicas} times`) : null);
const runsEach = (n) => (Number.isSafeInteger(n?.replicas) && n.replicas > 1 ? `${n.replicas} runs ${n.onType === "label" ? "a label" : n.onType === "comment" ? "a comment" : "each time"}` : null);

/** What a rule paid in the window, as a chip and the list say it. */
export function paidText(n, recordsUnread = false) {
  if (recordsUnread) return "paid not read";
  const cost = n?.cost;
  if (cost === null || cost === undefined) return n?.runs > 0 ? "paid not known" : "nothing paid";
  if (cost.class === "unknown") return "paid not known";
  if (cost.class === "metered" && cost.usd === 0 && !(cost.notional > 0)) return "nothing paid";
  return fmtCost(cost);
}

/** A run's outcome as the console says it. */
const outcomeWord = (outcome) => (typeof outcome === "string" ? OUTCOME_WORD_OF[outcome] ?? outcome : null);

/** When something happened, as a sentence says it ("3h ago", "Mon 06:02"). */
const agoText = (value, now) => {
  const ms = msOf(value);
  return ms === null ? null : timeWords("ago", ms, now, true) ?? null;
};

const DAY_MS = 24 * 3_600_000;
const DAY_NAMES = Object.freeze(["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]);
/** The day something happened, short enough for a chip's line: "today", "yesterday", "Monday" in the last week, else "6 Oct". */
function chipDay(value, now) {
  const ms = msOf(value);
  if (ms === null) return null;
  const days = Math.floor(now / DAY_MS) - Math.floor(ms / DAY_MS);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : days < 7 ? DAY_NAMES[new Date(ms).getUTCDay()] : dayText(ms, now);
}

// ---- the model's facts, read once ----------------------------------------------------------------------------------------

/** What a node's flags say, as warnings in words: `{ title, sub }` for What the map finds, `chip` for its title. */
const FLAG_WORDS = Object.freeze({
  "pr-spend-loop-risk": "it starts on opened and updated, so a skill that pushes can loop with another bot",
  unread: "its file could not be read, so nothing is known of it",
  "injected-ai-trigger": "its file lets other runs start it, which does nothing here: only a rule can",
  "charset-invalid": "no skill can have this name, so no commit can make it work",
  "no-skill": "its skill is in no place it can be",
});
const DOT_FLAGS = Object.freeze(["pr-spend-loop-risk", "unread", "injected-ai-trigger"]);

/** The model's facts the drawing needs, indexed once. */
function factsOf(norm) {
  const byId = new Map(norm.nodes.map((n) => [n.id, n]));
  const flags = new Map();
  for (const f of norm.flags) flags.set(f.nodeId, [...(flags.get(f.nodeId) ?? []), f.flag]);
  const out = new Map();
  const into = new Map();
  for (const e of norm.edges) {
    if (e.kind === "cron-rearm") continue;
    out.set(e.from, [...(out.get(e.from) ?? []), e]);
    into.set(e.to, [...(into.get(e.to) ?? []), e]);
  }
  // A skill inside a skill is drawn as the one that holds it: no rule can start it, and its holder is what a line reaches.
  const holders = new Map();
  for (const n of norm.nodes) {
    if (!n.isSub || typeof n.group !== "string") continue;
    const holder = norm.nodes.find((h) => h.folderKey === n.folderKey && h.name === n.group && !h.isSub);
    if (holder) holders.set(n.id, holder.id);
  }
  const drawnId = (id) => holders.get(id) ?? id;
  const subsOf = new Map();
  for (const [sub, holder] of holders) subsOf.set(holder, [...(subsOf.get(holder) ?? []), sub]);
  const startedBy = new Map();
  for (const e of norm.edges) if (e.kind === "config") startedBy.set(drawnId(e.to), [...(startedBy.get(drawnId(e.to)) ?? []), byId.get(e.from)].filter(Boolean));
  return { byId, flags: (id) => flags.get(id) ?? [], out: (id) => out.get(id) ?? [], into: (id) => into.get(id) ?? [], drawnId, subsOf: (id) => subsOf.get(id) ?? [], startedBy: (id) => startedBy.get(id) ?? [], isSub: (id) => holders.has(id) };
}

/** The skill rule `t` starts, by its config line, drawn as its holder, or null. */
const configTarget = (t, f) => {
  const e = f.out(t.id).find((x) => x.kind === "config");
  return e ? f.drawnId(e.to) : null;
};

/** A tier node's group key and what it is: a starter's or a run's own folder, the shared skills, or a staged package. */
function tierOf(n) {
  if (n.kind === "overlay") return { key: "tier:overlay", tier: "overlay", what: null };
  if (n.kind === "staged") return { key: `tier:staged:${n.package ?? ""}`, tier: "staged", what: n.package ?? "a package" };
  // `injected:<dir>:<name>`: the original id holds the folder, which stays on the server and is drawn by its last name.
  const name = n.name ?? "";
  const dir = n.id.slice("injected:".length, Math.max("injected:".length, n.id.length - name.length - 1));
  return { key: `tier:injected:${dir}`, tier: "injected", what: dir };
}

// ---- the groups, their rows and their chips ------------------------------------------------------------------------------

/** A group's title and the line at its right end, as the card words them. */
function groupWords(g, v) {
  const full = mapFullPaths(v);
  if (g.tier === "elsewhere") return { title: "Where is not said", sub: "this read holds no folder or forge for these" };
  if (g.tier === "overlay") return { title: "The shared skills", sub: "the deployment's own skills folder · only a rule starts these" };
  if (g.tier === "staged") return { title: `${g.what}'s skills`, sub: "a staged package · only a rule starts these" };
  if (g.tier === "injected") {
    // An agent token reads no folder's path, and this one would come from a node's id, which its copy keeps.
    if (v?.role === "agent") return { title: "A rule's own skills", sub: "only a rule starts these" };
    const last = String(g.what).split(/[\\/]/).filter(Boolean).pop() ?? g.what;
    return { title: `${last}'s own skills`, sub: `${full ? g.what : shownPath(g.what)} · only a rule starts these` };
  }
  const f = g.folder;
  if (f.kind === "forge") {
    const repos = f.repos.length > 0 ? ` · ran in ${f.repos.join(", ")}` : "";
    return { title: FORGE_LABELS[f.label] ?? f.label, sub: `not readable from this machine${repos}` };
  }
  const title = f.unreachable === "no-folder" ? "no folder" : full && typeof f.path === "string" ? f.path : f.label;
  if (f.unreachable === "no-folder") return { title, sub: g.triggers.every((t) => t.flow === null) ? "the worker does it itself" : "its rule names no folder" };
  if (f.unreachable === "not-enumerated") return { title, sub: "not read: past the 16 folders the map reads" };
  if (f.unreachable === "ls-tree-failed" || f.unreachable === "listing-unparseable") return { title, sub: "its skills could not be listed" };
  if (f.unreachable !== null) return { title, sub: "not readable from this machine" };
  const read = g.skills.filter((s) => s.kind === "skill" && !s.isSub);
  const inside = g.skills.filter((s) => s.isSub).length;
  return { title, sub: `newest commit ${String(f.head ?? "").slice(0, 7) || "not known"} · ${plural(read.length, "skill")}${inside > 0 ? `, and ${inside} inside ${read.length === 1 ? "it" : "one"}` : ""}` };
}

/** The groups, in the card's order: what this machine cannot read, then each folder read here, a tier's own after the first that starts one. */
function groupsOf(norm, f) {
  const groups = norm.folders.map((folder) => ({ key: folder.key, folder, tier: null, what: null, triggers: [], skills: [] }));
  const byKey = new Map(groups.map((g) => [g.key, g]));
  const calls = [];
  // A rule or a skill whose place this read does not hold (an agent token's copy holds none) is drawn in one group that says
  // so, never left off the map: the old map drew it in a bucket of its own too.
  const elsewhere = () => {
    if (!byKey.has("elsewhere")) {
      const g = { key: "elsewhere", folder: null, tier: "elsewhere", what: null, triggers: [], skills: [] };
      byKey.set("elsewhere", g);
      groups.push(g);
    }
    return byKey.get("elsewhere");
  };
  for (const n of norm.nodes) {
    if (n.kind === "trigger") (byKey.get(n.folderKey) ?? elsewhere()).triggers.push(n);
    else if (SKILL_KINDS.includes(n.kind)) (byKey.get(n.folderKey) ?? elsewhere()).skills.push(n);
    else if (TIER_KINDS.includes(n.kind)) {
      const t = tierOf(n);
      if (!byKey.has(t.key)) {
        const g = { key: t.key, folder: null, tier: t.tier, what: t.what, triggers: [], skills: [] };
        byKey.set(t.key, g);
        groups.push(g);
      }
      byKey.get(t.key).skills.push(n);
    }
    // A step's call to a skill not found here has no node: it is drawn as one, in its caller's group.
    if (Array.isArray(n.calls)) for (const c of n.calls) if (!c.found) calls.push({ id: `call:${n.id}:${c.name}`, kind: "call-unfound", name: c.name, steps: c.steps, from: n.id, folderKey: n.folderKey });
  }
  for (const c of calls) byKey.get(c.folderKey)?.skills.push(c);
  // In their order, and a spent one-shot after the rest: it starts nothing again, and the card draws it last.
  for (const g of groups) g.triggers.sort((a, b) => (a.disarmed !== null) - (b.disarmed !== null) || a.index - b.index);
  const first = (g) => (g.triggers.length > 0 ? g.triggers[0].index : Number.MAX_SAFE_INTEGER);
  const order = (a, b) => first(a) - first(b) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  // A group with nothing in it draws nothing: a folder of an agent token's copy, whose rules and skills it does not place.
  const drawn = groups.filter((g) => g.triggers.length > 0 || g.skills.length > 0);
  const far = drawn.filter((g) => g.folder !== null && (g.folder.kind === "forge" || g.folder.unreachable !== null)).sort(order);
  const here = drawn.filter((g) => g.folder !== null && g.folder.kind !== "forge" && g.folder.unreachable === null).sort(order);
  const tiers = drawn.filter((g) => g.tier !== null && g.tier !== "elsewhere").sort(order);
  const unplaced = drawn.filter((g) => g.tier === "elsewhere");
  const placed = [];
  const left = new Set(tiers);
  for (const g of [...far, ...here]) {
    placed.push(g);
    for (const t of g.triggers) {
      const target = configTarget(t, f);
      const tier = tiers.find((x) => left.has(x) && x.skills.some((s) => s.id === target));
      if (tier) {
        placed.push(tier);
        left.delete(tier);
      }
    }
  }
  return [...unplaced, ...placed, ...tiers.filter((g) => left.has(g))];
}

/** Each chip's place in its group: rules down the first column, what each starts beside it, and what that one calls after it. */
function placeGroup(g, f) {
  const cells = new Set();
  const at = new Map();
  const triggerRows = new Set();
  let rows = 0;
  const put = (id, row, col) => {
    cells.add(`${row},${col}`);
    at.set(id, { row, col });
    rows = Math.max(rows, row + 1);
  };
  const mine = new Set(g.skills.filter((s) => !f.isSub(s.id)).map((s) => s.id));
  const freeFrom = (row, col) => {
    let r = row;
    while (cells.has(`${r},${col}`)) r += 1;
    return r;
  };
  // What a drawn skill calls or chained to, in this group: the chains a run asked for first, then a step's calls, then guesses.
  const callsOf = (id) => {
    const own = [...f.out(id), ...f.subsOf(id).flatMap((sub) => f.out(sub))].filter((e) => CALL_KINDS.includes(e.kind)).sort((a, b) => CALL_KINDS.indexOf(a.kind) - CALL_KINDS.indexOf(b.kind));
    const unfound = g.skills.filter((s) => s.kind === "call-unfound" && s.from === id).map((s) => s.id);
    return [...new Set([...own.map((e) => f.drawnId(e.to)), ...unfound])].filter((to) => to !== id && mine.has(to));
  };
  // What a skill calls goes in the column after it, from its own row down, all of it before what those call: the card's order,
  // so a skill's guess and its chain stand side by side and a call between two of them is a short line down.
  const spread = (id) => {
    const from = at.get(id);
    const placed = [];
    for (const to of callsOf(id)) {
      if (at.has(to)) continue;
      const col = Math.min(from.col + 1, COLS.length - 1);
      put(to, freeFrom(from.row, col), col);
      placed.push(to);
    }
    for (const to of placed) spread(to);
  };
  for (const t of g.triggers) {
    const row = rows;
    put(t.id, row, 0);
    triggerRows.add(row);
    const target = configTarget(t, f);
    if (target !== null && mine.has(target) && !at.has(target)) {
      put(target, row, 1);
      spread(target);
    }
  }
  // What no rule here starts, the skills a rule elsewhere starts first, by that rule: in the first free place, never beside a
  // rule, where it would read as that rule's.
  const firstRule = (s) => Math.min(Number.MAX_SAFE_INTEGER, ...f.startedBy(s.id).map((t) => t.index));
  for (const s of [...g.skills].sort((a, b) => firstRule(a) - firstRule(b))) {
    if (at.has(s.id) || !mine.has(s.id)) continue;
    let row = 0;
    let col = null;
    while (col === null) {
      for (let c = 1; c < COLS.length && col === null; c++) if (!cells.has(`${row},${c}`) && !(c === 1 && triggerRows.has(row))) col = c;
      if (col === null) row += 1;
    }
    put(s.id, row, col);
    spread(s.id);
  }
  return { at, rows, triggerRows };
}

/** The kind of chip a node is drawn as (its `fmap__n--` class), and the words under its name. */
function chipOf(n, f, v, now, days) {
  const flags = f.flags(n.id);
  const subs = f.subsOf(n.id).length;
  if (n.kind === "call-unfound") return { kind: "far", sub: "not found here", title: `${f.byId.get(n.from)?.name ?? "a skill"}'s ${n.steps.length === 1 ? "step" : "steps"} ${n.steps.join(", ")} ${n.steps.length === 1 ? "uses" : "use"} ${n.name}, which is not found here`, name: n.name };
  const starters = f.startedBy(n.id);
  // Faint: every rule that starts it is spent or switched off.
  const spent = starters.length > 0 && starters.every((t) => t.disarmed !== null || t.off === true);
  if (TIER_KINDS.includes(n.kind)) {
    const dot = flags.includes("injected-ai-trigger");
    return { kind: "own", sub: dot ? "ai-trigger: no effect" : "read in its folder", dot, title: `${n.name}${dot ? `. A warning: ${FLAG_WORDS["injected-ai-trigger"]}` : ""}`, name: n.name };
  }
  const state = n.kind === "skill-unverified" ? ["unv", "not read here"] : n.kind === "skill-not-at-head" ? ["far", "not in that commit"] : n.kind === "skill-missing" ? ["bad", "missing"] : null;
  if (state !== null) {
    const invalid = n.kind === "skill-missing" && starters.some((t) => f.flags(t.id).includes("charset-invalid"));
    const sub = invalid ? "an invalid name" : state[1];
    const title = n.kind === "skill-not-at-head" ? `${n.name} is not in the newest commit${n.tiersUnknown.length > 0 ? `, and ${tiersWords(n.tiersUnknown)} could not be read from here` : ""}` : invalid ? `${n.name}: no skill can have this name, so no commit can make it work` : n.kind === "skill-missing" ? `${n.name} is in no place it can be` : `${n.name}: a forge's, or on another machine, so not read here`;
    return { kind: spent ? "spent" : state[0], sub, title, name: n.name };
  }
  // A skill read here.
  const dot = flags.includes("unread");
  const orphan = flags.includes("orphan");
  const ring = n.aiTrigger === true;
  const chained = f.into(n.id).filter((e) => e.kind === "observed");
  const used = f.into(n.id).filter((e) => e.kind === "declared");
  const count = chained.reduce((a, e) => a + (e.count ?? 0), 0);
  const last = chained.map((e) => msOf(e.lastEndedAt)).filter((x) => x !== null).sort((a, b) => b - a)[0] ?? null;
  const steps = used.map((e) => e.label).filter(Boolean);
  const holds = subs > 0 ? `holds ${subs}` : null;
  const sub = dot ? "could not be read" : orphan ? "nothing reaches it" : count > 0 ? `chained ${count}×${last !== null ? `, ${chipDay(last, now)}` : ""}` : steps.length > 0 ? [steps[0], holds].filter(Boolean).join("; ") : holds ?? (n.steps === null ? "declares no steps" : `declares ${plural(n.steps, "step")}`);
  const parts = [n.name];
  if (count > 0) parts.push(`${chainedFrom(chained, f)} chained to it ${count === 1 ? "once" : `${count} times`} ${inWindow(days)}${last !== null ? `, last ${agoText(last, now)}` : ""}`);
  if (used.length > 0) parts.push(used.map((e) => `${f.byId.get(e.from)?.name ?? "a skill"}'s ${e.label ?? "step"} uses it`).join(", and "));
  if (ring) parts.push("Other runs may start it");
  if (n.steps !== null) parts.push(`It declares ${plural(n.steps, "step")}`);
  if (subs > 0) parts.push(`It holds ${plural(subs, "skill")} of its own, which no rule can start`);
  if (dot) parts.push(`A warning: ${FLAG_WORDS.unread}`);
  if (orphan) parts.push("Nothing reaches it");
  return { kind: spent || orphan ? (orphan ? "orphan" : "spent") : "s", sub, dot, ring, inner: subs > 0, title: parts.join(". "), name: n.name };
}

/** Who chained to a skill, by the skills' names. */
const chainedFrom = (edges, f) => [...new Set(edges.map((e) => f.byId.get(e.from)?.name).filter(Boolean))].join(" and ") || "a run";

/** The tiers a skill could still be in, in words. */
const tiersWords = (tiers) => (tiers.some((t) => t.startsWith("overlay")) ? "the shared skills" : tiers.some((t) => t.startsWith("staged")) ? "the staged packages" : tiers.some((t) => t.startsWith("injected")) ? "its rule's own skills folder" : "a place");

/** A rule's chip: what starts it, its rule number with its runs and what it paid, and its warnings in its title. */
function ruleChipOf(t, f, days, recordsUnread) {
  const flags = f.flags(t.id);
  const dot = flags.includes("pr-spend-loop-risk");
  const number = t.index + 1;
  // Runs the records could not be read for are not known, never none.
  const runs = recordsUnread ? "runs not read" : plural(t.runs, "run");
  // What it paid stands on its chip where it paid something; nothing paid, or what is not known, is said in its title and the list.
  const paid = paidText(t, recordsUnread);
  const sub = t.disarmed !== null ? `once · spent${t.disarmed.jobId ? ` by ${t.disarmed.jobId}` : ""}` : t.once ? `once · rule ${number}, before it ran` : t.flow === null ? `rule ${number} · ${runs}, no skill` : `rule ${number} · ${runs}${["nothing paid", "paid not known", "paid not read"].includes(paid) ? "" : ` · ${paid}`}`;
  const times = timesWord(t);
  const text = `${startsOn(t)}${times ? `, ${times}` : ""}${t.off === true ? ", off" : ""}`;
  const name = automationName(t, t.index, () => `Rule ${number}`);
  const title = [`${name}${t.off === true ? ", off" : ""}`, `${runs} ${inWindow(days)}, ${["nothing paid", "paid not known", "paid not read"].includes(paid) ? paid : `${paid} paid`}`, ...(dot ? [`A warning: ${FLAG_WORDS["pr-spend-loop-risk"]}`] : []), ...(t.disarmed !== null ? ["Spent: a one-shot that has run"] : t.once ? ["Once: it starts one time, and is then spent"] : [])].join(". ");
  return { kind: t.disarmed !== null || t.off === true ? "t-spent" : "t", text, sub, dot, title };
}

/** One chip, as the card draws it: a pill for a rule, a box for a skill, its marks, its words. */
function chipSvg({ x, y, w, kind, text, sub, title, dot = false, ring = false, inner = false, href = null, current = false, pill = false }) {
  const tx = x + (ring ? 27 : 14);
  const room = w - (tx - x) - 10 - (dot ? 4 : 0);
  const name = fit(text, Math.floor(room / NAME_PX));
  const line = fit(sub, Math.floor((w - (tx - x) - 8) / SUB_PX));
  const body = html`<title>${title}</title>${inner ? html`<rect class="fmap__in" x="${x + 4}" y="${y + 4}" width="${w}" height="${CHIP}" rx="9"/>` : null}<rect x="${x}" y="${y}" width="${w}" height="${CHIP}" rx="${pill ? 19 : kind === "own" ? 0 : 9}"/>${kind === "own" ? html`<path class="fmap__sp" d="M${x + 6} ${y} v${CHIP}"/>` : null}${ring ? html`<circle class="fmap__ring" cx="${x + 15}" cy="${y + 19}" r="5"/>` : null}<text class="b" x="${tx}" y="${y + 17}">${name}</text><text class="s" x="${tx}" y="${y + 31}">${line}</text>${dot ? html`<circle class="fmap__dot" cx="${x + w - 9}" cy="${y + 6}" r="5"/>` : null}`;
  return href !== null
    ? html`<a href="${href}" class="fmap__n fmap__n--${kind}"${current ? html` aria-current="true"` : null}>${body}</a>`
    : html`<g class="fmap__n fmap__n--${kind}" tabindex="0" role="img" aria-label="${title}">${body}</g>`;
}

/** A line between two chips: across columns a curve from one's right to the other's left, in one column straight down. */
function wireSvg(a, b, kind, on) {
  const cls = `fmap__w fmap__w--${kind}${on ? " is-on" : ""}`;
  if (b.col > a.col) {
    const x1 = a.x + a.w;
    const y1 = a.y + CHIP / 2;
    const x2 = b.x;
    const y2 = b.y + CHIP / 2;
    const mx = Math.round((x1 + x2) / 2);
    return html`<path class="${cls}" d="M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2 - 2} ${y2}"/>`;
  }
  if (b.col === a.col) {
    const x = a.x + Math.round(a.w * 0.75);
    return b.y > a.y ? html`<path class="${cls}" d="M${x} ${a.y + CHIP} V${b.y - 1}"/>` : html`<path class="${cls}" d="M${x} ${a.y} V${b.y + CHIP + 1}"/>`;
  }
  // Back to an earlier column: from one's foot to the other's head, or the other way round.
  const x1 = a.x + 20;
  const x2 = b.x + b.w - 20;
  const [y1, y2] = b.y > a.y ? [a.y + CHIP, b.y - 1] : [a.y, b.y + CHIP + 1];
  const my = Math.round((y1 + y2) / 2);
  return html`<path class="${cls}" d="M${x1} ${y1} C${x1} ${my} ${x2} ${my} ${x2} ${y2}"/>`;
}

/** A schedule's loop under its chip: it starts itself again. */
const armSvg = (p, on) => html`<path class="fmap__w fmap__w--arm${on ? " is-on" : ""}" d="M${p.x + 30} ${p.y + CHIP} v7 q0 8 8 8 h56 q8 0 8 -8 v-5"/><text class="l" x="${p.x + 112}" y="${p.y + CHIP + 15}">and again</text>`;

/**
 * The whole map for view `v`: `{ svg, width, height }`, or null when the model holds no rule and no skill. Pure over the
 * normalised model; exported for its tests, which read its geometry back out of the markup.
 */
export function mapSceneOf(norm, v) {
  const f = factsOf(norm);
  const groups = groupsOf(norm, f);
  if (groups.every((g) => g.triggers.length === 0 && g.skills.length === 0)) return null;
  const now = nowOf(v);
  const days = daysOf(norm);
  const recordsUnread = recordsUnreadOf(v);
  const selected = selectedRule(norm, v);
  const selectedSkill = selected === null ? null : configTarget(selected, f);
  const placed = new Map();
  const parts = [];
  let y = 0;
  for (const g of groups) {
    const { at, rows, triggerRows } = placeGroup(g, f);
    const heights = Array.from({ length: rows }, (_, r) => ROW + (g.triggers.some((t) => t.onType === "cron" && at.get(t.id)?.row === r) && (r === rows - 1 || triggerRows.has(r + 1)) ? ARM : 0));
    const top = (r) => y + HEAD + heights.slice(0, r).reduce((a, h) => a + h, 0);
    const h = HEAD + heights.reduce((a, x) => a + x, 0) + FOOT;
    const words = groupWords(g, v);
    const titleCols = drawnColumns(words.title);
    parts.push(html`<rect class="fmap__g" x="0.75" y="${y + 0.75}" width="${W - 1.5}" height="${h}" rx="14"/><text class="g" x="14" y="${y + 25}">${fit(words.title, 40)}</text><text class="s" x="${W - 14}" y="${y + 25}" text-anchor="end">${fit(words.sub, Math.max(8, Math.floor((W - 48 - Math.min(40, titleCols) * 8.4) / SUB_PX)))}</text>`);
    for (const [id, { row, col }] of at) placed.set(id, { x: COLS[col].x, w: COLS[col].w, y: top(row), col, group: g });
    y += h + GAP;
  }
  const height = Math.max(1, y - GAP + 1);
  // The lines first, so every chip is drawn over them.
  const wires = [];
  for (const g of groups) {
    for (const t of g.triggers) {
      const p = placed.get(t.id);
      if (!p) continue;
      const on = selected !== null && selected.id === t.id;
      const target = configTarget(t, f);
      if (target !== null && placed.has(target)) wires.push(wireSvg(p, placed.get(target), "config", on));
      if (t.onType === "cron") wires.push(armSvg(p, on));
    }
  }
  for (const [id, p] of placed) {
    const node = f.byId.get(id);
    if (node === undefined || node.kind === "trigger") continue;
    const seen = new Set();
    for (const e of [...f.out(id), ...f.subsOf(id).flatMap((sub) => f.out(sub))]) {
      if (!CALL_KINDS.includes(e.kind)) continue;
      const to = f.drawnId(e.to);
      const key = `${e.kind} ${to}`;
      if (to === id || seen.has(key) || !placed.has(to)) continue;
      seen.add(key);
      wires.push(wireSvg(p, placed.get(to), WIRE_CLASS[e.kind], selectedSkill === id));
    }
    for (const c of node.calls ?? []) {
      const virtual = `call:${id}:${c.name}`;
      if (!c.found && placed.has(virtual)) wires.push(wireSvg(p, placed.get(virtual), "uses", false));
    }
  }
  const chips = [];
  for (const [id, p] of placed) {
    const n = f.byId.get(id) ?? groups.flatMap((g) => g.skills).find((s) => s.id === id);
    if (n.kind === "trigger") {
      const c = ruleChipOf(n, f, days, recordsUnread);
      const on = selected !== null && selected.id === n.id;
      chips.push(chipSvg({ ...p, ...c, kind: on ? "t-on" : c.kind, pill: true, current: on, href: mapHref(v, { select: n.index }) }));
    } else {
      const c = chipOf(n, f, v, now, days);
      chips.push(chipSvg({ ...p, ...c, text: c.name ?? n.name, kind: selectedSkill === id && c.kind === "s" ? "s-on" : c.kind }));
    }
  }
  const svg = html`<svg class="fmap__svg" viewBox="0 0 ${W} ${height}" width="${W}" height="${height}" role="img" aria-label="${MAP_WORDS.svgAria}" data-fmap-w="${W}" data-fmap-h="${height}">${parts}${wires}${chips}</svg>`;
  return { svg, width: W, height };
}

// ---- the page's read -------------------------------------------------------------------------------------------------------

const graphOf = (v) => v?.data?.insights?.graph ?? null;
/** The normalised model, or null where the page has none to draw. */
function normOf(v) {
  const g = graphOf(v);
  return g === null || typeof v?.data?.insightsError === "string" ? null : normalizeModel(g);
}
/** Why nothing is drawn: the file missing, not loading, or the view not assembled; null when the map can be drawn. */
function blockedOf(v, norm) {
  if (typeof v?.data?.insightsError === "string") return ui.banner({ status: "failed", sm: true, title: MAP_WORDS.unread, body: `${v.data.insightsError} Nothing is drawn, so nothing here reads as none. Reload to try again.` });
  if (norm === null) return ui.banner({ status: "failed", sm: true, title: MAP_WORDS.unread, body: "Reload to try again." });
  if (norm.meta.triggersMissing) return ui.banner({ status: "failed", sm: true, title: MAP_WORDS.missing, body: MAP_WORDS.missingSays });
  if (norm.meta.triggersInvalid !== null) {
    const said = String(norm.meta.triggersInvalid);
    if (v?.role === "agent") return ui.banner({ status: "failed", sm: true, title: MAP_WORDS.invalid, body: MAP_WORDS.invalidSays });
    return ui.banner({ status: "failed", sm: true, title: MAP_WORDS.invalid, body: `${/^triggers file could not be read/.test(said) ? said.charAt(0).toUpperCase() + said.slice(1) : said}. ${MAP_WORDS.invalidSays}` });
  }
  return null;
}

/** The rule the address selects, by its row in the triggers file, or null. */
function selectedRule(norm, v) {
  const index = v?.query?.select;
  if (index === null || index === undefined) return null;
  return norm.nodes.find((n) => n.kind === "trigger" && String(n.index) === String(index)) ?? null;
}

/** The head's end: Show full paths for an operator, and back to folder names while they are shown. */
function pathsLink(v) {
  if (!isOperator(v)) return null;
  return mapFullPaths(v) ? html`<a class="link" href="${mapHref(v, { paths: null })}">${MAP_WORDS.folderNames}</a>` : html`<a class="link" href="${mapHref(v, { paths: "full" })}">${MAP_WORDS.fullPaths}</a>`;
}

/** Map and List, zoom, and the window in words. */
function toolsHtml(v, list) {
  const seg = ui.seg([{ label: "Map", href: mapHref(v, { view: null }), on: !list }, { label: "List", href: mapHref(v, { view: "list" }), on: list }], { label: MAP_WORDS.view });
  const zoom = list ? null : html`<span class="fmap-zoom"><button class="roundbtn" type="button" aria-label="Zoom out" data-fmap-zoom="out" disabled>${ui.icon("minus", { size: "sm" })}</button><button class="roundbtn" type="button" aria-label="Zoom in" data-fmap-zoom="in" disabled>${ui.icon("plus", { size: "sm" })}</button><button class="roundbtn" type="button" aria-label="Fit the map" data-fmap-zoom="fit" disabled>${ui.icon("fit", { size: "sm" })}</button></span>`;
  const project = projectOf(v);
  const every = project === null ? null : html` <a class="link" href="${mapHref(v, { project: null })}">Every project</a>`;
  return html`<div class="fmap-tools">${seg}${zoom}<span class="muted">${windowWords(daysOf(normOf(v)), project)}${every}</span></div>`;
}

const listView = (v) => v?.query?.view === "list";

// ---- the panels ------------------------------------------------------------------------------------------------------------

/** `p-wfm-map`: the map, its view switch, zoom and the window; the banner instead where the file does not load. */
export function mapPanel(v) {
  if (listView(v)) return null;
  const norm = normOf(v);
  const blocked = blockedOf(v, norm);
  if (blocked !== null) return card({ title: MAP_WORDS.map, body: blocked });
  const scene = mapSceneOf(norm, v);
  const body = scene === null ? ui.empty({ status: "idle", icon: "bolt", title: MAP_WORDS.empty, body: MAP_WORDS.emptySays }) : html`<div class="fmap" tabindex="0" role="group" aria-label="${MAP_WORDS.mapAria}" data-fmap>${scene.svg}</div>`;
  return card({ title: MAP_WORDS.map, end: pathsLink(v), body: html`${toolsHtml(v, false)}${body}` });
}

const keyItem = (svg, word, small) => html`<li><svg width="44" height="24" aria-hidden="true">${svg}</svg><span><b>${word}</b><small>${small}</small></span></li>`;
const keyBox = (k, extra = null) => html`<g class="fmap__n fmap__n--${k}">${extra}<rect x="2" y="3" width="38" height="16" rx="${k.startsWith("t") ? 8 : k === "own" ? 0 : 5}"/>${k === "own" ? html`<path class="fmap__sp" d="M8 3 v16"/>` : null}</g>`;
const keyWire = (k) => html`<path class="fmap__w fmap__w--${k}" d="M2 11 H42"/>`;

/** `p-wfm-key`: every outline, line and mark the map draws, in the card's words. */
export function keyPanel(v) {
  if (listView(v) || blockedOf(v, normOf(v)) !== null) return null;
  const skills = [
    [keyBox("s"), "read", "in the folder's newest commit"], [keyBox("own"), "a starter's own", "only a rule starts it"], [keyBox("unv"), "not read here", "a forge's, or on another machine"],
    [keyBox("far"), "not found here", "and the shared skills could not be read"], [keyBox("bad"), "missing", "in no place it can be"], [keyBox("orphan"), "faint", "nothing reaches it, or its rule is spent or off"],
    [keyBox("s", html`<rect class="fmap__in" x="5" y="6" width="38" height="16" rx="5"/>`), "holds others", "skills inside it, which no rule can start"],
  ];
  const wires = [[keyWire("config"), "starts", "the rule names this skill"], [keyWire("uses"), "calls", "one of its steps says it uses it"], [keyWire("seen"), "chained", "a run asked for a run of it"], [keyWire("maybe"), "possible", "its text names it: a guess"], [keyWire("arm"), "and again", "a schedule starts itself again"]];
  const marks = [[html`<circle class="fmap__dot" cx="22" cy="11" r="5"/>`, "a warning", "its title says which"], [html`<circle class="fmap__ring" cx="22" cy="11" r="5"/>`, "may be chained to", "other runs may start it"], [html`<text class="l" x="22" y="15" text-anchor="middle">once</text>`, "one time", "it starts once, and is then spent"]];
  const col = (title, items) => html`<div><h3 class="wf-h3">${title}</h3><ul>${items.map(([svg, word, small]) => keyItem(svg, word, small))}</ul></div>`;
  return card({ title: MAP_WORDS.key, body: html`<div class="fmap-key">${col("Skills", skills)}${col("Lines", wires)}${col("Marks", marks)}</div>` });
}

/** The skill rule `t` starts, in words with its state, and the group it is in. */
function skillWords(t, f, groups, side = false) {
  if (t.flow === null) return t.command !== null ? `the command ${t.command}` : "none";
  const target = configTarget(t, f);
  const n = target === null ? null : f.byId.get(target);
  if (n === null || n === undefined) return t.flow;
  if (TIER_KINDS.includes(n.kind)) {
    const g = groups.find((x) => x.skills.some((s) => s.id === n.id));
    return `${n.name}, of ${n.kind === "overlay" ? "the shared skills" : n.kind === "staged" ? g?.what ?? "a package" : `${String(g?.what ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "its folder"}'s own skills`}`;
  }
  if (n.kind === "skill-missing") return `${n.name}, ${f.flags(t.id).includes("charset-invalid") ? "a name no skill can have" : "missing"}`;
  return `${n.name}, ${n.kind === "skill-unverified" ? "not read here" : n.kind === "skill-not-at-head" ? "not in the newest commit" : side ? "in the newest commit" : "read"}`;
}

/** What a rule's skill chained to, calls and may call, its warnings and its one-shot, in words for the list. */
function marksWords(t, f) {
  const out = [];
  if (t.off === true) out.push("off");
  if (f.flags(t.id).includes("pr-spend-loop-risk")) out.push("can loop");
  if (t.disarmed !== null) out.push(`once, spent${t.disarmed.jobId ? ` by ${t.disarmed.jobId}` : ""}`);
  else if (t.once) out.push("once, not yet run");
  const each = runsEach(t);
  if (each) out.push(each);
  const target = configTarget(t, f);
  if (target !== null) {
    const edges = [...f.out(target), ...f.subsOf(target).flatMap((sub) => f.out(sub))];
    const name = (e) => f.byId.get(f.drawnId(e.to))?.name ?? "a skill";
    const chained = edges.filter((e) => e.kind === "observed");
    if (chained.length > 0) out.push(`chained to ${chained.map((e) => `${name(e)} ${e.count ?? 0}×`).join(", ")}`);
    const declared = edges.filter((e) => e.kind === "declared");
    if (declared.length > 0) out.push(`calls ${declared.map(name).join(", ")}`);
    const node = f.byId.get(target);
    const unfound = (node?.calls ?? []).filter((c) => !c.found).map((c) => c.name);
    if (unfound.length > 0) out.push(`calls ${unfound.join(", ")}, not found here`);
    const maybe = edges.filter((e) => e.kind === "potential");
    if (maybe.length > 0) out.push(`possible: ${maybe.map(name).join(", ")}`);
    if (f.flags(target).includes("unread")) out.push("its skill could not be read");
  }
  return out.join("; ");
}

/** `p-wfm-list`: the same in words, a row a rule, and under it what nothing reaches. Needs no script. */
export function listPanel(v) {
  if (!listView(v)) return null;
  const norm = normOf(v);
  const blocked = blockedOf(v, norm);
  if (blocked !== null) return card({ title: MAP_WORDS.map, body: blocked });
  const f = factsOf(norm);
  const groups = groupsOf(norm, f);
  const rules = norm.nodes.filter((n) => n.kind === "trigger").sort((a, b) => a.index - b.index);
  const where = (t) => {
    const g = groups.find((x) => x.triggers.includes(t));
    return g ? groupWords(g, v).title : "not known";
  };
  const selected = selectedRule(norm, v);
  const rows = rules.map((t) => html`<tr${selected !== null && selected.id === t.id ? html` aria-current="true"` : null}><td class="num">${t.index + 1}</td><td><a class="link" href="${mapHref(v, { select: t.index })}">${startsOn(t)}</a></td><td>${skillWords(t, f, groups)}</td><td>${where(t)}</td><td>${recordsUnreadOf(v) ? "not read" : `${t.runs}${outcomeWord(t.lastOutcome) ? `, ${outcomeWord(t.lastOutcome)}` : ""}`}</td><td class="num">${paidText(t, recordsUnreadOf(v))}</td><td>${marksWords(t, f)}</td></tr>`);
  const none = norm.nodes.filter((n) => f.flags(n.id).includes("orphan")).map((n) => n.name).sort();
  const table = rules.length === 0 ? ui.empty({ status: "idle", icon: "bolt", title: MAP_WORDS.empty, body: MAP_WORDS.emptySays }) : html`<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col" class="num">Rule</th><th scope="col">Starts on</th><th scope="col">Skill, and its state</th><th scope="col">Where</th><th scope="col">Runs, the last</th><th scope="col" class="num">Paid</th><th scope="col">Chains, calls and marks</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  return card({ title: MAP_WORDS.map, end: pathsLink(v), body: html`${toolsHtml(v, true)}${table}<p class="wf-sys__l">${MAP_WORDS.listNote} ${none.length > 0 ? `What nothing reaches: ${none.join(", ")}.` : "Every skill read here is reached by a rule, a step or a chain."}</p>` });
}

/** `p-wfm-selected`: the selected rule's side card, or what selecting one shows. */
export function selectedPanel(v) {
  const norm = normOf(v);
  if (blockedOf(v, norm) !== null) return null;
  const t = selectedRule(norm, v);
  if (t === null) return card({ title: MAP_WORDS.nothingSelected, body: html`<p class="wf-sys__l">${listView(v) ? MAP_WORDS.selectListSays : MAP_WORDS.selectSays}</p>` });
  const f = factsOf(norm);
  const groups = groupsOf(norm, f);
  const now = nowOf(v);
  const days = daysOf(norm);
  const unread = recordsUnreadOf(v);
  const g = groups.find((x) => x.triggers.includes(t));
  const target = configTarget(t, f);
  const node = target === null ? null : f.byId.get(target) ?? null;
  const edges = node === null ? [] : [...f.out(node.id), ...f.subsOf(node.id).flatMap((sub) => f.out(sub))];
  const name = (e) => f.byId.get(f.drawnId(e.to))?.name ?? "a skill";
  const chained = edges.filter((e) => e.kind === "observed").map((e) => html`${name(e)}, ${e.count === 1 ? "once" : `${e.count ?? 0} times`}${msOf(e.lastEndedAt) !== null ? html`; last ${timeHtml(msOf(e.lastEndedAt), now)}` : null}`);
  const declared = edges.filter((e) => e.kind === "declared").map((e) => `${name(e)}: ${e.label ?? "a step"} uses it`);
  const unfound = (node?.calls ?? []).filter((c) => !c.found).map((c) => `${c.name}: not found here`);
  const maybe = edges.filter((e) => e.kind === "potential").map((e) => `${name(e)}: its text names it`);
  const loops = node?.loops ?? [];
  const folder = g?.folder ?? null;
  const groupTitle = g ? groupWords(g, v).title : "not known";
  const props = [
    ["Starts", startsSaid(t)],
    ...(t.onType === "cron" ? [["Schedule", html`<span class="code">${t.pattern ?? "not known"}</span>`]] : []),
    ["Skill", skillWords(t, f, groups, true)],
    ["Folder", folder !== null && folder.kind !== "forge" && folder.unreachable === null ? `${groupTitle}, at ${String(folder.head ?? "").slice(0, 7) || "a commit not known"}` : groupTitle],
    ["Runs", unread ? "not read" : `${t.runs} ${inWindow(days)}`],
    ["Last", unread ? "not read" : outcomeWord(t.lastOutcome) === null ? `none ${inWindow(days)}` : html`<span>${outcomeWord(t.lastOutcome)}${msOf(t.lastEndedAt) !== null ? html`, ${timeHtml(msOf(t.lastEndedAt), now)}` : null}</span>`],
    ["Next", msOf(t.next) !== null ? exactTimeHtml(msOf(t.next)) : t.onType === "cron" ? (t.off === true ? "none: it is switched off" : "not known") : "when its event comes"],
    ["Paid", unread ? "not read" : `${paidText(t)} ${inWindow(days)}`],
    // One span a value with a time in it: a fact's value is a row of items, and the time would stand on a line of its own.
    ["Chained to", chained.length > 0 ? html`<span>${chained.map((c, i) => html`${i > 0 ? ", " : ""}${c}`)}</span>` : unread ? "not read" : `nothing ${inWindow(days)}`],
    ...(declared.length > 0 || unfound.length > 0 ? [["Calls", [...declared, ...unfound].join(", ")]] : []),
    ["May call", maybe.length > 0 ? maybe.join(", ") : "nothing its text names"],
    ["May be chained to", node?.aiTrigger === true ? "yes: other runs may start it" : "no"],
    ["Loops in its text", loops.length === 0 ? "none" : `${loops.length === 1 ? "one" : loops.length === 2 ? "two" : "three"}: ${loops.map((l) => l.hint).join("; ")}`],
    ...(t.disarmed !== null && t.disarmed.jobId && RUN_ID_RE.test(t.disarmed.jobId) ? [["Spent by", html`<a class="link" href="${hrefOf("run", { id: t.disarmed.jobId })}" aria-label="${MAP_WORDS.spentRun}">${t.disarmed.jobId}</a>`]] : []),
  ];
  const runsKey = typeof t.cronId === "string" && t.cronId.length <= 128 ? t.cronId : String(t.index);
  const acts = html`<div class="tk__acts"><a class="btn btn--sm" href="${hrefOf("trigger", { index: t.index })}">${MAP_WORDS.open}</a><a class="btn btn--sm btn--ghost" href="${hrefOf("runs", { trigger: runsKey })}">${ui.icon("runs", { size: "sm" })}${MAP_WORDS.runs}</a></div>`;
  return card({ title: automationName(t, t.index, () => `Rule ${t.index + 1}`), sub: `rule ${t.index + 1}, ${MAP_WORDS.selected}`, body: html`<dl class="wf-props">${props.map(([k, val]) => html`<div><dt>${k}</dt><dd>${val}</dd></div>`)}</dl>${acts}` });
}

/**
 * What the map finds, in the card's order: a rule whose skill is not there, a call to a skill not found here, a rule that can
 * loop, a skill that could not be read, a setting that does nothing; then what nothing reaches and what is only a guess.
 */
export function findingsOf(norm, v) {
  const f = factsOf(norm);
  const kinds = { there: [], call: [], loop: [], unread: [], setting: [], none: [], guess: [] };
  const name = (t) => automationName(t, t.index, () => `Rule ${t.index + 1}`);
  for (const t of norm.nodes.filter((n) => n.kind === "trigger").sort((a, b) => a.index - b.index)) {
    const flags = f.flags(t.id);
    const target = configTarget(t, f);
    const node = target === null ? null : f.byId.get(target);
    if (flags.includes("charset-invalid")) kinds.there.push([`${name(t)} names a skill no skill can be called`, "no commit can ever make it work. Change the name"]);
    else if (node?.kind === "skill-missing") kinds.there.push([`${name(t)} starts a skill that is missing`, `${node.name} is in no place it can be. Nothing it starts can run: add the skill, or turn the rule off`]);
    else if (node?.kind === "skill-not-at-head") kinds.there.push([`${name(t)} starts a skill that is not there`, `${node.name} is not in the newest commit of ${norm.folders.find((x) => x.key === node.folderKey)?.label ?? "its folder"}. ${node.tiersUnknown.length > 0 ? `It may be in ${tiersWords(node.tiersUnknown)}, which could not be read from here` : "It may be in a place that could not be read from here"}`]);
    if (flags.includes("pr-spend-loop-risk")) kinds.loop.push([`${name(t)} can loop`, "it starts on opened and updated: a skill that pushes can set off another bot, and back"]);
  }
  const skills = norm.nodes.filter((n) => n.kind !== "trigger").sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
  for (const n of skills) {
    for (const c of n.calls ?? []) if (!c.found) kinds.call.push([`${n.name} calls ${c.name}, which is not found here`, `its ${c.steps.length === 1 ? "step" : "steps"} ${c.steps.join(", ")} ${c.steps.length === 1 ? "names" : "name"} it, and no skill of that name was found here`]);
    const flags = f.flags(n.id);
    if (flags.includes("unread")) kinds.unread.push([`${n.name} could not be read`, "so nothing may chain to it, and nothing it calls is drawn"]);
    if (flags.includes("injected-ai-trigger")) kinds.setting.push([`${n.name} has a setting that does nothing`, "its file lets other runs start it, but a starter's or a shared skill is started only by a rule"]);
    if (flags.includes("orphan")) kinds.none.push([`${n.name} is reached by nothing`, "no rule starts it, no step uses it, and no run may chain to it"]);
    const guesses = f.out(n.id).filter((e) => e.kind === "potential").map((e) => f.byId.get(e.to)?.name).filter(Boolean);
    if (guesses.length > 0 && n.steps === null) kinds.guess.push([`${n.name} declares no steps`, `so ${guesses.join(" and ")} ${guesses.length === 1 ? "is" : "are"} only a possible call`]);
  }
  return { warn: [...kinds.there, ...kinds.call, ...kinds.loop, ...kinds.unread, ...kinds.setting], info: [...kinds.none, ...kinds.guess] };
}

/** `p-wfm-find`: what the map finds. */
export function findPanel(v) {
  const norm = normOf(v);
  if (blockedOf(v, norm) !== null) return null;
  const { warn, info } = findingsOf(norm, v);
  const li = (icon, [title, small]) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${title}</b><small>${small}</small></span></li>`;
  const body = warn.length + info.length === 0 ? html`<p class="wf-sys__l">${MAP_WORDS.findNone}</p>` : html`<ul class="wf-next">${warn.map((x) => li("attention", x))}${info.map((x) => li("info", x))}</ul>`;
  return card({ title: MAP_WORDS.find, body });
}

/** `p-wfm-not`: what the map does not draw, counted: runs with no rule, chains refused or left out, what it did not read. */
export function notPanel(v) {
  const norm = normOf(v);
  if (blockedOf(v, norm) !== null) return null;
  const m = norm.meta;
  const rows = [];
  if (recordsUnreadOf(v)) rows.push(["attention", MAP_WORDS.recordsUnread, MAP_WORDS.recordsUnreadSays]);
  else if (v?.data?.insights?.partsUnread === true) rows.push(["attention", MAP_WORDS.partsUnread, MAP_WORDS.partsUnreadSays]);
  if (m.unattributedRuns > 0) rows.push(["info", `${plural(m.unattributedRuns, "run")} with no rule`, m.unattributedRuns === 1 ? "its record names one that is no longer there" : "their records name ones that are no longer there"]);
  const refused = m.chainRefusals.reduce((a, r) => a + r.count, 0);
  if (refused > 0) {
    const caps = norm.caps;
    const limits = [Number.isSafeInteger(caps.chainDepthMax) ? `${caps.chainDepthMax} deep` : null, Number.isSafeInteger(caps.chainMaxPerJob) ? `${caps.chainMaxPerJob} a run` : null, "in the same folder"].filter(Boolean).join(", ");
    rows.push(["refused", `${plural(refused, "chain")} refused`, `by the gate, or by the limits: ${limits}`]);
  }
  if (m.droppedObservedEdges > 0) rows.push(["info", `${plural(m.droppedObservedEdges, "chain")} with no folder to draw ${m.droppedObservedEdges === 1 ? "it" : "them"} in`, "no one folder read here has that name"]);
  if (m.truncated.folders || m.truncated.skills || m.truncated.edges) rows.push(["info", "More than it draws", "at most 16 folders are read, and 64 skills of each; past that, or where a skill could not be read, some are left out"]);
  if (m.overlayUnreachable) rows.push(["attention", "The shared skills could not be read", "so a skill that is not in its folder is not found here, never missing"]);
  if (m.injectedUnreachable.length > 0) rows.push(["attention", `${plural(m.injectedUnreachable.length, "skills folder")} of a rule could not be read`, m.injectedUnreachable.map((d) => (mapFullPaths(v) ? d : shownPath(d))).join(", ")]);
  if (m.stagedUnenumerable.length > 0) rows.push(["info", "Staged packages whose skills cannot be listed", m.stagedUnenumerable.join(", ")]);
  rows.push(["beat", MAP_WORDS.notResidents, MAP_WORDS.notResidentsSays]);
  return card({ title: MAP_WORDS.not, body: html`<ul class="wf-next">${rows.map(([icon, title, small]) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${title}</b><small>${small}</small></span></li>`)}</ul>` });
}

/** `p-wfm-viewer`: what a reader who changes nothing reads here; an operator's page has none. */
export function viewerPanel(v) {
  if (isOperator(v)) return null;
  const agent = v?.role === "agent";
  return card({ title: MAP_WORDS.viewer, body: html`<p class="wf-say"><span>${ui.icon("eye", { size: "sm" })} <b>${agent ? "Agent." : "Viewer."}</b> ${agent ? MAP_WORDS.agentSays : MAP_WORDS.viewerSays}</span></p><ul class="wf-next"><li>${ui.icon("done", { size: "sm" })}<span><b>Stays</b><small>${agent ? MAP_WORDS.agentStays : MAP_WORDS.stays}</small></span></li><li>${ui.icon("slot-held", { size: "sm" })}<span><b>Held back</b><small>${agent ? MAP_WORDS.agentHeld : MAP_WORDS.held}</small></span></li></ul>` });
}

/** The page's panels, in page order. */
export const MAP_PANELS = Object.freeze([["p-wfm-map", mapPanel], ["p-wfm-list", listPanel], ["p-wfm-key", keyPanel], ["p-wfm-selected", selectedPanel], ["p-wfm-find", findPanel], ["p-wfm-not", notPanel], ["p-wfm-viewer", viewerPanel]]);

/** The card's layout: the map and its key beside the selected rule, what the map finds and what it does not draw. */
export const MAP_LAYOUT = Object.freeze([{ cls: "wf-cols wf-cols--task", items: [{ cls: "wf-stack", items: ["p-wfm-map", "p-wfm-key"] }, { cls: "wf-stack", items: ["p-wfm-selected", "p-wfm-find", "p-wfm-not"] }] }, "p-wfm-list", "p-wfm-viewer"]);

/** The List view's: the list across the page, as the card draws it, and under it the selected rule beside what the map finds. */
export const MAP_LIST_LAYOUT = Object.freeze(["p-wfm-list", { cls: "wf-cols", items: [{ cls: "wf-stack", items: ["p-wfm-selected"] }, { cls: "wf-stack", items: ["p-wfm-find", "p-wfm-not"] }] }, "p-wfm-map", "p-wfm-key", "p-wfm-viewer"]);

/** The layout for view `v`. */
export const mapLayoutOf = (v) => (listView(v) ? MAP_LIST_LAYOUT : MAP_LAYOUT);

/** The head's words: the section's title, this view's crumb, and the card's sub line. */
export const mapHead = () => ({ title: MAP_WORDS.title, crumb: MAP_WORDS.crumb, description: MAP_WORDS.sub });
