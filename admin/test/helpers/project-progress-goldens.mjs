/**
 * A project's Progress tab (issue #1668, the WorkProgress card), each state as the whole page. The parts, their states, the weeks and the sentences are
 * what the console's own service makes of facts as a worker keeps them (`progress-world.mjs`); whether main is tested is its own state too.
 */
import { partsDraftAsk, partsDraftDigest } from "@edgehero/pi-dispatch/parts-draft";
import { drawHomeWith } from "./home-health-goldens.mjs";
import { mainCheckOver } from "./main-check-goldens.mjs";
import { makeStates } from "./main-check-states.mjs";
import { drawProjectPage, PAGES_NOW, projectDeps, PROJECTS } from "./project-page-goldens.mjs";
import { PROGRESS_OF, progressWorld } from "./progress-world.mjs";
import { TASKS_NOW, tasksSnapshot } from "./task-goldens.mjs";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const main = makeStates({ now: PAGES_NOW, repo: "acme/web", id: "web-works" });
const TEST = Object.freeze({ index: 10, type: "after_merge", id: "web-works", name: "After a merge on web", forge: "github", repository: "acme/web", paths: ["src/**"], flow: "smoke", main: { proof: "skill", hold: true, fix: "pi:fix", status: false } });
/** A test of main whose job image said nothing of the parts it was asked about. */
const PARTLESS = () => { const s = main.works(); return { ...s, tested: { ...s.tested, partless: true } }; };

/** What a proposal is made with here. */
export const TERMS = Object.freeze({ capMicros: 50_000, provider: "anthropic", model: "claude-sonnet-5-5", needsMicros: 31_000 });
export const PROPOSED = Object.freeze([
  { name: "Orders", test: "an order a person placed is in their list", label: "orders", files: ["src/orders/**"] }, { name: "Search", test: "a word of a product's name finds it", files: ["src/search/**", "src/index/**"] },
  { name: "Sign in", label: "sign-in" }, { name: "Checkout", test: "paying with a new and a saved card", label: "checkout", files: ["src/checkout/**"] },
]);
/** A proposal for `project` as the store holds it (parts-draft.mjs). `other` one asked while the project was another. */
export function draftOf(project, { other = false, ...over } = {}) {
  const ask = partsDraftAsk(project);
  return { v: 1, id: "0f1e2d3c4b5a6978", at: new Date(PAGES_NOW - 60_000).toISOString(), by: "ops", state: "pending", ...ask, same: partsDraftDigest(other ? { ...ask, members: [...ask.members, "github:acme/gone"] } : ask), provider: TERMS.provider, model: TERMS.model, capMicros: TERMS.capMicros, ...over };
}
const proposalOver = ({ terms = TERMS, unread = false, draft = null }, project) => ({ terms: () => terms, latest: async () => (unread ? { unreadable: "error" } : { draft: draft === null ? null : draftOf(project, draft) }) });
export const DONE = Object.freeze({ state: "drafted", proposed: PROPOSED, read: ["github:acme/web"], host: "mini1", costMicros: 8_400, startedAt: new Date(PAGES_NOW - 50_000).toISOString(), endedAt: new Date(PAGES_NOW - 20_000).toISOString() });
const NEW = Object.freeze({ web: null });

/** The page of web, its main tested. `web` other parts, `test: null` no automation that tests main, `parts` what `progressWorld` takes. */
export async function drawProgress({ query = "", id = "web", web = PROGRESS_OF.web, members, test = main.works(), parts = {}, role, readOnly, live, proposal, ...rest } = {}) {
  const projects = PROJECTS.map((p) => (p.id === "web" ? { ...p, progress: web } : p)).map((p) => (p.id === id && members !== undefined ? { ...p, members } : p));
  const deps = { ...(await projectDeps({ projects, parts, triggers: test === null ? [] : [TEST], ...rest })), mainCheck: mainCheckOver({ "web-works": test ?? undefined }), ...(proposal === undefined ? {} : { partsDrafts: proposalOver(proposal, projects.find((p) => p.id === id)) }) };
  return drawProjectPage("project-progress", { query: `id=${id}${query}`, role, readOnly, live, deps });
}
const draw = (opts) => async () => { const got = await drawProgress(opts); if (got.status !== 200) throw new Error(`HTTP ${got.status}`); return got.html; };
const both = (name, opts) => ({ [`${name}.operator`]: draw(opts), [`${name}.viewer`]: draw({ ...opts, role: "viewer" }) });

