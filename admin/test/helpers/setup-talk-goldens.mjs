/**
 * Setting pi-dispatch up (issue #1762): each state of Set up's one question, of the talk and of Home's line for them, drawn through the real
 * read, page load and render. Only what answers from the machine is made up: what it holds, how ready it is, and what a look would say.
 */
import assert from "node:assert/strict";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { SETUP_ACTIONS } from "../../src/setup-view.mjs";

export const TALK_AT = Date.UTC(2026, 11, 29, 9, 30);
const ready = { state: "ready" };
/** The machine as `makeTalkHost.view` tells it: ready but for the parts named. */
export const machineOf = (parts = {}, over = {}) => {
  const all = { queue: ready, proxy: ready, worker: ready, image: ready, ...parts };
  return { ready: Object.values(all).filter((p) => p.state === "ready").length, of: 4, parts: all, engine: "docker", failed: null, listen: null, ...over };
};
export const PLACE = Object.freeze({ app: null, forge: null, connected: false, found: [], more: 0, repos: [], folder: null, wantsFolder: false });
/** What was said so far, as `createSetupTalk.read` gives it. */
export const talkSo = (step, over = {}) => ({ step, by: "ops", names: { ops: "Sam" }, picks: ["fix", "docs"], own: null, extra: {}, change: { usd: {}, homes: {} }, ...over, place: { ...PLACE, ...over.place } });
const ON_GITHUB = { forge: "github", connected: true, found: ["acme/web", "acme/docs"], repos: ["acme/web", "acme/docs"] };
export const LOOK = Object.freeze({
  name: "Sam", projects: [{ id: "web", name: "web", member: "github:acme/web", usd: 10, held: false }, { id: "docs", name: "docs", member: "github:acme/docs", usd: 6, held: false }], cap: 16,
  payer: { kind: "subscription", provider: "anthropic" }, strong: "anthropic/claude-opus-5-5", cheap: "anthropic/claude-sonnet-5", does: [{ key: "fix", home: "web and docs", place: "repo" }, { key: "docs", home: "docs", place: "repo" }],
  cannot: [], own: null, forge: "github", folder: null, repos: ["acme/web", "acme/docs"], homes: { docs: "acme/docs" },
  files: [{ file: "projects.json", before: "[]\n", after: `${JSON.stringify([{ id: "web", repos: ["github:acme/web"] }], null, 2)}\n` }],
});
const CLAUDE = { id: "anthropic", provider: "anthropic", name: null, plan: "Claude Max", signedIn: true };
const ISSUES = [{ number: 41, title: "Export button does nothing in Safari" }, { number: 38, title: "Date picker opens on the wrong month" }, { number: 36, title: "Typo in the invoice mail" }];

/** What the console hands the pages (`cli.mjs` `setupTalk`), from what is given. */
export function talkDeps({ talk = null, unread = false, machine = machineOf(), undoable = false, halfway = false, fresh = true, logins = { logins: [] }, held = [], github = null, plan = { look: LOOK, digest: "d".repeat(64) }, starts = { project: "web", with: `0.${"e".repeat(64)}`, label: "pi:fix" }, issues = { issues: ISSUES } } = {}) {
  return {
    talk: { read: () => (unread ? { unread: true } : { talk }), undoPlan: () => (undoable ? { at: TALK_AT, halfway } : null), fresh: () => fresh, held: () => ({ held }), plan: async () => plan, starts: () => starts },
    host: { available: () => machine !== null, view: () => machine, github: () => github, look: async ({ look }) => (look === "logins" ? logins : look === "issues" ? issues : { refusal: "unavailable" }) },
    hostName: () => "mini1",
  };
}
const SESSIONS = { operator: { name: "ops", role: "operator" }, viewer: { name: "watcher", role: "viewer" }, agent: { name: "bot", role: "agent" } };

