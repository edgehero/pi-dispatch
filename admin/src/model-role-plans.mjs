/** A person's role-map edit, using pickup's policy and the triggers file's locked writer (#773). */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import * as nodeFs from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { DEFAULT_MODEL, DEFAULT_PROVIDER, allowedModelsFrom } from "@edgehero/pi-dispatch/config";
import { checkModelsKnown as catalogCheck, pickupModelGates } from "@edgehero/pi-dispatch/model-catalog";
import { SUBSCRIPTION_PROVIDERS } from "@edgehero/pi-dispatch/auth-policy";
import { parseHostBackends } from "@edgehero/pi-dispatch/backends";
import { SKILL_NAME_RE } from "@edgehero/pi-dispatch/flow-gate";
import { imageCapabilityNeeds, lackingCapability } from "@edgehero/pi-dispatch/image-preflight";
import { readOverlayModels } from "@edgehero/pi-dispatch/model-endpoints";
import { modelIdProblem, modelListProblem, providerIdProblem, splitModelEntry, subscriptionRoutes } from "@edgehero/pi-dispatch/model-ref";
import { hostCredentialProviders } from "@edgehero/pi-dispatch/provider-key";
import { MODEL_ROLE_RE, modelPickedLater, pickupModelPrecheck, pickupModelRoles, resolveModelRoles } from "@edgehero/pi-dispatch/model-roles";
import { isProjectId, parseProjects, projectOf } from "@edgehero/pi-dispatch/projects";
import { readOverlay } from "@edgehero/pi-dispatch/runtime-settings";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { triggersFileText, writeTriggers } from "@edgehero/pi-dispatch/triggers-file";
import { canaryComparisonLines, collectModelPolicies } from "./models-view.mjs";
import { COMPARISON_DAYS, comparisonLines } from "./model-comparison.mjs";
import { providerKeyNames } from "./provider-key-names.mjs";
import { modelRefusalWhy } from "./words.mjs";

export const MODEL_ROLE_EDIT_FIELDS = Object.freeze(["scope", "role", "model", "fallbackModels", "candidates", "remove", "canary", "comparison", "entry", "pruneScope", "pruneMap", "expectedEntry"]);
const POLICY_BYTES_MAX = 8 * 1024 * 1024;
/** The trigger edit preview's bounds for the jobs in line: how long their read may take, and how many one sentence names. */
const JOBS_READ_MS = 10_000;
const JOBS_NAMED_MAX = 5;
/** How many hosts one named job's words name (issue #1155); the rest are counted. */
const HOSTS_NAMED_MAX = 3;
const ENV_KEYS = Object.freeze(["PI_PROVIDER", "PI_MODEL", "PI_ALLOWED_MODELS", "PI_MAX_COST_USD", "PI_GLOBAL_PI_DIR", "PI_PROJECTS_FILE", "PI_TRIGGERS_FILE"]);
/** What the step after the role step reads off the role step's job to pick a model, and the gates then read off the pick. */
const PICK_FIELDS = Object.freeze(["provider", "model", "fallbackModels", "models"]);
const sha = text => createHash("sha256").update(text).digest("hex");
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const denied = { refusal: "Only a person in the operator console can edit model roles.", status: 403 };
const authority = ctx => ctx?.surface === "console" && ctx?.role === "operator";
const refuse = (refusal, status = 400) => ({ refusal, status });
export const envDigest = env => sha(JSON.stringify(ENV_KEYS.map(key => [key, env[key] ?? null])));
const roleText = raw => `${JSON.stringify(Object.hasOwn(raw, "modelRoles") ? { modelRoles: raw.modelRoles } : {}, null, 2)}\n`;

