/**
 * A person's changes to the logins (issue #1605, REQ-WORK-LOGINS, REQ-OPERATOR-CONSOLE-ACTIONS):
 *
 *   host-auth-add, -edit, -default, -next, -credit, -credit-stop, -credit-count, -extra, -extra-stop, -remove, -link, -unlink   a machine's own logins, asked of its worker, which writes its own
 *                      connections file (`INT-HOST-REQUESTS`). The plan and the apply are that worker's; the words are
 *                      login-words.mjs', the same as `pi-dispatch auth` prints there.
 *   login-choose       which login a project or an automation runs on, in the deployment's own files (login-plans.mjs)
 *   plan-credit-use    whether an automation's jobs may go on with the credit their login's plan includes (issue #1606), in the triggers file
 *
 * Each decides who pays, so each is a person's, previewed and confirmed, audited by the machine and the login's id: never by a name
 * or a plan a person typed. No tool, agent, chat card or kept page asks one.
 */
import { createHash } from "node:crypto";
import { LOGIN_ID_RE } from "@edgehero/pi-dispatch/login-choice";
import { loginInputOf } from "@edgehero/pi-dispatch/login-contract";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { loginPlanLines, loginReasonWords } from "@edgehero/pi-dispatch/login-words";
import { creditMarkRefusal, loginChoiceOf, planName, planProjectLogin, planTriggerCredit, planTriggerLogin } from "../login-plans.mjs";
import { listed } from "../egress-plans.mjs";
import { apartWords, automationOfRow, creditMarkLines, deploymentModelsOf, loginReach, mayCall, runsNoModel, takesItsPlaceLines } from "../login-reach.mjs";
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { poolsIn, projectOfRun, runWithPool } from "../pool-names.mjs";
import { readProjects, readSettingsView, readTriggers } from "../read-model.mjs";
import { readResidentsBlock } from "../residents-view.mjs";
import { projectStartsOf, triggerMembers } from "../skills-view.mjs";
import { triggerToMark } from "../write-plans.mjs";
import { byOf } from "./host-auth.mjs";
import { hostReasonWords } from "./host-actions.mjs";

export const HOST_LOGIN_ACTION_NAMES = Object.freeze(["host-auth-add", "host-auth-edit", "host-auth-default", "host-auth-next", "host-auth-credit", "host-auth-credit-stop", "host-auth-credit-count", "host-auth-extra", "host-auth-extra-stop", "host-auth-remove", "host-auth-link", "host-auth-unlink"]);
export const LOGIN_CHOOSE_ACTION = "login-choose";
export const PLAN_CREDIT_USE_ACTION = "plan-credit-use";
export const LOGIN_ACTION_NAMES = Object.freeze([...HOST_LOGIN_ACTION_NAMES, LOGIN_CHOOSE_ACTION, PLAN_CREDIT_USE_ACTION]);
const FIELDS = Object.freeze({
  "host-auth-add": Object.freeze(["host", "connection", "provider", "name", "plan", "client", "terms"]),
  "host-auth-edit": Object.freeze(["host", "connection", "name", "plan", "was"]),
  "host-auth-default": Object.freeze(["host", "connection", "was"]),
  "host-auth-next": Object.freeze(["host", "provider", "logins", "terms", "was"]),
  "host-auth-credit": Object.freeze(["host", "connection", "usd", "renews", "nextBilling", "usedBy", "spent", "key", "confirmed"]),
  "host-auth-credit-stop": Object.freeze(["host", "connection", "was"]),
  "host-auth-credit-count": Object.freeze(["host", "connection", "spent"]),
  "host-auth-extra": Object.freeze(["host", "connection", "usd", "confirmed"]),
  "host-auth-extra-stop": Object.freeze(["host", "connection", "was"]),
  "host-auth-remove": Object.freeze(["host", "connection"]),
  "host-auth-link": Object.freeze(["host", "connection", "provider", "owner", "terms"]),
  "host-auth-unlink": Object.freeze(["host", "connection"]),
});
const WORKER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const DIGEST_RE = /^[a-f0-9]{64}$/;
const NOTHING = "Nothing was changed.";
const bad = (refusal) => ({ refusal: `${refusal} ${NOTHING}`, status: 400 });
const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
/**
 * What an Undo puts back is only what its own change made: `was`, the digest of that, is in its body, and where the machine's plan finds another
 * state somebody changed it since, so nothing is planned. A form on a page has no `was`. A choice in a file has the same of its own: an
 * automation's the digest of its entry (`pageDigest`), a project's the login itself (`planProjectLogin`).
 */