/** A page's HTML. `settle`: what no page waits for has come, as at its next update. */
export async function drawTalk(page, { role = "operator", readOnly = false, query = "", snapshot = undefined, change = () => {}, deps = {}, settle = false, flash = null, live = false, start = { ask: null }, ...talk } = {}) {
  const parsed = parsePageQuery(page, query);
  assert.ok(parsed.query, parsed.refusal);
  const shot = snapshot === undefined ? await quietFleet() : snapshot;
  if (shot !== null) change(shot);
  const all = {
    now: () => TALK_AT, env: {}, deployment: { folder: "pi-dispatch" }, setupTalk: talk.setupTalk === null ? null : talkDeps(talk), fleet: { snapshot: async () => { if (shot === null) throw new Error("down"); return shot; }, parkedCount: async () => 0, newTask: { startOf: async () => start } },
    setup: () => ({ enabled: true, actions: [...SETUP_ACTIONS], services: { worker: { state: "running" }, receiver: { state: "not-installed" } }, progress: [] }), ...deps,
  };
  const who = live ? { role: undefined, live: true, readOnly } : { role, readOnly, person: SESSIONS[role].name };
  let data = await loadPageData(page, parsed.query, all, who);
  if (settle) data = await loadPageData(page, parsed.query, all, who);
  const ctx = { query: parsed.query, session: SESSIONS[role], data, readOnly, theme: null, flash };
  if (live) return Object.fromEntries((await pagePanels(page, ctx)).map(({ id, html }) => [id, String(html)]));
  const got = await renderPage(page, ctx);
  assert.equal(got.status, 200, `${page} is drawn`);
  return String(got.html);
}
/** A fleet with nothing in it yet but mini1, all of it read. */
async function quietFleet() {
  const { firstRun } = await import("./panel-goldens.mjs");
  return { ...firstRun(), at: TALK_AT, readAt: TALK_AT, everRan: false, doctorSelf: "mini1" };
}
const MADE = { undoable: true, fresh: false };
const FIRST_RUN = { jobId: "gh-1a2b", kind: "github", target: "acme/web#41", project: "web", flow: "fix", outcome: "completed", reason: "completed", startedAt: new Date(TALK_AT - 60 * 60_000).toISOString(), endedAt: new Date(TALK_AT - 29 * 60_000).toISOString() };
export const ran = (over = {}) => (s) => { s.everRan = true; s.runs = [{ ...FIRST_RUN, ...over }]; s.runsDay = { runs: s.runs, partial: false }; };