function inputProblem(body) {
  if (!plain(body) || Object.keys(body).some(key => !MODEL_ROLE_EDIT_FIELDS.includes(key))) return "The model role form contains an unknown field.";
  if (!isProjectId(body.scope)) return "Choose default or a project scope identifier.";
  if (typeof body.role !== "string" || !MODEL_ROLE_RE.test(body.role) || ["inherit", "constructor", "prototype"].includes(body.role)) return "A role must be a lowercase identifier of at most 32 characters; inherit is reserved.";
  for (const key of ["remove", "pruneScope", "pruneMap"]) if (body[key] !== undefined && typeof body[key] !== "boolean") return `${key} must be true or false.`;
  if (body.remove === true) {
    if (["model", "fallbackModels", "candidates", "entry", "canary", "comparison"].some(key => body[key] !== undefined)) return "A removal cannot also choose a model, fallbacks, candidates, a canary or a comparison.";
  } else {
    if (body.pruneScope !== undefined || body.pruneMap !== undefined) return "Empty policy containers can be removed only while removing a role.";
    if (body.entry !== undefined && (body.model !== undefined || body.fallbackModels !== undefined || body.canary !== undefined || body.comparison !== undefined)) return "An Undo entry cannot also choose another model, fallbacks or a canary.";
    const model = body.entry === undefined ? body.model : typeof body.entry === "string" ? body.entry : body.entry?.model ?? (Array.isArray(body.entry?.candidates) ? body.entry.candidates[0] : undefined);
    if (!splitModelEntry(model)) return "Choose a model written as provider/model.";
    if (body.entry === undefined && body.fallbackModels !== undefined && (!Array.isArray(body.fallbackModels) || body.fallbackModels.length && modelListProblem(body.fallbackModels) !== null)) return "Fallbacks must be an ordered list of at most 16 unique provider/model references.";
    // Issue #1193: other candidates after the model, which is the first; together at most 8, none twice, never with fallbacks.
    if (body.candidates !== undefined) {
      if (body.entry !== undefined || body.canary !== undefined) return "Candidates are chosen on the role's own form.";
      if (!Array.isArray(body.candidates) || body.candidates.some(ref => typeof ref !== "string" || !splitModelEntry(ref) || splitModelEntry(ref).model.startsWith("role:"))) return "Candidates must be provider/model references.";
      const all = [body.model, ...body.candidates];
      if (all.length > 8 || new Set(all.map(ref => String(ref).toLowerCase())).size !== all.length) return "A role lists at most 8 candidates, the model first, none twice.";
      if (body.candidates.length > 0 && Array.isArray(body.fallbackModels) && body.fallbackModels.length > 0) return "Choose fallbacks or candidates, not both.";
    }
  }
  if (body.canary !== undefined) {
    const c = body.canary;
    if (!plain(c) || Object.keys(c).some(key => !["role", "candidate", "flow", "digest"].includes(key)) || c.role !== body.role || c.candidate !== body.model || typeof c.flow !== "string" || !SKILL_NAME_RE.test(c.flow) || typeof c.digest !== "string" || !/^[a-f0-9]{64}$/.test(c.digest)) return "The canary comparison does not match this role and candidate; reload Models and adopt again.";
  }
  // Issue #1313: the advice this edit was opened from. The scope is a person's own choice, so it need not be the advice's.
  if (body.comparison !== undefined) {
    const c = body.comparison;
    if (body.canary !== undefined) return "An edit is opened from a canary or from pi's advice, not from both.";
    if (!plain(c) || Object.keys(c).some(key => !["days", "digest"].includes(key)) || !COMPARISON_DAYS.includes(c.days) || typeof c.digest !== "string" || !/^[a-f0-9]{64}$/.test(c.digest)) return "The comparison this edit was opened from does not read; open Models and take the advice again.";
  }
  return null;
}

function proposedDocument(raw, body) {
  const next = structuredClone(raw);
  const map = { ...(next.modelRoles ?? {}) };
  const scope = { ...(map[body.scope] ?? {}) };
  if (body.remove === true) {
    delete scope[body.role];
    if (body.pruneScope !== false && Object.keys(scope).length === 0) delete map[body.scope];
    else map[body.scope] = scope;
    if (body.pruneMap === true && Object.keys(map).length === 0) delete next.modelRoles;
    else next.modelRoles = map;
  } else {
    scope[body.role] = body.entry !== undefined ? structuredClone(body.entry) : body.candidates?.length ? { candidates: [body.model, ...body.candidates] } : body.fallbackModels?.length ? { model: body.model, fallbackModels: [...body.fallbackModels] } : body.model;
    next.modelRoles = { ...map, [body.scope]: scope };
  }
  return next;
}

/** Never repair a malformed policy file while the operator is reviewing one small role change. */
export function capturePolicy(paths, fs) {
  const inputs = [...new Set([paths.triggersPath, paths.projectsFile, paths.settingsFile, paths.globalPiDir ? join(paths.globalPiDir, "models.json") : null].filter(path => typeof path === "string" && path !== ""))];
  const expect = [];
  for (const path of inputs) {
    let text;
    try {
      const stat = fs.lstatSync(path);
      if (!stat.isFile() || stat.size > POLICY_BYTES_MAX) return refuse("A model policy input is not a bounded regular file; correct it before editing roles.", 409);
      text = fs.readFileSync(path, "utf8");
      if (Buffer.byteLength(text) > POLICY_BYTES_MAX) return refuse("A model policy input is too large to review safely.", 409);
    } catch (error) {
      if (error?.code !== "ENOENT") return refuse("A model policy input could not be read; check the triggers, projects, settings and model overlay files.", 503);
      text = null;
    }
    expect.push({ path, text });
  }
  const captured = new Map(expect.map(input => [input.path, input.text]));
  const snapshotFs = { ...fs, readFileSync(path, encoding) {
    if (!captured.has(path)) return fs.readFileSync(path, encoding);
    const text = captured.get(path);
    if (text === null) throw Object.assign(new Error("missing policy input"), { code: "ENOENT" });
    return encoding ? text : Buffer.from(text);
  } };
  return { expect, fs: snapshotFs };
}

