/**
 * The audit screen's panels (issue #737, the WorkAuditLogCalm card), split out of `../panels.mjs` (issue #737), which
 * re-exports what this module exports. The rules every panel keeps (one pure, deterministic renderer per region, every
 * value through `html`, the role and run-text rule) are stated once, in `../panels.mjs`'s header.
 *
 * What the lines of the page open, each only while the address names it: the chain's state (`p-walc-xown`, a banner that says how far the hash chain is
 * verified and, when a row is damaged, what to do), the filters (`p-walc-xfilter`, a plain GET form), one message from sent to
 * answered where the page was opened at one (`p-walc-xmessage`), the log itself (`p-walc-xtable`), and what the log is
 * (`p-walc-xstates`). Each reads `view.data.audit`, the view `audit-view.mjs`
 * `readAuditView` builds, and `view.query`, its `parseAuditQuery` result. Drawn in the Pulse kit's markup: the screen
 * left the legacy layer with this module.
 *
 * THE ROLE RULE. The audit log is an operator's page (the route refuses a viewer, and `renderPage`'s belt draws no
 * panel for one); each panel draws nothing for another role all the same, the log's panel the role's sentence, so a
 * view a caller mis-wires still carries no row.
 *
 * WHAT A ROW SAYS ABOUT ITSELF IS SHOWN AS ITS STATE ALLOWS. A verified row shows the outcome it was written with; a
 * damaged one, one after it, the one before a broken link and one written since the last check show their state in the
 * outcome column (the outcome as written moves to a note under the reason), since the chain does not vouch for what
 * such a row says.
 *
 * A ROW WITH A WORD THIS CONSOLE DOES NOT KNOW (issue #761): an action or outcome this console does not list, of the
 * shape the console writes, which the chain check links like any other row (a newer release writes such rows). It keeps
 * its state, and its outcome shows as the word written on the attention badge. Only a verified row (state `ok`) says,
 * in a note under its reason, which word this console does not know, and About counts them only on an intact chain: the
 * check vouches for nothing else a row says, so a row it does not vouch for is never labelled by its words. The
 * filter's lists stay this console's own, so such a row is found unfiltered and under who, role and the search.
 */
import { CONSOLE_AUDIT_ACTION_RE, CONSOLE_AUDIT_ACTIONS, CONSOLE_AUDIT_OUTCOME_RE, CONSOLE_AUDIT_OUTCOMES } from "@edgehero/pi-dispatch/console-audit";
import { AUDIT_MACHINES_MAX, auditNarrowed, wantsChain, wantsMachines } from "../audit-all.mjs";
import { auditDidWords, auditDoubt, auditWho, machineDidWords } from "../audit-words.mjs";
import { auditDetail, auditDid } from "../resident-audit-words.mjs";
import { AUDIT_ACTOR_ROLES, AUDIT_EXAMINE_MAX, AUDIT_OUTCOME_WORDS, AUDIT_Q_MAX, auditDriver, auditFiltered, auditQueryString, isAuditRow } from "../audit-view.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { note } from "./fleet-parts.mjs";
import { ageText, hourHtml, msOf, exactTimeHtml, plural, usdText } from "./common.mjs";
import { hrefOf } from "../addresses.mjs";
import { REQUEST_GRANT_OF_ACTION } from "../../request-words.mjs";

/** What a role that is not an operator reads in the log's panel (the belt; see the header). */
export const AUDIT_OPERATORS_ONLY = "The audit log is shown to operators only.";

/**
 * The command that walks the same chain on the host, named wherever the page cannot vouch for a row: in the code face,
 * each word a box of its own (`page-css.mjs` AUDIT_CSS), so a sentence wraps it only between its words.
 */
const VERIFY_CMD = html`<span class="code">${"pi-dispatch-console audit verify".split(" ").map((w, i) => html`${i === 0 ? null : " "}<span>${w}</span>`)}</span>`;

const GROUPED = new Intl.NumberFormat("en-US");

/** The audit page's path with a query (`auditQueryString`'s form), or the bare path for none. */
function auditHref(query, over = {}) {
  const s = auditQueryString(query, over);
  return s === "" ? hrefOf("audit") : `${hrefOf("audit")}?${s}`;
}

/** A place, `YYYY-MM:<line>`, as `[month, line]`, or null. */
function placeOf(pos) {
  const m = typeof pos === "string" ? /^(\d{4}-\d{2}):(\d{1,16})$/.exec(pos) : null;
  return m === null ? null : [m[1], Number(m[2])];
}

/**
 * The id of the table row at `pos`: `seq-<n>` for a row whose seq this page has not used yet, so a link to a row by its
 * number lands on it (`/settings/audit?seq=41#seq-41`, the done banner's), and `line-<yyyy>-<mm>-<line>` for a damaged entry, a
 * row at the broken place and a repeated seq, so every id is once on the page whatever a tampered file holds, and a
 * damaged place's id is known from the verifier's place alone (the chain banner's Show link).
 */
function rowId(entry, pos, state, used) {
  if (isAuditRow(entry) && state !== "damaged" && !used.has(entry.seq)) {
    used.add(entry.seq);
    return `seq-${entry.seq}`;
  }
  const at = placeOf(pos);
  return at === null ? null : `line-${at[0]}-${at[1]}`;
}

/**
 * The outcome column's badge for a row in `state` (see the header and `AUDIT_OUTCOME_WORDS`). A verified row's outcome
 * is looked up only when the console writes it: a word this console does not know (issue #761) that happens to name a
 * state ("damaged") must not wear that state's badge, so it takes the attention badge with the word as written.
 */
function outcomeCell(entry, state, outcome = null) {
  // Issue #1072: a verified intent nothing settles wears the unknown outcome's badge (`audit-view.mjs` header).
  const key = state === "ok" ? (outcome === "unknown" ? "unknown" : CONSOLE_AUDIT_OUTCOMES.includes(entry.outcome) ? entry.outcome : null) : state;
  const w = typeof key === "string" && Object.hasOwn(AUDIT_OUTCOME_WORDS, key) ? AUDIT_OUTCOME_WORDS[key] : { status: "attention", icon: null, word: String(entry.outcome ?? "unknown") };
  return ui.badge(w.status, w.word, { icon: w.icon });
}

/**
 * A missing value, drawn faint; on a damaged row's tint, muted instead: `ink-faint` is a hint colour held to 4.5:1 on the
 * surfaces only and reads 4.34:1 on `failed-tint` in the light theme, while `ink-muted` is a pinned pair on that tint
 * (`console-contrast.test.mjs`).
 */
const NONE = html`<span class="faint">-</span>`;
const NONE_ON_TINT = html`<span class="muted">-</span>`;

/**
 * The damaged place, as the page names it everywhere (the banner's title and sentence, About): the line the chain check
 * names, "line 8 of 2026-10.jsonl", the one `audit verify` prints. Never "row 8": the number a damaged line carries is
 * what the chain does not vouch for (a line that is no row carries none), and the first version, which said "row 8"
 * only when this page had read that line, named one place two ways, by its row on the page that held it and by its
 * line on every other.
 */
function damagedLabel(a) {
  const b = a?.chain?.broken;
  return b ? `line ${b.line} of ${b.file}` : null;
}

