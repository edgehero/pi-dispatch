/**
 * The credits and the next logins an automation's page names, against the worker that takes them (issues #1605 and #1606). Every case below is a published
 * status, a file's automation and its project. The page's answer is read out of the words a person gets, of both previews. The worker's
 * comes from its own pickup, over the same facts: `makeNextLogins` moves the job or not, and the subscription check of each machine
 * says what pays for the job that starts. Nothing here says a rule of its own, so either side that changes alone fails.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { effectiveJobOf } from "@edgehero/pi-dispatch/effective-job";
import { makeNextLogins, modelsAsked, publishedCheck } from "@edgehero/pi-dispatch/login-next";
import { drawnModels, splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { withLogins } from "../../worker/src/job-logins.mjs";
import { nextOnes } from "../../worker/src/login-source.mjs";
import { creditMarkRefusal } from "../src/login-plans.mjs";
import { creditMarkLines, creditsUsed, loginReach, takesItsPlaceLines } from "../src/login-reach.mjs";
import { creditFixture, loginsFixture } from "./helpers/logins-fixture.mjs";

const NOW = Date.UTC(2026, 6, 18, 15, 50), HOUR = 3_600_000;
const CLAUDE = "anthropic/claude-opus-4-1", GPT = "openai/gpt-5.6-sol";
const IDS = ["claude-team", "claude-own", "chatgpt-main"];
const main = (ref) => splitModelEntry(ref);
const lookup = (provider, id) => ({ provider, id, ...(provider === "anthropic" ? { api: "anthropic-messages", baseUrl: "https://api.anthropic.com" } : { api: "openai-responses", baseUrl: "https://api.openai.com/v1" }), cost: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 } });

/** What an automation may call, and the list of the deployment where that decides it. */
const MODELS = {
  claude: { run: { ...main(CLAUDE), models: [CLAUDE] } },
  gpt: { run: { ...main(GPT), models: [GPT] } },
  "the deployment's model": { run: {}, allowed: [CLAUDE] },
  "two allowed": { run: { ...main(CLAUDE), models: [CLAUDE, GPT] } },
  "another's allowed": { run: { ...main(GPT), models: [GPT, CLAUDE] } },
  "two allowed by the deployment": { run: main(CLAUDE), allowed: [CLAUDE, GPT] },
  "an auxiliary of another": { run: { ...main(CLAUDE), models: [CLAUDE, GPT], auxiliaryModels: [GPT] } },
  "a pool": { run: { modelSelection: { strategy: "random", candidates: [CLAUDE, GPT] }, models: [CLAUDE, GPT] } },
  "a pool with an auxiliary": { run: { modelSelection: { strategy: "random", candidates: [CLAUDE, GPT] }, models: [CLAUDE, GPT], auxiliaryModels: [GPT] } },
  "a fallback": { run: { ...main(CLAUDE), fallbackModels: [GPT], models: [CLAUDE, GPT] } },
};
const CREDITS = [["every", "every", "marked"], ["marked", "marked", "every"], ["every", "marked", "every"], ["marked", "every", "marked"], [null, "every", "every"], [null, "marked", "marked"], ["marked", null, "marked"], ["every", null, "every"]];
const LOGINS = [{}, { chosen: "claude-team" }, { chosen: "claude-own" }, { project: "claude-own" }];
/** No list; one that reaches the login of another machine; one whose logins are of one machine; and one on the other machine alone. */
const LISTS = ["off", "to another machine", "on one machine", "the other machine's"];
const FORGE = { kind: "github" }, AT = { ...FORGE, repository: "acme/docs" };
const JOBS = {
  issue: { on: { type: "label" }, run: FORGE },
  "issue that resumes": { on: { type: "label" }, run: { ...FORGE, resume: true } },
  "pull request": { on: { type: "pull_request" }, run: FORGE },
  "pull request that resumes": { on: { type: "pull_request" }, run: { ...FORGE, resume: true } },
  schedule: { on: { type: "cron" }, run: AT },
  "schedule of one machine": { on: { type: "cron" }, run: { ...AT, worker: "mini1" } },
  "no limit": { on: { type: "label" }, run: FORGE, cap: "none" },
};