const stateNow = Object.freeze({ "host-auth-edit": (plan) => plan.before, "host-auth-default": (plan) => plan.defaultNow, "host-auth-next": (plan) => plan.before, "host-auth-credit-stop": (plan) => plan.before, "host-auth-extra-stop": (plan) => plan.before });
const CHANGED = Object.freeze({
  "host-auth-edit": (plan) => `What people read of ${plan.connection} was changed again since`,
  "host-auth-default": (plan) => `The default was changed again since: it is ${plan.defaultNow ?? "no login"} now`,
  "host-auth-next": (plan) => `The list of next logins was changed again since${plan.before === null ? "" : `: it is ${plan.before.join(", ")} now`}`,
  "host-auth-credit-stop": (plan) => `The included credit of ${plan.connection} was set up again since`,
  "host-auth-extra-stop": (plan) => `What a job on ${plan.connection} may cost beside its plan was changed again since`,
});

/** A form's body as the host's input: an empty text is left out of a new login and takes away one that is there. */
function inputOf(name, body) {
  const op = name.slice("host-".length);
  const { host: _host, was: _was, ...asked } = Object.fromEntries(FIELDS[name].map((field) => [field, body[field]]).filter(([, value]) => value !== undefined));
  for (const field of ["name", "plan", "client"]) if (asked[field] === "") { if (op === "auth-edit") asked[field] = null; else delete asked[field]; }
  // A tick is a person's word, so only a tick is one.
  if (asked.terms === "true" || asked.terms === "on") asked.terms = true;
  if (asked.terms === "" || asked.terms === false) delete asked.terms;
  if (op === "auth-credit") for (const field of ["usedBy", "spent", "key"]) if (asked[field] === "") delete asked[field];
  if (op === "auth-credit" || op === "auth-extra") {
    if (asked.confirmed === "true" || asked.confirmed === "on") asked.confirmed = true;
    if (asked.confirmed === "" || asked.confirmed === false) delete asked.confirmed;
  }
  if (typeof asked.logins === "string") asked.logins = asked.logins.split(/[\s,]+/).filter(Boolean);
  return { op, input: loginInputOf(op, asked) };
}

const words = (got, { host, input, op }) => loginReasonWords(got?.reason, { host, connection: input.connection ?? null, plan: got?.plan ?? null })
  ?? (got?.reason === "plan-stale" ? `The connections file on ${host} changed meanwhile. ${NOTHING} Preview it again.`
    : got?.reason === "invalid-value" ? `A name is 1 to 60 characters on one line, a plan 1 to 40, and a list holds 2 to 16 different logins. ${NOTHING}`
      : got?.reason === "auth-unconfigured" ? `${host} has no connections file: set PI_AUTH_CONNECTIONS_FILE there first. ${NOTHING}`
        : got?.reason === "setup-lock-stale" ? `The lock beside the connections file on ${host} is held by a process that is gone. Remove the file .pi-dispatch-setup.lock from that file's folder there, then try again. ${NOTHING}`
        : got?.reason === "unsupported" ? `${host}'s worker${got.version ? ` (version ${got.version})` : ""} is from before logins could be changed from here. Upgrade that machine first. ${NOTHING}`
          : hostReasonWords(got?.reason ?? "unavailable", { host, version: got?.version ?? null, op }));