/** A sentence's first letter in capitals ("row 7" leads one as "Row 7"). */
const lead = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** The note under a row's reason for a state the chain does not vouch for, with the outcome it was written with. */
function stateNote(entry, state, chain) {
  const written = typeof entry.outcome === "string" ? ` Written as ${entry.outcome}.` : "";
  if (state === "unverified") return html`<span class="reason">Not verified: it follows the damaged row.${written}</span>`;
  // The row before a break whose line shows no prev that matches it: nothing vouches for it (audit-view.mjs header).
  if (state === "suspect") return html`<span class="reason">Not verified: the link to the row after it does not hold.${written}</span>`;
  if (state === "unchecked") {
    const why = chain?.state === "unreadable" ? "Not checked: the chain could not be checked." : "Written after the last check; the next one covers it.";
    return html`<span class="reason">${why}${written}</span>`;
  }
  return null;
}

/**
 * The note under a verified row's reason for an action or outcome this console does not know (issue #761, the header):
 * a word of the console's shape that this console does not list, or null. Only for `state` ok: on any other row the
 * chain does not vouch for what the row says, so its words are never labelled as what a newer release writes. A word of
 * no such shape gets no note either (the chain check refuses it). The words are plain text in the sentence, as the
 * state note's "Written as" is.
 */
function unknownWordsNote(entry, state) {
  if (state !== "ok") return null;
  const unknown = (value, list, re) => typeof value === "string" && re.test(value) && !list.includes(value);
  const words = [
    unknown(entry.action, CONSOLE_AUDIT_ACTIONS, CONSOLE_AUDIT_ACTION_RE) ? `the action ${entry.action}` : null,
    unknown(entry.outcome, CONSOLE_AUDIT_OUTCOMES, CONSOLE_AUDIT_OUTCOME_RE) ? `the outcome ${entry.outcome}` : null,
  ].filter(Boolean);
  return words.length === 0 ? null : html`<span class="reason">Not known to this console: ${words.join(" and ")} (a newer release writes such rows).</span>`;
}

/**
 * What a row's `count` counts depends on its write kind: a bulk write's row is one of `count` rows, one per job the
 * write listed; a resume's is the jobs that were waiting to start when it was confirmed (`actions.mjs`
 * `resumeWaiting`). Read as bulk membership, a single resume read "one of 2 in a bulk write". `AUDIT_BULK_KINDS` is the
 * kinds of the actions with `bulk: true` and `AUDIT_WAITING_KINDS` the resumes', both held to the action table by the
 * test; a count on any other kind is said as it is stored.
 */
export const AUDIT_BULK_KINDS = Object.freeze(["held-cancel-all", "failed-retry-all", "failed-remove-all", "fleet-upgrade-rerun", "todo-site"]);
export const AUDIT_WAITING_KINDS = Object.freeze(["fleet-resume", "queue-resume"]);

/** A row's `count` in words, `alone` when no reason comes before it (see `AUDIT_BULK_KINDS`). */
function countText(kind, n, alone) {
  if (AUDIT_BULK_KINDS.includes(kind)) return alone ? `one of ${n} in a bulk write` : `one of ${n}`;
  if (AUDIT_WAITING_KINDS.includes(kind)) return `${n} ${n === 1 ? "job was" : "jobs were"} waiting`;
  return `count ${n}`;
}

/**
 * The note under the reason of a write intent whose outcome is unknown (issue #1072): nothing follows it on its ticket.
 */
export const AUDIT_OUTCOME_UNKNOWN_TEXT = "No outcome follows this write on its ticket: whatever made it stopped before it said, so the change may or may not have been made. Look at what it changes.";

/** What each action of the console is, in words; its code stands beside them, as the filter lists it. */
export const AUDIT_ACTION_WORDS = Object.freeze({
  login: "Sign-in",
  "login-failed": "Failed sign-in",
  "login-code": "Sign-in with a code",
  "login-device": "Sign-in by a remembered browser",
  "login-approval": "Sign-in asked for a person's approval",
  logout: "Sign-out",
  refused: "Refused request",
  write: "Change",
  "write-applied": "The change landed",
  "token-added": "Token added",
  "token-revoked": "Token revoked",
  "token-rotated": "Token replaced",
  "sessions-ended": "Sessions ended",
  "serve-started": "Console started",
  "device-remembered": "Browser remembered",
  "device-ended": "Remembered browser ended",
});

const MESSAGE_TARGET_RE = /^([a-z][a-z0-9-]{0,22}[a-z0-9]):([0-9a-f]{32})$/;

/** The page opened at one message (`p-walc-xmessage`), the filters kept. */
const messageHref = (query, id) => `${auditHref(query, { message: id, seq: null })}#p-walc-xmessage`;

/** Who kept a row: the chain, by the row's number, or the machine (the WorkAuditLogCalm card). */
/** Kept by the chain, in its colour only where the check vouches for the row. */
const keptByChain = (words, vouched = false) => html`<span class="wal-by${vouched ? " wal-by--chain" : ""}">${ui.icon("chain", { size: "sm" })}${words}</span>`;
const keptByMachine = (machine) => html`<span class="wal-by">${ui.icon("fleet", { size: "sm" })}${machine}</span>`;

/** Under who made a write the fleet chat asked for, on its card in their conversation (issue #1292). */
export const AUDIT_THROUGH_CHAT = "through the Assistant";