const WEB = PROGRESS_OF.web.parts;
const LONG_NAME = "Paying with a saved card in ev".padEnd(40, "ery country");
const LONG = Object.freeze({ repair: ["bug", "a-label-that-goes-on-".repeat(3).slice(0, 50)], parts: WEB.map((p, i) => ({ ...p, name: i === 3 ? LONG_NAME : i === 4 ? "W".repeat(40) : p.name, ...(i === 3 && { test: "paying with a new card, a saved card and one that expired, ".repeat(5).slice(0, 200).trim() }), ...(i === 1 && { files: [`${"a-long-folder-name/".repeat(8)}**`] }) })) });
const MORE = ["returns", "gifts", "mail", "reports"];
const TEN = Object.freeze({ repair: ["bug"], parts: [...WEB, ...MORE.map((id) => ({ id, name: `${id[0].toUpperCase()}${id.slice(1)}`, label: id }))] });
const LINES = Object.freeze({ "sign-in": "2344444444", orders: "1223444444", search: "0012344444", checkout: "012234xx34", exports: "0001122222", invoices: "0000011122" });
/** The way the card draws it when a part broke this week and is not fixed. */
export const BROKEN = Object.freeze({ web: { ...LINES, checkout: "012234443x" } });

/** Home of a deployment whose projects have parts: `parts` what `progressWorld` takes, `projects` others. */
export async function drawHomeParts({ role = "operator", parts = {}, projects = PROJECTS } = {}) {
  return drawHomeWith({ role, deps: { projectProgress: progressWorld({ now: TASKS_NOW, projects, ...parts }) }, snapshot: async () => ({ ...(await tasksSnapshot({ running: [], waiting: [], parked: [] })), projects: { projects } }) });
}
const home = (opts) => () => drawHomeParts(opts);