const hostActions = HOST_LOGIN_ACTION_NAMES.map((name) => ({
  name, kind: name, paid: false, bulk: false, needs: ["hostRequests"],
  async preview(body, ctx) {
    const { host } = body;
    if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return bad("host must be a worker's name.");
    const { op, input } = inputOf(name, body);
    const was = Object.hasOwn(stateNow, name) ? body.was : undefined;
    if (was !== undefined && (typeof was !== "string" || !DIGEST_RE.test(was))) return bad("was must be what the change to undo made, as a 64-hex digest.");
    if (input === null) return bad("This is not a change the machine takes: look at the login's id, its provider and each text.");
    const got = await ctx.a.hostRequests.askHost({ host, op, phase: "plan", input, by: byOf(ctx.session) });
    if (got?.state === "unchanged") return { unchanged: `It is so already on ${host}; nothing was changed` };
    if (got?.state !== "planned" || !got.plan || !got.digest || got.transport === "child") return { refusal: words(got, { host, input, op }), status: got?.reason === "host-did-not-answer" ? 504 : 409 };
    if ((got.plan.connection ?? null) !== (input.connection ?? null) || (input.provider !== undefined && got.plan.provider !== input.provider)) return { refusal: `The login the machine planned is not the one asked for. ${NOTHING}`, status: 409 };
    if (was !== undefined && sha(stateNow[name](got.plan)) !== was) return { refusal: `${CHANGED[name](got.plan)}. This Undo would take that away. ${NOTHING}`, status: 409 };
    const [title, ...rest] = loginPlanLines(op, got.plan, { host });
    return {
      target: `${host}/${input.connection ?? input.provider}`,
      payload: { host, op, input, digest: got.digest, plan: got.plan },
      plan: got.plan,
      beforeDigest: got.digest,
      afterDigest: sha({ host, op, input }),
      summary: [title, ...rest],
    };
  },
  async apply(entry, ctx) {
    const { host, op, input, digest } = entry.payload;
    const got = await ctx.a.hostRequests.askHost({ host, op, phase: "apply", input, expected: digest, by: byOf(ctx.session) });
    if (got?.state === "applied" || got?.state === "unchanged") return { ok: true, state: got.state, host };
    if (got?.reason === "host-did-not-answer" || got?.state === "unknown") return { invalid: `${host}'s worker did not answer in time, so whether it changed its file is not known. Preview it again to see.`, partial: true };
    return { invalid: words(got, { host, input, op }) };
  },
}));

function chooseAsk(body) {
  const { level, project, index: row, pageDigest, was } = body;
  const choice = loginChoiceOf(body);
  if (choice.refusal) return choice;
  if (level === "project") {
    if (typeof project !== "string" || !PROJECT_RE.test(project)) return bad("project must be a project's id.");
    if (was !== undefined && was !== "" && (typeof was !== "string" || !LOGIN_ID_RE.test(was))) return bad("was must be the login the change to undo chose, or empty for none.");
    return { level, id: project, ...choice, ...(was === undefined ? {} : { was: was === "" ? null : was }) };
  }
  if (level !== "automation") return bad("level must be project or automation.");
  if (was !== undefined) return bad("An automation's Undo is held by its pageDigest, not by was.");
  const at = rowAsk(row, pageDigest);
  return at.refusal ? at : { level, ...at, ...choice };
}

/** The automation a form is about: its row, and the digest of the entry its page drew. */
function rowAsk(row, pageDigest) {
  const index = typeof row === "string" && /^\d{1,6}$/.test(row) ? Number(row) : row;
  if (!Number.isSafeInteger(index) || index < 0) return bad("index must be a trigger's row number, 0 or more.");
  if (pageDigest !== undefined && (typeof pageDigest !== "string" || !DIGEST_RE.test(pageDigest))) return bad("pageDigest must be the page's 64-hex digest.");
  return { index, pageDigest };
}