/** One table row of the log (`kit.tbl`'s `{ cells, mark, id }`). */
function rowOf({ entry, pos, state, outcome = null }, chain, used, query) {
  const id = rowId(entry, pos, state, used);
  if (!isAuditRow(entry)) {
    const file = typeof entry?.file === "string" ? entry.file : "an audit file";
    const line = Number.isSafeInteger(entry?.line) ? entry.line : 0;
    const reason = typeof entry?.reason === "string" && entry.reason !== "" ? entry.reason : null;
    const what = line > 0
      ? html`<b>Not an audit row: line ${line} of ${file}.</b> Changed, or written by something else.`
      : html`<b>Not an audit row: the file ${file} could not be read${reason ? ` (${reason})` : ""}.</b> Its rows are not shown.`;
    const at = html`<span class="code au-tgt">${line > 0 ? `${file}:${line}` : file}</span>`;
    return { id, mark: "failed", cells: [NONE_ON_TINT, NONE_ON_TINT, whatCell(html`${at}${outcomeCell(entry, "damaged")}`, html`<span class="au-dmg">${what}</span>`), keptByChain(line > 0 ? `the chain, line ${line}` : "the chain")] };
  }
  const none = state === "damaged" ? NONE_ON_TINT : NONE;
  const actor = entry.actor && typeof entry.actor === "object" ? entry.actor : null;
  const driver = auditDriver(entry);
  // Issue #1292: a person's write the fleet chat asked for (an answer card, a proposal's card), `asked` naming its
  // conversation, is the person's, given through the fleet chat: said under who made it.
  const through = typeof entry.asked === "string" && entry.asked.startsWith("fleet-chat:") && actor?.name !== "fleet-chat" ? html`<small>${AUDIT_THROUGH_CHAT}</small>` : null;
  const who = actor ? html`<span class="au-who">${actor.name ?? "-"}<small>${actor.role ?? "-"}</small>${driver ? html`<small>driver: ${driver.name}</small>` : null}${through}${typeof entry.for === "string" ? html`<small>for ${entry.for}</small>` : null}</span>` : none;
  // The cells beside the reason are bounded (`page-css.mjs` `AUDIT_LAYOUT`): a long name, write kind or target wraps
  // inside its own width instead of taking the reason's.
  const words = Object.hasOwn(AUDIT_ACTION_WORDS, entry.action ?? "") ? AUDIT_ACTION_WORDS[entry.action] : null;
  const action = html`${words ? html`<b>${words}</b>` : null}<span class="code">${entry.action ?? "-"}</span>${typeof entry.kind === "string" ? html`<span class="code au-kind">${entry.kind}</span>` : null}`;
  const message = entry.action === "write" && state !== "damaged" ? MESSAGE_TARGET_RE.exec(entry.target ?? "") : null;
  const target = message ? html`<a class="link" href="${messageHref(query, message[2])}">message to ${message[1]}</a>` : typeof entry.target === "string" && entry.target !== "" ? html`<span class="code au-tgt">${entry.target}</span>` : null;
  // A known act that went as written needs no badge to say so; an act this console does not know shows what it says of itself.
  const badge = state === "ok" && entry.outcome === "ok" && outcome !== "unknown" && words !== null ? null : outcomeCell(entry, state, outcome);
  const said = [typeof entry.reason === "string" && entry.reason !== "" ? entry.reason : null, Number.isSafeInteger(entry.reserve) ? `reserve ${usdText(entry.reserve)}` : null].filter(Boolean).join(", ");
  // The count after the reason in brackets, or alone as its own words (a bracket with nothing before it read as a stray
  // aside).
  const count = Number.isSafeInteger(entry.count) ? (said === "" ? countText(entry.kind, entry.count, true) : ` (${countText(entry.kind, entry.count, false)})`) : "";
  // The faint dash stands for a cell with nothing in it: a row whose state note fills the cell has no dash before it.
  const noted = outcome === "unknown" && state === "ok" ? html`<span class="reason">${AUDIT_OUTCOME_UNKNOWN_TEXT}</span>` : stateNote(entry, state, chain);
  const unknownNote = unknownWordsNote(entry, state);
  // Issue #1736: the words an act on a request came with, each under its own name.
  const told = [["Asked to", entry.onWordOf], ["Why", entry.why], ["Where", entry.link]].filter(([, v]) => typeof v === "string" && v !== "").map(([k, v]) => html`<small>${k}: ${v}</small>`);
  const reasonText = said === "" && count === "" && told.length === 0 ? null : html`${said}${count}${told}`;
  const reason = state === "damaged"
    ? html`<span class="au-dmg"><b>The chain check says:</b> ${chain?.broken?.reason ?? "this row's link to the one before it does not hold"}.</span>`
    : html`${reasonText}${noted}${unknownNote}`;
  return {
    id,
    mark: state === "damaged" ? "failed" : null,
    cells: [whenCell(entry.at), who, whatCell(html`${action}${target}${badge}`, reasonText === null && noted === null && unknownNote === null && state !== "damaged" ? null : reason), keptByChain(`the chain, row ${GROUPED.format(entry.seq)}`, state === "ok")],
  };
}

const whenCell = (at) => ({ when: true, html: html`<span class="au-at">${exactTimeHtml(msOf(at))}</span>` });

/** What was done, on one line that wraps, over why: the reason's block is never narrower than its minimum. */
const whatCell = (what, why) => ({ wide: true, html: html`<span class="wal-what">${what}</span>${why === null ? null : html`<span class="au-why">${why}</span>`}` });

/** One row a machine kept: its automation, what it did in words, and that machine. */
function machineRowOf({ machine, row }, query) {
  const [icon, words] = auditDid(row);
  const told = typeof row.message === "string" ? html`<a class="link" href="${messageHref(query, row.message)}">${words}</a>` : words;
  const detail = auditDetail(row, { said: true });
  return {
    id: null,
    mark: null,
    cells: [whenCell(row.at), html`<span class="au-who"><a class="link" href="${hrefOf("resident", { name: row.name })}">${row.name}</a><small>always-on</small></span>`, whatCell(html`${ui.icon(icon, { size: "sm" })}<span>${told}</span>`, detail === "" ? null : detail), keptByMachine(machine)],
  };
}

/** `k` rows, grouped ("2,000 rows", "1 row"). */
const rowsText = (k) => `${GROUPED.format(k)} ${k === 1 ? "row" : "rows"}`;

/**
 * Why a seq page read the log from its newest row rather than at the place the chain check counted for its row: one
 * clause for each way the check could not place it (`view.seek.by`, audit-view.mjs; an unplaced row's by the chain's
 * state, since that is what left it uncounted), or null when the row was read at its place. The same clause says how a
 * row was found and why one was not, so the page never reports a walk without its reason.
 */
function walkWhy(a, s) {
  const by = a.seek?.by;
  if (by === "newer") return Number.isSafeInteger(a.chain?.through) ? `the last chain check counted rows up to row ${a.chain.through}` : `the last chain check did not count row ${s}`;
  if (by === "misplaced") return `row ${s} is not where the chain check counted it (the files changed since it ran)`;
  if (by !== "unplaced") return null;
  if (a.chain?.state === "broken") return `the chain check stops at the damaged row, so it cannot count to row ${s}`;
  if (a.chain?.state === "unreadable") return `the chain could not be checked, so row ${s} cannot be found by its number`;
  return `the chain check gave no place for row ${s}`;
}

/**
 * What a seq page says about its row (`view.seek`, audit-view.mjs): found, and how when it took a walk; not written yet;
 * reaped; or, after a walk, why the walk ran and where it got to. Said once: in the foot over rows, in the empty state
 * over none.
 */
function seqSentence(a, s) {
  const k = a.seek ?? {};
  const why = walkWhy(a, s);
  if (a.found) return why === null ? `The page that holds row ${s}.` : `The page that holds row ${s}, found by reading from the newest row: ${why}.`;
  if (Number.isSafeInteger(k.newest) && s > k.newest) return `Row ${s} does not exist yet: the newest row is ${k.newest}.`;
  if (Number.isSafeInteger(k.first) && s < k.first) return `The log starts at row ${k.first}: row ${s} was reaped by retention, or removed.`;
  const said = why === null ? "" : `${lead(why)}. `;
  if (a.stopped) return `${said}Row ${s} is not among the newest ${rowsText(a.examined)}; Older lists the rows below them.`;
  // A walk run because the files changed since the check stops at the first row below the chunk, and a changed file can
  // hold that row out of its order, so such a walk cannot say the row is gone.
  return k.by === "misplaced" ? `${said}Reading from the newest row did not find it either.` : `${said}The log holds no row ${s} now.`;
}

/**
 * The table's foot line over rows: what the page shows, and where a search or a seq stopped. A filtered page counts its
 * matches apart from the damaged entries it shows whatever the filters say (audit-view.mjs header).
 */
