/**
 * Issue #1271: Runs > Kept pages, drawn by the production page table over what `fleet.keptFiles` answers: the WorkKeptPagesCalm
 * card's own rows, and each thing the page says of a host or a store that was not read whole.
 */
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";

const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
const run = (id, name, over = {}) => ({ run: id, name, size: 8_192, type: "text/plain", at: iso(NOW - HOUR), until: iso(NOW + 90 * 24 * HOUR), host: "mini1", ...over });
const always = (name, over = {}) => ({ resident: "triage", name, size: 41_984, type: "text/plain", at: iso(NOW - 6 * 60_000), until: null, host: "mini2", ...over });

export const KEPT_ENTRIES = Object.freeze([
  always("decisions.html"),
  run("gh-4c2e", "screenshot-after.png", { type: "image/png", size: 217_088, at: iso(NOW - 52 * 60_000) }),
  run("gh-4c2e", "screenshot-before.png", { type: "image/png", size: 212_992, at: iso(NOW - 52 * 60_000) }),
  run("gh-91c3", "trace.zip", { type: "application/octet-stream", size: 3_072, at: iso(NOW - 28 * HOUR) }),
  always("report-1-oct.html", { at: iso(NOW - 7 * 24 * HOUR), left: true, until: iso(NOW + 6 * 24 * HOUR) }),
]);
const REQUEST_FILE = Object.freeze(run("gh-2f6a", "plan-of-the-limits.png", { type: "image/png", size: 90_112, at: iso(NOW - 26 * 60_000), request: true }));
const read = (name, over = {}) => ({ name, self: name === "mini1", state: "read", cut: false, unread: 0, ...over });
const unread = (name, why) => ({ name, self: false, state: "unread", why });
/** Three hosts read whole, as `fleet.keptFiles` answers them for anyone but an operator. */
export const KEPT_WHOLE = Object.freeze({ entries: KEPT_ENTRIES, next: null, hosts: [read("mini1"), read("mini2"), read("build3")], stopped: [], registry: "read" });

/** What is pinned on Home: a page its automation follows, an image, and one whose machine no longer has it. */
export const KEPT_PINS = Object.freeze({ unreadable: 0, pins: [
  { id: "resident|mini2|triage|decisions.html", kind: "resident", host: "mini2", subject: "triage", name: "decisions.html", type: "text/plain", by: { role: "resident", who: "triage" }, at: NOW - 3 * HOUR },
  { id: "run|mini1|gh-4c2e|screenshot-after.png", kind: "run", host: "mini1", subject: "gh-4c2e", name: "screenshot-after.png", type: "image/png", by: { role: "operator", who: "ops" }, at: NOW - 2 * HOUR },
  { id: "run|mini1|gh-40a1|plan-v1.html", kind: "run", host: "mini1", subject: "gh-40a1", name: "plan-v1.html", type: "text/plain", by: { role: "operator", who: "sam" }, at: NOW - HOUR, gone: true },
] });

/** The page over `kept`, `what` the reader answered with: a function of what it was asked, so an operator's list can differ. */
export async function drawKept({ role = "operator", chat = false, query = "", kept = KEPT_WHOLE, readOnly = false, pins = null } = {}) {
  const parsed = parsePageQuery("kept-pages", new URLSearchParams(query));
  if (parsed.refusal) throw new Error(parsed.refusal);
  const fleet = { parkedCount: async () => 1, keptFiles: async (asked) => { if (kept instanceof Error) throw kept; const got = typeof kept === "function" ? kept(asked) : kept; return got?.hosts ? { requestFiles: asked.operator, ...got } : got; } };
  const data = await loadPageData("kept-pages", parsed.query, { now: () => NOW, env: {}, fleet, ...(pins === null ? {} : { pins: { read: async () => pins } }) }, { role, ...(chat ? { chat: true } : {}) });
  return String((await renderPage("kept-pages", { session: { id: `s-kept-${role}`, name: role === "operator" ? "ops" : "watcher", role }, query: parsed.query, data, readOnly })).html);
}
/** What the reader answers by who asked: the file a request named in an operator's list alone. */
const byRole = ({ operator }) => (operator ? { ...KEPT_WHOLE, entries: [KEPT_WHOLE.entries[0], REQUEST_FILE, ...KEPT_WHOLE.entries.slice(1)] } : KEPT_WHOLE);

