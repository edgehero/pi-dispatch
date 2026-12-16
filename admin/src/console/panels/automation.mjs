/**
 * Automation's All (issue #1259, the AutomationScreen card): everything that starts work on its own, in one list. The
 * triggers file's rules (a watch rule and a merge grant among them, named as such), the residents and the dispatchers,
 * each with what starts it and its state, and a link to its own page; the tabs narrow it to one kind, each kind's page as
 * before. "What could start a run without me?" had five answers in five places; this is the one list, and the kill
 * switch (on Fleet) stays the one way to stop them all.
 *
 * Drawn from what the pages it links already read: the snapshot's triggers file and residents (without the fleet chat,
 * issue #1292: it acts only while a person is in the chat), and the dispatchers' list. Nothing here is new data, and nothing is written: each row's actions are on its own page. A roadmap's drive and
 * a project's council join the list when they are built (#1254, #1242).
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { snapshotMissingText } from "./common.mjs";
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { triggerOn } from "./config.mjs";
import { RESIDENT_STATE_WORDS, listedResidentsOf } from "./residents.mjs";

/** The kinds the list names, in its order, each with the tab that holds its own page. */
export const AUTOMATION_KINDS = Object.freeze([
  Object.freeze({ kind: "trigger", word: "Trigger", plural: "Triggers", page: "triggers" }),
  Object.freeze({ kind: "watch", word: "Watch rule", plural: "Watch rules", page: "watch" }),
  Object.freeze({ kind: "merge", word: "Merge grant", plural: "Merge grants", page: "triggers" }),
  Object.freeze({ kind: "resident", word: "Resident", plural: "Residents", page: "residents" }),
  Object.freeze({ kind: "dispatcher", word: "Dispatcher", plural: "Dispatchers", page: "dispatchers" }),
]);

/** What starts a triggers-file rule, in the file's own words (Settings' `triggerOn`), and on which forge. */
const startsOf = (t) => `${triggerOn(t)}${typeof t?.forge === "string" && t.type !== "cron" && t.type !== "watch" ? ` on ${t.forge}` : ""}`;

/**
 * The rows: `{ rows, unread }`, `rows` each `{ kind, name, href, starts, state }` and `unread` the kinds whose source
 * could not be read (a triggers file that cannot be read or does not load, residents not read, the dispatchers' list
 * unavailable), so a count of them is "not known" rather than none; or null where the snapshot was not read. A triggers
 * file that does not exist, or is not configured, holds no rule, and says so as none.
 */
export function automationRows(view) {
  const s = view?.data?.snapshot ?? null;
  if (s === null) return null;
  const rows = [];
  const unread = new Set();
  const file = s.triggers;
  if (!file || file.unreadable || file.invalid) for (const k of ["trigger", "watch", "merge"]) unread.add(k);
  const triggers = Array.isArray(file?.triggers) ? file.triggers : [];
  triggers.forEach((t, position) => {
    const index = Number.isSafeInteger(t?.index) ? t.index : position;
    // A merge grant is its trigger's `mergeGrant` (`mergeGrantShown`), in shadow or merge mode.
    const merge = typeof t?.mergeGrant?.mode === "string" ? t.mergeGrant.mode : null;
    const kind = t?.type === "watch" ? "watch" : merge !== null ? "merge" : "trigger";
    const what = t?.command ? `command ${t.command}` : typeof t?.flow === "string" ? `flow ${t.flow}` : "its flow";
    // Issue #1359: off and spent before what it would do, since neither starts anything. A one-shot that has run said "on" here.
    const state = t?.off === true ? "off" : t?.disarmed ? "spent" : merge !== null ? `merges in ${merge} mode` : "on";
    rows.push({ kind, name: automationName(t, index, () => `Trigger ${index + 1}`), href: hrefOf("trigger", { index }), starts: html`${startsOf(t)}, runs ${what}`, state });
  });
  // Issue #1292: the fleet chat is the console's own helper, not work that starts on its own: it answers a person.
  const rs = listedResidentsOf(view);
  if (rs === null || rs.state === "file-unreadable" || rs.state === "file-invalid") unread.add("resident");
  for (const r of Array.isArray(rs?.rows) ? rs.rows : []) {
    const word = (RESIDENT_STATE_WORDS[r.state] ?? RESIDENT_STATE_WORDS.unknown)[2];
    rows.push({ kind: "resident", name: r.name, href: hrefOf("resident", { name: r.name }), starts: "runs all the time, on its host", state: word });
  }
  const d = view?.data?.dispatchers;
  const list = d?.list;
  if (!d || d.unavailable || !list || list.unreadable || list.invalid || !Array.isArray(list.rows)) unread.add("dispatcher");
  for (const row of Array.isArray(list?.rows) ? list.rows : []) {
    if (typeof row?.id !== "string") continue;
    const state = row.unavailable ? "not known" : row.paused ? "paused" : typeof row.mode === "string" ? `${row.mode} mode` : "shadow mode";
    rows.push({ kind: "dispatcher", name: row.id, href: hrefOf("dispatchers", { id: row.id }), starts: "its watch rules' findings", state });
  }
  return { rows, unread };
}