/** The machines with every plan full but `room`'s. `only` leaves room in one login's credit alone: the worker then spends that one or none. `extra` goes past its plan on paid extra usage. */
function published(credits, list, only = null, room = null, extra = null) {
  return loginsFixture(NOW, (s, { row }) => {
    IDS.forEach((id, i) => { row(id).credit = credits[i] === null ? null : creditFixture(NOW, { usedBy: credits[i], ...(only !== null && only !== id ? { left: 0, spent: 100_000_000, reserved: 0 } : {}) }); });
    for (const one of s.connections) if (one.id === room) one.quota = { ...one.quota, observedAt: NOW - 1000, fresh: true, state: "available", until: null, blockedUnknownReset: false, trialAvailable: false, retestAt: null, windows: [{ id: "five-hour", window: "five-hour", scope: "account", usedPercent: 10, resetAt: NOW + HOUR, state: "available" }] };
    else one.quota = { ...one.quota, observedAt: NOW - 1000, fresh: true, state: "exhausted", until: NOW + HOUR, blockedUnknownReset: false, trialAvailable: false, retestAt: null, windows: [{ id: "five-hour", window: "five-hour", scope: "account", usedPercent: 100, resetAt: NOW + HOUR, state: "exhausted" }] };
    if (extra !== null) { row(extra).extraUsageCreditMicros = 5_000_000; row(extra).quota.extraUsage = { enabled: true }; }
    const at = (ownerHost) => ({ provider: "anthropic", ownerHost }), both = ["claude-own", "claude-team"];
    s.hosts.mini1.logins["claude-own"] = at("mini2"); s.hosts.mini2.logins["claude-team"] = at("mini1");
    if (list === "on one machine") { row("claude-own").ownerHost = "mini1"; s.hosts.mini1.logins["claude-own"] = at("mini1"); s.hosts.mini2.logins["claude-own"] = at("mini1"); }
    if (list === "to another machine" || list === "on one machine") s.hosts.mini1.next = { anthropic: both };
    if (list === "the other machine's") s.hosts.mini2.next = { anthropic: both };
  }).status;
}

/**
 * What the worker does with one job, at every machine that may pick it up and for each model it may start on: whose credit it `spent`,
 * and the logins it `moved` to.
 */
async function workerTakes({ status, on, run, allowed, logins, marked = null }) {
  const data = { ...run, target: { type: on.type === "pull_request" ? "pull_request" : "issue" } };
  const base = effectiveJobOf(data, { ...main(CLAUDE), maxTurns: 30, maxTokens: null }, allowed ?? null), asked = modelsAsked(base);
  const facts = { now: () => NOW, lookup, creditMarked: async () => marked };
  const machines = Object.keys(status.hosts).filter((host) => run.worker === undefined || host === run.worker), spent = new Set(), moved = new Set();
  for (const host of machines) {
    const said = status.hosts[host], owner = async (_provider, id) => said.logins[id]?.ownerHost ?? null;
    const next = makeNextLogins({
      lists: async () => Object.fromEntries(Object.entries(said.next ?? {}).map(([provider, ids]) => [provider, { logins: ids }])),
      keeps: async (provider, id) => (await owner(provider, id)) === host, ownerOf: owner, check: publishedCheck(status, host, facts), readUsage: async () => false,
      elsewhere: async (_job, other) => publishedCheck(status, other, facts), write: async () => {},
    });
    const { source } = await next({ id: "1", data }, { logins, why: {} }, { asked, base, ownQueue: run.worker !== undefined });
    if (source.logins.anthropic !== logins.anthropic) moved.add(source.logins.anthropic);
    const { modelSelection, fallbackModels, ...plain } = base;
    const starts = modelSelection === undefined && fallbackModels === undefined ? [base] : [...asked.mains.values()].flat().map((ref) => ({ ...plain, ...main(ref), models: drawnModels(ref, base.auxiliaryModels) }));
    for (const job of starts) for (const at of machines) {
      const answer = await publishedCheck(status, at, facts)(withLogins(job, source.logins, { planOnly: nextOnes(source), payers: {} }));
      if (answer.ok) for (const row of answer.managed ?? []) if (row.onCredit === true) spent.add(row.connectionId);
    }
  }
  return { spent, moved };
}