export const SETUP_TALK_DRAW = Object.freeze({
  "setup-ask.operator": () => drawTalk("setup", { logins: { logins: [CLAUDE] }, machine: machineOf({ image: { state: "working" } }) }),
  "setup-ask-empty.operator": () => drawTalk("setup"),
  "setup-ask.viewer": () => drawTalk("setup", { role: "viewer" }),
  "setup-ask-signin.operator": () => drawTalk("setup", { query: "login=anthropic" }),
  "setup-ask-google.operator": () => drawTalk("setup", { query: "login=google-ai-ultra" }),
  "setup-ask-key.operator": () => drawTalk("setup", { query: "by=key" }),
  "setup-ask-stuck.operator": () => drawTalk("setup", { machine: machineOf({ queue: { state: "failed", reason: "engine" }, proxy: { state: "waiting" }, worker: { state: "waiting" }, image: { state: "waiting" } }, { failed: { part: "queue", reason: "engine" }, saw: "Cannot connect to the Docker daemon" }) }),
  "setup-by-hand.operator": () => drawTalk("setup", { query: "by=hand" }),
  "talk-name.operator": () => drawTalk("setup-talk"),
  "talk-jobs.operator": () => drawTalk("setup-talk", { talk: talkSo("jobs") }),
  "talk-jobs-own.operator": () => drawTalk("setup-talk", { talk: talkSo("jobs", { picks: [], own: "write our board minutes" }) }),
  "talk-where.operator": () => drawTalk("setup-talk", { talk: talkSo("where") }),
  "talk-hub.operator": () => drawTalk("setup-talk", { talk: talkSo("where", { place: { forge: "github" } }) }),
  "talk-hub-waiting.operator": () => drawTalk("setup-talk", { talk: talkSo("where", { place: { forge: "github" } }), github: { id: "c".repeat(32), step: "waiting" } }),
  "talk-hub-choosing.operator": () => drawTalk("setup-talk", { talk: talkSo("where", { place: { forge: "github" } }), github: { id: "c".repeat(32), step: "choosing", slug: "pi-dispatch-mini1" } }),
  "talk-hub-stopped.operator": () => drawTalk("setup-talk", { talk: talkSo("where", { place: { forge: "github" } }), github: { id: "c".repeat(32), step: "stopped", reason: "callback-timeout" } }),
  "talk-hub-made.operator": () => drawTalk("setup-talk", { talk: talkSo("where", { place: { forge: "github", app: "pi-dispatch-mini1" } }), github: { id: "c".repeat(32), step: "stopped", reason: "session-timeout", slug: "pi-dispatch-mini1" } }),
  "talk-repositories-none.operator": () => drawTalk("setup-talk", { talk: talkSo("where", { place: { forge: "github", connected: true, app: "pi-dispatch-mini1" } }) }),
  "talk-halfway.operator": () => drawTalk("setup-talk", { ...MADE, halfway: true, talk: talkSo("look", { place: ON_GITHUB }) }),
  "talk-git.operator": () => drawTalk("setup-talk", { talk: talkSo("where", { place: { forge: "gitlab" } }) }),
  "talk-repositories.operator": () => drawTalk("setup-talk", { talk: talkSo("where", { place: { ...ON_GITHUB, found: Array.from({ length: 11 }, (_, i) => `acme/part-${i + 1}`), repos: [], more: 4 } }) }),
  "talk-folder.operator": () => drawTalk("setup-talk", { talk: talkSo("where", { picks: ["digest"], place: { wantsFolder: true } }) }),
  "talk-more.operator": () => drawTalk("setup-talk", { talk: talkSo("where", { picks: ["digest"], place: { folder: "/Users/sam/notes" } }) }),
  "talk-look.operator": () => drawTalk("setup-talk", { talk: talkSo("look", { place: ON_GITHUB }) }),
  "talk-look-long.operator": () => drawTalk("setup-talk", { machine: machineOf({ image: { state: "working" } }), talk: talkSo("look", { own: "write our board minutes", picks: ["fix", "docs", "review", "posts"], place: ON_GITHUB }), plan: { digest: "d".repeat(64), look: { ...LOOK, own: "write our board minutes", does: [...LOOK.does, { key: "review", home: "web and docs", place: "repo" }], cannot: [{ key: "posts", why: "folder" }] } } }),
  "talk-look-no-model.operator": () => drawTalk("setup-talk", { talk: talkSo("look", { place: ON_GITHUB }), plan: { refusal: "Sign in with a subscription, or give a key, first.", needs: "model" } }),
  "talk-task.operator": () => drawTalk("setup-talk", { ...MADE, talk: talkSo("task", { place: ON_GITHUB }), settle: true }),
  "talk-task-reading.operator": () => drawTalk("setup-talk", { ...MADE, talk: talkSo("task", { place: ON_GITHUB }) }),
  "talk-task-none.operator": () => drawTalk("setup-talk", { ...MADE, talk: talkSo("task", { place: ON_GITHUB }), settle: true, issues: { issues: [] } }),
  "talk-by-itself.operator": () => drawTalk("setup-talk", { ...MADE, talk: talkSo("task", { picks: ["digest", "monday"], place: { folder: "/Users/sam/notes" } }) }),
  "talk-not-started.operator": () => drawTalk("setup-talk", { ...MADE, talk: talkSo("task", { place: ON_GITHUB }), query: "started=github%3Aacme%2Fweb%2341", start: { ask: { state: "refused", why: "not-open", by: "ops", at: new Date(TALK_AT).toISOString() } } }),
  "talk-moves.operator": () => drawTalk("setup-talk", { ...MADE, talk: talkSo("task", { place: ON_GITHUB }), query: "started=github%3Aacme%2Fweb%2341" }),
  "talk-viewer.viewer": () => drawTalk("setup-talk", { role: "viewer", talk: talkSo("jobs") }),
  "talk-by-hand.operator": () => drawTalk("setup-talk", { fresh: false }),
  "home-begin.operator": () => drawTalk("overview"),
  "home-half.operator": () => drawTalk("overview", { talk: talkSo("where") }),
  "home-half.viewer": () => drawTalk("overview", { role: "viewer", talk: talkSo("where") }),
  "home-set-up.operator": () => drawTalk("overview", { ...MADE, talk: talkSo("task", { place: ON_GITHUB }) }),
  "home-by-itself.operator": () => drawTalk("overview", { ...MADE, talk: talkSo("done", { picks: ["digest"], place: { folder: "/Users/sam/notes" } }) }),
  "home-won.operator": () => drawTalk("overview", { ...MADE, talk: talkSo("done", { place: ON_GITHUB }), change: ran() }),
});
/** The longest a page gets with names, titles and words as people have them: the real look of these answers, not a made up one. */
export async function drawLong(step, { repos = 3, picks = ["fix", "docs"], forge = "github", own = null, hears = { ingest: "poll", repos: null, ours: null }, left = 0, ready = true } = {}) {
  const { createSetupTalk } = await import("../../src/setup-talk.mjs");
  const { tempDir } = await import("./temp-dir.mjs");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const dir = tempDir("setup-talk-long-"), folder = `${dir}/weekly-notes-and-drafts`, triggersPath = `${dir}/triggers.json`;
  mkdirSync(`${folder}/.git`, { recursive: true });
  writeFileSync(triggersPath, '{"version":17,"triggers":[]}\n');
  const talk = createSetupTalk({ paths: { triggersPath, projectsFile: `${dir}/projects.json`, scopedLimitsPath: `${dir}/scoped-limits.json` }, now: () => TALK_AT, hearing: () => hears, models: () => ({ held: [{ provider: "anthropic", kind: "subscription" }], suggested: { strong: ["anthropic/claude-opus-5-5"], cheap: ["anthropic/claude-haiku-4-5"] } }) });
  const found = Array.from({ length: repos }, (_, i) => `acme-industries/customer-portal-${i + 1}`);
  const said = talkSo(step, { picks, own, extra: { voice: "", sources: "" }, place: { forge, connected: true, found, repos: found.slice(0, repos - left || 1), folder } });
  talk.save("ops", (t) => ({ ...t, ...said, names: { ops: "Alexandra Papadopoulou" } }));
  const issues = { issues: Array.from({ length: 5 }, (_, i) => ({ number: 1200 + i, title: "When a customer opens the export dialog on an older phone the button to download stays grey and nothing says why it does" })), guarded: true };
  return drawTalk("setup-talk", { ...(step === "task" ? MADE : {}), settle: step === "task", issues, machine: machineOf(step === "task" && ready ? {} : { image: { state: "working" } }), talk: talk.read().talk, plan: step === "look" ? await talk.plan() : null });
}
export const SETUP_TALK_PANEL_STATES = Object.freeze(Object.keys(SETUP_TALK_DRAW));