function knownProblem(refs, checkKnown, models) {
  const checked = checkKnown(refs, { readOverlay: () => models });
  if (checked?.unavailable) return "The model catalog or overlay is unavailable; check it before editing the role.";
  if (checked?.unknown) return "A role or effective trigger model is unknown to the pinned catalog and operator overlay; correct its provider/model reference.";
  if (checked?.fallbackUnlisted) return "An effective allowed-model list omits a model's declared server-side fallback; correct the reviewed list.";
  return checked?.ok === true ? null : "The model catalog did not validate this role policy.";
}

/**
 * `before` (issue #1683) is the file as it stands, for a change that leaves the roles alone: an automation that is as broken there holds it
 * back no more. Which pools are not there is the caller's own question, by the part and the pool's name. `candidates` are models no automation names yet, which are asked all the same.
 */
export function checkModelPolicy({ loaded, raw, projects, deployment, envList, models, fs, checkKnown, before = null, candidates = [] }) {
  const roles = loaded.modelRoles;
  const collect = (document, facts) => collectModelPolicies({ entries: document.triggers, modelRoles: roles, modelPools: facts.modelPools, projects, deployment, envList, resolveFolder: path => fs.realpathSync(path) });
  const checkKey = check => JSON.stringify([check.sourceIndex, check.reason, check.project ?? null]);
  const runKey = run => JSON.stringify([run.sourceIndex, run.part ?? null, run.provider, run.model, run.models ?? null, run.modelSelection ?? null]);
  const old = before === null ? { checks: [], runs: [] } : collect(before.raw, before.loaded), [oldChecks, oldRuns] = [new Set(old.checks.map(checkKey)), new Set(old.runs.map(runKey))];
  if (candidates.length > 0) {
    const problem = knownProblem(candidates.map((ref) => { const split = splitModelEntry(ref); return { provider: split.provider, id: split.model, main: true }; }), checkKnown, models);
    if (problem) return problem;
  }
  // A scope with no current trigger consumers is still policy: the next trigger must not discover an overflow.
  if (before === null) for (const scope of ["default", ...Object.keys(roles).filter(scope => scope !== "default")]) {
    const merged = { ...(roles.default ?? {}), ...(scope === "default" ? {} : roles[scope] ?? {}) };
    const first = Object.keys(merged)[0];
    if (first) try {
      resolveModelRoles({ provider: deployment.provider, model: `role:${first}` }, roles, scope === "default" ? null : scope);
    } catch { return "The merged role policy exceeds 16 distinct models or cannot resolve; reduce the role models or fallbacks."; }
    for (const entry of Object.values(merged)) {
      const main = typeof entry === "string" ? entry : entry.model;
      for (const ref of [...(main ? [main] : []), ...(typeof entry === "string" ? [] : [...(entry.candidates ?? []), ...(entry.fallbackModels ?? [])])]) {
        const split = splitModelEntry(ref);
        const problem = knownProblem([{ provider: split.provider, id: split.model, main: true }], checkKnown, models);
        if (problem) return problem;
      }
    }
  }
  const collected = collect(raw, loaded), check = collected.checks.find(one => !(before !== null && one.reason === "model-pool-unknown") && !oldChecks.has(checkKey(one)));
  if (check !== undefined) {
    const row = Number.isSafeInteger(check.sourceIndex) ? automationName(raw.triggers[check.sourceIndex], check.sourceIndex, (_t, i) => `Trigger row ${i + 1}`) : "A configured trigger";
    const descriptions = { "model-role-unknown": "names a role that would no longer be declared", "model-role-provider-conflict": "has a provider that clashes with its role", "model-roles-invalid": "has conflicting role and trigger fallbacks or an expanded list above 16 models", "model-pool-unknown": "asks for a shared pool that is not there" };
    return `${row} ${descriptions[check.reason] ?? "cannot resolve under the proposed role policy"}; correct it before confirming.`;
  }
  for (const run of collected.runs) {
    if (oldRuns.has(runKey(run))) continue;
    // A pool's jobs have no one model: each draws its own. So none is asked as the main one, and every model it may draw is.
    const pool = run.modelSelection;
    if (!pool && !splitModelEntry(`${run.provider}/${run.model}`)) return "An effective trigger model cannot be resolved; correct the deployment's provider and model.";
    const listed = (items, more = {}) => (items ?? []).map(ref => { const split = splitModelEntry(ref); return { provider: split.provider, id: split.model, ...more }; });
    const refs = [...(pool ? listed(pool.candidates, { main: true }) : [{ provider: run.provider, id: run.model, main: true }]), ...listed(run.models)];
    const problem = knownProblem(refs, checkKnown, models);
    if (problem) return problem;
  }
  return { collected };
}