const ON = new Map([[true, true], ["true", true], ["on", true], [false, false], ["false", false], ["", false]]);
function creditAsk({ index, pageDigest, on }) {
  if (on !== "unset" && !ON.has(on)) return bad("on must be true, false or unset.");
  const at = rowAsk(index, pageDigest);
  return at.refusal ? at : { ...at, on: on === "unset" ? null : ON.get(on) };
}

const NAMED_MAX = 4;
/** The jobs in line that take a change as they start, named; a line nobody could read says so, and is never "none". */
async function lineOfJobs(read) {
  let rows = null;
  try { rows = await read(); } catch { rows = null; }
  if (!Array.isArray(rows)) return "Which of its jobs are in line could not be read just now, and each takes this as it starts";
  if (rows.length === 0) return "None of its jobs is in line now";
  const shown = rows.slice(0, NAMED_MAX), more = rows.length - shown.length;
  return `${rows.length} ${rows.length === 1 ? "job" : "jobs"} in line ${rows.length === 1 ? "takes" : "take"} it when ${rows.length === 1 ? "it starts" : "they start"}, unless an attempt already ran: ${more > 0 ? `${shown.join(", ")} and ${more} more` : listed(shown)}`;
}

/** The published status of every machine, or null where none came in time. */
async function statusOf(ctx) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, 3000, null); });
  return Promise.race([Promise.resolve().then(() => ctx.a.readSubscriptionStatus?.()).catch(() => null), late]).finally(() => clearTimeout(timer));
}

/**
 * Whether the logins an always-on automation's entry names are on its machine, in a preview's words (issue #1605): it runs on that one alone,
 * so a login another machine keeps does not start its models there, and its machine's API key never takes its place.
 */
export async function residentLoginLines(entry, ctx) {
  const status = await statusOf(ctx), worker = entry.worker, said = status?.hosts?.[worker];
  const line = ([provider, id]) => {
    if (said === undefined || said === null || typeof said !== "object") return `Whether ${worker} has ${id} could not be read just now`;
    const has = said.logins?.[id]?.provider === provider && said.logins[id].ownerHost === worker;
    return has ? `${worker} has ${id}, so its ${planName(provider)} plan pays` : `${worker} does not say it has ${id}: its models do not start there until it does, and no API key takes its place`;
  };
  return Object.entries(entry.logins ?? {}).map(line);
}

/** The entry a preview is about, as the file has it now, and what the deployment runs where it names no model. */
const entryOf = ({ index, pageDigest }, ctx) => triggerToMark({ index, pageDigest, paths: ctx.a.paths, surface: "console", fs: ctx.fs }).entry;
const modelsHere = (ctx) => {
  const settings = readSettingsView({ settingsFile: ctx.a.paths.settingsFile, fs: ctx.fs });
  // The console's own read of the `.env` (`modelsEnv`) is null where that file, or a line that names a model, could not be read: not known, never the default.
  const env = typeof ctx.a.modelsEnv === "function" ? ctx.a.modelsEnv() : ctx.a.env;
  return settings?.invalid || env === null ? null : deploymentModelsOf(env, settings?.overlay);
};

/** Where the login is now and what may take its place, in the preview's words: no machine that says it keeps it is no refusal, since one that is off may. */
async function whereLines({ provider, login, level, index, pageDigest }, ctx) {
  if (login === null) return [];
  const status = await statusOf(ctx), entry = level === "automation" ? entryOf({ index, pageDigest }, ctx) : undefined;
  const instead = takesItsPlaceLines(status, { provider, login, ...(entry === undefined ? {} : { on: entry.on, run: entry.run ?? {}, deployment: modelsHere(ctx) }) });
  if (!status?.hosts) return [...instead, `Which machine has ${login} could not be read just now`];
  const keepers = Object.entries(status.hosts).filter(([host, said]) => said?.logins?.[login]?.provider === provider && said.logins[login].ownerHost === host).map(([host]) => host);
  if (keepers.length > 0) return [...instead, `${listed(keepers)} ${keepers.length === 1 ? "has" : "have"} this login, so the jobs run there`];
  return [...instead, `No machine that runs now says it has ${login}: until one does, these jobs wait, and are refused after ten minutes where none is known to have it`];
}