/** `p-auto-all`: the list. */
export function automationAll(view) {
  const got = automationRows(view);
  if (got === null) return ui.card({ title: "Everything that starts work on its own", body: html`<p class="note">${snapshotMissingText(view)}</p>` });
  const { rows, unread } = got;
  const words = Object.fromEntries(AUTOMATION_KINDS.map((k) => [k.kind, k.word]));
  const missing = AUTOMATION_KINDS.filter((k) => unread.has(k.kind) && k.kind !== "merge" && k.kind !== "watch").map((k) => k.plural.toLowerCase());
  const note = missing.length === 0 ? null : html`<p class="note">Not known: the ${missing.join(" and the ")} could not be read, so the list may lack some of them.</p>`;
  const body = rows.length === 0 && missing.length === 0
    ? ui.empty({ status: "idle", icon: "bolt", title: "Nothing starts work on its own", body: "The triggers file declares no rule, no resident and no dispatcher. Add a trigger, or apply a starter." })
    : ui.tbl({
      label: "Everything that starts work on its own",
      stack: true,
      heads: [{ label: "Kind", l: "" }, { label: "Name", l: "" }, { label: "What starts it", l: "" }, { label: "State", l: "" }],
      rows: rows.map((r) => [words[r.kind], { html: html`<a class="link" href="${r.href}">${r.name}</a>`, id: true }, { html: r.starts, wide: true }, r.state]),
    });
  return ui.card({ title: "Everything that starts work on its own", sub: missing.length === 0 ? `${rows.length} in all` : rows.length > 0 ? `at least ${rows.length}` : null, body: html`${note}${rows.length === 0 && missing.length > 0 ? null : body}` });
}

/** `p-auto-kinds`: how many of each kind, each a link to its tab, and Check an event. */
export function automationKinds(view) {
  const got = automationRows(view);
  if (got === null) return null;
  const items = AUTOMATION_KINDS.map((k) => {
    const n = got.rows.filter((r) => r.kind === k.kind).length;
    return [k.plural, got.unread.has(k.kind) ? "not known" : html`<a class="link" href="${hrefOf(k.page)}">${n}</a>`];
  });
  return ui.card({ title: "By kind", body: html`${ui.facts(items, { cols: 1 })}<p><a class="link" href="${hrefOf("trigger-check")}">Check an event</a>: which of them a hypothetical event would start.</p>` });
}

/** `p-auto-held`: what of them records without starting (shadow mode) or is paused, and the one way to stop them all. */
export function automationHeld(view) {
  const got = automationRows(view);
  if (got === null) return null;
  const { rows } = got;
  const shadow = rows.filter((r) => /shadow/.test(r.state)).length;
  const paused = rows.filter((r) => /paused/i.test(r.state)).length;
  const off = rows.filter((r) => r.state === "off").length;
  return ui.card({ title: "In shadow or paused", body: html`<p><b>${shadow} in shadow</b>: ${shadow === 1 ? "it records" : "they record"} what ${shadow === 1 ? "it" : "they"} would start and ${shadow === 1 ? "starts" : "start"} nothing. ${paused === 0 ? "None paused." : `${paused} paused.`}${off === 0 ? "" : ` ${off} switched off.`}</p><p class="muted">The kill switch, on <a class="link" href="${hrefOf("fleet")}">Fleet</a>, stops them all.</p>` });
}