function footText(a, query) {
  if (Number.isSafeInteger(query?.seq)) return seqSentence(a, query.seq);
  if (auditFiltered(query) && !wantsChain(query)) return `${rowsText(a.rows.length)} ${a.rows.length === 1 ? "matches" : "match"} on this page.`;
  if (auditFiltered(query)) {
    const damaged = a.rows.filter((r) => r.state === "damaged").length;
    const n = a.rows.length - damaged;
    const from = query.before ? " from here" : "";
    const found = `${n === 0 ? "No row matches" : `${rowsText(n)} ${n === 1 ? "matches" : "match"}`} among ${a.machines ? "what the machines keep and " : ""}the ${rowsText(a.examined)} ${a.machines ? "of this console " : ""}searched${from}.`;
    const shown = damaged === 0 ? "" : damaged === 1 ? " The damaged one is shown whatever the filters say." : ` The ${damaged} damaged ones are shown whatever the filters say.`;
    return `${found}${shown}${a.stopped ? ` The search stops at ${GROUPED.format(AUDIT_EXAMINE_MAX)} rows; Older searches on from there.` : ""}`;
  }
  const n = a.rows.length;
  const seqs = a.rows.map((r) => r.entry).filter(isAuditRow).map((e) => e.seq);
  const among = seqs.length < n ? "the chain's row" : "row";
  return seqs.length > 1 ? `Showing ${rowsText(n)}, ${among} ${seqs[0]} down to row ${seqs[seqs.length - 1]}${seqs.length < n ? " among them" : ""}` : `Showing ${rowsText(n)}`;
}

/**
 * The log's empty state: none written, none matching, a seq page without its row, or a page past the end. It carries
 * the page's one sentence (the foot then has none), and it never says nothing older exists while Older leads somewhere.
 */
function emptyOf(a, query) {
  if (!wantsChain(query) && !wantsMachines(query)) {
    return ui.empty({ status: "idle", icon: "search", title: "No row can match", body: html`A machine's rows have no role, action or outcome, and the console's own rows are of no machine. <a class="link" href="${hrefOf("audit")}">Clear the filters</a>` });
  }
  if (!wantsChain(query) || (auditNarrowed(query) && !auditFiltered(query) && !Number.isSafeInteger(query?.seq))) {
    const machines = !wantsChain(query);
    const body = machines ? `No machine's copy holds a row${auditFiltered(query) ? " that matches" : ""}${query.past ? " from here back" : ""}.` : "This console wrote no row from here back.";
    return ui.empty({ status: "idle", icon: "search", title: auditFiltered(query) ? "No row matches" : "No rows here", body: html`${body} <a class="link" href="${hrefOf("audit")}">Clear the filters</a>` });
  }
  if (auditFiltered(query)) {
    const body = a.stopped
      ? `None of the ${rowsText(a.examined)} searched ${query.before ? "from here" : "from the newest"} matches; Older searches on from there.`
      : query.before ? "No row from here to the oldest matches these filters." : "No row in the log matches these filters.";
    return ui.empty({ status: "idle", icon: "search", title: "No row matches", body });
  }
  if (Number.isSafeInteger(query?.seq)) {
    const s = query.seq;
    const k = a.seek ?? {};
    const title = Number.isSafeInteger(k.newest) && s > k.newest ? `No row ${s} yet` : Number.isSafeInteger(k.first) && s < k.first ? `No row ${s} now` : a.stopped ? `Row ${s} was not reached` : k.by === "misplaced" ? `Row ${s} was not found` : `No row ${s}`;
    return ui.empty({ status: "idle", icon: "audit", title, body: seqSentence(a, s) });
  }
  // A plain page below a cursor with no rows read none there, so there is no Older (`next` is null) and the sentence holds.
  if (query?.before) return ui.empty({ status: "idle", icon: "audit", title: "No rows here", body: "Nothing older is in the log. Newest goes back to the top." });
  return ui.empty({ status: "idle", icon: "audit", title: "The audit log is empty", body: "Every write, sign-in and refusal the console makes is written here." });
}

/**
 * Newest and Older, as the kit's pager draws them (Newest quiet, Older the plain button) while each leads somewhere; a
 * control that leads nowhere is drawn quiet whichever it is, so two disabled controls look alike rather than one of them
 * looking like the live one.
 */
function auditPager(newer, older) {
  const one = (label, href, kind) => ui.btn({ kind: href === null ? ["sm", "ghost"] : kind, label, href: href ?? "", disabled: href === null });
  return html`<span class="pager">${one("Newest", newer, ["sm", "ghost"])}${one("Older", older, "sm")}</span>`;
}

/**
 * The log: newest first, 50 a page, each row by its place in the chain (see the header), a damaged row tinted with the
 * check's sentence beside it, and the pager (Newest goes back to the top with the same filters, Older continues below
 * the page or where a search stopped).
 */
export function auditLog(view) {
  if (view.role !== "operator") return html`<p class="muted">${AUDIT_OPERATORS_ONLY}</p>`;
  const a = view.data?.audit;
  const q = view.query ?? {};
  const sub = !wantsMachines(q) || !a?.machines ? "newest first; every write, sign-in and refusal" : wantsChain(q) ? "newest first, from this console and every machine" : "newest first; what the always-on automations did";
  const head = { title: "Audit log", sub, end: a && typeof a.unreadable !== "string" ? html`<a class="link" href="/api/audit/export${exportQuery(q)}" download>Export</a>` : null };
  if (!a || typeof a.unreadable === "string") {
    const body = a ? `${lead(a.unreadable)}. The next load tries again.` : "The console's log has the reason. The next load tries again.";
    return wfCard({ ...head, body: html`<div class="au-empty">${ui.empty({ status: "attention", icon: "audit", title: "The audit log could not be read", body })}</div>` });
  }
  const used = new Set();
  const rows = a.rows.map((r) => (r.machine === undefined ? rowOf(r, a.chain, used, q) : machineRowOf(r, q)));
  const table = rows.length === 0
    ? html`<div class="au-empty">${emptyOf(a, q)}</div>`
    : ui.tbl({ caption: "Audit log", heads: ["When", "Who", "What", "Kept by"], rows, stack: true });
  const paged = Boolean(q.before) || Boolean(q.past) || Number.isSafeInteger(q.seq);
  const older = typeof a.next === "string" || typeof a.past === "string";
  const pager = auditPager(paged ? auditHref(q, { before: null, past: null, seq: null }) : null, older ? auditHref(q, { before: a.next ?? null, past: a.past ?? null, seq: null }) : null);
  return wfCard({ ...head, body: html`${machineLines(view, a, q)}${table}${ui.tblFoot(rows.length === 0 ? "" : footText(a, q), pager)}` });
}

/** The export's query: the page's filters, and never its place. */
function exportQuery(q) {
  const s = auditQueryString(q, { before: null, past: null, seq: null, message: null });
  return s === "" ? "" : `?${s}`;
}