/** A watch rule names no login of its own, but its investigation runs an agent on its project's. */
const investigates = (row) => row.type === "watch" && row.mode !== "issue";
const KEEPS_ITS_OWN = "An automation that chose a login of its own keeps it";
const cut = (names) => listed(names.length > NAMED_MAX + 1 ? [...names.slice(0, NAMED_MAX), `${names.length - NAMED_MAX} more`] : names);
/**
 * Whose work a project's choice changes, by name: the automations that start work in it and may call that provider, those of them that chose a
 * login of their own and keep it, those that use no model of it now, and the always-on automations of the project. An automation of a whole forge
 * changes for this project's jobs alone. A file that was not read is said, and then no count is.
 */
function projectChoiceLines({ id, provider }, ctx) {
  const list = readTriggers({ triggersPath: ctx.a.paths.triggersPath, fs: ctx.fs }), rows = list.missing ? [] : list.triggers;
  const projects = readProjects({ projectsPath: ctx.a.paths.projectsFile, fs: ctx.fs }), starts = projectStartsOf({ triggers: { ...list, triggers: rows }, projects }, id);
  const block = readResidentsBlock({ triggersPath: ctx.a.paths.triggersPath, fs: ctx.fs });
  if (starts === null || block.entries === undefined) return ["Which of its automations change could not be read", KEEPS_ITS_OWN];
  const deployment = modelsHere(ctx), nameAt = (row) => automationName(row, row.index), plan = planName(provider);
  // A project's page keeps its watch rules apart from what starts work there, so they are matched to its folders here.
  const members = projects.projects.find((p) => p.id === id).members ?? [], looks = (row) => investigates(row) && triggerMembers({ ...row, type: "cron" }, members).length > 0;
  const here = rows.filter((row) => starts.here.includes(row.index) || looks(row)), always = Object.entries(block.entries).filter(([, entry]) => entry?.project === id);
  const keeps = [...here.filter((row) => row.logins?.[provider] !== undefined).map((row) => `${nameAt(row)} (${row.logins[provider]})`), ...always.filter(([, entry]) => entry.logins?.[provider] !== undefined).map(([name, entry]) => `${name} (${entry.logins[provider]})`)];
  const free = here.filter((row) => row.logins?.[provider] === undefined), changes = free.map((row) => ({ row, its: automationOfRow(row) })).filter(({ row, its }) => (!runsNoModel(its) || investigates(row)) && mayCall(its.run, deployment, provider)).map(({ row }) => row), idle = free.filter((row) => !changes.includes(row));
  const wide = changes.filter((row) => starts.anywhere.includes(row.index)), residents = always.filter(([, entry]) => entry.logins?.[provider] === undefined).map(([name]) => name);
  return [
    changes.length === 0 ? `No automation of it uses a model of ${plan} without a login of its own now` : `${changes.length} ${changes.length === 1 ? "automation changes" : "automations change"}: ${cut(changes.map(nameAt))}`,
    ...(wide.length === 0 ? [] : [`${wide.length === changes.length ? (wide.length === 1 ? "It" : "They") : cut(wide.map(nameAt))} ${wide.length === 1 ? "takes" : "take"} the events of every repository: only the jobs for ${id} change`]),
    ...(residents.length === 0 ? [] : [`${residents.length === 1 ? "Its always-on automation" : "Its always-on automations"} ${cut(residents)} ${residents.length === 1 ? "takes" : "take"} it for ${plan} the next time ${residents.length === 1 ? "it starts" : "they start"}`]),
    ...(keeps.length === 0 ? [] : [`${cut(keeps)} ${keeps.length === 1 ? "keeps the login it" : "keep the logins they"} chose`]),
    ...(idle.length === 0 ? [] : [`${cut(idle.map(nameAt))} ${idle.length === 1 ? "uses" : "use"} no model of ${plan} now`]),
  ];
}

