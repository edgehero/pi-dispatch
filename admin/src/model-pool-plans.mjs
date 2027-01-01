/**
 * A person's change of the shared model pools (issue #1683): `modelPools` in the triggers file, and which automations and reviews draw
 * from them. Built as model-role-plans.mjs is: a preview over one reading of every policy input, a Confirm that rebuilds it and
 * compares, and the triggers file's locked writer. Only a person reaches it; no tool, chat or agent does.
 *
 * ONE WRITE. A pool that starts to mix a plan with a key needs a dollar limit on every automation that has none, or their jobs are
 * refused (`auth-route-unbounded`). The preview refuses without them and names each, and takes them in the same body, so the pool and
 * the limits are one write: there is no moment in which the one stands without the other.
 *
 * WHAT THE LINE SAYS IS THE WORKER'S. A job in line is asked of the pickup's own policy check and `resolveModelPool`, under the file as
 * it stands and as it would be, and a job that drew a model already of its stored choice.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { DEFAULT_MODEL, DEFAULT_PROVIDER, allowedModelsFrom } from "@edgehero/pi-dispatch/config";
import { checkModelsKnown as catalogCheck } from "@edgehero/pi-dispatch/model-catalog";
import { readOverlayModels } from "@edgehero/pi-dispatch/model-endpoints";
import { DEFAULT_AGENT } from "@edgehero/pi-dispatch/agents";
import { AGENT_NOT_ALLOWED, agentJobGoesOn, agentLabel, agentShut, linesOf, openPool } from "@edgehero/pi-dispatch/model-agents";
import { agentFactsOf, allowedFor, lackedWords, lacksOf, refusalOf, reviewAsks, shutText } from "./agent-places.mjs";
import { isModelPoolName, modelPoolVersions, poolsNamedBy, resolveModelPool, samePoolDraw } from "@edgehero/pi-dispatch/model-pools";
import { modelSelectionProblem, modelSelectionWeight, namedPoolOf, splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { makeCheckModelSelectionPolicy } from "@edgehero/pi-dispatch/model-selection-policy";
import { identityForModelSelection, readModelSelection, unstartedChoice } from "@edgehero/pi-dispatch/model-selection-state";
import { isNoLimit } from "@edgehero/pi-dispatch/no-limit";
import { isProjectId, parseProjects, projectOf } from "@edgehero/pi-dispatch/projects";
import { readOverlay } from "@edgehero/pi-dispatch/runtime-settings";
import { reviewCapOf, reviewOfEntry } from "@edgehero/pi-dispatch/review-stage";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "@edgehero/pi-dispatch/subscription-routes";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { heldAgentOf, triggersFileText, writeTriggers } from "@edgehero/pi-dispatch/triggers-file";
import { agentsJoinedText } from "./model-agent-reach.mjs";
import { capturePolicy, checkModelPolicy, envDigest } from "./model-role-plans.mjs";
import { collectModelPolicies, hasOwnLimit } from "./models-view.mjs";
import { modelPoolDigest, triggerEntryDigest } from "./trigger-edit-core.mjs";
import { modelRefusalWhy } from "./words.mjs";

export const MODEL_POOL_EDIT_FIELDS = Object.freeze(["op", "scope", "name", "candidates", "weights", "agents", "limits", "to", "ownCopies", "index", "part", "expected", "pageDigest", "before", "after"]);
export const MODEL_POOL_OPS = Object.freeze(["new", "change", "delete", "share", "use", "own", "restore"]);
/** What each act takes beside itself: a field of another act is refused, never ignored. */
const TAKES = Object.freeze({
  new: ["scope", "name", "candidates", "weights", "agents", "limits"],
  change: ["scope", "name", "candidates", "weights", "agents", "limits", "expected"],
  delete: ["scope", "name", "to", "ownCopies", "expected", "limits"],
  share: ["scope", "name", "index", "limits", "pageDigest"],
  use: ["name", "index", "part", "limits", "pageDigest"],
  own: ["index", "candidates", "weights", "agents", "limits", "pageDigest"],
  restore: ["before", "after"],
});
const PARTS = Object.freeze(["work", "review"]);
const JOBS_READ_MS = 10_000;
const NAMED_MAX = 5;
/** The run's fields a pool's change may write, and a review's: what an Undo puts back, and nothing beside them. */
const RUN_KEYS = Object.freeze(["provider", "model", "models", "fallbackModels", "modelSelection", "maxCostUsd", "maxSubscriptionUsd"]);
const REVIEW_KEYS = Object.freeze(["pool", "maxCostUsd"]);

const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sha = (value) => createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const refuse = (refusal, status = 400, more = {}) => ({ refusal, status, ...more });
const authority = (ctx) => ctx?.surface === "console" && ctx?.role === "operator";
const DENIED = Object.freeze({ refusal: "Only a person in the operator console can change a model pool.", status: 403 });
const list = (items) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0] ?? "");
const few = (items) => (items.length > NAMED_MAX ? `${items.slice(0, NAMED_MAX).join(", ")} and ${items.length - NAMED_MAX} more` : list(items));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const poolTitle = (scope, name) => (scope === "default" ? name : `${name} of ${scope}`);
const poolBody = ({ candidates, weights, agents }) => ({ candidates: [...candidates], ...(plain(weights) && Object.keys(weights).length > 0 ? { weights: { ...weights } } : {}), ...(plain(agents) && Object.keys(agents).length > 0 ? { agents: structuredClone(agents) } : {}) });