const listed = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** Above the list: whose word a row is, and each machine whose rows are not all here (the WorkAuditLogCalm card's states). */
function machineLines(view, a, q) {
  const say = (tone, text) => html`<p class="${tone === null ? "wf-say" : `wf-say tone-${tone}`}"><span>${text}</span></p>`;
  if (!wantsMachines(q)) return Number.isSafeInteger(q.seq) || !(q.role || q.action || q.outcome) ? null : html`<div class="wal-says">${say(null, "Role, action and outcome are of this console's own rows, so what the always-on automations did is not in this list.")}</div>`;
  const m = a.machines;
  if (!m) return null;
  if (m.unreadable !== null) return html`<div class="wal-says">${say("attention", "What the always-on automations did could not be read from Valkey, so this list is this console's own rows alone. The next load tries again.")}</div>`;
  const now = view.data?.now ?? view.now ?? Date.now();
  const of = m.list.filter((x) => !q.machine || x.machine === q.machine);
  const lines = [wantsChain(q) ? say(null, "The chain vouches for this console's rows alone. What an always-on automation did is its machine's own record.") : say(null, "These rows are each machine's own record. The chain does not vouch for them.")];
  for (const x of of.filter((s) => s.silent && !s.unreadable)) lines.push(say("attention", html`<b>${x.machine} is silent.</b> It last sent its rows ${ageText(now - x.at)} ago. What its automations did since is not here.`));
  for (const x of of.filter((s) => s.gone && !s.unreadable)) lines.push(say(null, x.copiedBy !== undefined ? html`<b>${x.copiedBy} sends ${x.machine}'s rows too.</b> Both names are in its log folder: ${x.machine} is a name it had, or a machine that shares the folder.` : html`<b>${x.machine} left the fleet.</b> It last sent its rows ${ageText(now - x.at)} ago. What it wrote after that, if anything, is not here.`));
  const older = of.filter((x) => x.older).map((x) => x.machine);
  if (older.length > 0) lines.push(say(null, html`<b>${listed(older)} ${older.length === 1 ? "runs" : "run"} an older release</b>, which sends no rows. Its automations' own pages have them, in a console on that machine.`));
  const unread = of.filter((x) => x.unreadable).map((x) => x.machine);
  if (unread.length > 0) lines.push(say("attention", `The rows of ${listed(unread)} could not be read from Valkey. The next load tries again.`));
  const past = of.some((x) => x.skipped) || m.more > 0;
  if (past) lines.push(say("attention", `This page reads ${AUDIT_MACHINES_MAX} machines, the first by name. Choose one to see another's rows.`));
  if (a.next === null && a.past === null) {
    const full = of.filter((x) => Number.isFinite(x.from));
    const days = of.filter((x) => Number.isSafeInteger(x.days)).map((x) => x.days);
    if (days.length > 0) lines.push(say(null, `A machine's rows stay here for ${Math.min(...days) === Math.max(...days) ? Math.max(...days) : `${Math.min(...days)} to ${Math.max(...days)}`} days${full.length > 0 ? `, or its newest 5,000 (${listed(full.map((x) => x.machine))})` : ""}. The machine keeps them for as long as its own logs.`));
  }
  return html`<div class="wal-says">${lines}</div>`;
}

/** One message from sent to answered, each step with who kept it (`p-wal-message`). Drawn only where the page was opened at one. */
export function auditMessage(view) {
  if (view.role !== "operator" || typeof view.query?.message !== "string") return html``;
  const m = view.data?.auditMessage;
  const close = html`<a class="link" href="${auditHref(view.query, { message: null })}">Close</a>`;
  if (!m) return wfCard({ title: "A message, from start to end", end: close, body: html`<p class="wf-say tone-attention"><span>It could not be read. The next load tries again.</span></p>` });
  const step = (s) => {
    if (s.row === undefined) {
      const to = MESSAGE_TARGET_RE.exec(s.entry.target ?? "")?.[1] ?? "it";
      const what = s.entry.kind === "resident-message-withdraw" ? `took back the message to ${to}` : `sent ${to} a message`;
      return [s.entry.at, html`<b>${s.entry.actor?.name ?? "A person"} ${s.entry.outcome === "ok" ? what : `asked: ${what}. It was ${s.entry.outcome}`}.</b> Kept by the chain, row ${GROUPED.format(s.entry.seq)}${s.state === "ok" ? "" : `, ${AUDIT_OUTCOME_WORDS[s.state]?.word ?? s.state}`}.`];
    }
    const r = s.row;
    const peer = r.peer ?? "it";
    const words = r.event === "message-sent" ? `${r.name} sent ${peer} a message` : r.event === "message-replied" ? `${r.name} answered ${peer}` : r.event === "message-delivered" ? `${r.name} got it from ${peer}` : `${r.name}: refused${r.reason ? `, ${r.reason}` : ""}`;
    return [r.at, html`<b>${words}.</b> Kept by ${s.machine}.`];
  };
  const steps = m.steps.map(step);
  const list = steps.length === 0
    ? html`<p class="wf-say"><span>No row about it is kept here now. A machine's rows stay for 35 days at most.</span></p>`
    : html`<ol class="wq-rounds wal-steps">${steps.map(([at, words]) => html`<li>${exactTimeHtml(msOf(at))}<span>${words}</span></li>`)}</ol>`;
  const gaps = [
    m.unreadable.length > 0 && `The rows of ${listed(m.unreadable)} could not be read, so a step may be missing.`,
    m.unsearched && "This console's own log is too long to search to its end here, so a step a person took may be missing.",
    m.behind?.length > 0 && `Rows of ${listed(m.behind)} may not be here, so a step may be missing.`,
  ].filter(Boolean).map((words) => html`<p class="wf-say tone-attention"><span>${words}</span></p>`);
  const residents = [...new Set(m.steps.filter((s) => s.row !== undefined).map((s) => s.row.name))];
  const open = residents.map((name) => ui.btn({ kind: "sm", label: `Messages of ${name}`, href: `${hrefOf("resident-messages", { name })}` }));
  return wfCard({ title: "A message, from start to end", sub: `${m.id.slice(0, 8)}`, end: close, body: html`${gaps.length === 0 ? null : html`<div class="wal-says wal-says--in">${gaps}</div>`}${list}<p class="wf-sys__l wal-note">Its words are not here. The log keeps their sha256, and they stand on the Messages tab.</p>${open.length ? html`<div class="tk__acts">${open}</div>` : null}` });
}

/**
 * The chain's state, first on the page (the WorkAuditLogCalm card): how far the chain is verified, and when a row is damaged
 * what that means, what to do, and a link to the page that opens at it (`?before=` the place under it, so the damaged
 * row leads that page, and its row id as the fragment). When the line at the break shows no prev that matches the row
 * before it, that row is named too: only such a prev vouches for a row (audit-view.mjs header), so the verified range
 * ends before it and the banner says why.
 */
export function auditChain(view) {
  if (view.role !== "operator") return html``;
  const a = view.data?.audit;
  const c = a?.chain;
  if (!a || !c) return ui.banner({ status: "attention", icon: "chain", title: "The chain could not be checked", body: html`The audit log could not be read, so no row is verified here. ${VERIFY_CMD} walks it on the host.` });
  if (c.state === "unreadable") {
    const why = c.why === "directory" ? "The audit directory could not be read, so no row is verified." : "The check did not run, so no row is verified here.";
    return ui.banner({ status: "attention", icon: "chain", title: "The chain could not be checked", body: html`${why} ${VERIFY_CMD} walks the same chain on the host.` });
  }
  if (c.state === "broken") {
    const label = damagedLabel(a);
    const verified = c.through === null ? "No row could be verified" : `Chain verified through row ${c.through}`;
    const at = placeOf(c.broken.pos);
    const href = at === null ? null : `${hrefOf("audit")}?${new URLSearchParams({ before: `${at[0]}:${Math.max(at[1], 1) + 1}` })}#line-${at[0]}-${at[1]}`;
    const before = c.suspect ? ` Neither can row ${c.suspect.seq}, the row before it: the link between the two does not hold, so the chain cannot tell whether row ${c.suspect.seq} changed.` : "";
    const body = html`${c.broken.reason ? html`The check says: ${c.broken.reason}. ` : null}${lead(label)} and every row after it cannot be trusted.${before} Keep the file as it is and compare it with your last backup; ${VERIFY_CMD} names the same line.`;
    const show = href === null ? null : ui.btn({ kind: ["sm", "primary"], label: "Show the damaged line", href });
    return ui.banner({ status: "failed", icon: "chain", title: `${verified}. ${lead(label)} is damaged.`, body, actions: show });
  }
  if (c.through === null) {
    if ((a.rows ?? []).length === 0) return ui.banner({ status: "ok", icon: "chain", title: "The audit log is empty", body: "The chain starts with the first row the console writes." });
    return ui.banner({ status: "idle", icon: "chain", title: "No row is verified yet", body: "Every row was written after the last check; the next one covers them." });
  }
  const span = c.startsAt !== null && c.from !== null ? `Chain verified from row ${c.from} through row ${c.through}` : `Chain verified through row ${c.through}`;
  const reaped = c.startsAt !== null ? " The log starts there: older rows were reaped by retention, or removed, and the two look alike." : "";
  const fresh = (a.rows ?? []).some((r) => r.state === "unchecked") ? " Rows written since the check say unchecked until the next one." : "";
  return ui.banner({ status: "ok", icon: "chain", title: span, body: `Every row's hash follows the row before it.${reaped}${fresh}` });
}

/**
 * What the role filter says for a role whose word alone would mislead: a bare "Role: none" beside "Role: all" reads as
 * no filter at all. The value stays the role as written (`AUDIT_ACTOR_ROLES`), so a link reads the same.
 */
const ROLE_WORDS = new Map([["none", "none (no session)"]]);

/**
 * The filters (the WorkAuditLogCalm card): a search over who did it, the words of its line, targets and reasons, and a closed list each for who, role, action
 * and outcome, as a plain GET form to the page itself, so a filtered view is a link like any other and needs no script.
 * Who lists the names the rows read so far hold (and the one chosen); role the roles a row's actor is written with
 * (`AUDIT_ACTOR_ROLES`, `none` the role of a row written without a session); action and outcome the worker's closed
 * lists.
 */
export function auditFilter(view) {
  if (view.role !== "operator") return html``;
  const q = view.query ?? {};
  const names = Array.isArray(view.data?.audit?.who) ? view.data.audit.who : [];
  const a = view.data?.audit;
  const machines = (a?.machines?.list ?? []).filter((m) => !m.older).map((m) => m.machine);
  if (typeof q.machine === "string" && !machines.includes(q.machine)) machines.push(q.machine);
  const to = (whose) => auditHref(q, { whose, before: null, past: null, seq: null, machine: null, message: null, ...(whose === "always-on" ? { role: null, action: null, outcome: null } : {}) });
  const whose = q.machine ? "always-on" : q.whose ?? null;
  const tabs = a?.machines === undefined && !q.whose && !q.machine ? null : ui.seg([[null, "Everything"], ["people", "People"], ["always-on", "Always-on"]].map(([value, label]) => ({ label, href: to(value), on: whose === value })), { label: "Whose rows" });
  const pick = (id, name, label, values, value, wordOf = (v) => v) => html`<label class="sr" for="${id}">${label}</label>${ui.select({ id, name, value: value ?? "", options: [{ value: "", label: `${label}: all` }, ...values.map((v) => ({ value: v, label: `${label}: ${wordOf(v)}` }))] })}`;
  const reset = auditNarrowed(q) || Boolean(q.before) || Boolean(q.past) || Number.isSafeInteger(q.seq) ? ui.btn({ kind: "ghost", label: "Clear", href: hrefOf("audit") }) : null;
  return html`${tabs === null ? null : html`<div class="wal-whose">${tabs}</div>`}<form class="filterbar" method="get" action="${hrefOf("audit")}" role="search" aria-label="Filter the audit log"><label class="search">${ui.icon("search")}<input type="search" name="q" value="${q.q ?? ""}" maxlength="${AUDIT_Q_MAX}" placeholder="Search targets and reasons" aria-label="Search targets and reasons" autocomplete="off" spellcheck="false"></label>${pick("au-who", "who", "Who", names, q.who)}${whose === "always-on" ? null : html`${pick("au-role", "role", "Role", AUDIT_ACTOR_ROLES, q.role, (v) => ROLE_WORDS.get(v) ?? v)}${pick("au-action", "action", "Action", CONSOLE_AUDIT_ACTIONS, q.action)}${pick("au-outcome", "outcome", "Outcome", CONSOLE_AUDIT_OUTCOMES, q.outcome)}`}${whose === "people" || (machines.length === 0 && !q.machine) ? null : pick("au-machine", "machine", "Machine", machines, q.machine)}${q.whose ? html`<input type="hidden" name="whose" value="${q.whose}">` : null}${ui.btn({ label: "Filter", type: "submit" })}${reset}</form>`;
}

/** What agents wrote through this host today (UTC), of its own log: a count, a floor where the read stopped, or that it could not be checked. */
function agentWritesText(got) {
  if (!Number.isSafeInteger(got.count) || got.count < 0 || got.unavailable === true) return "Not known: this host's log could not be checked.";
  return html`<a class="link" href="${hrefOf("audit", { role: "agent", action: "write-applied" })}">${got.partial ? "At least " : ""}${plural(got.count, "confirmed write")}</a>, UTC today${got.partial ? ". Not every row was read" : ""}`;
}

/** What the log is (the WorkAuditLogCalm card's side card): the verified range, the damage, the last check, who sees it. */
export function auditAbout(view) {
  if (view.role !== "operator") return html``;
  const a = view.data?.audit;
  const c = a?.chain ?? null;
  const ok = c !== null && c.state !== "unreadable";
  // A broken chain with nothing vouched for has no row to come "yet": the check stopped at the damage.
  const range = !ok ? "not checked" : c.through === null ? (c.state === "broken" ? "none" : "none yet") : c.from !== null && c.from !== c.through ? `rows ${c.from} to ${c.through}` : `row ${c.through}`;
  const label = damagedLabel(a);
  const after = a?.rows?.some((r) => r.state === "unverified") ? "every row after the damaged one" : "any row after the damaged one (none on this page)";
  const pairs = [
    ["Verified", range],
    ["Damaged", label === null ? (ok ? "none" : "not checked") : html`<b class="tinted tone-failed">${label}</b>`],
    ["Not verified", label === null ? (ok ? "none" : "every row") : c.suspect ? `row ${c.suspect.seq} (its link to the damaged row does not hold) and ${after}` : after],
    // Issue #761: the rows an intact chain holds whose action or outcome this console does not know, only when there are
    // any (the check counts them only on an intact chain).
    ...(ok && c.unknown > 0 ? [["Not known to this console", `${rowsText(c.unknown)} (a newer release writes such rows)`]] : []),
    ...(Number.isFinite(c?.checkedAt) ? [["Checked at", exactTimeHtml(c.checkedAt)]] : []),
    // Issue #1706: what agents wrote today, which stood on Home: never a zero that nobody could check.
    ...(view.data?.agentWrites === undefined ? [] : [["Agents wrote today", agentWritesText(view.data.agentWrites)]]),
    ["Each row keeps", "who, what, target, outcome, reason and a hash of the row before"],
    ["Whose rows", "this console's, which the chain holds, and a copy of what each machine's always-on automations did, which it does not"],
    ["Who sees it", "operators only; viewers do not see this page"],
    // Issue #1241: what nobody pressed is not here. A worker writes it, in a file of its own beside its run history.
    ["Not in it", html`what a project's council settles by itself: each worker keeps that in <span class="code">councils/</span> in its logs, and <a class="link" href="${hrefOf("parked")}#p-wtc-all">Needs you</a> shows it for 7 days`],
  ];
  return wfCard({ title: "About this log", body: ui.facts(pairs, { cols: 1 }) });
}

// ---- the page itself (issue #1722, the WorkAuditLogCalm card) -------------------------------------------------------------

const CALM_LINES = 14;
/** The page's own words, for the ledger and the tests. */
export const AUDIT_CALM_WORDS = Object.freeze({
  find: "Who, what or where",
  seal: "Each line holds a seal of the one before it. What an always-on automation did is kept by its machine, and stands outside that chain.",
  whole: "Nothing was changed after the fact",
  broken: "A line was changed after the fact",
  unread: "Whether a line was changed is not known",
  short: "What always-on automations did could not all be read, so this list is not whole.",
});
const initialsOf = (name) => name.replace(/[^A-Za-z0-9]/g, "").slice(0, 2).toLowerCase() || "?";
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);