/** The shared pools of the triggers file as it stands; none where it does not read, which the plan beside this line refuses. */
const poolsHere = (ctx) => { try { return poolsIn(JSON.parse(ctx.fs.readFileSync(ctx.a.paths.triggersPath, "utf8"))); } catch { return {}; } };

/** Which credits the automation's jobs use with the mark as asked, and which whatever it says (login-reach.mjs): `never` where no job of it can spend one. */
async function creditLines({ index, pageDigest, on }, ctx) {
  const entry = entryOf({ index, pageDigest }, ctx);
  if (entry === undefined) return { lines: [], never: false };
  const read = readProjects({ projectsPath: ctx.a.paths.projectsFile, fs: ctx.fs });
  const projects = read?.invalid || read?.unreadable ? null : read?.projects ?? [];
  const reach = loginReach({ status: await statusOf(ctx), on: entry.on, run: runWithPool(entry.run, poolsHere(ctx), projects === null ? undefined : projectOfRun(entry.run, projects)), projects, deployment: modelsHere(ctx) });
  return { lines: creditMarkLines(reach, on, { limited: creditMarkRefusal(entry.on, entry.run) === null, was: typeof entry.run?.planCredit === "boolean" ? entry.run.planCredit : null }), never: reach !== null && reach.credits.length === 0 && apartWords(reach) !== null };
}

/**
 * Every action here, the two that write a file over the table's own file action and its writers. `jobsOf(ctx, { index })` or
 * `({ project })`: the names of an automation's or a project's jobs in line, null where they were not read whole.
 */
export function makeLoginActions({ fileAction, writeProjects, writeTriggers, jobsOf = async () => null }) {
  const name = LOGIN_CHOOSE_ACTION;
  const files = {
    project: fileAction({ name, kind: name, build: (ask, ctx) => planProjectLogin({ params: ask, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs }), target: (ctx) => ctx.a.paths.projectsFile, write: writeProjects }),
    automation: fileAction({ name, kind: name, build: (ask, ctx) => planTriggerLogin({ params: ask, paths: ctx.a.paths, fs: ctx.fs }), target: (ctx) => ctx.a.paths.triggersPath, write: writeTriggers }),
  };
  const creditUse = fileAction({ name: PLAN_CREDIT_USE_ACTION, kind: PLAN_CREDIT_USE_ACTION, build: (ask, ctx) => planTriggerCredit({ params: ask, paths: ctx.a.paths, fs: ctx.fs }), target: (ctx) => ctx.a.paths.triggersPath, write: writeTriggers });
  return [...hostActions, {
    ...files.project,
    async preview(body, ctx) {
      const ask = chooseAsk(body);
      if (ask.refusal) return ask;
      const out = await files[ask.level].preview(ask, ctx);
      if (!out.plan) return out;
      const [where, line] = await Promise.all([whereLines(ask, ctx), lineOfJobs(() => jobsOf(ctx, ask.level === "project" ? { project: ask.id } : { index: ask.index }))]);
      return { ...out, summary: [...out.summary, ...(ask.level === "project" ? projectChoiceLines(ask, ctx) : []), ...where, line] };
    },
  }, {
    ...creditUse,
    async preview(body, ctx) {
      const ask = creditAsk(body);
      if (ask.refusal) return ask;
      const out = await creditUse.preview(ask, ctx);
      if (!out.plan) return out;
      const [{ lines: credits, never }, line] = await Promise.all([creditLines(ask, ctx), lineOfJobs(() => jobsOf(ctx, { index: ask.index }))]);
      // Off, what its jobs still spend is the first thing to read.
      const [title, ...rest] = out.summary;
      return { ...out, summary: [title, ...(ask.on ? [...(never ? [] : rest), ...credits] : [...credits, ...rest]), line] };
    },
  }];
}

