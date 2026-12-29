/**
 * A project's council in its Settings (issue #1242, the WorkProjectSettingsCalm card), each state as the whole page: in shadow with a
 * record and a miss, as a viewer reads it, with no council yet, while Valkey does not answer, off, and on a console that takes no changes. Over
 * records written by the worker's own rules and read by the console's own reader, so a count on the page is a count of records.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { councilId } from "@edgehero/pi-dispatch/council-record";
import { councilIdentity } from "@edgehero/pi-dispatch/council-settings";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { councilStanding } from "../../src/council-view.mjs";
import { countCouncilRecord } from "../../src/council-settings-view.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { consoleProjectFixture } from "./console-project-fixture.mjs";
import { COUNCIL_FIXTURE, councilOf } from "./council-fixture.mjs";
import { networkReads } from "./network-goldens.mjs";
import { tempDir } from "./temp-dir.mjs";

export { COUNCIL_FIXTURE, councilOf };
const HOUR = 3_600_000;

/** The project's repositories, as its file has them: part of which council it is. */
export const COUNCIL_REPOSITORIES = Object.freeze(["github:acme/billing", "gitlab:acme/billing-ui"]);
export const councilWho = (settings = councilOf()) => councilIdentity(settings, COUNCIL_REPOSITORIES);

const hex = (n) => n.toString(16).padStart(64, "0");
/** One council's record: `outcome`, and what the person then chose (`agreed` null where nobody has yet). */
export function councilRecord(n, { outcome, agreed = null, hours, item = `github:acme/billing#${200 + n}`, setup = councilWho().setup, costMicros = 54_000, state = "finished" }) {
  const request = { kind: "question", id: hex(n), generation: 1, runId: `gh-${hex(n).slice(-4)}`, item, gate: null, choices: ["keep", "drop"] };
  return {
    v: 1, id: councilId(request), project: "billing", mode: "shadow", state, request, members: councilOf().members.map(({ role, model }) => ({ role, model })),
    rounds: 2, capMicros: 300_000, dayMicros: 3_000_000, minutes: 5, mandate: councilOf().mandate, setup, settles: true, look: true, at: NOW - hours * HOUR, startedAt: NOW - hours * HOUR + 60_000, endedAt: NOW - hours * HOUR + 180_000, jobId: null,
    votes: [], costMicros, conditions: [], outcomes: [outcome], stop: null, lean: "keep", would: outcome === "would-settle" ? "keep" : null, why: null,
    person: agreed === null ? null : { choice: agreed ? "keep" : "drop", by: "person", at: NOW - hours * HOUR + 600_000, ended: "decided", agreed },
  };
}
/** Sixteen councils of thirty days: nine it would have settled, one of them otherwise than the person, and seven it sent on. */
export const COUNCIL_RECORDS = Object.freeze([
  ...Array.from({ length: 8 }, (_, i) => councilRecord(i + 1, { outcome: "would-settle", agreed: true, hours: 20 + i * 40 })),
  councilRecord(9, { outcome: "would-settle", agreed: false, hours: 90, item: "github:acme/billing#122" }),
  ...["outside-mandate", "outside-mandate", "outside-mandate", "split", "split", "thin-context", "outside-mandate"].map((outcome, i) => councilRecord(20 + i, { outcome, hours: 30 + i * 50, costMicros: outcome === "thin-context" ? null : 55_000 })),
]);
const decision = (i) => ({ at: NOW - i * HOUR, kind: "question", class: "scope", gate: null, choice: "keep", label: "Keep", by: "person", who: null, ask: `Question ${i}`, said: null, runId: null });
/** The store as the page's reader asks it, over `records`. */
export const councilStoreOf = (records = COUNCIL_RECORDS, { decisions = 23, unreadable = 0 } = {}) => ({
  list: async () => ({ records: [...records].sort((a, b) => b.at - a.at), unreadable }),
  decisions: async () => Array.from({ length: decisions }, (_, i) => decision(i + 1)),
  readText: async () => ({ ask: "Keep the v1 client?", summary: null, choices: [{ key: "keep", label: "Keep the v1 client" }, { key: "drop", label: "Drop it" }], reasons: [] }),
});

/** What the one reader answers of `store` (`settingsOf`, council-view.mjs) beside the switch `held`, which council-stands.test.mjs holds to a Valkey. */
export const countsOf = async (store, council, { texts = false, held = null } = {}) => countCouncilRecord({ ...(await store.list()), decisions: await store.decisions(), council, held, now: NOW, readText: texts ? store.readText : null });