// A row written since the last check of the chain is read like a checked one: only where a line is changed can its pair not be told.
const writeOf = (r) => (r.machine === undefined && isAuditRow(r.entry) && ["ok", "unchecked"].includes(r.state) && r.entry.ticket && ["write", "write-applied", "login-code"].includes(r.entry.action) ? `${r.entry.ticket} ${r.entry.kind ?? ""} ${r.entry.target ?? ""}` : null);
/**
 * The rows a page draws as one line each (`audited-write.mjs` writes up to three for one change). Its first says only that it was asked, so it
 * goes where a row that says how it ended is on this page: that it failed, that it landed, or what there was to say of it. The one that says it
 * landed goes where there was something to say. A sign-in link that could not be made has two rows of the same kind. On a part of the log, a page back or a search, `part`, one whose end is not here is marked `elsewhere`, and one that no
 * check reached yet `unknown`. `failures` false where a filter leaves out the rows that say something failed.
 */
export function auditCalmRows(rows, { part = false, failures = true } = {}) {
  const noted = (e) => e.action === "write" && e.outcome === "ok" && typeof e.reason === "string" && e.reason !== "";
  const ended = new Set(), said = new Set();
  for (const r of rows) {
    const key = writeOf(r);
    if (key === null) continue;
    if (r.entry.action === "write-applied" || r.entry.outcome !== "ok" || noted(r.entry)) ended.add(key);
    if (noted(r.entry)) said.add(key);
  }
  return rows.flatMap((r) => {
    const key = writeOf(r);
    if (key === null) return [r];
    if (r.entry.action === "write-applied") return said.has(key) && r.entry.outcome === "ok" ? [] : [r];
    if (r.entry.action === "login-code") return r.entry.outcome !== "ok" ? [r] : ended.has(key) ? [] : [failures ? r : { ...r, outcome: "elsewhere" }];
    if (r.entry.action !== "write" || r.entry.outcome !== "ok" || noted(r.entry)) return [r];
    return ended.has(key) ? [] : [r.outcome ? r : part ? { ...r, outcome: "elsewhere" } : r.state === "unchecked" ? { ...r, outcome: "unknown" } : r];
  });
}