/**
 * The jobs in line a role edit refuses (issues #1145 and #1150), in one sentence as the trigger edit preview says its own:
 * each by the worker's reason and why (`modelRefusalWhy`). A line not read whole says so, with the reasons this edit can
 * cause. A removal can leave a role undeclared, or move a project's jobs to the default's entry, whose provider or
 * fallbacks differ, and it can take a model off a job's role-expanded list (its main model, a listed model's fallback,
 * every model a fallback job would walk) or leave no role, so that a job's own list is read as it is, a malformed one
 * included. A set declares the role, so it can only move its provider, its fallbacks, the expanded list's size, or a
 * model off the list; the model it names is one the catalog knows, or the preview refuses it.
 */
function jobLines({ rows = [], incomplete = false }, remove) {
  const lines = [];
  if (rows.length > 0) {
    const said = rows.slice(0, JOBS_NAMED_MAX).map(row => {
      // The why and the hosts (issue #1155) both stay inside the job's own parentheses, so the jobs stay apart.
      const words = [modelRefusalWhy(row.reason, row.why), row.hosts?.length ? `on ${hostList(row.hosts)}` : null].filter(Boolean);
      return `${row.jobId} as ${row.reason}${words.length ? ` (${words.join(", ")})` : ""}`;
    });
    const more = rows.length - said.length;
    lines.push(`With this change, a host reading this file refuses ${rows.length} ${rows.length === 1 ? "job" : "jobs"} in line, before ${rows.length === 1 ? "it spends" : "they spend"}: ${said.join(", ")}${more > 0 ? ` and ${more} more` : ""}.`);
  }
  if (incomplete) {
    const reasons = [...(remove ? REMOVE_REASONS : SET_REASONS), ...HOST_REASONS(remove)];
    lines.push(`The jobs in line could not all be read, so any of them may also be refused as ${reasons.slice(0, -1).join(", ")} or ${reasons.at(-1)}.`);
  }
  return lines;
}

/**
 * What the incomplete sentence names (issue #1155 adds the host checks'): the role step's and the model gates' reasons
 * this edit can cause (`jobLines`' comment says which), then the image gates' and the credential gate's. A set can give a
 * job its scope's first role, so `modelRoles` and `models` (the role-expanded list), and with `run.excludeTools` the load
 * exclusions; a role's fallbacks; and providers, a subscription one included. A removal can take those away, never add
 * them, but it can move a job to the default scope's entry, whose fallbacks and provider differ.
 */
const REMOVE_REASONS = Object.freeze(["model-role-unknown", "model-role-provider-conflict", "model-roles-invalid", "model-not-allowed", "model-unknown", "model-failover-no-candidate"]);
const SET_REASONS = Object.freeze(["model-role-provider-conflict", "model-roles-invalid", "model-not-allowed", "model-failover-no-candidate"]);
const HOST_REASONS = remove => [...(remove ? [] : ["job-image-model-policy-unsupported"]), "job-image-model-failover-unsupported", ...(remove ? [] : ["job-image-model-roles-unsupported", "job-image-load-exclusions-unsupported"]), "job-image-subscription-auth-unsupported", "job-image-subscription-roles-unsupported", "provider-unconfigured"];

/** At most `HOSTS_NAMED_MAX` host names, the rest counted: "h1", "h1 and h2", "h1, h2, h3 and 2 more hosts". */
function hostList(hosts) {
  const more = hosts.length - HOSTS_NAMED_MAX;
  const items = [...hosts.slice(0, HOSTS_NAMED_MAX), ...(more > 0 ? [`${more} more ${more === 1 ? "host" : "hosts"}`] : [])];
  return items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0];
}

/** Every subset of `values`, the empty one first. */
const subsets = values => values.reduce((all, value) => [...all, ...all.map(set => [...set, value])], [[]]);
/** The credential rule's inputs here: the generated key table (no provider SDK in the console), and no PI_FORWARD_ENV, which no row says. */
const CREDENTIAL_OPTIONS = Object.freeze({ forwardEnv: [], candidatesOf: providerKeyNames });