/** The deployment's automations: one that the council looks at, and one that leaves it out. */
export const COUNCIL_TRIGGERS = (() => {
  const path = join(tempDir("council-goldens-"), "triggers.json");
  writeFileSync(path, JSON.stringify({ version: 13, triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", awaitInput: true, maxCostUsd: "2.00" } }, { on: { type: "cron", id: "docs-nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/docs", flow: "docs", task: "Update the docs", council: false } }, ...["github", "gitlab"].map((kind) => ({ on: { type: "comment", phrase: "@pi" }, run: { kind, flow: "fix", maxCostUsd: "2.00" } }))] }));
  return path;
})();

/** The live workers as their rows say it: all of a release that lets a council settle, unless a test says otherwise. */
export const COUNCIL_HOSTS = Object.freeze([{ name: "mini1", jobDataVersion: "99", version: "9.9.9" }, { name: "mini2", jobDataVersion: "99", version: "9.9.9" }]);
/** A switch as the worker keeps one, over `records`' ten: on since `hours` ago by ops, or off by itself for `why`. */
export function switchOf({ council = councilOf({ mode: "decide" }), agreed = 9, hours = 100, ended = null } = {}) {
  const proof = Array.from({ length: 10 }, (_, i) => ({ id: hex(500 + i), at: NOW - (200 + i) * HOUR, agreed: i < agreed, ask: hex(700 + i) }));
  return { v: 1, project: "billing", n: 3, on: ended === null, at: NOW - hours * HOUR, by: "ops", ...councilWho(council), proof, ended: ended === null ? null : { at: NOW - hours * HOUR, why: ended, by: null } };
}

/** The project's Settings page with `council`, its records from `store` (null: Valkey does not answer). */
export async function councilSettingsPage({ page = "project-council", give = null, council = councilOf(), role = "operator", readOnly = false, store = councilStoreOf(), held = null, lately = 0, hosts = COUNCIL_HOSTS, env = { PI_MAX_COST_USD: "2.00" }, chat = true, settledAnswers = null, triggersPath = COUNCIL_TRIGGERS, flash = null, dock = "closed", knowledge = undefined, network = {} } = {}) {
  const value = { ...consoleProjectFixture(NOW), council, councilWho: council === null ? null : councilWho(council), councilEntry: council === null ? null : { id: "billing", council, members: COUNCIL_REPOSITORIES } };
  const parsed = parsePageQuery(page, `id=billing${give === null ? "" : `&give=${give}`}`);
  const fleet = { ...networkReads(network), snapshot: async () => ({ parked: [] }), parkedCount: async () => 0, councilRecord: async (project, settings, options) => (store === null ? { unread: true } : countsOf(store, settings, { ...options, held })),
    councilSwitch: { standing: async (entry) => (store === null ? null : councilStanding({ entry, records: (await store.list()).records, held, lately, now: NOW })), hosts: async () => hosts }, ...(settledAnswers === null ? {} : { settledAnswers }) };
  const deps = { now: () => NOW, env, fleet, ...(knowledge && { knowledge }), projectView: async () => value, paths: { triggersPath }, pricedModels: () => ["anthropic/claude-haiku-5-5", "anthropic/claude-opus-5-5", "google/gemini-3.5-flash", "openai/gpt-5.2"] };
  const data = await loadPageData(page, parsed.query, deps, { role, readOnly });
  return String((await renderPage(page, { session: { name: role === "viewer" ? "watcher" : "ops", role }, query: parsed.query, data, readOnly, theme: null, flash, ...(chat && role === "operator" ? { fleetChat: { declared: true, dock, waiting: 0, state: null } } : {}) })).html);
}

/** Ten it would have settled, one of them otherwise than the person; and while it decides, four it settled and three it sent on this week. */
export const MET = Object.freeze([...COUNCIL_RECORDS, councilRecord(10, { outcome: "would-settle", agreed: true, hours: 8 })]);
const DECIDED = Object.freeze([
  ...Array.from({ length: 4 }, (_, i) => ({ ...councilRecord(40 + i, { outcome: "settled", hours: 3 + i * 5 }), mode: "decide", would: "keep", settled: { at: NOW - (3 + i * 5) * HOUR + 200_000, runId: `gh-council-${i}` } })),
  ...["split", "outside-mandate", "unsure"].map((outcome, i) => ({ ...councilRecord(50 + i, { outcome, hours: 10 + i * 20 }), mode: "decide" })),
]);
/** Two it settled itself that a person said no to, which put it back in shadow, and its switch as those left it. */
const OVERRULED = Object.freeze(["cancelled", "declined"].map((ended, i) => { const r = councilRecord(60 + i, { outcome: "settled", hours: 22 + i, item: `github:acme/billing#${261 + i}` }); return { ...r, mode: "decide", would: "keep", ask: hex(900 + i), settled: { at: r.endedAt, runId: `gh-council-no-${i}` }, person: { choice: null, by: "person", at: NOW - (20 + i) * HOUR, ended, agreed: false } }; }));
const FELL = (() => { const held = switchOf({ agreed: 8, hours: 20, ended: "bar" }); return { ...held, proof: [...OVERRULED.map((r) => ({ id: r.id, at: r.person.at, agreed: false, ask: r.ask })), ...held.proof.slice(0, 8)] }; })();
/** One automation that asks, and whose runs have no cap of their own. */
const UNCAPPED = (() => {
  const path = join(tempDir("council-goldens-"), "triggers.json");
  writeFileSync(path, JSON.stringify({ version: 13, triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", awaitInput: true } }] }));
  return path;
})();

const LONG = () => {
  const council = councilOf({ members: Array.from({ length: 5 }, (_, i) => ({ role: `${"w".repeat(23)}${i}`, model: `openrouter/${"m".repeat(56)}${i}`, looksFor: "L".repeat(80) })) });
  const { setup } = councilWho(council);
  const store = councilStoreOf(COUNCIL_RECORDS.map((r) => ({ ...r, setup, ...(r.request.item?.endsWith("#122") ? { request: { ...r.request, item: `github:${"o".repeat(39)}/${"r".repeat(60)}#123456` } } : {}) })));
  return { council, store: { ...store, readText: async () => ({ ask: "Keep the v1 client of the export, or drop it? ".repeat(170).trim(), summary: null, choices: [{ key: "keep", label: "K".repeat(60) }, { key: "drop", label: "D".repeat(60) }], reasons: [] }) } };
};

export const COUNCIL_SETTINGS_DRAW = Object.freeze({
  "project-council-shadow.operator": () => councilSettingsPage(),
  "project-council-shadow.viewer": () => councilSettingsPage({ role: "viewer" }),
  "project-council-none.operator": () => councilSettingsPage({ council: null, store: councilStoreOf([], { decisions: 0 }) }),
  // Give it a council, pressed: the form of a first one, its notes leading, since no council starts without them (issue #1709).
  "project-council-give.operator": () => councilSettingsPage({ council: null, give: "1", store: councilStoreOf([], { decisions: 0 }) }),
  "project-council-no-notes.operator": () => councilSettingsPage({ council: councilOf({ notes: undefined }), store: councilStoreOf([], { decisions: 2 }) }),
  "project-council-settles-nothing.operator": () => councilSettingsPage({ council: councilOf({ mandate: { classes: [], gates: [] } }) }),
  "project-council-none.viewer": () => councilSettingsPage({ council: null, role: "viewer" }),
  "project-council-unread.operator": () => councilSettingsPage({ council: councilOf({ mode: "advise", mandate: undefined, notes: undefined, decisionModel: undefined }), store: null }),
  "project-council-read-only.operator": () => councilSettingsPage({ readOnly: true }),
  // Its record meets the bar, so the press that lets it decide is there (#1241); while it decides; back in shadow by itself; decide written by hand; and what is in the way.
  "project-council-open.operator": () => councilSettingsPage({ store: councilStoreOf(MET) }),
  "project-council-deciding.operator": () => councilSettingsPage({ council: councilOf({ mode: "decide" }), store: councilStoreOf(DECIDED), held: switchOf(), lately: 4 }),
  "project-council-deciding.viewer": () => councilSettingsPage({ council: councilOf({ mode: "decide" }), store: councilStoreOf(DECIDED), held: switchOf(), lately: 4, role: "viewer" }),
  "project-council-back.operator": () => councilSettingsPage({ council: councilOf({ mode: "decide" }), store: councilStoreOf(OVERRULED), held: FELL }),
  // Changed by hand while its switch is on, until a worker looks: another council, whose record is empty.
  "project-council-changed.operator": () => councilSettingsPage({ council: councilOf({ mode: "decide", rounds: 1 }), store: councilStoreOf(DECIDED), held: switchOf() }),
  "project-council-by-hand.operator": () => councilSettingsPage({ council: councilOf({ mode: "decide" }) }),
  "project-council-in-the-way.operator": () => councilSettingsPage({ store: councilStoreOf(MET), env: {}, triggersPath: UNCAPPED, hosts: [...COUNCIL_HOSTS, { name: "build3", jobDataVersion: "24", version: "5.7.0" }] }),
  // Everything at its bound: five members, long models with no place to break, a long request and a long repository (#1709).
  "project-council-long.operator": () => councilSettingsPage(LONG()),
  "project-council-long.viewer": () => councilSettingsPage({ ...LONG(), role: "viewer" }),
  // The fleet chat open beside it, its default where one is declared: console-chat-browser.mjs measures the form there.
  "project-council-chat-beside.operator": () => councilSettingsPage({ dock: "open" }),
});
export const COUNCIL_SETTINGS_PANEL_STATES = Object.freeze(Object.keys(COUNCIL_SETTINGS_DRAW));