export const PROJECT_PROGRESS_DRAW = Object.freeze({
  ...both("project-progress"),
  "project-progress-agent.viewer": draw({ role: "agent" }),
  "project-progress-read-only.operator": draw({ readOnly: true }),
  ...both("project-progress-none", { id: "docs" }),
  "project-progress-first.operator": draw({ id: "docs", query: "&open=add" }),
  // A week by its address: the one in which Checkout broke, this week, and one that is not kept.
  "project-progress-week.operator": draw({ query: "&week=2026-09-14" }),
  "project-progress-this-week.operator": draw({ query: "&week=2026-10-05" }),
  "project-progress-week-gone.operator": draw({ query: "&week=2020-01-06" }),
  ...both("project-progress-broke", { parts: { lines: BROKEN } }),
  ...both("project-progress-year", { query: "&range=year" }),
  "project-progress-add.operator": draw({ query: "&open=add" }),
  "project-progress-part.operator": draw({ query: "&open=part&of=checkout" }),
  "project-progress-part-gone.operator": draw({ query: "&open=part&of=no-such-part" }),
  "project-progress-repair.operator": draw({ query: "&open=repair" }),
  // Marked by a person, where nothing tests main: it works, and is never proven.
  "project-progress-marked.operator": draw({ test: null, query: "&open=part&of=exports&week=2026-09-14", parts: { marked: { exports: { by: "sam", at: PAGES_NOW - 23 * DAY } } } }),
  "project-progress-old-image.operator": draw({ test: PARTLESS() }),
  // Weeks nobody kept, one a newer release wrote, and labels that could not be read.
  ...both("project-progress-gaps", { parts: { gone: [2, 3], newer: [5], unsure: true } }),
  ...both("project-progress-unread", { parts: { down: true } }),
  "project-progress-no-picture.operator": draw({ parts: { pictures: [] } }),
  "project-progress-photo-waits.operator": draw({ parts: { pictures: [], waits: true } }),
  "project-progress-away.operator": draw({ parts: { host: "mini9" } }),
  "project-progress-decided.operator": draw({ query: "&week=2026-09-28", parts: { decided: [{ question: "How do exports leave the shop?", answer: "Exports go out as a file.", by: "ops", at: Date.UTC(2026, 9, 1, 9) }] } }),
  "project-progress-long.operator": draw({ web: LONG, query: "&open=part&of=checkout" }),
  "project-progress-many.operator": draw({ web: TEN, parts: { lines: { web: { ...LINES, returns: "4444444444", gifts: "0000000000", mail: "11111x1112", reports: "2222233333" } } } }),
  // Let pi propose parts: the button with none named and beside a list, each place a proposal can stand, its form, and what it left to add later.
  "project-progress-propose.operator": draw({ ...NEW, proposal: {} }),
  "project-progress-propose-more.operator": draw({ proposal: {} }),
  "project-progress-propose-short.operator": draw({ ...NEW, proposal: { terms: { ...TERMS, needsMicros: 62_535 } } }),
  "project-progress-proposal-pending.operator": draw({ ...NEW, proposal: { draft: {} } }),
  "project-progress-proposal-running.operator": draw({ proposal: { draft: { state: "running", host: "mini1", startedAt: new Date(PAGES_NOW - 50_000).toISOString() } } }),
  ...both("project-progress-proposal-done", { ...NEW, proposal: { draft: DONE } }),
  "project-progress-proposal-form.operator": draw({ ...NEW, query: "&open=proposed", proposal: { draft: DONE } }),
  "project-progress-proposal-form-repos.operator": draw({ ...NEW, members: ["github:acme/web", "forgejo:acme/pay"], query: "&open=proposed", proposal: { draft: { ...DONE, proposed: [...PROPOSED.slice(0, 3), { name: "Paying", files: ["pay/**"], repo: "forgejo:acme/pay" }] } } }),
  "project-progress-proposal-left.operator": draw({ proposal: { draft: { ...DONE, other: true, proposed: [...PROPOSED, { name: "Gift cards", label: "gifts" }] } } }),
  "project-progress-proposal-known.operator": draw({ proposal: { draft: { ...DONE, proposed: PROPOSED.slice(0, 2) } } }),
  "project-progress-proposal-ended.operator": draw({ ...NEW, proposal: { draft: { state: "failed", why: "stopped", reason: "max-minutes", host: "mini1", costMicros: 8_400 } } }),
  "project-progress-proposal-gone.operator": draw({ query: "&open=proposed", proposal: {} }),
  "project-progress-proposal-failed.operator": draw({ ...NEW, proposal: { draft: { state: "failed", why: "no-draft", host: "mini1", costMicros: 8_400 } } }),
  "project-progress-proposal-expired.operator": draw({ ...NEW, proposal: { draft: { state: "expired" } } }),
  "project-progress-proposal-lost.operator": draw({ proposal: { draft: { state: "lost", host: "mini1" } } }),
  "project-progress-proposal-unread.operator": draw({ ...NEW, proposal: { unread: true } }),
  "project-progress-proposal-read-only.operator": draw({ ...NEW, readOnly: true, proposal: { draft: DONE } }),
  // On Home: a line for each project with parts, the one that has a broken part first; a viewer's counts; and a store that did not answer.
  "overview-progress.operator": home({ parts: { lines: { api: { keys: "4444444444", orders: "3444444444", webhooks: "1223444444", "rate-limits": "0000112223", exports: "0012222222" }, billing: { plans: "4444444444", payments: "3444444444", invoices: "0011222222", exports: "0000000111" }, ...BROKEN } } }),
  "overview-progress.viewer": home({ role: "viewer" }),
  "overview-progress-unread.operator": home({ parts: { down: true } }),
});
export const PROJECT_PROGRESS_STATES = Object.freeze(Object.keys(PROJECT_PROGRESS_DRAW));