const at = (out) => out.payload.host;
const id = (out) => out.payload.input.connection;
const sameText = (before, after) => Object.fromEntries(["name", "plan"].filter((field) => before[field] !== after[field]).map((field) => [field, before[field] ?? ""]));
const chooseBack = ({ plan: p }) => ({ action: LOGIN_CHOOSE_ACTION, body: { level: p.level, ...(p.level === "project" ? { project: p.project, was: p.login ?? "" } : { index: p.index, pageDigest: p.after }), provider: p.provider, login: p.before ?? "" } });
const whose = (p) => (p.level === "project" ? p.project : p.row);

export const LOGIN_WRITE_RULES = Object.freeze({
  "host-auth-add": { fields: FIELDS["host-auth-add"], danger: false, undo: () => "Remove it again, signed out", inverse: (out) => ({ action: "host-auth-remove", body: { host: at(out), connection: id(out) } }), confirmLabel: () => "Add the login", done: (out) => `Added ${id(out)} on ${at(out)}; sign it in before work uses it` },
  "host-auth-edit": { fields: FIELDS["host-auth-edit"], danger: false, undo: () => "Put its name and plan back", inverse: (out) => ({ action: "host-auth-edit", body: { host: at(out), connection: id(out), ...sameText(out.payload.plan.before, out.payload.plan.after), was: sha(out.payload.plan.after) } }), confirmLabel: () => "Change it", done: (out) => `Changed what people read of ${id(out)} on ${at(out)}` },
  "host-auth-default": { fields: FIELDS["host-auth-default"], danger: true, undo: (out) => (out.payload.plan.defaultNow === null ? "No page takes a default away: do that in the connections file on that machine" : `Make ${out.payload.plan.defaultNow} the default again`), inverse: (out) => (out.payload.plan.defaultNow === null ? null : { action: "host-auth-default", body: { host: at(out), connection: out.payload.plan.defaultNow, was: sha(id(out)) } }), confirmLabel: () => "Make it the default", done: (out) => `Work on ${at(out)} that chose no login runs on ${id(out)} from now on` },
  // A list that was there is not put back by one step: a person says again that they read the terms.
  "host-auth-next": { fields: FIELDS["host-auth-next"], danger: true, undo: (out) => (out.payload.plan.before === null ? "Take the list away again" : "Write the list again, and say again that the plans allow it"), inverse: (out) => (out.payload.plan.before === null ? { action: "host-auth-next", body: { host: at(out), provider: out.payload.plan.provider, logins: "", was: sha(out.payload.plan.after) } } : null), confirmLabel: (out) => (out.payload.plan.after === null ? "Take the list away" : "Use the list"), done: (out) => (out.payload.plan.after === null ? `Jobs on ${at(out)} wait for their own login again` : `New jobs on ${at(out)} go on with the next login at a limit`) },
  "host-auth-credit": { fields: FIELDS["host-auth-credit"], danger: true, undo: (out) => (out.payload.plan.before === null ? "Stop using it again" : "Set it as it was, and say again that no credits were bought"), inverse: (out) => (out.payload.plan.before === null ? { action: "host-auth-credit-stop", body: { host: at(out), connection: id(out), was: sha(out.payload.plan.after) } } : null), confirmLabel: () => "Use this credit", done: (out) => `Set the included credit of ${id(out)} on ${at(out)}` },
  "host-auth-credit-stop": { fields: FIELDS["host-auth-credit-stop"], danger: true, undo: () => "Set it up again, and say again that no credits were bought", inverse: () => null, confirmLabel: () => "Stop using it", done: (out) => `${id(out)} on ${at(out)} no longer uses its included credit` },
  "host-auth-credit-count": { fields: FIELDS["host-auth-credit-count"], danger: true, undo: () => "Set the count again", inverse: () => null, confirmLabel: () => "Set the count", done: (out) => `Set what was spent of ${id(out)}'s included credit on ${at(out)}` },
  "host-auth-extra": { fields: FIELDS["host-auth-extra"], danger: true, undo: (out) => (out.payload.plan.before === null ? "Turn it off again" : "Set it as it was, and say again that it can be on your bill"), inverse: (out) => (out.payload.plan.before === null ? { action: "host-auth-extra-stop", body: { host: at(out), connection: id(out), was: sha(out.payload.plan.after) } } : null), confirmLabel: () => "Allow this amount", done: (out) => `A job on ${id(out)} on ${at(out)} may cost up to $${formatMicros(out.payload.plan.after)} beside the plan` },
  "host-auth-extra-stop": { fields: FIELDS["host-auth-extra-stop"], danger: true, undo: () => "Set it again, and say again that it can be on your bill", inverse: () => null, confirmLabel: () => "Turn it off", done: (out) => `Turned paid extra usage of ${id(out)} on ${at(out)} off` },
  "host-auth-remove": { fields: FIELDS["host-auth-remove"], danger: true, undo: () => "Add it again and sign it in", inverse: () => null, confirmLabel: () => "Remove the login", done: (out) => `Removed ${id(out)} from ${at(out)}` },
  "host-auth-link": { fields: FIELDS["host-auth-link"], danger: false, undo: () => "Take it out of that file again", inverse: (out) => ({ action: "host-auth-unlink", body: { host: at(out), connection: id(out) } }), confirmLabel: () => "Name it there", done: (out) => `${at(out)} now names ${id(out)}, which ${out.payload.plan.owner} keeps` },
  // A Google row holds a person's word on its terms, which no Undo gives.
  "host-auth-unlink": { fields: FIELDS["host-auth-unlink"], danger: false, undo: () => "Name it there again", inverse: (out) => (out.payload.plan.provider === "google-ai-ultra" ? null : { action: "host-auth-link", body: { host: at(out), connection: id(out), provider: out.payload.plan.provider, owner: out.payload.plan.owner } }), confirmLabel: () => "Take it out", done: (out) => `${at(out)} names ${id(out)} no more. ${out.payload.plan.owner} still keeps it` },
  [LOGIN_CHOOSE_ACTION]: { fields: Object.freeze(["level", "project", "index", "pageDigest", "provider", "login", "was"]), danger: true, undo: ({ plan: p }) => (p.before === null ? "Take the choice away again" : `Choose ${p.before} again`), inverse: chooseBack, confirmLabel: ({ plan: p }) => (p.login === null ? "Take it away" : "Use this login"), done: ({ plan: p }) => (p.login === null ? `${whose(p)} chooses no ${planName(p.provider)} login any more` : `${whose(p)} runs on ${p.login}`) },
  [PLAN_CREDIT_USE_ACTION]: { fields: Object.freeze(["index", "pageDigest", "on"]), danger: true, undo: ({ plan: p }) => (p.was === null ? "Take what it says of the credit away again" : p.was ? "Let it use the credit again" : "Turn it off here again"), inverse: ({ plan: p }) => ({ action: PLAN_CREDIT_USE_ACTION, body: { index: p.index, pageDigest: p.after, on: p.was === null ? "unset" : p.was } }), confirmLabel: ({ plan: p }) => (p.on === null ? "Let it follow" : p.on ? "Use the credit" : "Stop using it"), done: ({ plan: p }) => (p.on === null ? `${p.row} says nothing of the included credit itself any more` : p.on ? `${p.row} may use the included credit when its plan is full` : `${p.row} uses no included credit any more`) },
});
