/**
 * A project's council in its Settings (issue #1242, the WorkProjectSettings card), each state as the whole page: in shadow with a
 * record and a miss, as a viewer reads it, with no council yet, while Valkey does not answer, off, and on a console that takes no changes. Over
 * records written by the worker's own rules and read by the console's own reader, so a count on the page is a count of records.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { councilId } from "@edgehero/pi-dispatch/council-record";
import { councilSetupDigest, parseCouncilSettings } from "@edgehero/pi-dispatch/council-settings";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { countCouncilRecord } from "../../src/council-settings-view.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { consoleProjectFixture } from "./console-project-fixture.mjs";
import { tempDir } from "./temp-dir.mjs";

const HOUR = 3_600_000;
export const COUNCIL_FIXTURE = Object.freeze({
  mode: "shadow",
  members: [
    { role: "risk", model: "anthropic/claude-opus-5-5", looksFor: "what could go wrong, and what cannot be undone" },
    { role: "maintainer", model: "openai/gpt-5.2", looksFor: "what the repository and earlier answers already decide" },
    { role: "cost", model: "anthropic/claude-haiku-5-5", looksFor: "what each choice spends" },
  ],
  rounds: 2, maxCostUsd: "0.30", dayUsd: "3.00", maxMinutes: 5,
  mandate: { classes: ["convention", "how-to", "decided", "scope"], gates: ["budget-raise"] },
  notes: "Keep API behaviour stable and documented. Ask me about anything customers pay for. A raise under $5 is fine when tests are the reason.",
  decisionModel: "openrouter/typesafe/jev-1.13",
});
export const councilOf = (over = {}) => parseCouncilSettings({ ...COUNCIL_FIXTURE, ...over }, "council", "fixture");

const hex = (n) => n.toString(16).padStart(64, "0");
/** One council's record: `outcome`, and what the person then chose (`agreed` null where nobody has yet). */
export function councilRecord(n, { outcome, agreed = null, hours, item = `github:acme/billing#${200 + n}`, setup = councilSetupDigest(councilOf()), costMicros = 54_000, state = "finished" }) {
  const request = { kind: "question", id: hex(n), generation: 1, runId: `gh-${hex(n).slice(-4)}`, item, gate: null, choices: ["keep", "drop"] };
  return {
    v: 1, id: councilId(request), project: "billing", mode: "shadow", state, request, members: councilOf().members.map(({ role, model }) => ({ role, model })),
    rounds: 2, capMicros: 300_000, dayMicros: 3_000_000, minutes: 5, mandate: councilOf().mandate, setup, at: NOW - hours * HOUR, startedAt: NOW - hours * HOUR + 60_000, endedAt: NOW - hours * HOUR + 180_000, jobId: null,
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

/** What the one reader answers of `store` (`settingsOf`, council-view.mjs), which council-stands.test.mjs holds to a Valkey. */
export const countsOf = async (store, council, { texts = false } = {}) => countCouncilRecord({ ...(await store.list()), decisions: await store.decisions(), council, now: NOW, readText: texts ? store.readText : null });

/** The deployment's automations: one that the council looks at, and one that leaves it out. */
const TRIGGERS = (() => {
  const path = join(tempDir("council-goldens-"), "triggers.json");
  writeFileSync(path, JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix" } }, { on: { type: "cron", id: "docs-nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/docs", flow: "docs", task: "Update the docs", council: false } }] }));
  return path;
})();

/** The project's Settings page with `council`, its records from `store` (null: Valkey does not answer). */
export async function councilSettingsPage({ council = councilOf(), role = "operator", readOnly = false, store = councilStoreOf(), chat = true, triggersPath = TRIGGERS, flash = null, dock = "closed", knowledge = undefined } = {}) {
  const value = { ...consoleProjectFixture(NOW), council };
  const parsed = parsePageQuery("project", "id=billing");
  const fleet = { snapshot: async () => ({ parked: [] }), parkedCount: async () => 0, councilRecord: async (project, settings, options) => (store === null ? { unread: true } : countsOf(store, settings, options)) };
  const deps = { now: () => NOW, env: {}, fleet, ...(knowledge && { knowledge }), projectView: async () => value, paths: { triggersPath }, pricedModels: () => ["anthropic/claude-haiku-5-5", "anthropic/claude-opus-5-5", "google/gemini-3.5-flash", "openai/gpt-5.2"] };
  const data = await loadPageData("project", parsed.query, deps, { role, readOnly });
  return String((await renderPage("project", { session: { name: role === "viewer" ? "watcher" : "ops", role }, query: parsed.query, data, readOnly, theme: null, flash, ...(chat && role === "operator" ? { fleetChat: { declared: true, dock, waiting: 0, state: null } } : {}) })).html);
}

export const COUNCIL_SETTINGS_DRAW = Object.freeze({
  "project-council-shadow.operator": () => councilSettingsPage(),
  "project-council-shadow.viewer": () => councilSettingsPage({ role: "viewer" }),
  "project-council-none.operator": () => councilSettingsPage({ council: null, store: councilStoreOf([], { decisions: 0 }) }),
  "project-council-none.viewer": () => councilSettingsPage({ council: null, role: "viewer" }),
  "project-council-unread.operator": () => councilSettingsPage({ council: councilOf({ mode: "advise", mandate: undefined, notes: undefined, decisionModel: undefined }), store: null }),
  "project-council-read-only.operator": () => councilSettingsPage({ readOnly: true }),
  // The fleet chat open beside it, its default where one is declared: console-chat-browser.mjs measures the form there.
  "project-council-chat-beside.operator": () => councilSettingsPage({ dock: "open" }),
});
export const COUNCIL_SETTINGS_PANEL_STATES = Object.freeze(Object.keys(COUNCIL_SETTINGS_DRAW));