const ROW_RE = /^(?:0|[1-9]\d{0,3})$/;
/**
 * Whether `part` is what `sliceOf` writes and nothing beside it. An Undo's body comes back from the browser, so a key it does not
 * write is a change of an automation that no preview would name.
 */
const holds = (source, keys) => plain(source) && same(Object.keys(source).sort(), [...keys].sort());
const isSlice = (part) => holds(part, ["pools", "rows"]) && (part.pools === null || plain(part.pools)) && plain(part.rows)
  && Object.entries(part.rows).every(([index, row]) => ROW_RE.test(index) && holds(row, ["what", "run", "review"]) && typeof row.what === "string" && holds(row.run, RUN_KEYS) && (row.review === null || holds(row.review, REVIEW_KEYS)));

function inputProblem(body) {
  if (!plain(body) || !MODEL_POOL_OPS.includes(body.op)) return "Choose what to do with the pool.";
  const strange = Object.keys(body).filter((key) => key !== "op" && !TAKES[body.op].includes(key) && body[key] !== undefined);
  if (strange.length > 0) return `The pool form sent a field that this change does not take: ${strange[0]}.`;
  if (body.op === "restore") return isSlice(body.before) && isSlice(body.after) && same(Object.keys(body.before.rows), Object.keys(body.after.rows)) ? null : "There is nothing to put back.";
  if (TAKES[body.op].includes("scope") && !isProjectId(body.scope)) return "Choose every project, or one project.";
  if (body.op !== "own" && !(body.op === "use" && body.name === null) && !isModelPoolName(body.name)) return "A pool's name is a lowercase letter, then letters, digits, dash and underscore, at most 32 characters.";
  if (["new", "change"].includes(body.op) || (body.op === "own" && body.candidates !== undefined)) {
    const problem = modelSelectionProblem({ strategy: "random", candidates: body.candidates, ...(body.weights === undefined ? {} : { weights: body.weights }), ...(body.agents === undefined ? {} : { agents: body.agents }) });
    if (problem !== null) return `This pool ${problem}.`;
  }
  if (["share", "use", "own"].includes(body.op) && (!Number.isSafeInteger(body.index) || body.index < 0)) return "Choose an automation.";
  if (body.op === "use" && !PARTS.includes(body.part)) return "Choose the work of the automation, or its review.";
  if (body.op === "use" && body.name === null && body.part !== "review") return "An automation's work needs a pool. Choose a model for it on its Edit tab.";
  if (body.op === "delete" && body.to !== undefined && (!isModelPoolName(body.to) || body.to === body.name)) return "Choose another pool to move them to.";
  if (body.op === "delete" && body.ownCopies !== undefined && (typeof body.ownCopies !== "boolean" || (body.ownCopies && body.to !== undefined))) return "Move them to another pool, or give each its own copy, not both.";
  if (body.limits !== undefined && (!plain(body.limits) || Object.entries(body.limits).some(([key, value]) => !/^\d{1,4}:(work|review|plan)$/.test(key) || (value === null ? !["use", "own"].includes(body.op) : typeof value !== "string") || (value !== null && !isNoLimit(value) && !/^\d{1,6}(\.\d{1,6})?$/.test(value.trim()))))) return "A limit is a number of dollars, or No limit.";
  return null;
}

const reviewOf = (entry) => entry?.run?.mergeGrant?.review ?? entry?.run?.review;
/** Has `run` draw from `selection` in the place of every field that named its models before. */
function draw(run, selection) {
  for (const key of ["provider", "model", "models", "fallbackModels"]) delete run[key];
  run.modelSelection = selection;
}
/** A pool of the automation's own needs the list of what its runs may use beside it, and that is the pool and what helps it. */
function giveOwn(run, pool) {
  draw(run, { strategy: "random", ...poolBody(pool) });
  run.models = [...new Set([...pool.candidates, ...(Array.isArray(run.auxiliaryModels) ? run.auxiliaryModels : [])])];
}
function setLimits(triggers, limits = {}) {
  for (const [key, value] of Object.entries(limits)) {
    const [index, part] = key.split(":");
    const entry = triggers[Number(index)];
    const target = part === "review" ? reviewOf(entry) : entry?.run;
    // `plan` is what its runs may use of a plan, at list price (issue #1008).
    const field = part === "plan" ? "maxSubscriptionUsd" : "maxCostUsd";
    if (!plain(target)) continue;
    if (value === null) delete target[field];
    else target[field] = value.trim();
  }
}