function calmLine(r, a, query, now) {
  const line = (at, glyph, words, bad) => html`<li${bad ? html` class="au9-bad"` : null}>${Number.isFinite(at) ? hourHtml(at, now) : html`<time></time>`}<span class="ac-i" aria-hidden="true">${glyph}</span><span>${words}</span></li>`;
  const bolt = ui.icon("bolt", { size: "sm" });
  if (r.machine !== undefined) {
    const did = machineDidWords(r.row);
    const about = did.about === null ? null : typeof r.row.message === "string" ? html`<a class="link" href="${messageHref(query, r.row.message)}">${did.about}</a>` : did.about;
    return line(msOf(r.row.at), bolt, html`<b>${r.row.name}</b> ${did.before}${about}${did.after}`, did.bad);
  }
  if (!isAuditRow(r.entry)) return line(Number.NaN, ui.icon("failed", { size: "sm" }), html`<b>A line here is no line of the log.</b> It was changed, or written by something else.`, true);
  const e = r.entry;
  const name = e.actor?.name ?? null;
  const anonymous = name === null || e.actor?.role === "none";
  const { words, bad } = auditDidWords(e, r.outcome ?? null);
  const who = auditWho(e);
  const message = MESSAGE_TARGET_RE.exec(e.target ?? "");
  const said = message && r.state !== "damaged" && e.kind === "resident-message" && e.outcome === "ok" ? auditDoubt(html`sent <a class="link" href="${messageHref(query, message[2])}">${message[1]} a message</a>`, r.outcome ?? null) : words;
  const doubt = r.state === "ok" ? null : r.state === "unchecked" ? null : html`. <span class="tone-failed tinted">This line can't be trusted.</span>`;
  const glyph = e.action === "serve-started" ? ui.icon("rerun", { size: "sm" }) : e.actor?.role === "agent" ? bolt : anonymous ? ui.icon("shield", { size: "sm" }) : initialsOf(name);
  return line(msOf(e.at), glyph, html`<b>${who}</b> ${said}${Object.hasOwn(REQUEST_GRANT_OF_ACTION, e.kind) && typeof e.for === "string" ? `, for ${e.for}` : null}${doubt}`, bad || doubt !== null);
}

/** The filters as one line: whose rows, a search, and the other filters one press away. */
function calmFilter(view, a) {
  const q = view.query ?? {};
  const whose = q.machine ? "always-on" : q.whose ?? null;
  const to = (value) => auditHref(q, { whose: value, before: null, past: null, seq: null, machine: null, message: null, ...(value === "always-on" ? { role: null, action: null, outcome: null } : {}) });
  const tabs = a?.machines === undefined && !q.whose && !q.machine ? null : ui.seg([[null, "Everything"], ["people", "People"], ["always-on", "Always-on"]].map(([value, label]) => ({ label, href: to(value), on: whose === value })), { label: "Whose rows" });
  const kept = ["whose", "machine", "who", "role", "action", "outcome"].filter((k) => typeof q[k] === "string" && q[k] !== "");
  const more = ["who", "role", "action", "outcome", "machine"].filter((k) => typeof q[k] === "string" && q[k] !== "").length;
  const narrowed = auditNarrowed(q) || Boolean(q.before) || Boolean(q.past) || Number.isSafeInteger(q.seq);
  return html`<div class="flt flt--in">${tabs}<form method="get" action="${hrefOf("audit")}" role="search" aria-label="Find in the audit log">${kept.map((k) => html`<input type="hidden" name="${k}" value="${q[k]}">`)}${ui.searchPill({ name: "q", value: q.q ?? null, max: AUDIT_Q_MAX, label: "Find", placeholder: AUDIT_CALM_WORDS.find })}</form></div><div class="au9-f">${ui.btn({ href: `${auditHref(q)}#p-walc-xfilter`, label: more === 0 ? "More filters" : `More filters, ${more} on`, icon: "chev", kind: ["sm", "ghost"] })}${narrowed ? ui.btn({ href: hrefOf("audit"), label: "Clear", kind: ["sm", "ghost"] }) : null}</div>`;
}