/**
 * Issue #1155: what the checks that read a host's own facts make of a job a role edit moves, after the role step and before
 * the job spends, in the worker's order: the job image's capability gates (`lackingCapability`, the preflight's own rule),
 * the free model gates (`gate`, the after side's refusal, which every host answers alike), then the credential gate
 * (`hostCredentialProviders`). `before` and `after` are the role step's job under the two maps; a refusal the job had
 * already is not this edit's, so only what the edit adds is asked of a host.
 *
 * The image gates read three facts beside the job. A venue's two (`copies`, `brokered`) read no job field, so they answer
 * both sides alike, and a host they refuse refused the job before: false here. `subscriptionAuthRequired` is whether one of
 * the job's routes is on a provider this host binds to a subscription (and `subscriptionProviders` which ones, issue
 * #1397), which no row says, so it is asked under every set of the bindable providers (`SUBSCRIPTION_PROVIDERS`), the
 * two sides under the same set: the answer is the one every set
 * gives where the job passed before, and not known where they differ. A host whose row says nothing of a fact (a worker
 * from before the fields), a job on another venue than the host's default or on an image of its own, is not known where
 * the edit adds a token or a provider, as is a line whose hosts were not all read.
 *
 * Answers `{ refused, why?, hosts?, unknown? }`, `{ unknown: true }` or `{}`: the earliest refusal in the worker's order,
 * with the hosts that make it where it is a host's (the gates' is every host's, so it names none).
 */
function hostChecks({ data, before, after, gate, eligible }) {
  const routed = job => SUBSCRIPTION_PROVIDERS.filter(provider => subscriptionRoutes(job).some(ref => ref.provider === provider));
  const [beforeRouted, afterRouted] = [routed(before), routed(after)];
  // Issue #1397: with the providers each side has bound under the set, which a route's token mode reads (a Google AI Ultra
  // plan's needs `googleAiUltraAuth`, image-preflight.mjs `subscriptionHeaderTokens`).
  const factsOf = (routed, bound) => ({ subscriptionAuthRequired: routed.some(p => bound.includes(p)), subscriptionProviders: routed.filter(p => bound.includes(p)) });
  const sets = subsets([...SUBSCRIPTION_PROVIDERS]).map(bound => [factsOf(beforeRouted, bound), factsOf(afterRouted, bound)]);
  const tokens = (job, facts) => imageCapabilityNeeds(job, facts).flatMap(need => need.tokens);
  const imageMoved = sets.some(([b, a]) => { const had = tokens(before, b); return tokens(after, a).some(token => !had.includes(token)); });
  const [hadProviders, needProviders] = [hostCredentialProviders(before, CREDENTIAL_OPTIONS), hostCredentialProviders(after, CREDENTIAL_OPTIONS)];
  const added = needProviders.filter(provider => !hadProviders.includes(provider));
  if (!imageMoved && added.length === 0) return gate ? { refused: gate.refused, ...(gate.why ? { why: gate.why } : {}) } : {};
  const onHost = host => {
    if (imageMoved) {
      const own = (data.image !== undefined && data.image !== host.image) || (data.backend !== undefined && data.backend !== parseHostBackends(host.backends)?.default);
      if (own || !Array.isArray(host.imageCaps)) return { unknown: true };
      const answers = new Set();
      for (const [b, a] of sets) {
        if (lackingCapability(before, host.imageCaps, b) !== null) continue;
        answers.add(lackingCapability(after, host.imageCaps, a)?.reason ?? null);
      }
      // Every set says the host refused the job before the edit too: nothing of this edit's is asked of it.
      if (answers.size === 0) return null;
      if (answers.size > 1) return { unknown: true };
      const [reason] = answers;
      if (reason !== null) return { reason, rank: 0 };
    }
    if (gate) return { reason: gate.refused, rank: 1 };
    if (added.length === 0) return null;
    if (!Array.isArray(host.credProviders)) return { unknown: true };
    if (hadProviders.some(provider => !host.credProviders.includes(provider))) return null;
    return added.some(provider => !host.credProviders.includes(provider)) ? { reason: "provider-unconfigured", rank: 2 } : null;
  };
  const said = eligible.hosts.map(host => ({ name: host.name, ...onHost(host) }));
  const unknown = !eligible.whole || eligible.hosts.length === 0 || said.some(row => row.unknown);
  const refusing = said.filter(row => typeof row.reason === "string").sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  if (refusing.length === 0) return gate ? { refused: gate.refused, ...(gate.why ? { why: gate.why } : {}), ...(unknown ? { unknown } : {}) } : unknown ? { unknown } : {};
  const first = refusing[0];
  if (first.rank === 1) return { refused: gate.refused, ...(gate.why ? { why: gate.why } : {}), ...(unknown ? { unknown } : {}) };
  return { refused: first.reason, hosts: refusing.filter(row => row.reason === first.reason).map(row => row.name), ...(unknown ? { unknown } : {}) };
}