/** The document after the change, or a refusal in a person's words. `uses` is what the file as it stands draws from where. */
function proposed(raw, body, { uses, rowName }) {
  const next = structuredClone(raw);
  const pools = plain(next.modelPools) ? next.modelPools : {};
  const at = (scope, name) => (Object.hasOwn(pools, scope) && Object.hasOwn(pools[scope], name) ? pools[scope][name] : null);
  const title = poolTitle(body.scope, body.name);
  const set = (scope, name, pool) => { pools[scope] = { ...(Object.hasOwn(pools, scope) ? pools[scope] : {}), [name]: poolBody(pool) }; next.modelPools = pools; };
  const take = (scope, name) => {
    delete pools[scope][name];
    if (Object.keys(pools[scope]).length === 0) delete pools[scope];
    if (Object.keys(pools).length === 0) delete next.modelPools;
  };
  const row = () => {
    const entry = next.triggers?.[body.index];
    if (!plain(entry?.run)) return refuse(`There is no usable automation at row ${body.index + 1}. Reload the page.`, 409);
    if (triggerEntryDigest(raw.triggers[body.index]) !== body.pageDigest) return refuse("This automation changed since the page drew it, so nothing was changed. Reload the page and do it again.", 409);
    return { entry };
  };
  const held = body.scope === undefined ? null : at(body.scope, body.name);
  if (["change", "delete"].includes(body.op)) {
    if (held === null) return refuse(`There is no pool ${title} any more. Reload the page.`, 409);
    if (modelPoolDigest(held) !== body.expected) return refuse(`${title} changed since the page drew it, so nothing was changed. Reload the page and do it again.`, 409);
  }
  if (["new", "share"].includes(body.op) && held !== null) return refuse(`There is a pool ${title} already. Choose another name.`, 409);
  if (body.op === "change" && body.limits === undefined && samePoolDraw(held, body) && same(held.candidates, body.candidates)) return { next: raw };
  if (body.op === "new" || body.op === "change") {
    set(body.scope, body.name, body);
    setLimits(next.triggers, body.limits);
    return { next };
  }
  if (body.op === "share") {
    const got = row();
    if (got.refusal) return got;
    const own = got.entry.run.modelSelection;
    if (modelSelectionProblem(own) !== null) return refuse(`${rowName(body.index)} has no pool of its own to share.`, 409);
    set(body.scope, body.name, own);
    draw(got.entry.run, { strategy: "random", pool: body.name });
    setLimits(next.triggers, body.limits);
    return { next };
  }
  if (body.op === "use") {
    const got = row();
    if (got.refusal) return got;
    if (body.name !== null && !Object.values(pools).some((named) => Object.hasOwn(named, body.name))) return refuse(`There is no pool ${body.name}. Reload the page.`, 409);
    if (body.part === "review") {
      const review = reviewOf(got.entry);
      if (!plain(review)) return refuse(`${rowName(body.index)} has no review that could draw from a pool.`, 409);
      if (body.name === null) delete review.pool;
      else review.pool = body.name;
    } else {
      if (got.entry.run.command !== undefined) return refuse(`${rowName(body.index)} runs a command and no model.`, 409);
      draw(got.entry.run, { strategy: "random", pool: body.name });
    }
    setLimits(next.triggers, body.limits);
    return { next };
  }
  if (body.op === "own") {
    const got = row();
    if (got.refusal) return got;
    const use = uses.find((one) => one.index === body.index && one.part === "work");
    if (use === undefined) return refuse(`${rowName(body.index)} draws from no shared pool.`, 409);
    if (body.candidates === undefined && use.versions.length !== 1) return refuse(`${rowName(body.index)} draws from more than one version of ${use.name}, one for each project it runs in, and its own pool can be only one. Choose its models on its Edit tab.`, 409);
    giveOwn(got.entry.run, body.candidates === undefined ? use.versions[0].pool : body);
    setLimits(next.triggers, body.limits);
    return { next };
  }
  // Delete. A version of one project goes back to the common one by itself, where there is one.
  const drawing = uses.filter((use) => use.name === body.name && use.versions.some((version) => version.scope === body.scope));
  const common = body.scope !== "default" && at("default", body.name) !== null;
  if (drawing.length > 0 && !common && body.to === undefined && body.ownCopies !== true) return refuse(`${title} can't be deleted yet: ${few(drawing.map((use) => use.said))} ${drawing.length === 1 ? "draws" : "draw"} from it. Move them to another pool, or give each its own copy.`, 409);
  if (body.to !== undefined) {
    if (!drawing.every((use) => use.versions.every((version) => at(version.scope, body.to) !== null || at("default", body.to) !== null))) return refuse(`${body.to} is no pool where these automations run. Choose another one.`, 409);
    for (const use of drawing) {
      const entry = next.triggers[use.index];
      if (use.part === "review") reviewOf(entry).pool = body.to;
      else entry.run.modelSelection = { strategy: "random", pool: body.to };
    }
  }
  if (body.ownCopies === true) {
    const cannot = drawing.filter((use) => use.part === "review" || use.versions.length !== 1);
    if (cannot.length > 0) return refuse(`${few(cannot.map((use) => use.said))} can't have a copy of its own: a review draws from a shared pool or from the pool of the work, and a pool of an automation's own is the same in every project. Move ${cannot.length === 1 ? "it" : "them"} to another pool first.`, 409);
    for (const use of drawing) giveOwn(next.triggers[use.index].run, use.versions[0].pool);
  }
  take(body.scope, body.name);
  setLimits(next.triggers, body.limits);
  return { next };
}

