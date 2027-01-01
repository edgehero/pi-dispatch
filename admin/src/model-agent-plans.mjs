/**
 * A person's choice of the agent that runs a provider's models (issue #1778, `REQ-AGENT-OF-A-MODEL`): `modelAgents` in the triggers file, and `run.agent: "pi"` on each automation
 * the same change keeps with pi. Built as model-pool-plans.mjs is: a preview over one reading of every input, a Confirm that rebuilds it and compares, and the triggers file's
 * locked writer. Only a person reaches it; no tool, chat or agent does.
 *
 * WHETHER A JOB THEN STARTS IS EACH MACHINE'S TO SAY: which agents take jobs at all is this release's own list (`JOB_AGENTS`), and a machine needs a sign-in and a trial that passed
 * (`agent-places.mjs`). So the preview says how each stands, and then what that means for each automation: which start nothing, and which go on without these models.
 *
 * NO CHOICE WITHOUT A TRIAL at the version this release pins, on one machine at least.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { DEFAULT_AGENT } from "@edgehero/pi-dispatch/agents";
import { triedAgents } from "@edgehero/pi-dispatch/agent-trial-record";
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { DEFAULT_MODEL, DEFAULT_PROVIDER, allowedModelsFrom } from "@edgehero/pi-dispatch/config";
import { AGENT_NOT_ALLOWED, MODEL_AGENT_NAMES, agentJobGoesOn, agentJobRetried, agentLabel, agentOfJob, agentShut, openIfPlanned, openOfList, openPool } from "@edgehero/pi-dispatch/model-agents";
import { resolveModelPool } from "@edgehero/pi-dispatch/model-pools";
import { splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { parseProjects, projectOf } from "@edgehero/pi-dispatch/projects";
import { readOverlay } from "@edgehero/pi-dispatch/runtime-settings";
import { subscriptionRoute } from "@edgehero/pi-dispatch/subscription-routes";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { heldAgentOf, triggersFileText, writeTriggers } from "@edgehero/pi-dispatch/triggers-file";
import { agentFactsOf, allowedFor, nowhereText, placeSentences, refusalOf } from "./agent-places.mjs";
import { agentReach, modelAgentsDigest } from "./model-agent-reach.mjs";
import { capturePolicy, envDigest } from "./model-role-plans.mjs";
import { collectModelPolicies } from "./models-view.mjs";
import { listed, modelRefusalWhy } from "./words.mjs";

export const MODEL_AGENT_EDIT_FIELDS = Object.freeze(["op", "provider", "agent", "rest", "expected", "before", "after"]);
/** For the automations that need what the agent can't do: stay with pi there, or leave these models out. */
export const MODEL_AGENT_RESTS = Object.freeze(["pi", "leave"]);
const TAKES = Object.freeze({ choose: ["provider", "agent", "rest", "expected"], restore: ["before", "after"] });
const JOBS_READ_MS = 10_000;
/** Everything a choice stops is named: a person confirms it. The bound is for a file of a size nobody reads. */
const NAMED_MAX = 60;

const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sha = (value) => createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const refuse = (refusal, status = 400) => ({ refusal, status });
const authority = (ctx) => ctx?.surface === "console" && ctx?.role === "operator";
const DENIED = Object.freeze({ refusal: "Only a person in the operator console can choose what runs a model.", status: 403 });
const few = (items) => (items.length > NAMED_MAX ? `${items.slice(0, NAMED_MAX).join(", ")} and ${items.length - NAMED_MAX} more` : listed(items));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const ROW_RE = /^(?:0|[1-9]\d{0,3})$/;
const isSlice = (part) => plain(part) && same(Object.keys(part).sort(), ["agents", "rows"]) && (part.agents === null || plain(part.agents)) && plain(part.rows)
  && Object.entries(part.rows).every(([index, row]) => ROW_RE.test(index) && plain(row) && same(Object.keys(row).sort(), ["agent", "what"]) && typeof row.what === "string" && (row.agent === null || typeof row.agent === "string"));
function inputProblem(body) {
  if (!plain(body) || !Object.hasOwn(TAKES, body.op)) return "Choose what runs these models.";
  const strange = Object.keys(body).filter((key) => key !== "op" && !TAKES[body.op].includes(key) && body[key] !== undefined);
  if (strange.length > 0) return `The form sent a field that this change does not take: ${strange[0]}.`;
  if (body.op === "restore") return isSlice(body.before) && isSlice(body.after) && same(Object.keys(body.before.rows), Object.keys(body.after.rows)) ? null : "There is nothing to put back.";
  if (typeof body.provider !== "string" || !Object.hasOwn(MODEL_AGENT_NAMES, body.provider)) return "Only pi can run the models of this provider.";
  if (body.agent !== DEFAULT_AGENT && !MODEL_AGENT_NAMES[body.provider].includes(body.agent)) return "Choose pi, or an agent that can run these models.";
  if (body.rest !== undefined && !MODEL_AGENT_RESTS.includes(body.rest)) return "Keep pi for the automations that need it, or leave these models out of them.";
  return null;
}