function policyImpact(before, after) {
  const beforeRows = new Map(before.runs.map(run => [`${run.sourceIndex}:${run.project ?? ""}`, run]));
  const selected = new Set(), permissions = new Set();
  for (const run of after.runs) {
    const prior = beforeRows.get(`${run.sourceIndex}:${run.project ?? ""}`);
    if (!prior || !same([prior.provider, prior.model, prior.fallbackModels], [run.provider, run.model, run.fallbackModels])) selected.add(run.sourceIndex);
    // All effective aliases join every job's policy, including literal and other-role jobs. A primary-only
    // comparison hides a changed executable ceiling or child role mapping from the person confirming it.
    if (!prior || !same([prior.models, prior.modelRoles], [run.models, run.modelRoles])) permissions.add(run.sourceIndex);
  }
  const indices = values => [...values].filter(Number.isSafeInteger).sort((a, b) => a - b);
  return { affected: indices(new Set([...selected, ...permissions])), selected: indices(selected), permissions: indices(new Set([...permissions].filter(index => !selected.has(index)))) };
}

function policyEffectDigest(before, after) {
  // File bytes do not bind filesystem-derived project attribution. In particular a trigger folder may be
  // a symlink whose target moves between preview and confirm without changing any reviewed policy file.
  const evidence = policy => ({
    runs: policy.runs.map(run => ({ sourceIndex: run.sourceIndex, project: run.project ?? null, projectUnknown: run.projectUnknown === true,
      folder: run.folder ?? null, provider: run.provider, model: run.model, modelRole: run.modelRole ?? null,
      models: run.models ?? null, modelRoles: run.modelRoles ?? null, fallbackModels: run.fallbackModels ?? null })),
    checks: policy.checks.map(check => ({ sourceIndex: check.sourceIndex, project: check.project ?? null, projectUnknown: check.projectUnknown === true, reason: check.reason })),
  });
  return sha(JSON.stringify({ before: evidence(before), after: evidence(after) }));
}

/** `versions` are the triggers file's version rules (`supported` and the five tables), injectable for tests: the current
 * file, the proposed one and the write are judged by the same ones. `readRoleSkew(judge)` reads the jobs in line and
 * answers those `judge` refuses (the reader's `modelRoleSkew` over its `waiting()`, issue #1145); without one no line is
 * read, and the preview says so. */