/** Which automation a row is: everything of it but the switch and what a pool's change writes, so an Undo never lands on the one that took its row. */
const whatOf = (entry) => {
  const { off: _off, run, ...rest } = entry ?? {}, kept = Object.fromEntries(Object.entries(plain(run) ? run : {}).filter(([key]) => !RUN_KEYS.includes(key)));
  const review = (value) => (plain(value) ? Object.fromEntries(Object.entries(value).filter(([key]) => !REVIEW_KEYS.includes(key))) : value);
  if (kept.review !== undefined) kept.review = review(kept.review);
  if (plain(kept.mergeGrant)) kept.mergeGrant = { ...kept.mergeGrant, review: review(kept.mergeGrant.review) ?? null };
  return sha([rest, kept]);
};
/** What an Undo needs: the block, and of each row that moved which automation it is and the fields a pool's change writes. */
const pickKeys = (source, keys) => (plain(source) ? Object.fromEntries(keys.map((key) => [key, source[key] === undefined ? null : structuredClone(source[key])])) : null);
function sliceOf(raw, rows) {
  return { pools: raw.modelPools === undefined ? null : structuredClone(raw.modelPools), rows: Object.fromEntries(rows.map((index) => [index, { what: whatOf(raw.triggers?.[index]), run: pickKeys(raw.triggers?.[index]?.run, RUN_KEYS), review: pickKeys(reviewOf(raw.triggers?.[index]), REVIEW_KEYS) }])) };
}
function restored(raw, body) {
  const rows = Object.keys(body.after.rows).map(Number);
  if (!same(sliceOf(raw, rows), body.after)) return refuse("The pools or the automations that draw from them changed after the edit being undone. Reload the page and change what you need there.", 409);
  const next = structuredClone(raw);
  if (body.before.pools === null) delete next.modelPools;
  else next.modelPools = structuredClone(body.before.pools);
  const put = (target, values) => { for (const [key, value] of Object.entries(values ?? {})) { if (value === null) delete target[key]; else target[key] = structuredClone(value); } };
  for (const index of rows) {
    put(next.triggers[index].run, body.before.rows[index]?.run);
    if (plain(reviewOf(next.triggers[index]))) put(reviewOf(next.triggers[index]), body.before.rows[index]?.review);
  }
  return { next };
}

const said = (entry) => {
  const only = (source, keys) => Object.fromEntries(keys.filter((key) => source?.[key] !== undefined).map((key) => [key, source[key]]));
  const review = reviewOf(entry);
  return { ...only(entry.run, RUN_KEYS), ...(plain(review) ? { review: only(review, REVIEW_KEYS) } : {}) };
};

/**
 * Every use of a shared pool in a document: `{ index, part, name, off, cap, versions: [{ scope, pool }], missing, said }`, by the
 * worker's own reach (`collectModelPolicies`), so a schedule in one project meets that project's version alone. `missing` is a project
 * the automation can run in where no pool has the name.
 */
export function sharedPoolUses({ triggers = [], modelPools = {}, modelRoles = {}, projects = [], deployment = {}, envList = null, resolveFolder, rowName = (index) => `Row ${index + 1}` } = {}) {
  const facts = collectModelPolicies({ entries: triggers, modelRoles, modelPools, projects, deployment, envList, ...(resolveFolder ? { resolveFolder } : {}) });
  return triggers.flatMap((entry, index) => poolsNamedBy(entry?.run).map(({ part, name }) => {
    const reached = new Set(facts.runs.filter((run) => run.sourceIndex === index && (run.part ?? "work") === part && run.modelPool?.name === name).map((run) => run.modelPool.scope));
    const cap = part === "review" ? reviewCapOf(reviewOfEntry(entry), entry.run) : entry.run.maxCostUsd;
    return {
      index, part, name, off: entry.off === true, cap: cap ?? null, versions: modelPoolVersions(modelPools, name, [null, ...projects.map((project) => project.id)]).filter((version) => reached.has(version.scope)),
      missing: facts.checks.find((check) => check.sourceIndex === index && check.pool?.part === part && check.pool.name === name)?.pool.without ?? [], said: part === "review" ? `the review of ${rowName(index)}` : rowName(index),
    };
  }));
}

const capped = hasOwnLimit;
/**
 * Whether a run of a pool could meet a model a plan pays for beside one a key pays for. `plans` is the providers a plan pays for here, or
 * null where nobody knows: then any other provider beside one that can be on a plan is such a mix, as `triggers check` has it.
 */
export function poolMixes(pool, plans) {
  const providers = new Set(pool.candidates.map((ref) => splitModelEntry(ref)?.provider));
  return plans === null ? providers.size > 1 && [...providers].some((one) => SUBSCRIPTION_ROUTE_PROVIDERS.includes(one)) : new Set([...providers].map((one) => plans.has(one))).size > 1;
}

/**
 * `readLine(judge)` answers `{ rows, incomplete }` of the jobs in line `judge(data, hosts, job)` refuses, as the role edit's reader does;
 * `redis()` a client to read a job's stored choice with; `planProviders()` the providers a subscription pays for on this deployment, or
 * null where that is not known.
 */