/** `p-walc-log`: a sentence a line, by day, the newest first. What cannot be trusted, a refusal and a crash are red. */
export function auditDays(view) {
  if (view.role !== "operator") return html`<p class="muted">${AUDIT_OPERATORS_ONLY}</p>`;
  const a = view.data?.audit;
  const q = view.query ?? {};
  const now = view.data?.now ?? view.now ?? Date.now();
  if (!a || typeof a.unreadable === "string") return wfCard({ title: "What was done", body: note(a ? `${lead(a.unreadable)}. The next load tries again.` : "The audit log could not be read. The next load tries again.") });
  const end = html`<a class="btn btn--sm" href="/api/audit/export${exportQuery(q)}" download>Export</a>`;
  const paged = Boolean(q.before) || Boolean(q.past) || Number.isSafeInteger(q.seq);
  const all = auditCalmRows(a.rows, { part: paged || auditNarrowed(q), failures: q.outcome === undefined || q.outcome === null || q.outcome === "failed" });
  const at = (r) => (r.machine === undefined ? (isAuditRow(r.entry) ? msOf(r.entry.at) : Number.NaN) : msOf(r.row.at));
  // A page holds more rows than its lines, so what is past them stays one press away, in the table of this same page.
  const shown = all.slice(0, CALM_LINES);
  const groups = [];
  for (const r of shown) {
    const key = Number.isFinite(at(r)) ? dayKey(at(r)) : groups.at(-1)?.key ?? "";
    if (groups.at(-1)?.key !== key) groups.push({ key, rows: [] });
    groups.at(-1).rows.push(r);
  }
  const today = dayKey(now), yesterday = dayKey(now - 86_400_000);
  const dayTitle = (key) => (key === today ? "Today" : key === yesterday ? "Yesterday" : key === "" ? "Not known when" : new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${key}T00:00:00Z`)));
  // By UTC's days here, and by the reader's own once the script runs (`data-days`, script.mjs), as the times beside them.
  const lists = html`<div data-days="${String(now)}">${groups.map((g, i) => html`${i === 0 ? null : html`<h3 class="wf-h3">${dayTitle(g.key)}</h3>`}<ol class="au9">${g.rows.map((r) => calmLine(r, a, q, now))}</ol>`)}</div>`;
  const short = a.machines && wantsMachines(q) && (a.machines.unreadable !== null || a.machines.list.some((x) => x.unreadable && (!q.machine || x.machine === q.machine)));
  const missing = short ? html`<p class="wf-say tone-attention">${ui.mark("fix")}<span>${AUDIT_CALM_WORDS.short} <a class="link" href="#p-walc-xtable">Which</a></span></p>` : null;
  const older = typeof a.next === "string" || typeof a.past === "string" ? auditHref(q, { before: a.next ?? null, past: a.past ?? null, seq: null }) : null;
  const rest = all.length - shown.length;
  const foot = html`<div class="tk__acts">${rest > 0 ? html`<a class="btn btn--sm" href="${`${auditHref(q)}#p-walc-xtable`}">${rest} more of this page</a> ` : null}${older === null ? null : html`<a class="btn btn--sm" href="${older}">Older</a> `}${paged ? html`<a class="btn btn--sm btn--ghost" href="${auditHref(q, { before: null, past: null, seq: null })}">Newest</a>` : null}</div>`;
  return wfCard({ title: groups.length === 0 ? "What was done" : dayTitle(groups[0].key), end, body: html`${calmFilter(view, a)}${missing}${groups.length === 0 ? html`<div class="au-empty">${emptyOf(a, q)}</div>` : lists}${foot}` });
}

/** `p-walc-damage`: a line that was changed after the fact, on top with the way to it. Nothing while there is none. */
export function auditDamage(view) {
  return view.role === "operator" && view.data?.audit?.chain?.state === "broken" ? auditChain(view) : html``;
}

/** `p-walc-whole`: what the chain proves, in words, and what stands outside it. */
export function auditWhole(view) {
  if (view.role !== "operator") return html``;
  const c = view.data?.audit?.chain ?? null;
  const open = html`<a class="link" href="#p-walc-xown">How far it was checked</a>`;
  if (c === null || c.state === "unreadable") return wfCard({ title: AUDIT_CALM_WORDS.unread, body: html`<p class="wf-say tone-attention">${ui.mark("fix")}<span>The check could not run. ${VERIFY_CMD} does the same on this console's machine.</span></p>` });
  if (c.state === "broken") return wfCard({ title: AUDIT_CALM_WORDS.broken, body: html`<p class="wf-say tone-failed">${ui.mark("fix")}<span>${c.through === null ? "No line could be checked before it." : `The ${GROUPED.format(c.through - (c.from ?? 1) + 1)} before it are unbroken.`} ${open}</span></p>` });
  const lines = c.from !== null && c.through !== null ? c.through - c.from + 1 : c.through;
  return wfCard({ title: AUDIT_CALM_WORDS.whole, body: html`<p class="pg-say"><i class="gl-m gl-m--reached tone-ok" role="img" aria-label="Checked" title="Checked">${ui.icon("done", { size: "sm" })}</i><span>${lines === null || lines === undefined ? "No line was checked yet" : `${GROUPED.format(lines)} ${lines === 1 ? "line" : "lines"}, unbroken`}</span></p><p class="wf-sys__l">${AUDIT_CALM_WORDS.seal} ${open}</p>` });
}

/** `p-walc-rest`: the ways on. */
export function auditRest(view) {
  if (view.role !== "operator") return html``;
  const a = view.data?.audit;
  const q = view.query ?? {};
  const newest = (a?.rows ?? []).find((r) => r.machine !== undefined && typeof r.row.message === "string");
  const m = a?.machines ?? null;
  const silent = m === null || m.unreadable !== null ? null : m.list.filter((x) => (x.silent && !x.gone) || x.unreadable).length;
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    newest ? { icon: "comment", title: "A message, from start to end", small: newest.row.peer ? `${newest.row.name} and ${newest.row.peer}` : newest.row.name, href: messageHref(q, newest.row.message) } : null,
    { icon: "chain", title: "Which line is which", small: "row numbers, and who kept it", href: "#p-walc-xtable" },
    { icon: "shield", title: "What a council settled", small: "7 days, in Needs you", href: `${hrefOf("parked")}#p-wtc-all` },
    { icon: "info", title: "About this log", small: "what a line keeps, and who sees it", href: "#p-walc-xstates" },
    { icon: "fleet", title: "Machines that are silent", small: silent === null ? "not known" : silent === 0 ? "none" : String(silent), href: "#p-walc-xtable" },
  ]) });
}