export function createModelRoleActions({ paths, env = {}, fs = nodeFs, now = Date.now, checkModelsKnown = catalogCheck, canarySample = null, comparisonAdvice = null, versions = {}, readRoleSkew = async () => ({ rows: [], incomplete: true }), jobsReadMs = JOBS_READ_MS } = {}) {
  /**
   * Each job in line asked of the worker's model role step (`pickupModelRoles`) under the role map as it stands and as
   * proposed, with the same deployment default, allowed-model list and projects (the job's project as the pickup finds
   * it, `projectOf`), and named only where the first passes it and the second refuses it: a job the map refuses already
   * is not this edit's. A question grouping job is not judged, so the line is not whole: its runtime writes its data anew
   * before the step (index.mjs), with the deployment default and its source's project, which only that runtime knows. A
   * watch job and an answer draft are written anew too, but keep what makes the step read no map for them. A slow line
   * costs the sentence, never the preview.
   *
   * Issue #1150: where the step passes, the job it resolved is asked of the worker's free model gates too
   * (`pickupModelGates`, the processor's own), with the catalog and the overlay this preview read, since a role edit moves
   * the role-expanded allowed-model list they read; a job either refuses is named by the gate's reason and why. A job whose
   * model a later step picks (`modelPickedLater`: a random pool, a fallback list, a recovery) is not asked of the gates,
   * which then read the picked model: the pick reads cooldowns, windows, endpoint slots, subscriptions, a previous attempt
   * and the checkpoint, none of which this preview reads. Under the proposed map such a job is no refusal where the step
   * answers both maps the same for what the pick reads (`PICK_FIELDS`), since the pick and the gates then read the same
   * job, and is not judged where the edit moves any of it, so the line is not whole. One the proposed map hands to the
   * gates directly is judged by them, whatever the current map left to a pick: the worker runs or refuses it by them. So
   * is a job the catalog cannot answer for not judged (`unavailable`, which the worker retries).
   */
  async function jobsRefused({ current, proposed, deployment, envList, projects, models }) {
    const known = refs => checkModelsKnown(refs, { readOverlay: () => models });
    const under = async (data, roles) => {
      const step = await pickupModelRoles(data, { settings: deployment, allowedModels: envList, readRoles: () => roles, project: projectOf(data, projects) });
      if (step.refused) return { refused: step.refused };
      if (modelPickedLater(step.job)) return { job: step.job, later: true };
      const gates = await pickupModelGates(step.job, { checkModelsKnown: known });
      if (gates.unavailable) return { unknown: true };
      return { job: step.job, ...(gates.refused ? { gate: { refused: gates.refused, ...(gates.why ? { why: gates.why } : {}) } } : {}) };
    };
    const picked = job => PICK_FIELDS.map(key => job[key] ?? null);
    const judge = async (data, eligible = { hosts: [], whole: false }) => {
      if (data?.kind === "zero-touch-grouping" || data?.questionGrouping || data?.fixDraft) return { unknown: true };
      // Refused on its own model fields before the role step (`pickupModelPrecheck`, the worker's first check), whatever
      // the map says: not this edit's.
      if (pickupModelPrecheck(data).refused) return {};
      const before = await under(data, current);
      if (before.unknown) return { unknown: true };
      if (before.refused || before.gate) return {};
      const after = await under(data, proposed);
      if (after.unknown) return { unknown: true };
      if (after.refused) return { refused: after.refused };
      if (after.later && !same(picked(before.job), picked(after.job))) return { unknown: true };
      // Issue #1155: the checks after the step that read a host's own facts, the model gates between them.
      return hostChecks({ data, before: before.job, after: after.job, gate: after.gate ?? null, eligible });
    };
    let timer;
    try {
      const late = new Promise(resolve => { timer = setTimeout(resolve, jobsReadMs, { rows: [], incomplete: true }); });
      return (await Promise.race([Promise.resolve().then(() => readRoleSkew(judge)), late])) ?? { rows: [], incomplete: true };
    } catch {
      return { rows: [], incomplete: true };
    } finally {
      clearTimeout(timer);
    }
  }
  /** `jobs: false` is the confirm's rebuild, which judges the files and never reads the line again. */
  async function plan(body, ctx, { jobs = true } = {}) {
    if (!authority(ctx)) return denied;
    const problem = inputProblem(body);
    if (problem) return refuse(problem);
    if (!paths?.triggersPath) return refuse("This console does not name its triggers file.", 409);
    const captured = capturePolicy(paths, fs);
    if (captured.refusal) return captured;
    const readFs = captured.fs;
    let raw, loaded, next, nextText, nextLoaded, projects, deployment, envList, models;
    try {
      const text = readFs.readFileSync(paths.triggersPath, "utf8");
      loaded = parseTriggersDocument(text, paths.triggersPath, versions);
      raw = JSON.parse(text);
      if (Object.hasOwn(body, "expectedEntry") && !same(raw.modelRoles?.[body.scope]?.[body.role] ?? null, body.expectedEntry)) return refuse("The role changed after the edit being undone; reload Models before choosing a new mapping.", 409);
      if (body.remove === true && !Object.hasOwn(raw.modelRoles?.[body.scope] ?? {}, body.role)) return { unchanged: "This scope no longer declares the role." };
      next = proposedDocument(raw, body);
      // The bytes `apply` writes (issue #823), so the policy is checked with the `version` they need stamped, and the
      // after digest is the written file's: `next` itself carries no stamp, and keeps a `"version": 1` the writer drops.
      nextText = triggersFileText(next.triggers, next, versions);
      nextLoaded = parseTriggersDocument(nextText, paths.triggersPath, versions);
      projects = paths.projectsFile ? parseProjects(readFs.readFileSync(paths.projectsFile, "utf8"), paths.projectsFile) : [];
      const settings = paths.settingsFile ? readOverlay(paths.settingsFile, { fs: readFs }) : { overlay: {} };
      if (settings.invalid) return refuse("The settings file is invalid; correct it before editing model roles.", 409);
      deployment = { provider: settings.overlay.provider ?? env.PI_PROVIDER ?? DEFAULT_PROVIDER, model: settings.overlay.model ?? env.PI_MODEL ?? DEFAULT_MODEL };
      if (providerIdProblem(deployment.provider) !== null || modelIdProblem(deployment.model) !== null) return refuse("The deployment's provider or model setting is invalid.", 409);
      try { envList = allowedModelsFrom(env); }
      catch { return refuse("PI_ALLOWED_MODELS is invalid; correct it before editing model roles.", 409); }
      models = readOverlayModels(paths.globalPiDir, { readFileSync: (...args) => readFs.readFileSync(...args), lstatSync: (...args) => readFs.lstatSync(...args) });
    } catch { return refuse("The triggers, project policy or model overlay could not be validated; correct those files before editing the role.", 409); }
    if (same(raw, next)) return { unchanged: "This role already has the requested model and fallbacks." };
    const checked = checkModelPolicy({ loaded: nextLoaded, raw: next, projects, deployment, envList, models, fs: readFs, checkKnown: checkModelsKnown });
    if (typeof checked === "string") return refuse(checked, 409);
    let sample = null;
    if (body.canary) {
      try { sample = await canarySample?.({ role: body.canary.role, candidate: body.canary.candidate, flow: body.canary.flow }); } catch { /* The fixed refusal below names missing evidence, never the reader's text. */ }
      if (!sample || sample.digest !== body.canary.digest) return refuse("The retained canary comparison changed or is unavailable; reload Models and review it again.", 409);
    }
    let advice = null;
    if (body.comparison) {
      try { advice = await comparisonAdvice?.({ days: body.comparison.days, digest: body.comparison.digest }); } catch { /* As above. */ }
      if (!advice || advice.kind !== "role" || advice.role !== body.role || advice.to.ref !== body.model) return refuse("The comparison this advice stood on has changed or could not be read; open Models and look at it again.", 409);
    }
    const before = collectModelPolicies({ entries: raw.triggers, modelRoles: loaded.modelRoles, modelPools: loaded.modelPools, projects, deployment, envList, resolveFolder: path => readFs.realpathSync(path) });
    const impact = policyImpact(before, checked.collected);
    const affected = impact.affected;
    const refusedInLine = jobs ? jobLines(await jobsRefused({ current: loaded.modelRoles, proposed: nextLoaded.modelRoles, deployment, envList, projects, models }), body.remove === true) : [];
    const previous = raw.modelRoles?.[body.scope]?.[body.role];
    const inverseBody = { ...(previous === undefined ? { scope: body.scope, role: body.role, remove: true, pruneScope: !Object.hasOwn(raw.modelRoles ?? {}, body.scope), pruneMap: !Object.hasOwn(raw, "modelRoles") } : { scope: body.scope, role: body.role, entry: structuredClone(previous) }), expectedEntry: structuredClone(next.modelRoles?.[body.scope]?.[body.role] ?? null) };
    const beforeText = roleText(raw), afterText = roleText(next);
    const summary = [`${body.remove ? "Remove" : "Set"} model role ${body.scope}/${body.role}`, impact.selected.length ? `Trigger ${impact.selected.length === 1 ? "row" : "rows"} ${impact.selected.map(index => automationName(raw.triggers[index], index, () => null) === null ? index + 1 : `${index + 1} (${automationName(raw.triggers[index], index)})`).join(", ")} ${impact.selected.length === 1 ? "uses" : "use"} the reviewed mapping on ${impact.selected.length === 1 ? "its" : "their"} next delivery.` : "No current trigger changes its selected model or fallback order.", ...(impact.permissions.length ? [`Trigger ${impact.permissions.length === 1 ? "row" : "rows"} ${impact.permissions.map(index => index + 1).join(", ")} ${impact.permissions.length === 1 ? "keeps its" : "keep their"} selected model and fallback order, but the allowed-model list or role aliases change on ${impact.permissions.length === 1 ? "its" : "their"} next delivery.`] : []), ...refusedInLine, "Nothing runs now. Recovery keeps its checkpoint's physical model and still validates the reviewed policy.", ...(sample ? canaryComparisonLines(sample) : []), ...(advice ? comparisonLines(advice, body.comparison.days) : [])];
    return { target: paths.triggersPath, expect: captured.expect, beforeText, afterText, beforeDigest: sha(captured.expect.find(input => input.path === paths.triggersPath).text), afterDigest: sha(nextText), summary, inverseBody,
      plan: { scope: body.scope, role: body.role, remove: body.remove === true, affected, inverseBody },
      payload: { body: structuredClone(body), envDigest: envDigest(env), effectDigest: policyEffectDigest(before, checked.collected), ...(sample ? { canary: { ...body.canary } } : {}), ...(advice ? { comparison: { ...body.comparison } } : {}) } };
  }
  async function apply(entry, ctx) {
    if (!authority(ctx)) return { invalid: denied.refusal };
    if (!entry?.payload?.body || envDigest(env) !== entry.payload.envDigest) return { invalid: "The model policy environment changed; preview the role edit again." };
    // Rebuild with current inputs, then compare the original snapshots again under the writer lock.
    const current = await plan(entry.payload.body, ctx, { jobs: false });
    if (current.refusal || current.unchanged) return { invalid: current.refusal ?? "The model role changed; preview it again." };
    const expected = Array.isArray(entry.expect) ? entry.expect : [];
    if (expected.length !== current.expect.length || expected.some((input, index) => input.path !== current.expect[index].path || input.text !== current.expect[index].text)) return { invalid: "A model policy input changed after preview; reload Models and preview the role edit again." };
    if (entry.payload.effectDigest !== current.payload.effectDigest) return { invalid: "The effective trigger scopes or model policy changed after preview; reload Models and review the role edit again." };
    return writeTriggers({ triggersPath: paths.triggersPath, mutate: entries => entries, mutateDocument: doc => proposedDocument(doc, entry.payload.body), expect: expected, fs, now, ...versions });
  }
  return { preview: (body, ctx) => plan(body, ctx), apply };
}