export function createModelPoolActions({ paths, env = {}, fs = nodeFs, now = Date.now, checkModelsKnown = catalogCheck, versions = {}, readLine = async () => ({ rows: [], incomplete: true }), redis = () => null, planProviders = async () => null, readHosts = async () => null, settingUnder = () => undefined, packagesStaged = () => false, jobsReadMs = JOBS_READ_MS } = {}) {
  /** The jobs in line under the file as it stands and as it would be: `{ uses, rows, incomplete }`. */
  async function line({ beforeText, afterText, before, after, projects, envList, plans, facts }) {
    const policy = (text) => makeCheckModelSelectionPolicy({ triggersPath: paths.triggersPath, allowedModels: envList, fs: { readFileSync: () => text } });
    const [was, will] = [policy(beforeText), policy(afterText)];
    let uses = 0;
    const judge = async (data, _hosts, job) => {
      // A merge gate's review is in line as a reference and learns its pool only at its start: it draws from the pool as it is then.
      if (data?.modelSelection === undefined) return {};
      if (was(data, { queueJobId: job?.id }).ok !== true) return {};
      const checked = will(data, { queueJobId: job?.id });
      if (checked.ok !== true) return { refused: checked.refused ?? "model-selection-policy-changed" };
      if (namedPoolOf(data.modelSelection) === null) return {};
      const project = projectOf(data, projects);
      const [old, now_] = [resolveModelPool(data, before.modelPools, project), resolveModelPool(data, after.modelPools, project)];
      if (old.refused) return {};
      if (now_.refused) return { refused: now_.refused };
      const [oldPool, newPool] = [old.data.modelSelection, now_.data.modelSelection];
      if (samePoolDraw(oldPool, newPool)) return {};
      // Issue #1778: a pool that leaves a job no model an agent may run starts nothing. One that began goes on with pi, and one that drew keeps what it drew below.
      const noneLeft = (document, pool) => { const held = heldAgentOf(document.triggers, data); return openPool(pool, { job: held === undefined ? data : { ...data, agent: held }, choice: document.modelAgents, allowed: allowedFor(facts.places, data, facts) }).open.size === 0; };
      const stops = !agentJobGoesOn(data) && noneLeft(after, newPool) && !noneLeft(before, oldPool);
      // A job keeps the limit it was queued with: one without is not saved by the limit this change gives its automation.
      if (!poolMixes(oldPool, plans) && poolMixes(newPool, plans) && !capped(data.maxCostUsd)) return { refused: "auth-route-unbounded" };
      const client = redis(), id = job === undefined ? null : identityForModelSelection(job, { queueName: job.queueName });
      let state = null;
      if (id !== null) {
        if (client === null) return { unknown: true };
        state = await readModelSelection(client, id);
        if (state?.invalid || state?.newer) return { unknown: true };
      }
      if (state !== null && !unstartedChoice(state)) return newPool.candidates.includes(state.ref) ? {} : { refused: "model-selection-policy-changed", why: "it ran on a model that leaves the pool" };
      if (stops) return { refused: refusalOf(facts.places, newPool.candidates.flatMap((ref) => linesOf(newPool, ref, { job: data, choice: after.modelAgents }).map((one) => one.agent)).find((agent) => agent !== DEFAULT_AGENT), data, facts) ?? AGENT_NOT_ALLOWED };
      uses += 1;
      return {};
    };
    let timer;
    try {
      const late = new Promise((resolve) => { timer = setTimeout(resolve, jobsReadMs, { rows: [], incomplete: true }); });
      const got = (await Promise.race([Promise.resolve().then(() => readLine(judge)), late])) ?? { rows: [], incomplete: true };
      return { uses, ...got };
    } catch {
      return { uses, rows: [], incomplete: true };
    } finally {
      clearTimeout(timer);
    }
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
    const resolveFolder = (path) => readFs.realpathSync(path);
    let raw, loaded, beforeText, projects, deployment, overlayCap, envList, models, reading = "triggers";
    try {
      beforeText = readFs.readFileSync(paths.triggersPath, "utf8");
      loaded = parseTriggersDocument(beforeText, paths.triggersPath, versions);
      raw = JSON.parse(beforeText);
      reading = "projects";
      projects = paths.projectsFile ? parseProjects(readFs.readFileSync(paths.projectsFile, "utf8"), paths.projectsFile) : [];
      reading = "settings";
      const settings = paths.settingsFile ? readOverlay(paths.settingsFile, { fs: readFs }) : { overlay: {} };
      if (settings.invalid) return refuse("The settings file does not load. Correct it before changing a pool.", 409);
      overlayCap = settings.overlay.maxCostUsd;
      deployment = { provider: settings.overlay.provider ?? env.PI_PROVIDER ?? DEFAULT_PROVIDER, model: settings.overlay.model ?? env.PI_MODEL ?? DEFAULT_MODEL };
      envList = allowedModelsFrom(env);
      reading = "models";
      models = readOverlayModels(paths.globalPiDir, { readFileSync: (...args) => readFs.readFileSync(...args), lstatSync: (...args) => readFs.lstatSync(...args) });
    } catch { return refuse(`The ${reading} file could not be read or does not load. Correct it before changing a pool.`, 409); }
    if (body.scope !== undefined && body.scope !== "default" && !projects.some((project) => project.id === body.scope) && !Object.hasOwn(raw.modelPools ?? {}, body.scope)) return refuse(`There is no project ${body.scope}.`, 409);
    const rowName = (index) => automationName(raw.triggers[index], index, () => `Row ${index + 1}`);
    const usesOf = (document, pools) => sharedPoolUses({ triggers: document.triggers, modelPools: pools, modelRoles: loaded.modelRoles, projects, deployment, envList, resolveFolder, rowName });
    const usesBefore = usesOf(raw, loaded.modelPools);
    const made = body.op === "restore" ? restored(raw, body) : proposed(raw, body, { uses: usesBefore, rowName });
    if (made.refusal) return made;
    const { next } = made;
    if (same(raw, next)) return { unchanged: "The pool is like this already." };
    let nextText, nextLoaded;
    try {
      nextText = triggersFileText(next.triggers, next, versions);
      nextLoaded = parseTriggersDocument(nextText, paths.triggersPath, versions);
    } catch (error) {
      return refuse(`The triggers file would not load with this change${error?.piDispatchConfig === true ? `: ${String(error.message).replace(`: ${paths.triggersPath}`, "")}` : ""}.`, 409);
    }
    const usesAfter = usesOf(next, nextLoaded.modelPools);
    const key = (use) => `${use.index}:${use.part}`;
    const was = new Map(usesBefore.map((use) => [key(use), use]));
    // What asked for a pool that is not there before this may go on doing so. The same automation asking for another one, or in one project more, may not.
    const unknown = usesAfter.map((use) => { const old = was.get(key(use)); return { ...use, more: use.missing.filter((project) => old?.name !== use.name || !old.missing.includes(project)) }; }).filter((use) => use.more.length > 0);
    // An automation that this Undo leaves alone draws from the pool it would take away.
    const users = body.op === "restore" ? unknown.filter((use) => same(raw.triggers[use.index], next.triggers[use.index])) : [];
    if (users.length > 0) return refuse(`${list(users.map((use) => use.said))} ${users.length === 1 ? "draws" : "draw"} from ${list([...new Set(users.map((use) => use.name))])} now, which this would take away. Choose another pool for ${users.length === 1 ? "it" : "them"} first.`, 409);
    if (unknown.length > 0 && body.op === "restore") return refuse(`${list(unknown.map((use) => use.said))} drew from a pool that was not there. Putting that back would have ${unknown.length === 1 ? "it" : "them"} start nothing, so nothing was changed.`, 409);
    if (unknown.length > 0) {
      const part = unknown.filter((use) => use.versions.length > 0);
      return refuse(`${few(unknown.map((use) => use.said))} would ask for a pool that is not there${part.length === 0 ? "" : ` in ${list([...new Set(part.flatMap((use) => use.more.map((project) => project ?? "work of no project")))])}`}, and start nothing${part.length === 0 ? "" : " there"}. Choose another pool for ${unknown.length === 1 ? "it" : "them"} first.`, 409);
    }
    // Another automation that was broken before stays as it is: it holds back no change of a pool, its own repair least of all.
    const checked = checkModelPolicy({ loaded: nextLoaded, raw: next, projects, deployment, envList, models, fs: readFs, checkKnown: checkModelsKnown, before: { loaded, raw }, candidates: body.candidates ?? [] });
    if (typeof checked === "string") return refuse(checked, 409);

    // Which automations draw from other models than before, in any project they run in.
    const drawn = (use) => JSON.stringify((use?.versions ?? []).map((version) => [version.scope, version.pool.candidates, version.pool.weights ?? null, ...(version.pool.agents === undefined ? [] : [version.pool.agents])]));
    const rows = raw.triggers.flatMap((entry, index) => (same(entry, next.triggers[index]) ? [] : [index]));
    // An automation that has a pool of its own after this is no use of a shared one, and it may draw from other models all the same.
    const bodies = (versions) => JSON.stringify([...new Set(versions.map(({ pool }) => JSON.stringify([...pool.candidates].sort().map((ref) => [ref, modelSelectionWeight(pool, ref), ...(pool.agents?.[ref] === undefined ? [] : [Object.entries(pool.agents[ref]).sort()])]))))].sort());
    const ownOf = (document, index) => { const run = document.triggers[index]?.run; return modelSelectionProblem(run?.modelSelection) === null ? { index, part: "work", name: null, off: document.triggers[index].off === true, cap: run.maxCostUsd ?? null, versions: [{ scope: null, pool: run.modelSelection }], said: rowName(index) } : null; };
    const ownAfter = rows.map((index) => ownOf(next, index)).filter(Boolean);
    const moved = [...usesAfter.filter((use) => drawn(use) !== drawn(was.get(key(use)))), ...ownAfter.filter((use) => bodies(use.versions) !== bodies(was.get(key(use))?.versions ?? ownOf(raw, use.index)?.versions ?? []))];
    if (body.op === "share") {
      // A project's own pool of that name goes before the one this makes, so what it draws there would be another mix.
      const mine = ownOf(raw, body.index).versions, other = (usesAfter.find((use) => use.index === body.index && use.part === "work")?.versions ?? []).filter((version) => bodies([version]) !== bodies(mine));
      if (other.length > 0) return refuse(`${list(other.map((version) => version.scope))} has a pool ${body.name} of its own with other models, so ${rowName(body.index)} would draw from those there. Choose another name.`, 409);
    }
    let bound = null;
    try { bound = await planProviders(); } catch { /* Not known: every provider that can be on a plan counts as one. */ }
    const plans = bound instanceof Set ? bound : null;
    const limited = new Set(Object.keys(body.limits ?? {}).map((one) => Number(one.split(":")[0])));
    const need = [...usesAfter, ...ownAfter].filter((use) => (moved.includes(use) || limited.has(use.index)) && !capped(use.cap) && use.versions.some((version) => poolMixes(version.pool, plans)));
    // An Undo puts back what stood, limits and all.
    if (need.length > 0 && body.op !== "restore") {
      return refuse(`${few(need.map((use) => use.said))} ${need.length === 1 ? "needs" : "need"} a limit first. This pool holds models a subscription pays for beside models an API key pays for, and without a limit of its own ${need.length === 1 ? "its jobs are" : "their jobs are"} refused. Give each a number${need.some((use) => use.part === "work") ? ", or No limit" : ""}.`, 409, { needLimits: need.map((use) => ({ index: use.index, part: use.part, said: use.said })) });
    }
    // On the automation's own form its limits are its own to change. Elsewhere one is only filled in where there is none.
    const mine = body.op === "own" ? ["work", "plan"] : body.op === "use" ? (body.part === "review" ? ["review"] : ["work", "plan"]) : null;
    const extra = Object.keys(body.limits ?? {}).filter((one) => {
      if (mine !== null) return !mine.some((part) => one === `${body.index}:${part}`);
      const use = usesAfter.find((row) => key(row) === one); return use === undefined || capped(use.part === "review" ? reviewCapOf(reviewOfEntry(raw.triggers[use.index]), raw.triggers[use.index].run) : raw.triggers[use.index].run.maxCostUsd); });
    if (extra.length > 0) return refuse("A limit was sent for an automation that has one, or that draws from no shared pool. Change it on its own page.", 409);

    // The pools and what moved, and nothing else of the file: an automation's secrets and instructions are no part of this change.
    const textOf = (document, indexes) => `${JSON.stringify({ modelPools: document.modelPools ?? {}, ...(indexes.length > 0 ? { automations: Object.fromEntries(indexes.map((index) => [indexes.some((other) => other !== index && rowName(other) === rowName(index)) ? `${rowName(index)} (row ${index + 1})` : rowName(index), said(document.triggers[index])])) } : {}) }, null, 2)}\n`;
    const facts = await agentFactsOf({ readHosts, packagesStaged, cap: overlayCap ?? settingUnder("maxCostUsd"), ms: jobsReadMs });
    const queued = jobs ? await line({ beforeText, afterText: nextText, before: loaded, after: nextLoaded, projects, envList, plans, facts }) : { uses: 0, rows: [], incomplete: false };
    const running = moved.filter((use) => !use.off);
    const own = rows.filter((index) => namedPoolOf(raw.triggers[index].run.modelSelection) !== null && modelSelectionProblem(next.triggers[index].run.modelSelection) === null);
    // An Undo can take an automation back to the one model it had, which is no draw.
    const single = rows.filter((index) => raw.triggers[index].run.modelSelection !== undefined && next.triggers[index].run.modelSelection === undefined);
    const modelOf = (run) => (run.model === undefined ? "the deployment's model" : run.provider === undefined ? run.model : `${run.provider}/${run.model}`);
    // A review that leaves its pool runs on what the work runs on.
    const follows = rows.filter((index) => reviewOf(raw.triggers[index])?.pool !== undefined && plain(reviewOf(next.triggers[index])) && reviewOf(next.triggers[index]).pool === undefined);
    const workOf = (run) => (namedPoolOf(run.modelSelection) !== null ? `a model from ${namedPoolOf(run.modelSelection)}` : run.modelSelection !== undefined ? "a model from the pool of its work" : modelOf(run));
    // Issue #1778: what an agent has of the pools this change writes that can't take their jobs, and who has nothing left by it.
    const asJob = (use) => (use.index === undefined ? {} : next.triggers[use.index].run), choice = nextLoaded.modelAgents, given = nextLoaded.modelPools?.[body.scope]?.[body.name];
    const pools = [...moved, ...(given === undefined || moved.some((use) => use.versions.some((version) => version.scope === body.scope)) ? [] : [{ versions: [{ scope: body.scope, pool: given }] }])];
    const asksOf = (use) => (use.index === undefined ? {} : use.part === "review" ? reviewAsks(asJob(use), use.cap ?? undefined) : asJob(use)), allowedOf = (use) => (use.index === undefined ? facts.places.allowed : allowedFor(facts.places, asksOf(use), facts));
    const shutLines = pools.flatMap((use) => use.versions.flatMap(({ pool }) => pool.candidates.flatMap((ref) => linesOf(pool, ref, { job: asJob(use), choice }).filter((line) => agentShut(line.agent, allowedOf(use))).map((line) => ({ ref, said: facts.places.allowed(line.agent) ? `${agentLabel(line.agent)} can't ${lackedWords(lacksOf(line.agent, asksOf(use), facts))}, which ${use.said} needs` : shutText(facts.places, line.agent).slice(0, -1) })))));
    const shutSaid = [...new Set(shutLines.map((one) => one.said))].map((said) => `${said}. Its part of ${list([...new Set(shutLines.filter((one) => one.said === said).map((one) => one.ref))])} is not drawn${said.startsWith("No ") ? "" : " there"}.`);
    const idle = running.filter((use) => use.versions.some(({ pool }) => openPool(pool, { job: asJob(use), choice, allowed: allowedOf(use) }).open.size === 0));
    const before = raw.modelPools?.[body.scope]?.[body.name]?.agents ?? (body.op === "own" ? usesBefore.find((use) => use.index === body.index && use.part === "work")?.versions[0]?.pool.agents ?? raw.triggers[body.index]?.run?.modelSelection?.agents : undefined) ?? {};
    const joined = ["change", "own"].includes(body.op) ? Object.keys(before).filter((ref) => (body.candidates ?? []).includes(ref) && body.agents?.[ref] === undefined) : [];
    const summary = [
      headline(body),
      ...(joined.length > 0 ? [agentsJoinedText(joined)] : []),
      ...shutSaid,
      ...(idle.length > 0 ? [`${list(idle.map((use) => use.said))} ${idle.length === 1 ? "starts" : "start"} nothing: no model of the pool is left to draw.`] : []),
      ...single.map((index) => `${rowName(index)} runs on ${modelOf(next.triggers[index].run)} from its next run, and draws from no pool.`),
      ...follows.map((index) => `The review of ${rowName(index)} runs on ${workOf(next.triggers[index].run)} from its next run.`),
      running.length === 0 && single.length + follows.length > 0 ? null : running.length === 0 ? (body.op === "new" ? "Nothing uses it until an automation picks it." : "No automation draws from other models than before.") : `${running.length === 1 ? "1 automation or review draws" : `${running.length} automations and reviews draw`} by it from ${running.length === 1 ? "its" : "their"} next run: ${list(running.map((use) => use.said))}.`,
      ...(own.length > 0 ? [`${few(own.map(rowName))} ${own.length === 1 ? "has a pool of its own" : "have pools of their own"} from now on, and later changes of the shared one do not reach ${own.length === 1 ? "it" : "them"}.`] : []),
      ...Object.entries(body.limits ?? {}).map(([one, value]) => {
        const [index, part] = one.split(":"), plan = part === "plan" ? " on a plan" : "";
        return `${part === "review" ? "The review of " : ""}${rowName(Number(index))}: ${value === null ? `no limit of its own${plan} any more` : isNoLimit(value) ? `no limit on what a run may cost${plan}` : `at most $${value.trim()} a run${plan === "" ? "" : `${plan}, at list price`}`}.`;
      }),
      // An Undo puts the limits back too, and says so where that leaves none.
      ...(need.length > 0 ? [`${list(need.map((use) => use.said))} ${need.length === 1 ? "has" : "have"} no limit again, and ${need.length === 1 ? "its pool mixes" : "their pools mix"} plans and API keys: ${need.length === 1 ? "its" : "their"} jobs are refused until ${need.length === 1 ? "it has" : "each has"} a number, or No limit.`] : []),
      ...(queued.uses > 0 ? [`${plural(queued.uses, "job")} in line ${queued.uses === 1 ? "uses" : "use"} the new pool.`] : []),
      ...(queued.rows.length > 0 ? [`${plural(queued.rows.length, "job")} in line ${queued.rows.length === 1 ? "stops" : "stop"}, and nothing is spent on ${queued.rows.length === 1 ? "it" : "them"}: ${few(queued.rows.map((row) => `${row.jobId} as ${row.reason}${modelRefusalWhy(row.reason, row.why) ? ` (${modelRefusalWhy(row.reason, row.why)})` : ""}`))}.`] : []),
      ...(queued.incomplete ? ["Not every job in line could be read, so more of them may use the new pool or stop."] : []),
      "What runs now keeps its model.",
      "A machine with its own copy of this file keeps what it has until that copy changes.",
      ...((next.version ?? 1) < 27 && JSON.parse(nextText).version >= 27 && JSON.parse(nextText).version < 29 ? ["The file gets version 27: a worker or receiver from before 5.9.1 starts none of its jobs until it is upgraded."] : []),
      ...((next.version ?? 1) < 29 && JSON.parse(nextText).version >= 29 ? ["The file gets version 29: a worker or receiver of an older release starts none of its jobs until it is upgraded."] : []),
    ].filter((words) => words !== null);
    const effect = sha({ uses: usesAfter.map((use) => [key(use), use.name, use.cap, drawn(use)]), before: usesBefore.map((use) => [key(use), use.name, use.cap, drawn(use)]) });
    const inverseBody = { op: "restore", before: sliceOf(raw, rows), after: sliceOf(next, rows) };
    return {
      target: paths.triggersPath, expect: captured.expect, beforeText: textOf(raw, rows), afterText: textOf(next, rows), beforeDigest: sha(beforeText), afterDigest: sha(nextText), summary, inverseBody,
      plan: { op: body.op, scope: body.scope ?? null, name: body.name ?? null, title: titleOf(body), affected: [...new Set([...rows, ...moved.map((use) => use.index)])].sort((a, b) => a - b), inverseBody },
      payload: { body: structuredClone(body), envDigest: envDigest(env), effectDigest: effect }, next,
    };
  }
  const titleOf = (body) => (body.op === "restore" ? "the pools" : body.op === "own" ? `the pool of row ${body.index + 1}` : body.name === null ? "the pool of its work" : poolTitle(body.scope ?? "default", body.name));
  const headline = (body) => ({
    new: `Makes the pool ${titleOf(body)}.`, change: `Changes the pool ${titleOf(body)}.`, delete: `Deletes the pool ${titleOf(body)}${body.to === undefined ? "" : `, and moves what draws from it to ${body.to}`}.`,
    share: `Shares its pool as ${titleOf(body)}. It draws from it by that name from now on, and others can pick it.`, use: body.name === null ? "Its review runs on what the work runs on again." : `Has it draw from ${body.name}.`, own: "Gives it a pool of its own.", restore: "Puts the pools and what draws from them back as they were.",
  })[body.op];

  async function apply(entry, ctx) {
    if (!authority(ctx)) return { invalid: DENIED.refusal };
    if (!entry?.payload?.body || envDigest(env) !== entry.payload.envDigest) return { invalid: "What this console may run on changed. Preview the change again." };
    const current = await plan(entry.payload.body, ctx, { jobs: false });
    if (current.refusal || current.unchanged) return { invalid: current.refusal ?? "The pool changed. Preview the change again." };
    const expected = Array.isArray(entry.expect) ? entry.expect : [];
    if (expected.length !== current.expect.length || expected.some((input, index) => input.path !== current.expect[index].path || input.text !== current.expect[index].text)) return { invalid: "One of the files changed after the preview. Reload the page and preview the change again." };
    if (entry.payload.effectDigest !== current.payload.effectDigest) return { invalid: "Which automations draw from the pool changed after the preview. Reload the page and preview the change again." };
    const { next } = current;
    return writeTriggers({
      triggersPath: paths.triggersPath, mutate: () => structuredClone(next.triggers),
      mutateDocument: (doc) => { const { modelPools: _was, ...rest } = doc; return next.modelPools === undefined ? rest : { ...rest, modelPools: structuredClone(next.modelPools) }; },
      expect: expected, fs, now, ...versions,
    });
  }
  return { preview: async (body, ctx) => { const out = await plan(body, ctx); if (out.next === undefined) return out; const { next: _next, ...rest } = out; return rest; }, apply };
}