/** Which automation a row is: everything of it but its switch and the agent it is held to, so an Undo never lands on the one that took its row. */
const whatOf = (entry) => { const { off: _off, run, ...rest } = entry ?? {}, { agent: _agent, ...kept } = plain(run) ? run : {}; return sha([rest, kept]); };
const sliceOf = (raw, rows) => ({ agents: raw.modelAgents === undefined ? null : structuredClone(raw.modelAgents), rows: Object.fromEntries(rows.map((index) => [index, { what: whatOf(raw.triggers?.[index]), agent: raw.triggers?.[index]?.run?.agent ?? null }])) });
const putAgents = (document, agents) => { if (agents === null || Object.keys(agents).length === 0) delete document.modelAgents; else document.modelAgents = structuredClone(agents); };
function restored(raw, body) {
  const rows = Object.keys(body.after.rows).map(Number);
  if (!same(sliceOf(raw, rows), body.after)) return refuse("What runs these models, or one of the automations, changed after the edit being undone. Reload the page and change what you need there.", 409);
  const next = structuredClone(raw);
  putAgents(next, body.before.agents);
  for (const index of rows) { const agent = body.before.rows[index].agent; if (agent === null) delete next.triggers[index].run.agent; else next.triggers[index].run.agent = agent; }
  return { next };
}

/**
 * `trials()` answers the kept trials of the agents, or throws; `settingUnder(key)` what the deployment sets for a job; `packagesStaged()` whether a machine has pi packages staged;
 * `readLine(judge)` as the pools' preview has it; `readHosts()` the machines' own rows.
 */
/** Which providers a plan pays for here, or null where that is not known or comes late. */
async function plannedOf(read, ms) {
  let timer;
  try {
    const late = new Promise((resolve) => { timer = setTimeout(resolve, ms, null); }), got = await Promise.race([Promise.resolve().then(read), late]);
    return got instanceof Set ? got : null;
  } catch { return null; } finally { clearTimeout(timer); }
}