const LONG = "a-host-with-a-name-of-sixty-four-characters-that-has-to-break-ok";
export const KEPT_DRAW = Object.freeze({
  "kept-pages.operator": () => drawKept({ kept: byRole }),
  "kept-pages.viewer": () => drawKept({ role: "viewer", kept: byRole }),
  // Issue #1706: with what Home has pinned, where Unpin is.
  "kept-pages-pinned.operator": () => drawKept({ kept: byRole, pins: KEPT_PINS }),
  "kept-pages-pinned.viewer": () => drawKept({ role: "viewer", kept: byRole, pins: KEPT_PINS }),
  "kept-pages-readonly.operator": () => drawKept({ kept: byRole, readOnly: true }),
  // A page with more behind it, and the page behind it, from a host that was cut and one that could not read a folder.
  "kept-pages-older.operator": () => drawKept({ query: `before=${NOW - 6 * 60_000}&resident=triage&name=decisions.html`, kept: { ...KEPT_WHOLE, entries: KEPT_ENTRIES.slice(1), next: { at: KEPT_ENTRIES[4].at, resident: "triage", name: KEPT_ENTRIES[4].name }, hosts: [read("mini1", { cut: "older" }), read("mini2", { unread: 2 }), read("build3")] } }),
  "kept-pages-empty.viewer": () => drawKept({ role: "viewer", kept: { ...KEPT_WHOLE, entries: [] } }),
  "kept-pages-empty.operator": () => drawKept({ kept: { ...KEPT_WHOLE, entries: [] } }),
  "kept-pages-behind-empty.operator": () => drawKept({ query: `before=${NOW}&id=gh-1&name=a.txt`, kept: { ...KEPT_WHOLE, entries: [] } }),
  // Each reason a host gave no list, one that is not running, and the list of running hosts read in part.
  "kept-pages-part.operator": () => drawKept({ kept: { ...KEPT_WHOLE, hosts: [read("mini1"), unread("build3", "no-answer"), unread("build4", "busy"), unread("build5", "earlier"), unread("build6", "unreadable"), unread("build7", "not-asked")], entries: KEPT_ENTRIES.slice(1, 4), stopped: ["mini2"], registry: "partial" } }),
  "kept-pages-part-empty.viewer": () => drawKept({ role: "viewer", kept: { ...KEPT_WHOLE, entries: [], hosts: [read("mini1", { cut: "any" }), unread("mini2", "no-answer")] } }),
  // A host whose clock was ahead: its file stands last, with no date.
  "kept-pages-clock.operator": () => drawKept({ kept: { ...KEPT_WHOLE, hosts: [read("mini1"), read("mini2"), read("build3", { ahead: 1 })], entries: [...KEPT_ENTRIES.slice(0, 3), { ...KEPT_ENTRIES[1], host: "build3", at: "9999-01-01T00:00:00.000Z", until: "9999-01-31T00:00:00.000Z", ahead: true }] } }),
  "kept-pages-hosts-unread.operator": () => drawKept({ kept: { ...KEPT_WHOLE, entries: KEPT_ENTRIES.slice(1, 4), hosts: [read("mini1")], registry: "unread" } }),
  "kept-pages-unread.viewer": () => drawKept({ role: "viewer", kept: new Error("ECONNREFUSED") }),
  "kept-pages-long-names.operator": () => drawKept({ kept: { ...KEPT_WHOLE, hosts: [read("mini1"), read(LONG)], entries: [run(`gh-${"1b2c3d4e-5f60-4718-9a0b-c1d2e3f4a5b6"}-r2`, `${"a-kept-file-with-a-long-name-".repeat(2)}x.html`, { host: LONG }), always("p.html", { resident: "a-resident-with-24-chars", host: LONG })] } }),
});