/** The logins whose credit a preview says is spent, out of its words, or the Edit tab where the automation says nothing of it. */
function pageSays({ status, on, run, allowed, projects, marked }) {
  const reach = loginReach({ status, on, run, projects, deployment: { ...main(CLAUDE), allowedModels: allowed ?? null } });
  const limited = creditMarkRefusal(on, run) === null;
  // With no word of its own nothing is previewed: the Edit tab says what it uses now.
  if (marked === null) return new Set(creditsUsed(reach, null, { limited }).map((one) => one.id));
  const told = creditMarkLines(reach, marked, { limited }).flatMap((line) => /^It may then go on with the credits? of (.+)$/.exec(line)?.[1] ?? []).join(" ");
  return new Set(IDS.filter((id) => told.includes(id)));
}

const EXTRAS = [null, "claude-team", "claude-own"];
const casesOf = (credits) => Object.entries(MODELS).flatMap(([model, { run: models, allowed }]) => Object.entries(JOBS).flatMap(([job, { on, run: kind, cap = "2.00" }]) => LISTS.flatMap((list) => LOGINS.flatMap((login) => EXTRAS.flatMap((extra) => credits.map((credit) => (
  { name: { model, job, list, login, extra, credit }, on, allowed, list, credit, login, extra, run: { ...kind, ...models, maxCostUsd: cap, ...(login.chosen ? { logins: { anthropic: login.chosen } } : {}) } })))))));
const apart = (name, page, worker) => { const silent = [...worker].filter((id) => !page.has(id)), untrue = [...page].filter((id) => !worker.has(id)); return silent.length + untrue.length === 0 ? [] : [JSON.stringify({ ...name, workerAlone: silent, pageAlone: untrue })]; };

test("the credits a page says an automation spends are the ones the worker spends, in every case, and no other", async () => {
  const cases = casesOf(CREDITS), wrong = [], seen = { some: 0, none: 0 };
  for (const one of cases) {
    const projects = [{ id: "docs", members: ["github:acme/docs"], ...(one.login.project ? { logins: { anthropic: one.login.project } } : {}) }];
    // An event may be of any repository, so of a project that chose a login or of none.
    const anywhere = one.login.project && one.on.type !== "cron" ? ["claude-team", one.login.project] : [one.login.chosen ?? one.login.project ?? "claude-team"];
    for (const marked of [false, null, true]) {
      const page = pageSays({ ...one, status: published(one.credit, one.list, null, null, one.extra), projects, marked }), worker = new Set();
      for (const only of IDS.filter((_id, i) => one.credit[i] !== null)) for (const anthropic of anywhere) {
        for (const id of (await workerTakes({ ...one, status: published(one.credit, one.list, only, null, one.extra), logins: { anthropic, openai: "chatgpt-main" }, marked })).spent) worker.add(id);
      }
      seen[worker.size > 0 ? "some" : "none"]++;
      wrong.push(...apart({ ...one.name, marked }, page, worker));
    }
  }
  assert.ok(seen.some > 1000 && seen.none > 1000, "both answers are among the cases");
  assert.deepEqual(wrong.slice(0, 12), [], `${wrong.length} of ${cases.length * 3} are told wrong`);
});

test("the next logins a preview promises are the ones the worker moves a job to, in every case, and no other", async () => {
  const cases = casesOf([[null, null, null]]).filter((one) => one.login.chosen), wrong = [], seen = { some: 0, none: 0 };
  for (const one of cases) {
    const login = one.login.chosen, ask = { provider: "anthropic", login, on: one.on, run: one.run, deployment: { ...main(CLAUDE), allowedModels: one.allowed ?? null } };
    const told = takesItsPlaceLines(published(one.credit, one.list, null, null, one.extra), ask).flatMap((line) => /new jobs go on with ([^.]+)/.exec(line)?.[1] ?? []).join(" ");
    const worker = new Set();
    for (const room of IDS) if (room !== login) for (const id of (await workerTakes({ ...one, status: published(one.credit, one.list, null, room, one.extra), logins: { anthropic: login, openai: "chatgpt-main" } })).moved) worker.add(id);
    seen[worker.size > 0 ? "some" : "none"]++;
    wrong.push(...apart(one.name, new Set(IDS.filter((id) => told.includes(id))), worker));
  }
  assert.ok(seen.some > 50 && seen.none > 50, "both answers are among the cases");
  assert.deepEqual(wrong.slice(0, 12), [], `${wrong.length} of ${cases.length} are told wrong`);
});