export function createModelAgentActions({ paths, env = {}, fs = nodeFs, now = Date.now, versions = {}, trials = async () => { throw new Error("no trials were read"); }, settingUnder = () => undefined, packagesStaged = () => false, planProviders = async () => null, readHosts = async () => null, readLine = async () => ({ rows: [], incomplete: true }), jobsReadMs = JOBS_READ_MS } = {}) {
  /** The jobs in line that this change stops: those a model could run as the file stands, and that have none left under it. */
  async function line({ before, after, projects, deployment, planned, other, facts }) {
    const stops = (data, document) => {
      const project = projectOf(data, projects), choice = document.modelAgents;
      const { data: found, refused } = data.modelSelection === undefined ? { data } : resolveModelPool(data, document.modelPools, project);
      if (refused) return null;
      // As the worker has it: the agent it is held to is its automation's in the file of that moment, so one the same change keeps with pi goes on.
      const held = heldAgentOf(document.triggers, found), job = held === undefined ? found : { ...found, agent: held }, allowed = allowedFor(facts.places, data, facts);
      if (job.modelSelection !== undefined) return openPool(job.modelSelection, { job, choice, allowed }).open.size === 0;
      const model = job.model ?? deployment.model;
      // A role's model is the machine's to find at the start.
      if (typeof model === "string" && model.startsWith("role:")) return null;
      const refs = [`${job.provider ?? deployment.provider}/${model}`, ...(job.fallbackModels ?? [])];
      const shut = refs.filter((ref) => agentShut(agentOfJob(job, splitModelEntry(ref)?.provider, { choice }), allowed));
      return openIfPlanned(refs, shut, { planned }) ? null : openOfList(refs, shut, { planned }).length === 0;
    };
    const judge = async (data, _hosts, job) => {
      // One that goes on had pi, and pi goes on with it. Of one that was tried before the worker reads which model it worked on, and of one that may go on in a talk
      // whether its machine keeps that talk, which nobody here does.
      if (!plain(data) || agentJobGoesOn(data)) return {};
      const [was, will] = [stops(data, before), stops(data, after)];
      if (was === false && will === true && (agentJobRetried(job) || data.resume === true)) return { unknown: true };
      return will === null || was === null ? { unknown: true } : will && !was ? { refused: refusalOf(facts.places, other, data, facts) ?? AGENT_NOT_ALLOWED } : {};
    };
    let timer;
    try {
      const late = new Promise((resolve) => { timer = setTimeout(resolve, jobsReadMs, { rows: [], incomplete: true }); });
      return (await Promise.race([Promise.resolve().then(() => readLine(judge)), late])) ?? { rows: [], incomplete: true };
    } catch { return { rows: [], incomplete: true }; } finally { clearTimeout(timer); }
  }

  /** `jobs: false` is the Confirm's rebuild, which judges the files and never reads the line again. */
  async function plan(body, ctx, { jobs = true } = {}) {
    if (!authority(ctx)) return DENIED;
    const problem = inputProblem(body);
    if (problem) return refuse(problem);
    if (!paths?.triggersPath) return refuse("This console does not name its triggers file.", 409);
    const captured = capturePolicy(paths, fs);
    if (captured.refusal) return captured;
    const readFs = captured.fs;
    let raw, loaded, beforeText, projects, overlay, reading = "triggers";
    try {
      beforeText = readFs.readFileSync(paths.triggersPath, "utf8");
      loaded = parseTriggersDocument(beforeText, paths.triggersPath, versions);
      raw = JSON.parse(beforeText);
      reading = "projects";
      projects = paths.projectsFile ? parseProjects(readFs.readFileSync(paths.projectsFile, "utf8"), paths.projectsFile) : [];
      reading = "settings";
      const settings = paths.settingsFile ? readOverlay(paths.settingsFile, { fs: readFs }) : { overlay: {} };
      if (settings.invalid) return refuse("The settings file does not load. Correct it before choosing what runs a model.", 409);
      overlay = settings.overlay ?? {};
    } catch { return refuse(`The ${reading} file could not be read or does not load. Correct it before choosing what runs a model.`, 409); }
    if (body.op === "choose" && modelAgentsDigest(raw.modelAgents) !== body.expected) return refuse("What runs these models changed since the page drew it, so nothing was changed. Reload the page and do it again.", 409);

    const provider = body.op === "choose" ? body.provider : [...new Set([...Object.keys(body.before.agents ?? {}), ...Object.keys(body.after.agents ?? {})])][0] ?? Object.keys(MODEL_AGENT_NAMES)[0];
    const other = body.op === "choose" && body.agent !== DEFAULT_AGENT ? body.agent : MODEL_AGENT_NAMES[provider]?.[0];
    if (other === undefined) return refuse("There is nothing to put back.");
    let row = null;
    try { row = triedAgents(await trials())[other] ?? null; } catch { if (body.op === "choose" && body.agent !== DEFAULT_AGENT) return refuse("Whether this agent was tried could not be read, so nothing was changed. Try again.", 503); }
    const label = agentLabel(other), company = subscriptionRoute(provider).name;
    if (body.op === "choose" && body.agent !== DEFAULT_AGENT && (row?.trial ?? null) === null) return refuse(`${label} was not tried yet at the version this release takes. Try it on Updates first: it costs nothing.`, 409);

    const deployment = { provider: overlay.provider ?? env.PI_PROVIDER ?? DEFAULT_PROVIDER, model: overlay.model ?? env.PI_MODEL ?? DEFAULT_MODEL };
    const cap = overlay.maxCostUsd ?? settingUnder("maxCostUsd");
    const [asked, planned] = await Promise.all([agentFactsOf({ readHosts, packagesStaged, cap, ms: jobsReadMs }), plannedOf(planProviders, jobsReadMs)]), facts = { ...asked, provider, agent: other, planned }, stands = facts.places.stands(other);
    const reach = (document, parsed) => {
      const entries = document.triggers ?? [], { runs } = collectModelPolicies({ entries, modelRoles: parsed.modelRoles, modelPools: parsed.modelPools, projects, deployment, envList: allowedModelsFrom(env), resolveFolder: (path) => readFs.realpathSync(path) });
      return agentReach({ ...facts, entries, runs, choice: parsed.modelAgents });
    };

    const base = reach(raw, loaded), lacking = base.filter((one) => one.lacks.length > 0 && one.held === null && !one.noPi);
    // Whom "Keep pi" is for: those that need what it can't do, and those that would start nothing with it. One whose pool has no share for pi gains nothing by it.
    const under = body.op === "choose" && body.agent !== DEFAULT_AGENT ? reach(raw, { ...loaded, modelAgents: { ...loaded.modelAgents, [provider]: body.agent } }) : [], keeps = under.filter((one) => one.held === null && !one.noPi && (one.lacks.length > 0 || one.standing === "none" || one.ifPlanned));
    let next;
    if (body.op === "restore") { const made = restored(raw, body); if (made.refusal) return made; next = made.next; } else {
      next = structuredClone(raw);
      const { [provider]: _was, ...others } = next.modelAgents ?? {};
      putAgents(next, body.agent === DEFAULT_AGENT ? others : { ...others, [provider]: body.agent });
      if (body.agent !== DEFAULT_AGENT && keeps.length > 0 && body.rest === undefined) return refuse(`${lacking.length > 0 ? `${plural(lacking.length, "automation needs", "automations need")} what ${label} can't do` : [[keeps.filter((one) => one.standing === "none").length, "would"], [keeps.filter((one) => one.standing !== "none").length, "may"]].filter(([n]) => n > 0).map(([n, word]) => `${plural(n, "automation", "automations")} ${word} start nothing`).join(" and ")}. Choose whether ${keeps.length === 1 ? "it stays" : "they stay"} with pi.`, 409);
      if (body.agent !== DEFAULT_AGENT && body.rest === "pi") for (const one of keeps) next.triggers[one.index].run.agent = DEFAULT_AGENT;
    }
    if (same(raw, next)) return { unchanged: `${body.agent === DEFAULT_AGENT ? "pi" : label} runs these models already.` };
    let nextText, nextLoaded;
    try {
      nextText = triggersFileText(next.triggers, next, versions);
      nextLoaded = parseTriggersDocument(nextText, paths.triggersPath, versions);
    } catch (error) { return refuse(`The triggers file would not load with this change${error?.piDispatchConfig === true ? `: ${String(error.message).replace(`: ${paths.triggersPath}`, "")}` : ""}.`, 409); }

    const rowName = (index) => automationName(raw.triggers[index], index, () => `Row ${index + 1}`), names = (list) => few(list.map((one) => rowName(one.index)));
    const after = reach(next, nextLoaded), was = new Map(base.map((one) => [one.index, one.standing])), live = after.filter((one) => !one.off);
    const rows = (raw.triggers ?? []).flatMap((entry, index) => (same(entry, next.triggers[index]) ? [] : [index])), kept = rows.filter((index) => next.triggers[index].run.agent === DEFAULT_AGENT);
    const chosen = nextLoaded.modelAgents[provider] ?? DEFAULT_AGENT, nowhere = facts.places.nowhere(chosen);
    const none = live.filter((one) => one.standing === "none"), some = live.filter((one) => one.standing === "some"), withPi = some.filter((one) => one.part), perhaps = some.filter((one) => !one.part && one.ifPlanned), others = some.filter((one) => !one.part && !one.ifPlanned), alone = none.filter((one) => one.noPi), bare = none.filter((one) => !one.noPi), all = bare.filter((one) => one.noneFor === undefined), again = live.filter((one) => one.standing === "all" && was.get(one.index) !== "all");
    const queued = jobs ? await line({ before: loaded, after: nextLoaded, projects, deployment, planned: facts.planned, other, facts }) : { rows: [], incomplete: false };
    const summary = [
      body.op === "restore" ? `Puts back what ran the models of ${company} before.` : chosen === DEFAULT_AGENT ? `pi runs the models of ${company} again.` : `${agentLabel(chosen)} runs the models of ${company}.`,
      ...(chosen === DEFAULT_AGENT ? [] : nowhere ? [`${nowhereText(chosen, stands)} Until that changes, nothing starts with it.`] : placeSentences(chosen, stands)),
      ...[[(one) => was.get(one.index) === "none", " still"], [(one) => was.get(one.index) !== "none", ""]].map(([of, still]) => { const ones = alone.filter((one) => one.noneFor === undefined && of(one)); return ones.length === 0 ? null : `${names(ones)}${still} ${ones.length === 1 ? "starts" : "start"} nothing: the pool gives these models to ${label} alone. Take that split out of the pool.`; }),
      ...alone.filter((one) => one.noneFor !== undefined).map((one) => `${rowName(one.index)} starts nothing for ${few(one.noneFor)}: the version of the pool there gives these models to ${label} alone. Take that split out of it.`),
      ...bare.filter((one) => one.noneFor !== undefined).map((one) => `${rowName(one.index)} starts nothing for ${few(one.noneFor)}: it has no other model there${one.keyOnly ? " a plan pays for" : " to go on with"}.`),
      all.length > 0 ? `${names(all)} ${all.length === 1 ? "starts" : "start"} nothing: ${all.length === 1 ? "it has" : "they have"} no other model ${all.some((one) => one.keyOnly) ? "a plan pays for" : "to go on with"}.` : null,
      withPi.length > 0 ? `${names(withPi)} ${withPi.length === 1 ? "goes" : "go"} on with pi's part of these models, and any others in the pool.` : null,
      others.length > 0 ? `${names(others)} ${others.length === 1 ? "goes" : "go"} on without these models, on the others ${others.length === 1 ? "it has" : "they have"}.` : null,
      perhaps.length > 0 ? `${names(perhaps)} ${perhaps.length === 1 ? "goes" : "go"} on only where a plan pays for ${perhaps.length === 1 ? "its" : "their"} next models, and which plans do could not be read. Where a key does, ${perhaps.length === 1 ? "it starts" : "they start"} nothing.` : null,
      again.length > 0 ? `${names(again)} ${again.length === 1 ? "has" : "have"} these models again.` : null,
      kept.length > 0 ? `${few(kept.map(rowName))} ${kept.length === 1 ? "stays" : "stay"} with pi, whatever is chosen here.` : null,
      chosen !== DEFAULT_AGENT && after.some((one) => one.lacks.length > 0 && one.held === null) ? `${names(after.filter((one) => one.lacks.length > 0 && one.held === null))} would need what ${agentLabel(chosen)} can't do.` : null,
      queued.rows.length > 0 ? `${plural(queued.rows.length, "job")} in line ${queued.rows.length === 1 ? "stops" : "stop"}, and nothing is spent on ${queued.rows.length === 1 ? "it" : "them"}: ${few(queued.rows.map((one) => `${one.jobId} (${modelRefusalWhy(one.reason)})`))}.` : null,
      queued.incomplete ? "Not every job in line could be read, so more of them may stop." : null,
      "What runs now goes on as it is.",
      "A machine with its own copy of this file keeps what it has until that copy changes.",
      (raw.version ?? 1) < 29 && JSON.parse(nextText).version >= 29 ? "The file gets version 29: a worker or receiver of an older release starts none of its jobs until it is upgraded." : null,
    ].filter((words) => words !== null);
    const textOf = (document) => `${JSON.stringify({ modelAgents: document.modelAgents ?? {}, ...(rows.length > 0 ? { automations: Object.fromEntries(rows.map((index) => [`${rowName(index)} (row ${index + 1})`, { agent: document.triggers[index].run.agent ?? null }])) } : {}) }, null, 2)}\n`;
    const inverseBody = { op: "restore", before: sliceOf(raw, rows), after: sliceOf(next, rows) };
    return {
      target: paths.triggersPath, expect: captured.expect, beforeText: textOf(raw), afterText: textOf(next), beforeDigest: sha(beforeText), afterDigest: sha(nextText), summary, inverseBody,
      plan: { op: body.op, provider, agent: chosen, label: agentLabel(chosen), company, stops: none.length, ...(nowhere ? { nowhere } : {}), inverseBody },
      payload: { body: structuredClone(body), envDigest: envDigest(env), effectDigest: sha(after) }, next,
    };
  }

  async function apply(entry, ctx) {
    if (!authority(ctx)) return { invalid: DENIED.refusal };
    if (!entry?.payload?.body || envDigest(env) !== entry.payload.envDigest) return { invalid: "What this console may run on changed. Preview the change again." };
    const current = await plan(entry.payload.body, ctx, { jobs: false });
    if (current.refusal || current.unchanged) return { invalid: current.refusal ?? "What runs these models changed. Preview the change again." };
    const expected = Array.isArray(entry.expect) ? entry.expect : [];
    if (expected.length !== current.expect.length || expected.some((input, index) => input.path !== current.expect[index].path || input.text !== current.expect[index].text)) return { invalid: "One of the files changed after the preview. Reload the page and preview the change again." };
    if (entry.payload.effectDigest !== current.payload.effectDigest) return { invalid: "What this change reaches is not what the preview said any more. Reload the page and preview the change again." };
    const { next } = current;
    return writeTriggers({
      triggersPath: paths.triggersPath, mutate: () => structuredClone(next.triggers),
      mutateDocument: (doc) => { const { modelAgents: _was, ...rest } = doc; return next.modelAgents === undefined ? rest : { ...rest, modelAgents: structuredClone(next.modelAgents) }; },
      expect: expected, fs, now, ...versions,
    });
  }
  return { preview: async (body, ctx) => { const out = await plan(body, ctx); if (out.next === undefined) return out; const { next: _next, ...rest } = out; return rest; }, apply };
}
